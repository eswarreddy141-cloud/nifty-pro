// ============================================================
// NIFTY SMART PRO v2.0 - SPA Router, Store & Global Shell
// ============================================================

import { apiFetch, fmtInr, showToast, setServerHasDb } from "./api.js";
import { renderDashboard } from "./views/dashboard.js";
import { renderChartView } from "./views/chart.js";
import { renderOrderFlowView } from "./views/orderflow.js";
import { renderOptionsView } from "./views/options.js";
import { renderScannerView } from "./views/scanner.js";
import { renderPaperView } from "./views/paper.js";
import { renderBacktestView } from "./views/backtest.js";
import { renderLiveView } from "./views/live.js";
import { renderAlertsView } from "./views/alerts.js";

const VIEWS = {
  dashboard: renderDashboard,
  chart: renderChartView,
  orderflow: renderOrderFlowView,
  options: renderOptionsView,
  scanner: renderScannerView,
  paper: renderPaperView,
  backtest: renderBacktestView,
  live: renderLiveView,
  alerts: renderAlertsView
};

const state = {
  view: "dashboard",
  activeMarket: "NIFTY50",
  markets: [],
  navToken: 0,
  cleanup: null
};

const appView = document.getElementById("appView");
const sidebar = document.getElementById("sidebar");
const sidebarOverlay = document.getElementById("sidebarOverlay");
const modalBackdrop = document.getElementById("modalBackdrop");
const modalTitle = document.getElementById("modalTitle");
const modalBody = document.getElementById("modalBody");

function closeModal() {
  modalBackdrop.classList.remove("open");
  modalBody.innerHTML = "";
}

function openModal(title, html, onMount) {
  modalTitle.textContent = title;
  modalBody.innerHTML = html;
  modalBackdrop.classList.add("open");
  if (typeof onMount === "function") onMount(modalBody);
}

// Single-user personal mode: always allow owner actions directly (no login gate).
function hasAccess() {
  return true;
}

function ensureAuth() {
  return true;
}

const ctx = {
  get markets() { return state.markets; },
  get activeMarket() { return state.activeMarket; },
  setActiveMarket(m) { state.activeMarket = m; },
  hasAuth: hasAccess,
  ensureAuth,
  openModal,
  closeModal,
  navigate
};

async function navigate(viewName, params = {}) {
  const target = VIEWS[viewName] ? viewName : "dashboard";
  const myToken = ++state.navToken;

  if (typeof state.cleanup === "function") {
    try { state.cleanup(); } catch { /* ignore */ }
    state.cleanup = null;
  }
  state.view = target;

  // Close mobile drawer
  sidebar.classList.remove("open");
  sidebarOverlay.classList.remove("open");

  document.querySelectorAll("#navList .nav-item").forEach((item) => {
    item.classList.toggle("active", item.dataset.view === target);
  });

  document.querySelectorAll("#mobileNav .mobile-nav-item").forEach((item) => {
    if (item.dataset.view === "more") {
      const moreViews = ["orderflow", "scanner", "backtest", "live", "alerts"];
      item.classList.toggle("active", moreViews.includes(target));
    } else {
      item.classList.toggle("active", item.dataset.view === target);
    }
  });

  // Update URL hash without reload
  const qs = params.market ? `?market=${encodeURIComponent(params.market)}` : "";
  history.replaceState(null, "", `#/${target}${qs}`);

  // Give EVERY navigation its own isolated container so stale async callbacks
  // from a previous view can never mutate or crash the current view's DOM.
  appView.innerHTML = "";
  const mountEl = document.createElement("div");
  mountEl.className = "view-mount";
  appView.appendChild(mountEl);

  const viewCtx = {
    ...ctx,
    get markets() { return state.markets; },
    get activeMarket() { return state.activeMarket; },
    isActive: () => myToken === state.navToken && mountEl.isConnected
  };

  try {
    const res = await VIEWS[target](mountEl, viewCtx, params);
    if (res && typeof res.cleanup === "function") {
      if (myToken === state.navToken) {
        state.cleanup = res.cleanup;
      } else {
        try { res.cleanup(); } catch { /* ignore */ }
      }
    }
  } catch (err) {
    if (myToken !== state.navToken) return;
    mountEl.innerHTML = `<div class="card"><div class="empty-state">View error: ${String(err?.message || err)}</div></div>`;
  }
}

