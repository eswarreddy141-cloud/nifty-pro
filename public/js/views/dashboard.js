// ============================================================
// Simple Signal Dashboard (Default Home View)
// Clean, top-to-bottom decision funnel inspired by the classic
// NIFTY SMART PRO layout — zero clutter, instant clarity.
// ============================================================

import { apiFetch, fmtInr, fmtNum, fmtCompact, fmtTimeIST, esc, showToast } from "../api.js";

const QUICK_MODES = [
  { id: "NIFTY50",    label: "NIFTY 50",   kind: "nse", btcStyle: false },
  { id: "BANKNIFTY",  label: "BANK NIFTY", kind: "nse", btcStyle: false },
  { id: "FINNIFTY",   label: "FIN NIFTY",  kind: "nse", btcStyle: false },
  { id: "BTCINR",     label: "BITCOIN",    kind: "crypto", btcStyle: true },
  { id: "ETHINR",     label: "ETH / INR",  kind: "crypto", btcStyle: true },
  { id: "SOLINR",     label: "SOL / INR",  kind: "crypto", btcStyle: true }
];

export async function renderDashboard(container, ctx, params = {}) {
  let activeMarket = params.market || ctx.activeMarket || "NIFTY50";
  let timeframe = params.timeframe || "5m";
  let lastData = null;
  let lastOption = null;

  container.innerHTML = `
    <div class="sd-wrap">
      <!-- Top Header & Connection -->
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px">
        <div>
          <h1 style="margin:0;color:#62b5ff;font-size:22px;letter-spacing:0.3px">NIFTY SMART PRO</h1>
          <div class="text-muted" style="font-size:12px">Trading Signal Dashboard — Simple Decision View</div>
        </div>
        <div class="btn-group">
          <select id="sdTfSel" style="width:110px">
            <option value="5m" ${timeframe === "5m" ? "selected" : ""}>5 Min</option>
            <option value="15m" ${timeframe === "15m" ? "selected" : ""}>15 Min</option>
            <option value="30m" ${timeframe === "30m" ? "selected" : ""}>30 Min</option>
            <option value="1h" ${timeframe === "1h" ? "selected" : ""}>1 Hour</option>
          </select>
          <span id="sdConnPill" class="badge badge-amber">● CONNECTING</span>
        </div>
      </div>

      <!-- Mode Switcher (NIFTY / BANKNIFTY / BITCOIN etc.) -->
      <div class="sd-mode-bar" id="sdModeBar">
        ${QUICK_MODES.map((m) => `
          <button class="sd-mode-btn ${m.id === activeMarket ? (m.btcStyle ? "active-btc" : "active") : ""}"
                  data-mode="${m.id}">
            ${m.btcStyle ? "🟠 " : ""}${esc(m.label)}
          </button>`).join("")}
      </div>

      <!-- 1. Market Overview Card -->
      <div class="sd-card">
        <div class="sd-market-top">
          <div>
            <small class="text-muted" id="sdSourceLabel">MARKET</small>
            <div class="sd-market-name" id="sdMarketName">NIFTY 50</div>
            <div class="sd-price" id="sdPrice">Loading...</div>
          </div>
          <div style="text-align:right">
            <div class="text-muted" style="font-size:12px" id="sdTfLabel">Timeframe: 5 Minutes</div>
            <div class="text-muted" style="font-size:12px;margin-top:4px" id="sdCandleTime">Waiting for market data...</div>
            <div class="btn-group" style="justify-content:flex-end;margin-top:10px">
              <button class="btn btn-sm btn-ghost" id="sdOpenChartBtn">📈 Full Chart</button>
              <button class="btn btn-sm btn-ghost" id="sdOpenChainBtn">⛓ Option Chain</button>
            </div>
          </div>
        </div>
      </div>

      <!-- 2. Clear Side-by-Side BULLISH vs BEARISH Signal Cards -->
      <div class="sd-signal-grid">
        <div class="sd-signal-card" id="sdBullCard">
          <div class="sd-signal-heading bull">BULLISH</div>
          <div class="sd-signal-status" id="sdBullStatus">WAIT</div>
          <div class="sd-signal-sub" id="sdBullSub">BUY CE</div>
        </div>
        <div class="sd-signal-card" id="sdBearCard">
          <div class="sd-signal-heading bear">BEARISH</div>
          <div class="sd-signal-status" id="sdBearStatus">WAIT</div>
          <div class="sd-signal-sub" id="sdBearSub">BUY PE</div>
        </div>
      </div>

      <!-- 3. Verdict & 5-Point Simple Rule Checklist -->
      <div class="sd-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <h3 class="card-title" style="margin:0">Signal Engine</h3>
          <span class="badge badge-muted" id="sdRuleSummary">Checking rules...</span>
        </div>
        <div class="sd-verdict" id="sdVerdict">Checking market data...</div>
        <div class="sd-checks-row" id="sdChecksRow">
          <div class="sd-check-pill">EMA<span class="st">—</span></div>
          <div class="sd-check-pill">RSI 14<span class="st">—</span></div>
          <div class="sd-check-pill">VWAP<span class="st">—</span></div>
          <div class="sd-check-pill">GANN<span class="st">—</span></div>
          <div class="sd-check-pill">VOLUME<span class="st">—</span></div>
        </div>
      </div>

      <!-- 4. Trade Plan & Technical Indicators -->
      <div class="grid grid-2" style="margin-bottom:14px">
        <div class="sd-card" style="margin-bottom:0">
          <div class="card-header">
            <h3 class="card-title">Trade Plan</h3>
            <span class="badge badge-muted" id="sdPlanBadge">WAIT</span>
          </div>
          <table class="sd-kv">
            <tr><td>Entry Price</td><td id="sdPlanEntry">WAIT</td></tr>
            <tr><td style="color:#ff667c">Stop Loss</td><td id="sdPlanSl" style="color:#ff667c">WAIT</td></tr>
            <tr><td style="color:#35df9a">Target 1</td><td id="sdPlanT1" style="color:#35df9a">WAIT</td></tr>
            <tr><td style="color:#35df9a">Target 2</td><td id="sdPlanT2" style="color:#35df9a">WAIT</td></tr>
            <tr><td style="color:#35df9a">Target 3</td><td id="sdPlanT3" style="color:#35df9a">WAIT</td></tr>
          </table>
          <div class="grid grid-2 mt-12" style="gap:8px">
            <button class="btn btn-green btn-sm" id="sdPaperBuyBtn">Paper BUY</button>
            <button class="btn btn-red btn-sm" id="sdPaperSellBtn">Paper SELL</button>
          </div>
        </div>

        <div class="sd-card" style="margin-bottom:0">
          <h3 class="card-title mb-12" id="sdIndTitle">Indicators</h3>
          <table class="sd-kv">
            <tr><td>EMA 9</td><td id="sdEma9">Waiting</td></tr>
            <tr><td>EMA 21</td><td id="sdEma21">Waiting</td></tr>
            <tr><td>EMA 50</td><td id="sdEma50">Waiting</td></tr>
            <tr><td>RSI 14</td><td id="sdRsi">Waiting</td></tr>
            <tr><td>VWAP</td><td id="sdVwap">Waiting</td></tr>
            <tr><td>Volume</td><td id="sdVol">Waiting</td></tr>
            <tr><td>Average Volume</td><td id="sdAvgVol">Waiting</td></tr>
            <tr><td>Volume Confirmed</td><td id="sdVolOk">Waiting</td></tr>
          </table>
        </div>
      </div>

      <!-- 5. Gann Levels & Option Trade Management -->
      <div class="grid grid-2" style="margin-bottom:14px">
        <div class="sd-card" style="margin-bottom:0">
          <h3 class="card-title mb-12">Gann Levels</h3>
          <table class="sd-kv">
            <tr><td style="color:#ff667c">Resistance 2</td><td id="sdGannR2">Waiting</td></tr>
            <tr><td style="color:#ff667c">Resistance 1</td><td id="sdGannR1">Waiting</td></tr>
            <tr><td style="color:#35df9a">Support 1</td><td id="sdGannS1">Waiting</td></tr>
            <tr><td style="color:#35df9a">Support 2</td><td id="sdGannS2">Waiting</td></tr>
          </table>
        </div>

        <div class="sd-card" style="margin-bottom:0" id="sdOptionCard">
          <div class="card-header">
            <h3 class="card-title">Option Trade Management</h3>
            <button class="btn btn-sm btn-primary" id="sdLoadOptBtn">Load ATM / Strike</button>
          </div>
          <div class="form-row" style="margin-bottom:10px">
            <label class="field">Expiry
              <select id="sdOptExpiry"><option value="">Nearest Expiry</option></select>
            </label>
            <label class="field">Strike Price
              <input type="number" id="sdOptStrike" placeholder="Auto ATM">
            </label>
            <label class="field">Type
              <select id="sdOptType">
                <option value="CE">CE</option>
                <option value="PE">PE</option>
              </select>
            </label>
          </div>
          <table class="sd-kv">
            <tr><td>Option Symbol</td><td id="sdOptSym" style="font-size:11px">—</td></tr>
            <tr><td>Entry Price</td><td id="sdOptEntry">WAIT</td></tr>
            <tr><td style="color:#ff667c">Stop Loss (-10%)</td><td id="sdOptSl" style="color:#ff667c">WAIT</td></tr>
            <tr><td style="color:#35df9a">Target 1 (+20%)</td><td id="sdOptT1" style="color:#35df9a">WAIT</td></tr>
            <tr><td style="color:#35df9a">Target 2 (+40%)</td><td id="sdOptT2" style="color:#35df9a">WAIT</td></tr>
            <tr><td style="color:#35df9a">Target 3 (+60%)</td><td id="sdOptT3" style="color:#35df9a">WAIT</td></tr>
          </table>
        </div>
      </div>

      <!-- 6. Quick Action Refresh -->
      <div class="sd-card">
        <button class="sd-refresh-btn" id="sdRefreshBtn">↻ REFRESH DASHBOARD</button>
        <div class="btn-group mt-12" style="justify-content:center">
          <button class="btn btn-sm btn-ghost" data-go="paper">Paper Account (<span id="sdOpenMini">0</span> Open)</button>
          <button class="btn btn-sm btn-ghost" data-go="scanner">MTF Scanner</button>
          <button class="btn btn-sm btn-ghost" data-go="backtest">Backtester</button>
          <button class="btn btn-sm btn-ghost" data-go="alerts">Alerts</button>
        </div>
      </div>

      <div class="sd-footer">
        NIFTY SMART PRO v2.0 | Educational &amp; Paper Trading Default | Live Orders Dual-Locked
      </div>
    </div>
  `;

  function setT(id, value, className) {
    const el = container.querySelector(`#${id}`);
    if (!el) return;
    el.textContent = value;
    if (className !== undefined) el.className = className;
  }

  function updateModeButtons() {
    container.querySelectorAll("#sdModeBar .sd-mode-btn").forEach((btn) => {
      const m = QUICK_MODES.find((q) => q.id === btn.dataset.mode);
      const isActive = btn.dataset.mode === activeMarket;
      btn.classList.remove("active", "active-btc");
      if (isActive) btn.classList.add(m?.btcStyle ? "active-btc" : "active");
    });

    const isCrypto = ["BTCINR", "ETHINR", "SOLINR", "XRPINR", "DOGEINR"].includes(activeMarket);
    const isOpt = ["NIFTY50", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"].includes(activeMarket);
    const optCard = container.querySelector("#sdOptionCard");
    if (optCard) optCard.style.display = isOpt ? "block" : "none";
    const chainBtn = container.querySelector("#sdOpenChainBtn");
    if (chainBtn) chainBtn.style.display = isOpt ? "inline-flex" : "none";
    setT("sdBullSub", isOpt ? "BUY CE" : `BUY ${activeMarket.replace("INR", "")}`);
    setT("sdBearSub", isOpt ? "BUY PE" : `SELL ${activeMarket.replace("INR", "")}`);
    setT("sdSourceLabel", isCrypto ? "COINDCX | CRYPTO (INR)" : "UPSTOX | NSE MARKET");
  }

  function resetPlanToWait() {
    ["sdPlanEntry", "sdPlanSl", "sdPlanT1", "sdPlanT2", "sdPlanT3"].forEach((id) => setT(id, "WAIT"));
    setT("sdPlanBadge", "WAIT", "badge badge-amber");
  }

  function resetOptionPlan() {
    setT("sdOptSym", "—");
    ["sdOptEntry", "sdOptSl", "sdOptT1", "sdOptT2", "sdOptT3"].forEach((id) => setT(id, "WAIT"));
    lastOption = null;
  }

  function renderUnavailable(errMsg) {
    setT("sdConnPill", "● DATA UNAVAILABLE", "badge badge-red");
    setT("sdPrice", "Unavailable");
    setT("sdCandleTime", errMsg || "Market data unavailable");
    setT("sdBullStatus", "WAIT");
    setT("sdBearStatus", "WAIT");
    container.querySelector("#sdBullCard")?.classList.remove("is-bull-active");
    container.querySelector("#sdBearCard")?.classList.remove("is-bear-active");
    setT("sdVerdict", `WAIT — ${errMsg || "Market data unavailable"}`, "sd-verdict");
    setT("sdRuleSummary", "Waiting for data", "badge badge-muted");
    ["sdEma9", "sdEma21", "sdEma50", "sdRsi", "sdVwap", "sdVol", "sdAvgVol", "sdGannR2", "sdGannR1", "sdGannS1", "sdGannS2"]
      .forEach((id) => setT(id, "Unavailable"));
    setT("sdVolOk", "NOT CONFIRMED");
    resetPlanToWait();
  }

  async function loadLiveSpotPrice() {
    if (!ctx.isActive()) return;
    try {
      const q = await apiFetch(`/api/live-price?market=${encodeURIComponent(activeMarket)}`);
      if (!ctx.isActive()) return;
      if (q.connected && Number.isFinite(Number(q.price))) {
        setT("sdPrice", fmtInr(q.price));
      }
    } catch {
      // Indicator load will report detailed status
    }
  }

  async function loadOptionPlan(autoType = null) {
    if (!ctx.isActive()) return;
    const isOpt = ["NIFTY50", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"].includes(activeMarket);
    if (!isOpt) return;

    const typeSel = container.querySelector("#sdOptType");
    const expSel = container.querySelector("#sdOptExpiry");
    const strikeIn = container.querySelector("#sdOptStrike");
    if (!typeSel || !expSel || !strikeIn) return;

    if (autoType) typeSel.value = autoType;
    const optType = typeSel.value || "CE";
    const qs = new URLSearchParams({ market: activeMarket, type: optType });
    if (strikeIn.value && Number(strikeIn.value) > 0) qs.set("strike", strikeIn.value);
    if (expSel.value) qs.set("expiry", expSel.value);

    setT("sdOptSym", "Loading...");
    try {
      const data = await apiFetch(`/api/auto-option?${qs.toString()}`);
      if (!ctx.isActive()) return;
      lastOption = data;

      if (Array.isArray(data.availableExpiries) && data.availableExpiries.length) {
        expSel.innerHTML = data.availableExpiries.map((e) =>
          `<option value="${esc(e)}" ${e === data.expiry ? "selected" : ""}>${esc(e)}</option>`
        ).join("");
      }
      if (!strikeIn.value) strikeIn.placeholder = `ATM: ${data.strike}`;

      const p = data.tradePlan || {};
      setT("sdOptSym", data.tradingSymbol || `${activeMarket} ${data.strike} ${optType}`);
      setT("sdOptEntry", fmtInr(p.entryPrice));
      setT("sdOptSl", fmtInr(p.stopLoss));
      setT("sdOptT1", fmtInr(p.target1));
      setT("sdOptT2", fmtInr(p.target2));
      setT("sdOptT3", fmtInr(p.target3));
    } catch (err) {
      if (!ctx.isActive()) return;
      resetOptionPlan();
      setT("sdOptSym", err.message || "Unavailable");
    }
  }

  async function loadPaperMini() {
    try {
      const acc = await apiFetch("/api/paper-account");
      if (!ctx.isActive()) return;
      setT("sdOpenMini", String(acc.summary?.openCount || 0));
    } catch {
      // Ignore if D1 not ready
    }
  }

  async function loadDashboard() {
    if (!ctx.isActive()) return;
    ctx.setActiveMarket(activeMarket);
    updateModeButtons();
    setT("sdConnPill", "● LOADING...", "badge badge-amber");
    setT("sdMarketName", activeMarket === "BTCINR" ? "BTC / INR" : activeMarket === "ETHINR" ? "ETH / INR" : activeMarket === "SOLINR" ? "SOL / INR" : activeMarket === "NIFTY50" ? "NIFTY 50" : activeMarket);
    setT("sdTfLabel", `Timeframe: ${timeframe}`);

    loadPaperMini();

    try {
      const data = await apiFetch(`/api/indicators?market=${encodeURIComponent(activeMarket)}&timeframe=${timeframe}`);
      if (!ctx.isActive()) return;
      lastData = data;

      setT("sdMarketName", data.name || activeMarket);
      setT("sdPrice", fmtInr(data.price));
      setT("sdCandleTime", `Latest candle: ${fmtTimeIST(data.latestTime)}${data.tradingSymbol ? ` (${data.tradingSymbol})` : ""}`);
      setT(
        "sdConnPill",
        data.fresh ? "● ONLINE" : "● MARKET CLOSED / STALE",
        `badge ${data.fresh ? "badge-green" : "badge-amber"}`
      );
      setT("sdIndTitle", `${data.name || activeMarket} Indicators`);

      // Also refresh spot price for Indian indices so card shows latest spot LTP
      if (data.provider === "upstox") {
        loadLiveSpotPrice();
      }

      // Indicators table
      setT("sdEma9", fmtInr(data.ema9));
      setT("sdEma21", fmtInr(data.ema21));
      setT("sdEma50", fmtInr(data.ema50));
      setT("sdRsi", Number.isFinite(Number(data.rsi14)) ? Number(data.rsi14).toFixed(2) : "Unavailable");
      setT("sdVwap", data.vwap !== null ? fmtInr(data.vwap) : "Unavailable");
      setT("sdVol", data.hasVolume ? fmtCompact(data.volume) : "N/A");
      setT("sdAvgVol", data.hasVolume ? fmtCompact(data.averageVolume) : "N/A");
      setT(
        "sdVolOk",
        data.hasVolume ? (data.volumeConfirmed ? "CONFIRMED" : "NOT CONFIRMED") : "N/A (Index)"
      );

      // Gann levels
      const g = data.gann || {};
      setT("sdGannR2", fmtInr(g.resistance2));
      setT("sdGannR1", fmtInr(g.resistance1));
      setT("sdGannS1", fmtInr(g.support1));
      setT("sdGannS2", fmtInr(g.support2));

      // Clear bullish vs bearish signal cards
      const bullCard = container.querySelector("#sdBullCard");
      const bearCard = container.querySelector("#sdBearCard");
      bullCard?.classList.remove("is-bull-active");
      bearCard?.classList.remove("is-bear-active");

      const isBull = data.bullish === true && data.fresh === true;
      const isBear = data.bearish === true && data.fresh === true;

      if (isBull) {
        setT("sdBullStatus", data.signal);
        setT("sdBearStatus", "WAIT");
        bullCard?.classList.add("is-bull-active");
        setT("sdVerdict", `Signal detected: ${data.signal} (Score +${data.score})`, "sd-verdict bull");
        const tp = data.tradePlan || {};
        setT("sdPlanBadge", data.signal, "badge badge-green");
        setT("sdPlanEntry", fmtInr(tp.entryPrice));
        setT("sdPlanSl", fmtInr(tp.stopLoss));
        setT("sdPlanT1", fmtInr(tp.target1));
        setT("sdPlanT2", fmtInr(tp.target2));
        setT("sdPlanT3", fmtInr(tp.target3));
        if (data.optionType) loadOptionPlan(data.optionType);
      } else if (isBear) {
        setT("sdBullStatus", "WAIT");
        setT("sdBearStatus", data.signal);
        bearCard?.classList.add("is-bear-active");
        setT("sdVerdict", `Signal detected: ${data.signal} (Score ${data.score})`, "sd-verdict bear");
        const tp = data.tradePlan || {};
        setT("sdPlanBadge", data.signal, "badge badge-red");
        setT("sdPlanEntry", fmtInr(tp.entryPrice));
        setT("sdPlanSl", fmtInr(tp.stopLoss));
        setT("sdPlanT1", fmtInr(tp.target1));
        setT("sdPlanT2", fmtInr(tp.target2));
        setT("sdPlanT3", fmtInr(tp.target3));
        if (data.optionType) loadOptionPlan(data.optionType);
      } else {
        setT("sdBullStatus", "WAIT");
        setT("sdBearStatus", "WAIT");
        const biasNote = data.bias === "BULLISH_LEAN"
          ? "Leaning bullish, but not all rules confirmed yet."
          : data.bias === "BEARISH_LEAN"
            ? "Leaning bearish, but not all rules confirmed yet."
            : "Market is neutral / mixed.";
        setT("sdVerdict", data.fresh ? `No confirmed signal. WAIT. (${biasNote})` : "WAIT — Market is closed or data is stale.", "sd-verdict");
        resetPlanToWait();
      }

      // 5-Point Simple Rule Checklist
      const ch = data.checks || {};
      const checks = [
        { name: "EMA 9/21/50", state: ch.emaBullish ? "BULL ✓" : ch.emaBearish ? "BEAR ✓" : "WAIT", cls: ch.emaBullish ? "ok-bull" : ch.emaBearish ? "ok-bear" : "" },
        { name: "RSI 14", state: ch.rsiBullish ? ">55 BULL" : ch.rsiBearish ? "<45 BEAR" : `${fmtNum(data.rsi14, 0)} WAIT`, cls: ch.rsiBullish ? "ok-bull" : ch.rsiBearish ? "ok-bear" : "" },
        { name: "VWAP", state: data.vwap === null ? "N/A" : ch.vwapBullish ? "ABOVE ✓" : "BELOW ✓", cls: data.vwap === null ? "na" : ch.vwapBullish ? "ok-bull" : "ok-bear" },
        { name: "GANN", state: ch.gannBullish ? "> R1 ✓" : ch.gannBearish ? "< S1 ✓" : "INSIDE", cls: ch.gannBullish ? "ok-bull" : ch.gannBearish ? "ok-bear" : "" },
        { name: "VOLUME", state: !data.hasVolume ? "N/A" : ch.volumeConfirmed ? "HIGH ✓" : "LOW", cls: !data.hasVolume ? "na" : ch.volumeConfirmed ? (data.score >= 0 ? "ok-bull" : "ok-bear") : "" }
      ];

      const bullCount = checks.filter((c) => c.cls === "ok-bull").length;
      const bearCount = checks.filter((c) => c.cls === "ok-bear").length;
      const totalActive = checks.filter((c) => c.cls !== "na").length;
      setT("sdRuleSummary", `Bull ${bullCount}/${totalActive} • Bear ${bearCount}/${totalActive}`, bullCount === totalActive ? "badge badge-green" : bearCount === totalActive ? "badge badge-red" : "badge badge-amber");

      const row = container.querySelector("#sdChecksRow");
      if (row) {
        row.innerHTML = checks.map((c) => `
          <div class="sd-check-pill ${c.cls}">
            ${esc(c.name)}
            <span class="st">${esc(c.state)}</span>
          </div>`).join("");
      }
    } catch (err) {
      if (!ctx.isActive()) return;
      renderUnavailable(err.message);
    }
  }

  async function quickPaper(side) {
    if (!ctx.ensureAuth()) return;
    try {
      const tp = lastData?.tradePlan;
      const res = await apiFetch("/api/paper-entry", {
        method: "POST",
        body: {
          market: activeMarket,
          timeframe,
          mode: "manual",
          side,
          entryPrice: lastData?.price,
          stopLoss: tp?.side === side ? tp.stopLoss : undefined,
          target1: tp?.side === side ? tp.target1 : undefined,
          target2: tp?.side === side ? tp.target2 : undefined,
          target3: tp?.side === side ? tp.target3 : undefined
        }
      });
      showToast(`Paper ${side} opened for ${activeMarket} (#${res.tradeId})`, "success");
      loadPaperMini();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  // Wire events
  container.querySelectorAll("#sdModeBar .sd-mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeMarket = btn.dataset.mode;
      const strikeIn = container.querySelector("#sdOptStrike");
      if (strikeIn) strikeIn.value = "";
      resetOptionPlan();
      loadDashboard();
    });
  });

  container.querySelector("#sdTfSel")?.addEventListener("change", (e) => {
    timeframe = e.target.value;
    loadDashboard();
  });

  container.querySelector("#sdRefreshBtn")?.addEventListener("click", loadDashboard);
  container.querySelector("#sdLoadOptBtn")?.addEventListener("click", () => loadOptionPlan());
  container.querySelector("#sdOptType")?.addEventListener("change", () => loadOptionPlan());
  container.querySelector("#sdOptExpiry")?.addEventListener("change", () => loadOptionPlan());
  container.querySelector("#sdPaperBuyBtn")?.addEventListener("click", () => quickPaper("BUY"));
  container.querySelector("#sdPaperSellBtn")?.addEventListener("click", () => quickPaper("SELL"));
  container.querySelector("#sdOpenChartBtn")?.addEventListener("click", () => ctx.navigate("chart", { market: activeMarket, timeframe }));
  container.querySelector("#sdOpenChainBtn")?.addEventListener("click", () => ctx.navigate("options", { market: activeMarket }));
  container.querySelectorAll("[data-go]").forEach((btn) => {
    btn.addEventListener("click", () => ctx.navigate(btn.dataset.go));
  });

  // Load immediately & refresh on intervals
  loadDashboard();
  const priceTimer = setInterval(() => {
    if (!ctx.isActive()) return clearInterval(priceTimer);
    loadLiveSpotPrice();
  }, 15_000);
  const fullTimer = setInterval(() => {
    if (!ctx.isActive()) return clearInterval(fullTimer);
    loadDashboard();
  }, 60_000);

  return {
    cleanup: () => {
      clearInterval(priceTimer);
      clearInterval(fullTimer);
    }
  };
}
