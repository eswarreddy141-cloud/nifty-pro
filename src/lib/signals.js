// ============================================================
// Unified Signal Engine & Trade Plan Generator
// ============================================================

import { roundTo } from "./http.js";

/**
 * Evaluates technical confluence from an indicator bundle.
 * Returns both strict signal (all core rules) and a weighted score (-100..+100).
 */
export function evaluateSignal(bundle, options = {}) {
  const {
    fresh = true,
    assetLabel = "ASSET",
    isOptionUnderlying = false,
    requireVolume = bundle.hasVolume,
    requireGann = true
  } = options;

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
    gann
  } = bundle;

  const checks = {
    fresh,
    emaBullish: ema9 !== null && ema21 !== null && ema50 !== null && ema9 > ema21 && ema21 > ema50,
    emaBearish: ema9 !== null && ema21 !== null && ema50 !== null && ema9 < ema21 && ema21 < ema50,
    rsiBullish: rsi14 !== null && rsi14 > 55,
    rsiBearish: rsi14 !== null && rsi14 < 45,
    rsiOverbought: rsi14 !== null && rsi14 >= 75,
    rsiOversold: rsi14 !== null && rsi14 <= 25,
    vwapBullish: vwap !== null ? price > vwap : false,
    vwapBearish: vwap !== null ? price < vwap : false,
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

  // Weighted directional score (-100 to +100)
  let score = 0;
  if (checks.emaBullish) score += 25;
  else if (checks.emaBearish) score -= 25;

  if (checks.rsiBullish) score += 15;
  else if (checks.rsiBearish) score -= 15;

  if (vwap !== null) {
    if (checks.vwapBullish) score += 15;
    else if (checks.vwapBearish) score -= 15;
  }

  if (checks.supertrendBullish) score += 15;
  else if (checks.supertrendBearish) score -= 15;

  if (checks.macdBullish) score += 10;
  else if (checks.macdBearish) score -= 10;

  if (checks.gannBullish) score += 10;
  else if (checks.gannBearish) score -= 10;

  if (hasVolume && checks.volumeConfirmed) {
    score += score >= 0 ? 10 : -10;
  }

  score = Math.max(-100, Math.min(100, score));
  const confidence = Math.abs(score);

  // Strict confluence (preserves original v1 rule rigor while handling index-no-volume cleanly)
  const vwapOkBull = vwap === null ? !hasVolume : checks.vwapBullish;
  const vwapOkBear = vwap === null ? !hasVolume : checks.vwapBearish;
  const volOk = !requireVolume || !hasVolume || checks.volumeConfirmed;
  const gannOkBull = !requireGann || checks.gannBullish;
  const gannOkBear = !requireGann || checks.gannBearish;

  const strictBullish =
    fresh &&
    checks.emaBullish &&
    checks.rsiBullish &&
    vwapOkBull &&
    volOk &&
    gannOkBull;

  const strictBearish =
    fresh &&
    checks.emaBearish &&
    checks.rsiBearish &&
    vwapOkBear &&
    volOk &&
    gannOkBear;

  let signal = "WAIT";
  let side = null;
  let bias = "NEUTRAL";
  let optionType = null;
  let strength = "WEAK";

  if (strictBullish) {
    signal = isOptionUnderlying ? "BUY CE" : `BUY ${assetLabel}`;
    side = "BUY";
    optionType = isOptionUnderlying ? "CE" : null;
    bias = "BULLISH";
  } else if (strictBearish) {
    signal = isOptionUnderlying ? "BUY PE" : `SELL ${assetLabel}`;
    side = "SELL";
    optionType = isOptionUnderlying ? "PE" : null;
    bias = "BEARISH";
  } else if (score >= 45) {
    bias = "BULLISH_LEAN";
  } else if (score <= -45) {
    bias = "BEARISH_LEAN";
  }

  if (confidence >= 75) strength = "STRONG";
  else if (confidence >= 50) strength = "MODERATE";

  // Build ATR-aware trade plan (falls back to % levels if ATR unavailable)
  const tradePlan = buildTradePlan({
    entryPrice: price,
    side: side || (score >= 0 ? "BUY" : "SELL"),
    atr: atr14,
    isConfirmed: side !== null
  });

  return {
    signal,
    side,
    optionType,
    bias,
    strength,
    score,
    confidence,
    bullish: strictBullish,
    bearish: strictBearish,
    fresh,
    checks,
    tradePlan
  };
}

export function buildTradePlan({ entryPrice, side = "BUY", atr = null, isConfirmed = false }) {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return null;

  const dir = side === "SELL" ? -1 : 1;
  // Prefer ATR-based risk unit if reasonable (0.3% to 5% of price)
  const rawRisk = Number.isFinite(atr) && atr > 0 ? atr * 1.5 : entryPrice * 0.015;
  const minRisk = entryPrice * 0.004;
  const maxRisk = entryPrice * 0.04;
  const risk = Math.max(minRisk, Math.min(maxRisk, rawRisk));

  const stopLoss = entryPrice - dir * risk;
  const target1 = entryPrice + dir * risk * 1.5;
  const target2 = entryPrice + dir * risk * 2.5;
  const target3 = entryPrice + dir * risk * 3.5;

  return {
    side,
    confirmed: isConfirmed,
    method: Number.isFinite(atr) && atr > 0 ? "ATR_1.5x" : "PCT_1.5",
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
  const sl = premium * 0.9;
  const t1 = premium * 1.2;
  const t2 = premium * 1.4;
  const t3 = premium * 1.6;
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
