// ============================================================
// Alerts, Notifications & Terminal Settings View
// ============================================================

import { apiFetch, fmtTimeIST, esc, showToast } from "../api.js";

export async function renderAlertsView(container, ctx) {
  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Alerts &amp; Settings</h1>
        <p class="page-sub">Telegram, Webhook &amp; Browser alerts, Cron automation, and risk-limit controls.</p>
      </div>
      <div class="btn-group">
        <button class="btn btn-sm" id="alBrowserPermBtn">🔔 Enable Browser Push</button>
        <button class="btn btn-sm btn-primary" id="alTestBtn">Send Test Alert</button>
      </div>
    </div>

    <div class="grid grid-2 mb-12">
      <div class="card">
        <h3 class="card-title mb-12">Create Alert Rule</h3>
        <form id="alRuleForm" class="grid" style="gap:10px">
          <label class="field">Rule Name<input name="name" placeholder="e.g. NIFTY Buy Signal"></label>
          <div class="form-row">
            <label class="field">Market
              <select name="market">
                ${(ctx.markets || []).map((m) => `<option value="${esc(m.id)}">${esc(m.id)}</option>`).join("")}
              </select>
            </label>
            <label class="field">Timeframe
              <select name="timeframe"><option value="5m">5m</option><option value="15m">15m</option><option value="1h">1h</option><option value="1d">1d</option></select>
            </label>
          </div>
          <div class="form-row">
            <label class="field">Condition
              <select name="conditionType">
                <option value="SIGNAL_BUY">Strict BUY Signal</option>
                <option value="SIGNAL_SELL">Strict SELL Signal</option>
                <option value="PRICE_ABOVE">Price Above</option>
                <option value="PRICE_BELOW">Price Below</option>
                <option value="RSI_ABOVE">RSI Above</option>
                <option value="RSI_BELOW">RSI Below</option>
                <option value="SCORE_ABOVE">Abs(Score) ≥ Threshold</option>
              </select>
            </label>
            <label class="field">Threshold (if needed)<input name="threshold" type="number" step="any" placeholder="e.g. 70"></label>
          </div>
          <label class="field">Channel
            <select name="channel">
              <option value="all">All (Telegram + Webhook + Log)</option>
              <option value="telegram">Telegram Only</option>
              <option value="webhook">Webhook Only</option>
              <option value="log">Log Only</option>
            </select>
          </label>
          <button class="btn btn-green" type="submit">+ Add Alert Rule</button>
        </form>
      </div>

      <div class="card">
        <h3 class="card-title mb-12">Risk &amp; Automation Settings</h3>
        <form id="alSettingsForm" class="grid" style="gap:9px">
          <div class="form-row">
            <label class="field">Default Paper Alloc (₹)<input name="default_allocation" type="number"></label>
            <label class="field">Max Open Paper<input name="max_open_paper_trades" type="number"></label>
          </div>
          <div class="form-row">
            <label class="field">Max Live Order (₹)<input name="max_live_order_value" type="number"></label>
            <label class="field">Max Daily Live Orders<input name="max_daily_live_orders" type="number"></label>
          </div>
          <div class="form-row">
            <label class="field">Alert Cooldown (min)<input name="alert_cooldown_minutes" type="number"></label>
            <label class="field">Paper Fee (bps)<input name="default_paper_fee_bps" type="number"></label>
          </div>
          <label class="field">Telegram Chat ID (optional override)<input name="telegram_chat_id" placeholder="Configured via env or here"></label>
          <label class="field">Webhook URL (Discord/Slack/custom)<input name="webhook_url" placeholder="https://..."></label>
          <label style="display:flex;align-items:center;gap:8px;font-size:12.5px">
            <input type="checkbox" name="auto_paper_exit_enabled" style="width:auto"> Auto-close paper trades on Cron SL/TP hit
          </label>
          <button class="btn btn-primary" type="submit">Save Settings</button>
        </form>
      </div>
    </div>

    <div class="card mb-12" style="padding:0;overflow:hidden">
      <div class="card-header" style="padding:14px 16px 0"><h3 class="card-title">Active Alert Rules</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Market</th><th>TF</th><th>Condition</th><th class="num">Threshold</th><th>Channel</th><th>Enabled</th><th></th></tr></thead>
          <tbody id="alRulesBody"><tr><td colspan="8" class="center text-muted">Loading...</td></tr></tbody>
        </table>
      </div>
    </div>

    <div class="card" style="padding:0;overflow:hidden">
      <div class="card-header" style="padding:14px 16px 0"><h3 class="card-title">Alert Delivery History</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Time</th><th>Market</th><th>Event</th><th>Message</th><th>Status</th></tr></thead>
          <tbody id="alHistBody"><tr><td colspan="5" class="center text-muted">Loading...</td></tr></tbody>
        </table>
      </div>
    </div>
  `;

  async function loadRulesAndHistory() {
    try {
      const [rData, hData] = await Promise.all([
        apiFetch("/api/alerts"),
        apiFetch("/api/alerts/history?limit=40")
      ]);
      if (!ctx.isActive()) return;
      const rules = rData.rules || [];
      const rBody = container.querySelector("#alRulesBody");
      rBody.innerHTML = rules.length ? rules.map((r) => `
        <tr>
          <td><b>${esc(r.name)}</b></td>
          <td>${esc(r.market)}</td>
          <td>${esc(r.timeframe)}</td>
          <td>${esc(r.condition_type)}</td>
          <td class="num">${r.threshold ?? "—"}</td>
          <td>${esc(r.channel)}</td>
          <td><button class="btn btn-sm ${r.enabled ? "btn-green" : "btn-ghost"}" data-toggle="${r.id}" data-cur="${r.enabled}">${r.enabled ? "ON" : "OFF"}</button></td>
          <td><button class="btn btn-sm btn-ghost" data-del="${r.id}">✕</button></td>
        </tr>`).join("") : `<tr><td colspan="8" class="center text-muted">No alert rules configured.</td></tr>`;

      rBody.querySelectorAll("[data-toggle]").forEach((b) => {
        b.addEventListener("click", async () => {
          if (!ctx.ensureAuth()) return;
          try {
            await apiFetch("/api/alerts", { method: "PATCH", body: { id: Number(b.dataset.toggle), enabled: Number(b.dataset.cur) === 0 } });
            loadRulesAndHistory();
          } catch (err) { showToast(err.message, "error"); }
        });
      });
      rBody.querySelectorAll("[data-del]").forEach((b) => {
        b.addEventListener("click", async () => {
          if (!ctx.ensureAuth()) return;
          try {
            await apiFetch(`/api/alerts?id=${b.dataset.del}`, { method: "DELETE" });
            loadRulesAndHistory();
          } catch (err) { showToast(err.message, "error"); }
        });
      });

      const hist = hData.history || [];
      container.querySelector("#alHistBody").innerHTML = hist.length ? hist.map((h) => `
        <tr>
          <td><small>${esc(fmtTimeIST(h.created_at))}</small></td>
          <td><b>${esc(h.market)}</b></td>
          <td>${esc(h.event_type)}</td>
          <td style="white-space:normal;max-width:360px">${esc(h.message)}</td>
          <td><span class="badge ${h.delivery_status === "SENT" ? "badge-green" : "badge-muted"}">${esc(h.delivery_status)}</span></td>
        </tr>`).join("") : `<tr><td colspan="5" class="center text-muted">No alerts triggered yet.</td></tr>`;
    } catch (err) {
      container.querySelector("#alRulesBody").innerHTML = `<tr><td colspan="8" class="center text-muted">${esc(err.message)}</td></tr>`;
    }
  }

  async function loadSettings() {
    try {
      const data = await apiFetch("/api/settings");
      if (!ctx.isActive()) return;
      const s = data.settings || {};
      const form = container.querySelector("#alSettingsForm");
      ["default_allocation", "max_open_paper_trades", "max_live_order_value", "max_daily_live_orders", "alert_cooldown_minutes", "default_paper_fee_bps", "telegram_chat_id", "webhook_url"].forEach((k) => {
        if (form[k] && s[k] !== undefined && s[k] !== "***configured***") form[k].value = s[k];
      });
      form.auto_paper_exit_enabled.checked = s.auto_paper_exit_enabled !== "false";
    } catch {
      // Ignore if D1 missing
    }
  }

  container.querySelector("#alRuleForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!ctx.ensureAuth()) return;
    const fd = new FormData(e.target);
    try {
      await apiFetch("/api/alerts", {
        method: "POST",
        body: {
          name: fd.get("name"),
          market: fd.get("market"),
          timeframe: fd.get("timeframe"),
          conditionType: fd.get("conditionType"),
          threshold: fd.get("threshold") === "" ? null : Number(fd.get("threshold")),
          channel: fd.get("channel")
        }
      });
      showToast("Alert rule created", "success");
      e.target.reset();
      loadRulesAndHistory();
    } catch (err) { showToast(err.message, "error"); }
  });

  container.querySelector("#alSettingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!ctx.ensureAuth()) return;
    const fd = new FormData(e.target);
    const body = {
      default_allocation: Number(fd.get("default_allocation")),
      max_open_paper_trades: Number(fd.get("max_open_paper_trades")),
      max_live_order_value: Number(fd.get("max_live_order_value")),
      max_daily_live_orders: Number(fd.get("max_daily_live_orders")),
      alert_cooldown_minutes: Number(fd.get("alert_cooldown_minutes")),
      default_paper_fee_bps: Number(fd.get("default_paper_fee_bps")),
      auto_paper_exit_enabled: fd.get("auto_paper_exit_enabled") === "on"
    };
    const chatId = String(fd.get("telegram_chat_id") || "").trim();
    const webhook = String(fd.get("webhook_url") || "").trim();
    if (chatId) body.telegram_chat_id = chatId;
    if (webhook) body.webhook_url = webhook;
    try {
      await apiFetch("/api/settings", { method: "PUT", body });
      showToast("Settings saved", "success");
    } catch (err) { showToast(err.message, "error"); }
  });

  container.querySelector("#alTestBtn").addEventListener("click", async () => {
    if (!ctx.ensureAuth()) return;
    try {
      const r = await apiFetch("/api/alerts/test", { method: "POST", body: { channel: "all" } });
      showToast(`Test alert status: ${r.deliveryStatus}`, r.deliveryStatus === "SENT" ? "success" : "warn");
      loadRulesAndHistory();
    } catch (err) { showToast(err.message, "error"); }
  });

  container.querySelector("#alBrowserPermBtn").addEventListener("click", async () => {
    if (!("Notification" in window)) {
      return showToast("Browser notifications not supported", "warn");
    }
    const perm = await Notification.requestPermission();
    showToast(`Notification permission: ${perm}`, perm === "granted" ? "success" : "warn");
  });

  await Promise.all([loadRulesAndHistory(), loadSettings()]);
}
