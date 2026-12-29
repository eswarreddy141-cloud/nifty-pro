// ============================================================
// Dashboard Overview View
// ============================================================

import { apiFetch, fmtInr, fmtNum, fmtTimeIST, esc, signalBadgeClass } from "../api.js";

export async function renderDashboard(container, ctx) {
  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Terminal Overview</h1>
        <p class="page-sub">Unified live signals, paper portfolio &amp; market pulse across NSE and Crypto.</p>
      </div>
      <div class="btn-group">
        <button class="btn btn-sm" id="dashRefreshBtn">↻ Refresh</button>
        <button class="btn btn-sm btn-primary" id="dashChartBtn">📈 Open Chart</button>
      </div>
    </div>

    <div class="grid grid-4" id="dashKpis">
      <div class="kpi-card"><div class="kpi-label">Paper Equity</div><div class="kpi-value" id="dEquity">—</div><div class="kpi-sub" id="dReturn">Loading...</div></div>
      <div class="kpi-card"><div class="kpi-label">Available Cash</div><div class="kpi-value" id="dCash">—</div><div class="kpi-sub" id="dAlloc">In open trades: —</div></div>
      <div class="kpi-card"><div class="kpi-label">Realized P&amp;L</div><div class="kpi-value" id="dPnl">—</div><div class="kpi-sub" id="dWinRate">Win rate: —</div></div>
      <div class="kpi-card"><div class="kpi-label">Open Trades</div><div class="kpi-value" id="dOpenCount">0</div><div class="kpi-sub" id="dClosedCount">Closed: 0</div></div>
    </div>

    <div class="grid grid-2 mt-16">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Live Market Pulse</h3>
          <button class="btn btn-sm btn-ghost" data-go="scanner">Full Scanner →</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Market</th><th class="num">Price</th><th class="num">RSI</th><th class="num">Score</th><th>Signal</th></tr>
            </thead>
            <tbody id="dashPulseBody">
              <tr><td colspan="5" class="center text-muted">Scanning markets...</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Active Paper Positions</h3>
          <button class="btn btn-sm btn-ghost" data-go="paper">Manage →</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Market</th><th>Side</th><th class="num">Entry</th><th class="num">SL</th><th class="num">T1</th></tr>
            </thead>
            <tbody id="dashOpenBody">
              <tr><td colspan="5" class="center text-muted">Loading...</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="grid grid-3 mt-16">
      <div class="card" style="cursor:pointer" data-go="options">
        <h3 class="card-title">⛓ Option Chain Analyzer</h3>
        <p class="text-muted mt-12" style="margin-bottom:0">Full NIFTY/BANKNIFTY/FINNIFTY chain with Black-Scholes Greeks, IV, PCR, Max Pain &amp; OI buildup.</p>
      </div>
      <div class="card" style="cursor:pointer" data-go="backtest">
        <h3 class="card-title">◷ Strategy Backtester</h3>
        <p class="text-muted mt-12" style="margin-bottom:0">Test Confluence, EMA Cross, RSI Reversion &amp; Supertrend strategies with equity curve &amp; drawdown analytics.</p>
      </div>
      <div class="card" style="cursor:pointer" data-go="live">
        <h3 class="card-title">⚡ Guarded Live Execution</h3>
        <p class="text-muted mt-12" style="margin-bottom:0">Dual-locked Upstox live order terminal with dry-run default, risk caps, and full D1 audit logging.</p>
      </div>
    </div>

    <div class="card mt-16">
      <div class="card-header">
        <h3 class="card-title">Recent Alerts</h3>
        <button class="btn btn-sm btn-ghost" data-go="alerts">Configure →</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Time</th><th>Market</th><th>Event</th><th>Message</th><th>Status</th></tr></thead>
          <tbody id="dashAlertsBody"><tr><td colspan="5" class="center text-muted">Loading...</td></tr></tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector("#dashChartBtn")?.addEventListener("click", () => ctx.navigate("chart"));
  container.querySelectorAll("[data-go]").forEach((el) => {
    el.addEventListener("click", () => ctx.navigate(el.dataset.go));
  });

  async function loadAll() {
    // 1. Paper Account
    try {
      const acc = await apiFetch("/api/paper-account");
      const s = acc.summary || {};
      const a = acc.account || {};
      container.querySelector("#dEquity").textContent = fmtInr(s.equity);
      const retEl = container.querySelector("#dReturn");
      retEl.textContent = `Return: ${s.totalReturnPct >= 0 ? "+" : ""}${s.totalReturnPct}%`;
      retEl.className = `kpi-sub ${s.totalReturnPct >= 0 ? "text-green" : "text-red"}`;
      container.querySelector("#dCash").textContent = fmtInr(a.available_capital);
      container.querySelector("#dAlloc").textContent = `Allocated: ${fmtInr(s.allocatedInOpen)}`;
      const pnlEl = container.querySelector("#dPnl");
      pnlEl.textContent = fmtInr(s.totalRealizedPnl);
      pnlEl.className = `kpi-value ${s.totalRealizedPnl >= 0 ? "text-green" : "text-red"}`;
      container.querySelector("#dWinRate").textContent = `Win rate: ${s.winRate}%`;
      container.querySelector("#dOpenCount").textContent = String(s.openCount || 0);
      container.querySelector("#dClosedCount").textContent = `Closed: ${s.totalClosed || 0}`;

      const openBody = container.querySelector("#dashOpenBody");
      const open = acc.openTrades || [];
      openBody.innerHTML = open.length
        ? open.map((t) => `
            <tr>
              <td><b>${esc(t.market)}</b></td>
              <td><span class="badge ${t.side === "BUY" ? "badge-green" : "badge-red"}">${esc(t.side)}</span></td>
              <td class="num">${fmtInr(t.entry_price)}</td>
              <td class="num text-red">${fmtInr(t.stop_loss)}</td>
              <td class="num text-green">${fmtInr(t.target1)}</td>
            </tr>`).join("")
        : `<tr><td colspan="5" class="center text-muted">No open paper positions</td></tr>`;
    } catch (err) {
      container.querySelector("#dReturn").textContent = err.message.includes("D1") ? "Init D1 schema.sql" : err.message;
      container.querySelector("#dashOpenBody").innerHTML = `<tr><td colspan="5" class="center text-muted">${esc(err.message)}</td></tr>`;
    }

    // 2. Market Pulse Scanner
    try {
      const scan = await apiFetch("/api/scanner?markets=NIFTY50,BANKNIFTY,BTCINR,ETHINR,SOLINR&timeframe=5m");
      const body = container.querySelector("#dashPulseBody");
      body.innerHTML = (scan.results || []).map((r) => {
        if (!r.connected) {
          return `<tr><td><b>${esc(r.market)}</b></td><td colspan="4" class="text-muted">${esc(r.error || "Unavailable")}</td></tr>`;
        }
        const scoreCls = r.score > 20 ? "text-green" : r.score < -20 ? "text-red" : "text-amber";
        return `
          <tr style="cursor:pointer" data-open-market="${esc(r.market)}">
            <td><b>${esc(r.market)}</b><br><small class="text-muted">${esc(r.assetClass)}</small></td>
            <td class="num">${fmtInr(r.price)}</td>
            <td class="num">${fmtNum(r.rsi14, 1)}</td>
            <td class="num ${scoreCls}">${r.score > 0 ? "+" : ""}${r.score}</td>
            <td><span class="badge ${signalBadgeClass(r.signal)}">${esc(r.signal)}</span></td>
          </tr>`;
      }).join("");
      body.querySelectorAll("[data-open-market]").forEach((tr) => {
        tr.addEventListener("click", () => ctx.navigate("chart", { market: tr.dataset.openMarket }));
      });
    } catch (err) {
      container.querySelector("#dashPulseBody").innerHTML = `<tr><td colspan="5" class="center text-muted">${esc(err.message)}</td></tr>`;
    }

    // 3. Recent alerts
    try {
      const ah = await apiFetch("/api/alerts/history?limit=6");
      const body = container.querySelector("#dashAlertsBody");
      const rows = ah.history || [];
      body.innerHTML = rows.length
        ? rows.map((h) => `
            <tr>
              <td><small>${esc(fmtTimeIST(h.created_at))}</small></td>
              <td><b>${esc(h.market)}</b></td>
              <td>${esc(h.event_type)}</td>
              <td style="white-space:normal;max-width:340px">${esc(h.message)}</td>
              <td><span class="badge ${h.delivery_status === "SENT" ? "badge-green" : "badge-muted"}">${esc(h.delivery_status)}</span></td>
            </tr>`).join("")
        : `<tr><td colspan="5" class="center text-muted">No alerts triggered yet.</td></tr>`;
    } catch {
      container.querySelector("#dashAlertsBody").innerHTML = `<tr><td colspan="5" class="center text-muted">Connect D1 database to view alert history.</td></tr>`;
    }
  }

  container.querySelector("#dashRefreshBtn")?.addEventListener("click", loadAll);
  await loadAll();
  const timer = setInterval(loadAll, 60_000);
  return { cleanup: () => clearInterval(timer) };
}
