export default {
async fetch(request,env) {
      const url = new URL(request.url);

if (url.pathname === "/api/live-price") {
  const cacheKey = new Request(url.toString(), {
    method: "GET"
  });

  const cached = await caches.default.match(cacheKey);

  if (cached) {
    return cached;
  }

  try {
    const response = await fetch(
      "https://api.upstox.com/v2/market-quote/ltp?instrument_key=NSE_INDEX%7CNifty%2050",
      {
        headers: {
          "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
          "Accept": "application/json"
        }
      }
    );

    const raw = await response.text();
    let result;

    try {
      result = JSON.parse(raw);
    } catch (error) {
      return Response.json({
        connected: false,
        error: "Invalid Upstox response"
      }, { status: 502 });
    }

    if (!response.ok) {
      return Response.json({
        connected: false,
        statusCode: response.status,
        error: result.message || result.errors || "Upstox API error"
      }, { status: 502 });
    }

    const quote = result.data?.["NSE_INDEX:Nifty 50"];
    const price = Number(quote?.last_price);

    if (!Number.isFinite(price) || price <= 0) {
      return Response.json({
        connected: false,
        error: "Live price unavailable"
      }, { status: 502 });
    }

    const output = Response.json({
      connected: true,
      price: price
    }, {
      headers: {
        "Cache-Control": "public, max-age=5"
      }
    });

    await caches.default.put(cacheKey, output.clone());

    return output;

  } catch (error) {
    return Response.json({
      connected: false,
      error: "Live price request failed"
    }, { status: 502 });
  }
}

if (url.pathname === "/api/test-upstox") {
  try {
    const response = await fetch(
      "https://api.upstox.com/v2/market-quote/ltp?instrument_key=NSE_INDEX%7CNifty%2050",
      {
        headers: {
          "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
          "Accept": "application/json"
        }
      }
    );

    const data = await response.json();

    return Response.json({
      connected: response.ok,
      statusCode: response.status,
      data: data
    });
  } catch (error) {
    return Response.json({
      connected: false,
      error: error.message
    }, { status: 500 });
  }
}
if (url.pathname === "/api/candles") {
  try {
  const toDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata"
}).format(new Date());

const fromDate = new Date(
  new Date(toDate + "T00:00:00Z").getTime() - 7 * 86400000
).toISOString().slice(0, 10);
const response = await fetch(
  `https://api.upstox.com/v3/historical-candle/NSE_INDEX%7CNifty%2050/minutes/5/${toDate}/${fromDate}`,
  {
    headers: {
      "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
      "Accept": "application/json"
    }
  }
);
  const raw = await response.text();

let result;
try {
  result = JSON.parse(raw);
} catch {
  return Response.json({
    connected: false,
    statusCode: response.status,
    error: raw.slice(0, 200)
  }, { status: 502 });
}

return Response.json({
  connected: response.ok,
  statusCode: response.status,
  candles: result.data?.candles || [],
  message: result.message || "OK"
});
  } catch (error) {
    return Response.json({
      connected: false,
      error: error.message  
     },{ status: 500 });
    
  }
}

if (url.pathname === "/api/futures-candles") {
  try {
    const instrumentKey = "NSE_FO|58875";

    const toDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata"
    }).format(new Date());

    const fromDate = new Date(
      new Date(toDate + "T00:00:00Z").getTime() - 7 * 86400000
    ).toISOString().slice(0, 10);

    const response = await fetch(
      `https://api.upstox.com/v3/historical-candle/intraday/${encodeURIComponent(instrumentKey)}/minutes/5`,
      {
        headers: {
          "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
          "Accept": "application/json"
        }
      }
    );

    const raw = await response.text();
    let result;

    try {
      result = JSON.parse(raw);
    } catch {
      return Response.json({
        connected: false,
        error: raw.slice(0, 300)
      }, { status: 502 });
    }

    if (!response.ok) {
      return Response.json({
        connected: false,
        statusCode: response.status,
        error: result
      }, { status: 502 });
    }

const candles = result.data?.candles || [];

const latestDate = candles.length
  ? candles[0][0].slice(0, 10)
  : null;
const todayParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
}).formatToParts(new Date());

const getPart = type =>
  todayParts.find(p => p.type === type)?.value;

const today =
  `${getPart("year")}-${getPart("month")}-${getPart("day")}`;

if (latestDate !== today) {
  return Response.json({
    connected: false,
    instrumentKey,
    vwap: null,
    vwapDate: latestDate,
    candles: [],
    error: "Current session VWAP unavailable"
  }, { status: 503 });
}
const sessionCandles = latestDate
  ? candles.filter(candle =>
      candle[0].slice(0, 10) === latestDate
    )
  : [];

let totalPV = 0;
let totalVolume = 0;

for (const candle of sessionCandles) {
  const typicalPrice =
    (candle[2] + candle[3] + candle[4]) / 3;

  const volume = candle[5];

  totalPV += typicalPrice * volume;
  totalVolume += volume;
}

const vwap = totalVolume > 0
  ? totalPV / totalVolume
  : null;



return Response.json({
  connected: true,
  statusCode: response.status,
  instrumentKey: instrumentKey,
  candles: candles,
  vwap: vwap,
  vwapDate: latestDate,
  message: result.message || "OK"
});

  } catch (error) {
    return Response.json({
      connected: false,
      error: error.message
    }, { status: 500 });
  }
}

if (url.pathname === "/api/swing-levels") {
  try {
    const instrumentKey = "NSE_FO|58875";

    const toDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata"
    }).format(new Date());

    const fromDate = new Date(
      new Date(toDate + "T00:00:00Z").getTime() - 7 * 86400000
    ).toISOString().slice(0, 10);

    const headers = {
      "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
      "Accept": "application/json"
    };

    async function getSwingCandles(interval) {
      const response = await fetch(
          `https://api.upstox.com/v3/historical-candle/intraday/${encodeURIComponent(instrumentKey)}/minutes/5`,
        { headers }
      );

      const raw = await response.text();
      let result;

      try {
        result = JSON.parse(raw);
      } catch {
        throw new Error("Upstox returned invalid data for " + interval + " minute candles");
      }

      if (!response.ok) {
        throw new Error(
          interval + " minute data error: " + JSON.stringify(result)
        );
      }

      return result.data?.candles || [];
    }

    function calculateSwingLevels(rawCandles) {
      const candles = rawCandles
        .filter(c =>
          Array.isArray(c) &&
          Number.isFinite(Number(c[2])) &&
          Number.isFinite(Number(c[3])) &&
          Number.isFinite(Number(c[4]))
        )
        .reverse();

      if (candles.length < 5) {
        return {
          lastPrice: null,
          resistance1: null,
          resistance2: null,
          support1: null,
          support2: null,
          message: "Not enough candles"
        };
      }

      const lastPrice = Number(candles[candles.length - 1][4]);
      const swingHighs = [];
      const swingLows = [];

      for (let i = 2; i < candles.length - 2; i++) {
        const high = Number(candles[i][2]);
        const low = Number(candles[i][3]);

        const isSwingHigh =
          high > Number(candles[i - 1][2]) &&
          high > Number(candles[i - 2][2]) &&
          high > Number(candles[i + 1][2]) &&
          high > Number(candles[i + 2][2]);

        const isSwingLow =
          low < Number(candles[i - 1][3]) &&
          low < Number(candles[i - 2][3]) &&
          low < Number(candles[i + 1][3]) &&
          low < Number(candles[i + 2][3]);

        if (isSwingHigh) swingHighs.push(high);
        if (isSwingLow) swingLows.push(low);
      }

      const resistances = [...new Set(
        swingHighs.filter(level => level > lastPrice)
      )].sort((a, b) => a - b);

      const supports = [...new Set(
        swingLows.filter(level => level < lastPrice)
      )].sort((a, b) => b - a);

      return {
        lastPrice,
        resistance1: resistances[0] ?? null,
        resistance2: resistances[1] ?? null,
        support1: supports[0] ?? null,
        support2: supports[1] ?? null,
        message: "Confirmed swing levels"
      };
    }

    const [candles15, candles30] = await Promise.all([
      getSwingCandles(15),
      getSwingCandles(30)
    ]);

    return Response.json({
      connected: true,
      instrumentKey,
      timeframe15: calculateSwingLevels(candles15),
      timeframe30: calculateSwingLevels(candles30),
      message: "Swing levels calculated"
    });

  } catch (error) {
    return Response.json({
      connected: false,
      error: error.message
    }, { status: 502 });
  }
}

  if (url.pathname === "/api/option-contracts") {
    try {
      const response = await fetch(
        "https://api.upstox.com/v2/option/contract?instrument_key=NSE_INDEX%7CNifty%2050",
        {
          headers: {
            "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
            "Accept": "application/json"
          }
        }
      );

      const data = await response.json();

      return Response.json({
        connected: response.ok,
        statusCode: response.status,
        contracts: data.data || [],
        error: data.errors || null
      });

    } catch (error) {
      return Response.json({
        connected: false,
        error: error.message
      }, { status: 500 });
    }
  }
 
