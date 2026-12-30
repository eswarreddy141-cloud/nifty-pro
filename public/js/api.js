// ============================================================
// API Client Wrapper & Formatters
// ============================================================

import { isLocalHandledPath, handleLocalRequest } from "./local-store.js";

const TOKEN_KEY = "nsp_admin_key";
let serverHasDb = null; // null = unknown, true = D1/SQLite present, false = browser localStorage fallback

export function setServerHasDb(flag) {
  serverHasDb = Boolean(flag);
}

export function getServerHasDb() {
  return serverHasDb;
}

export function getAdminKey() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setAdminKey(key) {
  try {
    if (key) localStorage.setItem(TOKEN_KEY, key);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function hasAdminKey() {
  return Boolean(getAdminKey());
}

export async function apiFetch(path, options = {}) {
  // Automatically use browser localStorage store when server has no D1 DB (e.g. Vercel)
  if (serverHasDb === false && isLocalHandledPath(path)) {
    return await handleLocalRequest(path, options);
  }

  const headers = {
    Accept: "application/json",
    ...(options.headers || {})
  };
  const key = getAdminKey();
  if (key && !headers.Authorization) {
    headers.Authorization = `Bearer ${key}`;
  }
  if (options.body && typeof options.body === "object" && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    options = { ...options, body: JSON.stringify(options.body) };
  }

  const res = await fetch(path, { cache: "no-store", ...options, headers });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { ok: false, error: text.slice(0, 200) || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    // Graceful one-time fallback if server explicitly says D1 binding is missing
    if (
      typeof data?.error === "string" &&
      data.error.toLowerCase().includes("d1") &&
      isLocalHandledPath(path)
    ) {
      serverHasDb = false;
      return await handleLocalRequest(path, options);
    }
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function fmtInr(value, decimals = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return "₹" + n.toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

export function fmtNum(value, decimals = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

export function fmtCompact(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e7) return (n / 1e7).toFixed(2) + "Cr";
  if (abs >= 1e5) return (n / 1e5).toFixed(2) + "L";
  if (abs >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return n.toFixed(0);
}

export function fmtTimeIST(isoOrMs) {
  if (!isoOrMs) return "—";
  const d = new Date(isoOrMs);
  if (!Number.isFinite(d.getTime())) return String(isoOrMs);
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

export function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function showToast(message, type = "info") {
  const stack = document.getElementById("toastStack");
  if (!stack) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s";
    setTimeout(() => el.remove(), 260);
  }, 4200);
}

export function signalBadgeClass(signal) {
  const s = String(signal || "").toUpperCase();
  if (s.includes("BUY CE") || s.startsWith("BUY ")) return "badge-green";
  if (s.includes("BUY PE") || s.startsWith("SELL ")) return "badge-red";
  return "badge-amber";
}

export function setElText(root, selector, value) {
  const el = root?.querySelector?.(selector);
  if (el) el.textContent = value;
  return el;
}

export function setElHtml(root, selector, html) {
  const el = root?.querySelector?.(selector);
  if (el) el.innerHTML = html;
  return el;
}
