// ============================================================
// Option Chain Analytics: Black-Scholes Greeks, PCR, Max Pain
// ============================================================

import { roundTo } from "./http.js";

// Standard Normal PDF
function normPdf(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

// Standard Normal CDF (Abramowitz & Stegun approximation)
function normCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

export function blackScholesPrice(S, K, T, r, sigma, type = "CE") {
  if (S <= 0 || K <= 0 || T <= 0 || sigma <= 0) {
    return type === "CE" ? Math.max(0, S - K) : Math.max(0, K - S);
  }
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  if (type === "CE") {
    return S * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2);
  }
  return K * Math.exp(-r * T) * normCdf(-d2) - S * normCdf(-d1);
}

export function calculateGreeks(S, K, T, sigma, type = "CE", r = 0.065) {
  if (!Number.isFinite(S) || !Number.isFinite(K) || S <= 0 || K <= 0) {
    return { delta: null, gamma: null, theta: null, vega: null };
  }
  const effT = Math.max(T, 1 / (365 * 24)); // minimum 1 hour
  const effSigma = Math.max(sigma || 0.16, 0.01);
  const sqrtT = Math.sqrt(effT);
  const d1 = (Math.log(S / K) + (r + 0.5 * effSigma * effSigma) * effT) / (effSigma * sqrtT);
  const d2 = d1 - effSigma * sqrtT;
  const pdf = normPdf(d1);

  const delta = type === "CE" ? normCdf(d1) : normCdf(d1) - 1;
  const gamma = pdf / (S * effSigma * sqrtT);
  const vega = (S * pdf * sqrtT) / 100; // per 1% IV change
  const thetaAnnual =
    type === "CE"
      ? -(S * pdf * effSigma) / (2 * sqrtT) - r * K * Math.exp(-r * effT) * normCdf(d2)
      : -(S * pdf * effSigma) / (2 * sqrtT) + r * K * Math.exp(-r * effT) * normCdf(-d2);
  const theta = thetaAnnual / 365; // daily theta decay

  return {
    delta: roundTo(delta, 4),
    gamma: roundTo(gamma, 6),
    theta: roundTo(theta, 2),
    vega: roundTo(vega, 2)
  };
}

/**
 * Newton-Raphson / Bisection hybrid Implied Volatility solver.
 */
export function solveImpliedVolatility(marketPrice, S, K, T, type = "CE", r = 0.065) {
  if (!Number.isFinite(marketPrice) || marketPrice <= 0 || S <= 0 || K <= 0 || T <= 0) {
    return null;
  }
  const intrinsic = type === "CE" ? Math.max(0, S - K) : Math.max(0, K - S);
  if (marketPrice < intrinsic * 0.99) return null;

  let low = 0.01;
  let high = 3.0;
  let mid = 0.2;

  for (let i = 0; i < 40; i++) {
    mid = 0.5 * (low + high);
    const price = blackScholesPrice(S, K, T, r, mid, type);
    const diff = price - marketPrice;
    if (Math.abs(diff) < 0.05) break;
    if (diff > 0) high = mid;
    else low = mid;
  }
  return roundTo(mid * 100, 2); // percentage
}

export function daysToExpiryYears(expiryIsoDate, now = new Date()) {
  if (!expiryIsoDate) return 7 / 365;
  // Indian options expire at 15:30 IST = 10:00 UTC
  const expMs = new Date(`${expiryIsoDate}T10:00:00Z`).getTime();
  if (!Number.isFinite(expMs)) return 7 / 365;
  const diffMs = Math.max(expMs - now.getTime(), 3600_000);
  return diffMs / (365 * 86_400_000);
}

/**
 * Classify OI buildup sentiment.
 */
