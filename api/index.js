// ============================================================
// Vercel Serverless Function Adapter for NIFTY SMART PRO v2.0
// Bridges Vercel Node.js (req, res) <-> Cloudflare Worker fetch()
// so the exact same src/index.js backend runs on Vercel.
// ============================================================

import worker from "../src/index.js";

// Ephemeral in-memory caches.default polyfill per warm function instance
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

export default async function handler(req, res) {
  try {
    const proto = req.headers["x-forwarded-proto"] || "https";
    const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
    const incomingUrl = new URL(req.url || "/", `${proto}://${host}`);

    // Restore original rewritten pathname from vercel.json rewrite rule
    const origPath = incomingUrl.searchParams.get("__path");
    if (origPath) {
      incomingUrl.searchParams.delete("__path");
      incomingUrl.pathname = origPath.startsWith("/") ? origPath : `/${origPath}`;
    }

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
      if (req.body !== undefined && req.body !== null) {
        body = typeof req.body === "string" || Buffer.isBuffer(req.body)
          ? req.body
          : JSON.stringify(req.body);
      } else {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        if (chunks.length) body = Buffer.concat(chunks);
      }
    }

    const env = {
      APP_NAME: process.env.APP_NAME || "NIFTY SMART PRO",
      LIVE_TRADING_ENABLED: process.env.LIVE_TRADING_ENABLED || "false",
      DEFAULT_PAPER_CAPITAL: process.env.DEFAULT_PAPER_CAPITAL || "100000",
      UPSTOX_ACCESS_TOKEN: process.env.UPSTOX_ACCESS_TOKEN || "",
      PAPER_ADMIN_KEY: process.env.PAPER_ADMIN_KEY || process.env.ADMIN_KEY || "",
      TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || "",
      TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID || "",
      ALERT_WEBHOOK_URL: process.env.ALERT_WEBHOOK_URL || ""
    };

    const ctx = {
      waitUntil(promise) {
        Promise.resolve(promise).catch((err) => console.error("[waitUntil error]", err));
      },
      passThroughOnException() {}
    };

    const webReq = new Request(incomingUrl.toString(), { method, headers, body });
    const webRes = await worker.fetch(webReq, env, ctx);

    res.statusCode = webRes.status;
    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() !== "transfer-encoding") {
        res.setHeader(key, value);
      }
    });

    const buf = Buffer.from(await webRes.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error("[Vercel handler error]", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=UTF-8");
    res.end(JSON.stringify({
      connected: false,
      ok: false,
      error: err?.message || "Internal server error"
    }));
  }
}
