// ============================================================
// Interactive Chart, Indicators & Signal Engine View
// ============================================================

import { apiFetch, fmtInr, fmtNum, fmtCompact, fmtTimeIST, esc, showToast, signalBadgeClass } from "../api.js";
import { renderCandlestickChart, renderRsiChart } from "../charts.js";

export async function renderChartView(container, ctx, params = {}) {
  const markets = ctx.markets || [];
  let selectedMarket = params.market || ctx.activeMarket || "NIFTY50";
  let selectedTf = params.timeframe || "5m";
  let signalMode = params.mode || "balanced";
  let sourcePref = "futures";
  let chartBackoffUntil = 0;
  const overlays = { ema: true, vwap: true, bb: false, supertrend: false, gann: true, swings: true };
  let lastData = null;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title" id="chTitle">Chart &amp; Signals</h1>
        <p class="page-sub" id="chSubtitle">Multi-timeframe technical confluence, Gann &amp; Pivot Swing levels.</p>
      </div>
      <div class="btn-group">
        <select id="chMarketSel" style="width:180px">
          ${markets.map((m) => `<option value="${esc(m.id)}" ${m.id === selectedMarket ? "selected" : ""}>${esc(m.id)} — ${esc(m.name)}</option>`).join("")}
        </select>
        <select id="chModeSel" style="width:120px" title="Signal Sensitivity">
          <option value="fast" ${signalMode === "fast" ? "selected" : ""}>⚡ Fast</option>
          <option value="balanced" ${signalMode === "balanced" ? "selected" : ""}>● Balanced</option>
          <option value="strict" ${signalMode === "strict" ? "selected" : ""}>🛡 Strict</option>
        </select>
        <select id="chTfSel" style="width:95px">
          ${["1m", "5m", "15m", "30m", "1h", "1d"].map((tf) => `<option value="${tf}" ${tf === selectedTf ? "selected" : ""}>${tf}</option>`).join("")}
        </select>
        <button class="btn btn-sm" id="chRefreshBtn">↻ Refresh</button>
      </div>
    </div>

    <div class="card mb-12" style="padding:10px 14px">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div class="btn-group" id="overlayToggles">
          <button class="chip-toggle active" data-ov="ema">EMA 9/21/50</button>
          <button class="chip-toggle active" data-ov="vwap">VWAP</button>
          <button class="chip-toggle" data-ov="bb">Bollinger</button>
          <button class="chip-toggle" data-ov="supertrend">Supertrend</button>
          <button class="chip-toggle active" data-ov="gann">Gann S/R</button>
          <button class="chip-toggle active" data-ov="swings">Swing S/R</button>
        </div>
        <div class="btn-group">
          <span id="chConnBadge" class="badge badge-muted">Connecting...</span>
          <span id="chPriceBadge" class="mono" style="font-size:16px;font-weight:700;color:var(--amber)">—</span>
        </div>
      </div>
    </div>

    <div class="grid grid-chart">
      <div>
        <div class="card" style="padding:10px">
          <div id="mainChart" class="chart-container"><div class="empty-state">Loading candles...</div></div>
          <div id="rsiChart" class="subchart-container"></div>
        </div>

        <div class="grid grid-3 mt-12">
          <div class="card">
            <h3 class="card-title mb-12">Indicators</h3>
            <table class="kv-table" id="chIndTable">
              <tr><td>EMA 9</td><td id="ciEma9">—</td></tr>
              <tr><td>EMA 21</td><td id="ciEma21">—</td></tr>
              <tr><td>EMA 50</td><td id="ciEma50">—</td></tr>
              <tr><td>RSI (14)</td><td id="ciRsi">—</td></tr>
              <tr><td>VWAP</td><td id="ciVwap">—</td></tr>
              <tr><td>ATR (14)</td><td id="ciAtr">—</td></tr>
              <tr><td>MACD Hist</td><td id="ciMacd">—</td></tr>
              <tr><td>Supertrend</td><td id="ciSt">—</td></tr>
              <tr><td>Volume</td><td id="ciVol">—</td></tr>
            </table>
          </div>
          <div class="card">
            <h3 class="card-title mb-12">Gann Levels</h3>
            <table class="kv-table">
              <tr><td class="text-red">Resistance 3</td><td id="cgR3">—</td></tr>
              <tr><td class="text-red">Resistance 2</td><td id="cgR2">—</td></tr>
              <tr><td class="text-red">Resistance 1</td><td id="cgR1">—</td></tr>
              <tr><td class="text-muted">Reference</td><td id="cgRef">—</td></tr>
              <tr><td class="text-green">Support 1</td><td id="cgS1">—</td></tr>
              <tr><td class="text-green">Support 2</td><td id="cgS2">—</td></tr>
              <tr><td class="text-green">Support 3</td><td id="cgS3">—</td></tr>
            </table>
          </div>
          <div class="card">
            <h3 class="card-title mb-12">Multi-TF Swings</h3>
            <table class="kv-table">
              <tr><td>15m R1</td><td id="sw15R1">—</td></tr>
              <tr><td>15m S1</td><td id="sw15S1">—</td></tr>
              <tr><td>30m R1</td><td id="sw30R1">—</td></tr>
              <tr><td>30m S1</td><td id="sw30S1">—</td></tr>
              <tr><td>1h R1</td><td id="sw60R1">—</td></tr>
              <tr><td>1h S1</td><td id="sw60S1">—</td></tr>
            </table>
            <button class="btn btn-sm btn-ghost mt-12" style="width:100%" id="chLoadSwingsBtn">Load 15m/30m/1h Swings</button>
          </div>
        </div>
      </div>

      <!-- Right Signal Panel -->
      <div class="grid" style="align-content:start">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Signal Engine</h3>
            <span class="badge badge-muted" id="chStrength">—</span>
          </div>
          <div style="text-align:center;padding:8px 0">
            <div id="chSignalBadge" class="badge badge-amber" style="font-size:18px;padding:8px 18px">WAIT</div>
            <div class="score-meter"><div class="score-pin" id="chScorePin" style="left:50%"></div></div>
            <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted)">
              <span>-100 Bear</span>
              <span class="mono" id="chScoreTxt">Score: 0</span>
              <span>+100 Bull</span>
            </div>
          </div>

          <div class="check-list mt-12" id="chChecks"></div>
        </div>

        <div class="card">
          <h3 class="card-title mb-12">Suggested Trade Plan</h3>
          <table class="kv-table">
            <tr><td>Side</td><td id="tpSide">—</td></tr>
            <tr><td>Method</td><td id="tpMethod">—</td></tr>
            <tr><td>Entry</td><td id="tpEntry">—</td></tr>
            <tr><td class="text-red">Stop Loss</td><td id="tpSl">—</td></tr>
            <tr><td class="text-green">Target 1 (1.5R)</td><td id="tpT1">—</td></tr>
            <tr><td class="text-green">Target 2 (2.5R)</td><td id="tpT2">—</td></tr>
            <tr><td class="text-green">Target 3 (3.5R)</td><td id="tpT3">—</td></tr>
            <tr><td>Risk %</td><td id="tpRiskPct">—</td></tr>
          </table>

          <div class="grid grid-2 mt-12" style="gap:8px">
            <button class="btn btn-green btn-sm" id="chPaperBuyBtn">Paper BUY</button>
            <button class="btn btn-red btn-sm" id="chPaperSellBtn">Paper SELL</button>
          </div>
          <button class="btn btn-primary btn-sm mt-12" style="width:100%" id="chOptPlanBtn">⛓ View Option Chain</button>
        </div>
      </div>
    </div>
  `;

  function setText(id, val) {
    const el = container.querySelector(`#${id}`);
    if (el) el.textContent = val;
  }

  function redrawCharts() {
    if (!lastData?.chart) return;
    renderCandlestickChart(container.querySelector("#mainChart"), lastData.chart, overlays, {
      gann: lastData.gann,
      swings: lastData.swings
    });
    renderRsiChart(container.querySelector("#rsiChart"), lastData.chart.rsi14);
  }

  async function loadChart() {
    if (!ctx.isActive()) return;
    ctx.setActiveMarket(selectedMarket);
    setText("chConnBadge", "Loading...");
    try {
      const data = await apiFetch(
        `/api/indicators?market=${encodeURIComponent(selectedMarket)}&timeframe=${selectedTf}&series=true&source=${sourcePref}&mode=${signalMode}`
      );
      if (!ctx.isActive()) return;
      lastData = data;

      setText("chTitle", `${data.market} — ${data.name}`);
      setText("chSubtitle", `Source: ${data.dataSource} (${data.tradingSymbol || data.instrument}) | Candle: ${fmtTimeIST(data.latestTime)}`);
      setText("chPriceBadge", fmtInr(data.price));

      const conn = container.querySelector("#chConnBadge");
      conn.textContent = data.fresh ? "● LIVE" : "● STALE / CLOSED";
      conn.className = `badge ${data.fresh ? "badge-green" : "badge-amber"}`;

      setText("ciEma9", fmtInr(data.ema9));
      setText("ciEma21", fmtInr(data.ema21));
      setText("ciEma50", fmtInr(data.ema50));
      setText("ciRsi", fmtNum(data.rsi14, 2));
      setText("ciVwap", data.vwap !== null ? fmtInr(data.vwap) : "N/A");
      setText("ciAtr", fmtNum(data.atr14, 2));
      setText("ciMacd", data.macd?.histogram !== null ? fmtNum(data.macd.histogram, 2) : "—");
      setText("ciSt", data.supertrend?.direction || "—");
      setText("ciVol", data.hasVolume ? `${fmtCompact(data.volume)} / ${fmtCompact(data.averageVolume)}` : "N/A (Index)");

      const g = data.gann || {};
      setText("cgR3", fmtInr(g.resistance3));
      setText("cgR2", fmtInr(g.resistance2));
      setText("cgR1", fmtInr(g.resistance1));
      setText("cgRef", fmtInr(g.referencePrice));
      setText("cgS1", fmtInr(g.support1));
      setText("cgS2", fmtInr(g.support2));
      setText("cgS3", fmtInr(g.support3));

      const sigBadge = container.querySelector("#chSignalBadge");
      sigBadge.textContent = data.signal || "WAIT";
      sigBadge.className = `badge ${signalBadgeClass(data.signal)}`;
      setText("chStrength", `${data.strength || "WEAK"} (${data.confidence || 0}%)`);
      setText("chScoreTxt", `Score: ${data.score > 0 ? "+" : ""}${data.score}`);
      const pin = container.querySelector("#chScorePin");
      if (pin) pin.style.left = `${((Number(data.score || 0) + 100) / 200) * 100}%`;

      const ch = data.checks || {};
      const items = [
        ["EMA Alignment", ch.emaBullish ? "BULL" : ch.emaBearish ? "BEAR" : "MIXED", ch.emaBullish ? "green" : ch.emaBearish ? "red" : "muted"],
        ["RSI (14)", ch.rsiBullish ? "> 55 BULL" : ch.rsiBearish ? "< 45 BEAR" : "NEUTRAL", ch.rsiBullish ? "green" : ch.rsiBearish ? "red" : "muted"],
        ["VWAP Bias", data.vwap === null ? "N/A" : ch.vwapBullish ? "ABOVE" : "BELOW", data.vwap === null ? "muted" : ch.vwapBullish ? "green" : "red"],
        ["Supertrend", ch.supertrendBullish ? "BULLISH" : ch.supertrendBearish ? "BEARISH" : "NEUTRAL", ch.supertrendBullish ? "green" : ch.supertrendBearish ? "red" : "muted"],
        ["MACD Hist", ch.macdBullish ? "POSITIVE" : "NEGATIVE", ch.macdBullish ? "green" : "red"],
        ["Volume", data.hasVolume ? (ch.volumeConfirmed ? "CONFIRMED" : "LOW") : "N/A", !data.hasVolume ? "muted" : ch.volumeConfirmed ? "green" : "amber"],
        ["Gann Breakout", ch.gannBullish ? "> R1 BULL" : ch.gannBearish ? "< S1 BEAR" : "INSIDE", ch.gannBullish ? "green" : ch.gannBearish ? "red" : "muted"]
      ];
      container.querySelector("#chChecks").innerHTML = items.map(([label, val, color]) => `
        <div class="check-item">
          <span class="text-muted">${esc(label)}</span>
          <span class="badge badge-${color}">${esc(val)}</span>
        </div>`).join("");

      const tp = data.tradePlan || {};
      setText("tpSide", tp.side || "—");
      setText("tpMethod", tp.method || "—");
      setText("tpEntry", fmtInr(tp.entryPrice));
      setText("tpSl", fmtInr(tp.stopLoss));
      setText("tpT1", fmtInr(tp.target1));
      setText("tpT2", fmtInr(tp.target2));
      setText("tpT3", fmtInr(tp.target3));
      setText("tpRiskPct", tp.riskPct ? `${tp.riskPct}%` : "—");

      const mObj = markets.find((m) => m.id === selectedMarket);
      const optBtn = container.querySelector("#chOptPlanBtn");
      if (optBtn) optBtn.style.display = mObj?.supportsOptions ? "inline-flex" : "none";

      redrawCharts();
    } catch (err) {
      if (!ctx.isActive()) return;
      if (err?.status === 429) {
        chartBackoffUntil = Date.now() + Number(err.data?.retryAfterSeconds || 30) * 1000;
      }
      const conn = container.querySelector("#chConnBadge");
      if (conn) {
        conn.textContent = "● ERROR";
        conn.className = "badge badge-red";
      }
      const mc = container.querySelector("#mainChart");
      if (mc) mc.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      showToast(err.message, "error");
    }
  }

  async function loadMultiTfSwings() {
    try {
      const sw = await apiFetch(`/api/swing-levels?market=${encodeURIComponent(selectedMarket)}`);
      setText("sw15R1", fmtInr(sw.timeframe15?.resistance1));
      setText("sw15S1", fmtInr(sw.timeframe15?.support1));
      setText("sw30R1", fmtInr(sw.timeframe30?.resistance1));
      setText("sw30S1", fmtInr(sw.timeframe30?.support1));
      setText("sw60R1", fmtInr(sw.timeframe60?.resistance1));
      setText("sw60S1", fmtInr(sw.timeframe60?.support1));
      showToast("15m / 30m / 1h swing levels updated", "success");
    } catch (err) {
      showToast(`Swing error: ${err.message}`, "error");
    }
  }

  async function quickPaperTrade(side) {
    if (!ctx.ensureAuth()) return;
    const tp = lastData?.tradePlan;
    try {
      const res = await apiFetch("/api/paper-entry", {
        method: "POST",
        body: {
          market: selectedMarket,
          timeframe: selectedTf,
          mode: "manual",
          side,
          entryPrice: lastData?.price,
          stopLoss: tp?.side === side ? tp.stopLoss : undefined,
          target1: tp?.side === side ? tp.target1 : undefined,
          target2: tp?.side === side ? tp.target2 : undefined,
          target3: tp?.side === side ? tp.target3 : undefined
        }
      });
      showToast(`Opened paper ${side} ${selectedMarket} (#${res.tradeId})`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  container.querySelector("#chMarketSel").addEventListener("change", (e) => {
    selectedMarket = e.target.value;
    loadChart();
  });
  container.querySelector("#chModeSel")?.addEventListener("change", (e) => {
    signalMode = e.target.value;
    loadChart();
  });
  container.querySelector("#chTfSel").addEventListener("change", (e) => {
    selectedTf = e.target.value;
    loadChart();
  });
  container.querySelector("#chRefreshBtn").addEventListener("click", loadChart);
  container.querySelector("#chLoadSwingsBtn").addEventListener("click", loadMultiTfSwings);
  container.querySelector("#chPaperBuyBtn").addEventListener("click", () => quickPaperTrade("BUY"));
  container.querySelector("#chPaperSellBtn").addEventListener("click", () => quickPaperTrade("SELL"));
  container.querySelector("#chOptPlanBtn").addEventListener("click", () => ctx.navigate("options", { market: selectedMarket }));

  container.querySelectorAll("#overlayToggles .chip-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.ov;
      overlays[k] = !overlays[k];
      btn.classList.toggle("active", overlays[k]);
      redrawCharts();
    });
  });

  let chartInFlight = false;

  async function safeChartTick() {
    if (!ctx.isActive() || document.hidden || chartInFlight || Date.now() < chartBackoffUntil) return;
    chartInFlight = true;
    try {
      await loadChart();
    } catch (err) {
      if (err?.status === 429) {
        chartBackoffUntil = Date.now() + Number(err.data?.retryAfterSeconds || 30) * 1000;
      }
    } finally {
      chartInFlight = false;
    }
  }

  loadChart();
  const timer = setInterval(() => {
    if (!ctx.isActive()) return clearInterval(timer);
    safeChartTick();
  }, 60_000);

  const onVisibility = () => {
    if (!document.hidden && ctx.isActive() && Date.now() >= chartBackoffUntil) {
      safeChartTick();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);

  return {
    cleanup: () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}
