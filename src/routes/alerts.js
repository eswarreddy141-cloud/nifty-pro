// ============================================================
// Alert Rules, History, Test Dispatch & Cron Evaluator
// ============================================================

import { json, apiError, readJsonBody, roundTo } from "../lib/http.js";
import { requireAdmin } from "../lib/auth.js";
import { requireDb, getSetting } from "../lib/db.js";
import { resolveMarket, resolveTimeframe } from "../config/markets.js";
import { fetchMarketCandles } from "./market.js";
import { filterCompletedCandles, computeIndicatorBundle } from "../lib/indicators.js";
import { evaluateSignal } from "../lib/signals.js";
import { dispatchAlert } from "../lib/alerts.js";

/**
 * Evaluate enabled alert rules against live market data (called by Cron Trigger).
 */
export async function evaluateAlertRules(env) {
  if (!env.DB) return { checked: 0, triggered: [] };
  const cooldownMin = Number(await getSetting(env, "alert_cooldown_minutes", "15"));
  const { results: rules } = await env.DB
    .prepare("SELECT * FROM alert_rules WHERE enabled = 1")
    .all();

  if (!rules?.length) return { checked: 0, triggered: [] };

  const cache = new Map();
  const triggered = [];
  const now = Date.now();

  for (const rule of rules) {
    // Cooldown check
    if (rule.last_triggered_at) {
      const elapsedMin = (now - new Date(rule.last_triggered_at).getTime()) / 60_000;
      if (elapsedMin < cooldownMin) continue;
    }

    const market = resolveMarket(rule.market);
    if (!market) continue;
    const tf = resolveTimeframe(rule.timeframe || "5m");
    const cacheKey = `${market.id}_${tf.id}`;

    let state = cache.get(cacheKey);
    if (!state) {
      try {
        const data = await fetchMarketCandles(env, market, tf.id, { limit: 160 });
        const completed = filterCompletedCandles(data.candles, tf.ms);
        const evalCandles = completed.length >= 55 ? completed : data.candles;
        if (evalCandles.length < 55) continue;
        const bundle = computeIndicatorBundle(evalCandles, {
          sessionType: market.sessionType,
          gannStepMode: market.gannStepMode
        });
        const sig = evaluateSignal(bundle, {
          fresh: true,
          assetLabel: market.shortName,
          isOptionUnderlying: market.supportsOptions,
          requireVolume: bundle.hasVolume,
          requireGann: true
        });
        state = { bundle, sig };
        cache.set(cacheKey, state);
      } catch {
        continue;
      }
    }

    const { bundle, sig } = state;
    const threshold = Number(rule.threshold);
    let fired = false;
    let detailMsg = "";

    switch (rule.condition_type) {
      case "SIGNAL_BUY":
        if (sig.bullish) {
          fired = true;
          detailMsg = `Signal: ${sig.signal} (Score +${sig.score})`;
        }
        break;
      case "SIGNAL_SELL":
        if (sig.bearish) {
          fired = true;
          detailMsg = `Signal: ${sig.signal} (Score ${sig.score})`;
        }
        break;
      case "PRICE_ABOVE":
        if (Number.isFinite(threshold) && bundle.price >= threshold) {
          fired = true;
          detailMsg = `Price ₹${roundTo(bundle.price, 2)} crossed above ₹${threshold}`;
        }
        break;
      case "PRICE_BELOW":
        if (Number.isFinite(threshold) && bundle.price <= threshold) {
          fired = true;
          detailMsg = `Price ₹${roundTo(bundle.price, 2)} crossed below ₹${threshold}`;
        }
        break;
      case "RSI_ABOVE":
        if (Number.isFinite(threshold) && bundle.rsi14 !== null && bundle.rsi14 >= threshold) {
          fired = true;
          detailMsg = `RSI(14) ${roundTo(bundle.rsi14, 2)} >= ${threshold}`;
        }
        break;
      case "RSI_BELOW":
        if (Number.isFinite(threshold) && bundle.rsi14 !== null && bundle.rsi14 <= threshold) {
          fired = true;
          detailMsg = `RSI(14) ${roundTo(bundle.rsi14, 2)} <= ${threshold}`;
        }
        break;
      case "SCORE_ABOVE":
        if (Number.isFinite(threshold) && Math.abs(sig.score) >= threshold) {
          fired = true;
          detailMsg = `Confidence score ${sig.score} (|score| >= ${threshold})`;
        }
        break;
    }

    if (fired) {
      const msg = `[${rule.name}] ${market.id} (${tf.id})\n${detailMsg}\nPrice: ₹${roundTo(bundle.price, 2)} | RSI: ${roundTo(bundle.rsi14, 2)}`;
      const dispatch = await dispatchAlert(env, {
        ruleId: rule.id,
        market: market.id,
        timeframe: tf.id,
        eventType: rule.condition_type,
        message: msg,
        channel: rule.channel || "all",
        payload: { price: bundle.price, rsi14: bundle.rsi14, score: sig.score, signal: sig.signal }
      });
      await env.DB
        .prepare("UPDATE alert_rules SET last_triggered_at = ? WHERE id = ?")
        .bind(new Date().toISOString(), rule.id)
        .run();
      triggered.push({ ruleId: rule.id, name: rule.name, market: market.id, delivery: dispatch.deliveryStatus });
    }
  }

  return { checked: rules.length, triggered };
}

