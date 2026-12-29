-- ============================================================
-- NIFTY SMART PRO v2.0 - Cloudflare D1 (SQLite) Schema
-- Run via: wrangler d1 execute nifty-smart-pro-db --file=./schema.sql
-- ============================================================

-- Paper Trading Account (single-user default id=1; extensible for multi-user)
CREATE TABLE IF NOT EXISTS paper_account (
  id INTEGER PRIMARY KEY,
  initial_capital REAL NOT NULL DEFAULT 100000,
  available_capital REAL NOT NULL DEFAULT 100000,
  realized_pnl REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO paper_account (id, initial_capital, available_capital, realized_pnl, currency)
VALUES (1, 100000, 100000, 0, 'INR');

-- Paper Trades (backward compatible with v1 columns + extended risk/journal fields)
CREATE TABLE IF NOT EXISTS paper_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market TEXT NOT NULL,
  symbol TEXT,
  instrument_key TEXT,
  provider TEXT NOT NULL DEFAULT 'coindcx',
  asset_class TEXT NOT NULL DEFAULT 'crypto',
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  entry_price REAL NOT NULL,
  exit_price REAL,
  quantity REAL NOT NULL,
  allocated_capital REAL NOT NULL,
  stop_loss REAL,
  initial_stop_loss REAL,
  trailing_sl_pct REAL,
  highest_price REAL,
  lowest_price REAL,
  target1 REAL,
  target2 REAL,
  target3 REAL,
  realized_pnl REAL,
  realized_pnl_pct REAL,
  fees REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED', 'CANCELLED')),
  exit_reason TEXT,
  signal_score INTEGER,
  timeframe TEXT,
  notes TEXT,
  tags TEXT,
  rating INTEGER,
  opened_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_paper_trades_status ON paper_trades(status);
CREATE INDEX IF NOT EXISTS idx_paper_trades_market ON paper_trades(market);
CREATE INDEX IF NOT EXISTS idx_paper_trades_opened_at ON paper_trades(opened_at DESC);

-- Application Settings (key/value store)
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO app_settings (key, value) VALUES
  ('live_trading_armed', 'false'),
  ('default_allocation', '10000'),
  ('max_open_paper_trades', '5'),
  ('max_live_order_value', '25000'),
  ('max_daily_live_orders', '5'),
  ('max_daily_live_loss', '5000'),
  ('default_paper_fee_bps', '5'),
  ('auto_paper_exit_enabled', 'true'),
  ('auto_paper_entry_enabled', 'false'),
  ('alert_cooldown_minutes', '15'),
  ('telegram_chat_id', ''),
  ('webhook_url', '');

-- Watchlist
CREATE TABLE IF NOT EXISTS watchlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  symbol TEXT NOT NULL UNIQUE,
  display_name TEXT,
  provider TEXT NOT NULL DEFAULT 'upstox',
  asset_class TEXT NOT NULL DEFAULT 'index',
  instrument_key TEXT,
  pair TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT OR IGNORE INTO watchlist (symbol, display_name, provider, asset_class, instrument_key, pair) VALUES
  ('NIFTY50', 'NIFTY 50', 'upstox', 'index', 'NSE_INDEX|Nifty 50', NULL),
  ('BANKNIFTY', 'BANK NIFTY', 'upstox', 'index', 'NSE_INDEX|Nifty Bank', NULL),
  ('FINNIFTY', 'FIN NIFTY', 'upstox', 'index', 'NSE_INDEX|Nifty Fin Service', NULL),
  ('BTCINR', 'Bitcoin / INR', 'coindcx', 'crypto', NULL, 'I-BTC_INR'),
  ('ETHINR', 'Ethereum / INR', 'coindcx', 'crypto', NULL, 'I-ETH_INR'),
  ('SOLINR', 'Solana / INR', 'coindcx', 'crypto', NULL, 'I-SOL_INR');

-- Alert Rules
CREATE TABLE IF NOT EXISTS alert_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  market TEXT NOT NULL,
  timeframe TEXT NOT NULL DEFAULT '5m',
  condition_type TEXT NOT NULL CHECK (condition_type IN ('SIGNAL_BUY', 'SIGNAL_SELL', 'PRICE_ABOVE', 'PRICE_BELOW', 'RSI_ABOVE', 'RSI_BELOW', 'SCORE_ABOVE')),
  threshold REAL,
  channel TEXT NOT NULL DEFAULT 'all' CHECK (channel IN ('all', 'telegram', 'webhook', 'log')),
  enabled INTEGER NOT NULL DEFAULT 1,
  last_triggered_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Alert History
CREATE TABLE IF NOT EXISTS alert_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id INTEGER,
  market TEXT NOT NULL,
  timeframe TEXT,
  event_type TEXT NOT NULL,
  message TEXT NOT NULL,
  channel TEXT NOT NULL,
  delivery_status TEXT NOT NULL,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_alert_history_created ON alert_history(created_at DESC);

-- Saved Backtest Runs
CREATE TABLE IF NOT EXISTS backtest_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT,
  market TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  strategy TEXT NOT NULL,
  params_json TEXT NOT NULL,
  metrics_json TEXT NOT NULL,
  equity_json TEXT NOT NULL,
  trades_count INTEGER NOT NULL DEFAULT 0,
  net_pnl REAL NOT NULL DEFAULT 0,
  win_rate REAL NOT NULL DEFAULT 0,
  max_drawdown_pct REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_backtest_runs_created ON backtest_runs(created_at DESC);

-- Live Order Audit Log (both dry-run simulations and real Upstox orders)
CREATE TABLE IF NOT EXISTS live_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  broker_order_id TEXT,
  market TEXT,
  instrument_key TEXT NOT NULL,
  trading_symbol TEXT,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('BUY', 'SELL')),
  order_type TEXT NOT NULL CHECK (order_type IN ('MARKET', 'LIMIT', 'SL', 'SL-M')),
  product TEXT NOT NULL CHECK (product IN ('I', 'D', 'CO', 'OCO')),
  quantity INTEGER NOT NULL,
  price REAL,
  trigger_price REAL,
  estimated_value REAL,
  dry_run INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  request_json TEXT,
  response_json TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_live_orders_created ON live_orders(created_at DESC);

-- Cached Instrument Resolutions (e.g. dynamic current-month futures key)
CREATE TABLE IF NOT EXISTS instrument_cache (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