export function classifyOiBuildup(priceChange, oiChange) {
  if (!Number.isFinite(priceChange) || !Number.isFinite(oiChange)) return "NEUTRAL";
  if (oiChange > 0 && priceChange > 0) return "LONG_BUILDUP";
  if (oiChange > 0 && priceChange < 0) return "SHORT_BUILDUP";
  if (oiChange < 0 && priceChange > 0) return "SHORT_COVERING";
  if (oiChange < 0 && priceChange < 0) return "LONG_UNWINDING";
  return "NEUTRAL";
}

/**
 * Calculate Max Pain strike from normalized option chain rows.
 * rows: [{ strike, callOi, putOi }]
 */
export function calculateMaxPain(rows) {
  if (!rows || !rows.length) return null;
  let bestStrike = null;
  let minPain = Infinity;

  for (const candidate of rows) {
    const expiryPrice = candidate.strike;
    let totalPain = 0;
    for (const row of rows) {
      if (row.callOi > 0 && expiryPrice > row.strike) {
        totalPain += (expiryPrice - row.strike) * row.callOi;
      }
      if (row.putOi > 0 && expiryPrice < row.strike) {
        totalPain += (row.strike - expiryPrice) * row.putOi;
      }
    }
    if (totalPain < minPain) {
      minPain = totalPain;
      bestStrike = expiryPrice;
    }
  }
  return bestStrike;
}

/**
 * Summarize full option chain with PCR, Max Pain, ATM strike, and enriched Greeks.
 */
