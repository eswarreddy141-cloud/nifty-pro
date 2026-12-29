// ============================================================
// Guarded Live Upstox Broker Execution View
// ============================================================

import { apiFetch, fmtInr, fmtTimeIST, esc, showToast } from "../api.js";

export async function renderLiveView(container, ctx, params = {}) {
  let status = null;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Live Broker Execution (Upstox)</h1>
        <p class="page-sub">Dual-locked real order terminal. Defaults to DRY-RUN simulation until explicitly armed.</p>
      </div>
      <div class="btn-group">
        <button class="btn btn-sm" id="lvRefreshBtn">↻ Refresh</button>
      </div>
    </div>

    <div id="lvBanner" class="banner banner-safe">
      <div><b>Checking safety locks...</b></div>
    </div>

    <div class="grid grid-2 mb-12">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Order Ticket</h3>
          <span class="badge badge-amber" id="lvModeBadge">DRY-RUN SAFE</span>
        </div>
        <form id="lvOrderForm" class="grid" style="gap:10px">
          <label class="field">Instrument Key
            <input name="instrumentKey" value="${esc(params.instrumentKey || "NSE_EQ|INE002A01018")}" placeholder="e.g. NSE_FO|... or NSE_EQ|..." required>
          </label>
          <label class="field">Trading Symbol (label)
            <input name="tradingSymbol" value="${esc(params.tradingSymbol || "")}" placeholder="Optional label">
          </label>
          <div class="form-row">
            <label class="field">Action
              <select name="transactionType"><option value="BUY">BUY</option><option value="SELL">SELL</option></select>
            </label>
            <label class="field">Order Type
              <select name="orderType"><option value="MARKET">MARKET</option><option value="LIMIT">LIMIT</option><option value="SL">SL</option><option value="SL-M">SL-M</option></select>
            </label>
            <label class="field">Product
              <select name="product"><option value="I">Intraday (I)</option><option value="D">Delivery (D)</option></select>
            </label>
          </div>
          <div class="form-row">
            <label class="field">Quantity<input name="quantity" type="number" min="1" value="${esc(params.qty || 1)}" required></label>
            <label class="field">Price (Limit/Est)<input name="price" type="number" step="0.05" value="${esc(params.price || "")}"></label>
            <label class="field">Trigger Price<input name="triggerPrice" type="number" step="0.05" value="0"></label>
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;padding:6px 10px;background:var(--bg-1);border-radius:8px;border:1px solid var(--border)">
            <input type="checkbox" name="dryRun" checked style="width:auto">
            <span><b>Dry-Run Mode</b> (recommended — validate &amp; log only, send NO real order)</span>
          </label>
          <button class="btn btn-primary" type="submit" id="lvSubmitBtn">Validate Order (Dry-Run)</button>
        </form>
      </div>

      <div class="card">
        <h3 class="card-title mb-12">Safety Limits &amp; Account</h3>
        <table class="kv-table" id="lvStatusTable">
          <tr><td>Admin Auth</td><td id="lsAuth">—</td></tr>
          <tr><td>Upstox Token</td><td id="lsToken">—</td></tr>
          <tr><td>ENV: LIVE_TRADING_ENABLED</td><td id="lsEnv">—</td></tr>
          <tr><td>Terminal Armed Switch</td><td id="lsArmed">—</td></tr>
          <tr><td>Max Order Value</td><td id="lsMaxVal">—</td></tr>
          <tr><td>Daily Orders Used</td><td id="lsDaily">—</td></tr>
          <tr><td>Max Daily Loss</td><td id="lsMaxLoss">—</td></tr>
        </table>
        <div class="btn-group mt-12">
          <button class="btn btn-sm btn-amber" id="lvArmBtn">Toggle Arm Switch</button>
          <button class="btn btn-sm btn-ghost" id="lvFundsBtn">Load Upstox Funds</button>
        </div>
        <div id="lvFundsBox" class="mt-12 text-muted" style="font-size:12px"></div>
      </div>
    </div>

    <div class="card" style="padding:0;overflow:hidden">
      <div class="card-header" style="padding:14px 16px 0"><h3 class="card-title">Live Order Audit Log (Dry-Run &amp; Real)</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Time</th><th>Symbol / Key</th><th>Side</th><th>Type</th><th class="num">Qty</th><th class="num">Est Value</th><th>Mode</th><th>Status</th><th>Broker ID</th></tr></thead>
          <tbody id="lvAuditBody"><tr><td colspan="9" class="center text-muted">Unlock admin key to load live execution data.</td></tr></tbody>
        </table>
      </div>
    </div>
  `;

  const form = container.querySelector("#lvOrderForm");
  form.querySelector('[name="dryRun"]').addEventListener("change", (e) => {
    const isDry = e.target.checked;
    const badge = container.querySelector("#lvModeBadge");
    const btn = container.querySelector("#lvSubmitBtn");
    badge.textContent = isDry ? "DRY-RUN SAFE" : "LIVE ORDER ARMED";
    badge.className = `badge ${isDry ? "badge-amber" : "badge-red"}`;
    btn.textContent = isDry ? "Validate Order (Dry-Run)" : "⚡ PLACE REAL ORDER";
    btn.className = `btn ${isDry ? "btn-primary" : "btn-red"}`;
  });

  async function loadLive() {
    if (!ctx.hasAuth()) {
      container.querySelector("#lvBanner").className = "banner banner-warn";
      container.querySelector("#lvBanner").innerHTML = `<div><b>🔒 Admin Authentication Required</b> — Click "Unlock Admin" in the top bar to access Live Execution controls.</div>`;
      container.querySelector("#lsAuth").textContent = "LOCKED";
      return;
    }

    try {
      status = await apiFetch("/api/live/status");
      if (!ctx.isActive()) return;
      const banner = container.querySelector("#lvBanner");
      if (status.canExecuteLive) {
        banner.className = "banner banner-danger";
        banner.innerHTML = `<div><b>⚡ LIVE TRADING ARMED</b> — Both Worker env and terminal switch are enabled. Double-check Dry-Run toggle before submitting.</div>`;
      } else {
        banner.className = "banner banner-safe";
        banner.innerHTML = `<div><b>🛡 LIVE TRADING LOCKED</b> — Dry-run simulation is active. Real orders require <code>LIVE_TRADING_ENABLED=true</code> AND the Armed switch enabled.</div>`;
      }

      container.querySelector("#lsAuth").textContent = "UNLOCKED";
      container.querySelector("#lsToken").textContent = status.upstoxTokenConfigured ? "CONFIGURED" : "MISSING";
      container.querySelector("#lsEnv").textContent = status.envEnabled ? "TRUE" : "FALSE";
      container.querySelector("#lsArmed").textContent = status.armed ? "ARMED" : "DISARMED";
      container.querySelector("#lsMaxVal").textContent = fmtInr(status.limits?.maxOrderValue);
      container.querySelector("#lsDaily").textContent = `${status.dailyLiveOrdersExecuted} / ${status.limits?.maxDailyOrders}`;
      container.querySelector("#lsMaxLoss").textContent = fmtInr(status.limits?.maxDailyLoss);

      const orders = await apiFetch("/api/live/orders");
      if (!ctx.isActive()) return;
      const body = container.querySelector("#lvAuditBody");
      const rows = orders.auditLog || [];
      body.innerHTML = rows.length ? rows.map((o) => `
        <tr>
          <td><small>${esc(fmtTimeIST(o.created_at))}</small></td>
          <td><b>${esc(o.trading_symbol || o.instrument_key)}</b></td>
          <td><span class="badge ${o.transaction_type === "BUY" ? "badge-green" : "badge-red"}">${esc(o.transaction_type)}</span></td>
          <td>${esc(o.order_type)} (${esc(o.product)})</td>
          <td class="num">${o.quantity}</td>
          <td class="num">${fmtInr(o.estimated_value)}</td>
          <td><span class="badge ${o.dry_run ? "badge-amber" : "badge-red"}">${o.dry_run ? "DRY-RUN" : "LIVE"}</span></td>
          <td><span class="badge badge-muted">${esc(o.status)}</span></td>
          <td class="mono"><small>${esc(o.broker_order_id || "—")}</small></td>
        </tr>`).join("") : `<tr><td colspan="9" class="center text-muted">No orders logged yet.</td></tr>`;
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  container.querySelector("#lvArmBtn").addEventListener("click", async () => {
    if (!ctx.ensureAuth()) return;
    const nextArmed = !(status?.armed);
    try {
      await apiFetch("/api/settings", { method: "PUT", body: { live_trading_armed: nextArmed } });
      showToast(`Live trading ${nextArmed ? "ARMED" : "DISARMED"}`, nextArmed ? "warn" : "success");
      loadLive();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  container.querySelector("#lvFundsBtn").addEventListener("click", async () => {
    if (!ctx.ensureAuth()) return;
    const box = container.querySelector("#lvFundsBox");
    box.textContent = "Loading funds...";
    try {
      const res = await apiFetch("/api/live/funds");
      const eq = res.funds?.equity || {};
      box.innerHTML = `Equity Available Margin: <b class="text-green mono">${fmtInr(eq.available_margin)}</b> | Used: <b class="mono">${fmtInr(eq.used_margin)}</b>`;
    } catch (err) {
      box.textContent = `Error: ${err.message}`;
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!ctx.ensureAuth()) return;
    const fd = new FormData(form);
    const dryRun = fd.get("dryRun") === "on";
    const payload = {
      instrumentKey: fd.get("instrumentKey"),
      tradingSymbol: fd.get("tradingSymbol"),
      transactionType: fd.get("transactionType"),
      orderType: fd.get("orderType"),
      product: fd.get("product"),
      quantity: Number(fd.get("quantity")),
      price: Number(fd.get("price") || 0),
      estimatedPrice: Number(fd.get("price") || 0),
      triggerPrice: Number(fd.get("triggerPrice") || 0),
      dryRun
    };

    const submitOrder = async (confirmLive = false) => {
      try {
        const res = await apiFetch("/api/live/order", {
          method: "POST",
          body: { ...payload, confirmLive }
        });
        showToast(res.message || `Order status: ${res.status}`, "success");
        loadLive();
      } catch (err) {
        showToast(err.message, "error");
      }
    };

    if (dryRun) {
      await submitOrder(false);
    } else {
      ctx.openModal("⚠ Confirm REAL Upstox Order", `
        <p class="text-red" style="margin-top:0"><b>You are about to transmit a REAL money order to Upstox.</b></p>
        <table class="kv-table mb-12">
          <tr><td>Instrument</td><td>${esc(payload.tradingSymbol || payload.instrumentKey)}</td></tr>
          <tr><td>Action</td><td>${esc(payload.transactionType)} ${payload.quantity}</td></tr>
          <tr><td>Type / Product</td><td>${esc(payload.orderType)} / ${esc(payload.product)}</td></tr>
          <tr><td>Est. Price</td><td>${fmtInr(payload.price)}</td></tr>
        </table>
        <div class="grid grid-2" style="gap:8px">
          <button class="btn btn-ghost" id="cancelLiveBtn">Cancel</button>
          <button class="btn btn-red" id="confirmLiveBtn">CONFIRM &amp; SEND</button>
        </div>
      `, (m) => {
        m.querySelector("#cancelLiveBtn").addEventListener("click", ctx.closeModal);
        m.querySelector("#confirmLiveBtn").addEventListener("click", async () => {
          ctx.closeModal();
          await submitOrder(true);
        });
      });
    }
  });

  container.querySelector("#lvRefreshBtn").addEventListener("click", loadLive);
  await loadLive();
}
