// ============================================================
// Option Chain Analyzer View (Greeks, IV, OI, PCR, Max Pain)
// ============================================================

import { apiFetch, fmtInr, fmtNum, fmtCompact, esc, showToast } from "../api.js";

export async function renderOptionsView(container, ctx, params = {}) {
  let market = ["NIFTY50", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"].includes(params.market)
    ? params.market
    : "NIFTY50";
  let expiry = "";
  let windowSize = 10;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Option Chain Analyzer</h1>
        <p class="page-sub">Live Upstox chain with Black-Scholes Greeks, Implied Volatility, PCR, Max Pain &amp; OI Buildup.</p>
      </div>
      <div class="btn-group">
        <select id="ocMarket" style="width:150px">
          <option value="NIFTY50" ${market === "NIFTY50" ? "selected" : ""}>NIFTY 50</option>
          <option value="BANKNIFTY" ${market === "BANKNIFTY" ? "selected" : ""}>BANK NIFTY</option>
          <option value="FINNIFTY" ${market === "FINNIFTY" ? "selected" : ""}>FIN NIFTY</option>
          <option value="MIDCPNIFTY" ${market === "MIDCPNIFTY" ? "selected" : ""}>MIDCPNIFTY</option>
          <option value="SENSEX" ${market === "SENSEX" ? "selected" : ""}>SENSEX</option>
        </select>
        <select id="ocExpiry" style="width:135px"><option value="">Nearest Expiry</option></select>
        <select id="ocWindow" style="width:105px">
          <option value="6">±6 strikes</option>
          <option value="10" selected>±10 strikes</option>
          <option value="15">±15 strikes</option>
        </select>
        <button class="btn btn-sm" id="ocRefreshBtn">↻ Refresh</button>
      </div>
    </div>

    <div class="grid grid-4 mb-12">
      <div class="kpi-card"><div class="kpi-label">Spot / ATM</div><div class="kpi-value" id="ocSpot">—</div><div class="kpi-sub" id="ocAtm">ATM: —</div></div>
      <div class="kpi-card"><div class="kpi-label">PCR (OI / Vol)</div><div class="kpi-value" id="ocPcr">—</div><div class="kpi-sub" id="ocSent">Sentiment: —</div></div>
      <div class="kpi-card"><div class="kpi-label">Max Pain</div><div class="kpi-value" id="ocMaxPain">—</div><div class="kpi-sub" id="ocLot">Lot size: —</div></div>
      <div class="kpi-card"><div class="kpi-label">OI Walls (S / R)</div><div class="kpi-value" id="ocWalls">—</div><div class="kpi-sub">Put Sup / Call Res</div></div>
    </div>

    <div class="card" style="padding:0;overflow:hidden">
      <div class="table-wrap" style="max-height:600px">
        <table>
          <thead>
            <tr>
              <th class="num">CE OI (Chg)</th>
              <th class="num">CE IV</th>
              <th class="num">CE Δ</th>
              <th class="num">CE θ</th>
              <th class="num">CE LTP</th>
              <th class="center">STRIKE</th>
              <th class="num">PE LTP</th>
              <th class="num">PE θ</th>
              <th class="num">PE Δ</th>
              <th class="num">PE IV</th>
              <th class="num">PE OI (Chg)</th>
            </tr>
          </thead>
          <tbody id="ocBody">
            <tr><td colspan="11" class="center text-muted">Loading option chain...</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  async function loadChain() {
    const body = container.querySelector("#ocBody");
    body.innerHTML = `<tr><td colspan="11" class="center text-muted">Fetching ${esc(market)} option chain...</td></tr>`;
    try {
      const qs = new URLSearchParams({ market, window: String(windowSize) });
      if (expiry) qs.set("expiry", expiry);
      const data = await apiFetch(`/api/option-chain?${qs.toString()}`);
      if (!ctx.isActive()) return;

      // Populate expiry dropdown
      const expSel = container.querySelector("#ocExpiry");
      expSel.innerHTML = (data.availableExpiries || []).map((e) =>
        `<option value="${esc(e)}" ${e === data.expiry ? "selected" : ""}>${esc(e)}</option>`
      ).join("");
      expiry = data.expiry;

      container.querySelector("#ocSpot").textContent = fmtInr(data.spotPrice);
      container.querySelector("#ocAtm").textContent = `ATM Strike: ${data.atmStrike ?? "—"}`;
      container.querySelector("#ocPcr").textContent = `${data.pcrOi ?? "—"} / ${data.pcrVolume ?? "—"}`;
      const sentEl = container.querySelector("#ocSent");
      sentEl.textContent = `Sentiment: ${data.sentiment}`;
      sentEl.className = `kpi-sub ${data.sentiment === "BULLISH" ? "text-green" : data.sentiment === "BEARISH" ? "text-red" : "text-amber"}`;
      container.querySelector("#ocMaxPain").textContent = data.maxPain ? fmtNum(data.maxPain, 0) : "—";
      container.querySelector("#ocLot").textContent = `Lot size: ${data.lotSize || "—"} | Expiry: ${data.expiry}`;
      container.querySelector("#ocWalls").textContent = `${data.topPutSupport ?? "—"} / ${data.topCallResistance ?? "—"}`;

      const rows = data.chain || [];
      const maxOi = Math.max(1, ...rows.map((r) => Math.max(r.call.oi || 0, r.put.oi || 0)));

      body.innerHTML = rows.map((r) => {
        const ceW = Math.min(100, ((r.call.oi || 0) / maxOi) * 100);
        const peW = Math.min(100, ((r.put.oi || 0) / maxOi) * 100);
        const rowCls = r.isAtm ? "oc-atm" : "";
        const ceCls = r.call.moneyness === "ITM" ? "oc-itm-ce" : "";
        const peCls = r.put.moneyness === "ITM" ? "oc-itm-pe" : "";
        const ceChg = r.call.oiChange;
        const peChg = r.put.oiChange;

        return `
          <tr class="${rowCls}">
            <td class="num oi-bar-wrap ${ceCls}">
              <span class="oi-bar oi-bar-ce" style="width:${ceW}%"></span>
              ${fmtCompact(r.call.oi)}
              <br><small class="${ceChg >= 0 ? "text-green" : "text-red"}">${ceChg >= 0 ? "+" : ""}${fmtCompact(ceChg)}</small>
            </td>
            <td class="num ${ceCls}">${r.call.iv !== null ? r.call.iv + "%" : "—"}</td>
            <td class="num ${ceCls}">${r.call.delta ?? "—"}</td>
            <td class="num ${ceCls} text-red">${r.call.theta ?? "—"}</td>
            <td class="num ${ceCls}">
              <b style="cursor:pointer;color:var(--green)" data-pick="CE" data-strike="${r.strike}" data-ltp="${r.call.ltp}" data-key="${esc(r.call.instrumentKey || "")}">${fmtInr(r.call.ltp)}</b>
            </td>
            <td class="oc-strike">${r.strike}${r.isAtm ? ` <span class="badge badge-amber">ATM</span>` : ""}</td>
            <td class="num ${peCls}">
              <b style="cursor:pointer;color:var(--red)" data-pick="PE" data-strike="${r.strike}" data-ltp="${r.put.ltp}" data-key="${esc(r.put.instrumentKey || "")}">${fmtInr(r.put.ltp)}</b>
            </td>
            <td class="num ${peCls} text-red">${r.put.theta ?? "—"}</td>
            <td class="num ${peCls}">${r.put.delta ?? "—"}</td>
            <td class="num ${peCls}">${r.put.iv !== null ? r.put.iv + "%" : "—"}</td>
            <td class="num oi-bar-wrap ${peCls}">
              <span class="oi-bar oi-bar-pe" style="width:${peW}%"></span>
              ${fmtCompact(r.put.oi)}
              <br><small class="${peChg >= 0 ? "text-green" : "text-red"}">${peChg >= 0 ? "+" : ""}${fmtCompact(peChg)}</small>
            </td>
          </tr>`;
      }).join("");

      // Click any option LTP to open trade ticket modal
      body.querySelectorAll("[data-pick]").forEach((el) => {
        el.addEventListener("click", () => {
          const type = el.dataset.pick;
          const strike = el.dataset.strike;
          const ltp = Number(el.dataset.ltp);
          const key = el.dataset.key;
          if (!ltp || ltp <= 0) return;
          ctx.openModal(
            `${market} ${strike} ${type} (${expiry})`,
            `
              <table class="kv-table mb-12">
                <tr><td>Option Premium</td><td>${fmtInr(ltp)}</td></tr>
                <tr><td>Suggested SL (-10%)</td><td class="text-red">${fmtInr(ltp * 0.9)}</td></tr>
                <tr><td>Target 1 (+20%)</td><td class="text-green">${fmtInr(ltp * 1.2)}</td></tr>
                <tr><td>Target 2 (+40%)</td><td class="text-green">${fmtInr(ltp * 1.4)}</td></tr>
                <tr><td>Target 3 (+60%)</td><td class="text-green">${fmtInr(ltp * 1.6)}</td></tr>
                <tr><td>Lot Size / Capital</td><td>${data.lotSize} / ${fmtInr(ltp * (data.lotSize || 1))}</td></tr>
                <tr><td>Instrument Key</td><td style="font-size:11px">${esc(key || "—")}</td></tr>
              </table>
              <div class="grid grid-2" style="gap:8px">
                <button class="btn btn-green" id="ocModalPaper">Paper BUY</button>
                <button class="btn btn-primary" id="ocModalLive">Open in Live Ticket</button>
              </div>
            `,
            (modalEl) => {
              modalEl.querySelector("#ocModalPaper").addEventListener("click", async () => {
                if (!ctx.ensureAuth()) return;
                try {
                  await apiFetch("/api/paper-entry", {
                    method: "POST",
                    body: {
                      market,
                      mode: "manual",
                      side: "BUY",
                      symbol: `${market} ${strike} ${type}`,
                      instrumentKey: key,
                      entryPrice: ltp,
                      stopLoss: +(ltp * 0.9).toFixed(2),
                      target1: +(ltp * 1.2).toFixed(2),
                      target2: +(ltp * 1.4).toFixed(2),
                      target3: +(ltp * 1.6).toFixed(2)
                    }
                  });
                  showToast(`Paper BUY opened for ${market} ${strike} ${type}`, "success");
                  ctx.closeModal();
                } catch (err) {
                  showToast(err.message, "error");
                }
              });
              modalEl.querySelector("#ocModalLive").addEventListener("click", () => {
                ctx.closeModal();
                ctx.navigate("live", { instrumentKey: key, tradingSymbol: `${market} ${strike} ${type}`, price: ltp, qty: data.lotSize || 1 });
              });
            }
          );
        });
      });
    } catch (err) {
      body.innerHTML = `<tr><td colspan="11" class="center text-muted">${esc(err.message)}</td></tr>`;
      showToast(err.message, "error");
    }
  }

  container.querySelector("#ocMarket").addEventListener("change", (e) => {
    market = e.target.value;
    expiry = "";
    loadChain();
  });
  container.querySelector("#ocExpiry").addEventListener("change", (e) => {
    expiry = e.target.value;
    loadChain();
  });
  container.querySelector("#ocWindow").addEventListener("change", (e) => {
    windowSize = Number(e.target.value);
    loadChain();
  });
  container.querySelector("#ocRefreshBtn").addEventListener("click", loadChain);

  loadChain();
}
