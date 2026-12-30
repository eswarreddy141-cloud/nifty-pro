// ============================================================
// Order Flow & Footprint Chart View
// Clearly distinguishes:
//   - REAL exchange data: OHLCV volume, active futures quotes,
//     Upstox 5-level market depth & pending buy/sell book qty.
//   - ESTIMATED metrics: bid/ask volume split, bar delta, CVD,
//     and price-level footprint imbalances from OHLCV geometry.
// ============================================================

import { apiFetch, esc, fmtCompact, fmtNum, fmtTimeIST, showToast } from "../api.js";

const ORDERFLOW_MARKETS = [
  { id: "NIFTY50", label: "NIFTY 50 (Futures Flow)" },
  { id: "BANKNIFTY", label: "BANK NIFTY (Futures Flow)" },
  { id: "FINNIFTY", label: "FIN NIFTY (Futures Flow)" },
  { id: "MIDCPNIFTY", label: "MIDCAP NIFTY (Futures Flow)" },
  { id: "RELIANCE", label: "RELIANCE (Equity)" },
  { id: "TCS", label: "TCS (Equity)" },
  { id: "HDFCBANK", label: "HDFC BANK (Equity)" },
  { id: "INFY", label: "INFOSYS (Equity)" },
  { id: "BTCINR", label: "BTC / INR (24/7)" },
  { id: "ETHINR", label: "ETH / INR (24/7)" },
  { id: "SOLINR", label: "SOL / INR (24/7)" }
];

const TIMEFRAMES = ["1m", "5m", "15m", "30m"];

function signalMeta(sig) {
  switch (sig) {
    case "STRONG_BUY_FLOW":
    case "STRONG_BUY":
      return { label: sig.replace(/_/g, " "), cls: "badge-green", color: "var(--green)" };
    case "BUY_PRESSURE":
    case "BUY":
      return { label: sig.replace(/_/g, " "), cls: "badge-green", color: "#4ade80" };
    case "STRONG_SELL_FLOW":
    case "STRONG_SELL":
      return { label: sig.replace(/_/g, " "), cls: "badge-red", color: "var(--red)" };
    case "SELL_PRESSURE":
    case "SELL":
      return { label: sig.replace(/_/g, " "), cls: "badge-red", color: "#f87171" };
    case "NO_VOLUME":
      return { label: "NO VOLUME", cls: "badge-muted", color: "var(--text-muted)" };
    default:
      return { label: "NEUTRAL", cls: "badge-amber", color: "var(--amber)" };
  }
}

function bookBiasLabel(bias) {
  switch (bias) {
    case "STRONG_BID_BOOK": return { label: "Strong Bid Book", cls: "badge-green" };
    case "BID_HEAVY": return { label: "Bid Heavy", cls: "badge-green" };
    case "STRONG_ASK_BOOK": return { label: "Strong Ask Book", cls: "badge-red" };
    case "ASK_HEAVY": return { label: "Ask Heavy", cls: "badge-red" };
    default: return { label: "Balanced Book", cls: "badge-muted" };
  }
}

function shortClockIST(isoOrMs) {
  const d = new Date(isoOrMs);
  if (!Number.isFinite(d.getTime())) return "—";
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
}

function fmtVol(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1000) return fmtCompact(n);
  if (abs >= 1) return n.toFixed(2);
  if (abs === 0) return "0";
  return n.toFixed(4);
}

function fmtSignedCompact(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  return `${v > 0 ? "+" : ""}${fmtVol(v)}`;
}

