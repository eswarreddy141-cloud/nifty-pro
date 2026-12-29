// ============================================================
// NIFTY SMART PRO v2.0 - SPA Router, Store & Global Shell
// ============================================================

import { apiFetch, fmtInr, getAdminKey, setAdminKey, hasAdminKey, showToast } from "./api.js";
import { renderDashboard } from "./views/dashboard.js";
import { renderChartView } from "./views/chart.js";
import { renderOptionsView } from "./views/options.js";
import { renderScannerView } from "./views/scanner.js";
import { renderPaperView } from "./views/paper.js";
import { renderBacktestView } from "./views/backtest.js";
import { renderLiveView } from "./views/live.js";
import { renderAlertsView } from "./views/alerts.js";

const VIEWS = {
  dashboard: renderDashboard,
  chart: renderChartView,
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
const authBtn = document.getElementById("authBtn");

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

function updateAuthButton() {
  if (hasAdminKey()) {
    authBtn.textContent = "🔓 Admin Active";
    authBtn.classList.add("btn-green");
    authBtn.classList.remove("btn-ghost");
  } else {
    authBtn.textContent = "🔒 Unlock Admin";
    authBtn.classList.remove("btn-green");
    authBtn.classList.add("btn-ghost");
  }
}

function openAuthModal() {
  openModal(
    hasAdminKey() ? "Admin Session" : "Unlock Admin Controls",
    hasAdminKey()
      ? `
        <p class="text-muted" style="margin-top:0">Admin key is currently stored in this browser for paper trades, settings, alerts, and guarded live controls.</p>
        <button class="btn btn-red" id="signOutBtn" style="width:100%">Lock / Clear Admin Key</button>
      `
      : `
        <form id="authForm" class="grid" style="gap:10px">
          <p class="text-muted" style="margin:0;font-size:12.5px">Enter your Worker <code>PAPER_ADMIN_KEY</code> (or <code>ADMIN_KEY</code>) to unlock trading actions and settings.</p>
          <label class="field">Admin Key
            <input name="key" type="password" placeholder="Paste PAPER_ADMIN_KEY" required autofocus>
          </label>
          <button class="btn btn-primary" type="submit">Verify &amp; Unlock</button>
        </form>
      `,
    (el) => {
      el.querySelector("#signOutBtn")?.addEventListener("click", () => {
        setAdminKey("");
        updateAuthButton();
        closeModal();
        showToast("Admin key cleared", "info");
      });
      el.querySelector("#authForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const key = new FormData(e.target).get("key").trim();
        if (!key) return;
        setAdminKey(key);
        try {
          const res = await apiFetch("/api/auth/verify", { method: "POST" });
          if (res.authenticated) {
            updateAuthButton();
            closeModal();
            showToast("Admin controls unlocked!", "success");
            navigate(state.view);
          } else {
            throw new Error("Invalid key");
          }
        } catch (err) {
          setAdminKey("");
          updateAuthButton();
          showToast(err.message || "Authentication failed", "error");
        }
      });
    }
  );
}

function ensureAuth() {
  if (hasAdminKey()) return true;
  openAuthModal();
  return false;
}

const ctx = {
  get markets() { return state.markets; },
  get activeMarket() { return state.activeMarket; },
  setActiveMarket(m) { state.activeMarket = m; },
  hasAuth: hasAdminKey,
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
      const moreViews = ["scanner", "backtest", "live", "alerts"];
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

async function refreshTickerTape() {
  const ids = ["NIFTY50", "BANKNIFTY", "BTCINR", "ETHINR", "SOLINR"];
  await Promise.all(
    ids.map(async (id) => {
      const el = document.getElementById(`tick-${id}`);
      if (!el) return;
      try {
        const q = await apiFetch(`/api/live-price?market=${id}`);
        el.textContent = fmtInr(q.price, id === "SOLINR" ? 2 : 0);
      } catch {
        el.textContent = "—";
      }
    })
  );
}

async function bootstrap() {
  updateAuthButton();

  // Wire global UI events
  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  modalBackdrop.addEventListener("click", (e) => {
    if (e.target === modalBackdrop) closeModal();
  });
  authBtn.addEventListener("click", openAuthModal);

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
  setInterval(refreshTickerTape, 15_000);
}

bootstrap();