export function analyzeOptionChain(rawChainRows, spotPrice, expiry, strikesAroundAtm = 10) {
  const T = daysToExpiryYears(expiry);
  let totalCallOi = 0;
  let totalPutOi = 0;
  let totalCallVol = 0;
  let totalPutVol = 0;

  const normalized = (rawChainRows || [])
    .filter((r) => Number.isFinite(Number(r.strike_price)))
    .map((r) => {
      const strike = Number(r.strike_price);
      const ce = r.call_options || {};
      const pe = r.put_options || {};
      const ceMd = ce.market_data || {};
      const peMd = pe.market_data || {};
      const ceG = ce.option_greeks || {};
      const peG = pe.option_greeks || {};

      const ceLtp = Number(ceMd.ltp || 0);
      const peLtp = Number(peMd.ltp || 0);
      const ceOi = Number(ceMd.oi || 0);
      const peOi = Number(peMd.oi || 0);
      const cePrevOi = Number(ceMd.prev_oi || ceOi);
      const pePrevOi = Number(peMd.prev_oi || peOi);
      const ceVol = Number(ceMd.volume || 0);
      const peVol = Number(peMd.volume || 0);

      totalCallOi += ceOi;
      totalPutOi += peOi;
      totalCallVol += ceVol;
      totalPutVol += peVol;

      const ceIv = Number(ceG.iv) > 0
        ? Number(ceG.iv)
        : (ceLtp > 0 && spotPrice > 0 ? solveImpliedVolatility(ceLtp, spotPrice, strike, T, "CE") : null);
      const peIv = Number(peG.iv) > 0
        ? Number(peG.iv)
        : (peLtp > 0 && spotPrice > 0 ? solveImpliedVolatility(peLtp, spotPrice, strike, T, "PE") : null);

      const ceCalcG = calculateGreeks(spotPrice, strike, T, (ceIv || 16) / 100, "CE");
      const peCalcG = calculateGreeks(spotPrice, strike, T, (peIv || 16) / 100, "PE");

      return {
        strike,
        call: {
          instrumentKey: ce.instrument_key || null,
          ltp: roundTo(ceLtp, 2),
          oi: ceOi,
          oiChange: ceOi - cePrevOi,
          volume: ceVol,
          bid: Number(ceMd.bid_price || 0),
          ask: Number(ceMd.ask_price || 0),
          iv: ceIv !== null ? roundTo(ceIv, 2) : null,
          delta: Number.isFinite(Number(ceG.delta)) ? roundTo(Number(ceG.delta), 4) : ceCalcG.delta,
          gamma: Number.isFinite(Number(ceG.gamma)) ? roundTo(Number(ceG.gamma), 6) : ceCalcG.gamma,
          theta: Number.isFinite(Number(ceG.theta)) ? roundTo(Number(ceG.theta), 2) : ceCalcG.theta,
          vega: Number.isFinite(Number(ceG.vega)) ? roundTo(Number(ceG.vega), 2) : ceCalcG.vega,
          buildup: classifyOiBuildup(ceLtp - Number(ceMd.close_price || ceLtp), ceOi - cePrevOi),
          moneyness: strike < spotPrice ? "ITM" : strike > spotPrice ? "OTM" : "ATM"
        },
        put: {
          instrumentKey: pe.instrument_key || null,
          ltp: roundTo(peLtp, 2),
          oi: peOi,
          oiChange: peOi - pePrevOi,
          volume: peVol,
          bid: Number(peMd.bid_price || 0),
          ask: Number(peMd.ask_price || 0),
          iv: peIv !== null ? roundTo(peIv, 2) : null,
          delta: Number.isFinite(Number(peG.delta)) ? roundTo(Number(peG.delta), 4) : peCalcG.delta,
          gamma: Number.isFinite(Number(peG.gamma)) ? roundTo(Number(peG.gamma), 6) : peCalcG.gamma,
          theta: Number.isFinite(Number(peG.theta)) ? roundTo(Number(peG.theta), 2) : peCalcG.theta,
          vega: Number.isFinite(Number(peG.vega)) ? roundTo(Number(peG.vega), 2) : peCalcG.vega,
          buildup: classifyOiBuildup(peLtp - Number(peMd.close_price || peLtp), peOi - pePrevOi),
          moneyness: strike > spotPrice ? "ITM" : strike < spotPrice ? "OTM" : "ATM"
        },
        callOi: ceOi,
        putOi: peOi
      };
    })
    .sort((a, b) => a.strike - b.strike);

  // Find ATM strike
  let atmStrike = null;
  let atmIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < normalized.length; i++) {
    const dist = Math.abs(normalized[i].strike - spotPrice);
    if (dist < bestDist) {
      bestDist = dist;
      atmStrike = normalized[i].strike;
      atmIdx = i;
    }
  }

  // Mark exact ATM
  if (normalized[atmIdx]) {
    normalized[atmIdx].isAtm = true;
    normalized[atmIdx].call.moneyness = "ATM";
    normalized[atmIdx].put.moneyness = "ATM";
  }

  const maxPain = calculateMaxPain(normalized);
  const pcrOi = totalCallOi > 0 ? roundTo(totalPutOi / totalCallOi, 3) : null;
  const pcrVolume = totalCallVol > 0 ? roundTo(totalPutVol / totalCallVol, 3) : null;

  // Support / Resistance from highest Put OI / Call OI
  const topCallResistance = [...normalized].sort((a, b) => b.callOi - a.callOi)[0]?.strike ?? null;
  const topPutSupport = [...normalized].sort((a, b) => b.putOi - a.putOi)[0]?.strike ?? null;

  let sentiment = "NEUTRAL";
  if (pcrOi !== null) {
    if (pcrOi >= 1.25) sentiment = "BULLISH";
    else if (pcrOi <= 0.75) sentiment = "BEARISH";
  }

  const start = Math.max(0, atmIdx - strikesAroundAtm);
  const end = Math.min(normalized.length, atmIdx + strikesAroundAtm + 1);
  const windowRows = normalized.slice(start, end);

  return {
    expiry,
    spotPrice: roundTo(spotPrice, 2),
    atmStrike,
    maxPain,
    pcrOi,
    pcrVolume,
    sentiment,
    totalCallOi,
    totalPutOi,
    totalCallVol,
    totalPutVol,
    topCallResistance,
    topPutSupport,
    totalStrikes: normalized.length,
    chain: windowRows
  };
}