function drawDeltaCvdCanvas(canvas, bars) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(280, Math.floor(rect.width || canvas.parentElement?.clientWidth || 640));
  const height = Math.max(220, Math.floor(rect.height || 260));
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const c = canvas.getContext("2d");
  if (!c) return;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Background
  c.fillStyle = "#0b1220";
  c.fillRect(0, 0, width, height);

  if (!Array.isArray(bars) || !bars.length) {
    c.fillStyle = "#94a3b8";
    c.font = "13px system-ui, sans-serif";
    c.textAlign = "center";
    c.fillText("No volume bars available for Delta / CVD chart", width / 2, height / 2);
    return;
  }

  const hasAnyVol = bars.some((b) => Number(b.volume) > 0);
  if (!hasAnyVol) {
    c.fillStyle = "#94a3b8";
    c.font = "13px system-ui, sans-serif";
    c.textAlign = "center";
    c.fillText("Selected instrument reports 0 volume — choose NIFTY/BANKNIFTY Futures, Equity, or Crypto", width / 2, height / 2);
    return;
  }

  const padL = 54;
  const padR = 54;
  const padT = 22;
  const padB = 26;
  const plotW = Math.max(100, width - padL - padR);
  const plotH = Math.max(100, height - padT - padB);
  const zeroY = padT + plotH * 0.55;

  const deltas = bars.map((b) => Number(b.delta) || 0);
  const maxAbsDelta = Math.max(1, ...deltas.map((d) => Math.abs(d)));
  const cvds = bars.map((b) => Number(b.cvd) || 0);
  let minCvd = Math.min(0, ...cvds);
  let maxCvd = Math.max(0, ...cvds);
  if (maxCvd === minCvd) {
    maxCvd += 1;
    minCvd -= 1;
  }

  // Horizontal grid lines
  c.strokeStyle = "rgba(148, 163, 184, 0.14)";
  c.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = padT + (plotH * i) / 4;
    c.beginPath();
    c.moveTo(padL, y);
    c.lineTo(width - padR, y);
    c.stroke();
  }

  // Zero baseline for delta
  c.strokeStyle = "rgba(148, 163, 184, 0.4)";
  c.setLineDash([4, 4]);
  c.beginPath();
  c.moveTo(padL, zeroY);
  c.lineTo(width - padR, zeroY);
  c.stroke();
  c.setLineDash([]);

  // Bar geometry
  const n = bars.length;
  const stepX = plotW / n;
  const barW = Math.max(3, Math.min(18, stepX * 0.68));
  const upSpace = zeroY - padT - 6;
  const downSpace = padT + plotH - zeroY - 6;

  // Delta histogram bars
  bars.forEach((b, i) => {
    const d = Number(b.delta) || 0;
    const x = padL + i * stepX + (stepX - barW) / 2;
    const ratio = Math.min(1, Math.abs(d) / maxAbsDelta);
    const barH = d >= 0 ? ratio * upSpace : ratio * downSpace;
    const y = d >= 0 ? zeroY - barH : zeroY;

    if (b.signal === "STRONG_BUY") c.fillStyle = "#10b981";
    else if (b.signal === "STRONG_SELL") c.fillStyle = "#ef4444";
    else if (d >= 0) c.fillStyle = "rgba(16, 185, 129, 0.62)";
    else c.fillStyle = "rgba(239, 68, 68, 0.62)";

    c.fillRect(x, y, barW, Math.max(1, barH));
  });

  // CVD Line overlay (mapped across full plotH)
  const cvdToY = (v) => padT + plotH - ((v - minCvd) / (maxCvd - minCvd)) * plotH;
  c.strokeStyle = "#60a5fa";
  c.lineWidth = 2.2;
  c.beginPath();
  bars.forEach((b, i) => {
    const x = padL + i * stepX + stepX / 2;
    const y = cvdToY(Number(b.cvd) || 0);
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  });
  c.stroke();

  // Latest CVD dot
  const lastX = padL + (n - 1) * stepX + stepX / 2;
  const lastY = cvdToY(Number(bars[n - 1].cvd) || 0);
  c.fillStyle = "#93c5fd";
  c.beginPath();
  c.arc(lastX, lastY, 3.5, 0, Math.PI * 2);
  c.fill();

  // Left axis labels (Delta)
  c.fillStyle = "#94a3b8";
  c.font = "10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
  c.textAlign = "right";
  c.fillText(`+${fmtVol(maxAbsDelta)}`, padL - 6, padT + 8);
  c.fillText("0", padL - 6, zeroY + 4);
  c.fillText(`-${fmtVol(maxAbsDelta)}`, padL - 6, padT + plotH - 2);

  // Right axis labels (CVD)
  c.fillStyle = "#60a5fa";
  c.textAlign = "left";
  c.fillText(fmtSignedCompact(maxCvd), width - padR + 6, padT + 8);
  c.fillText(fmtSignedCompact((maxCvd + minCvd) / 2), width - padR + 6, padT + plotH / 2 + 4);
  c.fillText(fmtSignedCompact(minCvd), width - padR + 6, padT + plotH - 2);

  // Time labels along X axis
  c.fillStyle = "#64748b";
  c.textAlign = "center";
  const labelEvery = Math.max(1, Math.ceil(n / 6));
  for (let i = 0; i < n; i += labelEvery) {
    const x = padL + i * stepX + stepX / 2;
    c.fillText(shortClockIST(bars[i].time), x, height - 8);
  }
  if ((n - 1) % labelEvery !== 0) {
    c.fillText(shortClockIST(bars[n - 1].time), lastX, height - 8);
  }

  // Top legend
  c.font = "11px system-ui, sans-serif";
  c.textAlign = "left";
  c.fillStyle = "#10b981";
  c.fillText("■ Buy Δ", padL, 14);
  c.fillStyle = "#ef4444";
  c.fillText("■ Sell Δ", padL + 58, 14);
  c.fillStyle = "#60a5fa";
  c.fillText("— CVD (Session)", padL + 116, 14);
}

