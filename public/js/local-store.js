// ============================================================
// Client-Side Persistent Store (localStorage)
// Automatically activates ONLY when the backend has no D1 DB
// (e.g. on Vercel without an external database attached).
// Supports Paper Trading (full lifecycle + SL/TSL/Analytics),
// Watchlist, Alert Rules/History, Saved Backtests & Settings.
// ============================================================

const STORE_KEY = "nsp_local_db_v2";

const DEFAULT_STATE = {
  account: {
    id: 1,
    initial_capital: 100000,
    available_capital: 100000,
    realized_pnl: 0,
    currency: "INR",
    updated_at: new Date().toISOString()
  },
  nextTradeId: 1,
  trades: [],
  watchlist: [
    { id: 1, symbol: "NIFTY50", display_name: "NIFTY 50", provider: "upstox", asset_class: "index" },
    { id: 2, symbol: "BANKNIFTY", display_name: "BANK NIFTY", provider: "upstox", asset_class: "index" },
    { id: 3, symbol: "SENSEX", display_name: "BSE SENSEX", provider: "upstox", asset_class: "index" },
    { id: 4, symbol: "BTCINR", display_name: "Bitcoin / INR", provider: "coindcx", asset_class: "crypto" },
    { id: 5, symbol: "ETHINR", display_name: "Ethereum / INR", provider: "coindcx", asset_class: "crypto" }
  ],
  nextAlertId: 1,
  alertRules: [],
  alertHistory: [],
  nextBacktestId: 1,
  backtests: [],
  settings: {
    live_trading_armed: "false",
    default_allocation: "10000",
    max_open_paper_trades: "5",
    max_live_order_value: "25000",
    max_daily_live_orders: "5",
    max_daily_live_loss: "5000",
    default_paper_fee_bps: "5",
    auto_paper_exit_enabled: "true",
    auto_paper_entry_enabled: "false",
    alert_cooldown_minutes: "15",
    telegram_chat_id: "",
    webhook_url: ""
  }
};

function round2(n) {
  return Number.isFinite(Number(n)) ? Math.round(Number(n) * 100) / 100 : 0;
}

function round4(n) {
  return Number.isFinite(Number(n)) ? Math.round(Number(n) * 10000) / 10000 : 0;
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return JSON.parse(JSON.stringify(DEFAULT_STATE));
    const parsed = JSON.parse(raw);
    return {
      ...JSON.parse(JSON.stringify(DEFAULT_STATE)),
      ...parsed,
      account: { ...DEFAULT_STATE.account, ...(parsed.account || {}) },
      settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) }
    };
  } catch {
    return JSON.parse(JSON.stringify(DEFAULT_STATE));
  }
}

function saveState(state) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

function pushAlertHistory(state, { market, eventType, message }) {
  state.alertHistory.unshift({
    id: Date.now() + Math.floor(Math.random() * 1000),
    market: market || "SYSTEM",
    event_type: eventType || "INFO",
    message,
    channel: "local",
    delivery_status: "LOGGED",
    created_at: new Date().toISOString()
  });
  state.alertHistory = state.alertHistory.slice(0, 100);
}

async function fetchTradeLivePrice(trade) {
  // Option contracts carry NSE_FO|... or BSE_FO|... keys — fetch REAL option premium LTP!
  const key = String(trade.instrument_key || "");
  if (key.startsWith("NSE_FO|") || key.startsWith("BSE_FO|")) {
    const res = await fetch(`/api/option-ltp?instrument_key=${encodeURIComponent(key)}`, { cache: "no-store" });
    const data = await res.json();
    const quote = Object.values(data.data || {})[0];
    const ltp = Number(quote?.last_price);
    if (!res.ok || !data.connected || !Number.isFinite(ltp) || ltp <= 0) {
      throw new Error(data.error || `Live option premium unavailable for ${trade.symbol || key}`);
    }
    return ltp;
  }
  return await fetchLivePriceDirect(trade.market);
}

async function fetchLivePriceDirect(market) {
  const res = await fetch(`/api/live-price?market=${encodeURIComponent(market)}`, { cache: "no-store" });
  const data = await res.json();
  if (!res.ok || !data.connected || !Number.isFinite(Number(data.price))) {
    throw new Error(data.error || `Live price unavailable for ${market}`);
  }
  return Number(data.price);
}

