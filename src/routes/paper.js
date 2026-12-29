// ============================================================
// Paper Trading Engine: Entry, Exit, Trailing SL, Journal, Analytics
// ============================================================

import { json, apiError, readJsonBody, roundTo } from "../lib/http.js";
import { requireAdmin } from "../lib/auth.js";
import { requireDb, ensurePaperAccount, getAllSettings } from "../lib/db.js";
import { resolveMarket, resolveTimeframe } from "../config/markets.js";
import { fetchMarketCandles, getMarketLatestPrice } from "./market.js";
import { filterCompletedCandles, computeIndicatorBundle } from "../lib/indicators.js";
import { evaluateSignal } from "../lib/signals.js";
import { dispatchAlert } from "../lib/alerts.js";

/**
 * Atomically close an open paper trade and credit capital + realized P&L.
 */
async function closePaperTradeAtomic(env, trade, exitPrice, exitReason, feeBps = 5) {
  const db = requireDb(env);
  const price = Number(exitPrice);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("Invalid exit price");
  }

  const entry = Number(trade.entry_price);
  const qty = Number(trade.quantity);
  const allocated = Number(trade.allocated_capital);
  const grossPnl = trade.side === "BUY" ? (price - entry) * qty : (entry - price) * qty;
  const exitFee = price * qty * (Number(feeBps) / 10000);
  const totalFees = Number(trade.fees || 0) + exitFee;
  const netPnl = grossPnl - totalFees;
  const pnlPct = allocated > 0 ? (netPnl / allocated) * 100 : 0;
  const creditAmount = Math.max(0, allocated + grossPnl - exitFee);

  const results = await db.batch([
    db.prepare(
      `UPDATE paper_trades
       SET status = 'CLOSED',
           exit_price = ?,
           realized_pnl = ?,
           realized_pnl_pct = ?,
           fees = ?,
           exit_reason = ?,
           closed_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'OPEN'`
    ).bind(
      roundTo(price, 4),
      roundTo(netPnl, 2),
      roundTo(pnlPct, 2),
      roundTo(totalFees, 2),
      exitReason || "MANUAL",
      trade.id
    ),
    db.prepare(
      `INSERT INTO paper_account (id, initial_capital, available_capital, realized_pnl)
       SELECT 1, 0, 0, 0 WHERE changes() <> 1`
    ),
    db.prepare(
      `UPDATE paper_account
       SET available_capital = available_capital + ?,
           realized_pnl = realized_pnl + ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 1`
    ).bind(roundTo(creditAmount, 2), roundTo(netPnl, 2))
  ]);

  if (results[0]?.meta?.changes !== 1) {
    throw new Error("Trade is already closed or missing");
  }

  return {
    tradeId: trade.id,
    market: trade.market,
    side: trade.side,
    entryPrice: entry,
    exitPrice: roundTo(price, 4),
    exitReason,
    grossPnl: roundTo(grossPnl, 2),
    fees: roundTo(totalFees, 2),
    netPnl: roundTo(netPnl, 2),
    pnlPct: roundTo(pnlPct, 2),
    creditAmount: roundTo(creditAmount, 2)
  };
}

/**
 * Automated SL / Trailing SL / Target monitor (used by Cron Trigger and /api/paper-tick).
 */