if (url.pathname === "/api/auto-option") {
  try {
    const type = (url.searchParams.get("type") || "CE").toUpperCase();
const requestedStrike = Number(url.searchParams.get("strike"));
    if (!["CE", "PE"].includes(type)) {
      return Response.json({
        connected: false,
        error: "Type must be CE or PE"
      }, { status: 400 });
    }

    const headers = {
      "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
      "Accept": "application/json"
    };

    // 1. Get NIFTY spot price
    const spotResponse = await fetch(
      "https://api.upstox.com/v2/market-quote/ltp?instrument_key=NSE_INDEX%7CNifty%2050",
      { headers }
    );

    const spotData = await spotResponse.json();

    if (!spotResponse.ok) {
      return Response.json({
        connected: false,
        step: "NIFTY LTP",
        error: spotData
      }, { status: 502 });
    }

    const spotQuote = Object.values(spotData.data || {})[0];
    const spot = Number(spotQuote?.last_price);

    if (!spot) {
      return Response.json({
        connected: false,
        error: "NIFTY spot price not found"
      }, { status: 502 });
    }

    // 2. Get option contracts
    const contractResponse = await fetch(
      "https://api.upstox.com/v2/option/contract?instrument_key=NSE_INDEX%7CNifty%2050",
      { headers }
    );

    const contractData = await contractResponse.json();

    if (!contractResponse.ok) {
      return Response.json({
        connected: false,
        step: "Option contracts",
        error: contractData
      }, { status: 502 });
    }

    // 3. Find nearest valid expiry
    const todayParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date());

    const datePart = (key) =>
      todayParts.find(p => p.type === key)?.value;

    const today = `${datePart("year")}-${datePart("month")}-${datePart("day")}`;

    const contracts = (contractData.data || []).filter(c =>
      c.instrument_type === type &&
      c.expiry >= today &&
      Number.isFinite(Number(c.strike_price))
    );

    if (!contracts.length) {
      return Response.json({
        connected: false,
        error: "No valid option contracts found",
        today
      }, { status: 404 });
    }

    const nearestExpiry = contracts
      .map(c => c.expiry)
      .sort()[0];

    const expiryContracts = contracts.filter(
      c => c.expiry === nearestExpiry
    );

   // 4. Select manual strike or nearest ATM
const selected = requestedStrike > 0
  ? expiryContracts.find(c =>
      Number(c.strike_price) === requestedStrike
    )
  : expiryContracts.sort((a, b) =>
      Math.abs(Number(a.strike_price) - spot) -
      Math.abs(Number(b.strike_price) - spot)
    )[0];

if (!selected) {
  return Response.json({
    connected: false,
    error: "Selected strike not available",
    requestedStrike: requestedStrike
  }, { status: 404 });
}

    // 5. Get selected option premium
    const optionUrl = new URL(
      "https://api.upstox.com/v2/market-quote/ltp"
    );
    optionUrl.searchParams.set(
      "instrument_key",
      selected.instrument_key
    );

    const optionResponse = await fetch(optionUrl, { headers });
    const optionData = await optionResponse.json();

    if (!optionResponse.ok) {
      return Response.json({
        connected: false,
        step: "Option premium",
        error: optionData
      }, { status: 502 });
    }

    const optionQuote = Object.values(optionData.data || {})[0];
    const premium = Number(optionQuote?.last_price);

    if (!premium) {
      return Response.json({
        connected: false,
        error: "Option premium not available",
        selected
      }, { status: 502 });
    }

    return Response.json({
      connected: true,
      spot: spot,
      optionType: type,
      expiry: selected.expiry,
      strike: selected.strike_price,
      tradingSymbol: selected.trading_symbol,
      instrumentKey: selected.instrument_key,
      lotSize: selected.lot_size,
      premium: premium
    });

  } catch (error) {
    return Response.json({
      connected: false,
      error: error.message
    }, { status: 500 });
  }
}


