// ============================================================
// Order Flow & Footprint Analytics Engine
// Clearly separates:
//   - REAL exchange data: OHLCV candles, futures volume,
//     Upstox 5-level market depth, total_buy/sell_quantity.
//   - ESTIMATED metrics: bid/ask volume split, bar delta,
//     CVD, and price-level footprint imbalances derived from
//     OHLCV geometry (true aggressor-stamped delta requires a
//     persistent tick-by-tick WebSocket V3 feed).
// ============================================================

import { roundTo, toSessionDate } from "./http.js";

/**
 * Compute estimated Order Flow bars, CVD, pressure %, imbalance flags,
 * and price-level Footprint ladder from sorted ascending OHLCV candles.
 */
export function computeOrderFlow(candles, options = {}) {
  const {
    sessionType = "IST",
    footprintBars = 8,
    priceLevels = 8,
    imbalanceThreshold = 2.0
  } = options;

  if (!Array.isArray(candles) || candles.length === 0) {
    return {
      hasVolume: false,
      bars: [],
      footprint: null,
      summary: {
        signal: "NO_DATA",
        buyPressurePct: 50,
        sellPressurePct: 50,
        sessionBuyVol: 0,
        sessionSellVol: 0,
        sessionDelta: 0,
        cvd: 0,
        strongBuyBars: 0,
        strongSellBars: 0,
        latestImbalance: 1,
        absorptionDetected: false
      }
    };
  }

  const hasVolume = candles.some((c) => Number(c.volume) > 0);
  const latestDate = toSessionDate(candles[candles.length - 1].time, sessionType);

  let runningCvd = 0;
  let sessionBuyVol = 0;
  let sessionSellVol = 0;
  let strongBuyBars = 0;
  let strongSellBars = 0;

  const bars = candles.map((c) => {
    const open = Number(c.open);
    const high = Number(c.high);
    const low = Number(c.low);
    const close = Number(c.close);
    const volume = Number(c.volume) || 0;
    const range = high - low;

    // Reset CVD at session day boundary for clean intraday reading
    const barDate = toSessionDate(c.time, sessionType);
    const inCurrentSession = barDate === latestDate;

    // Classic Close-Location-Value buying share (bounded 0..1)
    let buyShare = 0.5;
    if (range > 0) {
      buyShare = Math.max(0, Math.min(1, (close - low) / range));
    } else if (close > open) {
      buyShare = 0.65;
    } else if (close < open) {
      buyShare = 0.35;
    }

    const estBuyVol = volume * buyShare;
    const estSellVol = volume - estBuyVol;
    const delta = estBuyVol - estSellVol;

    if (inCurrentSession) {
      runningCvd += delta;
      sessionBuyVol += estBuyVol;
      sessionSellVol += estSellVol;
    }

    const imbalanceRatio = estSellVol > 0 ? estBuyVol / estSellVol : (estBuyVol > 0 ? 9.99 : 1);
    const pressurePct = volume > 0 ? (estBuyVol / volume) * 100 : 50;

    let signal = "NEUTRAL";
    if (volume > 0) {
      if (imbalanceRatio >= imbalanceThreshold && close >= open) {
        signal = "STRONG_BUY";
        if (inCurrentSession) strongBuyBars++;
      } else if (imbalanceRatio <= 1 / imbalanceThreshold && close <= open) {
        signal = "STRONG_SELL";
        if (inCurrentSession) strongSellBars++;
      } else if (delta > 0) {
        signal = "BUY";
      } else if (delta < 0) {
        signal = "SELL";
      }
    }

    return {
      time: c.time,
      open: roundTo(open, 2),
      high: roundTo(high, 2),
      low: roundTo(low, 2),
      close: roundTo(close, 2),
      volume: roundTo(volume, 2),
      estBuyVol: roundTo(estBuyVol, 2),
      estSellVol: roundTo(estSellVol, 2),
      delta: roundTo(delta, 2),
      cvd: inCurrentSession ? roundTo(runningCvd, 2) : 0,
      pressurePct: roundTo(pressurePct, 1),
      imbalanceRatio: roundTo(Math.min(imbalanceRatio, 9.99), 2),
      inCurrentSession,
      signal
    };
  });

  const sessionTotal = sessionBuyVol + sessionSellVol;
  const buyPressurePct = sessionTotal > 0 ? roundTo((sessionBuyVol / sessionTotal) * 100, 1) : 50;
  const sellPressurePct = roundTo(100 - buyPressurePct, 1);

  const sessionBars = bars.filter((b) => b.inCurrentSession);
  const recent = sessionBars.slice(-3);
  const latest = bars[bars.length - 1];

  // Simple absorption check: high volume bar with small body move opposite to delta
  const avgVol = sessionBars.length
    ? sessionBars.reduce((s, b) => s + b.volume, 0) / sessionBars.length
    : 0;
  const absorptionDetected = hasVolume && avgVol > 0 && latest.volume >= avgVol * 1.4 && Math.abs(latest.close - latest.open) < (latest.high - latest.low) * 0.35;

  // Overall order flow signal
  let overallSignal = "NEUTRAL";
  if (!hasVolume) {
    overallSignal = "NO_VOLUME";
  } else {
    const recentDelta = recent.reduce((s, b) => s + b.delta, 0);
    const strongRecentBuy = recent.filter((b) => b.signal === "STRONG_BUY").length;
    const strongRecentSell = recent.filter((b) => b.signal === "STRONG_SELL").length;
    if (strongRecentBuy >= 2 || (latest.signal === "STRONG_BUY" && recentDelta > 0)) {
      overallSignal = "STRONG_BUY_FLOW";
    } else if (strongRecentSell >= 2 || (latest.signal === "STRONG_SELL" && recentDelta < 0)) {
      overallSignal = "STRONG_SELL_FLOW";
    } else if (recentDelta > 0 && buyPressurePct >= 52) {
      overallSignal = "BUY_PRESSURE";
    } else if (recentDelta < 0 && sellPressurePct >= 52) {
      overallSignal = "SELL_PRESSURE";
    }
  }

  // Build Footprint Price-Level Matrix across the latest N candles
  const fpSlice = bars.slice(-Math.max(4, Math.min(12, footprintBars)));
  const footprint = hasVolume ? buildFootprintMatrix(fpSlice, priceLevels, imbalanceThreshold) : null;

  return {
    hasVolume,
    sessionDate: latestDate,
    summary: {
      signal: overallSignal,
      buyPressurePct,
      sellPressurePct,
      sessionBuyVol: roundTo(sessionBuyVol, 2),
      sessionSellVol: roundTo(sessionSellVol, 2),
      sessionDelta: roundTo(sessionBuyVol - sessionSellVol, 2),
      cvd: roundTo(runningCvd, 2),
      strongBuyBars,
      strongSellBars,
      latestImbalance: latest?.imbalanceRatio ?? 1,
      absorptionDetected
    },
    bars,
    footprint
  };
}

