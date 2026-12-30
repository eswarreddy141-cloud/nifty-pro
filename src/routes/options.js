// ============================================================
// Options Routes: Contracts, Auto-Option, LTP, Full Option Chain
// ============================================================

import { json, apiError, formatDateIST, roundTo, matchCache, putCache } from "../lib/http.js";
import { resolveMarket } from "../config/markets.js";
import {
  getUpstoxLtp,
  getUpstoxOptionContracts,
  getUpstoxOptionChain
} from "../providers/upstox.js";
import { analyzeOptionChain } from "../lib/options.js";
import { buildOptionPremiumPlan } from "../lib/signals.js";

export async function handleOptionRoutes(request, env, url) {
  const { pathname, searchParams } = url;

  // ---- /api/option-contracts ----
  if (pathname === "/api/option-contracts") {
    const market = resolveMarket(searchParams.get("market") || "NIFTY50");
    const instrumentKey = market?.instrumentKey || "NSE_INDEX|Nifty 50";
    const expiry = searchParams.get("expiry") || null;
    const cacheKey = `${url.origin}/api/option-contracts?m=${market?.id || "NIFTY50"}&e=${expiry || "all"}`;
    const cached = await matchCache(cacheKey);
    if (cached) return cached;

    try {
      const contracts = await getUpstoxOptionContracts(env, instrumentKey, expiry);
      const expiries = [...new Set(contracts.map((c) => c.expiry).filter(Boolean))].sort();
      const res = json({
        connected: true,
        statusCode: 200,
        market: market?.id || "NIFTY50",
        instrumentKey,
        expiries,
        count: contracts.length,
        contracts
      }, { cacheSeconds: 1800, request });
      await putCache(cacheKey, res, 1800);
      return res;
    } catch (err) {
      return apiError(err.message, err.status || 502, {
        retryAfterSeconds: err.retryAfterSeconds || null
      }, request);
    }
  }

  // ---- /api/option-ltp ----
  if (pathname === "/api/option-ltp") {
    const instrumentKey = searchParams.get("instrument_key");
    if (!instrumentKey) {
      return apiError("instrument_key is required", 400, {}, request);
    }
    const cacheKey = `${url.origin}/api/option-ltp?k=${encodeURIComponent(instrumentKey)}`;
    const cached = await matchCache(cacheKey);
    if (cached) return cached;

    try {
      const data = await getUpstoxLtp(env, instrumentKey);
      const res = json({
        connected: true,
        statusCode: 200,
        data
      }, { cacheSeconds: 5, request });
      await putCache(cacheKey, res, 5);
      return res;
    } catch (err) {
      return apiError(err.message, err.status || 502, {
        retryAfterSeconds: err.retryAfterSeconds || null
      }, request);
    }
  }

  // ---- /api/auto-option (supports NIFTY/BANKNIFTY/FINNIFTY/MIDCPNIFTY) ----
  if (pathname === "/api/auto-option") {
    const market = resolveMarket(searchParams.get("market") || "NIFTY50");
    if (!market || !market.supportsOptions) {
      return apiError("Selected market does not support options", 400, {}, request);
    }
    const type = (searchParams.get("type") || "CE").toUpperCase();
    if (!["CE", "PE"].includes(type)) {
      return apiError("Type must be CE or PE", 400, {}, request);
    }
    const rawStrike = searchParams.get("strike");
    const requestedStrike = rawStrike && Number(rawStrike) > 0 ? Number(rawStrike) : null;
    const requestedExpiry = searchParams.get("expiry") || null;
    const cacheKey = `${url.origin}/api/auto-option?m=${market.id}&t=${type}&s=${requestedStrike || "atm"}&e=${requestedExpiry || "near"}`;
    const cached = await matchCache(cacheKey);
    if (cached) return cached;

    try {
      const [spotData, allContracts] = await Promise.all([
        getUpstoxLtp(env, market.instrumentKey),
        getUpstoxOptionContracts(env, market.instrumentKey)
      ]);

      const spotQuote = spotData[market.quoteKey] || Object.values(spotData)[0];
      const spot = Number(spotQuote?.last_price);
      if (!Number.isFinite(spot) || spot <= 0) {
        return apiError("Spot price unavailable", 502, {}, request);
      }

      const today = formatDateIST();
      const filtered = allContracts.filter(
        (c) =>
          c.instrument_type === type &&
          c.expiry >= today &&
          Number.isFinite(Number(c.strike_price))
      );

      if (!filtered.length) {
        return apiError("No valid option contracts found", 404, { today }, request);
      }

      const expiries = [...new Set(filtered.map((c) => c.expiry))].sort();
      const targetExpiry =
        requestedExpiry && expiries.includes(requestedExpiry)
          ? requestedExpiry
          : expiries[0];

      const expiryContracts = filtered.filter((c) => c.expiry === targetExpiry);
      const selected = requestedStrike
        ? expiryContracts.find((c) => Number(c.strike_price) === requestedStrike)
        : [...expiryContracts].sort(
            (a, b) => Math.abs(Number(a.strike_price) - spot) - Math.abs(Number(b.strike_price) - spot)
          )[0];

      if (!selected) {
        return apiError("Requested strike not available for this expiry", 404, {
          requestedStrike,
          expiry: targetExpiry
        }, request);
      }

      const optLtpData = await getUpstoxLtp(env, selected.instrument_key);
      const optQuote = Object.values(optLtpData)[0];
      const premium = Number(optQuote?.last_price);
      if (!Number.isFinite(premium) || premium <= 0) {
        return apiError("Option premium unavailable", 502, { selected }, request);
      }

      const lotSize = Number(selected.lot_size || market.defaultLotSize || 1);
      const res = json({
        connected: true,
        market: market.id,
        spot: roundTo(spot, 2),
        optionType: type,
        expiry: selected.expiry,
        availableExpiries: expiries.slice(0, 8),
        strike: Number(selected.strike_price),
        tradingSymbol: selected.trading_symbol,
        instrumentKey: selected.instrument_key,
        lotSize,
        premium: roundTo(premium, 2),
        tradePlan: buildOptionPremiumPlan(premium, lotSize)
      }, { cacheSeconds: 8, request });
      await putCache(cacheKey, res, 8);
      return res;
    } catch (err) {
      return apiError(err.message, err.status || 502, {
        retryAfterSeconds: err.retryAfterSeconds || null
      }, request);
    }
  }

  // ---- /api/option-chain (Full Option Chain + Greeks + PCR + Max Pain!) ----
  if (pathname === "/api/option-chain") {
    const market = resolveMarket(searchParams.get("market") || "NIFTY50");
    if (!market || !market.supportsOptions) {
      return apiError("Selected market does not support option chains", 400, {}, request);
    }
    const strikeWindow = Math.min(25, Math.max(4, Number(searchParams.get("window") || 10)));
    let expiry = searchParams.get("expiry") || null;
    const cacheKey = `${url.origin}/api/option-chain?m=${market.id}&w=${strikeWindow}&e=${expiry || "near"}`;
    const cached = await matchCache(cacheKey);
    if (cached) return cached;

    try {
      const [contracts, spotData] = await Promise.all([
        getUpstoxOptionContracts(env, market.instrumentKey),
        getUpstoxLtp(env, market.instrumentKey)
      ]);
      const today = formatDateIST();
      const expiries = [...new Set(contracts.map((c) => c.expiry).filter((e) => e && e >= today))].sort();
      if (!expiries.length) {
        return apiError("No active option expiries found", 404, {}, request);
      }
      if (!expiry || !expiries.includes(expiry)) {
        expiry = expiries[0];
      }

      const spotQuote = spotData[market.quoteKey] || Object.values(spotData)[0];
      const spot = Number(spotQuote?.last_price || 0);

      const rawChain = await getUpstoxOptionChain(env, market.instrumentKey, expiry);
      const effectiveSpot = spot > 0 ? spot : Number(rawChain[0]?.underlying_spot_price || 0);
      const lotSize = Number(contracts.find((c) => c.expiry === expiry)?.lot_size || market.defaultLotSize || 1);

      const analysis = analyzeOptionChain(rawChain, effectiveSpot, expiry, strikeWindow);
      const res = json({
        connected: true,
        market: market.id,
        name: market.name,
        lotSize,
        availableExpiries: expiries.slice(0, 10),
        ...analysis
      }, { cacheSeconds: 20, request });
      await putCache(cacheKey, res, 20);
      return res;
    } catch (err) {
      return apiError(err.message, err.status || 502, {
        retryAfterSeconds: err.retryAfterSeconds || null
      }, request);
    }
  }

  return null;
}
