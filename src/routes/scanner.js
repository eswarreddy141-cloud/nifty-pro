// ============================================================
// Multi-Market / Multi-Timeframe Scanner & Watchlist Routes
// ============================================================

import { json, apiError, readJsonBody, roundTo } from "../lib/http.js";
import { requireAdmin, isAuthorized } from "../lib/auth.js";
import { requireDb } from "../lib/db.js";
import { resolveMarket, resolveTimeframe, listMarkets } from "../config/markets.js";
import { fetchMarketCandles } from "./market.js";
import { filterCompletedCandles, computeIndicatorBundle } from "../lib/indicators.js";
import { evaluateSignal } from "../lib/signals.js";

export async function handleScannerRoutes(request, env, url) {
  const { pathname, searchParams } = url;

  // ---- /api/scanner (scan multiple markets & timeframes) ----
  if (pathname === "/api/scanner") {
    const tf = resolveTimeframe(searchParams.get("timeframe") || "5m");
    const group = (searchParams.get("group") || "all").toLowerCase();
    const mode = ["fast", "balanced", "strict"].includes((searchParams.get("mode") || "balanced").toLowerCase())
      ? searchParams.get("mode").toLowerCase()
      : "balanced";
    const customList = searchParams.get("markets");

    let targets;
    if (customList) {
      targets = customList
        .split(",")
        .map((id) => resolveMarket(id))
        .filter(Boolean)
        .slice(0, 12);
    } else {
      targets = listMarkets().filter((m) => {
        if (group === "crypto") return m.assetClass === "crypto";
        if (group === "indian" || group === "nse") return m.provider === "upstox";
        if (group === "indices") return m.assetClass === "index";
        if (group === "equities") return m.assetClass === "equity";
        // "all": prioritize top 9 to stay fast inside Worker CPU/subrequest budgets
        return ["NIFTY50", "BANKNIFTY", "SENSEX", "FINNIFTY", "RELIANCE", "BTCINR", "ETHINR", "SOLINR", "XRPINR"].includes(m.id);
      });
    }

    const results = await Promise.all(
      targets.map(async (market) => {
        try {
          const data = await fetchMarketCandles(env, market, tf.id, {
            limit: 160,
            origin: url.origin
          });
          const completed = filterCompletedCandles(data.candles, tf.ms);
          const evalCandles = completed.length >= 55 ? completed : data.candles;
          if (evalCandles.length < 55) {
            return {
              market: market.id,
              name: market.name,
              assetClass: market.assetClass,
              provider: market.provider,
              connected: false,
              error: "Insufficient candles"
            };
          }
          const bundle = computeIndicatorBundle(evalCandles, {
            sessionType: market.sessionType,
            gannStepMode: market.gannStepMode
          });
          const sig = evaluateSignal(bundle, {
            fresh: true,
            assetLabel: market.shortName,
            isOptionUnderlying: market.supportsOptions,
            mode,
            requireVolume: bundle.hasVolume,
            requireGann: mode === "strict"
          });
          const prevClose = bundle.previous?.close || bundle.price;
          const barChangePct = prevClose > 0 ? ((bundle.price - prevClose) / prevClose) * 100 : 0;

          return {
            market: market.id,
            name: market.name,
            assetClass: market.assetClass,
            provider: market.provider,
            connected: true,
            price: roundTo(bundle.price, 4),
            barChangePct: roundTo(barChangePct, 2),
            rsi14: roundTo(bundle.rsi14, 2),
            ema9: roundTo(bundle.ema9, 2),
            ema21: roundTo(bundle.ema21, 2),
            vwap: roundTo(bundle.vwap, 2),
            supertrend: bundle.supertrend.direction,
            volumeConfirmed: bundle.volumeConfirmed,
            signal: sig.signal,
            bias: sig.bias,
            score: sig.score,
            confidence: sig.confidence,
            strength: sig.strength,
            latestTime: new Date(bundle.latest.time).toISOString()
          };
        } catch (err) {
          return {
            market: market.id,
            name: market.name,
            assetClass: market.assetClass,
            provider: market.provider,
            connected: false,
            error: err.message
          };
        }
      })
    );

    // Sort by highest absolute signal score first
    results.sort((a, b) => Math.abs(b.score || 0) - Math.abs(a.score || 0));

    return json({
      connected: true,
      timeframe: tf.id,
      group,
      scannedAt: new Date().toISOString(),
      count: results.length,
      results
    }, { cacheSeconds: 30, request });
  }

  // ---- /api/watchlist ----
  if (pathname === "/api/watchlist") {
    try {
      const db = requireDb(env);

      if (request.method === "GET") {
        const { results } = await db
          .prepare("SELECT * FROM watchlist ORDER BY id ASC")
          .all();
        return json({ connected: true, items: results || [] }, { request });
      }

      if (request.method === "POST") {
        const authErr = requireAdmin(request, env);
        if (authErr) return authErr;
        const body = await readJsonBody(request);
        const market = resolveMarket(body?.symbol || body?.market);
        if (!market) return apiError("Unknown market symbol", 400, {}, request);

        await db
          .prepare(
            `INSERT OR IGNORE INTO watchlist
             (symbol, display_name, provider, asset_class, instrument_key, pair)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .bind(
            market.id,
            market.name,
            market.provider,
            market.assetClass,
            market.instrumentKey || null,
            market.pair || null
          )
          .run();

        const { results } = await db.prepare("SELECT * FROM watchlist ORDER BY id ASC").all();
        return json({ ok: true, connected: true, items: results || [] }, { status: 201, request });
      }

      if (request.method === "DELETE") {
        const authErr = requireAdmin(request, env);
        if (authErr) return authErr;
        const symbol = (searchParams.get("symbol") || "").toUpperCase();
        if (!symbol) return apiError("symbol query param required", 400, {}, request);
        await db.prepare("DELETE FROM watchlist WHERE symbol = ?").bind(symbol).run();
        const { results } = await db.prepare("SELECT * FROM watchlist ORDER BY id ASC").all();
        return json({ ok: true, connected: true, items: results || [] }, { request });
      }

      return apiError("Method not allowed", 405, {}, request);
    } catch (err) {
      return apiError(err.message, 500, { authenticated: isAuthorized(request, env) }, request);
    }
  }

  return null;
}