if (url.pathname === "/api/nifty-future") {
  try {
    const params = new URLSearchParams({
      query: "NIFTY",
      exchanges: "NSE",
      segments: "FO",
      instrument_types: "FUT",
      expiry: "current_month",
      page_number: "1",
      records: "30"
    });

    const response = await fetch(
      "https://api.upstox.com/v2/instruments/search?" +
      params.toString(),
      {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`
        }
      }
    );

    const text = await response.text();
    let result;

    try {
      result = JSON.parse(text);
    } catch {
      return Response.json({
        connected: false,
        error: "Invalid API response",
        statusCode: response.status,
        details: text.slice(0, 500)
      }, { status: 502 });
    }

    if (!response.ok) {
      return Response.json({
        connected: false,
        error: "NIFTY Futures search failed",
        statusCode: response.status,
        details: result
      }, { status: 502 });
    }

    return Response.json({
      connected: true,
      statusCode: response.status,
      data: result.data,
      meta_data: result.meta_data
    });

  } catch (error) {
    return Response.json({
      connected: false,
      error: error.message
    }, { status: 500 });
  }
}

if (url.pathname === "/api/option-ltp") {
  try {

    const instrumentKey = url.searchParams.get("instrument_key");

    if (!instrumentKey) {
      return Response.json({
        connected: false,
        error: "instrument_key is required"
      }, { status: 400 });
    }

    const response = await fetch(
      `https://api.upstox.com/v2/market-quote/ltp?instrument_key=${encodeURIComponent(instrumentKey)}`,
      {
        headers: {
          "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
          "Accept": "application/json"
        }
      }
    );

    const raw = await response.text();
    let data;

    try {
      data = JSON.parse(raw);
    } catch {
      return Response.json({
        connected: false,
        error: raw.slice(0, 200)
      }, { status: 502 });
    }

    return Response.json({
      connected: response.ok,
      statusCode: response.status,
      data: data.data || {},
      error: data.errors || null
    });

  } catch (error) {
    return Response.json({
      connected: false,
      error: error.message
    }, { status: 500 });
  }
}

if (url.pathname === "/api/indicators") {
  try {
    const cacheKey = new Request(url.toString(), {
      method: "GET"
    });

    const cached = await caches.default.match(cacheKey);

    if (cached) {
      return cached;
    }
    const cooldownKey = new Request(
  url.origin + "/api/indicators-rate-limit"
);

const cooldown = await caches.default.match(cooldownKey);

if (cooldown) {
  return Response.json({
    connected: false,
    error: "Upstox rate limit cooldown",
    signal: "WAIT"
  }, {
    status: 503,
    headers: {
      "Cache-Control": "no-store"
    }
  });
}
    const toDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata"
}).format(new Date());

const fromDate = new Date(
  new Date(toDate + "T00:00:00Z").getTime() - 7 * 86400000
).toISOString().slice(0, 10);
const response = await fetch(
`https://api.upstox.com/v3/historical-candle/NSE_INDEX%7CNifty%2050/minutes/5/${toDate}/${fromDate}`,
  {
    headers: {
      "Authorization": `Bearer ${env.UPSTOX_ACCESS_TOKEN}`,
      "Accept": "application/json"
    }
  }
);

   const raw = await response.text();

let result;
try {
  result = JSON.parse(raw);
} catch (error) {
  return Response.json({
    connected: false,
    statusCode: response.status,
    error: raw.slice(0, 200)
  }, { status: 502 });
}

if (!response.ok) {
 if (response.status === 429) {
  const cooldownResponse = Response.json(
    { cooldown: true },
    {
      status: 200,
      headers: {
        "Cache-Control": "public, max-age=120"
      }
    }
  );

  await caches.default.put(
    cooldownKey,
    cooldownResponse
  );
}
  return Response.json({
    connected: false,
    statusCode: response.status,
    error: result.message || result.errors || "Upstox API error"
  }, { status: 502 });
}

const candles = result.data?.candles || [];

    if (candles.length < 50) {
      return Response.json({
        error: "Not enough candle data"
      });
    }

    const closes = candles
      .slice()
      .reverse()
      .map(c => Number(c[4]));

    function ema(values, period) {
      const k = 2 / (period + 1);
      let value = values[0];

      for (let i = 1; i < values.length; i++) {
        value = values[i] * k + value * (1 - k);
      }
      return value;
    }

    function rsi(values, period = 14) {
      let gain = 0;
      let loss = 0;

      for (let i = values.length - period; i < values.length; i++) {
        const change = values[i] - values[i - 1];
        if (change > 0) gain += change;
        else loss -= change;
      }

      if (loss === 0) return 100;

      const rs = (gain / period) / (loss / period);
      return 100 - (100 / (1 + rs));
    }

   const output = Response.json({
  connected: true,
  price: closes[closes.length - 1],
  ema9: ema(closes, 9),
  ema21: ema(closes, 21),
  ema50: ema(closes, 50),
  rsi14: rsi(closes)
}, {
  headers: {
    "Cache-Control": "public, max-age=300"
  }
});

await caches.default.put(cacheKey, output.clone());

return output;

  } catch (error) {
    return Response.json({
      connected: false,
      error: error.message
    }, { status: 500 });
  }
}
        // =======================================
// BITCOIN MODE - COINDCX BTC/INR
// Paper Trading Only
// =======================================

if (
  url.pathname === "/api/btc-candles" ||
  url.pathname === "/api/btc-indicators"
) {
  try {

    const pair = "I-BTC_INR";
    const interval = "5m";

    const apiUrl = new URL(
      "https://public.coindcx.com/market_data/candles/"
    );

    apiUrl.searchParams.set("pair", pair);
    apiUrl.searchParams.set("interval", interval);
    apiUrl.searchParams.set("limit", "200");

    const response = await fetch(apiUrl.toString(), {
      headers: {
        "Accept": "application/json"
      }
    });

    if (!response.ok) {
      return Response.json({
        connected: false,
        error: "CoinDCX API error",
        statusCode: response.status
      }, { status: 502 });
    }

    const rawCandles = await response.json();

    if (!Array.isArray(rawCandles)) {
      throw new Error("Invalid CoinDCX candle response");
    }

    const candles = rawCandles
      .map(c => ({
        time: Number(c.time),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume)
      }))
      .filter(c =>
        Object.values(c).every(Number.isFinite) &&
        c.time > 0 &&
        c.close > 0 &&
        c.high >= c.low &&
        c.volume >= 0
      )
      .sort((a, b) => a.time - b.time);

    if (candles.length < 60) {
      return Response.json({
        connected: false,
        error: "Not enough Bitcoin candles"
      }, { status: 503 });
    }

    const latest = candles[candles.length - 1];

    // Check whether market data is recent.
    const dataAge = Date.now() - latest.time;

    const fresh =
      dataAge >= 0 &&
      dataAge <= 15 * 60 * 1000;

    // Return candles separately.
    if (url.pathname === "/api/btc-candles") {
      return Response.json({
        connected: true,
        exchange: "CoinDCX",
        market: "BTCINR",
        pair,
        interval,
        fresh,
        latestTime: new Date(latest.time).toISOString(),
        candles
      });
    }

    // =======================================
    // EMA
    // =======================================

    const closes = candles.map(c => c.close);

    function calculateEMA(values, period) {
      const multiplier = 2 / (period + 1);

      let result = values[0];

      for (let i = 1; i < values.length; i++) {
        result =
          values[i] * multiplier +
          result * (1 - multiplier);
      }

      return result;
    }

    const ema9 = calculateEMA(closes, 9);
    const ema21 = calculateEMA(closes, 21);
    const ema50 = calculateEMA(closes, 50);

    // =======================================
    // RSI 14
    // =======================================

    function calculateRSI(values, period = 14) {
      let gain = 0;
      let loss = 0;

      for (let i = 1; i <= period; i++) {
        const change = values[i] - values[i - 1];

        gain += Math.max(change, 0);
        loss += Math.max(-change, 0);
      }

      gain /= period;
      loss /= period;

      for (let i = period + 1; i < values.length; i++) {
        const change = values[i] - values[i - 1];

        gain =
          (gain * (period - 1) + Math.max(change, 0))
          / period;

        loss =
          (loss * (period - 1) + Math.max(-change, 0))
          / period;
      }

      if (gain === 0 && loss === 0) return 50;
      if (loss === 0) return 100;

      const rs = gain / loss;

      return 100 - 100 / (1 + rs);
    }

    const rsi14 = calculateRSI(closes);

    // =======================================
    // VWAP - UTC Daily Session
    // =======================================

    const sessionDate =
      new Date(latest.time).toISOString().slice(0, 10);

    const sessionCandles = candles.filter(c =>
      new Date(c.time).toISOString().slice(0, 10)
      === sessionDate
    );

    let totalPV = 0;
    let totalVolume = 0;

    for (const candle of sessionCandles) {
      const typicalPrice =
        (candle.high + candle.low + candle.close) / 3;

      totalPV += typicalPrice * candle.volume;
      totalVolume += candle.volume;
    }

    const vwap =
      totalVolume > 0
        ? totalPV / totalVolume
        : null;

    // =======================================
    // VOLUME CONFIRMATION
    // =======================================

    const previousCandles = candles.slice(-6, -1);

    const averageVolume =
      previousCandles.reduce(
        (sum, c) => sum + c.volume, 0
      ) / previousCandles.length;

    const volumeConfirmed =
      averageVolume > 0 &&
      latest.volume >= averageVolume;

    // =======================================
    // GANN LEVELS
    // =======================================

    const previousPrice =
      candles[candles.length - 2].close;

    const root = Math.sqrt(previousPrice);

    const gann = {
      resistance1: Math.pow(root + 0.25, 2),
      resistance2: Math.pow(root + 0.50, 2),
      support1: Math.pow(root - 0.25, 2),
      support2: Math.pow(root - 0.50, 2)
    };

    // =======================================
    // BUY / SELL SIGNAL ENGINE
    // =======================================

    const bullish =
      fresh &&
      vwap !== null &&
      ema9 > ema21 &&
      ema21 > ema50 &&
      rsi14 > 55 &&
      latest.close > vwap &&
      volumeConfirmed &&
      latest.close > gann.resistance1;

    const bearish =
      fresh &&
      vwap !== null &&
      ema9 < ema21 &&
      ema21 < ema50 &&
      rsi14 < 45 &&
      latest.close < vwap &&
      volumeConfirmed &&
      latest.close < gann.support1;

    let signal = "WAIT";

    if (bullish) {
      signal = "BUY BTC";
    } else if (bearish) {
      signal = "SELL BTC";
    }

    return Response.json({
      connected: true,
      exchange: "CoinDCX",
      market: "BTCINR",
      pair,
      interval,

      price: latest.close,
      latestTime: new Date(latest.time).toISOString(),
      fresh,

      ema9,
      ema21,
      ema50,
      rsi14,

      vwap,
      vwapDate: sessionDate,

      volume: latest.volume,
      averageVolume,
      volumeConfirmed,

      gann,

      bullish,
      bearish,
      signal,

      tradingMode: "PAPER_ONLY"
    });

  } catch (error) {

    return Response.json({
      connected: false,
      error: error.message
    }, { status: 502 });

  }
}

