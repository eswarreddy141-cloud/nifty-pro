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

async function upstoxFetch(url, env, options = {}, timeoutMs = 10000) {
  const res = await fetchWithTimeout(
    url,
    {
      ...options,
      headers: {
        ...authHeaders(env),
        ...(options.headers || {})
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

  return { ok: res.ok, status: res.status, data };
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
  const keys = Array.isArray(instrumentKeys) ? instrumentKeys.join(",") : instrumentKeys;
  const url = `${UPSTOX_BASE}/v2/market-quote/ltp?instrument_key=${encodeURIComponent(keys)}`;
  const { ok, status, data } = await upstoxFetch(url, env);
  if (!ok) {
    const err = new Error(data?.message || JSON.stringify(data?.errors || data) || `Upstox LTP HTTP ${status}`);
    err.status = status;
    err.details = data;
    throw err;
  }
  return data.data || {};
}

/**
 * Fetch full market quotes (OHLC, volume, OI, depth) for one or more keys.
 */
export async function getUpstoxQuotes(env, instrumentKeys) {
  const keys = Array.isArray(instrumentKeys) ? instrumentKeys.join(",") : instrumentKeys;
  const url = `${UPSTOX_BASE}/v2/market-quote/quotes?instrument_key=${encodeURIComponent(keys)}`;
  const { ok, status, data } = await upstoxFetch(url, env);
  if (!ok) {
    const err = new Error(data?.message || `Upstox Quote HTTP ${status}`);
    err.status = status;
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
  const { includeIntraday = true, lookbackDays = tf.lookbackDays, origin = "https://worker.local" } = options;

  // Rate-limit cooldown check
  const cooldownUrl = `${origin}/__internal/upstox-429-cooldown`;
  const cooldown = await matchCache(cooldownUrl);
  if (cooldown) {
    const err = new Error("Upstox rate limit cooldown active");
    err.status = 429;
    throw err;
  }

  const toDate = formatDateIST();
  const fromDate = shiftDateDays(toDate, -lookbackDays);
  const encKey = encodeURIComponent(instrumentKey);

  const histUrl = `${UPSTOX_BASE}/v3/historical-candle/${encKey}/${tf.upstoxUnit}/${tf.upstoxInterval}/${toDate}/${fromDate}`;
  const histRes = await upstoxFetch(histUrl, env);

  if (histRes.status === 429) {
    await putCache(cooldownUrl, new Response("1", { status: 200 }), 90);
    const err = new Error("Upstox API rate limited (429)");
    err.status = 429;
    throw err;
  }

  if (!histRes.ok) {
    const err = new Error(histRes.data?.message || `Upstox candle HTTP ${histRes.status}`);
    err.status = histRes.status;
    err.details = histRes.data;
    throw err;
  }

  const rawHistorical = histRes.data?.data?.candles || [];
  let combined = normalizeUpstoxCandles(rawHistorical);

  // Merge today's intraday candles for minute/hour timeframes
  if (includeIntraday && tf.upstoxUnit !== "days") {
    try {
      const intraUrl = `${UPSTOX_BASE}/v3/historical-candle/intraday/${encKey}/${tf.upstoxUnit}/${tf.upstoxInterval}`;
      const intraRes = await upstoxFetch(intraUrl, env);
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
  const { ok, status, data } = await upstoxFetch(url, env);
  if (!ok) {
    const err = new Error(data?.message || `Upstox intraday HTTP ${status}`);
    err.status = status;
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
  const { ok, status, data } = await upstoxFetch(url, env);
  if (!ok) {
    const err = new Error(data?.message || `Upstox futures search HTTP ${status}`);
    err.status = status;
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

  const { ok, status, data } = await upstoxFetch(url.toString(), env);
  if (!ok) {
    const err = new Error(data?.message || `Upstox option contracts HTTP ${status}`);
    err.status = status;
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

  const { ok, status, data } = await upstoxFetch(url.toString(), env);
  if (!ok) {
    const err = new Error(data?.message || `Upstox option chain HTTP ${status}`);
    err.status = status;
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