function renderFootprintHtml(footprint) {
  if (!footprint || !Array.isArray(footprint.rows) || !footprint.columns?.length) {
    return `<div class="empty-state">Footprint matrix unavailable (instrument has no active volume bars).</div>`;
  }

  const headerCells = footprint.columns.map((col) => {
    const dCls = col.delta > 0 ? "text-green" : col.delta < 0 ? "text-red" : "text-muted";
    return `
      <th>
        <div>${esc(shortClockIST(col.time))}</div>
        <div class="of-fp-sub ${dCls}">Δ ${esc(fmtSignedCompact(col.delta))}</div>
      </th>
    `;
  }).join("");

  const maxRowTotal = Math.max(1, ...footprint.rows.map((r) => Number(r.total) || 0));

  const bodyRows = footprint.rows.map((row, rIdx) => {
    const isPoc = footprint.pocPrice !== null && Math.abs(row.mid - footprint.pocPrice) < 0.001;
    const rowWidth = Math.round(((Number(row.total) || 0) / maxRowTotal) * 100);
    const cells = footprint.columns.map((col) => {
      const cell = col.cells?.[rIdx];
      if (!cell || cell.total <= 0) {
        return `<td class="of-fp-cell is-empty">—</td>`;
      }
      const imbCls = cell.imbalance === "BUY"
        ? "of-fp-buy-imb"
        : cell.imbalance === "SELL"
          ? "of-fp-sell-imb"
          : "";
      return `
        <td class="of-fp-cell ${imbCls}" title="Bid (Sell): ${fmtVol(cell.bid)} | Ask (Buy): ${fmtVol(cell.ask)}">
          <span class="of-fp-bid">${esc(fmtVol(cell.bid))}</span>
          <span class="of-fp-sep">×</span>
          <span class="of-fp-ask">${esc(fmtVol(cell.ask))}</span>
        </td>
      `;
    }).join("");

    return `
      <tr class="${isPoc ? "of-fp-poc" : ""}">
        <td class="of-fp-price">
          <div class="of-fp-price-val">${esc(fmtNum(row.mid, 2))}${isPoc ? ` <span class="badge badge-amber of-poc-tag">POC</span>` : ""}</div>
          <div class="of-fp-profile"><span style="width:${rowWidth}%"></span></div>
        </td>
        ${cells}
        <td class="of-fp-total mono">${esc(fmtVol(row.total))}</td>
      </tr>
    `;
  }).join("");

  return `
    <div class="of-footprint-wrap">
      <table class="of-fp-table">
        <thead>
          <tr>
            <th>Price Level</th>
            ${headerCells}
            <th>Profile</th>
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
    <div class="of-fp-legend mt-12">
      <span class="text-muted">Cell format:</span>
      <span><strong class="text-red">Bid</strong> × <strong class="text-green">Ask</strong></span>
      <span class="badge badge-green">Green = Buy Imbalance (≥2×)</span>
      <span class="badge badge-red">Red = Sell Imbalance (≥2×)</span>
      <span class="badge badge-amber">POC = ${esc(fmtNum(footprint.pocPrice, 2))} (${esc(fmtVol(footprint.pocVolume))})</span>
    </div>
  `;
}

