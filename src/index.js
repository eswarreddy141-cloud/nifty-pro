// ============================================================
// NIFTY SMART PRO v2.0 - Cloudflare Worker Entry Point
// Modular API Router + Cron Trigger + Static Assets Hosting
// ============================================================

import { corsHeaders, apiError, json } from "./lib/http.js";
import { handleSystemRoutes } from "./routes/system.js";
import { handleMarketRoutes } from "./routes/market.js";
import { handleOptionRoutes } from "./routes/options.js";
import { handleScannerRoutes } from "./routes/scanner.js";
import { handleOrderFlowRoutes } from "./routes/orderflow.js";
import { handlePaperRoutes, evaluateOpenPaperTrades } from "./routes/paper.js";
import { handleBacktestRoutes } from "./routes/backtest.js";
import { handleAlertRoutes, evaluateAlertRules } from "./routes/alerts.js";
import { handleLiveRoutes } from "./routes/live.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // Handle CORS preflight requests for all API routes
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    try {
      // Legacy /bitcoin route redirects smoothly into the upgraded SPA Bitcoin view
      if (url.pathname === "/bitcoin") {
        return Response.redirect(`${url.origin}/#/chart?market=BTCINR`, 302);
      }

      // Dispatch across modular route handlers
      const handlers = [
        handleSystemRoutes,
        handleMarketRoutes,
        handleOptionRoutes,
        handleScannerRoutes,
        handleOrderFlowRoutes,
        handlePaperRoutes,
        handleBacktestRoutes,
        handleAlertRoutes,
        handleLiveRoutes
      ];

      for (const handler of handlers) {
        const res = await handler(request, env, url, ctx);
        if (res) return res;
      }

      // Return structured JSON 404 for unknown /api/* endpoints (never return HTML!)
      if (url.pathname.startsWith("/api/")) {
        return apiError(`API endpoint not found: ${url.pathname}`, 404, {}, request);
      }

      // Serve static frontend assets from ./public via Cloudflare Workers Assets binding
      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }

      // Fallback hint if Worker is deployed without [assets] binding
      return json({
        app: env.APP_NAME || "NIFTY SMART PRO",
        version: "2.0.0",
        status: "online",
        message: "API is running. Deploy with Wrangler [assets] binding to serve the /public trading terminal UI."
      }, { request });
    } catch (err) {
      console.error("Unhandled Worker error:", err);
      return apiError(err?.message || "Internal server error", 500, {}, request);
    }
  },

  /**
   * Cloudflare Cron Trigger handler (configured every 5 minutes in wrangler.toml).
   * Automatically:
   *  1. Evaluates open paper trades for SL / Trailing SL / Target exits
   *  2. Evaluates active alert rules & dispatches Telegram / Webhook notifications
   */
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        const paperResult = await evaluateOpenPaperTrades(env);
        const alertResult = await evaluateAlertRules(env);
        console.log("Cron tick complete:", JSON.stringify({
          cron: event.cron,
          paperChecked: paperResult.checked,
          paperClosed: paperResult.closed?.length || 0,
          alertsChecked: alertResult.checked,
          alertsTriggered: alertResult.triggered?.length || 0
        }));
      } catch (err) {
        console.error("Cron tick error:", err);
      }
    })());
  }
};
