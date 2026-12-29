// ============================================================
// CoinDCX Public Market Data Client (BTC, ETH, SOL, XRP, DOGE)
// ============================================================

import { fetchWithTimeout } from "../lib/http.js";
import { resolveTimeframe } from "../config/markets.js";

const COINDCX_PUBLIC = "https://public.coindcx.com";
const COINDCX_API = "https://api.coindcx.com";

export function normalizeCoindcxCandles(rawCandles) {
  if (!Array.isArray(rawCandles)) return [];
  return rawCandles
    .map((c) => {
      const time = Number(c.time);
      const open = Number(c.open);
      const high = Number(c.high);
      const low = Number(c.low);
      const close = Number(c.close);
      const volume = Number(c.volume);
      if (
        !Number.isFinite(time) ||
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close) ||
        !Number.isFinite(volume) ||
        time <= 0 ||
        open <= 0 ||
        close <= 0 ||
        volume < 0
      ) {
        return null;
      }
      return {
        time,
        isoTime: new Date(time).toISOString(),
        open,
        high: Math.max(high, open, close),
        low: Math.min(low, open, close),
        close,
        volume
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.time - b.time);
}

export async function getCoindcxCandles(pair = "I-BTC_INR", timeframe = "5m", limit = 250) {
  const tf = resolveTimeframe(timeframe);
  const url = new URL(`${COINDCX_PUBLIC}/market_data/candles/`);
  url.searchParams.set("pair", pair);
  url.searchParams.set("interval", tf.coindcxInterval);
  url.searchParams.set("limit", String(Math.min(1000, Math.max(60, limit))));

  const res = await fetchWithTimeout(url.toString(), {
    headers: { Accept: "application/json" }
  }, 10000);

  if (!res.ok) {
    const err = new Error(`CoinDCX API error (${res.status})`);
    err.status = res.status;
    throw err;
  }

  const raw = await res.json();
  if (!Array.isArray(raw)) {
    throw new Error("Invalid CoinDCX candle response");
  }

  const candles = normalizeCoindcxCandles(raw);
  return {
    pair,
    timeframe: tf.id,
    intervalMs: tf.ms,
    candles
  };
}

export async function getCoindcxTickers() {
  const res = await fetchWithTimeout(`${COINDCX_API}/exchange/ticker`, {
    headers: { Accept: "application/json" }
  }, 10000);
  if (!res.ok) {
    const err = new Error(`CoinDCX ticker HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function getCoindcxPairLtp(pair = "I-BTC_INR") {
  // CoinDCX pair format I-BTC_INR maps to ticker market BTCINR
  const marketSymbol = String(pair).replace(/^I-/, "").replace(/_/g, "").toUpperCase();
  const tickers = await getCoindcxTickers();
  const found = tickers.find((t) => String(t.market || "").toUpperCase() === marketSymbol);
  if (!found) {
    throw new Error(`Ticker not found for ${pair}`);
  }
  return {
    pair,
    market: found.market,
    price: Number(found.last_price),
    bid: Number(found.bid),
    ask: Number(found.ask),
    high24h: Number(found.high),
    low24h: Number(found.low),
    volume24h: Number(found.volume),
    change24hPct: Number(found.change_24_hour),
    timestamp: Number(found.timestamp) * 1000
  };
}
