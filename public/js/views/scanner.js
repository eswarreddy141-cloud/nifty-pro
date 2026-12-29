// ============================================================
// Multi-Market / Multi-Timeframe Scanner & Watchlist View
// ============================================================

import { apiFetch, fmtInr, fmtNum, esc, showToast, signalBadgeClass } from "../api.js";

export async function renderScannerView(container, ctx) {
  let group = "all";
  let timeframe = "5m";

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Multi-Timeframe Signal Scanner</h1>
        <p class="page-sub">Scan Indian indices, blue-chip equities, and crypto pairs simultaneously.</p>
      </div>
      <div class="btn-group">
        <select id="scGroup" style="width:140px">
          <option value="all">Top Mixed</option>
          <option value="indices">NSE Indices</option>
          <option value="equities">NSE Equities</option>
          <option value="crypto">Crypto (INR)</option>
        </select>
        <select id="scTf" style="width:95px">
          <option value="5m">5m</option>
          <option value="15m">15m</option>
          <option value="30m">30m</option>
          <option value="1h">1h</option>
          <option value="1d">1d</option>
        </select>
        <button class="btn btn-sm btn-primary" id="scRunBtn">⌖ Scan Now</button>
      </div>
    </div>

    <div class="card" style="padding:0;overflow:hidden">
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Market</th>
              <th>Asset</th>
              <th class="num">Price</th>
              <th class="num">Bar Chg</th>
              <th class="num">RSI 14</th>
              <th class="num">EMA 9 / 21</th>
              <th>Supertrend</th>
              <th>Vol</th>
              <th class="num">Score</th>
              <th>Signal</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody id="scBody">
            <tr><td colspan="11" class="center text-muted">Loading scanner...</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="card mt-16">
      <div class="card-header">
        <h3 class="card-title">Custom Watchlist</h3>
        <div class="btn-group">
          <select id="wlAddSel" style="width:170px">
            ${(ctx.markets || []).map((m) => `<option value="${esc(m.id)}">${esc(m.id)} — ${esc(m.name)}</option>`).join("")}
          </select>
          <button class="btn btn-sm btn-green" id="wlAddBtn">+ Add</button>
        </div>
      </div>
      <div class="btn-group" id="wlChips"><span class="text-muted">Loading watchlist...</span></div>
    </div>
  `;

  async function runScan() {
    const body = container.querySelector("#scBody");
    body.innerHTML = `<tr><td colspan="11" class="center text-muted">Scanning ${esc(group)} (${esc(timeframe)})...</td></tr>`;
    try {
      const data = await apiFetch(`/api/scanner?group=${group}&timeframe=${timeframe}`);
      if (!ctx.isActive()) return;
      body.innerHTML = (data.results || []).map((r) => {
        if (!r.connected) {
          return `<tr><td><b>${esc(r.market)}</b></td><td>${esc(r.assetClass)}</td><td colspan="9" class="text-muted">${esc(r.error || "Unavailable")}</td></tr>`;
        }
        const chgCls = r.barChangePct >= 0 ? "text-green" : "text-red";
        const scoreCls = r.score > 20 ? "text-green" : r.score < -20 ? "text-red" : "text-amber";
        return `
          <tr>
            <td><b>${esc(r.market)}</b><br><small class="text-muted">${esc(r.name)}</small></td>
            <td><span class="badge badge-muted">${esc(r.assetClass)}</span></td>
            <td class="num">${fmtInr(r.price)}</td>
            <td class="num ${chgCls}">${r.barChangePct >= 0 ? "+" : ""}${r.barChangePct}%</td>
            <td class="num">${fmtNum(r.rsi14, 1)}</td>
            <td class="num"><small>${fmtNum(r.ema9, 1)} / ${fmtNum(r.ema21, 1)}</small></td>
            <td><span class="badge ${r.supertrend === "BULLISH" ? "badge-green" : "badge-red"}">${esc(r.supertrend)}</span></td>
            <td>${r.volumeConfirmed ? `<span class="badge badge-green">YES</span>` : `<span class="badge badge-muted">—</span>`}</td>
            <td class="num ${scoreCls}"><b>${r.score > 0 ? "+" : ""}${r.score}</b></td>
            <td><span class="badge ${signalBadgeClass(r.signal)}">${esc(r.signal)}</span></td>
            <td><button class="btn btn-sm btn-ghost" data-chart="${esc(r.market)}">Chart</button></td>
          </tr>`;
      }).join("");

      body.querySelectorAll("[data-chart]").forEach((btn) => {
        btn.addEventListener("click", () => ctx.navigate("chart", { market: btn.dataset.chart, timeframe }));
      });
    } catch (err) {
      body.innerHTML = `<tr><td colspan="11" class="center text-muted">${esc(err.message)}</td></tr>`;
    }
  }

  async function loadWatchlist() {
    const wrap = container.querySelector("#wlChips");
    try {
      const data = await apiFetch("/api/watchlist");
      if (!ctx.isActive()) return;
      const items = data.items || [];
      wrap.innerHTML = items.length
        ? items.map((w) => `
            <span class="ticker-chip">
              <span class="sym" style="cursor:pointer" data-wl-go="${esc(w.symbol)}">${esc(w.symbol)}</span>
              <span style="cursor:pointer;color:var(--red);margin-left:4px" data-wl-del="${esc(w.symbol)}" title="Remove">×</span>
            </span>`).join("")
        : `<span class="text-muted">Watchlist is empty.</span>`;

      wrap.querySelectorAll("[data-wl-go]").forEach((el) => {
        el.addEventListener("click", () => ctx.navigate("chart", { market: el.dataset.wlGo }));
      });
      wrap.querySelectorAll("[data-wl-del]").forEach((el) => {
        el.addEventListener("click", async () => {
          if (!ctx.ensureAuth()) return;
          try {
            await apiFetch(`/api/watchlist?symbol=${encodeURIComponent(el.dataset.wlDel)}`, { method: "DELETE" });
            showToast(`Removed ${el.dataset.wlDel}`, "info");
            loadWatchlist();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
    } catch (err) {
      wrap.innerHTML = `<span class="text-muted">${esc(err.message)}</span>`;
    }
  }

  container.querySelector("#scGroup").addEventListener("change", (e) => { group = e.target.value; });
  container.querySelector("#scTf").addEventListener("change", (e) => { timeframe = e.target.value; });
  container.querySelector("#scRunBtn").addEventListener("click", runScan);
  container.querySelector("#wlAddBtn").addEventListener("click", async () => {
    if (!ctx.ensureAuth()) return;
    const symbol = container.querySelector("#wlAddSel").value;
    try {
      await apiFetch("/api/watchlist", { method: "POST", body: { symbol } });
      showToast(`Added ${symbol} to watchlist`, "success");
      loadWatchlist();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  await Promise.all([runScan(), loadWatchlist()]);
}
