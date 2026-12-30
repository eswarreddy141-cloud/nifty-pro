// ============================================================
// Market Registry: Indian Indices, Equities, and Crypto Pairs
// ============================================================

export const MARKETS = {
  // ---- Indian Indices (Upstox) ----
  NIFTY50: {
    id: "NIFTY50",
    name: "NIFTY 50",
    shortName: "NIFTY",
    provider: "upstox",
    assetClass: "index",
    instrumentKey: "NSE_INDEX|Nifty 50",
    quoteKey: "NSE_INDEX:Nifty 50",
    futuresQuery: "NIFTY",
    supportsOptions: true,
    supportsFutures: true,
    currency: "INR",
    defaultLotSize: 75,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  BANKNIFTY: {
    id: "BANKNIFTY",
    name: "BANK NIFTY",
    shortName: "BANKNIFTY",
    provider: "upstox",
    assetClass: "index",
    instrumentKey: "NSE_INDEX|Nifty Bank",
    quoteKey: "NSE_INDEX:Nifty Bank",
    futuresQuery: "BANKNIFTY",
    supportsOptions: true,
    supportsFutures: true,
    currency: "INR",
    defaultLotSize: 30,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  FINNIFTY: {
    id: "FINNIFTY",
    name: "FIN NIFTY",
    shortName: "FINNIFTY",
    provider: "upstox",
    assetClass: "index",
    instrumentKey: "NSE_INDEX|Nifty Fin Service",
    quoteKey: "NSE_INDEX:Nifty Fin Service",
    futuresQuery: "FINNIFTY",
    supportsOptions: true,
    supportsFutures: true,
    currency: "INR",
    defaultLotSize: 65,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  MIDCPNIFTY: {
    id: "MIDCPNIFTY",
    name: "MIDCAP NIFTY",
    shortName: "MIDCPNIFTY",
    provider: "upstox",
    assetClass: "index",
    instrumentKey: "NSE_INDEX|NIFTY MID SELECT",
    quoteKey: "NSE_INDEX:NIFTY MID SELECT",
    futuresQuery: "MIDCPNIFTY",
    supportsOptions: true,
    supportsFutures: true,
    currency: "INR",
    defaultLotSize: 120,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  SENSEX: {
    id: "SENSEX",
    name: "BSE SENSEX",
    shortName: "SENSEX",
    provider: "upstox",
    assetClass: "index",
    instrumentKey: "BSE_INDEX|SENSEX",
    quoteKey: "BSE_INDEX:SENSEX",
    supportsOptions: true,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 20,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },

  // ---- Top Indian Equities (Upstox) ----
  RELIANCE: {
    id: "RELIANCE",
    name: "Reliance Industries",
    shortName: "RELIANCE",
    provider: "upstox",
    assetClass: "equity",
    instrumentKey: "NSE_EQ|INE002A01018",
    quoteKey: "NSE_EQ:RELIANCE",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  TCS: {
    id: "TCS",
    name: "Tata Consultancy Services",
    shortName: "TCS",
    provider: "upstox",
    assetClass: "equity",
    instrumentKey: "NSE_EQ|INE467B01029",
    quoteKey: "NSE_EQ:TCS",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  HDFCBANK: {
    id: "HDFCBANK",
    name: "HDFC Bank",
    shortName: "HDFCBANK",
    provider: "upstox",
    assetClass: "equity",
    instrumentKey: "NSE_EQ|INE040A01034",
    quoteKey: "NSE_EQ:HDFCBANK",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  INFY: {
    id: "INFY",
    name: "Infosys",
    shortName: "INFY",
    provider: "upstox",
    assetClass: "equity",
    instrumentKey: "NSE_EQ|INE009A01021",
    quoteKey: "NSE_EQ:INFY",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  ICICIBANK: {
    id: "ICICIBANK",
    name: "ICICI Bank",
    shortName: "ICICIBANK",
    provider: "upstox",
    assetClass: "equity",
    instrumentKey: "NSE_EQ|INE090A01021",
    quoteKey: "NSE_EQ:ICICIBANK",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  SBIN: {
    id: "SBIN",
    name: "State Bank of India",
    shortName: "SBIN",
    provider: "upstox",
    assetClass: "equity",
    instrumentKey: "NSE_EQ|INE062A01020",
    quoteKey: "NSE_EQ:SBIN",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.05,
    sessionType: "IST",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },

  // ---- Crypto Pairs (CoinDCX Public API) ----
  BTCINR: {
    id: "BTCINR",
    name: "Bitcoin / INR",
    shortName: "BTC",
    provider: "coindcx",
    assetClass: "crypto",
    pair: "I-BTC_INR",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 1,
    sessionType: "UTC",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  ETHINR: {
    id: "ETHINR",
    name: "Ethereum / INR",
    shortName: "ETH",
    provider: "coindcx",
    assetClass: "crypto",
    pair: "I-ETH_INR",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.1,
    sessionType: "UTC",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  SOLINR: {
    id: "SOLINR",
    name: "Solana / INR",
    shortName: "SOL",
    provider: "coindcx",
    assetClass: "crypto",
    pair: "I-SOL_INR",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.01,
    sessionType: "UTC",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  XRPINR: {
    id: "XRPINR",
    name: "XRP / INR",
    shortName: "XRP",
    provider: "coindcx",
    assetClass: "crypto",
    pair: "I-XRP_INR",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.01,
    sessionType: "UTC",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  },
  DOGEINR: {
    id: "DOGEINR",
    name: "Dogecoin / INR",
    shortName: "DOGE",
    provider: "coindcx",
    assetClass: "crypto",
    pair: "I-DOGE_INR",
    supportsOptions: false,
    supportsFutures: false,
    currency: "INR",
    defaultLotSize: 1,
    tickSize: 0.001,
    sessionType: "UTC",
    defaultTimeframe: "5m",
    gannStepMode: "scaled"
  }
};

export const TIMEFRAMES = {
  "1m":  { id: "1m",  label: "1 Minute",   ms: 60_000,      upstoxUnit: "minutes", upstoxInterval: 1,  coindcxInterval: "1m",  lookbackDays: 3 },
  "5m":  { id: "5m",  label: "5 Minutes",  ms: 300_000,     upstoxUnit: "minutes", upstoxInterval: 5,  coindcxInterval: "5m",  lookbackDays: 7 },
  "15m": { id: "15m", label: "15 Minutes", ms: 900_000,     upstoxUnit: "minutes", upstoxInterval: 15, coindcxInterval: "15m", lookbackDays: 14 },
  "30m": { id: "30m", label: "30 Minutes", ms: 1_800_000,   upstoxUnit: "minutes", upstoxInterval: 30, coindcxInterval: "30m", lookbackDays: 21 },
  "1h":  { id: "1h",  label: "1 Hour",     ms: 3_600_000,   upstoxUnit: "hours",   upstoxInterval: 1,  coindcxInterval: "1h",  lookbackDays: 45 },
  "1d":  { id: "1d",  label: "1 Day",      ms: 86_400_000,  upstoxUnit: "days",    upstoxInterval: 1,  coindcxInterval: "1d",  lookbackDays: 365 }
};

export function resolveMarket(idOrAlias) {
  if (!idOrAlias) return MARKETS.NIFTY50;
  const key = String(idOrAlias).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (MARKETS[key]) return MARKETS[key];
  if (key === "NIFTY" || key === "NIFTY50INDEX") return MARKETS.NIFTY50;
  if (key === "BTC" || key === "IBTCINR") return MARKETS.BTCINR;
  if (key === "ETH" || key === "IETHINR") return MARKETS.ETHINR;
  if (key === "SOL" || key === "ISOLINR") return MARKETS.SOLINR;
  if (key === "XRP" || key === "IXRPINR") return MARKETS.XRPINR;
  if (key === "DOGE" || key === "IDOGEINR") return MARKETS.DOGEINR;
  return null;
}

export function resolveTimeframe(tf) {
  const key = String(tf || "5m").trim().toLowerCase();
  return TIMEFRAMES[key] || TIMEFRAMES["5m"];
}

export function listMarkets() {
  return Object.values(MARKETS);
}

export function isIndianMarketOpen(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(now);

  const get = (type) => parts.find((p) => p.type === type)?.value;
  const weekday = get("weekday");
  if (weekday === "Sat" || weekday === "Sun") return false;
  const hour = Number(get("hour"));
  const minute = Number(get("minute"));
  const totalMin = hour * 60 + minute;
  // NSE regular trading hours: 09:15 - 15:30 IST
  return totalMin >= 555 && totalMin <= 930;
}
