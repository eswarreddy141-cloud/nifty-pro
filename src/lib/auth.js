// ============================================================
// Constant-Time Admin Authentication & Safety Guards
// ============================================================

import { apiError } from "./http.js";

/**
 * Constant-time string comparison to avoid timing side-channels.
 */
export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bufA[i] || 0) ^ (bufB[i] || 0);
  }
  return diff === 0;
}

export function extractAdminToken(request) {
  const auth = request.headers.get("Authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const altHeader = request.headers.get("X-Admin-Key") || "";
  if (altHeader) return altHeader.trim();
  return "";
}

export function isAdminConfigured(env) {
  return Boolean(env.PAPER_ADMIN_KEY || env.ADMIN_KEY);
}

export function getExpectedAdminKey(env) {
  return String(env.PAPER_ADMIN_KEY || env.ADMIN_KEY || "");
}

export function isAuthorized(request, env) {
  const expected = getExpectedAdminKey(env);
  if (!expected) return false;
  const supplied = extractAdminToken(request);
  if (!supplied) return false;
  return timingSafeEqual(supplied, expected);
}

/**
 * Returns an error Response if unauthorized, otherwise null.
 */
export function requireAdmin(request, env) {
  if (!isAdminConfigured(env)) {
    return apiError(
      "Admin key not configured (set PAPER_ADMIN_KEY or ADMIN_KEY secret)",
      503,
      {},
      request
    );
  }
  if (!isAuthorized(request, env)) {
    return apiError("Unauthorized: invalid or missing admin key", 401, {}, request);
  }
  return null;
}

export function isLiveTradingEnvEnabled(env) {
  return String(env.LIVE_TRADING_ENABLED || "false").toLowerCase() === "true";
}
