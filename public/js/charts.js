// ============================================================
// Interactive Chart Renderer
// Uses TradingView Lightweight Charts (CDN) when available,
// with a built-in resilient HTML5 Canvas fallback renderer.
// ============================================================

function clearEl(el) {
  if (!el) return;
  el.innerHTML = "";
}

function getSize(el, defaultH = 380) {
  const rect = el.getBoundingClientRect();
  return {
    width: Math.max(280, Math.floor(rect.width || el.clientWidth || 640)),
    height: Math.max(120, Math.floor(rect.height || el.clientHeight || defaultH))
  };
}

/**
 * Render Candlestick + Volume + Overlays (EMA, VWAP, BB, Supertrend, Gann, Swing lines).
 */
export function renderCandlestickChart(container, chartData, overlays = {}, levels = {}) {
  if (!container || !chartData?.candles?.length) return;
  clearEl(container);

  const candles = chartData.candles;
  const LWC = window.LightweightCharts;

  if (LWC && typeof LWC.createChart === "function") {
    try {
      const { width, height } = getSize(container, 410);
      const chart = LWC.createChart(container, {
        width,
        height,
        layout: {
          background: { color: "#0b1120" },
          textColor: "#8ea1be",
          fontSize: 11
        },
        grid: {
          vertLines: { color: "rgba(34, 48, 74, 0.45)" },
          horzLines: { color: "rgba(34, 48, 74, 0.45)" }
        },
        crosshair: { mode: LWC.CrosshairMode?.Normal ?? 0 },
        rightPriceScale: { borderColor: "#22304a" },
        timeScale: { borderColor: "#22304a", timeVisible: true, secondsVisible: false }
      });

      const candleSeries = chart.addCandlestickSeries({
        upColor: "#22c55e",
        downColor: "#ef4444",
        borderUpColor: "#22c55e",
        borderDownColor: "#ef4444",
        wickUpColor: "#22c55e",
        wickDownColor: "#ef4444"
      });

      const lwcCandles = candles.map((c) => ({
        time: Math.floor(c.time / 1000),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close
      }));
      candleSeries.setData(lwcCandles);

      // Volume histogram
      if (candles.some((c) => c.volume > 0)) {
        const volSeries = chart.addHistogramSeries({
          priceFormat: { type: "volume" },
          priceScaleId: "",
          scaleMargins: { top: 0.82, bottom: 0 }
        });
        volSeries.setData(
          candles.map((c) => ({
            time: Math.floor(c.time / 1000),
            value: c.volume,
            color: c.close >= c.open ? "rgba(34,197,94,0.28)" : "rgba(239,68,68,0.28)"
          }))
        );
      }

      const addLine = (arr, color, lineWidth = 1.5, style = 0) => {
        if (!Array.isArray(arr)) return;
        const pts = [];
        for (let i = 0; i < candles.length; i++) {
          const v = Number(arr[i]);
          if (arr[i] !== null && arr[i] !== undefined && Number.isFinite(v)) {
            pts.push({ time: Math.floor(candles[i].time / 1000), value: v });
          }
        }
        if (pts.length > 2) {
          const s = chart.addLineSeries({ color, lineWidth, lineStyle: style, priceLineVisible: false, lastValueVisible: false });
          s.setData(pts);
        }
      };

      if (overlays.ema) {
        addLine(chartData.ema9, "#38bdf8", 1.5);
        addLine(chartData.ema21, "#f59e0b", 1.5);
        addLine(chartData.ema50, "#a78bfa", 1.8);
      }
      if (overlays.vwap) {
        addLine(chartData.vwap, "#eab308", 2, 2);
      }
      if (overlays.bb) {
        addLine(chartData.bbUpper, "rgba(148,163,184,0.55)", 1, 2);
        addLine(chartData.bbLower, "rgba(148,163,184,0.55)", 1, 2);
      }
      if (overlays.supertrend) {
        addLine(chartData.supertrend, "#06b6d4", 2);
      }

      const addPriceLine = (price, title, color, style = 2) => {
        if (!Number.isFinite(Number(price))) return;
        candleSeries.createPriceLine({
          price: Number(price),
          color,
          lineWidth: 1,
          lineStyle: style,
          axisLabelVisible: true,
          title
        });
      };

      if (overlays.gann && levels.gann) {
        addPriceLine(levels.gann.resistance1, "Gann R1", "rgba(239,68,68,0.7)");
        addPriceLine(levels.gann.support1, "Gann S1", "rgba(34,197,94,0.7)");
      }
      if (overlays.swings && levels.swings) {
        addPriceLine(levels.swings.resistance1, "Swing R1", "rgba(251,146,60,0.65)", 1);
        addPriceLine(levels.swings.support1, "Swing S1", "rgba(45,212,191,0.65)", 1);
      }

      chart.timeScale().fitContent();

      const ro = new ResizeObserver(() => {
        const s = getSize(container, 410);
        chart.applyOptions({ width: s.width, height: s.height });
      });
      ro.observe(container);
      return;
    } catch {
      // Fall through to canvas renderer
    }
  }

  // Fallback Canvas Candlestick Chart
  drawCanvasCandles(container, chartData, overlays, levels);
}