/**
 * Distributes each candle's real volume across discrete price rows into
 * estimated Bid (sell) x Ask (buy) cells, identifying Point of Control (POC)
 * and per-cell directional imbalances.
 */
function buildFootprintMatrix(candles, numLevels = 8, imbalanceThreshold = 2.0) {
  if (!candles.length) return null;

  const minPrice = Math.min(...candles.map((c) => c.low));
  const maxPrice = Math.max(...candles.map((c) => c.high));
  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || maxPrice <= minPrice) {
    return null;
  }

  const levelsCount = Math.max(5, Math.min(16, numLevels));
  const step = (maxPrice - minPrice) / levelsCount;

  // Descending price rows (top = high, bottom = low)
  const priceRows = [];
  for (let i = levelsCount - 1; i >= 0; i--) {
    const low = minPrice + i * step;
    const high = low + step;
    priceRows.push({
      low: roundTo(low, 2),
      high: roundTo(high, 2),
      mid: roundTo((low + high) / 2, 2),
      totalBid: 0,
      totalAsk: 0
    });
  }

  let pocPrice = null;
  let pocVol = -1;

  const columns = candles.map((c) => {
    const cells = priceRows.map((row) => {
      // Overlap fraction between candle range and price bucket
      const overlap = Math.max(0, Math.min(c.high, row.high) - Math.max(c.low, row.low));
      if (overlap <= 0) {
        return { price: row.mid, bid: 0, ask: 0, total: 0, imbalance: "NONE" };
      }

      // Weight slightly higher near candle close (where most volume clusters)
      const candleRange = Math.max(step * 0.25, c.high - c.low);
      const distFromClose = Math.abs(row.mid - c.close) / candleRange;
      const weight = overlap * (1.25 - Math.min(0.6, distFromClose * 0.5));
      return { price: row.mid, weight };
    });

    const sumW = cells.reduce((s, x) => s + (x.weight || 0), 0);
    const outCells = cells.map((cell, idx) => {
      if (!cell.weight || sumW <= 0) {
        return { price: cell.price, bid: 0, ask: 0, total: 0, imbalance: "NONE" };
      }
      const bucketVol = c.volume * (cell.weight / sumW);
      // Higher rows within the candle favor buyers if price closed above mid; lower rows favor sellers
      const posFactor = c.high > c.low ? (cell.price - c.low) / (c.high - c.low) : 0.5;
      const askShare = Math.max(0.15, Math.min(0.85, (c.pressurePct / 100) * 0.7 + posFactor * 0.3));
      const ask = bucketVol * askShare;
      const bid = bucketVol - ask;

      priceRows[idx].totalBid += bid;
      priceRows[idx].totalAsk += ask;

      let imbalance = "NONE";
      if (bucketVol > 0) {
        if (ask >= bid * imbalanceThreshold) imbalance = "BUY";
        else if (bid >= ask * imbalanceThreshold) imbalance = "SELL";
      }
      return {
        price: cell.price,
        bid: roundTo(bid, 1),
        ask: roundTo(ask, 1),
        total: roundTo(bucketVol, 1),
        imbalance
      };
    });

    return {
      time: c.time,
      open: c.open,
      close: c.close,
      delta: c.delta,
      volume: c.volume,
      cells: outCells
    };
  });

  for (const row of priceRows) {
    const t = row.totalBid + row.totalAsk;
    if (t > pocVol) {
      pocVol = t;
      pocPrice = row.mid;
    }
    row.totalBid = roundTo(row.totalBid, 1);
    row.totalAsk = roundTo(row.totalAsk, 1);
    row.total = roundTo(t, 1);
  }

  return {
    step: roundTo(step, 2),
    pocPrice,
    pocVolume: roundTo(Math.max(0, pocVol), 1),
    rows: priceRows,
    columns
  };
}

