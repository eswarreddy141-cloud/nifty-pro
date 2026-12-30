// ============================================================
// Technical Indicators Engine (Shared & Consistent)
// Canonical candle format:
//   { time: ms, open, high, low, close, volume } sorted ASC
// ============================================================

import { toSessionDate, roundTo } from "./http.js";

export function filterCompletedCandles(candles, intervalMs, nowMs = Date.now()) {
  if (!Array.isArray(candles)) return [];
  if (!intervalMs || intervalMs <= 0) return candles;
  return candles.filter((c) => c.time + intervalMs <= nowMs);
}

export function smaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (!values.length || period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/**
 * Standard SMA-seeded Exponential Moving Average series.
 */
export function emaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (!values.length || period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function ema(values, period) {
  const s = emaSeries(values, period);
  return s.length ? s[s.length - 1] : null;
}

/**
 * Wilder's Smoothed RSI series (consistent across NIFTY, equities, and crypto).
 */
export function rsiSeries(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;

  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = values[i] - values[i - 1];
    gain += Math.max(diff, 0);
    loss += Math.max(-diff, 0);
  }
  gain /= period;
  loss /= period;

  out[period] = calcRsiValue(gain, loss);

  for (let i = period + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(diff, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-diff, 0)) / period;
    out[i] = calcRsiValue(gain, loss);
  }
  return out;
}

function calcRsiValue(avgGain, avgLoss) {
  if (avgGain === 0 && avgLoss === 0) return 50;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function rsi(values, period = 14) {
  const s = rsiSeries(values, period);
  return s.length ? s[s.length - 1] : null;
}

/**
 * MACD (12, 26, 9)
 */
export function macdSeries(values, fast = 12, slow = 26, signalPeriod = 9) {
  const fastEma = emaSeries(values, fast);
  const slowEma = emaSeries(values, slow);
  const macdLine = values.map((_, i) =>
    fastEma[i] !== null && slowEma[i] !== null ? fastEma[i] - slowEma[i] : null
  );

  // Compute signal EMA only over non-null MACD values
  const validStart = macdLine.findIndex((v) => v !== null);
  const signalLine = new Array(values.length).fill(null);
  if (validStart !== -1) {
    const compact = macdLine.slice(validStart);
    const sigCompact = emaSeries(compact, signalPeriod);
    for (let i = 0; i < sigCompact.length; i++) {
      signalLine[validStart + i] = sigCompact[i];
    }
  }

  const histogram = macdLine.map((v, i) =>
    v !== null && signalLine[i] !== null ? v - signalLine[i] : null
  );

  return { macdLine, signalLine, histogram };
}

/**
 * Bollinger Bands (20, 2)
 */
export function bollingerSeries(values, period = 20, stdDevMult = 2) {
  const mid = smaSeries(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  const bandwidth = new Array(values.length).fill(null);

  for (let i = period - 1; i < values.length; i++) {
    const mean = mid[i];
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j] - mean;
      variance += d * d;
    }
    const std = Math.sqrt(variance / period);
    upper[i] = mean + stdDevMult * std;
    lower[i] = mean - stdDevMult * std;
    bandwidth[i] = mean > 0 ? ((upper[i] - lower[i]) / mean) * 100 : null;
  }

  return { upper, middle: mid, lower, bandwidth };
}

/**
 * Average True Range (ATR) using Wilder smoothing
 */
export function atrSeries(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length <= period) return out;

  const tr = new Array(candles.length).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    tr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - prevClose),
      Math.abs(candles[i].low - prevClose)
    );
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let prev = sum / period;
  out[period] = prev;

  for (let i = period + 1; i < candles.length; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

/**
 * Supertrend indicator
 */
export function supertrendSeries(candles, period = 10, multiplier = 3) {
  const atr = atrSeries(candles, period);
  const value = new Array(candles.length).fill(null);
  const direction = new Array(candles.length).fill(null); // 1 = bullish, -1 = bearish

  let prevUpper = null;
  let prevLower = null;
  let prevDir = 1;

  for (let i = period; i < candles.length; i++) {
    if (atr[i] === null) continue;
    const hl2 = (candles[i].high + candles[i].low) / 2;
    let basicUpper = hl2 + multiplier * atr[i];
    let basicLower = hl2 - multiplier * atr[i];

    const finalUpper =
      prevUpper === null || basicUpper < prevUpper || candles[i - 1].close > prevUpper
        ? basicUpper
        : prevUpper;
    const finalLower =
      prevLower === null || basicLower > prevLower || candles[i - 1].close < prevLower
        ? basicLower
        : prevLower;

    let dir = prevDir;
    if (prevDir === -1 && candles[i].close > finalUpper) dir = 1;
    else if (prevDir === 1 && candles[i].close < finalLower) dir = -1;

    value[i] = dir === 1 ? finalLower : finalUpper;
    direction[i] = dir;

    prevUpper = finalUpper;
    prevLower = finalLower;
    prevDir = dir;
  }

  return { value, direction };
}

/**
 * Session-anchored VWAP series (resets at each IST or UTC day boundary)
 */
export function vwapSeries(candles, sessionType = "IST") {
  const out = new Array(candles.length).fill(null);
  let currentDate = null;
  let totalPV = 0;
  let totalVol = 0;

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const dateKey = toSessionDate(c.time, sessionType);
    if (dateKey !== currentDate) {
      currentDate = dateKey;
      totalPV = 0;
      totalVol = 0;
    }
    const tp = (c.high + c.low + c.close) / 3;
    const vol = Number(c.volume) || 0;
    totalPV += tp * vol;
    totalVol += vol;
    out[i] = totalVol > 0 ? totalPV / totalVol : null;
  }
  return out;
}

