// ============================================================
// Market Data, Candles, Futures, Swing Levels & Indicators
// Preserves all v1 routes with bugs fixed + multi-market support
// ============================================================

import {
  json,
  apiError,
  matchCache,
  putCache,
  formatDateIST,
  toSessionDate,
  roundTo
} from "../lib/http.js";
import { requireAdmin } from "../lib/auth.js";
import { resolveMarket, resolveTimeframe, isIndianMarketOpen } from "../config/markets.js";
import {
  getUpstoxLtp,
  getUpstoxQuotes,
  getUpstoxCandles,
  getUpstoxIntradayCandles,
  searchUpstoxFutures,
  resolveCurrentFuture
} from "../providers/upstox.js";
import { getCoindcxCandles, getCoindcxPairLtp } from "../providers/coindcx.js";
import {
  filterCompletedCandles,
  computeIndicatorBundle,
  calculateSwingLevels
} from "../lib/indicators.js";
import { evaluateSignal } from "../lib/signals.js";

/**
 * Shared provider-agnostic candle loader used by scanner, paper, backtest, and alerts.
 */
export async function fetchMarketCandles(env, market, timeframe = "5m", options = {}) {
  const tf = resolveTimeframe(timeframe);
  if (market.provider === "coindcx") {
    const res = await getCoindcxCandles(market.pair, tf.id, options.limit || 250);
    return {
      candles: res.candles,
      intervalMs: tf.ms,
      timeframe: tf.id,
      source: "coindcx",
      instrument: market.pair
    };
  }

  const res = await getUpstoxCandles(env, market.instrumentKey, tf.id, {
    includeIntraday: options.includeIntraday !== false,
    lookbackDays: options.lookbackDays || tf.lookbackDays,
    origin: options.origin || "https://worker.local"
  });
  return {
    candles: res.candles,
    rawHistorical: res.rawHistorical,
    intervalMs: tf.ms,
    timeframe: tf.id,
    source: "upstox",
    instrument: market.instrumentKey
  };
}

/**
 * Shared provider-agnostic live price loader (used by paper-exit cron & UI).
 */
export async function getMarketLatestPrice(env, market) {
  if (market.provider === "coindcx") {
    const t = await getCoindcxPairLtp(market.pair);
    return {
      price: t.price,
      change24hPct: t.change24hPct,
      high: t.high24h,
      low: t.low24h,
      volume: t.volume24h,
      timestamp: t.timestamp
    };
  }

  const quotes = await getUpstoxQuotes(env, market.instrumentKey);
  const q = quotes[market.quoteKey] || Object.values(quotes)[0];
  if (!q || !Number.isFinite(Number(q.last_price))) {
    throw new Error(`Price unavailable for ${market.id}`);
  }
  const ltp = Number(q.last_price);
  const hasNetChange =
    q.net_change !== undefined &&
    q.net_change !== null &&
    Number.isFinite(Number(q.net_change));
  const netChange = hasNetChange ? Number(q.net_change) : null;
  const prevClose = hasNetChange ? ltp - netChange : Number(q.ohlc?.close || 0);
  const changePct = prevClose > 0
    ? ((hasNetChange ? netChange : ltp - prevClose) / prevClose) * 100
    : null;
  return {
    price: ltp,
    netChange: netChange !== null ? roundTo(netChange, 2) : null,
    change24hPct: changePct !== null ? roundTo(changePct, 2) : null,
    high: Number(q.ohlc?.high || ltp),
    low: Number(q.ohlc?.low || ltp),
    open: Number(q.ohlc?.open || ltp),
    prevClose: prevClose > 0 ? roundTo(prevClose, 2) : null,
    volume: Number(q.volume || 0),
    timestamp: Date.now()
  };
}