/**
 * Normalize Upstox REAL exchange 5-level market depth and pending order-book pressure.
 */
export function summarizeMarketDepth(quote) {
  if (!quote || typeof quote !== "object") {
    return { available: false };
  }

  const buyDepth = Array.isArray(quote.depth?.buy) ? quote.depth.buy : [];
  const sellDepth = Array.isArray(quote.depth?.sell) ? quote.depth.sell : [];
  const totalBuyQty = Number(quote.total_buy_quantity || 0);
  const totalSellQty = Number(quote.total_sell_quantity || 0);

  if (!buyDepth.length && !sellDepth.length && totalBuyQty <= 0 && totalSellQty <= 0) {
    return { available: false };
  }

  const totalBook = totalBuyQty + totalSellQty;
  const bookBuyPct = totalBook > 0 ? roundTo((totalBuyQty / totalBook) * 100, 1) : 50;
  const bookSellPct = roundTo(100 - bookBuyPct, 1);

  const bestBid = Number(buyDepth[0]?.price || 0);
  const bestAsk = Number(sellDepth[0]?.price || 0);
  const spread = bestBid > 0 && bestAsk > 0 ? roundTo(bestAsk - bestBid, 2) : null;

  let bookBias = "BALANCED";
  if (totalBook > 0) {
    if (bookBuyPct >= 62) bookBias = "STRONG_BID_BOOK";
    else if (bookBuyPct >= 54) bookBias = "BID_HEAVY";
    else if (bookSellPct >= 62) bookBias = "STRONG_ASK_BOOK";
    else if (bookSellPct >= 54) bookBias = "ASK_HEAVY";
  }

  return {
    available: true,
    totalBuyQty,
    totalSellQty,
    bookBuyPct,
    bookSellPct,
    bookBias,
    bestBid: bestBid > 0 ? bestBid : null,
    bestAsk: bestAsk > 0 ? bestAsk : null,
    spread,
    bids: buyDepth.slice(0, 5).map((b) => ({
      price: Number(b.price || 0),
      qty: Number(b.quantity || 0),
      orders: Number(b.orders || 0)
    })),
    asks: sellDepth.slice(0, 5).map((s) => ({
      price: Number(s.price || 0),
      qty: Number(s.quantity || 0),
      orders: Number(s.orders || 0)
    }))
  };
}

