# NIFTY SMART PRO v2.0

A modular, full-stack **Cloudflare Workers + D1** multi-market trading signal, option chain analyzer, backtester, automated paper trading engine, and dual-locked **Upstox** live execution terminal.

> **Safety Notice:** Paper trading and dry-run simulation are **enabled by default**. Live broker orders to Upstox are **disabled by default** and require **two independent locks** (`LIVE_TRADING_ENABLED="true"` Worker env var **and** the in-app Armed switch) plus explicit per-order confirmation.

---

## Architecture

```text
├── wrangler.toml                 # Cloudflare Worker config, D1, [assets], 5m Cron Trigger
├── package.json                  # Wrangler dev/deploy/D1 scripts
├── schema.sql                    # Full D1 SQLite schema
├── index.js                      # Thin re-export of ./src/index.js (backward compatible)
├── legacy/
│   └── index.original.js         # Exact backup of original v1 monolith (2,534 lines)
├── src/
│   ├── index.js                  # Entry point: fetch() router + scheduled() Cron handler
│   ├── config/markets.js         # Market registry (NSE indices, equities, CoinDCX crypto)
│   ├── lib/
│   │   ├── http.js               # JSON/CORS/cache/timeout/IST-UTC helpers
│   │   ├── auth.js               # Constant-time Bearer admin auth & safety checks
│   │   ├── db.js                 # D1 settings, cache & account helpers
│   │   ├── indicators.js         # SMA-seeded EMA, Wilder RSI, MACD, BB, ATR, Supertrend, VWAP, Gann, Swings
│   │   ├── signals.js            # Unified signal engine (-100..+100 score + strict confluence + trade plan)
│   │   ├── options.js            # Black-Scholes Greeks, IV solver, PCR, Max Pain, OI buildup
│   │   ├── backtest.js           # Walk-forward strategy backtester
│   │   └── alerts.js             # Telegram Bot API + Webhook dispatcher + D1 audit log
│   ├── providers/
│   │   ├── upstox.js             # Upstox v2/v3 (LTP, quotes, multi-TF candles, dynamic futures, option chain, live orders)
│   │   └── coindcx.js            # CoinDCX public API (candles & tickers for BTC/ETH/SOL/XRP/DOGE)
│   └── routes/
│       ├── system.js             # /health, /api/markets, /api/settings, /api/auth/verify
│       ├── market.js             # /api/live-price, /api/quote, /api/candles, /api/futures-candles, /api/swing-levels, /api/indicators, /api/nifty-future, /api/btc-*
│       ├── options.js            # /api/option-contracts, /api/auto-option, /api/option-ltp, /api/option-chain
│       ├── scanner.js            # /api/scanner, /api/watchlist
│       ├── paper.js              # /api/paper-account, /api/paper-trades, /api/paper-entry, /api/paper-exit, /api/paper-modify, /api/paper-journal, /api/paper-analytics, /api/paper-tick, /api/paper-reset
│       ├── backtest.js           # /api/backtest, /api/backtests
│       ├── alerts.js             # /api/alerts, /api/alerts/history, /api/alerts/test
│       └── live.js               # /api/live/status, /funds, /positions, /holdings, /orders, /order, /cancel
└── public/
    ├── index.html                # Single-Page App shell (zero-build ES modules)
    ├── css/styles.css            # Responsive institutional dark terminal UI
    └── js/
        ├── api.js                # API client, formatters, toasts
        ├── charts.js             # Lightweight Charts wrapper + HTML5 Canvas fallback
        ├── app.js                # Router, ticker tape, auth modal, market status
        └── views/                # 8 full views: dashboard, chart, options, scanner, paper, backtest, live, alerts
```

---

## Features

- **Multi-Market Support**:
  - **NSE Indices**: `NIFTY50`, `BANKNIFTY`, `FINNIFTY`, `MIDCPNIFTY` (with Options & Futures)
  - **NSE Equities**: `RELIANCE`, `TCS`, `HDFCBANK`, `INFY`, `ICICIBANK`, `SBIN`
  - **Crypto (INR via CoinDCX)**: `BTCINR`, `ETHINR`, `SOLINR`, `XRPINR`, `DOGEINR`