export async function evaluateOpenPaperTrades(env) {
  if (!env.DB) return { checked: 0, closed: [], updated: [] };
  const settings = await getAllSettings(env);
  if (settings.auto_paper_exit_enabled === "false") {
    return { checked: 0, skipped: "auto_paper_exit_enabled is false", closed: [], updated: [] };
  }

  const feeBps = Number(settings.default_paper_fee_bps || 5);
  const { results: openTrades } = await env.DB
    .prepare("SELECT * FROM paper_trades WHERE status = 'OPEN'")
    .all();

  if (!openTrades?.length) {
    return { checked: 0, closed: [], updated: [] };
  }

  const priceCache = new Map();
  const closed = [];
  const updated = [];

  for (const trade of openTrades) {
    const market = resolveMarket(trade.market);
    if (!market) continue;

    let price;
    try {
      if (priceCache.has(market.id)) {
        price = priceCache.get(market.id);
      } else {
        const quote = await getMarketLatestPrice(env, market);
        price = Number(quote.price);
        priceCache.set(market.id, price);
      }
    } catch {
      continue;
    }

    if (!Number.isFinite(price) || price <= 0) continue;

    const isBuy = trade.side === "BUY";
    let stopLoss = trade.stop_loss !== null ? Number(trade.stop_loss) : null;
    const t1 = trade.target1 !== null ? Number(trade.target1) : null;
    const t2 = trade.target2 !== null ? Number(trade.target2) : null;
    const t3 = trade.target3 !== null ? Number(trade.target3) : null;
    const finalTarget = t3 ?? t2 ?? t1;
    const trailPct = Number(trade.trailing_sl_pct || 0);

    let highest = Number(trade.highest_price || trade.entry_price);
    let lowest = Number(trade.lowest_price || trade.entry_price);
    let slChanged = false;

    if (price > highest) highest = price;
    if (price < lowest) lowest = price;

    // Update trailing stop-loss if enabled
    if (trailPct > 0) {
      if (isBuy) {
        const candidateSl = roundTo(highest * (1 - trailPct / 100), 4);
        if (stopLoss === null || candidateSl > stopLoss) {
          stopLoss = candidateSl;
          slChanged = true;
        }
      } else {
        const candidateSl = roundTo(lowest * (1 + trailPct / 100), 4);
        if (stopLoss === null || candidateSl < stopLoss) {
          stopLoss = candidateSl;
          slChanged = true;
        }
      }
    }

    // Check exit conditions
    let exitReason = null;
    if (isBuy) {
      if (stopLoss !== null && price <= stopLoss) {
        exitReason = trailPct > 0 && stopLoss > Number(trade.initial_stop_loss || 0) ? "TRAILING_SL" : "STOP_LOSS";
      } else if (finalTarget !== null && price >= finalTarget) {
        exitReason = t3 ? "TARGET_3" : t2 ? "TARGET_2" : "TARGET_1";
      }
    } else {
      if (stopLoss !== null && price >= stopLoss) {
        exitReason = trailPct > 0 && stopLoss < Number(trade.initial_stop_loss || Infinity) ? "TRAILING_SL" : "STOP_LOSS";
      } else if (finalTarget !== null && price <= finalTarget) {
        exitReason = t3 ? "TARGET_3" : t2 ? "TARGET_2" : "TARGET_1";
      }
    }

    if (exitReason) {
      try {
        const result = await closePaperTradeAtomic(env, trade, price, exitReason, feeBps);
        closed.push(result);
        await dispatchAlert(env, {
          market: trade.market,
          eventType: `PAPER_EXIT_${exitReason}`,
          message: `Paper ${trade.side} ${trade.market} CLOSED (${exitReason})\nExit: ₹${result.exitPrice} | Net P&L: ₹${result.netPnl} (${result.pnlPct}%)`,
          channel: "all",
          payload: result
        });
      } catch {
        // Ignore race condition if already closed manually
      }
    } else if (slChanged || highest !== Number(trade.highest_price) || lowest !== Number(trade.lowest_price)) {
      await env.DB
        .prepare(
          `UPDATE paper_trades
           SET stop_loss = ?, highest_price = ?, lowest_price = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'OPEN'`
        )
        .bind(stopLoss, highest, lowest, trade.id)
        .run();
      if (slChanged) {
        updated.push({ tradeId: trade.id, market: trade.market, newStopLoss: stopLoss, currentPrice: price });
      }
    }
  }

  return { checked: openTrades.length, closed, updated };
}

