// ============================================================
// Walk-Forward Strategy Backtester Engine
// ============================================================

import {
  emaSeries,
  rsiSeries,
  vwapSeries,
  supertrendSeries,
  atrSeries,
  calculateGannLevels
} from "./indicators.js";
import { roundTo } from "./http.js";

/**
 * Run a deterministic bar-by-bar backtest on sorted ascending OHLCV candles.
 */
export function runBacktest(candles, options = {}) {
  const {
    strategy = "confluence",
    initialCapital = 100000,
    allocationPct = 20,
    stopLossPct = 1.5,
    takeProfitPct = 3.0,
    trailingSlPct = 0,
    feeBps = 5,
    sessionType = "IST",
    gannStepMode = "classic",
    allowShort = true
  } = options;

  if (!Array.isArray(candles) || candles.length < 60) {
    throw new Error("Need at least 60 candles to run a reliable backtest");
  }

  const closes = candles.map((c) => c.close);
  const ema9 = emaSeries(closes, 9);
  const ema21 = emaSeries(closes, 21);
  const ema50 = emaSeries(closes, 50);
  const rsi14 = rsiSeries(closes, 14);
  const vwap = vwapSeries(candles, sessionType);
  const st = supertrendSeries(candles, 10, 3);
  const atr = atrSeries(candles, 14);
  const hasVolume = candles.some((c) => Number(c.volume) > 0);

  let cash = Number(initialCapital);
  let position = null;
  let peakEquity = cash;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;

  const trades = [];
  const equityCurve = [];
  const returns = [];
  let prevEquity = cash;

  const feeRate = Number(feeBps) / 10000;

  function closePosition(bar, exitPrice, reason) {
    const grossPnl = position.side === "BUY"
      ? (exitPrice - position.entryPrice) * position.qty
      : (position.entryPrice - exitPrice) * position.qty;
    const exitFee = exitPrice * position.qty * feeRate;
    const totalFee = position.entryFee + exitFee;
    const netPnl = grossPnl - totalFee;
    const pnlPct = position.allocated > 0 ? (netPnl / position.allocated) * 100 : 0;

    cash += position.allocated + grossPnl - exitFee;

    trades.push({
      side: position.side,
      entryTime: position.entryTime,
      exitTime: bar.time,
      entryPrice: roundTo(position.entryPrice, 4),
      exitPrice: roundTo(exitPrice, 4),
      qty: roundTo(position.qty, 6),
      allocated: roundTo(position.allocated, 2),
      grossPnl: roundTo(grossPnl, 2),
      fees: roundTo(totalFee, 2),
      netPnl: roundTo(netPnl, 2),
      pnlPct: roundTo(pnlPct, 2),
      exitReason: reason,
      barsHeld: position.barsHeld
    });

    position = null;
  }

  for (let i = 50; i < candles.length; i++) {
    const bar = candles[i];
    const prevBar = candles[i - 1];

    // 1. Manage open position intrabar
    if (position) {
      position.barsHeld += 1;
      if (position.side === "BUY") {
        position.highest = Math.max(position.highest, bar.high);
        if (trailingSlPct > 0) {
          const trailStop = position.highest * (1 - trailingSlPct / 100);
          position.stopLoss = Math.max(position.stopLoss, trailStop);
        }
        if (bar.low <= position.stopLoss) {
          closePosition(bar, position.stopLoss, trailingSlPct > 0 && position.stopLoss > position.initialStop ? "TRAILING_SL" : "STOP_LOSS");
        } else if (bar.high >= position.takeProfit) {
          closePosition(bar, position.takeProfit, "TARGET");
        }
      } else {
        position.lowest = Math.min(position.lowest, bar.low);
        if (trailingSlPct > 0) {
          const trailStop = position.lowest * (1 + trailingSlPct / 100);
          position.stopLoss = Math.min(position.stopLoss, trailStop);
        }
        if (bar.high >= position.stopLoss) {
          closePosition(bar, position.stopLoss, trailingSlPct > 0 && position.stopLoss < position.initialStop ? "TRAILING_SL" : "STOP_LOSS");
        } else if (bar.low <= position.takeProfit) {
          closePosition(bar, position.takeProfit, "TARGET");
        }
      }
    }

    // 2. Entry signal evaluation if flat
    if (!position && ema50[i] !== null && rsi14[i] !== null) {
      let desiredSide = null;

      if (strategy === "ema_cross") {
        const bullCross = ema9[i - 1] <= ema21[i - 1] && ema9[i] > ema21[i] && bar.close > ema50[i];
        const bearCross = ema9[i - 1] >= ema21[i - 1] && ema9[i] < ema21[i] && bar.close < ema50[i];
        if (bullCross) desiredSide = "BUY";
        else if (bearCross && allowShort) desiredSide = "SELL";
      } else if (strategy === "rsi_reversion") {
        if (rsi14[i - 1] < 30 && rsi14[i] >= 30) desiredSide = "BUY";
        else if (rsi14[i - 1] > 70 && rsi14[i] <= 70 && allowShort) desiredSide = "SELL";
      } else if (strategy === "supertrend") {
        const flipBull = st.direction[i - 1] === -1 && st.direction[i] === 1;
        const flipBear = st.direction[i - 1] === 1 && st.direction[i] === -1;
        if (flipBull) desiredSide = "BUY";
        else if (flipBear && allowShort) desiredSide = "SELL";
      } else {
        // Default: confluence (EMA + RSI + VWAP + Gann + optional Volume)
        const gann = calculateGannLevels(prevBar.close, gannStepMode, atr[i]);
        const prevVols = candles.slice(Math.max(0, i - 5), i);
        const avgVol = prevVols.reduce((s, c) => s + (Number(c.volume) || 0), 0) / Math.max(1, prevVols.length);
        const volOk = !hasVolume || (avgVol > 0 && bar.volume >= avgVol);
        const vwapBull = !hasVolume || vwap[i] === null || bar.close > vwap[i];
        const vwapBear = !hasVolume || vwap[i] === null || bar.close < vwap[i];

        if (
          ema9[i] > ema21[i] &&
          ema21[i] > ema50[i] &&
          rsi14[i] > 55 &&
          vwapBull &&
          volOk &&
          gann &&
          bar.close > gann.resistance1
        ) {
          desiredSide = "BUY";
        } else if (
          allowShort &&
          ema9[i] < ema21[i] &&
          ema21[i] < ema50[i] &&
          rsi14[i] < 45 &&
          vwapBear &&
          volOk &&
          gann &&
          bar.close < gann.support1
        ) {
          desiredSide = "SELL";
        }
      }

      if (desiredSide && cash > 100) {
        const allocated = cash * (Math.min(100, Math.max(1, allocationPct)) / 100);
        const entryFee = allocated * feeRate;
        const investable = Math.max(0, allocated - entryFee);
        const qty = investable / bar.close;
        const sl = desiredSide === "BUY"
          ? bar.close * (1 - stopLossPct / 100)
          : bar.close * (1 + stopLossPct / 100);
        const tp = desiredSide === "BUY"
          ? bar.close * (1 + takeProfitPct / 100)
          : bar.close * (1 - takeProfitPct / 100);

        cash -= allocated;
        position = {
          side: desiredSide,
          entryTime: bar.time,
          entryPrice: bar.close,
          qty,
          allocated,
          entryFee,
          stopLoss: sl,
          initialStop: sl,
          takeProfit: tp,
          highest: bar.close,
          lowest: bar.close,
          barsHeld: 0
        };
      }
    }

    // 3. Track equity curve & drawdown
    let unrealized = 0;
    if (position) {
      unrealized = position.side === "BUY"
        ? (bar.close - position.entryPrice) * position.qty
        : (position.entryPrice - bar.close) * position.qty;
    }
    const equity = cash + (position ? position.allocated + unrealized : 0);
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity - equity;
    const ddPct = peakEquity > 0 ? (dd / peakEquity) * 100 : 0;
    if (dd > maxDrawdown) maxDrawdown = dd;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    if (prevEquity > 0) {
      returns.push((equity - prevEquity) / prevEquity);
    }
    prevEquity = equity;

    equityCurve.push({ time: bar.time, equity: roundTo(equity, 2) });
  }

  // Close open trade at last candle
  if (position) {
    const lastBar = candles[candles.length - 1];
    closePosition(lastBar, lastBar.close, "END_OF_DATA");
  }

  const finalCapital = cash;
  const netPnl = finalCapital - initialCapital;
  const returnPct = initialCapital > 0 ? (netPnl / initialCapital) * 100 : 0;

  const wins = trades.filter((t) => t.netPnl > 0);
  const losses = trades.filter((t) => t.netPnl <= 0);
  const grossWins = wins.reduce((s, t) => s + t.netPnl, 0);
  const grossLosses = Math.abs(losses.reduce((s, t) => s + t.netPnl, 0));
  const winRate = trades.length ? (wins.length / trades.length) * 100 : 0;
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : (grossWins > 0 ? 99 : 0);
  const avgWin = wins.length ? grossWins / wins.length : 0;
  const avgLoss = losses.length ? grossLosses / losses.length : 0;
  const expectancy = trades.length ? netPnl / trades.length : 0;

  // Approximate Sharpe ratio (annualized loosely by trade bar count)
  let sharpe = 0;
  if (returns.length > 5) {
    const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
    const variance = returns.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / returns.length;
    const std = Math.sqrt(variance);
    sharpe = std > 0 ? (mean / std) * Math.sqrt(252) : 0;
  }

  // Downsample equity curve if > 180 points for compact JSON/charts
  const step = Math.max(1, Math.ceil(equityCurve.length / 180));
  const sampledEquity = equityCurve.filter((_, idx) => idx % step === 0 || idx === equityCurve.length - 1);

  return {
    metrics: {
      strategy,
      barsAnalyzed: candles.length,
      startTime: candles[0].time,
      endTime: candles[candles.length - 1].time,
      initialCapital: roundTo(initialCapital, 2),
      finalCapital: roundTo(finalCapital, 2),
      netPnl: roundTo(netPnl, 2),
      returnPct: roundTo(returnPct, 2),
      totalTrades: trades.length,
      winningTrades: wins.length,
      losingTrades: losses.length,
      winRate: roundTo(winRate, 2),
      profitFactor: roundTo(profitFactor, 2),
      avgWin: roundTo(avgWin, 2),
      avgLoss: roundTo(avgLoss, 2),
      expectancy: roundTo(expectancy, 2),
      maxDrawdown: roundTo(maxDrawdown, 2),
      maxDrawdownPct: roundTo(maxDrawdownPct, 2),
      sharpeRatio: roundTo(sharpe, 2),
      totalFees: roundTo(trades.reduce((s, t) => s + t.fees, 0), 2)
    },
    equityCurve: sampledEquity,
    trades: trades.slice(-200)
  };
}