export async function handleAlertRoutes(request, env, url) {
  const { pathname, searchParams } = url;

  if (pathname === "/api/alerts") {
    try {
      const db = requireDb(env);

      if (request.method === "GET") {
        const { results } = await db
          .prepare("SELECT * FROM alert_rules ORDER BY created_at DESC")
          .all();
        return json({ connected: true, rules: results || [] }, { request });
      }

      if (request.method === "POST") {
        const authErr = requireAdmin(request, env);
        if (authErr) return authErr;
        const body = (await readJsonBody(request)) || {};
        const market = resolveMarket(body.market || "NIFTY50");
        if (!market) return apiError("Unknown market", 400, {}, request);
        const tf = resolveTimeframe(body.timeframe || "5m");

        const validConds = [
          "SIGNAL_BUY",
          "SIGNAL_SELL",
          "PRICE_ABOVE",
          "PRICE_BELOW",
          "RSI_ABOVE",
          "RSI_BELOW",
          "SCORE_ABOVE"
        ];
        const conditionType = String(body.conditionType || body.condition_type || "").toUpperCase();
        if (!validConds.includes(conditionType)) {
          return apiError(`Invalid conditionType. Must be one of: ${validConds.join(", ")}`, 400, {}, request);
        }
        const channel = ["all", "telegram", "webhook", "log"].includes(body.channel) ? body.channel : "all";
        const name = String(body.name || `${market.id} ${conditionType}`).slice(0, 120);
        const threshold = body.threshold !== undefined && body.threshold !== "" && body.threshold !== null
          ? Number(body.threshold)
          : null;

        const ins = await db
          .prepare(
            `INSERT INTO alert_rules (name, market, timeframe, condition_type, threshold, channel, enabled)
             VALUES (?, ?, ?, ?, ?, ?, 1)`
          )
          .bind(name, market.id, tf.id, conditionType, threshold, channel)
          .run();

        const created = await db
          .prepare("SELECT * FROM alert_rules WHERE id = ?")
          .bind(ins?.meta?.last_row_id)
          .first();

        return json({ ok: true, connected: true, rule: created }, { status: 201, request });
      }

      if (request.method === "PATCH") {
        const authErr = requireAdmin(request, env);
        if (authErr) return authErr;
        const body = (await readJsonBody(request)) || {};
        const id = Number(body.id);
        if (!Number.isInteger(id) || id <= 0) return apiError("Valid id required", 400, {}, request);
        const enabled = body.enabled ? 1 : 0;
        await db.prepare("UPDATE alert_rules SET enabled = ? WHERE id = ?").bind(enabled, id).run();
        return json({ ok: true, connected: true, id, enabled: Boolean(enabled) }, { request });
      }

      if (request.method === "DELETE") {
        const authErr = requireAdmin(request, env);
        if (authErr) return authErr;
        const id = Number(searchParams.get("id"));
        if (!Number.isInteger(id) || id <= 0) return apiError("Valid id required", 400, {}, request);
        await db.prepare("DELETE FROM alert_rules WHERE id = ?").bind(id).run();
        return json({ ok: true, connected: true, deletedId: id }, { request });
      }

      return apiError("Method not allowed", 405, {}, request);
    } catch (err) {
      return apiError(err.message, 500, {}, request);
    }
  }

  if (pathname === "/api/alerts/history") {
    try {
      const db = requireDb(env);
      const limit = Math.min(200, Math.max(10, Number(searchParams.get("limit") || 50)));
      const { results } = await db
        .prepare("SELECT * FROM alert_history ORDER BY created_at DESC LIMIT ?")
        .bind(limit)
        .all();
      return json({ connected: true, history: results || [] }, { request });
    } catch (err) {
      return apiError(err.message, 500, {}, request);
    }
  }

  if (pathname === "/api/alerts/test" && request.method === "POST") {
    const authErr = requireAdmin(request, env);
    if (authErr) return authErr;
    const body = (await readJsonBody(request)) || {};
    const channel = ["all", "telegram", "webhook"].includes(body.channel) ? body.channel : "all";
    const msg = body.message || "Test alert from NIFTY SMART PRO v2.0 — notification channel verified!";
    const result = await dispatchAlert(env, {
      market: "SYSTEM",
      timeframe: "n/a",
      eventType: "TEST",
      message: msg,
      channel
    });
    return json({ ok: true, connected: true, ...result }, { request });
  }

  return null;
}