/**
 * Normalize CoinDCX REAL live order book (top 5 ladder + total qty across all returned levels).
 */
export function summarizeCoindcxOrderbook(book) {
  if (!book || typeof book !== "object") {
    return { available: false };
  }

  const parseLevels = (obj, desc) => Object.entries(obj || {})
    .map(([p, q]) => ({ price: Number(p), qty: Number(q), orders: 0 }))
    .filter((x) => Number.isFinite(x.price) && Number.isFinite(x.qty) && x.price > 0 && x.qty > 0)
    .sort((a, b) => (desc ? b.price - a.price : a.price - b.price));

  const allBids = parseLevels(book.bids, true);
  const allAsks = parseLevels(book.asks, false);

  if (!allBids.length && !allAsks.length) {
    return { available: false };
  }

  const totalBuyQty = allBids.reduce((s, x) => s + x.qty, 0);
  const totalSellQty = allAsks.reduce((s, x) => s + x.qty, 0);
  const totalBook = totalBuyQty + totalSellQty;
  const bookBuyPct = totalBook > 0 ? roundTo((totalBuyQty / totalBook) * 100, 1) : 50;
  const bookSellPct = roundTo(100 - bookBuyPct, 1);

  const bestBid = allBids[0]?.price || 0;
  const bestAsk = allAsks[0]?.price || 0;
  const spread = bestBid > 0 && bestAsk > 0 ? roundTo(bestAsk - bestBid, 2) : null;

  let bookBias = "BALANCED";
  if (totalBook > 0) {
    if (bookBuyPct >= 62) bookBias = "STRONG_BID_BOOK";
    else if (bookBuyPct >= 54) bookBias = "BID_HEAVY";
    else if (bookSellPct >= 62) bookBias = "STRONG_ASK_BOOK";
    else if (bookSellPct >= 54) bookBias = "ASK_HEAVY";
  }

  return {
    available: true,
    levelsCaptured: allBids.length + allAsks.length,
    totalBuyQty: roundTo(totalBuyQty, 6),
    totalSellQty: roundTo(totalSellQty, 6),
    bookBuyPct,
    bookSellPct,
    bookBias,
    bestBid: bestBid > 0 ? roundTo(bestBid, 2) : null,
    bestAsk: bestAsk > 0 ? roundTo(bestAsk, 2) : null,
    spread,
    bids: allBids.slice(0, 5).map((b) => ({ price: roundTo(b.price, 2), qty: roundTo(b.qty, 6), orders: 0 })),
    asks: allAsks.slice(0, 5).map((a) => ({ price: roundTo(a.price, 2), qty: roundTo(a.qty, 6), orders: 0 }))
  };
}

/**
 * Compute 100% REAL executed Order Flow, Delta, CVD, and Footprint matrix
 * from actual aggressor-stamped trade ticks ({ price, qty, time, side: "BUY"|"SELL" }).
 * Zero OHLCV estimation.
 */
