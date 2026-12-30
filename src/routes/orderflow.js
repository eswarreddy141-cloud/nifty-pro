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
      // 1. If a live Upstox WebSocket V3 collector is configured (ORDERFLOW_COLLECTOR_URL),
      //    read real tick-by-tick Quote Rule order flow directly from it.
      const collectorBase = String(env.ORDERFLOW_COLLECTOR_URL || "").trim().replace(/\/+$/, "");
      if (collectorBase && market.supportsFutures) {
        try {
          const tfMin = Math.max(1, Math.round(tf.ms / 60_000));
          const colQuery = market.futuresQuery || market.id;
          const colUrl = `${collectorBase}/summary?market=${encodeURIComponent(colQuery)}&minutes=240&tf=${tfMin}`;
          const colRes = await fetch(colUrl, { signal: AbortSignal.timeout(3500) });
          if (colRes.ok) {
            const col = await colRes.json();
            if (col?.ok && Number(col.tickCount) > 0 && Array.isArray(col.bars) && col.bars.length > 0) {
              const snap = col.snapshot || {};
              const barsOut = col.bars.map((b) => {
                const vol = Number(b.volume) || 0;
                const buy = Number(b.buyVol) || 0;
                const sell = Number(b.sellVol) || 0;
                const imb = sell > 0 ? Math.min(9.99, buy / sell) : (buy > 0 ? 9.99 : 1);
                const sig = imb >= 2 && b.close >= b.open ? "STRONG_BUY"
                  : imb <= 0.5 && b.close <= b.open ? "STRONG_SELL"
                  : b.delta > 0 ? "BUY" : b.delta < 0 ? "SELL" : "NEUTRAL";
                return {
                  time: b.time,
                  open: b.open,
                  high: b.high,
                  low: b.low,
                  close: b.close,
                  volume: vol,
                  estBuyVol: buy,
                  estSellVol: sell,
                  delta: Number(b.delta) || 0,
                  cvd: Number(b.cvd) || 0,
                  pressurePct: vol > 0 ? Math.round((buy / vol) * 1000) / 10 : 50,
                  imbalanceRatio: Math.round(imb * 100) / 100,
                  tradeCount: b.tradeCount || 0,
                  inCurrentSession: true,
                  signal: sig
                };
              });
              const totalBook = Number(snap.tbq || 0) + Number(snap.tsq || 0);
              const bookBuyPct = totalBook > 0 ? Math.round((Number(snap.tbq) / totalBook) * 1000) / 10 : 50;
              const colDepth = totalBook > 0 ? {
                available: true,
                totalBuyQty: Number(snap.tbq || 0),
                totalSellQty: Number(snap.tsq || 0),
                bookBuyPct,
                bookSellPct: Math.round((100 - bookBuyPct) * 10) / 10,
                bookBias: bookBuyPct >= 62 ? "STRONG_BID_BOOK" : bookBuyPct >= 54 ? "BID_HEAVY" : bookBuyPct <= 38 ? "STRONG_ASK_BOOK" : bookBuyPct <= 46 ? "ASK_HEAVY" : "BALANCED",
                bestBid: snap.bestBid || null,
                bestAsk: snap.bestAsk || null,
                spread: snap.bestBid && snap.bestAsk ? Math.round((snap.bestAsk - snap.bestBid) * 100) / 100 : null,
                bids: [],
                asks: []
              } : { available: false };

              const colResOut = json({
                connected: true,
                market: market.id,
                name: market.name,
                tradingSymbol: col.symbol || market.name,
                provider: market.provider,
                dataSource: "upstox_ws_v3",
                instrument: col.instrumentKey || instrumentKey,
                timeframe: tf.id,
                hasVolume: true,
                sessionDate: new Date(snap.ts || Date.now()).toISOString().slice(0, 10),
                tradeStats: {
                  tradeCount: col.tickCount,
                  buyTrades: null,
                  sellTrades: null,
                  buyVol: col.buyVol,
                  sellVol: col.sellVol,
                  delta: col.delta,
                  buyPct: col.buyPct,
                  sellPct: col.sellPct,
                  spanMinutes: 240
                },
                dataQuality: {
                  candles: "REAL_EXCHANGE_OHLCV",
                  orderFlowDelta: "UPSTOX_WS_V3_QUOTE_RULE",
                  marketDepth: colDepth.available ? "REAL_EXCHANGE_DEPTH" : "UNAVAILABLE"
                },
                summary: {
                  signal: col.buyPct >= 58 ? "STRONG_BUY_FLOW" : col.sellPct >= 58 ? "STRONG_SELL_FLOW" : col.buyPct >= 52 ? "BUY_PRESSURE" : col.sellPct >= 52 ? "SELL_PRESSURE" : "NEUTRAL",
                  buyPressurePct: col.buyPct,
                  sellPressurePct: col.sellPct,
                  sessionBuyVol: col.buyVol,
                  sessionSellVol: col.sellVol,
                  sessionDelta: col.delta,
                  cvd: col.delta,
                  strongBuyBars: barsOut.filter((b) => b.signal === "STRONG_BUY").length,
                  strongSellBars: barsOut.filter((b) => b.signal === "STRONG_SELL").length,
                  latestImbalance: barsOut[barsOut.length - 1]?.imbalanceRatio ?? 1,
                  absorptionDetected: false
                },
                marketDepth: colDepth,
                footprint: null,
                bars: barsOut.slice(-maxBars)
              }, { cacheSeconds: 5, request });
              await putCache(cacheKey, colResOut, 5);
              return colResOut;
            }
          }
        } catch {
          // Collector unreachable or asleep — fall back safely to Upstox REST below
        }
      }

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