function renderMarketDepthHtml(depth) {
  if (!depth?.available) {
    return `
      <div class="empty-state">
        Real 5-level exchange order book is unavailable for this market right now
        (e.g. CoinDCX crypto spot, NSE after-hours, or spot-only index).
      </div>
    `;
  }

  const bias = bookBiasLabel(depth.bookBias);
  const maxQty = Math.max(
    1,
    ...(depth.bids || []).map((b) => Number(b.qty) || 0),
    ...(depth.asks || []).map((a) => Number(a.qty) || 0)
  );

  const rows = [];
  for (let i = 0; i < 5; i++) {
    const b = depth.bids?.[i];
    const a = depth.asks?.[i];
    const bPct = b ? Math.round((Number(b.qty) / maxQty) * 100) : 0;
    const aPct = a ? Math.round((Number(a.qty) / maxQty) * 100) : 0;
    rows.push(`
      <tr>
        <td class="mono text-muted">${b && b.orders > 0 ? esc(b.orders) : "—"}</td>
        <td class="mono of-depth-qty-cell">
          ${b ? `<div class="of-depth-bar bid" style="width:${bPct}%"></div><span>${esc(fmtVol(b.qty))}</span>` : "—"}
        </td>
        <td class="mono text-green">${b ? esc(fmtNum(b.price, 2)) : "—"}</td>
        <td class="mono text-red">${a ? esc(fmtNum(a.price, 2)) : "—"}</td>
        <td class="mono of-depth-qty-cell left">
          ${a ? `<div class="of-depth-bar ask" style="width:${aPct}%"></div><span>${esc(fmtVol(a.qty))}</span>` : "—"}
        </td>
        <td class="mono text-muted">${a && a.orders > 0 ? esc(a.orders) : "—"}</td>
      </tr>
    `);
  }

  return `
    <div class="of-depth-summary mb-12">
      <div class="flex-between" style="flex-wrap:wrap;gap:8px">
        <span class="badge ${bias.cls}">${esc(bias.label)}</span>
        <span class="text-muted" style="font-size:12px">
          Spread: <strong class="mono">${depth.spread !== null ? esc(fmtNum(depth.spread, 2)) : "—"}</strong>
          · Best Bid <strong class="text-green mono">${depth.bestBid ? esc(fmtNum(depth.bestBid, 2)) : "—"}</strong>
          / Ask <strong class="text-red mono">${depth.bestAsk ? esc(fmtNum(depth.bestAsk, 2)) : "—"}</strong>
        </span>
      </div>
      <div class="of-pressure-bar mt-8">
        <div class="of-pressure-buy" style="width:${esc(depth.bookBuyPct)}%"></div>
        <div class="of-pressure-sell" style="width:${esc(depth.bookSellPct)}%"></div>
      </div>
      <div class="flex-between mt-8" style="font-size:12px">
        <span class="text-green">Total Bid Qty: <strong>${esc(fmtVol(depth.totalBuyQty))}</strong> (${esc(depth.bookBuyPct)}%)</span>
        <span class="text-red">Total Ask Qty: <strong>${esc(fmtVol(depth.totalSellQty))}</strong> (${esc(depth.bookSellPct)}%)</span>
      </div>
    </div>
    <div class="table-wrap">
      <table class="of-depth-table">
        <thead>
          <tr>
            <th>Ord</th>
            <th>Bid Qty</th>
            <th>Bid</th>
            <th>Ask</th>
            <th>Ask Qty</th>
            <th>Ord</th>
          </tr>
        </thead>
        <tbody>${rows.join("")}</tbody>
      </table>
    </div>
  `;
}

