// ============================================================
// Simple Signal Dashboard (Default Home View)
// Clean, top-to-bottom decision funnel inspired by the classic
// NIFTY SMART PRO layout — zero clutter, instant clarity.
// ============================================================

import { apiFetch, fmtInr, fmtNum, fmtCompact, fmtTimeIST, esc, showToast } from "../api.js";

const QUICK_MODES = [
  { id: "NIFTY50",    label: "NIFTY 50",   kind: "nse", btcStyle: false },
  { id: "BANKNIFTY",  label: "BANK NIFTY", kind: "nse", btcStyle: false },
  { id: "SENSEX",     label: "SENSEX",     kind: "nse", btcStyle: false },
  { id: "FINNIFTY",   label: "FIN NIFTY",  kind: "nse", btcStyle: false },
  { id: "BTCINR",     label: "BITCOIN",    kind: "crypto", btcStyle: true },
  { id: "ETHINR",     label: "ETH / INR",  kind: "crypto", btcStyle: true }
];

export async function renderDashboard(container, ctx, params = {}) {
  let activeMarket = params.market || ctx.activeMarket || "NIFTY50";
  let timeframe = params.timeframe || "5m";
  let signalMode = params.mode || "balanced"; // "fast" | "balanced" | "strict"
  let lastData = null;
  let lastOption = null;
  let backoffUntil = 0;

  container.innerHTML = `
    <div class="sd-wrap">
      <!-- Top Header & Connection -->
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px">
        <div>
          <h1 style="margin:0;color:#62b5ff;font-size:22px;letter-spacing:0.3px">NIFTY SMART PRO</h1>
          <div class="text-muted" style="font-size:12px">Trading Signal Dashboard — Simple Decision View</div>
        </div>
        <div class="btn-group">
          <select id="sdModeSel" style="width:128px" title="Entry Sensitivity">
            <option value="fast" ${signalMode === "fast" ? "selected" : ""}>⚡ Fast (Scalp)</option>
            <option value="balanced" ${signalMode === "balanced" ? "selected" : ""}>● Balanced</option>
            <option value="strict" ${signalMode === "strict" ? "selected" : ""}>🛡 Strict</option>
          </select>
          <select id="sdTfSel" style="width:92px">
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
          <div class="sd-market-meta">
            <div class="text-muted" style="font-size:12px" id="sdTfLabel">Timeframe: 5 Minutes</div>
            <div class="text-muted" style="font-size:12px;margin-top:4px" id="sdCandleTime">Waiting for market data...</div>
            <div class="btn-group sd-market-actions" style="margin-top:10px">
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

        <!-- Real-Time Order Flow Strip (REAL data only — zero hidden estimates) -->
        <div class="sd-of-strip" id="sdOrderFlowStrip">
          <div class="sd-of-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="sd-of-title">ORDER FLOW</span>
              <span class="badge badge-muted" id="sdOfBadge">● CHECKING...</span>
            </div>
            <button class="btn btn-sm btn-ghost" id="sdOpenOfBtn" style="padding:4px 9px;font-size:11.5px">Order Flow →</button>
          </div>
          <div id="sdOfBody" class="sd-of-body">
            <span class="text-muted" style="font-size:12px">Loading real-time order flow...</span>
          </div>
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

      <!-- 5. Pivot Points & Option Trade Management -->
      <div class="grid grid-2" style="margin-bottom:14px">
        <div class="sd-card" style="margin-bottom:0">
          <h3 class="card-title mb-12">Daily Pivot &amp; Gann Levels</h3>
          <table class="sd-kv">
            <tr><td style="color:#ff667c">Pivot R2</td><td id="sdPivR2">Waiting</td></tr>
            <tr><td style="color:#ff667c">Pivot R1</td><td id="sdPivR1">Waiting</td></tr>
            <tr><td style="color:#ffca62"><b>Pivot Point (P)</b></td><td id="sdPivP" style="color:#ffca62">Waiting</td></tr>
            <tr><td style="color:#35df9a">Pivot S1</td><td id="sdPivS1">Waiting</td></tr>
            <tr><td style="color:#35df9a">Pivot S2</td><td id="sdPivS2">Waiting</td></tr>
            <tr><td class="text-muted">Gann R1 (ATR)</td><td id="sdGannR1">Waiting</td></tr>
            <tr><td class="text-muted">Gann S1 (ATR)</td><td id="sdGannS1">Waiting</td></tr>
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
            <tr><td>Lot Size / Capital</td><td id="sdOptLot">—</td></tr>
            <tr><td>Entry Price</td><td id="sdOptEntry">WAIT</td></tr>
            <tr><td style="color:#ff667c">Stop Loss (-12%)</td><td id="sdOptSl" style="color:#ff667c">WAIT</td></tr>
            <tr><td style="color:#35df9a">Target 1 (+18%)</td><td id="sdOptT1" style="color:#35df9a">WAIT</td></tr>
            <tr><td style="color:#35df9a">Target 2 (+35%)</td><td id="sdOptT2" style="color:#35df9a">WAIT</td></tr>
            <tr><td style="color:#35df9a">Target 3 (+55%)</td><td id="sdOptT3" style="color:#35df9a">WAIT</td></tr>
          </table>
          <div class="grid grid-2 mt-12" style="gap:8px">
            <button class="btn btn-green btn-sm" id="sdBuyCeBtn">Paper BUY CE</button>
            <button class="btn btn-red btn-sm" id="sdBuyPeBtn">Paper BUY PE</button>
          </div>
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
    const isOpt = ["NIFTY50", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"].includes(activeMarket);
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
    setT("sdOptLot", "—");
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
    ["sdEma9", "sdEma21", "sdEma50", "sdRsi", "sdVwap", "sdVol", "sdAvgVol", "sdPivR2", "sdPivR1", "sdPivP", "sdPivS1", "sdPivS2", "sdGannR1", "sdGannS1"]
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
    if (!ctx.isActive()) return null;
    const isOpt = ["NIFTY50", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "SENSEX"].includes(activeMarket);
    if (!isOpt) return null;

    const typeSel = container.querySelector("#sdOptType");
    const expSel = container.querySelector("#sdOptExpiry");
    const strikeIn = container.querySelector("#sdOptStrike");
    if (!typeSel || !expSel || !strikeIn) return null;

    if (autoType) typeSel.value = autoType;
    const optType = typeSel.value || "CE";
    const qs = new URLSearchParams({ market: activeMarket, type: optType });
    if (strikeIn.value && Number(strikeIn.value) > 0) qs.set("strike", strikeIn.value);
    if (expSel.value) qs.set("expiry", expSel.value);

    setT("sdOptSym", "Loading...");
    try {
      const data = await apiFetch(`/api/auto-option?${qs.toString()}`);
      if (!ctx.isActive()) return null;
      lastOption = data;

      if (Array.isArray(data.availableExpiries) && data.availableExpiries.length) {
        expSel.innerHTML = data.availableExpiries.map((e) =>
          `<option value="${esc(e)}" ${e === data.expiry ? "selected" : ""}>${esc(e)}</option>`
        ).join("");
      }
      if (!strikeIn.value) strikeIn.placeholder = `ATM: ${data.strike}`;

      const p = data.tradePlan || {};
      const lotSize = Number(data.lotSize || p.lotSize || 1);
      const capPerLot = Number(p.capitalPerLot || (Number(data.premium || 0) * lotSize));
      setT("sdOptSym", data.tradingSymbol || `${activeMarket} ${data.strike} ${optType}`);
      setT("sdOptLot", `${lotSize} qty ≈ ${fmtInr(capPerLot)}`);
      setT("sdOptEntry", fmtInr(p.entryPrice));
      setT("sdOptSl", fmtInr(p.stopLoss));
      setT("sdOptT1", fmtInr(p.target1));
      setT("sdOptT2", fmtInr(p.target2));
      setT("sdOptT3", fmtInr(p.target3));
      return data;
    } catch (err) {
      if (!ctx.isActive()) return null;
      resetOptionPlan();
      setT("sdOptSym", err.message || "Unavailable");
      return null;
    }
  }

  async function paperBuyOption(optType) {
    if (!ctx.ensureAuth()) return;
    const btn = container.querySelector(optType === "CE" ? "#sdBuyCeBtn" : "#sdBuyPeBtn");
    if (btn) btn.disabled = true;
    try {
      // Reuse loaded option if it matches requested type & current market, otherwise fetch fresh ATM option
      let opt = lastOption && lastOption.market === activeMarket && lastOption.optionType === optType
        ? lastOption
        : await loadOptionPlan(optType);
      if (!opt || !opt.instrumentKey || !Number.isFinite(Number(opt.premium))) {
        throw new Error(`Could not load live ${activeMarket} ${optType} option premium`);
      }

      const p = opt.tradePlan || {};
      const lotSize = Number(opt.lotSize || p.lotSize || 1);
      const premium = Number(opt.premium);
      const allocation = Number(p.capitalPerLot || (premium * lotSize));
      const res = await apiFetch("/api/paper-entry", {
        method: "POST",
        body: {
          market: activeMarket,
          timeframe,
          mode: "manual",
          side: "BUY",
          symbol: opt.tradingSymbol || `${activeMarket} ${opt.strike} ${optType}`,
          instrumentKey: opt.instrumentKey,
          entryPrice: premium,
          quantity: lotSize,
          allocation,
          stopLoss: p.stopLoss,
          target1: p.target1,
          target2: p.target2,
          target3: p.target3,
          allowDuplicate: true
        }
      });
      showToast(`Paper BUY ${opt.tradingSymbol} (${lotSize} qty @ ${fmtInr(premium)}) opened (#${res.tradeId})`, "success");
      loadPaperMini();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function fmtFlowQty(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "—";
    const abs = Math.abs(n);
    if (abs >= 1000) return fmtCompact(n);
    if (abs >= 1) return n.toFixed(2);
    if (abs === 0) return "0";
    return n.toFixed(4);
  }

  function fmtSignedFlow(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "—";
    return `${n > 0 ? "+" : ""}${fmtFlowQty(n)}`;
  }

  async function loadSignalOrderFlow() {
    if (!ctx.isActive()) return;
    const badge = container.querySelector("#sdOfBadge");
    const body = container.querySelector("#sdOfBody");
    if (!badge || !body) return;

    try {
      const data = await apiFetch(
        `/api/orderflow?market=${encodeURIComponent(activeMarket)}&timeframe=${encodeURIComponent(timeframe)}&bars=24&levels=6&fpBars=6`
      );
      if (!ctx.isActive()) return;

      const isRealTrades = data?.dataQuality?.orderFlowDelta === "REAL_EXCHANGE_TRADES"
        || data?.dataQuality?.orderFlowDelta === "UPSTOX_WS_V3_QUOTE_RULE";
      const isWsTicks = data?.dataQuality?.orderFlowDelta === "UPSTOX_WS_V3_QUOTE_RULE";
      const depth = data?.marketDepth || { available: false };
      const sum = data?.summary || {};
      const stats = data?.tradeStats || null;

      if (isRealTrades && stats) {
        const sigText = String(sum.signal || "NEUTRAL").replace(/_/g, " ");
        const buyPct = Number(stats.buyPct || 50);
        const sellPct = Number(stats.sellPct || 50);
        const dCls = stats.delta > 0 ? "text-green" : stats.delta < 0 ? "text-red" : "";
        badge.className = `badge ${buyPct >= 54 ? "badge-green" : sellPct >= 54 ? "badge-red" : "badge-amber"}`;
        badge.textContent = isWsTicks ? `● LIVE WS TICKS · ${sigText}` : `● REAL TRADES · ${sigText}`;

        const bookLine = depth.available
          ? `<span>Order Book: <strong class="text-green">${esc(depth.bookBuyPct)}% Bid</strong> / <strong class="text-red">${esc(depth.bookSellPct)}% Ask</strong> (${esc(depth.levelsCaptured || 5)} levels · Spread ${depth.spread !== null ? esc(fmtInr(depth.spread)) : "—"})</span>`
          : `<span class="text-muted">Order Book: Unavailable</span>`;

        const tradeLabelBuy = stats.buyTrades != null ? ` (${esc(stats.buyTrades)} trades · ${esc(fmtFlowQty(stats.buyVol))})` : ` (${esc(fmtFlowQty(stats.buyVol))})`;
        const tradeLabelSell = stats.sellTrades != null ? ` (${esc(stats.sellTrades)} trades · ${esc(fmtFlowQty(stats.sellVol))})` : ` (${esc(fmtFlowQty(stats.sellVol))})`;

        body.innerHTML = `
          <div class="of-pressure-bar">
            <div class="of-pressure-buy" style="width:${esc(buyPct)}%"></div>
            <div class="of-pressure-sell" style="width:${esc(sellPct)}%"></div>
          </div>
          <div class="sd-of-metrics">
            <span>Taker Buy: <strong class="text-green">${esc(buyPct)}%</strong>${tradeLabelBuy}</span>
            <span>Taker Sell: <strong class="text-red">${esc(sellPct)}%</strong>${tradeLabelSell}</span>
            <span>Real Δ: <strong class="${dCls} mono">${esc(fmtSignedFlow(stats.delta))}</strong></span>
            <span>${esc(stats.tradeCount)} ${isWsTicks ? "WS ticks" : "real trades"} · last ${esc(stats.spanMinutes)}m</span>
          </div>
          <div class="sd-of-subline">${bookLine}</div>
        `;
      } else if (depth.available) {
        // NSE Futures / Equity: show ONLY REAL exchange book depth & pending qty (no estimated delta inside Signal Engine)
        const buyPct = Number(depth.bookBuyPct || 50);
        const sellPct = Number(depth.bookSellPct || 50);
        badge.className = `badge ${buyPct >= 54 ? "badge-green" : sellPct >= 54 ? "badge-red" : "badge-amber"}`;
        badge.textContent = `● REAL BOOK DEPTH`;

        body.innerHTML = `
          <div class="of-pressure-bar">
            <div class="of-pressure-buy" style="width:${esc(buyPct)}%"></div>
            <div class="of-pressure-sell" style="width:${esc(sellPct)}%"></div>
          </div>
          <div class="sd-of-metrics">
            <span>Real Bid Qty: <strong class="text-green">${esc(fmtCompact(depth.totalBuyQty))}</strong> (${esc(buyPct)}%)</span>
            <span>Real Ask Qty: <strong class="text-red">${esc(fmtCompact(depth.totalSellQty))}</strong> (${esc(sellPct)}%)</span>
            <span>Spread: <strong class="mono">${depth.spread !== null ? esc(fmtNum(depth.spread, 2)) : "—"}</strong></span>
            <span>${esc(data.tradingSymbol || activeMarket)}</span>
          </div>
          <div class="sd-of-subline text-muted">
            Executed buy/sell tick delta is not exposed by Upstox REST API (no fake estimate shown here). Needs a live WebSocket V3 feed for real-time NSE trade delta.
          </div>
        `;
      } else {
        badge.className = "badge badge-muted";
        badge.textContent = "● NO REAL FEED";
        body.innerHTML = `
          <div class="sd-of-subline text-muted">
            No real-time trade or exchange book depth available for <strong>${esc(data.tradingSymbol || activeMarket)}</strong> right now
            (spot-only index or NSE market closed). No estimate is shown here so signals stay honest.
          </div>
        `;
      }
    } catch (err) {
      if (!ctx.isActive()) return;
      badge.className = "badge badge-muted";
      badge.textContent = err?.status === 429 ? "● RATE LIMITED" : "● UNAVAILABLE";
      body.innerHTML = `<div class="sd-of-subline text-muted">Real-time order flow unavailable: ${esc(err.message)}</div>`;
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
    loadSignalOrderFlow();

    try {
      const data = await apiFetch(`/api/indicators?market=${encodeURIComponent(activeMarket)}&timeframe=${timeframe}&mode=${signalMode}`);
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

      // Daily Pivot Points & ATR-scaled Gann levels
      const pv = data.pivots || {};
      setT("sdPivR2", fmtInr(pv.r2));
      setT("sdPivR1", fmtInr(pv.r1));
      setT("sdPivP", fmtInr(pv.pivot));
      setT("sdPivS1", fmtInr(pv.s1));
      setT("sdPivS2", fmtInr(pv.s2));
      const g = data.gann || {};
      setT("sdGannR1", fmtInr(g.resistance1));
      setT("sdGannS1", fmtInr(g.support1));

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
        setT("sdVerdict", `${data.signal} (Score +${data.score} • ${signalMode.toUpperCase()}): ${data.reason || ""}`, "sd-verdict bull");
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
        setT("sdVerdict", `${data.signal} (Score ${data.score} • ${signalMode.toUpperCase()}): ${data.reason || ""}`, "sd-verdict bear");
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
        setT("sdVerdict", `WAIT (Score ${data.score > 0 ? "+" : ""}${data.score} • ${signalMode.toUpperCase()}): ${data.reason || "No confirmed setup yet."}`, "sd-verdict");
        resetPlanToWait();
      }

      // 5-Point Simple Rule Checklist (matches what actually triggers signals!)
      const ch = data.checks || {};
      const checks = [
        { name: "PRICE vs EMA", state: (ch.priceAboveEma9 && ch.priceAboveEma21) ? "ABOVE ✓" : (ch.priceBelowEma9 && ch.priceBelowEma21) ? "BELOW ✓" : "MIXED", cls: (ch.priceAboveEma9 && ch.priceAboveEma21) ? "ok-bull" : (ch.priceBelowEma9 && ch.priceBelowEma21) ? "ok-bear" : "" },
        { name: "RSI 14", state: ch.rsiBullish ? `${fmtNum(data.rsi14, 0)} BULL` : ch.rsiBearish ? `${fmtNum(data.rsi14, 0)} BEAR` : `${fmtNum(data.rsi14, 0)} FLAT`, cls: ch.rsiBullish ? "ok-bull" : ch.rsiBearish ? "ok-bear" : "" },
        { name: "SUPERTREND", state: ch.supertrendBullish ? "UP ✓" : ch.supertrendBearish ? "DOWN ✓" : "WAIT", cls: ch.supertrendBullish ? "ok-bull" : ch.supertrendBearish ? "ok-bear" : "" },
        { name: "MACD", state: ch.macdBullish ? "BULL ✓" : ch.macdBearish ? "BEAR ✓" : "FLAT", cls: ch.macdBullish ? "ok-bull" : ch.macdBearish ? "ok-bear" : "" },
        { name: data.vwap !== null ? "VWAP" : "PIVOT P", state: data.vwap !== null ? (ch.vwapBullish ? "ABOVE ✓" : "BELOW ✓") : (ch.pivotBullish ? "ABOVE ✓" : ch.pivotBearish ? "BELOW ✓" : "N/A"), cls: data.vwap !== null ? (ch.vwapBullish ? "ok-bull" : "ok-bear") : (ch.pivotBullish ? "ok-bull" : ch.pivotBearish ? "ok-bear" : "na") }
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
      if (err?.status === 429) {
        backoffUntil = Date.now() + Number(err.data?.retryAfterSeconds || 30) * 1000;
      }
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

  container.querySelector("#sdModeSel")?.addEventListener("change", (e) => {
    signalMode = e.target.value;
    loadDashboard();
  });

  container.querySelector("#sdTfSel")?.addEventListener("change", (e) => {
    timeframe = e.target.value;
    loadDashboard();
  });

  container.querySelector("#sdRefreshBtn")?.addEventListener("click", loadDashboard);
  container.querySelector("#sdLoadOptBtn")?.addEventListener("click", () => loadOptionPlan());
  container.querySelector("#sdOptType")?.addEventListener("change", () => loadOptionPlan());
  container.querySelector("#sdOptExpiry")?.addEventListener("change", () => loadOptionPlan());
  container.querySelector("#sdOptStrike")?.addEventListener("change", () => loadOptionPlan());
  container.querySelector("#sdPaperBuyBtn")?.addEventListener("click", () => quickPaper("BUY"));
  container.querySelector("#sdPaperSellBtn")?.addEventListener("click", () => quickPaper("SELL"));
  container.querySelector("#sdBuyCeBtn")?.addEventListener("click", () => paperBuyOption("CE"));
  container.querySelector("#sdBuyPeBtn")?.addEventListener("click", () => paperBuyOption("PE"));
  container.querySelector("#sdOpenChartBtn")?.addEventListener("click", () => ctx.navigate("chart", { market: activeMarket, timeframe }));
  container.querySelector("#sdOpenOfBtn")?.addEventListener("click", () => ctx.navigate("orderflow", { market: activeMarket, timeframe }));
  container.querySelector("#sdOpenChainBtn")?.addEventListener("click", () => ctx.navigate("options", { market: activeMarket }));
  container.querySelectorAll("[data-go]").forEach((btn) => {
    btn.addEventListener("click", () => ctx.navigate(btn.dataset.go));
  });

  // Load immediately & refresh on visibility-aware intervals with 429 backoff
  let priceInFlight = false;
  let fullInFlight = false;

  async function safeSpotTick() {
    if (!ctx.isActive() || document.hidden || priceInFlight || Date.now() < backoffUntil) return;
    priceInFlight = true;
    try {
      const q = await apiFetch(`/api/live-price?market=${encodeURIComponent(activeMarket)}`);
      if (!ctx.isActive()) return;
      if (q.connected && Number.isFinite(Number(q.price))) {
        setT("sdPrice", fmtInr(q.price));
      }
    } catch (err) {
      if (err?.status === 429) {
        backoffUntil = Date.now() + Number(err.data?.retryAfterSeconds || 30) * 1000;
      }
    } finally {
      priceInFlight = false;
    }
  }

  async function safeFullTick() {
    if (!ctx.isActive() || document.hidden || fullInFlight || Date.now() < backoffUntil) return;
    fullInFlight = true;
    try {
      await loadDashboard();
    } catch (err) {
      if (err?.status === 429) {
        backoffUntil = Date.now() + Number(err.data?.retryAfterSeconds || 30) * 1000;
      }
    } finally {
      fullInFlight = false;
    }
  }

  loadDashboard();
  const priceTimer = setInterval(() => {
    if (!ctx.isActive()) return clearInterval(priceTimer);
    safeSpotTick();
  }, 20_000);
  const fullTimer = setInterval(() => {
    if (!ctx.isActive()) return clearInterval(fullTimer);
    safeFullTick();
  }, 60_000);

  const onVisibility = () => {
    if (!document.hidden && ctx.isActive() && Date.now() >= backoffUntil) {
      safeSpotTick();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);

  return {
    cleanup: () => {
      clearInterval(priceTimer);
      clearInterval(fullTimer);
      document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}