- **Interactive Charts & Indicators**: Candlesticks + Volume + toggleable EMA 9/21/50, session VWAP, Bollinger Bands, Supertrend, Gann S/R, Swing S/R, plus RSI(14) sub-chart.
- **Option Chain Analyzer**: Full Call/Put ladder with OI bars, OI change, Black-Scholes **Delta / Gamma / Theta / Vega**, implied volatility solver, **PCR (OI & Volume)**, **Max Pain**, Support/Resistance OI walls, and ATM/ITM/OTM tagging.
- **Multi-Timeframe Scanner & Watchlist**: Scan Indian indices, equities, and crypto across `5m`, `15m`, `30m`, `1h`, and `1d` sorted by confluence score.
- **Automated Paper Trading Engine**: Virtual capital tracking, atomic D1 entry & exit, Trailing Stop-Loss, automated SL/TP monitoring via **5-minute Cron Trigger**, Trade Journal (notes/tags/star ratings), and P&L Analytics (profit factor, expectancy, drawdown, equity curve).
- **Strategy Backtester**: Walk-forward simulation for `Confluence`, `EMA 9/21 Cross`, `RSI Mean Reversion`, and `Supertrend Flip` strategies with fees, trailing SL, equity curve, and saved D1 history.
- **Alerts & Notifications**: Rule builder for signal, price, RSI, and score triggers with cooldown deduplication; supports **Telegram**, **Discord/Generic Webhooks**, and **Browser Notifications**.
- **Guarded Live Upstox Execution**: Order ticket with default **Dry-Run** mode, dual safety lock, server-side risk caps (max order value & daily order count), broker funds/positions/holdings/order book, and full audit log.

---

## Fixes Over v1

1. **Fixed `/api/swing-levels` bug**: Now actually fetches `15m`, `30m`, and `1h` candles instead of hardcoding `minutes/5`.
2. **Removed hardcoded futures key `NSE_FO|58875`**: Dynamically resolves and caches the active current-month futures contract per index in D1 (`instrument_cache`).
3. **Consistent indicator math**: Unified **SMA-seeded EMA** and **Wilder's Smoothed RSI(14)** across all markets.
4. **Same-instrument NIFTY signals**: Futures candles are used together for EMA/RSI/VWAP/Volume/Gann instead of mixing Spot indicators with Futures price/VWAP.
5. **Completed candles only**: Prevents mid-candle repainting across indicators, signals, scanner, and paper trading.
6. **Scale-aware Gann levels**: Adapts sqrt-space step to ATR for high-priced assets (BTC) and low-priced assets (DOGE/equities).
7. **Complete paper lifecycle**: Added exit, modify SL/TSL/targets, Cron auto-exit, journal, analytics, and reset endpoints.
8. **Security & HTTP correctness**: Constant-time admin auth, protected `/api/test-upstox`, proper HTTP error status codes, JSON 404 for unknown `/api/*`, and CORS support.
9. **Fixed malformed HTML**: Replaced duplicated `<div class="grid">`, `<div class="card">`, and orphan `<tr>` tags with a clean responsive SPA.

---

## Quick Setup & Deployment

Requires [Node.js](https://nodejs.org/) (v18+) and Wrangler CLI.

```bash
# 1. Install Wrangler
npm install

# 2. Authenticate with Cloudflare
npx wrangler login

# 3. Create D1 database
npx wrangler d1 create nifty-smart-pro-db
# Copy the returned database_id into wrangler.toml

# 4. Initialize database schema (remote and/or local)
npm run db:init:remote
npm run db:init:local

# 5. Set Worker secrets
npx wrangler secret put UPSTOX_ACCESS_TOKEN
npx wrangler secret put PAPER_ADMIN_KEY
# Optional alerts:
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID
npx wrangler secret put ALERT_WEBHOOK_URL

# 6. Run locally or deploy
npm run dev
npm run deploy
```

### Enabling Live Upstox Orders (Optional & High Risk)
1. Set `LIVE_TRADING_ENABLED = "true"` in `wrangler.toml` (or Cloudflare Dashboard Variables) and redeploy.
2. Unlock Admin in the terminal UI with your `PAPER_ADMIN_KEY`.
3. Open **Live Execution**, verify risk limits (`max_live_order_value`, `max_daily_live_orders`), and toggle **Arm Switch**.
4. Uncheck **Dry-Run Mode** on the order ticket and confirm the modal prompt.

---

## Key Environment Variables & Secrets

| Name | Type | Description |
|---|---|---|
| `DB` | D1 Binding | Cloudflare D1 database (`nifty-smart-pro-db`) |
| `ASSETS` | Assets Binding | Serves `./public` SPA files |
| `UPSTOX_ACCESS_TOKEN` | Secret | Daily Upstox API bearer token |
| `PAPER_ADMIN_KEY` | Secret | Admin key for write/trading/settings endpoints (alias: `ADMIN_KEY`) |
| `LIVE_TRADING_ENABLED` | Var | Must be `"true"` to allow real Upstox order placement (default `"false"`) |
| `DEFAULT_PAPER_CAPITAL` | Var | Initial virtual capital in INR (default `"100000"`) |
| `TELEGRAM_BOT_TOKEN` | Secret | Optional Telegram Bot token for alerts |
| `TELEGRAM_CHAT_ID` | Secret | Optional Telegram chat ID for alerts |
| `ALERT_WEBHOOK_URL` | Secret | Optional Discord/Slack/HTTP webhook URL |
