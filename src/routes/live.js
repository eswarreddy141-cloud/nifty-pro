// ============================================================
// Guarded Live Upstox Broker Execution Routes
// Dual safety locks: env.LIVE_TRADING_ENABLED === "true" AND D1 setting live_trading_armed === "true"
// Defaults to DRY-RUN simulation unless explicitly confirmed.
// ============================================================

import { json, apiError, readJsonBody, roundTo, formatDateIST } from "../lib/http.js";
import { requireAdmin, isLiveTradingEnvEnabled } from "../lib/auth.js";
import { requireDb, getAllSettings } from "../lib/db.js";
import {
  getUpstoxFunds,
  getUpstoxPositions,
  getUpstoxHoldings,
  getUpstoxOrderBook,
  placeUpstoxOrder,
  cancelUpstoxOrder
} from "../providers/upstox.js";
import { dispatchAlert } from "../lib/alerts.js";

export async function handleLiveRoutes(request, env, url) {
  const { pathname, searchParams } = url;
  if (!pathname.startsWith("/api/live/")) return null;

  // All live broker routes require admin authentication
  const authErr = requireAdmin(request, env);
  if (authErr) return authErr;

  const envEnabled = isLiveTradingEnvEnabled(env);
  const settings = await getAllSettings(env);
  const armed = settings.live_trading_armed === "true";

  // ---- /api/live/status ----
  if (pathname === "/api/live/status") {
    let dailyOrdersCount = 0;
    if (env.DB) {
      try {
        const today = formatDateIST();
        const row = await env.DB
          .prepare("SELECT COUNT(*) AS cnt FROM live_orders WHERE dry_run = 0 AND created_at >= ?")
          .bind(`${today} 00:00:00`)
          .first();
        dailyOrdersCount = Number(row?.cnt || 0);
      } catch {
        // Non-fatal
      }
    }

    return json({
      connected: true,
      upstoxTokenConfigured: Boolean(env.UPSTOX_ACCESS_TOKEN),
      envEnabled,
      armed,
      canExecuteLive: envEnabled && armed && Boolean(env.UPSTOX_ACCESS_TOKEN),
      limits: {
        maxOrderValue: Number(settings.max_live_order_value || 25000),
        maxDailyOrders: Number(settings.max_daily_live_orders || 5),
        maxDailyLoss: Number(settings.max_daily_live_loss || 5000)
      },
      dailyLiveOrdersExecuted: dailyOrdersCount
    }, { request });
  }

  // ---- /api/live/funds ----
  if (pathname === "/api/live/funds") {
    try {
      const funds = await getUpstoxFunds(env);
      return json({ connected: true, funds }, { request });
    } catch (err) {
      return apiError(err.message, err.status || 502, {}, request);
    }
  }

  // ---- /api/live/positions ----
  if (pathname === "/api/live/positions") {
    try {
      const positions = await getUpstoxPositions(env);
      return json({ connected: true, positions }, { request });
    } catch (err) {
      return apiError(err.message, err.status || 502, {}, request);
    }
  }

  // ---- /api/live/holdings ----
  if (pathname === "/api/live/holdings") {
    try {
      const holdings = await getUpstoxHoldings(env);
      return json({ connected: true, holdings }, { request });
    } catch (err) {
      return apiError(err.message, err.status || 502, {}, request);
    }
  }

  // ---- /api/live/orders (broker order book + D1 audit log) ----
  if (pathname === "/api/live/orders") {
    try {
      let brokerOrders = [];
      let brokerError = null;
      if (env.UPSTOX_ACCESS_TOKEN && searchParams.get("source") !== "audit") {
        try {
          brokerOrders = await getUpstoxOrderBook(env);
        } catch (err) {
          brokerError = err.message;
        }
      }

      let auditLog = [];
      if (env.DB) {
        const { results } = await env.DB
          .prepare("SELECT * FROM live_orders ORDER BY created_at DESC LIMIT 50")
          .all();
        auditLog = results || [];
      }

      return json({
        connected: true,
        brokerOrders,
        brokerError,
        auditLog
      }, { request });
    } catch (err) {
      return apiError(err.message, 500, {}, request);
    }
  }

  // ---- /api/live/order (POST: guarded order placement with DRY-RUN default) ----
  if (pathname === "/api/live/order" && request.method === "POST") {
    const body = (await readJsonBody(request)) || {};
    const dryRun = body.dryRun !== false; // SAFE DEFAULT: true
    const instrumentKey = String(body.instrumentKey || body.instrument_token || "").trim();
    const transactionType = String(body.transactionType || body.transaction_type || "").toUpperCase();
    const orderType = String(body.orderType || body.order_type || "MARKET").toUpperCase();
    const product = String(body.product || "I").toUpperCase();
    const validity = String(body.validity || "DAY").toUpperCase();
    const quantity = Number(body.quantity);
    const price = Number(body.price || 0);
    const triggerPrice = Number(body.triggerPrice || body.trigger_price || 0);
    const estPrice = Number(body.estimatedPrice || price || 0);
    const estimatedValue = estPrice > 0 ? estPrice * quantity : 0;

    if (!instrumentKey) return apiError("instrumentKey is required", 400, {}, request);
    if (!["BUY", "SELL"].includes(transactionType)) {
      return apiError("transactionType must be BUY or SELL", 400, {}, request);
    }
    if (!["MARKET", "LIMIT", "SL", "SL-M"].includes(orderType)) {
      return apiError("orderType must be MARKET, LIMIT, SL, or SL-M", 400, {}, request);
    }
    if (!["I", "D"].includes(product)) {
      return apiError("product must be I (Intraday) or D (Delivery)", 400, {}, request);
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return apiError("quantity must be a positive integer", 400, {}, request);
    }
    if ((orderType === "LIMIT" || orderType === "SL") && (!Number.isFinite(price) || price <= 0)) {
      return apiError("price must be > 0 for LIMIT/SL orders", 400, {}, request);
    }
    if ((orderType === "SL" || orderType === "SL-M") && (!Number.isFinite(triggerPrice) || triggerPrice <= 0)) {
      return apiError("triggerPrice must be > 0 for SL/SL-M orders", 400, {}, request);
    }

    const upstoxPayload = {
      quantity,
      product,
      validity,
      price: orderType === "MARKET" || orderType === "SL-M" ? 0 : price,
      tag: String(body.tag || "NSP2").slice(0, 20),
      instrument_token: instrumentKey,
      order_type: orderType,
      transaction_type: transactionType,
      disclosed_quantity: 0,
      trigger_price: orderType === "SL" || orderType === "SL-M" ? triggerPrice : 0,
      is_amo: Boolean(body.isAmo)
    };

    const maxOrderValue = Number(settings.max_live_order_value || 25000);
    const maxDailyOrders = Number(settings.max_daily_live_orders || 5);

    if (estimatedValue > 0 && estimatedValue > maxOrderValue) {
      return apiError(
        `Estimated order value (₹${roundTo(estimatedValue, 2)}) exceeds max_live_order_value limit (₹${maxOrderValue})`,
        403,
        {},
        request
      );
    }

    // Dry-run path (always safe, records in audit log)
    if (dryRun) {
      let auditId = null;
      if (env.DB) {
        const ins = await env.DB
          .prepare(
            `INSERT INTO live_orders
             (market, instrument_key, trading_symbol, transaction_type, order_type, product,
              quantity, price, trigger_price, estimated_value, dry_run, status, request_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'SIMULATED_DRY_RUN', ?)`
          )
          .bind(
            body.market || null,
            instrumentKey,
            body.tradingSymbol || null,
            transactionType,
            orderType,
            product,
            quantity,
            upstoxPayload.price,
            upstoxPayload.trigger_price,
            roundTo(estimatedValue, 2),
            JSON.stringify(upstoxPayload)
          )
          .run();
        auditId = ins?.meta?.last_row_id || null;
      }

      return json({
        ok: true,
        connected: true,
        dryRun: true,
        auditId,
        status: "SIMULATED_DRY_RUN",
        payload: upstoxPayload,
        message: "Dry-run validated and logged. No real broker order was placed."
      }, { request });
    }

    // REAL ORDER GATES
    if (!envEnabled) {
      return apiError("LIVE_TRADING_ENABLED env var is not set to 'true' on this Worker", 403, {}, request);
    }
    if (!armed) {
      return apiError("Live trading is DISARMED in terminal settings. Arm it explicitly before sending live orders.", 403, {}, request);
    }
    if (body.confirmLive !== true) {
      return apiError("confirmLive: true is required to transmit a real Upstox order", 400, {}, request);
    }
    if (!env.UPSTOX_ACCESS_TOKEN) {
      return apiError("UPSTOX_ACCESS_TOKEN not configured", 503, {}, request);
    }

    const db = requireDb(env);
    const today = formatDateIST();
    const countRow = await db
      .prepare("SELECT COUNT(*) AS cnt FROM live_orders WHERE dry_run = 0 AND created_at >= ?")
      .bind(`${today} 00:00:00`)
      .first();
    if (Number(countRow?.cnt || 0) >= maxDailyOrders) {
      return apiError(`Daily live order cap reached (${maxDailyOrders})`, 429, {}, request);
    }

    const brokerRes = await placeUpstoxOrder(env, upstoxPayload);
    const brokerOrderId = brokerRes.data?.data?.order_id || null;
    const statusText = brokerRes.ok ? "SUBMITTED" : "REJECTED";
    const errMsg = brokerRes.ok ? null : (brokerRes.data?.message || JSON.stringify(brokerRes.data?.errors || brokerRes.data));

    await db
      .prepare(
        `INSERT INTO live_orders
         (broker_order_id, market, instrument_key, trading_symbol, transaction_type, order_type, product,
          quantity, price, trigger_price, estimated_value, dry_run, status, request_json, response_json, error_message)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
      )
      .bind(
        brokerOrderId,
        body.market || null,
        instrumentKey,
        body.tradingSymbol || null,
        transactionType,
        orderType,
        product,
        quantity,
        upstoxPayload.price,
        upstoxPayload.trigger_price,
        roundTo(estimatedValue, 2),
        statusText,
        JSON.stringify(upstoxPayload),
        JSON.stringify(brokerRes.data || {}),
        errMsg
      )
      .run();

    await dispatchAlert(env, {
      market: body.market || instrumentKey,
      eventType: `LIVE_ORDER_${statusText}`,
      message: `LIVE ORDER ${statusText}: ${transactionType} ${quantity} ${body.tradingSymbol || instrumentKey} (${orderType})${brokerOrderId ? `\nOrder ID: ${brokerOrderId}` : ""}${errMsg ? `\nError: ${errMsg}` : ""}`,
      channel: "all",
      payload: { brokerOrderId, status: statusText }
    });

    return json({
      ok: brokerRes.ok,
      connected: true,
      dryRun: false,
      status: statusText,
      brokerOrderId,
      brokerStatus: brokerRes.status,
      response: brokerRes.data,
      error: errMsg
    }, { status: brokerRes.ok ? 200 : 502, request });
  }

  // ---- /api/live/cancel (POST/DELETE) ----
  if (pathname === "/api/live/cancel" && (request.method === "POST" || request.method === "DELETE")) {
    const body = request.method === "POST" ? ((await readJsonBody(request)) || {}) : {};
    const orderId = body.orderId || searchParams.get("order_id");
    if (!orderId) return apiError("orderId is required", 400, {}, request);
    if (!envEnabled || !armed) {
      return apiError("Live trading must be enabled and armed to cancel live orders", 403, {}, request);
    }
    const res = await cancelUpstoxOrder(env, orderId);
    return json({
      ok: res.ok,
      connected: true,
      status: res.status,
      response: res.data
    }, { status: res.ok ? 200 : 502, request });
  }

  return apiError("Unknown live trading endpoint", 404, {}, request);
}