// =======================================
// END BITCOIN MODE
// =======================================
// =====================================
// PAPER TRADING ACCOUNT STATUS
// READ ONLY
// =====================================

if (url.pathname === "/api/paper-account") {
  try {
    if (!env.DB) {
      return Response.json({
        connected: false,
        error: "D1 Database binding missing"
      }, { status: 500 });
    }

    const account = await env.DB
      .prepare(
        "SELECT * FROM paper_account WHERE id = 1"
      )
      .first();

    if (!account) {
      return Response.json({
        connected: false,
        error: "Paper account not initialized"
      }, { status: 404 });
    }

    const openTrades = await env.DB
      .prepare(
        "SELECT * FROM paper_trades WHERE status = 'OPEN' ORDER BY opened_at DESC"
      )
      .all();

    return Response.json({
      connected: true,
      tradingMode: "PAPER_ONLY",
      account,
      openTrades: openTrades.results || []
    }, {
      headers: {
        "Cache-Control": "no-store"
      }
    });

  } catch (error) {
    return Response.json({
      connected: false,
      error: error.message
    }, { status: 500 });
  }
}

// END PAPER ACCOUNT STATUS
// ========================================
// BITCOIN PAPER TRADE ENTRY
// SECURE - PAPER ONLY
// ========================================