/**
 * Gann Square-of-9 levels.
 * Supports:
 *  - "classic": (sqrt(price) +/- 0.25/0.5/1.0)^2 (works well on NIFTY/index range)
 *  - "scaled":  uses ATR-aware step when price is very large (BTC) or small (DOGE)
 */
export function calculateGannLevels(referencePrice, mode = "classic", atrValue = null) {
  if (!Number.isFinite(referencePrice) || referencePrice <= 0) return null;

  const root = Math.sqrt(referencePrice);
  let step = 0.25;

  if (mode === "scaled") {
    if (Number.isFinite(atrValue) && atrValue > 0) {
      // Map ~0.6 * ATR into sqrt-space step for scale-invariant levels
      const targetMove = atrValue * 0.6;
      step = Math.max(0.001, Math.sqrt(referencePrice + targetMove) - root);
    } else {
      // Fallback: ~0.25% move in sqrt space
      step = Math.max(0.001, Math.sqrt(referencePrice * 1.0025) - root);
    }
  }

  return {
    mode,
    referencePrice: roundTo(referencePrice, 4),
    step: roundTo(step, 5),
    resistance1: roundTo(Math.pow(root + step, 2), 4),
    resistance2: roundTo(Math.pow(root + step * 2, 2), 4),
    resistance3: roundTo(Math.pow(root + step * 3, 2), 4),
    support1: roundTo(Math.pow(Math.max(0.0001, root - step), 2), 4),
    support2: roundTo(Math.pow(Math.max(0.0001, root - step * 2), 2), 4),
    support3: roundTo(Math.pow(Math.max(0.0001, root - step * 3), 2), 4)
  };
}

/**
 * Pivot Swing High/Low Support & Resistance Levels
 */
export function calculateSwingLevels(candles, lookback = 2) {
  const valid = (candles || []).filter(
    (c) => Number.isFinite(c.high) && Number.isFinite(c.low) && Number.isFinite(c.close)
  );
  if (valid.length < lookback * 2 + 1) {
    return {
      lastPrice: valid.length ? valid[valid.length - 1].close : null,
      resistance1: null,
      resistance2: null,
      resistance3: null,
      support1: null,
      support2: null,
      support3: null,
      swingHighs: [],
      swingLows: [],
      message: "Not enough candles"
    };
  }

  const lastPrice = valid[valid.length - 1].close;
  const swingHighs = [];
  const swingLows = [];

  for (let i = lookback; i < valid.length - lookback; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (valid[i].high <= valid[i - j].high || valid[i].high <= valid[i + j].high) {
        isHigh = false;
      }
      if (valid[i].low >= valid[i - j].low || valid[i].low >= valid[i + j].low) {
        isLow = false;
      }
    }
    if (isHigh) swingHighs.push({ time: valid[i].time, price: valid[i].high });
    if (isLow) swingLows.push({ time: valid[i].time, price: valid[i].low });
  }

  const resistances = [...new Set(swingHighs.map((s) => s.price).filter((p) => p > lastPrice))]
    .sort((a, b) => a - b);
  const supports = [...new Set(swingLows.map((s) => s.price).filter((p) => p < lastPrice))]
    .sort((a, b) => b - a);

  return {
    lastPrice: roundTo(lastPrice, 4),
    resistance1: resistances[0] ?? null,
    resistance2: resistances[1] ?? null,
    resistance3: resistances[2] ?? null,
    support1: supports[0] ?? null,
    support2: supports[1] ?? null,
    support3: supports[2] ?? null,
    swingHighs: swingHighs.slice(-10),
    swingLows: swingLows.slice(-10),
    message: "Confirmed swing levels"
  };
}

/**
 * Classic Daily Floor Pivot Points (P, R1-R3, S1-S3) computed from the
 * previous session's High, Low, and Close (matches TradingView / Upstox charts).
 */