async function fetchIndicatorsDirect(market, timeframe = "5m", mode = "balanced") {
  const res = await fetch(
    `/api/indicators?market=${encodeURIComponent(market)}&timeframe=${encodeURIComponent(timeframe)}&mode=${encodeURIComponent(mode)}`,
    { cache: "no-store" }
  );
  const data = await res.json();
  if (!res.ok || !data.connected) {
    throw new Error(data.error || `Signal data unavailable for ${market}`);
  }
  return data;
}

function closeTradeInState(state, trade, exitPrice, exitReason, feeBps) {
  const entry = Number(trade.entry_price);
  const qty = Number(trade.quantity);
  const allocated = Number(trade.allocated_capital);
  const grossPnl = trade.side === "BUY" ? (exitPrice - entry) * qty : (entry - exitPrice) * qty;
  const exitFee = exitPrice * qty * (feeBps / 10000);
  const totalFees = Number(trade.fees || 0) + exitFee;
  const netPnl = grossPnl - totalFees;
  const pnlPct = allocated > 0 ? (netPnl / allocated) * 100 : 0;
  const creditAmount = Math.max(0, allocated + grossPnl - exitFee);

  trade.status = "CLOSED";
  trade.exit_price = round4(exitPrice);
  trade.realized_pnl = round2(netPnl);
  trade.realized_pnl_pct = round2(pnlPct);
  trade.fees = round2(totalFees);
  trade.exit_reason = exitReason || "MANUAL";
  trade.closed_at = new Date().toISOString();
  trade.updated_at = new Date().toISOString();

  state.account.available_capital = round2(Number(state.account.available_capital) + creditAmount);
  state.account.realized_pnl = round2(Number(state.account.realized_pnl) + netPnl);
  state.account.updated_at = new Date().toISOString();

  return {
    tradeId: trade.id,
    market: trade.market,
    side: trade.side,
    entryPrice: entry,
    exitPrice: round4(exitPrice),
    exitReason: trade.exit_reason,
    grossPnl: round2(grossPnl),
    fees: round2(totalFees),
    netPnl: round2(netPnl),
    pnlPct: round2(pnlPct),
    creditAmount: round2(creditAmount)
  };
}

function parseBody(options) {
  if (!options?.body) return {};
  if (typeof options.body === "string") {
    try { return JSON.parse(options.body); } catch { return {}; }
  }
  return options.body;
}

