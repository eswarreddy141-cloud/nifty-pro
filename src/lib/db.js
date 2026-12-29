// ============================================================
// Cloudflare D1 Database Helpers
// ============================================================

export function requireDb(env) {
  if (!env.DB) {
    throw new Error("D1 database binding (DB) is missing");
  }
  return env.DB;
}

export async function getSetting(env, key, defaultValue = null) {
  if (!env.DB) return defaultValue;
  try {
    const row = await env.DB
      .prepare("SELECT value FROM app_settings WHERE key = ?")
      .bind(key)
      .first();
    return row ? row.value : defaultValue;
  } catch {
    return defaultValue;
  }
}

export async function getAllSettings(env) {
  const defaults = {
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
  };
  if (!env.DB) return defaults;
  try {
    const { results } = await env.DB
      .prepare("SELECT key, value FROM app_settings")
      .all();
    const out = { ...defaults };
    for (const row of results || []) {
      out[row.key] = row.value;
    }
    return out;
  } catch {
    return defaults;
  }
}

export async function setSetting(env, key, value) {
  const db = requireDb(env);
  await db
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
    )
    .bind(String(key), String(value))
    .run();
}

export async function getInstrumentCache(env, cacheKey) {
  if (!env.DB) return null;
  try {
    const row = await env.DB
      .prepare("SELECT payload_json, expires_at FROM instrument_cache WHERE cache_key = ?")
      .bind(cacheKey)
      .first();
    if (!row) return null;
    if (Date.now() > Number(row.expires_at)) return null;
    return JSON.parse(row.payload_json);
  } catch {
    return null;
  }
}

export async function setInstrumentCache(env, cacheKey, payload, ttlSeconds = 21600) {
  if (!env.DB) return;
  try {
    const expiresAt = Date.now() + ttlSeconds * 1000;
    await env.DB
      .prepare(
        `INSERT INTO instrument_cache (cache_key, payload_json, expires_at)
         VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, expires_at = excluded.expires_at`
      )
      .bind(cacheKey, JSON.stringify(payload), expiresAt)
      .run();
  } catch {
    // Non-fatal if cache table is absent
  }
}

export async function ensurePaperAccount(env) {
  const db = requireDb(env);
  const initial = Number(env.DEFAULT_PAPER_CAPITAL || 100000);
  await db
    .prepare(
      `INSERT OR IGNORE INTO paper_account (id, initial_capital, available_capital, realized_pnl, currency)
       VALUES (1, ?, ?, 0, 'INR')`
    )
    .bind(initial, initial)
    .run();
  return await db
    .prepare("SELECT * FROM paper_account WHERE id = 1")
    .first();
}
