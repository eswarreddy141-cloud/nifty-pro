// ============================================================
// NIFTY SMART PRO v2.0 - Zero-Dependency Local Dev Server
// Runs the EXACT Cloudflare Worker (src/index.js) on Node.js
// with built-in node:sqlite as a local D1 adapter.
// Useful when Cloudflare's workerd.exe cannot run (e.g. missing
// Windows VC++ 2015-2022 Redistributable DLLs).
// ============================================================

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import worker from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const SCHEMA_PATH = path.join(ROOT, "schema.sql");
const DB_DIR = path.join(ROOT, ".wrangler", "node-local");
const DB_PATH = path.join(DB_DIR, "nifty-smart-pro.sqlite");
const PORT = Number(process.env.PORT || 8787);

// ---- Lightweight MIME map for ./public static assets ----
const MIME_TYPES = {
  ".html": "text/html; charset=UTF-8",
  ".css": "text/css; charset=UTF-8",
  ".js": "application/javascript; charset=UTF-8",
  ".mjs": "application/javascript; charset=UTF-8",
  ".json": "application/json; charset=UTF-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=UTF-8"
};

// ---- In-memory caches.default polyfill ----
if (!globalThis.caches) {
  const store = new Map();
  globalThis.caches = {
    default: {
      async match(req) {
        const key = typeof req === "string" ? req : req.url;
        const entry = store.get(key);
        if (!entry) return undefined;
        if (Date.now() > entry.expiresAt) {
          store.delete(key);
          return undefined;
        }
        return new Response(entry.body, {
          status: entry.status,
          headers: entry.headers
        });
      },
      async put(req, res) {
        const key = typeof req === "string" ? req : req.url;
        const cc = res.headers.get("Cache-Control") || "";
        const m = cc.match(/max-age=(\d+)/i);
        const ttlSec = m ? Number(m[1]) : 30;
        if (ttlSec <= 0) return;
        const body = await res.clone().arrayBuffer();
        store.set(key, {
          body,
          status: res.status,
          headers: Object.fromEntries(res.headers.entries()),
          expiresAt: Date.now() + ttlSec * 1000
        });
      }
    }
  };
}

// ---- Parse .dev.vars file (same format as Wrangler) ----
function loadDevVars() {
  const vars = {};
  const filePath = path.join(ROOT, ".dev.vars");
  if (!fs.existsSync(filePath)) return vars;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

// ---- D1-compatible adapter over Node's built-in DatabaseSync ----
function createD1Adapter(sqlite) {
  function makeStatement(sql, params = []) {
    return {
      sql,
      params,
      bind(...args) {
        return makeStatement(sql, args);
      },
      async first(colName) {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...params);
        if (!row) return null;
        return colName ? row[colName] : row;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...params);
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...params);
        return {
          success: true,
          results: [],
          meta: {
            changes: Number(info.changes || 0),
            last_row_id: Number(info.lastInsertRowid || 0)
          }
        };
      },
      _execSync() {
        const trimmed = sql.trim().toUpperCase();
        const stmt = sqlite.prepare(sql);
        if (trimmed.startsWith("SELECT") || trimmed.startsWith("PRAGMA")) {
          const results = stmt.all(...params);
          return { success: true, results, meta: { changes: 0 } };
        }
        const info = stmt.run(...params);
        return {
          success: true,
          results: [],
          meta: {
            changes: Number(info.changes || 0),
            last_row_id: Number(info.lastInsertRowid || 0)
          }
        };
      }
    };
  }

  return {
    prepare(sql) {
      return makeStatement(sql, []);
    },
    async batch(statements) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const out = [];
        for (const s of statements) {
          out.push(s._execSync());
        }
        sqlite.exec("COMMIT");
        return out;
      } catch (err) {
        try { sqlite.exec("ROLLBACK"); } catch { /* ignore */ }
        throw err;
      }
    },
    async exec(sql) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    }
  };
}

// ---- Initialize local SQLite database with schema.sql ----
fs.mkdirSync(DB_DIR, { recursive: true });
const sqlite = new DatabaseSync(DB_PATH);
sqlite.exec("PRAGMA journal_mode = WAL;");
if (fs.existsSync(SCHEMA_PATH)) {
  const schemaSql = fs.readFileSync(SCHEMA_PATH, "utf8");
  sqlite.exec(schemaSql);
}

// ---- Static assets binding mimicking Cloudflare Workers [assets] ----
function createAssetsBinding() {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      let reqPath = decodeURIComponent(url.pathname);
      if (reqPath === "/") reqPath = "/index.html";

      let fullPath = path.resolve(PUBLIC_DIR, "." + reqPath);
      if (!fullPath.startsWith(PUBLIC_DIR)) {
        return new Response("Forbidden", { status: 403 });
      }

      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        // SPA fallback for extension-less routes
        if (!path.extname(reqPath)) {
          fullPath = path.join(PUBLIC_DIR, "index.html");
        } else {
          return new Response("Not Found", { status: 404 });
        }
      }

      const ext = path.extname(fullPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      const data = fs.readFileSync(fullPath);
      return new Response(data, {
        status: 200,
        headers: { "Content-Type": contentType, "Cache-Control": "no-store" }
      });
    }
  };
}

const devVars = loadDevVars();
const env = {
  APP_NAME: "NIFTY SMART PRO",
  LIVE_TRADING_ENABLED: "false",
  DEFAULT_PAPER_CAPITAL: "100000",
  ...devVars,
  DB: createD1Adapter(sqlite),
  ASSETS: createAssetsBinding()
};

const ctx = {
  waitUntil(promise) {
    Promise.resolve(promise).catch((err) => console.error("[waitUntil error]", err));
  },
  passThroughOnException() {}
};

// ---- HTTP server bridging Node IncomingMessage <-> Web Request/Response ----
const server = http.createServer(async (req, res) => {
  try {
    const protocol = "http";
    const host = req.headers.host || `localhost:${PORT}`;
    const fullUrl = `${protocol}://${host}${req.url || "/"}`;

    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) {
        for (const item of v) headers.append(k, item);
      } else if (v !== undefined) {
        headers.set(k, v);
      }
    }

    const method = req.method || "GET";
    let body = undefined;
    if (method !== "GET" && method !== "HEAD") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (chunks.length) body = Buffer.concat(chunks);
    }

    const webReq = new Request(fullUrl, { method, headers, body });
    const webRes = await worker.fetch(webReq, env, ctx);

    res.statusCode = webRes.status;
    webRes.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });

    const resBuf = Buffer.from(await webRes.arrayBuffer());
    res.end(resBuf);
  } catch (err) {
    console.error("[local-server error]", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=UTF-8");
    res.end(JSON.stringify({ connected: false, error: err?.message || "Internal error" }));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("============================================================");
  console.log(`  NIFTY SMART PRO v2.0 running on http://localhost:${PORT}`);
  console.log("  Runtime : Node.js local D1 adapter (no workerd required)");
  console.log(`  Database: ${DB_PATH}`);
  console.log(`  Upstox  : ${env.UPSTOX_ACCESS_TOKEN ? "CONFIGURED (.dev.vars)" : "NOT SET (CoinDCX crypto works live)"}`);
  console.log(`  AdminKey: ${env.PAPER_ADMIN_KEY ? "CONFIGURED (.dev.vars)" : "NOT SET (add PAPER_ADMIN_KEY in .dev.vars)"}`);
  console.log("============================================================");
  console.log("Press Ctrl+C to stop.");
});