if (url.pathname === "/api/paper-entry") {

  const json = (body, status = 200) =>
    Response.json(body, {
      status,
      headers: {
        "Cache-Control": "no-store"
      }
    });

  try {

    // 1. Allow POST only
    if (request.method !== "POST") {
      return json({
        connected: false,
        error: "POST required"
      }, 405);
    }

    // 2. Check database
    if (!env.DB) {
      return json({
        connected: false,
        error: "D1 binding missing"
      }, 500);
    }

    // 3. Protect account from public requests
    if (!env.PAPER_ADMIN_KEY) {
      return json({
        connected: false,
        error: "PAPER_ADMIN_KEY not configured"
      }, 503);
    }

    const suppliedKey =
      request.headers.get("Authorization") || "";

    if (
      suppliedKey !==
      "Bearer " + env.PAPER_ADMIN_KEY
    ) {
      return json({
        connected: false,
        error: "Unauthorized"
      }, 401);
    }

    // 4. Fetch BTC candles directly
    const apiUrl = new URL(
      "https://public.coindcx.com/market_data/candles/"
    );

    apiUrl.searchParams.set("pair", "I-BTC_INR");
    apiUrl.searchParams.set("interval", "5m");
    apiUrl.searchParams.set("limit", "200");

    const response = await fetch(apiUrl.toString(), {
      headers: {
        "Accept": "application/json"
      }
    });

    if (!response.ok) {
      return json({
        connected: false,
        error: "CoinDCX data unavailable"
      }, 502);
    }

    const raw = await response.json();

    if (!Array.isArray(raw)) {
      return json({
        connected: false,
        error: "Invalid candle response"
      }, 502);
    }

    const now = Date.now();
    const candleDuration = 5 * 60 * 1000;

    // Use completed candles only
    const candles = raw
      .map(c => ({
        time: Number(c.time),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
        volume: Number(c.volume)
      }))
      .filter(c =>
        Object.values(c).every(Number.isFinite) &&
        c.time > 0 &&
        c.open > 0 &&
        c.close > 0 &&
        c.high >= Math.max(c.open, c.close) &&
        c.low <= Math.min(c.open, c.close) &&
        c.volume >= 0 &&
        c.time + candleDuration <= now
      )
      .sort((a, b) => a.time - b.time);

    if (candles.length < 60) {
      return json({
        connected: false,
        error: "Insufficient completed candles"
      }, 503);
    }

    const latest = candles[candles.length - 1];

    const age =
      now - (latest.time + candleDuration);

    const fresh =
      age >= 0 &&
      age <= 15 * 60 * 1000;

    if (!fresh) {
      return json({
        connected: false,
        signal: "WAIT",
        error: "Market data is stale"
      }, 409);
    }

    // 5. Calculate EMA
    const closes = candles.map(c => c.close);

    function ema(values, period) {
      const k = 2 / (period + 1);
      let result = values[0];

      for (let i = 1; i < values.length; i++) {
        result =
          values[i] * k +
          result * (1 - k);
      }

      return result;
    }

    const ema9 = ema(closes, 9);
    const ema21 = ema(closes, 21);
    const ema50 = ema(closes, 50);

    // 6. Calculate RSI
    function rsi(values, period = 14) {
      let gain = 0;
      let loss = 0;

      for (let i = 1; i <= period; i++) {
        const change =
          values[i] - values[i - 1];

        gain += Math.max(change, 0);
        loss += Math.max(-change, 0);
      }

      gain /= period;
      loss /= period;

      for (
        let i = period + 1;
        i < values.length;
        i++
      ) {
        const change =
          values[i] - values[i - 1];

        gain =
          (gain * (period - 1) +
            Math.max(change, 0)) / period;

        loss =
          (loss * (period - 1) +
            Math.max(-change, 0)) / period;
      }

      if (gain === 0 && loss === 0) return 50;
      if (loss === 0) return 100;

      const rs = gain / loss;

      return 100 - 100 / (1 + rs);
    }

    const rsi14 = rsi(closes);

    // 7. Calculate daily VWAP
    const sessionDate =
      new Date(latest.time)
        .toISOString()
        .slice(0, 10);

    let totalPV = 0;
    let totalVolume = 0;

    for (const c of candles) {

      if (
        new Date(c.time)
          .toISOString()
          .slice(0, 10) !== sessionDate
      ) {
        continue;
      }

      const typicalPrice =
        (c.high + c.low + c.close) / 3;

      totalPV += typicalPrice * c.volume;
      totalVolume += c.volume;
    }

    const vwap =
      totalVolume > 0
        ? totalPV / totalVolume
        : null;

    // 8. Volume confirmation
    const previousFive =
      candles.slice(-6, -1);

    const averageVolume =
      previousFive.reduce(
        (sum, c) => sum + c.volume,
        0
      ) / previousFive.length;

    const volumeConfirmed =
      averageVolume > 0 &&
      latest.volume >= averageVolume;

    // 9. GANN levels
    const previousPrice =
      candles[candles.length - 2].close;

    const root = Math.sqrt(previousPrice);

    const resistance1 =
      Math.pow(root + 0.25, 2);

    const support1 =
      Math.pow(root - 0.25, 2);

    // 10. Confirm signal
    const bullish =
      vwap !== null &&
      ema9 > ema21 &&
      ema21 > ema50 &&
      rsi14 > 55 &&
      latest.close > vwap &&
      volumeConfirmed &&
      latest.close > resistance1;

    const bearish =
      vwap !== null &&
      ema9 < ema21 &&
      ema21 < ema50 &&
      rsi14 < 45 &&
      latest.close < vwap &&
      volumeConfirmed &&
      latest.close < support1;

    const signal = bullish
      ? "BUY BTC"
      : bearish
        ? "SELL BTC"
        : "WAIT";

    if (signal === "WAIT") {
      return json({
        connected: false,
        signal,
        error: "No confirmed signal"
      }, 409);
    }

    // 11. Validate paper account
    const account = await env.DB
      .prepare(
        "SELECT * FROM paper_account WHERE id = 1"
      )
      .first();

    const allocation = 10000;

    if (
      !account ||
      Number(account.available_capital) < allocation
    ) {
      return json({
        connected: false,
        error: "Insufficient virtual capital"
      }, 409);
    }

    const existing = await env.DB
      .prepare(
        `SELECT id FROM paper_trades
         WHERE status = 'OPEN'
         LIMIT 1`
      )
      .first();

    if (existing) {
      return json({
        connected: false,
        error: "Open paper trade already exists"
      }, 409);
    }

    const price = latest.close;
    const quantity = allocation / price;

    const side =
      signal === "BUY BTC" ? "BUY" : "SELL";

    const stopLoss =
      side === "BUY"
        ? price * 0.98
        : price * 1.02;

    const target1 =
      side === "BUY"
        ? price * 1.03
        : price * 0.97;

    const target2 =
      side === "BUY"
        ? price * 1.05
        : price * 0.95;

    // 12. Atomic database transaction
    //
    // Each guard deliberately triggers a
    // primary-key error if the preceding
    // operation did not change one row.
    //
    // D1 rolls back the batch on SQL error.

    const results = await env.DB.batch([

      // Deduct virtual capital
      env.DB.prepare(
        `UPDATE paper_account
         SET available_capital =
               available_capital - ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = 1
           AND available_capital >= ?
           AND NOT EXISTS (
             SELECT 1 FROM paper_trades
             WHERE status = 'OPEN'
           )`
      ).bind(allocation, allocation),

      // Abort if deduction failed
      env.DB.prepare(
        `INSERT INTO paper_account
         (id, initial_capital,
          available_capital, realized_pnl)
         SELECT 1, 0, 0, 0
         WHERE changes() <> 1`
      ),

      // Insert paper trade
      env.DB.prepare(
        `INSERT INTO paper_trades
         (market, side, entry_price,
          quantity, allocated_capital,
          stop_loss, target1, target2,
          status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN')`
      ).bind(
        "BTCINR",
        side,
        price,
        quantity,
        allocation,
        stopLoss,
        target1,
        target2
      ),

      // Abort if trade insertion failed
      env.DB.prepare(
        `INSERT INTO paper_account
         (id, initial_capital,
          available_capital, realized_pnl)
         SELECT 1, 0, 0, 0
         WHERE changes() <> 1`
      )

    ]);

    const deducted =
      results[0]?.meta?.changes === 1;

    const inserted =
      results[2]?.meta?.changes === 1;

    if (!deducted || !inserted) {
      return json({
        connected: false,
        error: "Transaction validation failed"
      }, 500);
    }

    return json({
      connected: true,
      tradingMode: "PAPER_ONLY",
      signal,
      side,
      entryPrice: price,
      quantity,
      allocation,
      stopLoss,
      target1,
      target2,
      message: "Paper trade opened"
    });

  } catch (error) {

    console.error(
      "Paper entry error:",
      error
    );

    return json({
      connected: false,
      error: "Paper entry failed"
    }, 409);

  }
}

// ========================================
// END BITCOIN PAPER ENTRY
// ========================================
if (url.pathname === "/health") {
                return Response.json({
                        app: "NIFTY SMART PRO",
                                status: "online",
                                        marketData: "not_connected",
                                                signals: "waiting"
                                                      });
                                                          }


// ========================================
// BITCOIN DASHBOARD
// ========================================

if (url.pathname === "/bitcoin") {

  const btcHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bitcoin | NIFTY SMART PRO</title>

<style>
* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 16px;
  background: #080e1c;
  color: #edf3ff;
  font-family: Arial, sans-serif;
}

h2 {
  color: #62b5ff;
}

.card {
  background: #121d30;
  border: 1px solid #273650;
  border-radius: 13px;
  padding: 16px;
  margin: 13px 0;
}

.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.price {
  font-size: 28px;
  font-weight: bold;
  color: #ffca62;
  overflow-wrap: anywhere;
}