export function computeRealTradeOrderFlow(trades, options = {}) {
  const {
    intervalMs = 300_000,
    footprintBars = 8,
    priceLevels = 8,
    imbalanceThreshold = 2.0
  } = options;

  if (!Array.isArray(trades) || trades.length === 0) {
    return {
      hasVolume: false,
      bars: [],
      footprint: null,
      tradeStats: null,
      summary: {
        signal: "NO_DATA",
        buyPressurePct: 50,
        sellPressurePct: 50,
        sessionBuyVol: 0,
        sessionSellVol: 0,
        sessionDelta: 0,
        cvd: 0,
        strongBuyBars: 0,
        strongSellBars: 0,
        latestImbalance: 1,
        absorptionDetected: false
      }
    };
  }

  const sorted = [...trades].sort((a, b) => a.time - b.time);
  const bucketMap = new Map();

  let totalBuyVol = 0;
  let totalSellVol = 0;
  let buyTrades = 0;
  let sellTrades = 0;

  for (const t of sorted) {
    const bTime = Math.floor(t.time / intervalMs) * intervalMs;
    if (!bucketMap.has(bTime)) {
      bucketMap.set(bTime, {
        time: bTime,
        open: t.price,
        high: t.price,
        low: t.price,
        close: t.price,
        volume: 0,
        buyVol: 0,
        sellVol: 0,
        trades: []
      });
    }
    const b = bucketMap.get(bTime);
    b.high = Math.max(b.high, t.price);
    b.low = Math.min(b.low, t.price);
    b.close = t.price;
    b.volume += t.qty;
    if (t.side === "BUY") {
      b.buyVol += t.qty;
      totalBuyVol += t.qty;
      buyTrades++;
    } else {
      b.sellVol += t.qty;
      totalSellVol += t.qty;
      sellTrades++;
    }
    b.trades.push(t);
  }

  const rawBuckets = [...bucketMap.values()].sort((a, b) => a.time - b.time);
  let runningCvd = 0;
  let strongBuyBars = 0;
  let strongSellBars = 0;

  const bars = rawBuckets.map((b) => {
    const delta = b.buyVol - b.sellVol;
    runningCvd += delta;
    const pressurePct = b.volume > 0 ? (b.buyVol / b.volume) * 100 : 50;
    const imbalanceRatio = b.sellVol > 0 ? b.buyVol / b.sellVol : (b.buyVol > 0 ? 9.99 : 1);

    let signal = "NEUTRAL";
    if (b.volume > 0) {
      if (imbalanceRatio >= imbalanceThreshold && b.close >= b.open) {
        signal = "STRONG_BUY";
        strongBuyBars++;
      } else if (imbalanceRatio <= 1 / imbalanceThreshold && b.close <= b.open) {
        signal = "STRONG_SELL";
        strongSellBars++;
      } else if (delta > 0) {
        signal = "BUY";
      } else if (delta < 0) {
        signal = "SELL";
      }
    }

    return {
      time: b.time,
      open: roundTo(b.open, 2),
      high: roundTo(b.high, 2),
      low: roundTo(b.low, 2),
      close: roundTo(b.close, 2),
      volume: roundTo(b.volume, 6),
      estBuyVol: roundTo(b.buyVol, 6), // kept for shared UI schema compatibility (REAL taker buy vol)
      estSellVol: roundTo(b.sellVol, 6), // kept for shared UI schema compatibility (REAL taker sell vol)
      delta: roundTo(delta, 6),
      cvd: roundTo(runningCvd, 6),
      pressurePct: roundTo(pressurePct, 1),
      imbalanceRatio: roundTo(Math.min(imbalanceRatio, 9.99), 2),
      tradeCount: b.trades.length,
      inCurrentSession: true,
      signal,
      _trades: b.trades
    };
  });

  const totalVol = totalBuyVol + totalSellVol;
  const buyPressurePct = totalVol > 0 ? roundTo((totalBuyVol / totalVol) * 100, 1) : 50;
  const sellPressurePct = roundTo(100 - buyPressurePct, 1);

  const recent = bars.slice(-3);
  const latest = bars[bars.length - 1];
  const recentDelta = recent.reduce((s, b) => s + b.delta, 0);
  const strongRecentBuy = recent.filter((b) => b.signal === "STRONG_BUY").length;
  const strongRecentSell = recent.filter((b) => b.signal === "STRONG_SELL").length;

  let overallSignal = "NEUTRAL";
  if (strongRecentBuy >= 2 || (latest.signal === "STRONG_BUY" && recentDelta > 0)) {
    overallSignal = "STRONG_BUY_FLOW";
  } else if (strongRecentSell >= 2 || (latest.signal === "STRONG_SELL" && recentDelta < 0)) {
    overallSignal = "STRONG_SELL_FLOW";
  } else if (recentDelta > 0 && buyPressurePct >= 52) {
    overallSignal = "BUY_PRESSURE";
  } else if (recentDelta < 0 && sellPressurePct >= 52) {
    overallSignal = "SELL_PRESSURE";
  }

  const avgVol = bars.length ? bars.reduce((s, b) => s + b.volume, 0) / bars.length : 0;
  const absorptionDetected = avgVol > 0 && latest.volume >= avgVol * 1.4 && Math.abs(latest.close - latest.open) < (latest.high - latest.low) * 0.35;

  // Build 100% REAL Footprint matrix directly from executed trade prices & aggressor sides
  const fpSlice = bars.slice(-Math.max(2, Math.min(10, footprintBars)));
  let footprint = null;
  const allFpTrades = fpSlice.flatMap((b) => b._trades);
  if (allFpTrades.length) {
    const minPrice = Math.min(...allFpTrades.map((t) => t.price));
    const maxPrice = Math.max(...allFpTrades.map((t) => t.price));
    const span = maxPrice - minPrice;
    const levelsCount = span > 0 ? Math.max(5, Math.min(14, priceLevels)) : 1;
    const step = span > 0 ? span / levelsCount : Math.max(1, minPrice * 0.0005);

    const priceRows = [];
    for (let i = levelsCount - 1; i >= 0; i--) {
      const low = span > 0 ? minPrice + i * step : minPrice - step / 2;
      const high = low + step;
      priceRows.push({
        low: roundTo(low, 2),
        high: roundTo(high, 2),
        mid: roundTo((low + high) / 2, 2),
        totalBid: 0,
        totalAsk: 0
      });
    }

    const columns = fpSlice.map((bar) => {
      const cells = priceRows.map((row) => ({ price: row.mid, bid: 0, ask: 0, total: 0, imbalance: "NONE" }));
      for (const t of bar._trades) {
        let idx = span > 0 ? Math.floor((t.price - minPrice) / step) : 0;
        idx = Math.max(0, Math.min(levelsCount - 1, idx));
        const rowIdx = levelsCount - 1 - idx; // descending top-to-bottom
        if (t.side === "BUY") {
          cells[rowIdx].ask += t.qty;
          priceRows[rowIdx].totalAsk += t.qty;
        } else {
          cells[rowIdx].bid += t.qty;
          priceRows[rowIdx].totalBid += t.qty;
        }
        cells[rowIdx].total += t.qty;
      }

      for (const cell of cells) {
        if (cell.total > 0) {
          if (cell.ask >= cell.bid * imbalanceThreshold && cell.ask > 0) cell.imbalance = "BUY";
          else if (cell.bid >= cell.ask * imbalanceThreshold && cell.bid > 0) cell.imbalance = "SELL";
        }
        cell.bid = roundTo(cell.bid, 6);
        cell.ask = roundTo(cell.ask, 6);
        cell.total = roundTo(cell.total, 6);
      }

      return {
        time: bar.time,
        open: bar.open,
        close: bar.close,
        delta: bar.delta,
        volume: bar.volume,
        tradeCount: bar.tradeCount,
        cells
      };
    });

    let pocPrice = null;
    let pocVol = -1;
    for (const row of priceRows) {
      const total = row.totalBid + row.totalAsk;
      if (total > pocVol) {
        pocVol = total;
        pocPrice = row.mid;
      }
      row.totalBid = roundTo(row.totalBid, 6);
      row.totalAsk = roundTo(row.totalAsk, 6);
      row.total = roundTo(total, 6);
    }

    footprint = {
      step: roundTo(step, 2),
      pocPrice,
      pocVolume: roundTo(Math.max(0, pocVol), 6),
      rows: priceRows,
      columns
    };
  }

  // Strip internal _trades before returning JSON
  const cleanBars = bars.map(({ _trades, ...rest }) => rest);
  const oldestTime = sorted[0].time;
  const newestTime = sorted[sorted.length - 1].time;

  return {
    hasVolume: totalVol > 0,
    sessionDate: toSessionDate(newestTime, "IST"),
    tradeStats: {
      tradeCount: sorted.length,
      buyTrades,
      sellTrades,
      buyVol: roundTo(totalBuyVol, 6),
      sellVol: roundTo(totalSellVol, 6),
      delta: roundTo(totalBuyVol - totalSellVol, 6),
      buyPct: buyPressurePct,
      sellPct: sellPressurePct,
      oldestTime,
      newestTime,
      spanMinutes: Math.max(1, Math.round((newestTime - oldestTime) / 60000))
    },
    summary: {
      signal: overallSignal,
      buyPressurePct,
      sellPressurePct,
      sessionBuyVol: roundTo(totalBuyVol, 6),
      sessionSellVol: roundTo(totalSellVol, 6),
      sessionDelta: roundTo(totalBuyVol - totalSellVol, 6),
      cvd: roundTo(runningCvd, 6),
      strongBuyBars,
      strongSellBars,
      latestImbalance: latest?.imbalanceRatio ?? 1,
      absorptionDetected
    },
    bars: cleanBars,
    footprint
  };
}
