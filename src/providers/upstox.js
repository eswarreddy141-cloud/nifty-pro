// ============================================================
// Upstox API v2 / v3 Client
// Market data, Dynamic Futures Resolver, Option Chain, Live Orders
// ============================================================

import {
  fetchWithTimeout,
  formatDateIST,
  shiftDateDays,
  matchCache,
  putCache
} from "../lib/http.js";
import { getInstrumentCache, setInstrumentCache } from "../lib/db.js";
import { resolveTimeframe } from "../config/markets.js";

const UPSTOX_BASE = "https://api.upstox.com";
const UPSTOX_ORDER_BASE = "https://api-hft.upstox.com";

function authHeaders(env, extra = {}) {
  if (!env.UPSTOX_ACCESS_TOKEN) {
    throw new Error("UPSTOX_ACCESS_TOKEN secret is not configured");
  }
  return {
    Authorization: `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
    Accept: "application/json",
    ...extra
  };
}

// ---- Shared Server-Side Cache, Request Deduplication & 429 Backoff ----
const MAX_CACHE_ENTRIES = 150;
const memResponseCache = new Map(); // url -> { expiresAt, result }
const inFlightGets = new Map();     // url -> Promise<result>
let rateLimitUntilMs = 0;
let rateLimitStrike = 0;

// Lightweight internal telemetry for verification/tests (no secrets stored)
export const _upstoxMetrics = {
  networkCalls: 0,
  cacheHits: 0,
  dedupedCalls: 0,
  cooldownBlocks: 0,
  rateLimitsHit: 0
};

function parseRetryAfterSeconds(headerValue) {
  if (!headerValue) return 0;
  const trimmed = String(headerValue).trim();
  const asNum = Number(trimmed);
  if (Number.isFinite(asNum) && asNum >= 0) return Math.ceil(asNum);
  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    return Math.max(0, Math.ceil((asDate - Date.now()) / 1000));
  }
  return 0;
}

function getCachedEntry(key) {
  const entry = memResponseCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    memResponseCache.delete(key);
    return null;
  }
  return entry.result;
}

function setCachedEntry(key, result, ttlSeconds) {
  if (ttlSeconds <= 0) return;
  if (memResponseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = memResponseCache.keys().next().value;
    if (oldestKey !== undefined) memResponseCache.delete(oldestKey);
  }
  memResponseCache.set(key, {
    expiresAt: Date.now() + ttlSeconds * 1000,
    result
  });
}

function createRateLimitResult(retryAfterSeconds, message) {
  return {
    ok: false,
    status: 429,
    retryAfterSeconds,
    data: { message: message || `Upstox rate limit cooldown active (${retryAfterSeconds}s remaining)` }
  };
}

export function getRateLimitState() {
  const remainingMs = Math.max(0, rateLimitUntilMs - Date.now());
  return {
    active: remainingMs > 0,
    retryAfterSeconds: Math.ceil(remainingMs / 1000),
    strike: rateLimitStrike
  };
}

export function _resetUpstoxClientState() {
  memResponseCache.clear();
  inFlightGets.clear();
  rateLimitUntilMs = 0;
  rateLimitStrike = 0;
  _upstoxMetrics.networkCalls = 0;
  _upstoxMetrics.cacheHits = 0;
  _upstoxMetrics.dedupedCalls = 0;
  _upstoxMetrics.cooldownBlocks = 0;
  _upstoxMetrics.rateLimitsHit = 0;
}

async function upstoxFetch(url, env, options = {}, timeoutMs = 10000) {
  const method = String(options.method || "GET").toUpperCase();
  const cacheTtlSeconds = method === "GET" ? Number(options.cacheTtlSeconds || 0) : 0;
  const dedupe = method === "GET" && options.dedupe !== false;
  const bypassCooldown = Boolean(options.bypassCooldown);

  // 1. Respect active HTTP 429 backoff window (never hammer Upstox during cooldown)
  if (!bypassCooldown && Date.now() < rateLimitUntilMs) {
    _upstoxMetrics.cooldownBlocks += 1;
    const waitSec = Math.max(1, Math.ceil((rateLimitUntilMs - Date.now()) / 1000));
    return createRateLimitResult(waitSec);
  }

  // 2. Check in-memory TTL cache first
  if (cacheTtlSeconds > 0) {
    const memHit = getCachedEntry(url);
    if (memHit) {
      _upstoxMetrics.cacheHits += 1;
      return memHit;
    }
  }

  // 3. Deduplicate concurrent identical GET requests (single outbound call)
  if (dedupe && inFlightGets.has(url)) {
    _upstoxMetrics.dedupedCalls += 1;
    return await inFlightGets.get(url);
  }

  const doFetch = async () => {
    // Also check shared Edge Cache API when cacheTtlSeconds >= 10
    const edgeCacheKey = `https://upstox-cache.internal/${encodeURIComponent(url)}`;
    if (cacheTtlSeconds >= 10) {
      const edgeHit = await matchCache(edgeCacheKey);
      if (edgeHit) {
        try {
          const parsed = await edgeHit.json();
          const resObj = { ok: true, status: 200, data: parsed };
          setCachedEntry(url, resObj, cacheTtlSeconds);
          _upstoxMetrics.cacheHits += 1;
          return resObj;
        } catch {
          // Proceed to network on corrupt cache body
        }
      }
    }

    // Re-check shared Edge 429 cooldown flag across isolates/PoPs
    const cooldownUrl = "https://upstox-cache.internal/__cooldown_429";
    if (!bypassCooldown) {
      const edgeCool = await matchCache(cooldownUrl);
      if (edgeCool) {
        _upstoxMetrics.cooldownBlocks += 1;
        return createRateLimitResult(30, "Upstox shared rate-limit cooldown active");
      }
    }

    _upstoxMetrics.networkCalls += 1;
    const fetchOpts = { ...options };
    delete fetchOpts.cacheTtlSeconds;
    delete fetchOpts.dedupe;
    delete fetchOpts.bypassCooldown;

    const res = await fetchWithTimeout(
      url,
      {
        ...fetchOpts,
        headers: {
          ...authHeaders(env),
          ...(fetchOpts.headers || {})
        }
      },
      timeoutMs
    );

    const raw = await res.text();
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch {
      data = { raw: raw.slice(0, 300) };
    }

    if (res.status === 429) {
      _upstoxMetrics.rateLimitsHit += 1;
      rateLimitStrike = Math.min(5, rateLimitStrike + 1);
      const expBackoff = Math.min(300, 15 * Math.pow(2, rateLimitStrike - 1));
      const retryAfter = parseRetryAfterSeconds(res.headers.get("Retry-After"));
      const waitSec = Math.min(300, Math.max(5, retryAfter, expBackoff));
      rateLimitUntilMs = Date.now() + waitSec * 1000;
      await putCache(cooldownUrl, new Response("1", { status: 200 }), waitSec);
      return createRateLimitResult(
        waitSec,
        data?.message || `Upstox API rate limited (429). Backing off for ${waitSec}s.`
      );
    }

    // Reset backoff strike counter on any successful response
    if (res.ok && rateLimitStrike > 0) {
      rateLimitStrike = 0;
      rateLimitUntilMs = 0;
    }

    const result = { ok: res.ok, status: res.status, data };
    if (res.ok && cacheTtlSeconds > 0) {
      setCachedEntry(url, result, cacheTtlSeconds);
      if (cacheTtlSeconds >= 10) {
        await putCache(edgeCacheKey, new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        }), cacheTtlSeconds);
      }
    }
    return result;
  };

  if (!dedupe) return await doFetch();

  const promise = doFetch().finally(() => {
    inFlightGets.delete(url);
  });
  inFlightGets.set(url, promise);
  return await promise;
}