export async function renderOrderFlowView(container, ctx, params = {}) {
  const initialMarket = ORDERFLOW_MARKETS.some((m) => m.id === (params.market || ctx.activeMarket))
    ? (params.market || ctx.activeMarket)
    : "NIFTY50";
  let market = initialMarket;
  let timeframe = TIMEFRAMES.includes(params.timeframe) ? params.timeframe : "5m";
  let latestData = null;
  let inFlight = false;
  let backoffUntil = 0;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1 class="page-title">Order Flow &amp; Footprint</h1>
        <p class="page-sub">Delta histogram, cumulative volume delta (CVD), price-level footprint, and live 5-level book depth</p>
      </div>
      <div class="btn-group">
        <select id="ofMarketSel" style="width:210px">
          ${ORDERFLOW_MARKETS.map((m) => `<option value="${esc(m.id)}" ${m.id === market ? "selected" : ""}>${esc(m.label)}</option>`).join("")}
        </select>
        <select id="ofTfSel" style="width:92px">
          ${TIMEFRAMES.map((tf) => `<option value="${tf}" ${tf === timeframe ? "selected" : ""}>${tf}</option>`).join("")}
        </select>
        <button class="btn btn-primary btn-sm" id="ofRefreshBtn">↻ Refresh</button>
      </div>
    </div>

    <div class="banner banner-info of-banner mb-14" id="ofHonestyBanner">
      <strong>Data Transparency:</strong>
      <strong>REAL exchange data</strong> — OHLCV candle volume, active futures quotes, and Upstox 5-level market depth (when open).
      <strong>Crypto</strong> uses 100% real-time executed trades. <strong>NSE REST</strong> approximates Delta / CVD / Footprint unless connected to the cloud Upstox WebSocket V3 collector.
    </div>

    <div class="grid grid-4 mb-14" id="ofKpis">
      <div class="kpi-card">
        <div class="kpi-label">Order Flow Signal</div>
        <div class="kpi-value" id="ofKpiSignal">—</div>
        <div class="kpi-sub" id="ofKpiSignalSub">Loading...</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label" id="ofKpiCvdLabel">Session CVD</div>
        <div class="kpi-value mono" id="ofKpiCvd">—</div>
        <div class="kpi-sub" id="ofKpiDeltaSub">Session Δ —</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label" id="ofKpiPressureLabel">Buy / Sell Pressure</div>
        <div class="kpi-value mono" id="ofKpiPressure">—</div>
        <div class="of-pressure-bar mt-8">
          <div class="of-pressure-buy" id="ofPressureBuyBar" style="width:50%"></div>
          <div class="of-pressure-sell" id="ofPressureSellBar" style="width:50%"></div>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Real Book Pressure</div>
        <div class="kpi-value mono" id="ofKpiBook">—</div>
        <div class="kpi-sub" id="ofKpiBookSub">5-level depth</div>
      </div>
    </div>

    <div class="card mb-14">
      <div class="card-header">
        <div>
          <div class="card-title" id="ofChartTitle">Delta Histogram &amp; Cumulative Volume Delta (CVD)</div>
          <div class="card-sub" id="ofSourceMeta">Waiting for data...</div>
        </div>
        <span class="badge badge-muted" id="ofDataBadge">CHECKING SOURCE</span>
      </div>
      <div class="of-canvas-wrap">
        <canvas id="ofDeltaCanvas" class="of-canvas"></canvas>
      </div>
    </div>

    <div class="grid grid-2 mb-14">
      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">Footprint Matrix (Price Levels)</div>
            <div class="card-sub" id="ofFpSub">Latest 8 candles · Bid × Ask · POC highlighted</div>
          </div>
          <span class="badge badge-muted" id="ofFpBadge">CHECKING</span>
        </div>
        <div id="ofFootprintBox"><div class="empty-state">Loading footprint...</div></div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <div class="card-title">5-Level Market Depth Ladder</div>
            <div class="card-sub">Pending exchange buy/sell orders &amp; bid-ask spread</div>
          </div>
          <span class="badge badge-green" id="ofDepthBadge">REAL DEPTH</span>
        </div>
        <div id="ofDepthBox"><div class="empty-state">Loading market depth...</div></div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <div class="card-title">Recent Candle Order Flow</div>
          <div class="card-sub">Latest 16 bars (newest first)</div>
        </div>
        <span class="badge badge-muted" id="ofUpdatedAt">—</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Close</th>
              <th>Real Vol</th>
              <th id="ofColBuy">Buy Vol</th>
              <th id="ofColSell">Sell Vol</th>
              <th>Delta</th>
              <th>CVD</th>
              <th>Imb</th>
              <th>Signal</th>
            </tr>
          </thead>
          <tbody id="ofBarsBody">
            <tr><td colspan="9" class="empty-state">Loading order flow bars...</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  const setText = (sel, txt) => {
    const el = container.querySelector(sel);
    if (el) el.textContent = txt;
  };
  const setHtml = (sel, html) => {
    const el = container.querySelector(sel);
    if (el) el.innerHTML = html;
  };

  function paint(data) {
    if (!ctx.isActive() || !data) return;
    latestData = data;
    const sum = data.summary || {};
    const meta = signalMeta(sum.signal);
    const depth = data.marketDepth || { available: false };
    const isRealTrades = data.dataQuality?.orderFlowDelta === "REAL_EXCHANGE_TRADES"
      || data.dataQuality?.orderFlowDelta === "UPSTOX_WS_V3_QUOTE_RULE";
    const isWsTicks = data.dataQuality?.orderFlowDelta === "UPSTOX_WS_V3_QUOTE_RULE";
    const stats = data.tradeStats || null;

    // Update honesty banner & labels dynamically based on REAL vs ESTIMATED source
    const banner = container.querySelector("#ofHonestyBanner");
    if (banner) {
      if (isWsTicks && stats) {
        banner.className = "banner banner-safe of-banner mb-14";
        banner.innerHTML = `
          <strong>LIVE UPSTOX WEBSOCKET V3 TICKS:</strong>
          Aggregated from <strong>${esc(stats.tradeCount)} live tick deltas</strong> via the cloud WebSocket V3 collector (Quote Rule vs live best Bid/Ask).
        `;
      } else if (isRealTrades && stats) {
        banner.className = "banner banner-safe of-banner mb-14";
        banner.innerHTML = `
          <strong>100% REAL-TIME EXCHANGE DATA:</strong>
          Aggregated from <strong>${esc(stats.tradeCount)} actual executed CoinDCX trades</strong>
          (last ${esc(stats.spanMinutes)} min) with real buyer/seller aggressor side
          (<code>${esc(stats.buyTrades)}</code> market buys vs <code>${esc(stats.sellTrades)}</code> market sells)
          and live <strong>order book depth</strong> (${esc(depth.levelsCaptured || 0)} levels). Zero estimation used.
        `;
      } else {
        banner.className = "banner banner-warn of-banner mb-14";
        banner.innerHTML = `
          <strong>NSE REST Mode (Live Collector Not Connected Yet):</strong>
          <strong>REAL exchange data:</strong> OHLCV candle volume, active futures quotes, and Upstox 5-level market depth (when open).<br>
          <strong>Approximated:</strong> Upstox REST does not expose historical aggressor-stamped ticks, so Delta / CVD / Footprint below are approximated from candles (can be wrong during absorption). Deploy <code>Dockerfile.collector</code> to a cloud host and link <code>ORDERFLOW_COLLECTOR_URL</code> to switch this view to live WebSocket V3 ticks.
        `;
      }
    }

    setText("#ofKpiCvdLabel", isRealTrades ? "Real CVD (Trades)" : "Est. Session CVD");
    setText("#ofKpiPressureLabel", isRealTrades ? "Real Taker Buy / Sell" : "Buy / Sell Pressure (Est.)");
    setText("#ofColBuy", isRealTrades ? "Real Buy" : "Est. Buy");
    setText("#ofColSell", isRealTrades ? "Real Sell" : "Est. Sell");
    setText("#ofFpSub", isRealTrades ? "Actual executed Bid × Ask trades · POC highlighted" : "Latest 8 candles · OHLCV approx. Bid × Ask · POC highlighted");

    const dataBadge = container.querySelector("#ofDataBadge");
    if (dataBadge) {
      dataBadge.textContent = isRealTrades ? "REAL EXCHANGE TRADES" : "OHLCV APPROX.";
      dataBadge.className = `badge ${isRealTrades ? "badge-green" : "badge-amber"}`;
    }
    const fpBadge = container.querySelector("#ofFpBadge");
    if (fpBadge) {
      fpBadge.textContent = isRealTrades ? "REAL TRADES" : "OHLCV APPROX.";
      fpBadge.className = `badge ${isRealTrades ? "badge-green" : "badge-amber"}`;
    }

    // KPIs
    const sigEl = container.querySelector("#ofKpiSignal");
    if (sigEl) {
      sigEl.innerHTML = `<span class="badge ${meta.cls}" style="font-size:13px">${esc(meta.label)}</span>`;
    }
    setText(
      "#ofKpiSignalSub",
      sum.absorptionDetected
        ? "Absorption detected on latest bar"
        : `Strong bars: ${sum.strongBuyBars || 0} Buy · ${sum.strongSellBars || 0} Sell`
    );

    const cvdEl = container.querySelector("#ofKpiCvd");
    if (cvdEl) {
      cvdEl.textContent = data.hasVolume ? fmtSignedCompact(sum.cvd) : "—";
      cvdEl.className = `kpi-value mono ${sum.cvd > 0 ? "text-green" : sum.cvd < 0 ? "text-red" : ""}`;
    }
    setText("#ofKpiDeltaSub", data.hasVolume ? `Session Δ ${fmtSignedCompact(sum.sessionDelta)}` : "No volume reported");

    setText("#ofKpiPressure", data.hasVolume ? `${sum.buyPressurePct}% / ${sum.sellPressurePct}%` : "—");
    const buyBar = container.querySelector("#ofPressureBuyBar");
    const sellBar = container.querySelector("#ofPressureSellBar");
    if (buyBar) buyBar.style.width = `${data.hasVolume ? sum.buyPressurePct : 50}%`;
    if (sellBar) sellBar.style.width = `${data.hasVolume ? sum.sellPressurePct : 50}%`;

    const bookEl = container.querySelector("#ofKpiBook");
    if (depth.available) {
      if (bookEl) {
        bookEl.textContent = `${depth.bookBuyPct}% / ${depth.bookSellPct}%`;
        bookEl.className = `kpi-value mono ${depth.bookBuyPct >= 54 ? "text-green" : depth.bookSellPct >= 54 ? "text-red" : ""}`;
      }
      setText("#ofKpiBookSub", `Bid ${fmtCompact(depth.totalBuyQty)} · Ask ${fmtCompact(depth.totalSellQty)}`);
    } else {
      if (bookEl) {
        bookEl.textContent = "N/A";
        bookEl.className = "kpi-value mono text-muted";
      }
      setText("#ofKpiBookSub", "Unavailable (after-hours / crypto)");
    }

    // Source metadata
    const srcLabel = data.dataSource === "upstox_futures"
      ? `Active Futures: ${data.tradingSymbol}`
      : data.dataSource === "coindcx_realtime_trades"
        ? `CoinDCX Real-Time Trade Tape: ${data.tradingSymbol} (${stats?.tradeCount || 0} trades / ${stats?.spanMinutes || 0}m)`
        : data.dataSource === "coindcx"
          ? `CoinDCX Spot: ${data.tradingSymbol}`
          : `Upstox: ${data.tradingSymbol}`;
    setText("#ofSourceMeta", `${srcLabel} · ${data.timeframe} · Session ${data.sessionDate || "—"}`);

    const depthBadge = container.querySelector("#ofDepthBadge");
    if (depthBadge) {
      depthBadge.textContent = depth.available ? "REAL DEPTH" : "UNAVAILABLE";
      depthBadge.className = `badge ${depth.available ? "badge-green" : "badge-muted"}`;
    }

    // Canvas chart
    drawDeltaCvdCanvas(container.querySelector("#ofDeltaCanvas"), data.bars || []);

    // Footprint & Market Depth
    setHtml("#ofFootprintBox", renderFootprintHtml(data.footprint));
    setHtml("#ofDepthBox", renderMarketDepthHtml(depth));

    // Recent bars table
    const recent = [...(data.bars || [])].reverse().slice(0, 16);
    if (!recent.length) {
      setHtml("#ofBarsBody", `<tr><td colspan="9" class="empty-state">No bars available.</td></tr>`);
    } else {
      setHtml(
        "#ofBarsBody",
        recent.map((b) => {
          const sm = signalMeta(b.signal);
          const dCls = b.delta > 0 ? "text-green" : b.delta < 0 ? "text-red" : "";
          const cCls = b.cvd > 0 ? "text-green" : b.cvd < 0 ? "text-red" : "";
          return `
            <tr>
              <td class="mono">${esc(fmtTimeIST(b.time))}</td>
              <td class="mono">${esc(fmtNum(b.close, 2))}</td>
              <td class="mono">${esc(fmtVol(b.volume))}</td>
              <td class="mono text-green">${esc(fmtVol(b.estBuyVol))}</td>
              <td class="mono text-red">${esc(fmtVol(b.estSellVol))}</td>
              <td class="mono ${dCls}">${esc(fmtSignedCompact(b.delta))}</td>
              <td class="mono ${cCls}">${esc(fmtSignedCompact(b.cvd))}</td>
              <td class="mono">${esc(fmtNum(b.imbalanceRatio, 2))}×</td>
              <td><span class="badge ${sm.cls}">${esc(sm.label)}</span></td>
            </tr>
          `;
        }).join("")
      );
    }

    setText("#ofUpdatedAt", `Updated ${shortClockIST(Date.now())} IST`);
  }

  async function load(manual = false) {
    if (!ctx.isActive() || inFlight) return;
    if (!manual && (document.hidden || Date.now() < backoffUntil)) return;

    inFlight = true;
    const btn = container.querySelector("#ofRefreshBtn");
    if (btn && manual) {
      btn.disabled = true;
      btn.textContent = "Loading...";
    }

    try {
      const qs = new URLSearchParams({
        market,
        timeframe,
        bars: "36",
        levels: "8",
        fpBars: "8"
      });
      const res = await apiFetch(`/api/orderflow?${qs.toString()}`);
      if (!ctx.isActive()) return;
      paint(res);
    } catch (err) {
      if (!ctx.isActive()) return;
      if (err?.status === 429) {
        const waitSec = Number(err.data?.retryAfterSeconds || 30);
        backoffUntil = Date.now() + waitSec * 1000;
        setText("#ofSourceMeta", `Rate-limited (429). Retrying in ${waitSec}s...`);
        showToast(`Order Flow rate-limited — cooling down ${waitSec}s`, "warn");
      } else {
        setText("#ofSourceMeta", `Error: ${err.message}`);
        setHtml("#ofFootprintBox", `<div class="empty-state">Failed to load order flow: ${esc(err.message)}</div>`);
        if (manual) showToast(`Order Flow error: ${err.message}`, "error");
      }
    } finally {
      inFlight = false;
      if (btn && ctx.isActive()) {
        btn.disabled = false;
        btn.textContent = "↻ Refresh";
      }
    }
  }

  container.querySelector("#ofMarketSel")?.addEventListener("change", (e) => {
    market = e.target.value;
    ctx.setActiveMarket(market);
    backoffUntil = 0;
    load(true);
  });

  container.querySelector("#ofTfSel")?.addEventListener("change", (e) => {
    timeframe = e.target.value;
    backoffUntil = 0;
    load(true);
  });

  container.querySelector("#ofRefreshBtn")?.addEventListener("click", () => load(true));

  const onResize = () => {
    if (ctx.isActive() && latestData) {
      drawDeltaCvdCanvas(container.querySelector("#ofDeltaCanvas"), latestData.bars || []);
    }
  };
  const onVisibility = () => {
    if (!document.hidden && ctx.isActive()) load(false);
  };

  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", onVisibility);

  await load(true);
  const timer = setInterval(() => load(false), 15_000);

  return {
    cleanup() {
      clearInterval(timer);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}
