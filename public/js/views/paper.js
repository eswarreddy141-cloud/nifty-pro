// ============================================================
// Paper Trading Terminal, Trade Journal & P&L Analytics View
// ============================================================

import { apiFetch, fmtInr, fmtNum, fmtTimeIST, esc, showToast } from "../api.js";
import { renderEquityCurve } from "../charts.js";

export async function renderPaperView(container, ctx) {
  let activeTab = "positions";

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Paper Trading Terminal</h1>
        <p class="page-sub">Virtual execution with automated SL, Trailing SL, Cron exits, Trade Journal &amp; P&amp;L analytics.</p>
      </div>
      <div class="btn-group">
        <button class="btn btn-sm" id="ppTickBtn">⟳ Run SL/TP Check</button>
        <button class="btn btn-sm" id="ppResetBtn">Reset Account</button>
        <button class="btn btn-sm btn-primary" id="ppRefreshBtn">↻ Refresh</button>
      </div>
    </div>

    <div class="grid grid-4 mb-12">
      <div class="kpi-card"><div class="kpi-label">Equity</div><div class="kpi-value" id="ppEquity">—</div><div class="kpi-sub" id="ppRet">Return: —</div></div>
      <div class="kpi-card"><div class="kpi-label">Available Cash</div><div class="kpi-value" id="ppCash">—</div><div class="kpi-sub" id="ppAlloc">Allocated: —</div></div>
      <div class="kpi-card"><div class="kpi-label">Realized P&amp;L</div><div class="kpi-value" id="ppPnl">—</div><div class="kpi-sub" id="ppFees">Fees: —</div></div>
      <div class="kpi-card"><div class="kpi-label">Win Rate / Closed</div><div class="kpi-value" id="ppWin">—</div><div class="kpi-sub" id="ppCounts">Open: 0 | Closed: 0</div></div>
    </div>

    <div class="tabs" id="ppTabs">
      <div class="tab active" data-tab="positions">Open Positions &amp; Entry</div>
      <div class="tab" data-tab="journal">Trade History &amp; Journal</div>
      <div class="tab" data-tab="analytics">P&amp;L Analytics &amp; Equity</div>
    </div>

    <div id="ppTabContent"></div>
  `;

  async function refreshAccount() {
    try {
      const data = await apiFetch("/api/paper-account");
      if (!ctx.isActive()) return null;
      const a = data.account || {};
      const s = data.summary || {};
      container.querySelector("#ppEquity").textContent = fmtInr(s.equity);
      const rEl = container.querySelector("#ppRet");
      rEl.textContent = `Return: ${s.totalReturnPct >= 0 ? "+" : ""}${s.totalReturnPct}%`;
      rEl.className = `kpi-sub ${s.totalReturnPct >= 0 ? "text-green" : "text-red"}`;
      container.querySelector("#ppCash").textContent = fmtInr(a.available_capital);
      container.querySelector("#ppAlloc").textContent = `Allocated: ${fmtInr(s.allocatedInOpen)}`;
      const pEl = container.querySelector("#ppPnl");
      pEl.textContent = fmtInr(s.totalRealizedPnl);
      pEl.className = `kpi-value ${s.totalRealizedPnl >= 0 ? "text-green" : "text-red"}`;
      container.querySelector("#ppFees").textContent = `Fees: ${fmtInr(s.totalFees)}`;
      container.querySelector("#ppWin").textContent = `${s.winRate}%`;
      container.querySelector("#ppCounts").textContent = `Open: ${s.openCount} | Closed: ${s.totalClosed}`;
      return data;
    } catch (err) {
      showToast(err.message, "error");
      return null;
    }
  }

  async function renderPositionsTab() {
    const host = container.querySelector("#ppTabContent");
    const acc = await refreshAccount();
    if (!ctx.isActive() || !host) return;
    const open = acc?.openTrades || [];

    host.innerHTML = `
      <div class="card mb-12">
        <h3 class="card-title mb-12">New Paper Trade Ticket</h3>
        <form id="ppEntryForm" class="form-row">
          <label class="field">Market
            <select name="market">
              ${(ctx.markets || []).map((m) => `<option value="${esc(m.id)}" ${m.id === "BTCINR" ? "selected" : ""}>${esc(m.id)}</option>`).join("")}
            </select>
          </label>
          <label class="field">Mode
            <select name="mode">
              <option value="manual">Manual</option>
              <option value="signal">Strict Signal Only</option>
            </select>
          </label>
          <label class="field">Side
            <select name="side"><option value="BUY">BUY</option><option value="SELL">SELL</option></select>
          </label>
          <label class="field">Allocation (₹)<input type="number" name="allocation" value="10000" min="100" step="100"></label>
          <label class="field">Stop Loss (opt)<input type="number" name="stopLoss" step="any" placeholder="Auto"></label>
          <label class="field">Target 1 (opt)<input type="number" name="target1" step="any" placeholder="Auto"></label>
          <label class="field">Trailing SL %<input type="number" name="trailingSlPct" step="0.1" min="0" placeholder="e.g. 1.5"></label>
          <button type="submit" class="btn btn-primary">Open Paper Trade</button>
        </form>
      </div>

      <div class="card" style="padding:0;overflow:hidden">
        <div class="card-header" style="padding:14px 16px 0"><h3 class="card-title">Open Positions (${open.length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Market</th><th>Side</th><th class="num">Entry</th><th class="num">Qty</th><th class="num">Alloc</th><th class="num">SL (TSL%)</th><th class="num">T1 / T2</th><th>Opened</th><th>Actions</th></tr>
            </thead>
            <tbody id="ppOpenBody">
              ${open.length ? open.map((t) => `
                <tr>
                  <td class="mono">#${t.id}</td>
                  <td><b>${esc(t.market)}</b><br><small class="text-muted">${esc(t.symbol || "")}</small></td>
                  <td><span class="badge ${t.side === "BUY" ? "badge-green" : "badge-red"}">${esc(t.side)}</span></td>
                  <td class="num">${fmtInr(t.entry_price)}</td>
                  <td class="num">${fmtNum(t.quantity, 5)}</td>
                  <td class="num">${fmtInr(t.allocated_capital)}</td>
                  <td class="num text-red">${fmtInr(t.stop_loss)}${t.trailing_sl_pct ? `<br><small class="text-amber">TSL ${t.trailing_sl_pct}%</small>` : ""}</td>
                  <td class="num text-green">${fmtInr(t.target1)}<br><small>${fmtInr(t.target2)}</small></td>
                  <td><small>${esc(fmtTimeIST(t.opened_at))}</small></td>
                  <td>
                    <div class="btn-group">
                      <button class="btn btn-sm btn-ghost" data-mod="${t.id}">Edit</button>
                      <button class="btn btn-sm btn-red" data-close="${t.id}">Close</button>
                    </div>
                  </td>
                </tr>`).join("") : `<tr><td colspan="10" class="center text-muted">No open positions.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    host.querySelector("#ppEntryForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!ctx.ensureAuth()) return;
      const fd = new FormData(e.target);
      try {
        const res = await apiFetch("/api/paper-entry", {
          method: "POST",
          body: {
            market: fd.get("market"),
            mode: fd.get("mode"),
            side: fd.get("side"),
            allocation: Number(fd.get("allocation")),
            stopLoss: fd.get("stopLoss") ? Number(fd.get("stopLoss")) : undefined,
            target1: fd.get("target1") ? Number(fd.get("target1")) : undefined,
            trailingSlPct: fd.get("trailingSlPct") ? Number(fd.get("trailingSlPct")) : undefined
          }
        });
        showToast(`Opened paper ${res.side} ${res.market} (#${res.tradeId})`, "success");
        renderPositionsTab();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    host.querySelectorAll("[data-close]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!ctx.ensureAuth()) return;
        const id = Number(btn.dataset.close);
        try {
          const res = await apiFetch("/api/paper-exit", { method: "POST", body: { tradeId: id, reason: "MANUAL" } });
          showToast(`Closed #${id} — Net P&L: ${fmtInr(res.netPnl)} (${res.pnlPct}%)`, res.netPnl >= 0 ? "success" : "warn");
          renderPositionsTab();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    host.querySelectorAll("[data-mod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = Number(btn.dataset.mod);
        const t = open.find((x) => x.id === id);
        if (!t) return;
        ctx.openModal(`Modify Trade #${id} (${t.market})`, `
          <form id="modTradeForm" class="grid" style="gap:10px">
            <label class="field">Stop Loss<input name="stopLoss" type="number" step="any" value="${t.stop_loss ?? ""}"></label>
            <label class="field">Trailing SL %<input name="trailingSlPct" type="number" step="0.1" value="${t.trailing_sl_pct ?? ""}"></label>
            <label class="field">Target 1<input name="target1" type="number" step="any" value="${t.target1 ?? ""}"></label>
            <label class="field">Target 2<input name="target2" type="number" step="any" value="${t.target2 ?? ""}"></label>
            <label class="field">Notes<textarea name="notes" rows="2">${esc(t.notes || "")}</textarea></label>
            <button class="btn btn-primary" type="submit">Save Changes</button>
          </form>
        `, (m) => {
          m.querySelector("#modTradeForm").addEventListener("submit", async (e) => {
            e.preventDefault();
            if (!ctx.ensureAuth()) return;
            const fd = new FormData(e.target);
            try {
              await apiFetch("/api/paper-modify", {
                method: "PATCH",
                body: {
                  tradeId: id,
                  stopLoss: fd.get("stopLoss") === "" ? null : Number(fd.get("stopLoss")),
                  trailingSlPct: fd.get("trailingSlPct") === "" ? null : Number(fd.get("trailingSlPct")),
                  target1: fd.get("target1") === "" ? null : Number(fd.get("target1")),
                  target2: fd.get("target2") === "" ? null : Number(fd.get("target2")),
                  notes: fd.get("notes")
                }
              });
              showToast(`Updated trade #${id}`, "success");
              ctx.closeModal();
              renderPositionsTab();
            } catch (err) {
              showToast(err.message, "error");
            }
          });
        });
      });
    });
  }

  async function renderJournalTab() {
    const host = container.querySelector("#ppTabContent");
    host.innerHTML = `<div class="card"><div class="empty-state">Loading trade journal...</div></div>`;
    try {
      const data = await apiFetch("/api/paper-trades?status=CLOSED&limit=100");
      if (!ctx.isActive()) return;
      const rows = data.trades || [];
      host.innerHTML = `
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>ID</th><th>Market</th><th>Side</th><th class="num">Entry → Exit</th><th class="num">Net P&amp;L</th><th>Reason</th><th>Rating / Tags</th><th>Closed</th><th>Journal</th></tr>
              </thead>
              <tbody>
                ${rows.length ? rows.map((t) => {
                  const pnl = Number(t.realized_pnl || 0);
                  return `
                    <tr>
                      <td class="mono">#${t.id}</td>
                      <td><b>${esc(t.market)}</b></td>
                      <td><span class="badge ${t.side === "BUY" ? "badge-green" : "badge-red"}">${esc(t.side)}</span></td>
                      <td class="num">${fmtInr(t.entry_price)} → ${fmtInr(t.exit_price)}</td>
                      <td class="num ${pnl >= 0 ? "text-green" : "text-red"}"><b>${fmtInr(pnl)}</b><br><small>${t.realized_pnl_pct ?? 0}%</small></td>
                      <td><span class="badge badge-muted">${esc(t.exit_reason || "MANUAL")}</span></td>
                      <td>${t.rating ? "★".repeat(t.rating) : "—"}<br><small class="text-muted">${esc(t.tags || "")}</small></td>
                      <td><small>${esc(fmtTimeIST(t.closed_at))}</small></td>
                      <td><button class="btn btn-sm btn-ghost" data-jedit="${t.id}">Edit Note</button></td>
                    </tr>`;
                }).join("") : `<tr><td colspan="9" class="center text-muted">No closed trades yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;

      host.querySelectorAll("[data-jedit]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = Number(btn.dataset.jedit);
          const t = rows.find((x) => x.id === id);
          ctx.openModal(`Trade Journal #${id}`, `
            <form id="jForm" class="grid" style="gap:10px">
              <label class="field">Tags (comma separated)<input name="tags" value="${esc(t.tags || "")}" placeholder="breakout, fomo, A+"></label>
              <label class="field">Self Rating (1-5)<input name="rating" type="number" min="1" max="5" value="${t.rating || ""}"></label>
              <label class="field">Notes / Lessons<textarea name="notes" rows="4">${esc(t.notes || "")}</textarea></label>
              <button class="btn btn-primary" type="submit">Save Journal Entry</button>
            </form>
          `, (m) => {
            m.querySelector("#jForm").addEventListener("submit", async (e) => {
              e.preventDefault();
              if (!ctx.ensureAuth()) return;
              const fd = new FormData(e.target);
              try {
                await apiFetch("/api/paper-journal", {
                  method: "PATCH",
                  body: {
                    tradeId: id,
                    tags: fd.get("tags"),
                    rating: fd.get("rating") ? Number(fd.get("rating")) : null,
                    notes: fd.get("notes")
                  }
                });
                showToast("Journal updated", "success");
                ctx.closeModal();
                renderJournalTab();
              } catch (err) {
                showToast(err.message, "error");
              }
            });
          });
        });
      });
    } catch (err) {
      host.innerHTML = `<div class="card"><div class="empty-state">${esc(err.message)}</div></div>`;
    }
  }

  async function renderAnalyticsTab() {
    const host = container.querySelector("#ppTabContent");
    host.innerHTML = `<div class="card"><div class="empty-state">Computing analytics...</div></div>`;
    try {
      const data = await apiFetch("/api/paper-analytics");
      if (!ctx.isActive()) return;
      const m = data.metrics || {};
      host.innerHTML = `
        <div class="grid grid-4 mb-12">
          <div class="kpi-card"><div class="kpi-label">Profit Factor</div><div class="kpi-value">${m.profitFactor}</div><div class="kpi-sub">Gross W: ${fmtInr(m.grossWin)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Expectancy / Trade</div><div class="kpi-value">${fmtInr(m.expectancy)}</div><div class="kpi-sub">Avg W: ${fmtInr(m.avgWin)} | L: ${fmtInr(m.avgLoss)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Max Drawdown</div><div class="kpi-value text-red">${m.maxDrawdownPct}%</div><div class="kpi-sub">Total Fees: ${fmtInr(m.totalFees)}</div></div>
          <div class="kpi-card"><div class="kpi-label">Win / Loss</div><div class="kpi-value">${m.wins} / ${m.losses}</div><div class="kpi-sub">Win Rate: ${m.winRate}%</div></div>
        </div>
        <div class="card mb-12">
          <h3 class="card-title mb-12">Paper Portfolio Equity Curve</h3>
          <div id="ppEquityChart" class="equity-container"></div>
        </div>
        <div class="card">
          <h3 class="card-title mb-12">Performance by Market</h3>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Market</th><th class="num">Trades</th><th class="num">Wins</th><th class="num">Net P&amp;L</th></tr></thead>
              <tbody>
                ${(data.byMarket || []).length ? data.byMarket.map((bm) => `
                  <tr>
                    <td><b>${esc(bm.market)}</b></td>
                    <td class="num">${bm.trades}</td>
                    <td class="num">${bm.wins}</td>
                    <td class="num ${bm.netPnl >= 0 ? "text-green" : "text-red"}">${fmtInr(bm.netPnl)}</td>
                  </tr>`).join("") : `<tr><td colspan="4" class="center text-muted">No closed trades yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      `;
      renderEquityCurve(host.querySelector("#ppEquityChart"), data.equityCurve || []);
    } catch (err) {
      host.innerHTML = `<div class="card"><div class="empty-state">${esc(err.message)}</div></div>`;
    }
  }

  function loadActiveTab() {
    if (activeTab === "positions") return renderPositionsTab();
    if (activeTab === "journal") return renderJournalTab();
    return renderAnalyticsTab();
  }

  container.querySelectorAll("#ppTabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activeTab = tab.dataset.tab;
      container.querySelectorAll("#ppTabs .tab").forEach((t) => t.classList.toggle("active", t === tab));
      loadActiveTab();
    });
  });

  container.querySelector("#ppRefreshBtn").addEventListener("click", loadActiveTab);
  container.querySelector("#ppTickBtn").addEventListener("click", async () => {
    if (!ctx.ensureAuth()) return;
    try {
      const r = await apiFetch("/api/paper-tick", { method: "POST" });
      showToast(`Checked ${r.checked} trades • Closed: ${r.closed?.length || 0} • Updated SL: ${r.updated?.length || 0}`, "success");
      loadActiveTab();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  container.querySelector("#ppResetBtn").addEventListener("click", () => {
    ctx.openModal("Reset Paper Account", `
      <form id="resetForm" class="grid" style="gap:10px">
        <label class="field">Starting Virtual Capital (₹)<input name="capital" type="number" value="100000" min="1000"></label>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px">
          <input type="checkbox" name="clearTrades" style="width:auto"> Also delete all trade history
        </label>
        <button class="btn btn-red" type="submit">Confirm Reset</button>
      </form>
    `, (m) => {
      m.querySelector("#resetForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!ctx.ensureAuth()) return;
        const fd = new FormData(e.target);
        try {
          await apiFetch("/api/paper-reset", {
            method: "POST",
            body: {
              initialCapital: Number(fd.get("capital")),
              clearTrades: fd.get("clearTrades") === "on",
              confirm: true
            }
          });
          showToast("Paper account reset", "success");
          ctx.closeModal();
          loadActiveTab();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  });

  await loadActiveTab();
}