function checkCandleFreshness(latestCandle, market, intervalMs) {
  if (!latestCandle) return false;
  if (market.provider === "coindcx") {
    const age = Date.now() - (latestCandle.time + intervalMs);
    return age >= -intervalMs && age <= Math.max(15 * 60_000, intervalMs * 3);
  }
  // For Indian markets, consider data fresh if market is open and bar is recent,
  // or if it is the latest session date (so after-hours review still shows status clearly).
  const today = formatDateIST();
  const barDate = toSessionDate(latestCandle.time, "IST");
  if (!isIndianMarketOpen()) {
    return barDate === today;
  }
  const age = Date.now() - (latestCandle.time + intervalMs);
  return age >= -intervalMs && age <= Math.max(20 * 60_000, intervalMs * 3);
}

export async function handleMarketRoutes(request, env, url) {
  const { pathname, searchParams } = url;

  // ---- /api/live-prices (batched ticker endpoint: 1 Upstox call for all NSE markets!) ----
  if (pathname === "/api/live-prices") {
    const rawList = searchParams.get("markets") || "NIFTY50,BANKNIFTY,BTCINR,ETHINR,SOLINR";
    const markets = [...new Set(rawList.split(",").map((id) => resolveMarket(id)).filter(Boolean))].slice(0, 15);
    if (!markets.length) return apiError("No valid markets specified", 400, {}, request);

    const cacheKey = `${url.origin}/api/live-prices?m=${markets.map((m) => m.id).sort().join(",")}`;
    const cached = await matchCache(cacheKey);
    if (cached) return cached;

    const results = {};
    const upstoxMarkets = markets.filter((m) => m.provider === "upstox");
    const cryptoMarkets = markets.filter((m) => m.provider === "coindcx");

    // 1 single batched Upstox quotes request for ALL NSE/BSE markets
    const upstoxTask = upstoxMarkets.length
      ? getUpstoxQuotes(env, upstoxMarkets.map((m) => m.instrumentKey))
          .then((quotes) => {
            for (const m of upstoxMarkets) {
              const q = quotes[m.quoteKey] || quotes[m.instrumentKey];
              if (!q || !Number.isFinite(Number(q.last_price))) continue;
              const ltp = Number(q.last_price);
              const hasNetChange =
                q.net_change !== undefined &&
                q.net_change !== null &&
                Number.isFinite(Number(q.net_change));
              const netChange = hasNetChange ? Number(q.net_change) : null;
              const prevClose = hasNetChange ? ltp - netChange : Number(q.ohlc?.close || 0);
              const changePct = prevClose > 0
                ? ((hasNetChange ? netChange : ltp - prevClose) / prevClose) * 100
                : null;
              results[m.id] = {
                connected: true,
                market: m.id,
                name: m.name,
                provider: m.provider,
                price: ltp,
                netChange: netChange !== null ? roundTo(netChange, 2) : null,
                change24hPct: changePct !== null ? roundTo(changePct, 2) : null,
                prevClose: prevClose > 0 ? roundTo(prevClose, 2) : null,
                timestamp: Date.now()
              };
            }
          })
          .catch((err) => {
            for (const m of upstoxMarkets) {
              results[m.id] = { connected: false, market: m.id, error: err.message, status: err.status };
            }
          })
      : Promise.resolve();

    // Crypto prices fetched in parallel
    const cryptoTasks = cryptoMarkets.map((m) =>
      getMarketLatestPrice(env, m)
        .then((d) => {
          results[m.id] = { connected: true, market: m.id, name: m.name, provider: m.provider, ...d };
        })
        .catch((err) => {
          results[m.id] = { connected: false, market: m.id, error: err.message };
        })
    );

    await Promise.all([upstoxTask, ...cryptoTasks]);

    const res = json({
      connected: Object.values(results).some((r) => r.connected),
      count: Object.keys(results).length,
      prices: results
    }, { cacheSeconds: 5, request });
    await putCache(cacheKey, res, 5);
    return res;
  }

  // ---- /api/live-price (backward compatible + supports ?market=) ----
  if (pathname === "/api/live-price") {
    const marketId = searchParams.get("market") || "NIFTY50";
    const market = resolveMarket(marketId);
    if (!market) return apiError(`Unknown market: ${marketId}`, 400, {}, request);

    const cacheKey = `${url.origin}/api/live-price?market=${market.id}`;
    const cached = await matchCache(cacheKey);
    if (cached) return cached;

    try {
      const data = await getMarketLatestPrice(env, market);
      const res = json({
        connected: true,
        market: market.id,
        name: market.name,
        provider: market.provider,
        ...data
      }, { cacheSeconds: 5, request });
      await putCache(cacheKey, res, 5);
      return res;
    } catch (err) {
      const headers = err.retryAfterSeconds ? { "Retry-After": String(err.retryAfterSeconds) } : {};
      return json({
        connected: false,
        ok: false,
        error: err.message || "Live price unavailable",
        market: market.id,
        retryAfterSeconds: err.retryAfterSeconds || null
      }, { status: err.status === 429 ? 429 : 502, headers, request });
    }
  }

  // ---- /api/test-upstox (protected in v2 to avoid leaking raw broker payload) ----
  if (pathname === "/api/test-upstox") {
    const authErr = requireAdmin(request, env);
    if (authErr) return authErr;
    try {
      const data = await getUpstoxLtp(env, "NSE_INDEX|Nifty 50");
      return json({ connected: true, statusCode: 200, data }, { request });
    } catch (err) {
      return apiError(err.message, err.status || 502, {}, request);
    }
  }

  // ---- /api/quote (detailed quote for any market) ----
  if (pathname === "/api/quote") {
    const market = resolveMarket(searchParams.get("market") || "NIFTY50");
    if (!market) return apiError("Unknown market", 400, {}, request);
    try {
      const data = await getMarketLatestPrice(env, market);
      return json({ connected: true, market: market.id, ...data }, { cacheSeconds: 5, request });
    } catch (err) {
      return apiError(err.message, 502, {}, request);
    }
  }

  // ---- /api/candles (unified + v1 compatible format option) ----
  if (pathname === "/api/candles") {
    const market = resolveMarket(searchParams.get("market") || "NIFTY50");
    if (!market) return apiError("Unknown market", 400, {}, request);
    const tf = resolveTimeframe(searchParams.get("timeframe") || "5m");
    const limit = Math.min(500, Math.max(30, Number(searchParams.get("limit") || 250)));

    try {
      const data = await fetchMarketCandles(env, market, tf.id, {
        limit,
        origin: url.origin
      });
      const sliced = data.candles.slice(-limit);
      return json({
        connected: true,
        statusCode: 200,
        market: market.id,
        provider: market.provider,
        timeframe: tf.id,
        count: sliced.length,
        candles: sliced,
        message: "OK"
      }, { cacheSeconds: tf.id === "1m" ? 15 : 60, request });
    } catch (err) {
      return apiError(err.message, err.status === 429 ? 429 : 502, {
        market: market.id
      }, request);
    }
  }

  // ---- /api/btc-candles (backward compatible, any crypto via ?pair=) ----
  if (pathname === "/api/btc-candles") {
    const pair = searchParams.get("pair") || "I-BTC_INR";
    const tf = resolveTimeframe(searchParams.get("timeframe") || "5m");
    const limit = Math.min(500, Math.max(60, Number(searchParams.get("limit") || 200)));
    try {
      const res = await getCoindcxCandles(pair, tf.id, limit);
      if (res.candles.length < 30) {
        return apiError("Not enough candles", 503, {}, request);
      }
      const latest = res.candles[res.candles.length - 1];
      const age = Date.now() - latest.time;
      const fresh = age >= 0 && age <= Math.max(15 * 60_000, tf.ms * 3);
      return json({
        connected: true,
        exchange: "CoinDCX",
        market: pair.replace(/^I-/, "").replace(/_/g, ""),
        pair,
        interval: tf.id,
        fresh,
        latestTime: new Date(latest.time).toISOString(),
        candles: res.candles
      }, { cacheSeconds: 20, request });
    } catch (err) {
      return apiError(err.message, 502, {}, request);
    }
  }

  // ---- /api/nifty-future (dynamic futures search for NIFTY / BANKNIFTY / FINNIFTY) ----
  if (pathname === "/api/nifty-future") {
    const query = (searchParams.get("query") || "NIFTY").toUpperCase();
    const requestedExpiry = searchParams.get("expiry") || null;
    const futCacheKey = `${url.origin}/api/nifty-future?q=${query}&e=${requestedExpiry || "auto"}`;
    const cachedFut = await matchCache(futCacheKey);
    if (cachedFut) return cachedFut;
    try {
      const today = formatDateIST();
      let expiryUsed = requestedExpiry || "current_month";
      let [searchRes, resolved] = await Promise.all([
        searchUpstoxFutures(env, query, expiryUsed),
        resolveCurrentFuture(env, query).catch(() => null)
      ]);

      // After monthly expiry, current_month returns empty/expired contracts — auto-roll to next_month
      const activeItems = (searchRes.data || []).filter((item) => {
        const exp = String(item.expiry || "").slice(0, 10);
        return !exp || exp >= today;
      });
      if (!requestedExpiry && activeItems.length === 0) {
        expiryUsed = "next_month";
        searchRes = await searchUpstoxFutures(env, query, expiryUsed);
      }

      const finalData = (searchRes.data || []).length > 0
        ? searchRes.data
        : (resolved ? [resolved] : []);

      const res = json({
        connected: true,
        statusCode: 200,
        expiryUsed,
        activeContract: resolved,
        data: finalData,
        meta_data: searchRes.meta
      }, { cacheSeconds: 600, request });
      await putCache(futCacheKey, res, 600);
      return res;
    } catch (err) {
      return apiError(err.message, err.status === 429 ? 429 : 502, {}, request);
    }
  }

  // ---- /api/futures-candles (BUG FIXED: dynamic current-month contract!) ----
  if (pathname === "/api/futures-candles") {
    const market = resolveMarket(searchParams.get("market") || "NIFTY50");
    const tf = resolveTimeframe(searchParams.get("timeframe") || "5m");
    const underlying = market?.futuresQuery || "NIFTY";

    try {
      const fut = await resolveCurrentFuture(env, underlying);
      const intra = await getUpstoxIntradayCandles(env, fut.instrumentKey, tf.id);
      const candles = intra.candles;

      const latestDate = candles.length ? toSessionDate(candles[candles.length - 1].time, "IST") : null;
      const today = formatDateIST();

      const sessionCandles = latestDate
        ? candles.filter((c) => toSessionDate(c.time, "IST") === latestDate)
        : [];

      let totalPV = 0;
      let totalVolume = 0;
      for (const c of sessionCandles) {
        const tp = (c.high + c.low + c.close) / 3;
        totalPV += tp * c.volume;
        totalVolume += c.volume;
      }
      const vwap = totalVolume > 0 ? totalPV / totalVolume : null;

      return json({
        connected: true,
        statusCode: 200,
        instrumentKey: fut.instrumentKey,
        tradingSymbol: fut.tradingSymbol,
        expiry: fut.expiry,
        lotSize: fut.lotSize,
        timeframe: tf.id,
        isCurrentSession: latestDate === today,
        vwapDate: latestDate,
        vwap: roundTo(vwap, 2),
        candles,
        message: latestDate === today ? "OK" : "Previous session data (market closed or pre-open)"
      }, { cacheSeconds: 30, request });
    } catch (err) {
      return apiError(err.message, err.status || 502, {}, request);
    }
  }

  // ---- /api/swing-levels (BUG FIXED: truly fetches 15m and 30m candles + dynamic futures!) ----
  if (pathname === "/api/swing-levels") {
    const market = resolveMarket(searchParams.get("market") || "NIFTY50");
    if (!market) return apiError("Unknown market", 400, {}, request);

    try {
      let instrumentKey = market.instrumentKey;
      let tradingSymbol = market.name;

      if (market.provider === "upstox" && market.supportsFutures && searchParams.get("source") !== "spot") {
        const fut = await resolveCurrentFuture(env, market.futuresQuery || "NIFTY");
        instrumentKey = fut.instrumentKey;
        tradingSymbol = fut.tradingSymbol;
      }

      const [res15, res30, res1h] = await Promise.all([
        market.provider === "coindcx"
          ? getCoindcxCandles(market.pair, "15m", 150)
          : getUpstoxCandles(env, instrumentKey, "15m", { origin: url.origin }),
        market.provider === "coindcx"
          ? getCoindcxCandles(market.pair, "30m", 150)
          : getUpstoxCandles(env, instrumentKey, "30m", { origin: url.origin }),
        market.provider === "coindcx"
          ? getCoindcxCandles(market.pair, "1h", 150)
          : getUpstoxCandles(env, instrumentKey, "1h", { origin: url.origin })
      ]);

      return json({
        connected: true,
        market: market.id,
        instrumentKey,
        tradingSymbol,
        timeframe15: calculateSwingLevels(res15.candles, 2),
        timeframe30: calculateSwingLevels(res30.candles, 2),
        timeframe60: calculateSwingLevels(res1h.candles, 2),
        message: "Confirmed multi-timeframe swing levels calculated"
      }, { cacheSeconds: 60, request });
    } catch (err) {
      return apiError(err.message, 502, {}, request);
    }
  }

  // ---- /api/indicators & /api/btc-indicators (Unified Engine + Series for Charts!) ----
  if (pathname === "/api/indicators" || pathname === "/api/btc-indicators") {
    const isBtcAlias = pathname === "/api/btc-indicators";
    const market = resolveMarket(searchParams.get("market") || (isBtcAlias ? "BTCINR" : "NIFTY50"));
    if (!market) return apiError("Unknown market", 400, {}, request);

    const tf = resolveTimeframe(searchParams.get("timeframe") || "5m");
    const includeSeries = searchParams.get("series") === "true" || searchParams.get("series") === "1";
    const completedOnly = searchParams.get("completed") !== "false";
    const rawMode = (searchParams.get("mode") || "balanced").toLowerCase();
    const mode = ["fast", "balanced", "strict"].includes(rawMode) ? rawMode : "balanced";
    const sourcePref = searchParams.get("source") || (market.supportsFutures ? "futures" : "spot");

    const cacheKey = `${url.origin}/api/indicators?m=${market.id}&tf=${tf.id}&s=${includeSeries ? 1 : 0}&c=${completedOnly ? 1 : 0}&src=${sourcePref}&mode=${mode}`;
    const cached = await matchCache(cacheKey);
    if (cached) return cached;

    try {
      let candleData;
      let resolvedInstrument = market.instrumentKey || market.pair;
      let tradingSymbol = market.name;
      let actualSource = market.provider;

      // For index futures, fetch futures candles so EMA/RSI/VWAP/Volume/Gann are all on the SAME instrument!
      if (market.provider === "upstox" && market.supportsFutures && sourcePref === "futures") {
        try {
          const fut = await resolveCurrentFuture(env, market.futuresQuery || "NIFTY");
          const futCandles = await getUpstoxCandles(env, fut.instrumentKey, tf.id, { origin: url.origin });
          if (futCandles.candles.length >= 60) {
            candleData = futCandles;
            resolvedInstrument = fut.instrumentKey;
            tradingSymbol = fut.tradingSymbol;
            actualSource = "upstox_futures";
          }
        } catch {
          // Graceful fallback to spot candles if futures lookup fails
        }
      }

      if (!candleData) {
        candleData = await fetchMarketCandles(env, market, tf.id, {
          limit: 250,
          origin: url.origin
        });
      }

      const rawCandles = candleData.candles;
      const evalCandles = completedOnly
        ? filterCompletedCandles(rawCandles, tf.ms)
        : rawCandles;

      if (evalCandles.length < 55) {
        return apiError("Not enough completed candle data for indicators", 503, {
          market: market.id,
          available: evalCandles.length
        }, request);
      }

      const bundle = computeIndicatorBundle(evalCandles, {
        sessionType: market.sessionType,
        gannStepMode: market.gannStepMode
      });

      const fresh = checkCandleFreshness(bundle.latest, market, tf.ms);
      const signalResult = evaluateSignal(bundle, {
        fresh,
        assetLabel: market.shortName,
        isOptionUnderlying: market.supportsOptions,
        mode,
        requireVolume: bundle.hasVolume,
        requireGann: mode === "strict"
      });

      const payload = {
        connected: true,
        market: market.id,
        name: market.name,
        tradingSymbol,
        provider: market.provider,
        dataSource: actualSource,
        instrument: resolvedInstrument,
        timeframe: tf.id,
        completedOnly,
        fresh,
        latestTime: new Date(bundle.latest.time).toISOString(),
        candlesCount: evalCandles.length,

        price: roundTo(bundle.price, 4),
        open: roundTo(bundle.latest.open, 4),
        high: roundTo(bundle.latest.high, 4),
        low: roundTo(bundle.latest.low, 4),

        ema9: roundTo(bundle.ema9, 4),
        ema21: roundTo(bundle.ema21, 4),
        ema50: roundTo(bundle.ema50, 4),
        rsi14: roundTo(bundle.rsi14, 2),
        vwap: roundTo(bundle.vwap, 4),
        vwapDate: bundle.vwapDate,
        atr14: roundTo(bundle.atr14, 4),
        macd: {
          line: roundTo(bundle.macd.line, 4),
          signal: roundTo(bundle.macd.signal, 4),
          histogram: roundTo(bundle.macd.histogram, 4)
        },
        bollinger: {
          upper: roundTo(bundle.bollinger.upper, 4),
          middle: roundTo(bundle.bollinger.middle, 4),
          lower: roundTo(bundle.bollinger.lower, 4),
          bandwidth: roundTo(bundle.bollinger.bandwidth, 2)
        },
        supertrend: {
          value: roundTo(bundle.supertrend.value, 4),
          direction: bundle.supertrend.direction
        },

        volume: roundTo(bundle.volume, 4),
        averageVolume: roundTo(bundle.averageVolume, 4),
        hasVolume: bundle.hasVolume,
        volumeConfirmed: bundle.volumeConfirmed,

        gann: bundle.gann,
        pivots: bundle.pivots,
        swings: {
          resistance1: bundle.swings.resistance1,
          resistance2: bundle.swings.resistance2,
          support1: bundle.swings.support1,
          support2: bundle.swings.support2
        },

        ...signalResult,
        tradingMode: market.provider === "coindcx" ? "PAPER_ONLY" : "HYBRID_GUARDED"
      };

      if (includeSeries) {
        const tail = Math.min(200, evalCandles.length);
        const start = evalCandles.length - tail;
        payload.chart = {
          candles: evalCandles.slice(start),
          ema9: bundle.series.ema9.slice(start),
          ema21: bundle.series.ema21.slice(start),
          ema50: bundle.series.ema50.slice(start),
          vwap: bundle.series.vwap.slice(start),
          rsi14: bundle.series.rsi14.slice(start),
          bbUpper: bundle.series.bollinger.upper.slice(start),
          bbLower: bundle.series.bollinger.lower.slice(start),
          supertrend: bundle.series.supertrend.value.slice(start),
          supertrendDir: bundle.series.supertrend.direction.slice(start)
        };
      }

      const ttl = market.provider === "coindcx" ? 25 : 45;
      const res = json(payload, { cacheSeconds: ttl, request });
      await putCache(cacheKey, res, ttl);
      return res;
    } catch (err) {
      return apiError(err.message, err.status === 429 ? 429 : 502, {
        market: market.id,
        signal: "WAIT"
      }, request);
    }
  }

  return null;
}