let tickerInFlight = false;
let tickerBackoffUntil = 0;

async function refreshTickerTape() {
  if (document.hidden || tickerInFlight || Date.now() < tickerBackoffUntil) return;
  tickerInFlight = true;
  const ids = ["NIFTY50", "BANKNIFTY", "BTCINR", "ETHINR", "SOLINR"];
  try {
    // 1 batched request instead of 5 separate requests
    const res = await apiFetch(`/api/live-prices?markets=${ids.join(",")}`);
    const prices = res?.prices || {};
    for (const id of ids) {
      const el = document.getElementById(`tick-${id}`);
      if (!el) continue;
      const q = prices[id];
      el.textContent = q?.connected && Number.isFinite(Number(q.price))
        ? fmtInr(q.price, id === "SOLINR" ? 2 : 0)
        : "—";
      if (q?.status === 429) {
        tickerBackoffUntil = Date.now() + 30_000;
      }
    }
  } catch (err) {
    if (err?.status === 429) {
      const waitSec = Number(err.data?.retryAfterSeconds || 30);
      tickerBackoffUntil = Date.now() + waitSec * 1000;
    }
  } finally {
    tickerInFlight = false;
  }
}

async function bootstrap() {
  // Wire global UI events
  document.getElementById("modalCloseBtn")?.addEventListener("click", closeModal);
  modalBackdrop.addEventListener("click", (e) => {
    if (e.target === modalBackdrop) closeModal();
  });

  document.getElementById("menuBtn").addEventListener("click", () => {
    sidebar.classList.toggle("open");
    sidebarOverlay.classList.toggle("open");
  });
  sidebarOverlay.addEventListener("click", () => {
    sidebar.classList.remove("open");
    sidebarOverlay.classList.remove("open");
  });

  document.querySelectorAll("#navList .nav-item").forEach((item) => {
    item.addEventListener("click", () => navigate(item.dataset.view));
  });

  document.querySelectorAll("#mobileNav .mobile-nav-item").forEach((item) => {
    item.addEventListener("click", () => {
      if (item.dataset.view === "more") {
        sidebar.classList.toggle("open");
        sidebarOverlay.classList.toggle("open");
      } else {
        navigate(item.dataset.view);
      }
    });
  });

  document.querySelectorAll("#tickerTape .ticker-chip").forEach((chip) => {
    chip.addEventListener("click", () => navigate("chart", { market: chip.dataset.market }));
  });

  // Fetch market registry & health
  try {
    const [mRes, hRes] = await Promise.all([
      apiFetch("/api/markets"),
      apiFetch("/health")
    ]);
    state.markets = mRes.markets || [];
    setServerHasDb(hRes?.capabilities?.d1Configured === true);
    const statusEl = document.getElementById("marketStatusBadge");
    if (hRes.indianMarketOpen) {
      statusEl.textContent = "● NSE OPEN";
      statusEl.className = "badge badge-green";
    } else {
      statusEl.textContent = "● NSE CLOSED (Crypto 24/7)";
      statusEl.className = "badge badge-amber";
    }
  } catch (err) {
    showToast(`Init warning: ${err.message}`, "warn");
  }

  // Parse initial hash route
  const hash = location.hash.replace(/^#\/?/, "");
  const [routePart, queryPart] = hash.split("?");
  const params = {};
  if (queryPart) {
    new URLSearchParams(queryPart).forEach((v, k) => { params[k] = v; });
  }
  await navigate(VIEWS[routePart] ? routePart : "dashboard", params);

  refreshTickerTape();
  setInterval(refreshTickerTape, 20_000);

  // Safely resume ticker updates when tab becomes visible again
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      refreshTickerTape();
    }
  });
}

bootstrap();