export async function handlePaperRoutes(request, env, url) {
  const { pathname, searchParams } = url;

  // ---- /api/paper-account ----
  if (pathname === "/api/paper-account") {
    try {
      const db = requireDb(env);
      const account = await ensurePaperAccount(env);
      const { results: openTrades } = await db
        .prepare("SELECT * FROM paper_trades WHERE status = 'OPEN' ORDER BY opened_at DESC")
        .all();

      const statsRow = await db
        .prepare(
          `SELECT
             COUNT(*) AS total_closed,
             SUM(CASE WHEN realized_pnl > 0 THEN 1 ELSE 0 END) AS wins,
             SUM(CASE WHEN realized_pnl <= 0 THEN 1 ELSE 0 END) AS losses,
             COALESCE(SUM(realized_pnl), 0) AS total_pnl,
             COALESCE(SUM(fees), 0) AS total_fees
           FROM paper_trades WHERE status = 'CLOSED'`
        )
        .first();

      const allocatedInOpen = (openTrades || []).reduce((s, t) => s + Number(t.allocated_capital || 0), 0);
      const equity = Number(account.available_capital || 0) + allocatedInOpen;
      const totalClosed = Number(statsRow?.total_closed || 0);
      const wins = Number(statsRow?.wins || 0);

      return json({
        connected: true,
        tradingMode: "PAPER_ONLY",
        account,
        summary: {
          equity: roundTo(equity, 2),
          allocatedInOpen: roundTo(allocatedInOpen, 2),
          totalReturnPct: Number(account.initial_capital) > 0
            ? roundTo(((equity - Number(account.initial_capital)) / Number(account.initial_capital)) * 100, 2)
            : 0,
          openCount: (openTrades || []).length,
          totalClosed,
          wins,
          losses: Number(statsRow?.losses || 0),
          winRate: totalClosed > 0 ? roundTo((wins / totalClosed) * 100, 2) : 0,
          totalRealizedPnl: roundTo(Number(statsRow?.total_pnl || 0), 2),
          totalFees: roundTo(Number(statsRow?.total_fees || 0), 2)
        },
        openTrades: openTrades || []
      }, { request });
    } catch (err) {
      return apiError(err.message, 500, {}, request);
    }
  }

  // ---- /api/paper-trades (list all / filter by status or market) ----
  if (pathname === "/api/paper-trades") {
    try {
      const db = requireDb(env);
      const status = (searchParams.get("status") || "ALL").toUpperCase();
      const market = searchParams.get("market");
      const limit = Math.min(200, Math.max(10, Number(searchParams.get("limit") || 100)));

      const clauses = [];
      const binds = [];
      if (["OPEN", "CLOSED", "CANCELLED"].includes(status)) {
        clauses.push("status = ?");
        binds.push(status);
      }
      if (market) {
        clauses.push("market = ?");
        binds.push(market.toUpperCase());
      }

      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const sql = `SELECT * FROM paper_trades ${where} ORDER BY opened_at DESC LIMIT ?`;
      const { results } = await db.prepare(sql).bind(...binds, limit).all();

      return json({
        connected: true,
        count: (results || []).length,
        trades: results || []
      }, { request });
    } catch (err) {
      return apiError(err.message, 500, {}, request);
    }
  }

  // ---- /api/paper-entry (POST, auth required; supports signal-gated & manual modes) ----
  if (pathname === "/api/paper-entry") {
    if (request.method !== "POST") return apiError("POST required", 405, {}, request);
    const authErr = requireAdmin(request, env);
    if (authErr) return authErr;

    try {
      const db = requireDb(env);
      await ensurePaperAccount(env);
      const settings = await getAllSettings(env);
      const body = (await readJsonBody(request)) || {};

      const market = resolveMarket(body.market || "BTCINR");
      if (!market) return apiError("Unknown market", 400, {}, request);

      const tf = resolveTimeframe(body.timeframe || "5m");
      const mode = String(body.mode || "signal").toLowerCase(); // "signal" | "manual"
      const allocation = Number(body.allocation || settings.default_allocation || 10000);
      const maxOpen = Number(settings.max_open_paper_trades || 5);
      const feeBps = Number(settings.default_paper_fee_bps || 5);

      if (!Number.isFinite(allocation) || allocation < 100) {
        return apiError("Invalid allocation amount (minimum ₹100)", 400, {}, request);
      }

      let side;
      let price;
      let stopLoss;
      let target1;
      let target2;
      let target3 = null;
      let signalName = "MANUAL";
      let signalScore = null;
      let trailingSlPct = Number(body.trailingSlPct || 0) || null;

      if (mode === "manual") {
        side = String(body.side || "BUY").toUpperCase();
        if (!["BUY", "SELL"].includes(side)) {
          return apiError("side must be BUY or SELL", 400, {}, request);
        }
        if (Number(body.entryPrice) > 0) {
          price = Number(body.entryPrice);
        } else {
          const quote = await getMarketLatestPrice(env, market);
          price = Number(quote.price);
        }
        if (!Number.isFinite(price) || price <= 0) {
          return apiError("Could not determine entry price", 502, {}, request);
        }
        stopLoss = body.stopLoss !== undefined && body.stopLoss !== "" && body.stopLoss !== null
          ? Number(body.stopLoss)
          : roundTo(side === "BUY" ? price * 0.98 : price * 1.02, 4);
        target1 = body.target1 !== undefined && body.target1 !== "" && body.target1 !== null
          ? Number(body.target1)
          : roundTo(side === "BUY" ? price * 1.03 : price * 0.97, 4);
        target2 = body.target2 !== undefined && body.target2 !== "" && body.target2 !== null
          ? Number(body.target2)
          : roundTo(side === "BUY" ? price * 1.05 : price * 0.95, 4);
        target3 = body.target3 !== undefined && body.target3 !== "" && body.target3 !== null
          ? Number(body.target3)
          : null;
      } else {
        // Strict signal-confirmed paper entry (backward compatible with v1 /api/paper-entry)
        const candleData = await fetchMarketCandles(env, market, tf.id, { limit: 220, origin: url.origin });
        const completed = filterCompletedCandles(candleData.candles, tf.ms);
        if (completed.length < 55) {
          return apiError("Insufficient completed candles", 503, {}, request);
        }
        const latest = completed[completed.length - 1];
        const age = Date.now() - (latest.time + tf.ms);
        const fresh = market.provider !== "coindcx" || (age >= -tf.ms && age <= Math.max(15 * 60_000, tf.ms * 3));
        if (!fresh) {
          return apiError("Market data is stale", 409, { signal: "WAIT" }, request);
        }

        const bundle = computeIndicatorBundle(completed, {
          sessionType: market.sessionType,
          gannStepMode: market.gannStepMode
        });
        const sig = evaluateSignal(bundle, {
          fresh,
          assetLabel: market.shortName,
          isOptionUnderlying: market.supportsOptions,
          requireVolume: bundle.hasVolume,
          requireGann: true
        });

        if (sig.signal === "WAIT" || !sig.side) {
          return apiError("No confirmed signal", 409, {
            signal: "WAIT",
            score: sig.score,
            confidence: sig.confidence,
            checks: sig.checks
          }, request);
        }

        side = sig.side;
        price = latest.close;
        signalName = sig.signal;
        signalScore = sig.score;
        stopLoss = sig.tradePlan?.stopLoss ?? roundTo(side === "BUY" ? price * 0.98 : price * 1.02, 4);
        target1 = sig.tradePlan?.target1 ?? roundTo(side === "BUY" ? price * 1.03 : price * 0.97, 4);
        target2 = sig.tradePlan?.target2 ?? roundTo(side === "BUY" ? price * 1.05 : price * 0.95, 4);
        target3 = sig.tradePlan?.target3 ?? null;
      }

      // Check account balance & max open positions
      const account = await db.prepare("SELECT * FROM paper_account WHERE id = 1").first();
      if (!account || Number(account.available_capital) < allocation) {
        return apiError("Insufficient virtual capital", 409, {
          availableCapital: account?.available_capital ?? 0,
          required: allocation
        }, request);
      }

      const openCountRow = await db
        .prepare("SELECT COUNT(*) AS cnt FROM paper_trades WHERE status = 'OPEN'")
        .first();
      if (Number(openCountRow?.cnt || 0) >= maxOpen) {
        return apiError(`Maximum open paper trades reached (${maxOpen})`, 409, {}, request);
      }

      const dupRow = await db
        .prepare("SELECT id FROM paper_trades WHERE status = 'OPEN' AND market = ? LIMIT 1")
        .bind(market.id)
        .first();
      if (dupRow && !body.allowDuplicate) {
        return apiError(`Open paper trade already exists for ${market.id}`, 409, {
          existingTradeId: dupRow.id
        }, request);
      }

      const entryFee = roundTo(allocation * (feeBps / 10000), 2);
      const quantity = allocation / price;

      const results = await db.batch([
        db.prepare(
          `UPDATE paper_account
           SET available_capital = available_capital - ?,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = 1 AND available_capital >= ?`
        ).bind(allocation, allocation),
        db.prepare(
          `INSERT INTO paper_account (id, initial_capital, available_capital, realized_pnl)
           SELECT 1, 0, 0, 0 WHERE changes() <> 1`
        ),
        db.prepare(
          `INSERT INTO paper_trades
           (market, symbol, instrument_key, provider, asset_class, side, entry_price, quantity,
            allocated_capital, stop_loss, initial_stop_loss, trailing_sl_pct, highest_price, lowest_price,
            target1, target2, target3, fees, status, signal_score, timeframe, notes, tags)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?)`
        ).bind(
          market.id,
          body.symbol || market.name,
          body.instrumentKey || market.instrumentKey || market.pair || null,
          market.provider,
          market.assetClass,
          side,
          roundTo(price, 4),
          quantity,
          roundTo(allocation, 2),
          stopLoss,
          stopLoss,
          trailingSlPct,
          roundTo(price, 4),
          roundTo(price, 4),
          target1,
          target2,
          target3,
          entryFee,
          signalScore,
          tf.id,
          body.notes ? String(body.notes).slice(0, 1000) : null,
          body.tags ? String(body.tags).slice(0, 200) : null
        )
      ]);

      const tradeId = results[2]?.meta?.last_row_id || null;

      await dispatchAlert(env, {
        market: market.id,
        timeframe: tf.id,
        eventType: "PAPER_ENTRY",
        message: `Paper ${side} ${market.id} OPENED (${signalName})\nEntry: ₹${roundTo(price, 2)} | SL: ₹${stopLoss} | T1: ₹${target1} | Alloc: ₹${allocation}`,
        channel: "all",
        payload: { tradeId, side, price, stopLoss, target1, target2, target3, allocation }
      });

      return json({
        ok: true,
        connected: true,
        tradingMode: "PAPER_ONLY",
        tradeId,
        market: market.id,
        mode,
        signal: signalName,
        side,
        entryPrice: roundTo(price, 4),
        quantity: roundTo(quantity, 6),
        allocation: roundTo(allocation, 2),
        entryFee,
        stopLoss,
        trailingSlPct,
        target1,
        target2,
        target3,
        message: "Paper trade opened"
      }, { status: 201, request });
    } catch (err) {
      return apiError(err.message || "Paper entry failed", 409, {}, request);
    }
  }

  // ---- /api/paper-exit (POST, manual close of open paper trade) ----
  if (pathname === "/api/paper-exit") {
    if (request.method !== "POST") return apiError("POST required", 405, {}, request);
    const authErr = requireAdmin(request, env);
    if (authErr) return authErr;

    try {
      const db = requireDb(env);
      const settings = await getAllSettings(env);
      const body = (await readJsonBody(request)) || {};
      const tradeId = Number(body.tradeId || body.id);
      if (!Number.isInteger(tradeId) || tradeId <= 0) {
        return apiError("Valid tradeId required", 400, {}, request);
      }

      const trade = await db
        .prepare("SELECT * FROM paper_trades WHERE id = ? AND status = 'OPEN'")
        .bind(tradeId)
        .first();
      if (!trade) return apiError("Open paper trade not found", 404, {}, request);

      let exitPrice = Number(body.exitPrice);
      if (!Number.isFinite(exitPrice) || exitPrice <= 0) {
        const market = resolveMarket(trade.market);
        if (!market) return apiError("Cannot resolve market to fetch exit price; provide exitPrice", 400, {}, request);
        const q = await getMarketLatestPrice(env, market);
        exitPrice = Number(q.price);
      }

      const feeBps = Number(settings.default_paper_fee_bps || 5);
      const result = await closePaperTradeAtomic(env, trade, exitPrice, body.reason || "MANUAL", feeBps);

      return json({
        ok: true,
        connected: true,
        ...result,
        message: "Paper trade closed"
      }, { request });
    } catch (err) {
      return apiError(err.message, 409, {}, request);
    }
  }

  // ---- /api/paper-modify (PATCH/POST: update SL, trailing SL, targets, or journal notes/tags/rating) ----
  if (pathname === "/api/paper-modify" || pathname === "/api/paper-journal") {
    if (!["POST", "PATCH", "PUT"].includes(request.method)) {
      return apiError("POST/PATCH/PUT required", 405, {}, request);
    }
    const authErr = requireAdmin(request, env);
    if (authErr) return authErr;

    try {
      const db = requireDb(env);
      const body = (await readJsonBody(request)) || {};
      const tradeId = Number(body.tradeId || body.id);
      if (!Number.isInteger(tradeId) || tradeId <= 0) {
        return apiError("Valid tradeId required", 400, {}, request);
      }

      const existing = await db.prepare("SELECT * FROM paper_trades WHERE id = ?").bind(tradeId).first();
      if (!existing) return apiError("Paper trade not found", 404, {}, request);

      const updates = [];
      const binds = [];

      if (existing.status === "OPEN") {
        if (body.stopLoss !== undefined) {
          updates.push("stop_loss = ?");
          binds.push(body.stopLoss === null || body.stopLoss === "" ? null : Number(body.stopLoss));
        }
        if (body.trailingSlPct !== undefined) {
          updates.push("trailing_sl_pct = ?");
          binds.push(body.trailingSlPct === null || body.trailingSlPct === "" ? null : Number(body.trailingSlPct));
        }
        if (body.target1 !== undefined) {
          updates.push("target1 = ?");
          binds.push(body.target1 === null || body.target1 === "" ? null : Number(body.target1));
        }
        if (body.target2 !== undefined) {
          updates.push("target2 = ?");
          binds.push(body.target2 === null || body.target2 === "" ? null : Number(body.target2));
        }
        if (body.target3 !== undefined) {
          updates.push("target3 = ?");
          binds.push(body.target3 === null || body.target3 === "" ? null : Number(body.target3));
        }
      }

      if (body.notes !== undefined) {
        updates.push("notes = ?");
        binds.push(String(body.notes || "").slice(0, 2000));
      }
      if (body.tags !== undefined) {
        updates.push("tags = ?");
        binds.push(String(body.tags || "").slice(0, 300));
      }
      if (body.rating !== undefined) {
        const r = Number(body.rating);
        updates.push("rating = ?");
        binds.push(Number.isFinite(r) ? Math.max(1, Math.min(5, Math.round(r))) : null);
      }

      if (!updates.length) return apiError("No valid fields to update", 400, {}, request);

      updates.push("updated_at = CURRENT_TIMESTAMP");
      await db
        .prepare(`UPDATE paper_trades SET ${updates.join(", ")} WHERE id = ?`)
        .bind(...binds, tradeId)
        .run();

      const updated = await db.prepare("SELECT * FROM paper_trades WHERE id = ?").bind(tradeId).first();
      return json({ ok: true, connected: true, trade: updated }, { request });
    } catch (err) {
      return apiError(err.message, 500, {}, request);
    }
  }

  // ---- /api/paper-tick (manual trigger for SL/TSL/target check) ----
  if (pathname === "/api/paper-tick" && request.method === "POST") {
    const authErr = requireAdmin(request, env);
    if (authErr) return authErr;
    const result = await evaluateOpenPaperTrades(env);
    return json({ ok: true, connected: true, ...result }, { request });
  }

  // ---- /api/paper-reset (reset account balance & optionally clear history) ----
  if (pathname === "/api/paper-reset" && request.method === "POST") {
    const authErr = requireAdmin(request, env);
    if (authErr) return authErr;
    try {
      const db = requireDb(env);
      const body = (await readJsonBody(request)) || {};
      const capital = Number(body.initialCapital || env.DEFAULT_PAPER_CAPITAL || 100000);
      if (!Number.isFinite(capital) || capital < 1000) {
        return apiError("Initial capital must be >= 1000", 400, {}, request);
      }
      if (body.confirm !== true) {
        return apiError("confirm: true is required to reset paper account", 400, {}, request);
      }

      const stmts = [
        db.prepare(
          `INSERT INTO paper_account (id, initial_capital, available_capital, realized_pnl, currency, updated_at)
           VALUES (1, ?, ?, 0, 'INR', CURRENT_TIMESTAMP)
           ON CONFLICT(id) DO UPDATE SET
             initial_capital = excluded.initial_capital,
             available_capital = excluded.available_capital,
             realized_pnl = 0,
             updated_at = CURRENT_TIMESTAMP`
        ).bind(capital, capital)
      ];
      if (body.clearTrades) {
        stmts.push(db.prepare("DELETE FROM paper_trades"));
      }
      await db.batch(stmts);
      const account = await db.prepare("SELECT * FROM paper_account WHERE id = 1").first();
      return json({ ok: true, connected: true, account, message: "Paper account reset" }, { request });
    } catch (err) {
      return apiError(err.message, 500, {}, request);
    }
  }

  // ---- /api/paper-analytics (equity curve, win rate, profit factor, market breakdown) ----
  if (pathname === "/api/paper-analytics") {
    try {
      const db = requireDb(env);
      const account = await ensurePaperAccount(env);
      const { results: closed } = await db
        .prepare("SELECT * FROM paper_trades WHERE status = 'CLOSED' ORDER BY closed_at ASC")
        .all();

      const rows = closed || [];
      const wins = rows.filter((t) => Number(t.realized_pnl) > 0);
      const losses = rows.filter((t) => Number(t.realized_pnl) <= 0);
      const grossWin = wins.reduce((s, t) => s + Number(t.realized_pnl || 0), 0);
      const grossLoss = Math.abs(losses.reduce((s, t) => s + Number(t.realized_pnl || 0), 0));
      const netPnl = rows.reduce((s, t) => s + Number(t.realized_pnl || 0), 0);

      let running = Number(account.initial_capital || 100000);
      let peak = running;
      let maxDdPct = 0;
      const equityCurve = [{ time: "Start", equity: roundTo(running, 2), pnl: 0 }];
      const byMarket = {};

      for (const t of rows) {
        const pnl = Number(t.realized_pnl || 0);
        running += pnl;
        if (running > peak) peak = running;
        const ddPct = peak > 0 ? ((peak - running) / peak) * 100 : 0;
        if (ddPct > maxDdPct) maxDdPct = ddPct;
        equityCurve.push({
          time: t.closed_at || t.opened_at,
          equity: roundTo(running, 2),
          pnl: roundTo(pnl, 2),
          market: t.market
        });

        if (!byMarket[t.market]) {
          byMarket[t.market] = { market: t.market, trades: 0, wins: 0, netPnl: 0 };
        }
        byMarket[t.market].trades += 1;
        if (pnl > 0) byMarket[t.market].wins += 1;
        byMarket[t.market].netPnl = roundTo(byMarket[t.market].netPnl + pnl, 2);
      }

      return json({
        connected: true,
        metrics: {
          totalTrades: rows.length,
          wins: wins.length,
          losses: losses.length,
          winRate: rows.length ? roundTo((wins.length / rows.length) * 100, 2) : 0,
          netPnl: roundTo(netPnl, 2),
          grossWin: roundTo(grossWin, 2),
          grossLoss: roundTo(grossLoss, 2),
          profitFactor: grossLoss > 0 ? roundTo(grossWin / grossLoss, 2) : (grossWin > 0 ? 99 : 0),
          avgWin: wins.length ? roundTo(grossWin / wins.length, 2) : 0,
          avgLoss: losses.length ? roundTo(grossLoss / losses.length, 2) : 0,
          expectancy: rows.length ? roundTo(netPnl / rows.length, 2) : 0,
          maxDrawdownPct: roundTo(maxDdPct, 2),
          totalFees: roundTo(rows.reduce((s, t) => s + Number(t.fees || 0), 0), 2)
        },
        byMarket: Object.values(byMarket),
        equityCurve
      }, { request });
    } catch (err) {
      return apiError(err.message, 500, {}, request);
    }
  }

  return null;
}