function drawCanvasCandles(container, chartData, overlays, levels) {
  const candles = chartData.candles.slice(-100);
  const offset = chartData.candles.length - candles.length;
  const { width, height } = getSize(container, 410);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  container.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  const pad = { top: 20, right: 64, bottom: 26, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  let minP = Infinity;
  let maxP = -Infinity;
  for (const c of candles) {
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
  }
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) return;
  const rangePad = (maxP - minP) * 0.08;
  minP -= rangePad;
  maxP += rangePad;

  const yOf = (p) => pad.top + ((maxP - p) / (maxP - minP)) * plotH;
  const stepX = plotW / Math.max(1, candles.length);

  ctx.fillStyle = "#0b1120";
  ctx.fillRect(0, 0, width, height);

  // Horizontal grid lines
  ctx.strokeStyle = "rgba(34,48,74,0.5)";
  ctx.fillStyle = "#8ea1be";
  ctx.font = "11px monospace";
  for (let i = 0; i <= 5; i++) {
    const p = minP + ((maxP - minP) * i) / 5;
    const y = yOf(p);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
    ctx.fillText(p.toFixed(1), width - pad.right + 5, y + 4);
  }

  // Candles
  const bodyW = Math.max(2, stepX * 0.62);
  candles.forEach((c, idx) => {
    const x = pad.left + idx * stepX + stepX / 2;
    const isUp = c.close >= c.open;
    ctx.strokeStyle = isUp ? "#22c55e" : "#ef4444";
    ctx.fillStyle = isUp ? "#22c55e" : "#ef4444";

    ctx.beginPath();
    ctx.moveTo(x, yOf(c.high));
    ctx.lineTo(x, yOf(c.low));
    ctx.stroke();

    const yOpen = yOf(c.open);
    const yClose = yOf(c.close);
    const top = Math.min(yOpen, yClose);
    const h = Math.max(1, Math.abs(yClose - yOpen));
    ctx.fillRect(x - bodyW / 2, top, bodyW, h);
  });

  const drawOverlay = (arr, color) => {
    if (!Array.isArray(arr)) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < candles.length; i++) {
      const v = arr[offset + i];
      if (v === null || v === undefined || !Number.isFinite(Number(v))) continue;
      const x = pad.left + i * stepX + stepX / 2;
      const y = yOf(Number(v));
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  };

  if (overlays.ema) {
    drawOverlay(chartData.ema9, "#38bdf8");
    drawOverlay(chartData.ema21, "#f59e0b");
    drawOverlay(chartData.ema50, "#a78bfa");
  }
  if (overlays.vwap) drawOverlay(chartData.vwap, "#eab308");
  if (overlays.supertrend) drawOverlay(chartData.supertrend, "#06b6d4");

  if (overlays.gann && levels.gann) {
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "rgba(239,68,68,0.7)";
    ctx.beginPath();
    ctx.moveTo(pad.left, yOf(levels.gann.resistance1));
    ctx.lineTo(width - pad.right, yOf(levels.gann.resistance1));
    ctx.stroke();

    ctx.strokeStyle = "rgba(34,197,94,0.7)";
    ctx.beginPath();
    ctx.moveTo(pad.left, yOf(levels.gann.support1));
    ctx.lineTo(width - pad.right, yOf(levels.gann.support1));
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/**
 * Simple RSI(14) line chart (0 - 100 with 30/50/70 bands).
 */
export function renderRsiChart(container, rsiValues) {
  if (!container || !Array.isArray(rsiValues) || !rsiValues.length) return;
  clearEl(container);
  const { width, height } = getSize(container, 125);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  container.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  const pad = { top: 12, right: 44, bottom: 14, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const yOf = (v) => pad.top + ((100 - v) / 100) * plotH;

  ctx.fillStyle = "#0b1120";
  ctx.fillRect(0, 0, width, height);

  [30, 50, 70].forEach((lvl) => {
    const y = yOf(lvl);
    ctx.setLineDash(lvl === 50 ? [2, 4] : [4, 4]);
    ctx.strokeStyle = lvl === 70 ? "rgba(239,68,68,0.45)" : lvl === 30 ? "rgba(34,197,94,0.45)" : "rgba(148,163,184,0.25)";
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
    ctx.fillStyle = "#617491";
    ctx.font = "10px monospace";
    ctx.fillText(String(lvl), width - pad.right + 6, y + 3);
  });
  ctx.setLineDash([]);

  ctx.strokeStyle = "#a78bfa";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  let started = false;
  const stepX = plotW / Math.max(1, rsiValues.length - 1);
  rsiValues.forEach((v, idx) => {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return;
    const x = pad.left + idx * stepX;
    const y = yOf(Math.max(0, Math.min(100, Number(v))));
    if (!started) {
      ctx.moveTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
  });
  ctx.stroke();

  ctx.fillStyle = "#8ea1be";
  ctx.font = "10px sans-serif";
  ctx.fillText("RSI (14)", pad.left + 4, pad.top + 8);
}

/**
 * Render Equity Curve Area Chart (used in Paper Analytics & Backtester).
 */
export function renderEquityCurve(container, points) {
  if (!container) return;
  clearEl(container);
  if (!Array.isArray(points) || points.length < 2) {
    container.innerHTML = `<div class="empty-state">Not enough data points for equity curve.</div>`;
    return;
  }

  const { width, height } = getSize(container, 230);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  container.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  const pad = { top: 20, right: 68, bottom: 22, left: 12 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const values = points.map((p) => Number(p.equity));
  let minV = Math.min(...values);
  let maxV = Math.max(...values);
  if (maxV === minV) {
    minV *= 0.99;
    maxV *= 1.01;
  }
  const margin = (maxV - minV) * 0.1;
  minV -= margin;
  maxV += margin;

  const xOf = (i) => pad.left + (i / (points.length - 1)) * plotW;
  const yOf = (v) => pad.top + ((maxV - v) / (maxV - minV)) * plotH;

  ctx.fillStyle = "#0b1120";
  ctx.fillRect(0, 0, width, height);

  // Grid
  ctx.strokeStyle = "rgba(34,48,74,0.5)";
  ctx.fillStyle = "#8ea1be";
  ctx.font = "10px monospace";
  for (let i = 0; i <= 4; i++) {
    const v = minV + ((maxV - minV) * i) / 4;
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(width - pad.right, y);
    ctx.stroke();
    ctx.fillText("₹" + Math.round(v).toLocaleString("en-IN"), width - pad.right + 5, y + 3);
  }

  const startVal = values[0];
  const endVal = values[values.length - 1];
  const positive = endVal >= startVal;
  const lineColor = positive ? "#22c55e" : "#ef4444";

  // Gradient fill
  const grad = ctx.createLinearGradient(0, pad.top, 0, height - pad.bottom);
  grad.addColorStop(0, positive ? "rgba(34,197,94,0.28)" : "rgba(239,68,68,0.28)");
  grad.addColorStop(1, "rgba(11,17,32,0)");

  ctx.beginPath();
  ctx.moveTo(xOf(0), yOf(values[0]));
  for (let i = 1; i < values.length; i++) ctx.lineTo(xOf(i), yOf(values[i]));
  ctx.lineTo(xOf(values.length - 1), height - pad.bottom);
  ctx.lineTo(xOf(0), height - pad.bottom);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Line
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(xOf(0), yOf(values[0]));
  for (let i = 1; i < values.length; i++) ctx.lineTo(xOf(i), yOf(values[i]));
  ctx.stroke();

  // Baseline
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = "rgba(148,163,184,0.35)";
  ctx.beginPath();
  ctx.moveTo(pad.left, yOf(startVal));
  ctx.lineTo(width - pad.right, yOf(startVal));
  ctx.stroke();
  ctx.setLineDash([]);
}