.green { color: #35df9a; }
.red { color: #ff667c; }
.yellow { color: #ffca62; }

button {
  background: #1d75d5;
  color: white;
  border: none;
  border-radius: 8px;
  padding: 12px;
  cursor: pointer;
  font-weight: bold;
}

button.active {
  background: #13845f;
}

.mode-buttons {
  display: flex;
  gap: 10px;
}

.mode-buttons button {
  flex: 1;
}

table {
  width: 100%;
  border-collapse: collapse;
}

td {
  padding: 12px 5px;
  border-bottom: 1px solid #293750;
}

td:last-child {
  text-align: right;
  overflow-wrap: anywhere;
}

.status {
  font-size: 22px;
  font-weight: bold;
}

footer {
  text-align: center;
  color: #91a1bb;
  padding: 20px;
  font-size: 12px;
}
</style>
</head>

<body>

<h2>NIFTY SMART PRO</h2>
<p>Trading Signal Dashboard</p>

<div class="mode-buttons">
  <button onclick="location.href='/'">
    NIFTY MODE
  </button>

  <button class="active">
    BITCOIN MODE
  </button>
</div>

<div class="card">
  <small>COINDCX | BTC/INR</small>
  <div class="price" id="btcPrice">Loading...</div>
  <p>Timeframe: 5 Minutes</p>
  <p id="btcConnection" class="yellow">Connecting...</p>
  <small id="btcTime">Waiting for candles...</small>
</div>

<div class="grid">

  <div class="card">
    <h3 class="green">BULLISH</h3>
    <div class="status" id="btcBuy">WAIT</div>
    <small>BUY BTC</small>
  </div>

  <div class="card">
    <h3 class="red">BEARISH</h3>
    <div class="status" id="btcSell">WAIT</div>
    <small>SELL BTC</small>
  </div>

</div>

<div class="card">

<h3>BITCOIN INDICATORS</h3>

<table>
<tr><td>EMA 9</td><td id="btcEma9">Waiting</td></tr>
<tr><td>EMA 21</td><td id="btcEma21">Waiting</td></tr>
<tr><td>EMA 50</td><td id="btcEma50">Waiting</td></tr>
<tr><td>RSI 14</td><td id="btcRsi">Waiting</td></tr>
<tr><td>VWAP</td><td id="btcVwap">Waiting</td></tr>
<tr><td>Volume</td><td id="btcVolume">Waiting</td></tr>
<tr><td>Average Volume</td><td id="btcAvgVolume">Waiting</td></tr>
<tr><td>Volume Confirmed</td><td id="btcVolumeStatus">Waiting</td></tr>
</table>

</div>

<div class="card">

<h3>GANN LEVELS</h3>

<table>
<tr><td>Resistance 1</td><td id="btcR1">Waiting</td></tr>
<tr><td>Resistance 2</td><td id="btcR2">Waiting</td></tr>
<tr><td>Support 1</td><td id="btcS1">Waiting</td></tr>
<tr><td>Support 2</td><td id="btcS2">Waiting</td></tr>
</table>

</div>

<div class="card">

<h3>SIGNAL ENGINE</h3>

<p>EMA + RSI + VWAP + GANN + Volume</p>

<p id="btcSignal" class="yellow">Checking market data...</p>

<button onclick="loadBitcoin()">
REFRESH BITCOIN DATA
</button>

</div>

<footer>
NIFTY SMART PRO | BITCOIN MODE<br>
Educational & Paper Trading Only<br>
No Real Orders
</footer>

<script>

function setBTC(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function btcMoney(value) {
  const number = Number(value);

  return Number.isFinite(number)
    ? "₹" + number.toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })
    : "Unavailable";
}

let btcLoading = false;

async function loadBitcoin() {

  if (btcLoading) return;
  btcLoading = true;

  try {

    const response = await fetch("/api/btc-indicators", {
      cache: "no-store"
    });

    const data = await response.json();

    if (!response.ok || !data.connected) {
      throw new Error(data.error || "Bitcoin API unavailable");
    }

    setBTC("btcPrice", btcMoney(data.price));

    setBTC("btcEma9", btcMoney(data.ema9));
    setBTC("btcEma21", btcMoney(data.ema21));
    setBTC("btcEma50", btcMoney(data.ema50));

    setBTC(
      "btcRsi",
      Number.isFinite(Number(data.rsi14))
        ? Number(data.rsi14).toFixed(2)
        : "Unavailable"
    );

    setBTC("btcVwap", btcMoney(data.vwap));

    setBTC("btcVolume", String(data.volume));
    setBTC("btcAvgVolume", String(data.averageVolume));

    setBTC(
      "btcVolumeStatus",
      data.volumeConfirmed ? "CONFIRMED" : "NOT CONFIRMED"
    );

    const gann = data.gann || {};

    setBTC("btcR1", btcMoney(gann.resistance1));
    setBTC("btcR2", btcMoney(gann.resistance2));
    setBTC("btcS1", btcMoney(gann.support1));
    setBTC("btcS2", btcMoney(gann.support2));

    setBTC(
      "btcTime",
      data.latestTime
        ? "Latest candle: " +
          new Date(data.latestTime).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata"
          })
        : "Candle time unavailable"
    );

    const fresh = data.fresh === true;

    setBTC(
      "btcConnection",
      fresh ? "DATA CONNECTED" : "STALE MARKET DATA"
    );

    const signal = fresh ? data.signal : "WAIT";

    setBTC(
      "btcBuy",
      signal === "BUY BTC" ? "BUY BTC" : "WAIT"
    );

    setBTC(
      "btcSell",
      signal === "SELL BTC" ? "SELL BTC" : "WAIT"
    );

    setBTC(
      "btcSignal",
      fresh
        ? "Current Signal: " + signal
        : "WAIT - Market data is not fresh"
    );

  } catch (error) {

    setBTC("btcConnection", "DATA UNAVAILABLE");

    setBTC("btcPrice", "Unavailable");
    setBTC("btcTime", "Market data unavailable");

    setBTC("btcBuy", "WAIT");
    setBTC("btcSell", "WAIT");

    setBTC("btcEma9", "Unavailable");
    setBTC("btcEma21", "Unavailable");
    setBTC("btcEma50", "Unavailable");
    setBTC("btcRsi", "Unavailable");
    setBTC("btcVwap", "Unavailable");

    setBTC("btcVolume", "Unavailable");
    setBTC("btcAvgVolume", "Unavailable");
    setBTC("btcVolumeStatus", "NOT CONFIRMED");

    setBTC("btcR1", "Unavailable");
    setBTC("btcR2", "Unavailable");
    setBTC("btcS1", "Unavailable");
    setBTC("btcS2", "Unavailable");

    setBTC("btcSignal", "WAIT - Market data unavailable");

    console.error("Bitcoin Dashboard Error:", error);

  } finally {
    btcLoading = false;
  }
   
  }

loadBitcoin();

setInterval(loadBitcoin, 60 * 1000);

</script>

