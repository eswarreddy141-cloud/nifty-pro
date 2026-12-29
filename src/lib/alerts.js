// ============================================================
// Alert Dispatcher: Telegram Bot API, Webhooks & D1 Audit Log
// ============================================================

import { fetchWithTimeout } from "./http.js";
import { getSetting } from "./db.js";

export async function sendTelegram(env, message, chatIdOverride = null) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = chatIdOverride || env.TELEGRAM_CHAT_ID || (await getSetting(env, "telegram_chat_id", ""));
  if (!token || !chatId) {
    return { sent: false, channel: "telegram", status: "SKIPPED", reason: "TELEGRAM_BOT_TOKEN or chat_id not configured" };
  }

  try {
    const res = await fetchWithTimeout(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: "HTML",
        disable_web_page_preview: true
      })
    }, 8000);
    const data = await res.json().catch(() => ({}));
    return {
      sent: res.ok && data.ok !== false,
      channel: "telegram",
      status: res.ok ? "SENT" : "FAILED",
      httpStatus: res.status,
      reason: res.ok ? null : (data.description || "Telegram API error")
    };
  } catch (err) {
    return { sent: false, channel: "telegram", status: "FAILED", reason: err.message };
  }
}

export async function sendWebhook(env, payload, webhookOverride = null) {
  const url = webhookOverride || env.ALERT_WEBHOOK_URL || (await getSetting(env, "webhook_url", ""));
  if (!url) {
    return { sent: false, channel: "webhook", status: "SKIPPED", reason: "ALERT_WEBHOOK_URL not configured" };
  }

  const isDiscord = url.includes("discord.com/api/webhooks");
  const body = isDiscord
    ? { content: payload.text || payload.message || JSON.stringify(payload) }
    : payload;

  try {
    const res = await fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }, 8000);
    return {
      sent: res.ok,
      channel: "webhook",
      status: res.ok ? "SENT" : "FAILED",
      httpStatus: res.status,
      reason: res.ok ? null : `HTTP ${res.status}`
    };
  } catch (err) {
    return { sent: false, channel: "webhook", status: "FAILED", reason: err.message };
  }
}

export async function logAlert(env, entry) {
  if (!env.DB) return;
  try {
    await env.DB
      .prepare(
        `INSERT INTO alert_history
         (rule_id, market, timeframe, event_type, message, channel, delivery_status, details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        entry.ruleId ?? null,
        entry.market || "SYSTEM",
        entry.timeframe || null,
        entry.eventType || "INFO",
        entry.message,
        entry.channel || "log",
        entry.deliveryStatus || "LOGGED",
        entry.details ? JSON.stringify(entry.details) : null
      )
      .run();
  } catch {
    // Non-fatal
  }
}

export async function dispatchAlert(env, { ruleId = null, market, timeframe = "5m", eventType, message, channel = "all", payload = {} }) {
  const results = [];

  if (channel === "telegram" || channel === "all") {
    const r = await sendTelegram(env, message);
    results.push(r);
  }
  if (channel === "webhook" || channel === "all") {
    const r = await sendWebhook(env, {
      app: "NIFTY SMART PRO",
      market,
      timeframe,
      eventType,
      message,
      text: message,
      timestamp: new Date().toISOString(),
      ...payload
    });
    results.push(r);
  }

  const anySent = results.some((r) => r.sent);
  const deliveryStatus = results.length === 0
    ? "LOGGED"
    : anySent
      ? "SENT"
      : results.every((r) => r.status === "SKIPPED")
        ? "LOGGED_NO_CHANNEL"
        : "FAILED";

  await logAlert(env, {
    ruleId,
    market,
    timeframe,
    eventType,
    message,
    channel,
    deliveryStatus,
    details: results
  });

  return { deliveryStatus, results };
}
