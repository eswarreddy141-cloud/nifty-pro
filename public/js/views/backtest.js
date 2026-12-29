// ============================================================
// Strategy Backtester View
// ============================================================

import { apiFetch, fmtInr, fmtTimeIST, esc, showToast } from "../api.js";
import { renderEquityCurve } from "../charts.js";

export async function renderBacktestView(container, ctx) {
  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Strategy Backtester</h1>
        <p class="page-sub">Walk-forward simulation with fees, stop-loss, trailing SL, equity curve &amp; saved runs.</p>
      </div>
    </div>

    <div class="card mb-12">
      <form id="btForm" class="form-row">
        <label class="field">Market
          <select name="market">
            ${(ctx.markets || []).map((m) => `<option value="${esc(m.id)}" ${m.id === "BTCINR" ? "selected" : ""}>${esc(m.id)}</option>`).join("")}
          </select>
        </label>
        <label class="field">Timeframe
          <select name="timeframe">
            <option value="5m" selected>5m</option>
            <option value="15m">15m</option>
            <option value="30m">30m</option>
            <option value="1h">1h</option>
            <option value="1d">1d</option>
          </select>
        </label>
        <label class="field">Strategy
          <select name="strategy">
            <option value="confluence">Confluence (EMA+RSI+VWAP+Gann)</option>
            <option value="ema_cross">EMA 9/21 Cross + EMA50</option>
            <option value="rsi_reversion">RSI Mean Reversion (30/70)</option>
            <option value="supertrend">Supertrend Flip (10, 3)</option>
          </select>
        </label>
        <label class="field">Capital (₹)<input type="number" name="initialCapital" value="100000"></label>
        <label class="field">Alloc %<input type="number" name="allocationPct" value="25" min="5" max="100"></label>
        <label class="field">SL %<input type="number" name="stopLossPct" value="1.5" step="0.1"></label>
        <label class="field">TP %<input type="number" name="takeProfitPct" value="3.0" step="0.1"></label>
        <label class="field">TSL %<input type="number" name="trailingSlPct" value="0" step="0.1"></label>
        <label class="field">Fee (bps)<input type="number" name="feeBps" value="5" min="0"></label>
        <label class="field">Bars<input type="number" name="bars" value="400" min="100" max="800"></label>
        <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-muted);padding-bottom:8px">
          <input type="checkbox" name="save" style="width:auto"> Save Run
        </label>
        <button class="btn btn-primary" type="submit" id="btRunBtn">▶ Run Backtest</button>
      </form>
    </div>

    <div id="btResults">
      <div class="card"><div class="empty-state">Configure parameters above and click <b>Run Backtest</b>.</div></div>
    </div>

    <div class="card mt-16">
      <div class="card-header"><h3 class="card-title">Saved Backtest Runs</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Market</th><th>TF</th><th>Strategy</th><th class="num">Trades</th><th class="num">Win %</th><th class="num">Net P&amp;L</th><th class="num">Max DD</th><th></th></tr></thead>
          <tbody id="btSavedBody"><tr><td colspan="9" class="center text-muted">Loading...</td></tr></tbody>
        </table>
      </div>
    </div>
  `;

  async function loadSaved() {
    const body = container.querySelector("#btSavedBody");
    try {
      const data = await apiFetch("/api/backtests");
      if (!ctx.isActive()) return;
      const runs = data.runs || [];
      body.innerHTML = runs.length ? runs.map((r) => `
        <tr>
          <td><b>${esc(r.name)}</b><br><small class="text-muted">${esc(fmtTimeIST(r.created_at))}</small></td>
          <td>${esc(r.market)}</td>
          <td>${esc(r.timeframe)}</td>
          <td>${esc(r.strategy)}</td>
          <td class="num">${r.trades_count}</td>
          <td class="num">${r.win_rate}%</td>
          <td class="num ${r.net_pnl >= 0 ? "text-green" : "text-red"}">${fmtInr(r.net_pnl)}</td>
          <td class="num text-red">${r.max_drawdown_pct}%</td>
          <td><button class="btn btn-sm btn-ghost" data-del="${r.id}">✕</button></td>
        </tr>`).join("") : `<tr><td colspan="9" class="center text-muted">No saved backtest runs yet.</td></tr>`;

      body.querySelectorAll("[data-del]").forEach((b) => {
        b.addEventListener("click", async () => {
          if (!ctx.ensureAuth()) return;
          try {
            await apiFetch(`/api/backtests?id=${b.dataset.del}`, { method: "DELETE" });
            loadSaved();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
    } catch {
      body.innerHTML = `<tr><td colspan="9" class="center text-muted">D1 not initialized.</td></tr>`;
    }
  }

  container.querySelector("#btForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const save = fd.get("save") === "on";
    if (save && !ctx.ensureAuth()) return;

    const btn = container.querySelector("#btRunBtn");
    btn.disabled = true;
    btn.textContent = "Running...";
    const out = container.querySelector("#btResults");

    try {
      const res = await apiFetch("/api/backtest", {
        method: "POST",
        body: {
          market: fd.get("market"),
          timeframe: fd.get("timeframe"),
          strategy: fd.get("strategy"),
          initialCapital: Number(fd.get("initialCapital")),
          allocationPct: Number(fd.get("allocationPct")),
          stopLossPct: Number(fd.get("stopLossPct")),
          takeProfitPct: Number(fd.get("takeProfitPct")),
          trailingSlPct: Number(fd.get("trailingSlPct")),
          feeBps: Number(fd.get("feeBps")),
          bars: Number(fd.get("bars")),
          save
        }
      });

      const m = res.metrics || {};
      const trades = res.trades || [];
      out.innerHTML = `
        <div class="grid grid-4 mb-12">
          <div class="kpi-card"><div class="kpi-label">Net P&amp;L</div><div class="kpi-value ${m.netPnl >= 0 ? "text-green" : "text-red"}">${fmtInr(m.netPnl)}</div><div class="kpi-sub">Return: ${m.returnPct}% | Final: ${fmtInr(m.finalCapital)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Win Rate</div><div class="kpi-value">${m.winRate}%</div><div class="kpi-sub">${m.winningTrades}W / ${m.losingTrades}L (${m.totalTrades} total)</div></div>
          <div class="kpi-card"><div class="kpi-label">Profit Factor</div><div class="kpi-value">${m.profitFactor}</div><div class="kpi-sub">Sharpe: ${m.sharpeRatio} | Exp: ${fmtInr(m.expectancy)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Max Drawdown</div><div class="kpi-value text-red">${m.maxDrawdownPct}%</div><div class="kpi-sub">Bars: ${m.barsAnalyzed} | Fees: ${fmtInr(m.totalFees)}</div></div>
        </div>
        <div class="card mb-12">
          <h3 class="card-title mb-12">Simulated Equity Curve — ${esc(res.market)} (${esc(res.timeframe)}, ${esc(m.strategy)})</h3>
          <div id="btEqChart" class="equity-container"></div>
        </div>
        <div class="card" style="padding:0;overflow:hidden">
          <div class="card-header" style="padding:14px 16px 0"><h3 class="card-title">Backtest Trades (${trades.length})</h3></div>
          <div class="table-wrap" style="max-height:360px">
            <table>
              <thead><tr><th>Side</th><th>Entry Time</th><th class="num">Entry</th><th class="num">Exit</th><th>Reason</th><th class="num">Fees</th><th class="num">Net P&amp;L</th></tr></thead>
              <tbody>
                ${trades.length ? trades.map((t) => `
                  <tr>
                    <td><span class="badge ${t.side === "BUY" ? "badge-green" : "badge-red"}">${esc(t.side)}</span></td>
                    <td><small>${esc(fmtTimeIST(t.entryTime))}</small></td>
                    <td class="num">${fmtInr(t.entryPrice)}</td>
                    <td class="num">${fmtInr(t.exitPrice)}</td>
                    <td><span class="badge badge-muted">${esc(t.exitReason)}</span></td>
                    <td class="num">${fmtInr(t.fees)}</td>
                    <td class="num ${t.netPnl >= 0 ? "text-green" : "text-red"}">${fmtInr(t.netPnl)} (${t.pnlPct}%)</td>
                  </tr>`).join("") : `<tr><td colspan="7" class="center text-muted">No trades triggered with these rules.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;
      renderEquityCurve(out.querySelector("#btEqChart"), res.equityCurve || []);
      if (save) {
        showToast("Backtest run saved!", "success");
        loadSaved();
      }
    } catch (err) {
      out.innerHTML = `<div class="card"><div class="empty-state">${esc(err.message)}</div></div>`;
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "▶ Run Backtest";
    }
  });

  await loadSaved();
}
