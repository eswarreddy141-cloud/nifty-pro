// ============================================================
// Unified Signal Engine & Trade Plan Generator
// Supports 3 practical intraday modes:
//   - "fast"     : Quick scalp / reversal entries (catches moves early)
//   - "balanced" : Default practical confluence (reliable + actionable)
//   - "strict"   : High-confluence A+ setups only
// ============================================================

import { roundTo } from "./http.js";

/**
 * Evaluates technical confluence from an indicator bundle.
 * Returns actionable signal, score (-100..+100), plain-English reason, and trade plan.
 */
export function evaluateSignal(bundle, options = {}) {
  const {
    fresh = true,
    assetLabel = "ASSET",
    isOptionUnderlying = false,
    mode = "balanced",
    requireVolume = bundle.hasVolume,
    requireGann = false
  } = options;

  const signalMode = ["fast", "balanced", "strict"].includes(String(mode).toLowerCase())
    ? String(mode).toLowerCase()
    : "balanced";

  const {
    price,
    ema9,
    ema21,
    ema50,
    rsi14,
    vwap,
    atr14,
    macd,
    bollinger,
    supertrend,
    volumeConfirmed,
    hasVolume,
    gann,
    pivots
  } = bundle;

  const priceAboveEma9 = ema9 !== null && price > ema9;
  const priceBelowEma9 = ema9 !== null && price < ema9;
  const priceAboveEma21 = ema21 !== null && price > ema21;
  const priceBelowEma21 = ema21 !== null && price < ema21;
  const ema9Above21 = ema9 !== null && ema21 !== null && ema9 > ema21;
  const ema9Below21 = ema9 !== null && ema21 !== null && ema9 < ema21;

  const checks = {
    fresh,
    priceAboveEma9,
    priceBelowEma9,
    priceAboveEma21,
    priceBelowEma21,
    emaCrossBull: ema9Above21,
    emaCrossBear: ema9Below21,
    emaBullish: ema9 !== null && ema21 !== null && ema50 !== null && ema9 > ema21 && ema21 > ema50,
    emaBearish: ema9 !== null && ema21 !== null && ema50 !== null && ema9 < ema21 && ema21 < ema50,
    rsiBullish: rsi14 !== null && rsi14 > 53,
    rsiBearish: rsi14 !== null && rsi14 < 47,
    rsiStrongBull: rsi14 !== null && rsi14 > 58,
    rsiStrongBear: rsi14 !== null && rsi14 < 42,
    rsiOverbought: rsi14 !== null && rsi14 >= 75,
    rsiOversold: rsi14 !== null && rsi14 <= 25,
    vwapBullish: vwap !== null ? price > vwap : false,
    vwapBearish: vwap !== null ? price < vwap : false,
    pivotBullish: pivots?.pivot ? price > pivots.pivot : false,
    pivotBearish: pivots?.pivot ? price < pivots.pivot : false,
    macdBullish: macd?.histogram !== null && macd?.histogram > 0,
    macdBearish: macd?.histogram !== null && macd?.histogram < 0,
    supertrendBullish: supertrend?.dirNum === 1,
    supertrendBearish: supertrend?.dirNum === -1,
    volumeConfirmed: Boolean(volumeConfirmed),
    gannBullish: Boolean(gann && price > gann.resistance1),
    gannBearish: Boolean(gann && price < gann.support1),
    bbUpperBreak: bollinger?.upper !== null && price > bollinger.upper,
    bbLowerBreak: bollinger?.lower !== null && price < bollinger.lower
  };

  // Weighted directional score (-100 to +100) — responsive to real intraday moves!
  let score = 0;

  // 1. Price vs short EMAs (reacts fast to opening rallies & reversals!)
  if (priceAboveEma9 && priceAboveEma21) score += 20;
  else if (priceBelowEma9 && priceBelowEma21) score -= 20;
  else if (priceAboveEma9) score += 10;
  else if (priceBelowEma9) score -= 10;

  // 2. Full EMA 9/21/50 stack bonus
  if (checks.emaBullish) score += 15;
  else if (checks.emaBearish) score -= 15;
  else if (ema9Above21) score += 8;
  else if (ema9Below21) score -= 8;

  // 3. RSI Momentum
  if (checks.rsiStrongBull) score += 15;
  else if (checks.rsiBullish) score += 10;
  else if (checks.rsiStrongBear) score -= 15;
  else if (checks.rsiBearish) score -= 10;

  // 4. Supertrend (10, 3)
  if (checks.supertrendBullish) score += 15;
  else if (checks.supertrendBearish) score -= 15;

  // 5. MACD Histogram
  if (checks.macdBullish) score += 10;
  else if (checks.macdBearish) score -= 10;

  // 6. VWAP (when instrument has volume) or Daily Pivot P fallback
  if (vwap !== null) {
    if (checks.vwapBullish) score += 15;
    else if (checks.vwapBearish) score -= 15;
  } else if (pivots?.pivot) {
    if (checks.pivotBullish) score += 15;
    else if (checks.pivotBearish) score -= 15;
  }

  // 7. Volume confirmation bonus (when available)
  if (hasVolume && checks.volumeConfirmed) {
    score += score >= 0 ? 10 : -10;
  } else if (pivots?.r1 && price > pivots.r1) {
    score += 10;
  } else if (pivots?.s1 && price < pivots.s1) {
    score -= 10;
  }

  score = Math.max(-100, Math.min(100, score));
  const confidence = Math.abs(score);

  // Determine actionable entry per selected mode
  let isBull = false;
  let isBear = false;

  if (fresh) {
    if (signalMode === "fast") {
      // Scalp / Fast mode: catches early rallies & sharp reversals
      const fastBullSupport = [checks.emaCrossBull, checks.supertrendBullish, checks.macdBullish, checks.vwapBullish || checks.pivotBullish].filter(Boolean).length;
      const fastBearSupport = [checks.emaCrossBear, checks.supertrendBearish, checks.macdBearish, checks.vwapBearish || checks.pivotBearish].filter(Boolean).length;
      isBull = priceAboveEma9 && rsi14 !== null && rsi14 > 50 && fastBullSupport >= 2 && score >= 25;
      isBear = priceBelowEma9 && rsi14 !== null && rsi14 < 50 && fastBearSupport >= 2 && score <= -25;
    } else if (signalMode === "strict") {
      // Strict mode: full trend alignment + momentum + key level (+ volume when available)
      const vwapOkBull = vwap === null ? checks.pivotBullish : checks.vwapBullish;
      const vwapOkBear = vwap === null ? checks.pivotBearish : checks.vwapBearish;
      const volOk = !requireVolume || !hasVolume || checks.volumeConfirmed;
      const gannOkBull = !requireGann || checks.gannBullish;
      const gannOkBear = !requireGann || checks.gannBearish;
      isBull = checks.emaBullish && rsi14 > 55 && vwapOkBull && checks.supertrendBullish && volOk && gannOkBull;
      isBear = checks.emaBearish && rsi14 < 45 && vwapOkBear && checks.supertrendBearish && volOk && gannOkBear;
    } else {
      // Balanced (DEFAULT): real-world intraday confluence (score >= 45 or <= -45)
      isBull = score >= 45 && (priceAboveEma21 || checks.supertrendBullish);
      isBear = score <= -45 && (priceBelowEma21 || checks.supertrendBearish);
    }
  }

  let signal = "WAIT";
  let side = null;
  let bias = "NEUTRAL";
  let optionType = null;
  let strength = "WEAK";

  if (isBull) {
    signal = isOptionUnderlying ? "BUY CE" : `BUY ${assetLabel}`;
    side = "BUY";
    optionType = isOptionUnderlying ? "CE" : null;
    bias = "BULLISH";
  } else if (isBear) {
    signal = isOptionUnderlying ? "BUY PE" : `SELL ${assetLabel}`;
    side = "SELL";
    optionType = isOptionUnderlying ? "PE" : null;
    bias = "BEARISH";
  } else if (score >= 25) {
    bias = "BULLISH_LEAN";
  } else if (score <= -25) {
    bias = "BEARISH_LEAN";
  }

  if (confidence >= 70) strength = "STRONG";
  else if (confidence >= 45) strength = "MODERATE";

  // Build plain-English summary reason so trader immediately knows why!
  const bullReasons = [];
  const bearReasons = [];
  if (priceAboveEma9 && priceAboveEma21) bullReasons.push("Price > EMA 9/21");
  else if (priceBelowEma9 && priceBelowEma21) bearReasons.push("Price < EMA 9/21");
  if (checks.rsiBullish) bullReasons.push(`RSI ${roundTo(rsi14, 0)}▲`);
  else if (checks.rsiBearish) bearReasons.push(`RSI ${roundTo(rsi14, 0)}▼`);
  if (checks.supertrendBullish) bullReasons.push("Supertrend ▲");
  else if (checks.supertrendBearish) bearReasons.push("Supertrend ▼");
  if (checks.macdBullish) bullReasons.push("MACD ▲");
  else if (checks.macdBearish) bearReasons.push("MACD ▼");
  if (vwap !== null) {
    if (checks.vwapBullish) bullReasons.push("Above VWAP");
    else if (checks.vwapBearish) bearReasons.push("Below VWAP");
  } else if (pivots?.pivot) {
    if (checks.pivotBullish) bullReasons.push("Above Pivot P");
    else if (checks.pivotBearish) bearReasons.push("Below Pivot P");
  }
  if (hasVolume && checks.volumeConfirmed) {
    (score >= 0 ? bullReasons : bearReasons).push("High Vol");
  }

  let reason = "";
  if (!fresh) {
    reason = "Market is closed or candle data is stale.";
  } else if (isBull) {
    reason = `${bullReasons.join(", ")}`;
  } else if (isBear) {
    reason = `${bearReasons.join(", ")}`;
  } else if (bullReasons.length > bearReasons.length) {
    reason = `Mixed / leaning bullish (${bullReasons.join(", ")}) — switch to Fast mode for earlier entries.`;
  } else if (bearReasons.length > bullReasons.length) {
    reason = `Mixed / leaning bearish (${bearReasons.join(", ")}) — switch to Fast mode for earlier entries.`;
  } else {
    reason = "Sideways / conflicting signals. Waiting for clearer momentum.";
  }

  const tradePlan = buildTradePlan({
    entryPrice: price,
    side: side || (score >= 0 ? "BUY" : "SELL"),
    atr: atr14,
    isConfirmed: side !== null
  });

  return {
    mode: signalMode,
    signal,
    side,
    optionType,
    bias,
    strength,
    score,
    confidence,
    bullish: isBull,
    bearish: isBear,
    fresh,
    reason,
    bullReasons,
    bearReasons,
    checks,
    tradePlan
  };
}