/**
 * Normalize Upstox candle tuples: [isoTime, open, high, low, close, volume, oi?]
 */
export function normalizeUpstoxCandles(rawCandles) {
  if (!Array.isArray(rawCandles)) return [];
  return rawCandles
    .map((c) => {
      if (!Array.isArray(c) || c.length < 5) return null;
      const time = new Date(c[0]).getTime();
      const open = Number(c[1]);
      const high = Number(c[2]);
      const low = Number(c[3]);
      const close = Number(c[4]);
      const volume = Number(c[5] || 0);
      const oi = Number(c[6] || 0);
      if (
        !Number.isFinite(time) ||
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close) ||
        close <= 0
      ) {
        return null;
      }
      return {
        time,
        isoTime: c[0],
        open,
        high: Math.max(high, open, close),
        low: Math.min(low, open, close),
        close,
        volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
        oi: Number.isFinite(oi) ? oi : 0
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
}

/**
 * Fetch LTP for one or more Upstox instrument keys.
 */
export async function getUpstoxLtp(env, instrumentKeys) {
  const keys = Array.isArray(instrumentKeys) ? [...new Set(instrumentKeys)].sort().join(",") : instrumentKeys;
  const url = `${UPSTOX_BASE}/v2/market-quote/ltp?instrument_key=${encodeURIComponent(keys)}`;
  const { ok, status, data, retryAfterSeconds } = await upstoxFetch(url, env, { cacheTtlSeconds: 5 });
  if (!ok) {
    const err = new Error(data?.message || JSON.stringify(data?.errors || data) || `Upstox LTP HTTP ${status}`);
    err.status = status;
    err.retryAfterSeconds = retryAfterSeconds;
    err.details = data;
    throw err;
  }
  return data.data || {};
}

/**
 * Fetch full market quotes (OHLC, volume, OI, depth) for one or more keys.
 */
export async function getUpstoxQuotes(env, instrumentKeys) {
  const keys = Array.isArray(instrumentKeys) ? [...new Set(instrumentKeys)].sort().join(",") : instrumentKeys;
  const url = `${UPSTOX_BASE}/v2/market-quote/quotes?instrument_key=${encodeURIComponent(keys)}`;
  const { ok, status, data, retryAfterSeconds } = await upstoxFetch(url, env, { cacheTtlSeconds: 5 });
  if (!ok) {
    const err = new Error(data?.message || `Upstox Quote HTTP ${status}`);
    err.status = status;
    err.retryAfterSeconds = retryAfterSeconds;
    err.details = data;
    throw err;
  }
  return data.data || {};
}

/**
 * Fetch historical + intraday candles properly respecting interval/unit.
 */
export async function getUpstoxCandles(env, instrumentKey, timeframe = "5m", options = {}) {
  const tf = resolveTimeframe(timeframe);
  const { includeIntraday = true, lookbackDays = tf.lookbackDays } = options;

  const toDate = formatDateIST();
  const fromDate = shiftDateDays(toDate, -lookbackDays);
  const encKey = encodeURIComponent(instrumentKey);

  // Historical candles change slowly (cache 60s for intraday TFs, 300s for 1d)
  const histTtl = tf.id === "1d" ? 300 : tf.id === "1h" ? 120 : 60;
  const histUrl = `${UPSTOX_BASE}/v3/historical-candle/${encKey}/${tf.upstoxUnit}/${tf.upstoxInterval}/${toDate}/${fromDate}`;
  const histRes = await upstoxFetch(histUrl, env, { cacheTtlSeconds: histTtl });

  if (!histRes.ok) {
    const err = new Error(histRes.data?.message || `Upstox candle HTTP ${histRes.status}`);
    err.status = histRes.status;
    err.retryAfterSeconds = histRes.retryAfterSeconds;
    err.details = histRes.data;
    throw err;
  }

  const rawHistorical = histRes.data?.data?.candles || [];
  let combined = normalizeUpstoxCandles(rawHistorical);

  // Merge today's intraday candles for minute/hour timeframes (cache 20s)
  if (includeIntraday && tf.upstoxUnit !== "days") {
    try {
      const intraUrl = `${UPSTOX_BASE}/v3/historical-candle/intraday/${encKey}/${tf.upstoxUnit}/${tf.upstoxInterval}`;
      const intraRes = await upstoxFetch(intraUrl, env, { cacheTtlSeconds: 20 });
      if (intraRes.ok) {
        const intraNorm = normalizeUpstoxCandles(intraRes.data?.data?.candles || []);
        if (intraNorm.length) {
          const map = new Map();
          for (const c of combined) map.set(c.time, c);
          for (const c of intraNorm) map.set(c.time, c);
          combined = Array.from(map.values()).sort((a, b) => a.time - b.time);
        }
      }
    } catch {
      // Historical candles still usable if intraday endpoint hiccups
    }
  }

  return {
    candles: combined,
    rawHistorical,
    timeframe: tf.id,
    intervalMs: tf.ms,
    fromDate,
    toDate
  };
}

/**
 * Fetch strictly today's intraday candles (used for session futures VWAP).
 */
export async function getUpstoxIntradayCandles(env, instrumentKey, timeframe = "5m") {
  const tf = resolveTimeframe(timeframe);
  const encKey = encodeURIComponent(instrumentKey);
  const url = `${UPSTOX_BASE}/v3/historical-candle/intraday/${encKey}/${tf.upstoxUnit}/${tf.upstoxInterval}`;
  const { ok, status, data, retryAfterSeconds } = await upstoxFetch(url, env, { cacheTtlSeconds: 20 });
  if (!ok) {
    const err = new Error(data?.message || `Upstox intraday HTTP ${status}`);
    err.status = status;
    err.retryAfterSeconds = retryAfterSeconds;
    err.details = data;
    throw err;
  }
  const raw = data?.data?.candles || [];
  return {
    raw,
    candles: normalizeUpstoxCandles(raw),
    timeframe: tf.id,
    intervalMs: tf.ms
  };
}

const memFuturesCache = new Map();

/**
 * Search futures instruments via Upstox (supports current_month / next_month rollover).
 */
export async function searchUpstoxFutures(env, query = "NIFTY", expiry = "current_month") {
  const params = new URLSearchParams({
    query: String(query).toUpperCase(),
    exchanges: "NSE",
    segments: "FO",
    instrument_types: "FUT",
    expiry,
    page_number: "1",
    records: "30"
  });
  const url = `${UPSTOX_BASE}/v2/instruments/search?${params.toString()}`;
  const { ok, status, data, retryAfterSeconds } = await upstoxFetch(url, env, { cacheTtlSeconds: 600 });
  if (!ok) {
    const err = new Error(data?.message || `Upstox futures search HTTP ${status}`);
    err.status = status;
    err.retryAfterSeconds = retryAfterSeconds;
    err.details = data;
    throw err;
  }
  return {
    data: data.data || [],
    meta: data.meta_data || null
  };
}

/**
 * Dynamically resolve the nearest ACTIVE futures contract (auto-rolls past expired month!).
 * Cached in both memory (for Vercel/serverless) and D1 (for Cloudflare Workers) for 6 hours.
 */
export async function resolveCurrentFuture(env, underlyingQuery = "NIFTY") {
  const q = String(underlyingQuery).toUpperCase();
  const today = formatDateIST();
  const cacheKey = `FUT_${q}_${today}`;

  const mem = memFuturesCache.get(cacheKey);
  if (mem && Date.now() < mem.expiresAt) return mem.value;

  const cached = await getInstrumentCache(env, cacheKey);
  if (cached?.instrumentKey && (!cached.expiry || cached.expiry >= today)) {
    memFuturesCache.set(cacheKey, { value: cached, expiresAt: Date.now() + 21600_000 });
    return cached;
  }

  function pickActive(list) {
    return (list || [])
      .filter((item) => {
        const name = String(item.name || item.underlying_symbol || item.trading_symbol || "").toUpperCase();
        const expiry = String(item.expiry || "").slice(0, 10);
        const isExact =
          name === q ||
          String(item.underlying_symbol || "").toUpperCase() === q ||
          String(item.trading_symbol || "").toUpperCase().startsWith(`${q} `);
        return isExact && item.instrument_key && expiry && expiry >= today;
      })
      .sort((a, b) => String(a.expiry || "").localeCompare(String(b.expiry || "")))[0] || null;
  }

  // Try current_month first; right after monthly expiry, roll cleanly to next_month!
  let picked = null;
  try {
    const cur = await searchUpstoxFutures(env, q, "current_month");
    picked = pickActive(cur.data);
  } catch { /* fall through */ }

  if (!picked) {
    try {
      const nxt = await searchUpstoxFutures(env, q, "next_month");
      picked = pickActive(nxt.data);
    } catch { /* fall through */ }
  }

  if (!picked?.instrument_key) {
    throw new Error(`No active futures contract found for ${q}`);
  }

  const resolved = {
    instrumentKey: picked.instrument_key,
    tradingSymbol: picked.trading_symbol || picked.name || q,
    expiry: String(picked.expiry || "").slice(0, 10) || null,
    lotSize: Number(picked.lot_size || 0) || null
  };

  memFuturesCache.set(cacheKey, { value: resolved, expiresAt: Date.now() + 21600_000 });
  await setInstrumentCache(env, cacheKey, resolved, 21600);
  return resolved;
}

/**
 * Option contracts for an underlying index/stock.
 */
export async function getUpstoxOptionContracts(env, instrumentKey = "NSE_INDEX|Nifty 50", expiryDate = null) {
  const url = new URL(`${UPSTOX_BASE}/v2/option/contract`);
  url.searchParams.set("instrument_key", instrumentKey);
  if (expiryDate) url.searchParams.set("expiry_date", expiryDate);

  const { ok, status, data, retryAfterSeconds } = await upstoxFetch(url.toString(), env, { cacheTtlSeconds: 1800 });
  if (!ok) {
    const err = new Error(data?.message || `Upstox option contracts HTTP ${status}`);
    err.status = status;
    err.retryAfterSeconds = retryAfterSeconds;
    err.details = data;
    throw err;
  }
  return data.data || [];
}

/**
 * Option Chain (includes OI, volume, Greeks, IV from Upstox v2).
 */
export async function getUpstoxOptionChain(env, instrumentKey = "NSE_INDEX|Nifty 50", expiryDate) {
  const url = new URL(`${UPSTOX_BASE}/v2/option/chain`);
  url.searchParams.set("instrument_key", instrumentKey);
  if (expiryDate) url.searchParams.set("expiry_date", expiryDate);

  const { ok, status, data, retryAfterSeconds } = await upstoxFetch(url.toString(), env, { cacheTtlSeconds: 20 });
  if (!ok) {
    const err = new Error(data?.message || `Upstox option chain HTTP ${status}`);
    err.status = status;
    err.retryAfterSeconds = retryAfterSeconds;
    err.details = data;
    throw err;
  }
  return data.data || [];
}

// ============================================================
// Live Upstox Account & Order Execution Endpoints
// ============================================================

export async function getUpstoxFunds(env) {
  const { ok, status, data } = await upstoxFetch(`${UPSTOX_BASE}/v2/user/get-funds-and-margin`, env);
  if (!ok) {
    const err = new Error(data?.message || `Upstox funds HTTP ${status}`);
    err.status = status;
    err.details = data;
    throw err;
  }
  return data.data || {};
}

export async function getUpstoxPositions(env) {
  const { ok, status, data } = await upstoxFetch(`${UPSTOX_BASE}/v2/portfolio/short-term-positions`, env);
  if (!ok) {
    const err = new Error(data?.message || `Upstox positions HTTP ${status}`);
    err.status = status;
    err.details = data;
    throw err;
  }
  return data.data || [];
}

export async function getUpstoxHoldings(env) {
  const { ok, status, data } = await upstoxFetch(`${UPSTOX_BASE}/v2/portfolio/long-term-holdings`, env);
  if (!ok) {
    const err = new Error(data?.message || `Upstox holdings HTTP ${status}`);
    err.status = status;
    err.details = data;
    throw err;
  }
  return data.data || [];
}

export async function getUpstoxOrderBook(env) {
  const { ok, status, data } = await upstoxFetch(`${UPSTOX_BASE}/v2/order/retrieve-all`, env);
  if (!ok) {
    const err = new Error(data?.message || `Upstox order book HTTP ${status}`);
    err.status = status;
    err.details = data;
    throw err;
  }
  return data.data || [];
}

export async function placeUpstoxOrder(env, payload) {
  const url = `${UPSTOX_ORDER_BASE}/v2/order/place`;
  const { ok, status, data } = await upstoxFetch(url, env, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return { ok, status, data };
}

export async function cancelUpstoxOrder(env, orderId) {
  const url = `${UPSTOX_ORDER_BASE}/v2/order/cancel?order_id=${encodeURIComponent(orderId)}`;
  const { ok, status, data } = await upstoxFetch(url, env, { method: "DELETE" });
  return { ok, status, data };
}