</body>
</html>`;

  return new Response(btcHtml, {
    headers: {
      "Content-Type": "text/html;charset=UTF-8",
      "Cache-Control": "no-store"
    }
  });
}

// ========================================
// END BITCOIN DASHBOARD
// ========================================
                                                              const html = `<!DOCTYPE html>
                                                              <html lang="en">
                                                              <head>
                                                              <meta name="viewport" content="width=device-width,initial-scale=1">
                                                              <meta name="theme-color" content="#080e1c">
                                                              <title>NIFTY SMART PRO</title>
                                                              <style>
                                                              *{box-sizing:border-box}
                                                              body{margin:0;background:#080e1c;color:#edf3ff;font-family:Arial,sans-serif;padding:16px}
                                                              header{display:flex;justify-content:space-between;align-items:center}
                                                              h2{margin:8px 0;color:#62b5ff}
                                                              small{color:#91a1bb}
                                                              .card{background:#121d30;border:1px solid #273650;border-radius:13px;padding:16px;margin:13px 0}
                                                              .price{font-size:29px;font-weight:bold;margin:12px 0}
                                                              .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
                                                              .signal{text-align:center;padding:20px 8px}
                                                              .green{color:#35df9a}.red{color:#ff667c}.yellow{color:#ffca62}
                                                              .status{font-size:20px;font-weight:bold;margin-top:10px}
                                                              table{width:100%;border-collapse:collapse}
                                                              td{padding:12px 5px;border-bottom:1px solid #293750}
                                                              td:last-child{text-align:right}
                                                              button{background:#1d75d5;color:white;border:0;border-radius:8px;padding:12px;width:100%;font-weight:bold}
                                                              footer{text-align:center;color:#71829e;font-size:12px;padding:20px}
                                                              </style>
                                                              </head>
                                                              <body>
                                                              <header>
                                                               <div><h2>NIFTY SMART PRO</h2><small>Trading Signal Dashboard</small></div>
                                                                <span class="green">● ONLINE</span>
                                                                <p><button onclick="location.href='/bitcoin'">🟠 BITCOIN MODE</button></p>
                                                                </header>

                                                                <div class="card">
                                                                 <small>MARKET</small>
                                                                  <div class="price">NIFTY 50</div>
                                                                  <span class="yellow" id="marketPrice">Loading live data...</span>
                                                                    <p><small>Timeframe: 5 Minutes | CE / PE</small></p>
                                                                    </div>

                                                                    <div class="grid">
 <div class="grid">
  <div class="card signal">
    <div class="green" id="bullishSignal">BULLISH</div>
    <div class="status" id="bullishStatus">WAIT</div>
    <small>BUY CE</small>
  </div>

  <div class="card signal">
    <div class="red" id="bearishSignal">BEARISH</div>
    <div class="status" id="bearishStatus">WAIT</div>
    <small>BUY PE</small>
  </div>
</div>
                                                                                    <div class="card">
                        <div class="card">
  <h3>TRADE PLAN</h3>
  <table>
    <tr><td>Entry Price</td><td id="planEntryPrice">Waiting</td></tr>
    <tr><td>Stop Loss</td><td id="planstopLoss">Waiting</td></tr>
    <tr><td>Target 1</td><td id="plantarget1">Waiting</td></tr>
    <tr><td>Target 2</td><td id="plantarget2">Waiting</td></tr>
  </table>
</div>                                                            
                                                                                      <table>
                                                                                      <tr><td>EMA 9</td><td id="ema9">Waiting</td></tr>
<tr><td>EMA 21</td><td id="ema21">Waiting</td></tr>
<tr><td>EMA 50</td><td id="ema50">Waiting</td></tr>
<tr><td>RSI 14</td><td id="rsi14">Waiting</td></tr>
<tr><td>VWAP</td><td id="vwap">Waiting</td></tr>
<tr><td>GANN Levels</td><td id="gannLevels">Waiting</td></tr>
<tr><td>Volume</td><td id="volume">Waiting</td></tr>
                                                                                              </table>
                                                                                              </div>

                                                                                              <div class="card">
                                                                                               <h3>Trade Management</h3>
                                                                                                <table>
                                                                                                <tr>
<tr><td>Expiry Date</td>
<td><input type="date" id="optionExpiry"></td>
</tr>
<tr>
<td>Strike Price</td>
<td><input type="number" id="strikePrice" placeholder="Example: 26000"></td>
</tr>
<tr>
<td>Option Type</td>
<td>
<select id="optionType">
<option value="CE">CE</option>
<option value="PE">PE</option>
</select>
</td>
</tr>
                                                                                                 <tr><td>Entry Price</td><td id="entryPrice">Waiting</td></tr>
<tr><td>Stop Loss</td><td id="stopLoss">Waiting</td></tr>
<tr><td>Target 1</td><td id="target1">Waiting</td></tr>
<tr><td>Target 2</td><td id="target2">Waiting</td></tr>
<tr><td>Target 3</td><td id="target3">Waiting</td></tr>
                                                                                                      </table>
                                                                                                      </div>

                                                                                                      <div class="card">
                                                                                                       <h3>Signal Engine</h3>
                                                                                                        <p>EMA + RSI + VWAP + GANN + Volume</p>
                                                                                                        <p class="yellow" id="signalMessage">Checking market data...</p>
                                                                                                          <button onclick="location.reload()">REFRESH DASHBOARD</button>
                                                                                                          </div>

                                                                                                          <footer>
                                                                                                          NIFTY SMART PRO v1.0<br>
                                                                                                          Educational & Paper Trading Mode<br>
                                                                                                          Not connected to live trading
                                                                                                          </footer>
                                                                                                          <script>
 let activeSignal = null;
let signalVersion = 0;

function clearTradePlan() {
  const fields = [
    "planEntryPrice",
    "planstopLoss",
    "plantarget1",
    "plantarget2",
    "entryPrice",
    "stopLoss",
    "target1",
    "target2",
    "target3"
  ];

  fields.forEach(id => {
    const element = document.getElementById(id);

    if (element) {
      element.textContent = "WAIT";
    }
  });
}

function updateTradingSignal(type) {
  activeSignal = type;
  signalVersion++;

  const bullish = document.getElementById("bullishStatus");
  const bearish = document.getElementById("bearishStatus");
  const message = document.getElementById("signalMessage");

  if (bullish) {
    bullish.textContent = type === "CE" ? "BUY CE" : "WAIT";
  }

  if (bearish) {
    bearish.textContent = type === "PE" ? "BUY PE" : "WAIT";
  }

  clearTradePlan();

  if (message) {
    message.textContent = type
      ? "Signal detected: BUY " + type
      : "No confirmed signal. WAIT.";
  }

  if (type) {
    document.getElementById("optionType").value = type;
    loadOptionPlan(type, signalVersion);
  }
}
async function loadLivePrice() {
  const priceEl = document.getElementById("marketPrice");

  if (!priceEl) return;

  try {
    const response = await fetch("/api/live-price", {
      cache: "no-store"
    });

    const data = await response.json();
    const price = Number(data.price);

    if (
      !response.ok ||
      !data.connected ||
      !Number.isFinite(price) ||
      price <= 0
    ) {
      throw new Error("Live price unavailable");
    }

    priceEl.textContent = price.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

  } catch (error) {
    priceEl.textContent = "Live price unavailable";
    console.error("LTP error:", error);
  }
}
async function loadIndicators() {
  const priceEl = document.getElementById("marketPrice");

  try {
    const response = await fetch("/api/indicators");
    const data = await response.json();

    if (!response.ok || !data.connected) {
      throw new Error(data.error || "API data unavailable");
    }

    
const ema9El = document.getElementById("ema9");
const ema21El = document.getElementById("ema21");
const ema50El = document.getElementById("ema50");
const rsi14El = document.getElementById("rsi14");

if (ema9El) ema9El.textContent = Number(data.ema9).toFixed(2);
if (ema21El) ema21El.textContent = Number(data.ema21).toFixed(2);
if (ema50El) ema50El.textContent = Number(data.ema50).toFixed(2);
if (rsi14El) rsi14El.textContent = Number(data.rsi14).toFixed(2);

      
console.log("NIFTY INDICATORS:", data);

try {
  const vwapResponse = await fetch("/api/futures-candles");
  const vwapData = await vwapResponse.json();

  const vwapEl = document.getElementById("vwap");

 if (vwapEl && vwapData.connected && vwapData.vwap !== null && vwapData.vwap !== undefined && Number.isFinite(Number(vwapData.vwap))) {
    vwapEl.textContent = Number(vwapData.vwap).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  } else if (vwapEl) {
    vwapEl.textContent = "Unavailable";
  }
    const volumeEl = document.getElementById("volume");
const latestCandle = Array.isArray(vwapData.candles)
  ? vwapData.candles[0]
  : null;

if (volumeEl && latestCandle && Number.isFinite(Number(latestCandle[5]))) {
  volumeEl.textContent = Number(latestCandle[5]).toLocaleString("en-IN");
} else if (volumeEl) {
  volumeEl.textContent = "Unavailable";
}

// Use only completed 5-minute candles
const candleDuration = 5 * 60 * 1000;
const currentTime = Date.now();

const signalCandles = (vwapData.candles || [])
  .filter(candle => {
    const candleTime = new Date(candle[0]).getTime();

    return (
      Number.isFinite(candleTime) &&
      candleTime + candleDuration <= currentTime
    );
  })
  .sort((a, b) =>
    new Date(b[0]).getTime() - new Date(a[0]).getTime()
  );

const signalCandle = signalCandles[0];

const signalPrice = signalCandle
  ? Number(signalCandle[4])
  : NaN;

const signalVwap = Number(vwapData.vwap);
const signalVolume = signalCandle
  ? Number(signalCandle[5])
  : NaN;

const recentVolumes = signalCandles
  .slice(1, 6)
  .map(candle => Number(candle[5]))
  .filter(volume => Number.isFinite(volume));

const averageVolume = recentVolumes.length
  ? recentVolumes.reduce((sum, volume) => sum + volume, 0) / recentVolumes.length
  : 0;
const previousSignalCandle = signalCandles[1];

const previousSignalPrice = previousSignalCandle
  ? Number(previousSignalCandle[4])
  : NaN;

const gannLevels = (() => {
  if (
    !Number.isFinite(previousSignalPrice) ||
    previousSignalPrice <= 0
  ) {
    return null;
  }

  const root = Math.sqrt(previousSignalPrice);

  return {
    resistance1: Math.pow(root + 0.25, 2),
    resistance2: Math.pow(root + 0.50, 2),
    support1: Math.pow(root - 0.25, 2),
    support2: Math.pow(root - 0.50, 2)
  };
})();
const gannBullishBreakout =
  !!gannLevels &&
  Number.isFinite(signalPrice) &&
  signalPrice > gannLevels.resistance1;

const gannBearishBreakdown =
  !!gannLevels &&
  Number.isFinite(signalPrice) &&
  signalPrice < gannLevels.support1;
const gannElement = document.getElementById("gannLevels");

if (gannElement && gannLevels) {
  gannElement.textContent =
    "R2: " + gannLevels.resistance2.toFixed(2) +
    " | R1: " + gannLevels.resistance1.toFixed(2) +
    " | S1: " + gannLevels.support1.toFixed(2) +
    " | S2: " + gannLevels.support2.toFixed(2);
} else if (gannElement) {
  gannElement.textContent = "Waiting";
}
const bullishStatus = document.getElementById("bullishStatus");
const bearishStatus = document.getElementById("bearishStatus");

const validData =
  vwapData.connected &&
  vwapData.vwap !== null &&
  Number.isFinite(signalVwap) &&
  Number.isFinite(signalPrice) &&
  Number.isFinite(signalVolume) &&
  averageVolume > 0;
const signalMessage = document.getElementById("signalMessage");

if (signalMessage) {
  signalMessage.textContent = validData
    ? "Market data connected."
    : "Market data connection required.";
}
let newSignal = null;

if (
  validData &&
  Number(data.ema9) > Number(data.ema21) &&
  Number(data.ema21) > Number(data.ema50) &&
  Number(data.rsi14) > 55 &&
  signalPrice > signalVwap &&
  signalVolume >= averageVolume &&
  gannBullishBreakout
) {
  newSignal = "CE";
}
else if (
  validData &&
  Number(data.ema9) < Number(data.ema21) &&
  Number(data.ema21) < Number(data.ema50) &&
  Number(data.rsi14) < 45 &&
  signalPrice < signalVwap &&
  signalVolume >= averageVolume &&
  gannBearishBreakdown
) {
  newSignal = "PE";
}
  const signalDebug = {
  timestamp: new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata"
  }),

  dataConnected: validData,

  emaBullish:
    Number(data.ema9) > Number(data.ema21) &&
    Number(data.ema21) > Number(data.ema50),

  emaBearish:
    Number(data.ema9) < Number(data.ema21) &&
    Number(data.ema21) < Number(data.ema50),

  rsiBullish: Number(data.rsi14) > 55,
  rsiBearish: Number(data.rsi14) < 45,

  vwapBullish: signalPrice > signalVwap,
  vwapBearish: signalPrice < signalVwap,

  volumeConfirmed: signalVolume >= averageVolume,

  gannBullish: gannBullishBreakout,
  gannBearish: gannBearishBreakdown,

  signal: newSignal || "WAIT"
};

console.table(signalDebug);
console.table({
  signalPrice: signalPrice,
  signalVwap: signalVwap,

  signalVolume: signalVolume,
  averageVolume: averageVolume,
  volumeDifference: signalVolume - averageVolume,
  volumeRatio: averageVolume > 0
    ? signalVolume / averageVolume
    : null,

  previousSignalPrice: previousSignalPrice,

  gannResistance1: gannLevels?.resistance1 ?? null,
  gannResistance2: gannLevels?.resistance2 ?? null,

  gannSupport1: gannLevels?.support1 ?? null,
  gannSupport2: gannLevels?.support2 ?? null,

  gannBullishBreakout: gannBullishBreakout,
  gannBearishBreakdown: gannBearishBreakdown
});
updateTradingSignal(newSignal);
} catch (vwapError) {
  updateTradingSignal(null);
  console.error("VWAP error:", vwapError);
}

  } catch (error) {
  updateTradingSignal(null);
  console.error("Dashboard error:", error);
}
}

async function loadOptionPlan(type, version) {
  try {
   const strike = document.getElementById("strikePrice").value;

const response = await fetch(
  "/api/auto-option?type=" + type +
  "&strike=" + encodeURIComponent(strike)
);
const data = await response.json();
   if (
  version !== undefined &&
  (version !== signalVersion || activeSignal !== type)
) {
  return;
}

    if (!data.connected) {
      console.error("Option data error:", data);
      return;
    }

    document.getElementById("optionExpiry").value = data.expiry;

    document.getElementById("strikePrice").value = data.strike;
if (activeSignal !== type) {
  clearTradePlan();
  return;
}
 const entry = document.getElementById("planEntryPrice");
const premium = Number(data.premium);

if (entry && Number.isFinite(premium) && premium > 0) {

  entry.textContent = "₹" + premium.toFixed(2);

  document.getElementById("planstopLoss").textContent =
    "₹" + (premium * 0.90).toFixed(2);

  document.getElementById("plantarget1").textContent =
    "₹" + (premium * 1.20).toFixed(2);

  document.getElementById("plantarget2").textContent =
    "₹" + (premium * 1.40).toFixed(2);

  document.getElementById("target3").textContent =
    "₹" + (premium * 1.60).toFixed(2);
document.getElementById("entryPrice").textContent =
  "₹" + premium.toFixed(2);

document.getElementById("stopLoss").textContent =
  "₹" + (premium * 0.90).toFixed(2);

document.getElementById("target1").textContent =
  "₹" + (premium * 1.20).toFixed(2);

document.getElementById("target2").textContent =
  "₹" + (premium * 1.40).toFixed(2);

document.getElementById("target3").textContent =
  "₹" + (premium * 1.60).toFixed(2);
} else {
  clearTradePlan();
  console.error("Premium missing:", data);
}

console.log("Selected option:", data);

} catch (error) {
  clearTradePlan();
  console.error("Option plan error:", error);
}
}
document.getElementById("optionType").addEventListener(
  "change",
  function() {
    this.value = activeSignal || "CE";
  }
);



clearTradePlan();

loadLivePrice();
loadIndicators();

setInterval(loadLivePrice, 10 * 1000);

setInterval(
  loadIndicators,
  5 * 60 * 1000
);

</script>
                                                                                                          </body>
                                                                                                          </html>`;

                                                                                                              return new Response(html, {
                                                                                                                    headers: {
                                                                                                                            "Content-Type": "text/html;charset=UTF-8",
                                                                                                                                    "Cache-Control": "no-store"
                                                                                                                                          }
                                                                                                                                              });
                                                                                                                                                }
                                                                                                                                                };
                                                                                                                                              