// ============================================================
// HTTP, Caching, Validation, and Timezone Utilities
// ============================================================

export function corsHeaders(request) {
  const origin = request?.headers?.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin === "null" ? "*" : origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Key",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

export function json(data, options = {}) {
  const {
    status = 200,
    headers = {},
    cacheSeconds = 0,
    request = null
  } = options;

  const baseHeaders = {
    "Content-Type": "application/json; charset=UTF-8",
    "Cache-Control": cacheSeconds > 0
      ? `public, max-age=${cacheSeconds}`
      : "no-store",
    ...(request ? corsHeaders(request) : {})
  };

  return new Response(JSON.stringify(data), {
    status,
    headers: { ...baseHeaders, ...headers }
  });
}

export function apiError(message, status = 400, extra = {}, request = null) {
  return json({
    connected: false,
    ok: false,
    error: message,
    ...extra
  }, { status, request });
}

export async function readJsonBody(request) {
  try {
    const text = await request.text();
    if (!text) return {};
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function formatDateIST(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

export function formatDateUTC(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function shiftDateDays(isoDate, deltaDays) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export function toSessionDate(timestampMs, sessionType = "IST") {
  const date = new Date(timestampMs);
  if (sessionType === "UTC") return formatDateUTC(date);
  return formatDateIST(date);
}

export async function matchCache(keyUrl) {
  try {
    const req = new Request(keyUrl, { method: "GET" });
    return await caches.default.match(req);
  } catch {
    return null;
  }
}

export async function putCache(keyUrl, response, maxAgeSeconds) {
  try {
    const req = new Request(keyUrl, { method: "GET" });
    const clone = new Response(response.clone().body, {
      status: response.status,
      headers: {
        ...Object.fromEntries(response.headers.entries()),
        "Cache-Control": `public, max-age=${maxAgeSeconds}`
      }
    });
    await caches.default.put(req, clone);
  } catch {
    // Ignore cache API errors in local/restricted environments
  }
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

export function safeNumber(value, fallback = NaN) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function roundTo(value, decimals = 2) {
  if (!Number.isFinite(value)) return null;
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}