export function calculatePivotPoints(candles, sessionType = "IST") {
  if (!Array.isArray(candles) || candles.length < 10) return null;

  const byDate = new Map();
  for (const c of candles) {
    const dk = toSessionDate(c.time, sessionType);
    let bucket = byDate.get(dk);
    if (!bucket) {
      bucket = { high: c.high, low: c.low, close: c.close, count: 1 };
      byDate.set(dk, bucket);
    } else {
      if (c.high > bucket.high) bucket.high = c.high;
      if (c.low < bucket.low) bucket.low = c.low;
      bucket.close = c.close;
      bucket.count += 1;
    }
  }

  const dates = Array.from(byDate.keys()).sort();
  // Use previous completed session if >= 2 dates exist, else current session's range
  const prevDate = dates.length >= 2 ? dates[dates.length - 2] : dates[dates.length - 1];
  const prev = byDate.get(prevDate);
  if (!prev) return null;

  const p = (prev.high + prev.low + prev.close) / 3;
  const r1 = 2 * p - prev.low;
  const s1 = 2 * p - prev.high;
  const r2 = p + (prev.high - prev.low);
  const s2 = p - (prev.high - prev.low);
  const r3 = prev.high + 2 * (p - prev.low);
  const s3 = prev.low - 2 * (prev.high - p);

  return {
    sessionDate: prevDate,
    pivot: roundTo(p, 2),
    r1: roundTo(r1, 2),
    r2: roundTo(r2, 2),
    r3: roundTo(r3, 2),
    s1: roundTo(s1, 2),
    s2: roundTo(s2, 2),
    s3: roundTo(s3, 2)
  };
}

/**
 * Compute full indicator bundle from sorted ascending candles.
 */
export function computeIndicatorBundle(candles, options = {}) {
  const { sessionType = "IST", gannStepMode = "scaled" } = options;
  const closes = candles.map((c) => c.close);
  const lastIdx = candles.length - 1;
  const latest = candles[lastIdx];
  const prev = candles[lastIdx - 1] || latest;

  const ema9Arr = emaSeries(closes, 9);
  const ema21Arr = emaSeries(closes, 21);
  const ema50Arr = emaSeries(closes, 50);
  const rsiArr = rsiSeries(closes, 14);
  const vwapArr = vwapSeries(candles, sessionType);
  const atrArr = atrSeries(candles, 14);
  const macd = macdSeries(closes, 12, 26, 9);
  const bb = bollingerSeries(closes, 20, 2);
  const st = supertrendSeries(candles, 10, 3);

  const prevFive = candles.slice(Math.max(0, lastIdx - 5), lastIdx);
  const avgVol = prevFive.length
    ? prevFive.reduce((sum, c) => sum + (Number(c.volume) || 0), 0) / prevFive.length
    : 0;
  const hasVolume = candles.some((c) => Number(c.volume) > 0);
  const volumeConfirmed = hasVolume ? avgVol > 0 && latest.volume >= avgVol : false;

  const atrVal = atrArr[lastIdx];
  const gann = calculateGannLevels(prev.close, gannStepMode, atrVal);
  const swings = calculateSwingLevels(candles, 2);
  const pivots = calculatePivotPoints(candles, sessionType);

  return {
    latest,
    previous: prev,
    price: latest.close,
    ema9: ema9Arr[lastIdx],
    ema21: ema21Arr[lastIdx],
    ema50: ema50Arr[lastIdx],
    rsi14: rsiArr[lastIdx],
    vwap: vwapArr[lastIdx],
    vwapDate: toSessionDate(latest.time, sessionType),
    atr14: atrVal,
    macd: {
      line: macd.macdLine[lastIdx],
      signal: macd.signalLine[lastIdx],
      histogram: macd.histogram[lastIdx]
    },
    bollinger: {
      upper: bb.upper[lastIdx],
      middle: bb.middle[lastIdx],
      lower: bb.lower[lastIdx],
      bandwidth: bb.bandwidth[lastIdx]
    },
    supertrend: {
      value: st.value[lastIdx],
      direction: st.direction[lastIdx] === 1 ? "BULLISH" : st.direction[lastIdx] === -1 ? "BEARISH" : "NEUTRAL",
      dirNum: st.direction[lastIdx]
    },
    volume: latest.volume,
    averageVolume: avgVol,
    hasVolume,
    volumeConfirmed,
    gann,
    swings,
    pivots,
    series: {
      ema9: ema9Arr,
      ema21: ema21Arr,
      ema50: ema50Arr,
      rsi14: rsiArr,
      vwap: vwapArr,
      atr14: atrArr,
      macd,
      bollinger: bb,
      supertrend: st
    }
  };
}
