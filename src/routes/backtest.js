// ============================================================
// Strategy Backtester Routes
// ============================================================

import { json, apiError, readJsonBody } from "../lib/http.js";
import { requireAdmin } from "../lib/auth.js";
import { requireDb } from "../lib/db.js";
import { resolveMarket, resolveTimeframe } from "../config/markets.js";
import { fetchMarketCandles } from "./market.js";
import { runBacktest } from "../lib/backtest.js";

export async function handleBacktestRoutes(request, env, url) {
  const { pathname, searchParams } = url;

  if (pathname === "/api/backtest" && request.method === "POST") {
    try {
      const body = (await readJsonBody(request)) || {};
      const market = resolveMarket(body.market || "BTCINR");
      if (!market) return apiError("Unknown market", 400, {}, request);
      const tf = resolveTimeframe(body.timeframe || "5m");

      const strategy = ["confluence", "ema_cross", "rsi_reversion", "supertrend"].includes(body.strategy)
        ? body.strategy
        : "confluence";

      const params = {
        strategy,
        initialCapital: Math.max(1000, Number(body.initialCapital || 100000)),
        allocationPct: Math.min(100, Math.max(5, Number(body.allocationPct || 25))),
        stopLossPct: Math.max(0.2, Math.min(20, Number(body.stopLossPct || 1.5))),
        takeProfitPct: Math.max(0.3, Math.min(50, Number(body.takeProfitPct || 3.0))),
        trailingSlPct: Math.max(0, Math.min(20, Number(body.trailingSlPct || 0))),
        feeBps: Math.max(0, Math.min(100, Number(body.feeBps || 5))),
        allowShort: body.allowShort !== false,
        sessionType: market.sessionType,
        gannStepMode: market.gannStepMode
      };

      const limit = Math.min(800, Math.max(100, Number(body.bars || 400)));
      const candleData = await fetchMarketCandles(env, market, tf.id, {
        limit,
        lookbackDays: Math.max(tf.lookbackDays, tf.id === "1d" ? 730 : 30),
        origin: url.origin
      });

      const result = runBacktest(candleData.candles, params);

      let savedId = null;
      if (body.save === true && env.DB) {
        const authErr = requireAdmin(request, env);
        if (authErr) return authErr;
        const db = requireDb(env);
        const ins = await db
          .prepare(
            `INSERT INTO backtest_runs
             (name, market, timeframe, strategy, params_json, metrics_json, equity_json,
              trades_count, net_pnl, win_rate, max_drawdown_pct)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            String(body.name || `${market.id} ${tf.id} ${strategy}`).slice(0, 120),
            market.id,
            tf.id,
            strategy,
            JSON.stringify(params),
            JSON.stringify(result.metrics),
            JSON.stringify(result.equityCurve),
            result.metrics.totalTrades,
            result.metrics.netPnl,
            result.metrics.winRate,
            result.metrics.maxDrawdownPct
          )
          .run();
        savedId = ins?.meta?.last_row_id || null;
      }

      return json({
        ok: true,
        connected: true,
        savedId,
        market: market.id,
        marketName: market.name,
        timeframe: tf.id,
        params,
        ...result
      }, { request });
    } catch (err) {
      return apiError(err.message, 400, {}, request);
    }
  }

  if (pathname === "/api/backtests") {
    try {
      const db = requireDb(env);
      if (request.method === "GET") {
        const { results } = await db
          .prepare(
            `SELECT id, name, market, timeframe, strategy, trades_count, net_pnl, win_rate, max_drawdown_pct, created_at
             FROM backtest_runs ORDER BY created_at DESC LIMIT 50`
          )
          .all();
        return json({ connected: true, runs: results || [] }, { request });
      }

      if (request.method === "DELETE") {
        const authErr = requireAdmin(request, env);
        if (authErr) return authErr;
        const id = Number(searchParams.get("id"));
        if (!Number.isInteger(id) || id <= 0) return apiError("Valid id required", 400, {}, request);
        await db.prepare("DELETE FROM backtest_runs WHERE id = ?").bind(id).run();
        return json({ ok: true, connected: true, deletedId: id }, { request });
      }

      return apiError("Method not allowed", 405, {}, request);
    } catch (err) {
      return apiError(err.message, 500, {}, request);
    }
  }

  return null;
}
