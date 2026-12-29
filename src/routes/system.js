// ============================================================
// System Routes: Health, Markets, Settings, Auth Verify
// ============================================================

import { json, apiError, readJsonBody } from "../lib/http.js";
import { requireAdmin, isAdminConfigured, isAuthorized, isLiveTradingEnvEnabled } from "../lib/auth.js";
import { getAllSettings, setSetting } from "../lib/db.js";
import { listMarkets, TIMEFRAMES, isIndianMarketOpen } from "../config/markets.js";

const ALLOWED_SETTINGS = new Set([
  "live_trading_armed",
  "default_allocation",
  "max_open_paper_trades",
  "max_live_order_value",
  "max_daily_live_orders",
  "max_daily_live_loss",
  "default_paper_fee_bps",
  "auto_paper_exit_enabled",
  "auto_paper_entry_enabled",
  "alert_cooldown_minutes",
  "telegram_chat_id",
  "webhook_url"
]);

export async function handleSystemRoutes(request, env, url) {
  const { pathname } = url;

  if (pathname === "/health") {
    return json({
      app: env.APP_NAME || "NIFTY SMART PRO",
      version: "2.0.0",
      status: "online",
      timestamp: new Date().toISOString(),
      indianMarketOpen: isIndianMarketOpen(),
      capabilities: {
        upstoxConfigured: Boolean(env.UPSTOX_ACCESS_TOKEN),
        d1Configured: Boolean(env.DB),
        adminKeyConfigured: isAdminConfigured(env),
        liveTradingEnvEnabled: isLiveTradingEnvEnabled(env),
        telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN),
        webhookConfigured: Boolean(env.ALERT_WEBHOOK_URL)
      }
    }, { request });
  }

  if (pathname === "/api/markets") {
    return json({
      connected: true,
      markets: listMarkets(),
      timeframes: Object.values(TIMEFRAMES),
      indianMarketOpen: isIndianMarketOpen()
    }, { cacheSeconds: 60, request });
  }

  if (pathname === "/api/auth/verify" && request.method === "POST") {
    const configured = isAdminConfigured(env);
    if (!configured) {
      return apiError("Admin key not configured on Worker", 503, { configured: false }, request);
    }
    const ok = isAuthorized(request, env);
    return json({ ok, authenticated: ok, configured: true }, { status: ok ? 200 : 401, request });
  }

  if (pathname === "/api/settings") {
    if (request.method === "GET") {
      const settings = await getAllSettings(env);
      const authed = isAuthorized(request, env);
      // Mask webhook URL if unauthenticated
      const safeSettings = authed
        ? settings
        : {
            ...settings,
            webhook_url: settings.webhook_url ? "***configured***" : "",
            telegram_chat_id: settings.telegram_chat_id ? "***configured***" : ""
          };
      return json({
        connected: true,
        authenticated: authed,
        liveTradingEnvEnabled: isLiveTradingEnvEnabled(env),
        telegramTokenConfigured: Boolean(env.TELEGRAM_BOT_TOKEN),
        webhookEnvConfigured: Boolean(env.ALERT_WEBHOOK_URL),
        settings: safeSettings
      }, { request });
    }

    if (request.method === "PUT" || request.method === "POST") {
      const authErr = requireAdmin(request, env);
      if (authErr) return authErr;

      const body = await readJsonBody(request);
      if (!body || typeof body !== "object") {
        return apiError("Invalid JSON body", 400, {}, request);
      }

      const updates = {};
      for (const [k, v] of Object.entries(body)) {
        if (!ALLOWED_SETTINGS.has(k)) continue;
        // Validate numeric settings
        if (
          [
            "default_allocation",
            "max_open_paper_trades",
            "max_live_order_value",
            "max_daily_live_orders",
            "max_daily_live_loss",
            "default_paper_fee_bps",
            "alert_cooldown_minutes"
          ].includes(k)
        ) {
          const num = Number(v);
          if (!Number.isFinite(num) || num < 0) {
            return apiError(`Invalid numeric value for ${k}`, 400, {}, request);
          }
          await setSetting(env, k, String(num));
          updates[k] = String(num);
        } else if (
          ["live_trading_armed", "auto_paper_exit_enabled", "auto_paper_entry_enabled"].includes(k)
        ) {
          const boolVal = v === true || String(v).toLowerCase() === "true";
          await setSetting(env, k, boolVal ? "true" : "false");
          updates[k] = boolVal ? "true" : "false";
        } else {
          await setSetting(env, k, String(v ?? "").trim());
          updates[k] = String(v ?? "").trim();
        }
      }

      const settings = await getAllSettings(env);
      return json({
        ok: true,
        connected: true,
        updated: updates,
        settings
      }, { request });
    }

    return apiError("Method not allowed", 405, {}, request);
  }

  return null;
}
