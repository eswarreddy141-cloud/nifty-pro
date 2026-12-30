// ============================================================
// Order Flow & Footprint API Route
// GET /api/orderflow?market=NIFTY50&timeframe=5m&bars=36&levels=8
// ============================================================

import { json, apiError, matchCache, putCache } from "../lib/http.js";
import { resolveMarket, resolveTimeframe } from "../config/markets.js";
import {
  getUpstoxCandles,
  getUpstoxQuotes,
  resolveCurrentFuture
} from "../providers/upstox.js";
import {
  getCoindcxCandles,
  getCoindcxTrades,
  getCoindcxOrderbook
} from "../providers/coindcx.js";
import {
  computeOrderFlow,
  computeRealTradeOrderFlow,
  summarizeMarketDepth,
  summarizeCoindcxOrderbook
} from "../lib/orderflow.js";

export async function handleOrderFlowRoutes(request, env, url) {
  if (url.pathname !== "/api/orderflow") return null;

  const { searchParams } = url;
  const market = resolveMarket(searchParams.get("market") || "NIFTY50");
  if (!market) return apiError("Unknown market", 400, {}, request);

  const tf = resolveTimeframe(searchParams.get("timeframe") || "5m");
  const maxBars = Math.min(80, Math.max(12, Number(searchParams.get("bars") || 36)));
  const levels = Math.min(14, Math.max(5, Number(searchParams.get("levels") || 8)));
  const footprintBars = Math.min(10, Math.max(4, Number(searchParams.get("fpBars") || 8)));

  const cacheKey = `${url.origin}/api/orderflow?m=${market.id}&tf=${tf.id}&b=${maxBars}&l=${levels}&fp=${footprintBars}`;
  const cached = await matchCache(cacheKey);
  if (cached) return cached;

  try {
    let instrumentKey = market.instrumentKey || market.pair;
    let quoteKey = market.quoteKey || null;
    let tradingSymbol = market.name;
    let dataSource = market.provider;
    let marketDepth = { available: false };
    let analysis = null;
    let orderFlowMode = "ESTIMATED_FROM_OHLCV";
    let depthMode = "UNAVAILABLE";

    if (market.provider === "coindcx") {
      // Collect 100% REAL executed trades (with aggressor maker/taker side)
      // and 100% REAL live 50-level order book from CoinDCX public API.
      const [trades, book] = await Promise.all([
        getCoindcxTrades(market.pair, 500).catch(() => []),
        getCoindcxOrderbook(market.pair).catch(() => null)
      ]);
      dataSource = "coindcx_realtime_trades";
      marketDepth = summarizeCoindcxOrderbook(book);
      depthMode = marketDepth.available ? "REAL_ORDERBOOK" : "UNAVAILABLE";

      if (trades.length > 0) {
        analysis = computeRealTradeOrderFlow(trades, {
          intervalMs: tf.ms,
          footprintBars,
          priceLevels: levels,
          imbalanceThreshold: 2.0
        });
        orderFlowMode = "REAL_EXCHANGE_TRADES";
      } else {
        // Fallback only if trade_history returned empty
        const cRes = await getCoindcxCandles(market.pair, tf.id, 120);
        if (!cRes.candles.length) {
          return apiError("No trade or candle data available for order flow analysis", 503, {
            market: market.id
          }, request);
        }
        analysis = computeOrderFlow(cRes.candles.slice(-120), {
          sessionType: market.sessionType,
          footprintBars,
          priceLevels: levels,
          imbalanceThreshold: 2.0
        });
        orderFlowMode = "ESTIMATED_FROM_OHLCV";
        dataSource = "coindcx";
      }
    } else {
      // Prefer active futures contract for indices so we get REAL volume + 5-level book depth!
      if (market.supportsFutures) {
        try {
          const fut = await resolveCurrentFuture(env, market.futuresQuery || "NIFTY");
          if (fut?.instrumentKey) {
            instrumentKey = fut.instrumentKey;
            quoteKey = null; // match first key returned for futures quote
            tradingSymbol = fut.tradingSymbol;
            dataSource = "upstox_futures";
          }
        } catch {
          // Fall back to spot if futures resolution fails
        }
      }

      const [cRes, qRes] = await Promise.all([
        getUpstoxCandles(env, instrumentKey, tf.id, { lookbackDays: Math.max(3, tf.lookbackDays) }),
        getUpstoxQuotes(env, instrumentKey).catch(() => ({}))
      ]);
      const candles = cRes.candles;

      const quoteObj = (quoteKey && qRes[quoteKey]) || Object.values(qRes || {})[0] || null;
      marketDepth = summarizeMarketDepth(quoteObj);
      depthMode = marketDepth.available ? "REAL_EXCHANGE_DEPTH" : "UNAVAILABLE";

      if (!candles.length) {
        return apiError("No candle data available for order flow analysis", 503, {
          market: market.id
        }, request);
      }

      analysis = computeOrderFlow(candles.slice(-120), {
        sessionType: market.sessionType,
        footprintBars,
        priceLevels: levels,
        imbalanceThreshold: 2.0
      });
      orderFlowMode = "ESTIMATED_FROM_OHLCV";
    }

    const trimmedBars = analysis.bars.slice(-maxBars);

    const res = json({
      connected: true,
      market: market.id,
      name: market.name,
      tradingSymbol,
      provider: market.provider,
      dataSource,
      instrument: instrumentKey,
      timeframe: tf.id,
      hasVolume: analysis.hasVolume,
      sessionDate: analysis.sessionDate,
      tradeStats: analysis.tradeStats || null,
      dataQuality: {
        candles: "REAL_EXCHANGE_OHLCV",
        orderFlowDelta: orderFlowMode,
        marketDepth: depthMode
      },
      summary: analysis.summary,
      marketDepth,
      footprint: analysis.footprint,
      bars: trimmedBars
    }, { cacheSeconds: 8, request });

    await putCache(cacheKey, res, 8);
    return res;
  } catch (err) {
    return apiError(err.message, err.status === 429 ? 429 : 502, {
      market: market.id,
      retryAfterSeconds: err.retryAfterSeconds || null
    }, request);
  }
}