export function buildTradePlan({ entryPrice, side = "BUY", atr = null, isConfirmed = false }) {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return null;

  const dir = side === "SELL" ? -1 : 1;
  // Tighter, practical intraday ATR stop (1.2x ATR bounded between 0.25% and 3.5%)
  const rawRisk = Number.isFinite(atr) && atr > 0 ? atr * 1.2 : entryPrice * 0.006;
  const minRisk = entryPrice * 0.0025;
  const maxRisk = entryPrice * 0.035;
  const risk = Math.max(minRisk, Math.min(maxRisk, rawRisk));

  const stopLoss = entryPrice - dir * risk;
  const target1 = entryPrice + dir * risk * 1.5;
  const target2 = entryPrice + dir * risk * 2.5;
  const target3 = entryPrice + dir * risk * 3.5;

  return {
    side,
    confirmed: isConfirmed,
    method: Number.isFinite(atr) && atr > 0 ? "ATR_1.2x" : "PCT_0.6",
    entryPrice: roundTo(entryPrice, 4),
    stopLoss: roundTo(stopLoss, 4),
    target1: roundTo(target1, 4),
    target2: roundTo(target2, 4),
    target3: roundTo(target3, 4),
    riskAmount: roundTo(risk, 4),
    riskPct: roundTo((risk / entryPrice) * 100, 2),
    riskRewardT1: 1.5,
    riskRewardT2: 2.5,
    riskRewardT3: 3.5
  };
}

export function buildOptionPremiumPlan(premium, lotSize = 1) {
  if (!Number.isFinite(premium) || premium <= 0) return null;
  const sl = premium * 0.88; // -12% SL gives breathing room vs noise
  const t1 = premium * 1.18;
  const t2 = premium * 1.35;
  const t3 = premium * 1.55;
  return {
    entryPrice: roundTo(premium, 2),
    stopLoss: roundTo(sl, 2),
    target1: roundTo(t1, 2),
    target2: roundTo(t2, 2),
    target3: roundTo(t3, 2),
    lotSize,
    capitalPerLot: roundTo(premium * lotSize, 2),
    riskPerLot: roundTo((premium - sl) * lotSize, 2),
    rewardT1PerLot: roundTo((t1 - premium) * lotSize, 2)
  };
}