function makeErr(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const HANDLED_PREFIXES = [
  "/api/paper-account",
  "/api/paper-trades",
  "/api/paper-entry",
  "/api/paper-exit",
  "/api/paper-modify",
  "/api/paper-journal",
  "/api/paper-analytics",
  "/api/paper-tick",
  "/api/paper-reset",
  "/api/watchlist",
  "/api/alerts",
  "/api/backtests",
  "/api/settings"
];

export function isLocalHandledPath(path) {
  const pathname = path.split("?")[0];
  return HANDLED_PREFIXES.includes(pathname) || pathname === "/api/alerts/history";
}

export async function handleLocalRequest(path, options = {}) {
  const url = new URL(path, "http://local.app");
  const pathname = url.pathname;
  const method = String(options.method || "GET").toUpperCase();
  const body = parseBody(options);
  const state = loadState();
  const feeBps = Number(state.settings.default_paper_fee_bps || 5);

  // ---- /api/paper-account ----
  if (pathname === "/api/paper-account") {
    const openTrades = state.trades.filter((t) => t.status === "OPEN").sort((a, b) => b.id - a.id);
    const closed = state.trades.filter((t) => t.status === "CLOSED");
    const wins = closed.filter((t) => Number(t.realized_pnl) > 0);
    const losses = closed.filter((t) => Number(t.realized_pnl) <= 0);
    const totalPnl = closed.reduce((s, t) => s + Number(t.realized_pnl || 0), 0);
    const totalFees = closed.reduce((s, t) => s + Number(t.fees || 0), 0);
    const allocatedInOpen = openTrades.reduce((s, t) => s + Number(t.allocated_capital || 0), 0);
    const equity = Number(state.account.available_capital || 0) + allocatedInOpen;
    const init = Number(state.account.initial_capital || 100000);

    return {
      connected: true,
      storage: "browser_local",
      tradingMode: "PAPER_ONLY",
      account: state.account,
      summary: {
        equity: round2(equity),
        allocatedInOpen: round2(allocatedInOpen),
        totalReturnPct: init > 0 ? round2(((equity - init) / init) * 100) : 0,
        openCount: openTrades.length,
        totalClosed: closed.length,
        wins: wins.length,
        losses: losses.length,
        winRate: closed.length ? round2((wins.length / closed.length) * 100) : 0,
        totalRealizedPnl: round2(totalPnl),
        totalFees: round2(totalFees)
      },
      openTrades
    };
  }

  // ---- /api/paper-trades ----
  if (pathname === "/api/paper-trades") {
    const status = (url.searchParams.get("status") || "ALL").toUpperCase();
    const market = (url.searchParams.get("market") || "").toUpperCase();
    const limit = Number(url.searchParams.get("limit") || 100);
    let rows = [...state.trades].sort((a, b) => b.id - a.id);
    if (["OPEN", "CLOSED", "CANCELLED"].includes(status)) {
      rows = rows.filter((t) => t.status === status);
    }
    if (market) rows = rows.filter((t) => t.market === market);
    rows = rows.slice(0, limit);
    return { connected: true, storage: "browser_local", count: rows.length, trades: rows };
  }

  // ---- /api/paper-entry ----
  if (pathname === "/api/paper-entry" && method === "POST") {
    const market = String(body.market || "BTCINR").toUpperCase();
    const timeframe = body.timeframe || "5m";
    const mode = String(body.mode || "manual").toLowerCase();
    const allocation = Number(body.allocation || state.settings.default_allocation || 10000);
    const maxOpen = Number(state.settings.max_open_paper_trades || 5);

    if (!Number.isFinite(allocation) || allocation < 100) {
      throw makeErr("Invalid allocation amount (minimum ₹100)", 400);
    }
    if (Number(state.account.available_capital) < allocation) {
      throw makeErr(`Insufficient virtual capital (Available: ₹${round2(state.account.available_capital)})`, 409);
    }
    const openCount = state.trades.filter((t) => t.status === "OPEN").length;
    if (openCount >= maxOpen) {
      throw makeErr(`Maximum open paper trades reached (${maxOpen})`, 409);
    }

    let side, price, stopLoss, target1, target2, target3 = null, signalName = "MANUAL", signalScore = null;
    const trailingSlPct = Number(body.trailingSlPct || 0) || null;

    if (mode === "signal") {
      const ind = await fetchIndicatorsDirect(market, timeframe, "balanced");
      if (!ind.side || ind.signal === "WAIT") {
        throw makeErr(`No confirmed signal yet (${ind.reason || "WAIT"})`, 409);
      }
      side = ind.side;
      price = Number(ind.price);
      signalName = ind.signal;
      signalScore = ind.score;
      stopLoss = ind.tradePlan?.stopLoss ?? round4(side === "BUY" ? price * 0.985 : price * 1.015);
      target1 = ind.tradePlan?.target1 ?? round4(side === "BUY" ? price * 1.02 : price * 0.98);
      target2 = ind.tradePlan?.target2 ?? round4(side === "BUY" ? price * 1.035 : price * 0.965);
      target3 = ind.tradePlan?.target3 ?? null;
    } else {
      side = String(body.side || "BUY").toUpperCase();
      if (!["BUY", "SELL"].includes(side)) throw makeErr("side must be BUY or SELL", 400);
      price = Number(body.entryPrice) > 0 ? Number(body.entryPrice) : await fetchLivePriceDirect(market);
      stopLoss = body.stopLoss !== undefined && body.stopLoss !== null && body.stopLoss !== ""
        ? Number(body.stopLoss)
        : round4(side === "BUY" ? price * 0.985 : price * 1.015);
      target1 = body.target1 !== undefined && body.target1 !== null && body.target1 !== ""
        ? Number(body.target1)
        : round4(side === "BUY" ? price * 1.025 : price * 0.975);
      target2 = body.target2 !== undefined && body.target2 !== null && body.target2 !== ""
        ? Number(body.target2)
        : round4(side === "BUY" ? price * 1.045 : price * 0.955);
      target3 = body.target3 !== undefined && body.target3 !== null && body.target3 !== ""
        ? Number(body.target3)
        : null;
    }

    const dup = state.trades.find((t) => t.status === "OPEN" && t.market === market);
    if (dup && !body.allowDuplicate) {
      throw makeErr(`Open paper trade already exists for ${market} (#${dup.id}). Close it first or use Edit.`, 409);
    }

    const entryFee = round2(allocation * (feeBps / 10000));
    const quantity = Number(body.quantity) > 0 ? Number(body.quantity) : (allocation / price);
    const tradeId = state.nextTradeId++;
    const now = new Date().toISOString();

    const trade = {
      id: tradeId,
      market,
      symbol: body.symbol || market,
      instrument_key: body.instrumentKey || null,
      side,
      entry_price: round4(price),
      exit_price: null,
      quantity,
      allocated_capital: round2(allocation),
      stop_loss: stopLoss,
      initial_stop_loss: stopLoss,
      trailing_sl_pct: trailingSlPct,
      highest_price: round4(price),
      lowest_price: round4(price),
      target1,
      target2,
      target3,
      fees: entryFee,
      realized_pnl: null,
      realized_pnl_pct: null,
      status: "OPEN",
      exit_reason: null,
      signal_score: signalScore,
      timeframe,
      notes: body.notes || "",
      tags: body.tags || "",
      rating: null,
      opened_at: now,
      closed_at: null,
      updated_at: now
    };

    state.account.available_capital = round2(Number(state.account.available_capital) - allocation);
    state.account.updated_at = now;
    state.trades.push(trade);
    pushAlertHistory(state, {
      market,
      eventType: "PAPER_ENTRY",
      message: `Paper ${side} ${market} OPENED (${signalName}) @ ₹${round2(price)} | SL: ₹${stopLoss} | T1: ₹${target1}`
    });
    saveState(state);

    return {
      ok: true,
      connected: true,
      storage: "browser_local",
      tradeId,
      market,
      side,
      signal: signalName,
      entryPrice: round4(price),
      quantity,
      allocation: round2(allocation),
      entryFee,
      stopLoss,
      target1,
      target2,
      target3,
      message: "Paper trade opened (saved locally in browser)"
    };
  }

  // ---- /api/paper-exit ----
  if (pathname === "/api/paper-exit" && method === "POST") {
    const tradeId = Number(body.tradeId || body.id);
    const trade = state.trades.find((t) => t.id === tradeId && t.status === "OPEN");
    if (!trade) throw makeErr("Open paper trade not found", 404);
    const exitPrice = Number(body.exitPrice) > 0
      ? Number(body.exitPrice)
      : await fetchTradeLivePrice(trade);
    const res = closeTradeInState(state, trade, exitPrice, body.reason || "MANUAL", feeBps);
    pushAlertHistory(state, {
      market: trade.market,
      eventType: `PAPER_EXIT_${res.exitReason}`,
      message: `Paper ${trade.side} ${trade.market} CLOSED (${res.exitReason}) @ ₹${res.exitPrice} | P&L: ₹${res.netPnl} (${res.pnlPct}%)`
    });
    saveState(state);
    return { ok: true, connected: true, storage: "browser_local", ...res };
  }

  // ---- /api/paper-modify or /api/paper-journal ----
  if (pathname === "/api/paper-modify" || pathname === "/api/paper-journal") {
    const tradeId = Number(body.tradeId || body.id);
    const trade = state.trades.find((t) => t.id === tradeId);
    if (!trade) throw makeErr("Paper trade not found", 404);
    if (trade.status === "OPEN") {
      if (body.stopLoss !== undefined) trade.stop_loss = body.stopLoss === null || body.stopLoss === "" ? null : Number(body.stopLoss);
      if (body.trailingSlPct !== undefined) trade.trailing_sl_pct = body.trailingSlPct === null || body.trailingSlPct === "" ? null : Number(body.trailingSlPct);
      if (body.target1 !== undefined) trade.target1 = body.target1 === null || body.target1 === "" ? null : Number(body.target1);
      if (body.target2 !== undefined) trade.target2 = body.target2 === null || body.target2 === "" ? null : Number(body.target2);
      if (body.target3 !== undefined) trade.target3 = body.target3 === null || body.target3 === "" ? null : Number(body.target3);
    }
    if (body.notes !== undefined) trade.notes = String(body.notes || "");
    if (body.tags !== undefined) trade.tags = String(body.tags || "");
    if (body.rating !== undefined) trade.rating = body.rating ? Math.max(1, Math.min(5, Math.round(Number(body.rating)))) : null;
    trade.updated_at = new Date().toISOString();
    saveState(state);
    return { ok: true, connected: true, trade };
  }

  // ---- /api/paper-tick ----
  if (pathname === "/api/paper-tick" && method === "POST") {
    const openTrades = state.trades.filter((t) => t.status === "OPEN");
    const closed = [];
    const updated = [];
    for (const t of openTrades) {
      let price;
      try { price = await fetchTradeLivePrice(t); } catch { continue; }
      const isBuy = t.side === "BUY";
      t.highest_price = Math.max(Number(t.highest_price || t.entry_price), price);
      t.lowest_price = Math.min(Number(t.lowest_price || t.entry_price), price);
      const trail = Number(t.trailing_sl_pct || 0);
      if (trail > 0) {
        if (isBuy) {
          const cand = round4(t.highest_price * (1 - trail / 100));
          if (t.stop_loss === null || cand > t.stop_loss) { t.stop_loss = cand; updated.push(t.id); }
        } else {
          const cand = round4(t.lowest_price * (1 + trail / 100));
          if (t.stop_loss === null || cand < t.stop_loss) { t.stop_loss = cand; updated.push(t.id); }
        }
      }
      const target = t.target3 ?? t.target2 ?? t.target1;
      let reason = null;
      if (isBuy) {
        if (t.stop_loss !== null && price <= t.stop_loss) reason = trail > 0 ? "TRAILING_SL" : "STOP_LOSS";
        else if (target !== null && price >= target) reason = "TARGET";
      } else {
        if (t.stop_loss !== null && price >= t.stop_loss) reason = trail > 0 ? "TRAILING_SL" : "STOP_LOSS";
        else if (target !== null && price <= target) reason = "TARGET";
      }
      if (reason) closed.push(closeTradeInState(state, t, price, reason, feeBps));
    }
    saveState(state);
    return { ok: true, connected: true, checked: openTrades.length, closed, updated };
  }

  // ---- /api/paper-reset ----
  if (pathname === "/api/paper-reset" && method === "POST") {
    const cap = Number(body.initialCapital || 100000);
    state.account = {
      id: 1,
      initial_capital: cap,
      available_capital: cap,
      realized_pnl: 0,
      currency: "INR",
      updated_at: new Date().toISOString()
    };
    if (body.clearTrades) {
      state.trades = [];
      state.nextTradeId = 1;
    }
    saveState(state);
    return { ok: true, connected: true, account: state.account };
  }

  // ---- /api/paper-analytics ----
  if (pathname === "/api/paper-analytics") {
    const closed = state.trades.filter((t) => t.status === "CLOSED").sort((a, b) => a.id - b.id);
    const wins = closed.filter((t) => Number(t.realized_pnl) > 0);
    const losses = closed.filter((t) => Number(t.realized_pnl) <= 0);
    const grossWin = wins.reduce((s, t) => s + Number(t.realized_pnl || 0), 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + Number(t.realized_pnl || 0), 0));
    const netPnl = closed.reduce((s, t) => s + Number(t.realized_pnl || 0), 0);
    let running = Number(state.account.initial_capital || 100000);
    let peak = running;
    let maxDdPct = 0;
    const equityCurve = [{ time: "Start", equity: round2(running), pnl: 0 }];
    const byMarket = {};

    for (const t of closed) {
      const pnl = Number(t.realized_pnl || 0);
      running += pnl;
      if (running > peak) peak = running;
      const dd = peak > 0 ? ((peak - running) / peak) * 100 : 0;
      if (dd > maxDdPct) maxDdPct = dd;
      equityCurve.push({ time: t.closed_at || t.opened_at, equity: round2(running), pnl: round2(pnl), market: t.market });
      if (!byMarket[t.market]) byMarket[t.market] = { market: t.market, trades: 0, wins: 0, netPnl: 0 };
      byMarket[t.market].trades += 1;
      if (pnl > 0) byMarket[t.market].wins += 1;
      byMarket[t.market].netPnl = round2(byMarket[t.market].netPnl + pnl);
    }

    return {
      connected: true,
      storage: "browser_local",
      metrics: {
        totalTrades: closed.length,
        wins: wins.length,
        losses: losses.length,
        winRate: closed.length ? round2((wins.length / closed.length) * 100) : 0,
        netPnl: round2(netPnl),
        grossWin: round2(grossWin),
        grossLoss: round2(grossLoss),
        profitFactor: grossLoss > 0 ? round2(grossWin / grossLoss) : (grossWin > 0 ? 99 : 0),
        avgWin: wins.length ? round2(grossWin / wins.length) : 0,
        avgLoss: losses.length ? round2(grossLoss / losses.length) : 0,
        expectancy: closed.length ? round2(netPnl / closed.length) : 0,
        maxDrawdownPct: round2(maxDdPct),
        totalFees: round2(closed.reduce((s, t) => s + Number(t.fees || 0), 0))
      },
      byMarket: Object.values(byMarket),
      equityCurve
    };
  }

  // ---- /api/watchlist ----
  if (pathname === "/api/watchlist") {
    if (method === "GET") return { connected: true, items: state.watchlist };
    if (method === "POST") {
      const sym = String(body.symbol || body.market || "").toUpperCase();
      if (sym && !state.watchlist.find((w) => w.symbol === sym)) {
        state.watchlist.push({ id: Date.now(), symbol: sym, display_name: sym });
        saveState(state);
      }
      return { ok: true, connected: true, items: state.watchlist };
    }
    if (method === "DELETE") {
      const sym = (url.searchParams.get("symbol") || "").toUpperCase();
      state.watchlist = state.watchlist.filter((w) => w.symbol !== sym);
      saveState(state);
      return { ok: true, connected: true, items: state.watchlist };
    }
  }

  // ---- /api/alerts & /api/alerts/history ----
  if (pathname === "/api/alerts/history") {
    return { connected: true, history: state.alertHistory };
  }
  if (pathname === "/api/alerts") {
    if (method === "GET") return { connected: true, rules: state.alertRules };
    if (method === "POST") {
      const rule = {
        id: state.nextAlertId++,
        name: body.name || `${body.market} ${body.conditionType}`,
        market: body.market || "NIFTY50",
        timeframe: body.timeframe || "5m",
        condition_type: body.conditionType || "SIGNAL_BUY",
        threshold: body.threshold ?? null,
        channel: body.channel || "log",
        enabled: 1,
        created_at: new Date().toISOString()
      };
      state.alertRules.unshift(rule);
      saveState(state);
      return { ok: true, connected: true, rule };
    }
    if (method === "PATCH") {
      const r = state.alertRules.find((x) => x.id === Number(body.id));
      if (r) { r.enabled = body.enabled ? 1 : 0; saveState(state); }
      return { ok: true, connected: true };
    }
    if (method === "DELETE") {
      const id = Number(url.searchParams.get("id"));
      state.alertRules = state.alertRules.filter((x) => x.id !== id);
      saveState(state);
      return { ok: true, connected: true };
    }
  }

  // ---- /api/backtests ----
  if (pathname === "/api/backtests") {
    if (method === "GET") return { connected: true, runs: state.backtests };
    if (method === "DELETE") {
      const id = Number(url.searchParams.get("id"));
      state.backtests = state.backtests.filter((x) => x.id !== id);
      saveState(state);
      return { ok: true, connected: true };
    }
  }

  // ---- /api/settings ----
  if (pathname === "/api/settings") {
    if (method === "GET") {
      return { connected: true, authenticated: true, settings: state.settings, storage: "browser_local" };
    }
    if (method === "PUT" || method === "POST") {
      for (const [k, v] of Object.entries(body || {})) {
        state.settings[k] = String(v);
      }
      saveState(state);
      return { ok: true, connected: true, settings: state.settings };
    }
  }

  throw makeErr(`Unhandled local route: ${pathname}`, 404);
}
