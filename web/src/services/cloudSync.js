import { applyTheme } from "../charts/theme.js";
import { renderWatchlistBar } from "../components/shell.js";
import {
  ALLOC_LABELS,
  APP_BASE,
  buildParamsPayload,
  buildRiskPayload,
  notifyStore,
  saveJsonStorage,
  SIZING_LABELS,
  state,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
} from "../store.js";
import { $, escapeHtml, safeHttpUrl, showToast } from "../utils/format.js";
import { disconnectBrokerWebSocket, executePortfolio, sendBrokerControl } from "./engine.js";

export const INVESTOR_MANDATE_PRESETS = [
  {
    id: "preservation",
    title: "Capital Preservation",
    subtitle: "Low drawdown, conservative tail-risk sizing",
    riskPct: 0.75,
    targetVolPct: 10.0,
    sizingMode: "cvar_tail_parity",
    expMode: "investor",
  },
  {
    id: "compounder",
    title: "Balanced Compounder",
    subtitle: "Steady long-horizon quality & moat focus",
    riskPct: 1.5,
    targetVolPct: 15.0,
    sizingMode: "atr_risk_parity",
    expMode: "investor",
  },
  {
    id: "multifactor",
    title: "Active Multi-Factor",
    subtitle: "Cross-sectional factor screening & portfolios",
    riskPct: 2.0,
    targetVolPct: 18.0,
    sizingMode: "volatility_target",
    expMode: "advanced",
  },
  {
    id: "systematic",
    title: "Systematic Quant",
    subtitle: "Full walk-forward T+1 backtesting & execution",
    riskPct: 2.5,
    targetVolPct: 22.0,
    sizingMode: "half_kelly",
    expMode: "quant",
  },
];

export function deriveUserProfileSummary(user = state.user) {
  if (!user) {
    return {
      initials: "G",
      label: "Guest",
      email: "",
      avatarUrl: "",
      primaryProvider: "guest",
      providers: [],
      createdAt: "",
      lastSignInAt: "",
    };
  }
  const meta = user.user_metadata || {};
  const rawName =
    state.displayName ||
    meta.full_name ||
    meta.name ||
    meta.preferred_username ||
    meta.user_name ||
    (user.email || "Investor").split("@")[0];
  const cleanName = String(rawName || "Investor").trim();
  const parts = cleanName.split(/[\s._-]+/).filter(Boolean);
  const initials =
    parts.length >= 2
      ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
      : cleanName.slice(0, 2).toUpperCase() || "OX";
  const rawAvatar = typeof meta.avatar_url === "string" ? meta.avatar_url.trim() : "";
  const avatarUrl = rawAvatar.startsWith("https://") ? safeHttpUrl(rawAvatar) : "";

  const identities = Array.isArray(user.identities) ? user.identities : [];
  const providers = Array.from(
    new Set(
      [
        user.app_metadata?.provider,
        ...(Array.isArray(user.app_metadata?.providers) ? user.app_metadata.providers : []),
        ...identities.map((id) => id?.provider),
      ]
        .filter(Boolean)
        .map((p) => String(p).toLowerCase())
    )
  );
  const primaryProvider = providers[0] || "email";

  return {
    initials,
    label: cleanName,
    email: user.email || "",
    avatarUrl,
    primaryProvider,
    providers: providers.length ? providers : ["email"],
    createdAt: user.created_at || "",
    lastSignInAt: user.last_sign_in_at || "",
  };
}

export async function fetchAuthExternalProviders(force = false) {
  if (state.authExternalProviders && !force) {
    return state.authExternalProviders;
  }
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Accept: "application/json",
      },
    });
    if (resp.ok) {
      const json = await resp.json();
      state.authExternalProviders = json?.external || {};
      notifyStore("auth_providers");
      return state.authExternalProviders;
    }
  } catch (_) {}
  return state.authExternalProviders || {};
}

export async function unlinkOAuthProviderFlow(provider) {
  const cleanProvider = String(provider || "").toLowerCase();
  const label = cleanProvider === "github" ? "GitHub" : "Google";
  if (!state.sb || !state.user || typeof state.sb.auth.getUserIdentities !== "function") {
    return { ok: false, message: "Identity unlinking is unavailable in this session." };
  }
  const { data, error } = await state.sb.auth.getUserIdentities();
  if (error) {
    return { ok: false, message: error.message || `Could not inspect linked ${label} identity.` };
  }
  const list = data?.identities || [];
  if (list.length < 2) {
    return {
      ok: false,
      message: "At least two sign-in methods must remain linked before disconnecting one.",
    };
  }
  const target = list.find((id) => String(id?.provider || "").toLowerCase() === cleanProvider);
  if (!target) {
    return { ok: false, message: `${label} is not currently linked.` };
  }
  const { error: unlinkErr } = await state.sb.auth.unlinkIdentity(target);
  if (unlinkErr) {
    return { ok: false, message: unlinkErr.message || `Could not disconnect ${label}.` };
  }
  try {
    const refreshed = await state.sb.auth.refreshSession();
    if (refreshed?.data?.user) state.user = refreshed.data.user;
  } catch (_) {}
  notifyStore("auth");
  showToast(`Disconnected ${label} sign-in`);
  return { ok: true };
}

export function detectEmbeddedWebView() {
  if (typeof navigator === "undefined") return "";
  const ua = String(navigator.userAgent || "");
  if (/MicroMessenger/i.test(ua)) return "WeChat";
  if (/Instagram/i.test(ua)) return "Instagram";
  if (/FBAN|FBAV/i.test(ua)) return "Facebook";
  if (/Line\//i.test(ua)) return "LINE";
  if (/BytedanceWebview|Musical_ly|TikTok/i.test(ua)) return "TikTok";
  if (/Twitter|X-Client/i.test(ua)) return "X";
  if (/; wv\)/i.test(ua)) return "in-app browser";
  return "";
}

export async function startOAuthProviderFlow(provider, linkExisting = false) {
  const cleanProvider = String(provider || "").toLowerCase();
  const label = cleanProvider === "github" ? "GitHub" : "Google";

  if (cleanProvider === "google") {
    const webViewName = detectEmbeddedWebView();
    if (webViewName) {
      return {
        ok: false,
        message: `Google blocks sign-in inside ${webViewName}'s embedded browser. Tap the menu (⋯) and choose "Open in Safari" or "Open in Chrome", or sign in with Email / 1-Click Code below.`,
      };
    }
  }

  await ensureSupabaseClient();
  if (!state.sb) {
    const reason = sbInitErrorCode || "no_sdk";
    if (reason === "storage_blocked") {
      return {
        ok: false,
        message:
          "Browser storage is blocked (Private Mode or strict tracking protection). Enable site storage or open in standard Safari/Chrome to sign in.",
      };
    }
    return {
      ok: false,
      message: `Sign-in script could not load (${reason}). Refresh the page or pause script blockers, then try again.`,
    };
  }

  if (!authStoragePersistent) {
    return {
      ok: false,
      message:
        "Browser storage is unavailable in this window (Private Mode or restricted WebView), so OAuth sign-in cannot persist your session. Open in standard Safari/Chrome or use Email sign-in.",
    };
  }

  const external = await fetchAuthExternalProviders(true);
  if (external && external[cleanProvider] === false) {
    return {
      ok: false,
      providerDisabled: true,
      message: linkExisting
        ? `${label} OAuth credentials are not yet enabled on this deployment. Add your free ${label} OAuth Client ID & Secret (Callback URL: ${SUPABASE_URL}/auth/v1/callback) in your Auth Provider dashboard, then click "Re-check Status".`
        : `${label} 1-click sign-in is not yet enabled on this deployment. Sign in with your email password or a 1-click email code below.`,
    };
  }

  if (linkExisting) {
    if (!state.user || typeof state.sb.auth.linkIdentity !== "function") {
      return {
        ok: false,
        message: "Account linking requires an active signed-in session. Refresh and try again.",
      };
    }
    const linkRedirect = `${window.location.origin}${APP_BASE}/auth`;
    const { data, error } = await state.sb.auth.linkIdentity({
      provider: cleanProvider,
      options: { redirectTo: linkRedirect },
    });
    if (error) {
      const rawMsg = String(error.message || "");
      if (/manual linking is disabled/i.test(rawMsg)) {
        return {
          ok: false,
          message: `Enable "Allow manual linking" in your Auth settings to link ${label} while signed in (or sign in directly with ${label} if it shares your ${
            state.user.email || "verified"
          } email — same-email accounts link automatically).`,
        };
      }
      return { ok: false, message: rawMsg || `Could not connect ${label}.` };
    }
    if (data?.url) window.location.assign(data.url);
    return { ok: true };
  }

  const redirectTo = `${window.location.origin}${APP_BASE}/workspace`;
  const { data, error } = await state.sb.auth.signInWithOAuth({
    provider: cleanProvider,
    options: {
      redirectTo,
      queryParams: cleanProvider === "google" ? { prompt: "select_account" } : undefined,
    },
  });
  if (error) {
    return { ok: false, message: error.message || `${label} sign-in could not start.` };
  }
  if (data?.url) {
    window.location.assign(data.url);
  }
  return { ok: true };
}

export function inspectAuthCallbackParams() {
  const rawHash = (window.location.hash || "").replace(/^#/, "");
  const hashParams = new URLSearchParams(rawHash);
  const searchParams = new URLSearchParams(window.location.search || "");

  const errDesc = hashParams.get("error_description") || searchParams.get("error_description");
  const errCode = hashParams.get("error_code") || searchParams.get("error_code") || "";

  if (errDesc || hashParams.get("error") || searchParams.get("error")) {
    window.history.replaceState(null, "", `${APP_BASE}/auth`);
    const friendly =
      errCode === "otp_expired"
        ? "That sign-in link was already used or expired. Sign in below or request a fresh one-time code."
        : `${errDesc || "Authentication could not complete"}. Sign in below or request a one-time code.`;
    state.authUrlNotice = { message: friendly, kind: "info" };
    return {
      forceRoute: "auth",
      hasTokenCallback: false,
      oauthCode: null,
      tokenHash: null,
      tokenType: null,
    };
  }

  const hasAccessToken = hashParams.has("access_token") || rawHash.includes("access_token=");
  const oauthCode = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const tokenType = searchParams.get("type");

  if (hasAccessToken || oauthCode || (tokenHash && tokenType)) {
    return {
      forceRoute: "workspace",
      hasTokenCallback: true,
      oauthCode,
      tokenHash,
      tokenType,
    };
  }
  return {
    forceRoute: null,
    hasTokenCallback: false,
    oauthCode: null,
    tokenHash: null,
    tokenType: null,
  };
}

export function renderAuthHeaderBadge() {
  const syncPill = $("nav-sync-pill");
  const authBtn = $("btn-header-auth");
  const authLabel = $("header-auth-label");
  if (!syncPill || !authLabel) return;

  if (state.user) {
    const profile = deriveUserProfileSummary(state.user);
    syncPill.textContent = "SYNCED";
    syncPill.classList.add("pass");
    if (authBtn) {
      authBtn.classList.add("is-signed-in");
      const avatarHtml = profile.avatarUrl
        ? `<img src="${escapeHtml(profile.avatarUrl)}" alt="" class="header-avatar-img" referrerpolicy="no-referrer" />`
        : `<span class="header-avatar-monogram">${escapeHtml(profile.initials)}</span>`;
      authBtn.innerHTML = `
        ${avatarHtml}
        <span id="header-auth-label">${escapeHtml(profile.label.slice(0, 18))}</span>
      `;
    } else {
      authLabel.textContent = profile.label.slice(0, 18);
    }
  } else {
    syncPill.textContent = "LOCAL";
    syncPill.classList.remove("pass");
    if (authBtn) {
      authBtn.classList.remove("is-signed-in");
      authBtn.innerHTML = `
        <svg class="icon-14"><use href="#ic-user"></use></svg>
        <span id="header-auth-label">Sign In</span>
      `;
    } else {
      authLabel.textContent = "Sign In";
    }
  }
}

let savedAuthNavigate = null;
let supabaseSdkLoadPromise = null;
let sbInitErrorCode = "";
let authStoragePersistent = true;

function createSafeAuthStorage() {
  const mem = new Map();
  let canUseLs = false;
  try {
    const probe = "__oxide_auth_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    canUseLs = true;
  } catch (_) {
    canUseLs = false;
  }
  authStoragePersistent = canUseLs;
  return {
    getItem(key) {
      if (canUseLs) {
        try {
          return window.localStorage.getItem(key);
        } catch (_) {}
      }
      return mem.has(key) ? mem.get(key) : null;
    },
    setItem(key, value) {
      if (canUseLs) {
        try {
          window.localStorage.setItem(key, value);
          return;
        } catch (_) {}
      }
      mem.set(key, String(value));
    },
    removeItem(key) {
      if (canUseLs) {
        try {
          window.localStorage.removeItem(key);
          return;
        } catch (_) {}
      }
      mem.delete(key);
    },
  };
}

export function getAuthInitErrorCode() {
  return sbInitErrorCode;
}

export async function ensureSupabaseClient(onNavigate = savedAuthNavigate) {
  if (onNavigate) savedAuthNavigate = onNavigate;
  if (state.sb) return state.sb;
  if (window.supabase && typeof window.supabase.createClient === "function") {
    initSupabaseClient(savedAuthNavigate);
    if (state.sb) return state.sb;
  }
  if (typeof document === "undefined") {
    sbInitErrorCode = "no_sdk";
    return null;
  }
  if (!supabaseSdkLoadPromise) {
    supabaseSdkLoadPromise = new Promise((resolve) => {
      const prev = document.getElementById("oxide-supabase-sdk-retry");
      if (prev) prev.remove();
      const script = document.createElement("script");
      script.id = "oxide-supabase-sdk-retry";
      script.src = `${APP_BASE}/vendor/supabase.min.js?v=6.8.0`;
      script.async = true;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve(Boolean(window.supabase?.createClient));
      };
      script.onload = done;
      script.onerror = () => {
        sbInitErrorCode = "no_sdk";
        done();
      };
      setTimeout(done, 5000);
      document.head.appendChild(script);
    }).finally(() => {
      supabaseSdkLoadPromise = null;
    });
  }
  await supabaseSdkLoadPromise;
  if (window.supabase && typeof window.supabase.createClient === "function") {
    initSupabaseClient(savedAuthNavigate);
  } else if (!sbInitErrorCode) {
    sbInitErrorCode = "no_sdk";
  }
  return state.sb;
}

export function initSupabaseClient(onNavigate) {
  if (onNavigate) savedAuthNavigate = onNavigate;
  if (state.sb) return;
  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    sbInitErrorCode = "no_sdk";
    return;
  }
  const storage = createSafeAuthStorage();
  const authOpts = {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage,
  };
  try {
    state.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: authOpts,
    });
    sbInitErrorCode = "";
  } catch (err) {
    const hasBrokenLocks =
      typeof navigator !== "undefined" &&
      (!navigator.locks || typeof navigator.locks.request !== "function");
    if (hasBrokenLocks) {
      try {
        state.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
          auth: {
            ...authOpts,
            lock: async (_name, _acquireTimeout, fn) => fn(),
          },
        });
        sbInitErrorCode = "";
      } catch (err2) {
        sbInitErrorCode = "create_threw";
        console.warn("Auth client initialization failed:", err2 || err);
        return;
      }
    } else {
      sbInitErrorCode = authStoragePersistent ? "create_threw" : "storage_blocked";
      console.warn("Auth client initialization failed:", err);
      return;
    }
  }

  fetchAuthExternalProviders().catch(() => {});

  state.sb.auth.onAuthStateChange(async (event, session) => {
    const prevUserId = state.user?.id || null;
    state.user = session?.user || null;
    if (!state.user || state.user.id !== prevUserId) {
      // Never retain a prior user's entitlement in memory across sign-out or account switches
      state.entitlement = null;
      notifyStore("entitlement");
    }
    if (state.user) {
      state.pendingSignup = null;
      if (!state.displayName) {
        const meta = state.user.user_metadata || {};
        state.displayName = meta.full_name || meta.name || "";
      }
    }
    renderAuthHeaderBadge();
    notifyStore("auth");

    if (event === "PASSWORD_RECOVERY") {
      state.passwordRecoveryActive = true;
      showToast("Password recovery link verified — set your new password below");
      if (onNavigate) await onNavigate("auth");
      return;
    }

    if (state.user && state.user.id !== prevUserId) {
      if (
        (window.location.hash || "").includes("access_token=") ||
        (window.location.search || "").includes("code=")
      ) {
        window.history.replaceState(null, "", `${APP_BASE}/workspace`);
      }
      await syncFromSupabaseCloud();
      renderAuthHeaderBadge();
      if (event === "SIGNED_IN" && state.activeRoute === "auth" && onNavigate) {
        showToast(`Signed in as ${state.user.email || deriveUserProfileSummary().label}`);
        await onNavigate("workspace");
      }
    } else if (!state.user && prevUserId) {
      notifyStore("workspace");
    }
  });
}

export async function syncFromSupabaseCloud({ silent = false } = {}) {
  if (!state.sb || !state.user) return;
  try {
    const [
      prefRes,
      wlRes,
      stratRes,
      portRes,
      brokerRes,
      trackedRes,
      lotsRes,
      alertsRes,
      journalRes,
      valsRes,
      syncedTradesRes,
      entRes,
    ] = await Promise.all([
      state.sb.from("user_preferences").select("*").maybeSingle(),
      state.sb.from("user_watchlists").select("*").order("created_at", { ascending: false }),
      state.sb.from("saved_strategies").select("*").order("created_at", { ascending: false }),
      state.sb.from("saved_portfolios").select("*").order("created_at", { ascending: false }),
      state.sb.from("paper_broker_accounts").select("*").maybeSingle(),
      state.sb
        .from("user_tracked_institutions")
        .select("*")
        .order("created_at", { ascending: false }),
      state.sb.from("portfolio_lots").select("*").order("trade_date", { ascending: false }),
      state.sb.from("price_alerts").select("*").order("created_at", { ascending: false }),
      state.sb.from("investment_journal").select("*").order("created_at", { ascending: false }),
      state.sb.from("saved_valuations").select("*").order("created_at", { ascending: false }),
      state.sb
        .from("synced_trades")
        .select("*")
        .order("executed_at", { ascending: false })
        .limit(2000),
      state.sb
        .from("user_entitlements")
        .select("user_id,tier,status,trial_started_at,trial_expires_at,paid_expires_at,invite_quota")
        .eq("user_id", state.user.id)
        .maybeSingle(),
    ]);

    if (entRes && !entRes.error) {
      state.entitlement = entRes.data || null;
      notifyStore("entitlement");
    }

    if (prefRes.data) {
      const p = prefRes.data;
      state.displayName = p.display_name || state.displayName || "";
      state.investorTitle = p.ui_layout?.investorTitle || state.investorTitle || "";
      state.defaultStartupSymbol = p.default_symbol || state.symbol || "";
      state.colorblindSafe = Boolean(p.colorblind_safe);
      state.risk.initial_capital = Number(p.initial_capital || 10000);
      state.risk.risk_per_trade_pct = Number(p.risk_per_trade_pct || 2.0);
      state.risk.commission_bps = Number(p.commission_bps ?? 4);
      state.risk.target_volatility_pct = Number(p.target_volatility_pct || 15.0);
      state.risk.position_sizing_mode = p.position_sizing_mode || "atr_risk_parity";
      if (p.theme) {
        state.theme = p.theme === "light" ? "light" : "dark";
        applyTheme(state.theme);
      }
      if (p.ui_layout?.experienceMode) {
        state.experienceMode = p.ui_layout.experienceMode;
      }
    }

    const syncErrors = [prefRes, wlRes, stratRes, portRes, brokerRes, trackedRes]
      .map((r) => r.error)
      .filter(Boolean);
    if (syncErrors.length > 0) {
      if (!silent) showToast(`Account sync incomplete: ${syncErrors[0].message}`);
      return;
    }

    if (Array.isArray(wlRes.data)) {
      state.savedWatchlists = wlRes.data;
      if (wlRes.data.length > 0) {
        const activeWl = wlRes.data.find((w) => w.is_active) || wlRes.data[0];
        if (activeWl?.symbols?.length > 0) {
          state.watchlist = activeWl.symbols;
          state.activeWatchlistName = activeWl.name.toUpperCase();
        }
      }
    }

    if (Array.isArray(stratRes.data)) state.savedStrategies = stratRes.data;
    if (Array.isArray(portRes.data)) state.savedPortfolios = portRes.data;
    if (Array.isArray(lotsRes?.data) && !lotsRes.error) {
      state.portfolioLots = lotsRes.data;
      saveJsonStorage("oxide_portfolio_lots_v6", state.portfolioLots);
    }
    if (Array.isArray(alertsRes?.data) && !alertsRes.error) {
      state.priceAlerts = alertsRes.data;
      saveJsonStorage("oxide_price_alerts_v6", state.priceAlerts);
    }
    if (Array.isArray(journalRes?.data) && !journalRes.error) {
      state.investmentJournal = journalRes.data;
      saveJsonStorage("oxide_investment_journal_v6", state.investmentJournal);
    }
    if (Array.isArray(valsRes?.data) && !valsRes.error) {
      state.savedValuations = valsRes.data.map((v) => ({
        ...v,
        fair_value: Number(v.fair_value ?? v.fair_value_per_share ?? 0),
        spot_price: Number(v.spot_price ?? v.spot_price_at_save ?? 0),
        wacc_pct: Number(v.wacc_pct ?? v.assumptions?.wacc_pct ?? 9.0),
        fcf_growth_pct: Number(v.fcf_growth_pct ?? v.assumptions?.fcf_growth_pct ?? 10.0),
        terminal_growth_pct: Number(
          v.terminal_growth_pct ?? v.assumptions?.terminal_growth_pct ?? 2.75
        ),
      }));
      saveJsonStorage("oxide_saved_valuations_v6", state.savedValuations);
    }
    if (Array.isArray(syncedTradesRes?.data) && !syncedTradesRes.error) {
      state.syncedTrades = syncedTradesRes.data.map((t) => ({
        ...t,
        quantity: Number(t.quantity),
        price: Number(t.price),
        fee: Number(t.fee || 0),
      }));
      saveJsonStorage("oxide_synced_trades_v61", state.syncedTrades);
    }
    if (Array.isArray(trackedRes.data)) {
      state.trackedInstitutions = trackedRes.data.map((r) => ({
        cik: r.cik,
        name: r.institution_name,
        latest_filing_date: r.latest_filing_date || r.notes || "",
      }));
      saveJsonStorage("oxide_tracked_13f_v4", state.trackedInstitutions);
    }

    if (brokerRes.data) {
      const b = brokerRes.data;
      await sendBrokerControl({
        action: "restore_cloud",
        cloud_cash: Number(b.cash),
        cloud_open_position: b.open_position || null,
        cloud_trades: Array.isArray(b.trade_history) ? b.trade_history : [],
      });
    }

    state.lastCloudSyncAt = new Date().toISOString();
    renderAuthHeaderBadge();
    notifyStore("cloud_synced");
    if (!silent) showToast("Workspace synced across devices");
  } catch (_) {}
}

export async function saveUserPreferences(formValues) {
  if (typeof formValues.displayName === "string") state.displayName = formValues.displayName;
  if (typeof formValues.investorTitle === "string") state.investorTitle = formValues.investorTitle;
  if (typeof formValues.defaultSymbol === "string") state.defaultStartupSymbol = formValues.defaultSymbol;
  if (Number.isFinite(Number(formValues.initialCapital)) && Number(formValues.initialCapital) >= 100) {
    state.risk.initial_capital = Number(formValues.initialCapital);
  }
  if (Number.isFinite(Number(formValues.riskPct)) && Number(formValues.riskPct) > 0) {
    state.risk.risk_per_trade_pct = Number(formValues.riskPct);
  }
  if (Number.isFinite(Number(formValues.targetVolPct)) && Number(formValues.targetVolPct) > 0) {
    state.risk.target_volatility_pct = Number(formValues.targetVolPct);
  }
  if (typeof formValues.sizingMode === "string") {
    state.risk.position_sizing_mode = formValues.sizingMode;
  }
  if (typeof formValues.expMode === "string") {
    state.experienceMode = formValues.expMode;
  }
  if (typeof formValues.colorblindSafe === "boolean") {
    state.colorblindSafe = formValues.colorblindSafe;
  }
  if (formValues.theme === "light" || formValues.theme === "dark") {
    state.theme = formValues.theme;
    applyTheme(state.theme);
  }

  const payload = {
    display_name: state.displayName,
    theme: state.theme,
    colorblind_safe: state.colorblindSafe,
    default_symbol: state.defaultStartupSymbol,
    default_timeframe: state.timeframe,
    default_strategy: state.strategyId,
    initial_capital: state.risk.initial_capital,
    risk_per_trade_pct: state.risk.risk_per_trade_pct,
    commission_bps: state.risk.commission_bps,
    position_sizing_mode: state.risk.position_sizing_mode,
    target_volatility_pct: state.risk.target_volatility_pct,
    ui_layout: {
      experienceMode: state.experienceMode,
      investorTitle: state.investorTitle,
      visiblePanels: state.visiblePanels,
      chartLayers: state.chartLayers,
      chartSubpanes: state.chartSubpanes,
    },
  };
  saveJsonStorage("oxide_prefs_v3", payload);

  if (state.sb && state.user) {
    const [prefUpsert] = await Promise.all([
      state.sb
        .from("user_preferences")
        .upsert({ user_id: state.user.id, ...payload }, { onConflict: "user_id" }),
      state.sb.auth
        .updateUser({
          data: {
            full_name: state.displayName,
            investor_title: state.investorTitle,
          },
        })
        .catch(() => ({})),
    ]);
    if (prefUpsert?.error) {
      showToast(`Save error: ${prefUpsert.error.message}`);
      return;
    }
    state.lastCloudSyncAt = new Date().toISOString();
    showToast("Profile and preferences saved to your account");
  } else {
    showToast("Preferences saved on this device (sign in to sync across devices)");
  }
  renderAuthHeaderBadge();
  notifyStore("preferences");
}

export async function updateAccountPassword(newPassword) {
  if (!state.sb || !state.user) {
    throw new Error("Sign in first to update your password.");
  }
  const clean = String(newPassword || "");
  if (clean.length < 6) {
    throw new Error("Password must be at least 6 characters.");
  }
  const { error } = await state.sb.auth.updateUser({ password: clean });
  if (error) throw error;
  showToast("Account password updated");
}

export function exportWorkspaceBackupJson() {
  const backup = {
    schema: "oxidequant.workspace.v4.7",
    exported_at: new Date().toISOString(),
    profile: {
      display_name: state.displayName,
      investor_title: state.investorTitle,
      theme: state.theme,
      colorblind_safe: state.colorblindSafe,
      experience_mode: state.experienceMode,
      default_symbol: state.defaultStartupSymbol || state.symbol,
    },
    risk: { ...state.risk },
    params: { ...state.params },
    active_watchlist: {
      name: state.activeWatchlistName,
      symbols: [...(state.watchlist || [])],
    },
    saved_watchlists: (state.savedWatchlists || []).map((w) => ({
      name: w.name,
      symbols: w.symbols || [],
      is_active: Boolean(w.is_active),
    })),
    tracked_institutions: [...(state.trackedInstitutions || [])],
    saved_portfolios: (state.savedPortfolios || []).map((p) => ({
      name: p.name,
      symbols: p.symbols || [],
      allocation_mode: p.allocation_mode || "inverse_volatility",
      rebalance_cadence: p.rebalance_cadence || "monthly",
      metrics_snapshot: p.metrics_snapshot || {},
    })),
    saved_strategies: (state.savedStrategies || []).map((s) => ({
      name: s.name,
      symbol: s.symbol,
      timeframe: s.timeframe || "1d",
      strategy_id: s.strategy_id || "regime_ensemble",
      params: s.params || {},
      risk_config: s.risk_config || {},
      metrics_snapshot: s.metrics_snapshot || {},
      created_at: s.created_at || new Date().toISOString(),
    })),
    synced_trades: (state.syncedTrades || []).slice(0, 2000),
  };

  const blob = new Blob([JSON.stringify(backup, null, 2)], {
    type: "application/json;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `oxidequant-workspace-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("Exported portable workspace backup JSON");
}

export async function importWorkspaceBackupJson(rawText) {
  const parsed = JSON.parse(rawText);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid workspace JSON file.");
  }

  if (parsed.profile) {
    if (typeof parsed.profile.display_name === "string") state.displayName = parsed.profile.display_name.slice(0, 60);
    if (typeof parsed.profile.investor_title === "string") state.investorTitle = parsed.profile.investor_title.slice(0, 80);
    if (parsed.profile.theme === "light" || parsed.profile.theme === "dark") {
      state.theme = parsed.profile.theme;
      applyTheme(state.theme);
    }
    if (typeof parsed.profile.colorblind_safe === "boolean") {
      state.colorblindSafe = parsed.profile.colorblind_safe;
    }
    if (["investor", "advanced", "quant"].includes(parsed.profile.experience_mode)) {
      state.experienceMode = parsed.profile.experience_mode;
    }
    if (typeof parsed.profile.default_symbol === "string") {
      state.defaultStartupSymbol = parsed.profile.default_symbol.toUpperCase().slice(0, 16);
    }
  }

  if (parsed.risk && typeof parsed.risk === "object") {
    if (Number(parsed.risk.initial_capital) >= 100) {
      state.risk.initial_capital = Number(parsed.risk.initial_capital);
    }
    if (Number(parsed.risk.risk_per_trade_pct) > 0) {
      state.risk.risk_per_trade_pct = Number(parsed.risk.risk_per_trade_pct);
    }
    if (Number(parsed.risk.target_volatility_pct) > 0) {
      state.risk.target_volatility_pct = Number(parsed.risk.target_volatility_pct);
    }
    if (typeof parsed.risk.position_sizing_mode === "string") {
      state.risk.position_sizing_mode = parsed.risk.position_sizing_mode;
    }
  }

  if (Array.isArray(parsed.active_watchlist?.symbols) && parsed.active_watchlist.symbols.length > 0) {
    state.watchlist = parsed.active_watchlist.symbols
      .map((s) => String(s || "").trim().toUpperCase())
      .filter(Boolean)
      .slice(0, 24);
    state.activeWatchlistName = String(parsed.active_watchlist.name || "LIVE WATCHLIST")
      .toUpperCase()
      .slice(0, 60);
    saveJsonStorage("oxide_watchlist_v4_live", state.watchlist);
    renderWatchlistBar();
  }

  if (Array.isArray(parsed.tracked_institutions)) {
    const cleanInst = parsed.tracked_institutions
      .filter((x) => x && x.cik && x.name)
      .slice(0, 50)
      .map((x) => ({
        cik: String(x.cik).slice(0, 14),
        name: String(x.name).slice(0, 120),
        latest_filing_date: String(x.latest_filing_date || "").slice(0, 20),
      }));
    state.trackedInstitutions = cleanInst;
    saveJsonStorage("oxide_tracked_13f_v4", state.trackedInstitutions);
  }

  if (Array.isArray(parsed.saved_watchlists) && parsed.saved_watchlists.length > 0) {
    const importedWls = parsed.saved_watchlists
      .filter((w) => w && w.name && Array.isArray(w.symbols) && w.symbols.length > 0)
      .slice(0, 20)
      .map((w, idx) => ({
        id: `local-${Date.now()}-${idx}`,
        name: String(w.name).slice(0, 60),
        symbols: w.symbols.map((s) => String(s).trim().toUpperCase()).filter(Boolean).slice(0, 24),
        is_active: Boolean(w.is_active),
      }));
    if (state.sb && state.user && importedWls.length > 0) {
      const { data } = await state.sb
        .from("user_watchlists")
        .insert(
          importedWls.map((w) => ({
            user_id: state.user.id,
            name: w.name,
            symbols: w.symbols,
            is_active: w.is_active,
          }))
        )
        .select("*");
      if (Array.isArray(data)) {
        state.savedWatchlists = [...data, ...state.savedWatchlists];
      }
    } else {
      state.savedWatchlists = [...importedWls, ...state.savedWatchlists];
      saveJsonStorage("oxide_named_watchlists_v4_live", state.savedWatchlists);
    }
  }

  await saveUserPreferences({
    displayName: state.displayName,
    investorTitle: state.investorTitle,
    defaultSymbol: state.defaultStartupSymbol,
    initialCapital: state.risk.initial_capital,
    riskPct: state.risk.risk_per_trade_pct,
    targetVolPct: state.risk.target_volatility_pct,
    sizingMode: state.risk.position_sizing_mode,
    expMode: state.experienceMode,
    colorblindSafe: state.colorblindSafe,
    theme: state.theme,
  });

  notifyStore("workspace");
  notifyStore("cloud_synced");
  showToast("Workspace JSON backup imported");
}

export async function saveStrategySnapshot() {
  if (!state.backtestResult) return;
  const res = state.backtestResult;
  const item = {
    name: `${res.symbol} · ${res.strategy_name} (${
      SIZING_LABELS[state.risk.position_sizing_mode] || "ATR Parity"
    })`,
    symbol: res.symbol,
    timeframe: res.timeframe,
    strategy_id: res.strategy_id,
    params: buildParamsPayload(),
    risk_config: buildRiskPayload(),
    metrics_snapshot: {
      total_return_pct: res.metrics.total_return_pct,
      sharpe_ratio: res.metrics.sharpe_ratio,
      max_drawdown_pct: res.metrics.max_drawdown_pct,
    },
    created_at: new Date().toISOString(),
  };

  if (state.sb && state.user) {
    const { data, error } = await state.sb
      .from("saved_strategies")
      .insert({ user_id: state.user.id, ...item })
      .select("*")
      .single();
    if (error) {
      showToast(`Save error: ${error.message}`);
      return;
    }
    state.savedStrategies.unshift(data);
    showToast("Strategy snapshot saved to your account");
  } else {
    item.id = `local-${Date.now()}`;
    state.savedStrategies.unshift(item);
    saveJsonStorage("oxide_saved_strategies_v3", state.savedStrategies);
    showToast("Snapshot saved on this device (sign in to sync across devices)");
  }
  notifyStore("workspace");
}

export async function savePortfolioSnapshot() {
  if (!state.portfolioReport) await executePortfolio();
  if (!state.portfolioReport) {
    showToast("Add at least 2 tickers and run the solver before saving", { tone: "warn" });
    return false;
  }
  const rep = state.portfolioReport;
  const item = {
    name: `${rep.symbols.slice(0, 4).join("+")}${rep.symbols.length > 4 ? "..." : ""} (${
      ALLOC_LABELS[state.portfolioMode] || state.portfolioMode
    })`,
    symbols: rep.symbols,
    allocation_mode: state.portfolioMode,
    rebalance_cadence: state.portfolioCadence,
    custom_weights:
      state.portfolioMode === "custom_weights" ? { ...(state.portfolioCustomWeights || {}) } : {},
    metrics_snapshot: {
      total_return_pct: rep.metrics.total_return_pct,
      sharpe_ratio: rep.metrics.sharpe_ratio,
      diversification_benefit_pct: rep.diversification_benefit_pct,
    },
    created_at: new Date().toISOString(),
  };

  if (state.sb && state.user) {
    const { data, error } = await state.sb
      .from("saved_portfolios")
      .insert({ user_id: state.user.id, ...item })
      .select("*")
      .single();
    if (error) {
      showToast(`Save error: ${error.message}`, { tone: "error" });
      return false;
    }
    state.savedPortfolios.unshift(data);
    showToast("Portfolio saved to your account", { tone: "success" });
  } else {
    item.id = `local-${Date.now()}`;
    state.savedPortfolios.unshift(item);
    saveJsonStorage("oxide_saved_portfolios_v3", state.savedPortfolios);
    showToast("Portfolio saved on this device (sign in to sync across devices)", { tone: "success" });
  }
  notifyStore("workspace");
  return true;
}

export async function togglePinActiveInstitution() {
  const rep = state.active13fReport;
  if (!rep) return;
  const exists = state.trackedInstitutions.find((x) => x.cik === rep.cik);
  if (exists) {
    if (state.sb && state.user) {
      const { error } = await state.sb
        .from("user_tracked_institutions")
        .delete()
        .eq("user_id", state.user.id)
        .eq("cik", rep.cik);
      if (error) {
        showToast(`Unpin error: ${error.message}`);
        return;
      }
    }
    state.trackedInstitutions = state.trackedInstitutions.filter((x) => x.cik !== rep.cik);
    showToast(`Unpinned ${rep.institution_name}`);
  } else {
    if (state.sb && state.user) {
      const { error } = await state.sb.from("user_tracked_institutions").upsert(
        {
          user_id: state.user.id,
          cik: rep.cik,
          institution_name: rep.institution_name,
          latest_filing_date: rep.filing_date || "",
          notes: `Form ${rep.form_type} (${rep.filing_date})`,
        },
        { onConflict: "user_id,cik" }
      );
      if (error) {
        showToast(`Pin error: ${error.message}`);
        return;
      }
    }
    state.trackedInstitutions.unshift({
      cik: rep.cik,
      name: rep.institution_name,
      latest_filing_date: rep.filing_date,
    });
    showToast(
      state.user
        ? `Pinned ${rep.institution_name} to your account`
        : `Pinned ${rep.institution_name} on this device`
    );
  }
  saveJsonStorage("oxide_tracked_13f_v4", state.trackedInstitutions);
  notifyStore("institutions");
}

export async function syncPaperBrokerToCloud(onNavigate) {
  const snap = state.liveSnapshot;
  if (!snap) return;
  if (!state.sb || !state.user) {
    if (onNavigate) await onNavigate("auth");
    showToast("Sign in to save your paper trading ledger across devices");
    return;
  }
  const { error } = await state.sb.from("paper_broker_accounts").upsert(
    {
      user_id: state.user.id,
      symbol: snap.symbol,
      timeframe: snap.timeframe,
      strategy_id: snap.strategy_id,
      cash: snap.cash,
      equity: snap.equity,
      realized_pnl: snap.realized_pnl,
      open_position: snap.open_position || null,
      trade_history: snap.trades || [],
    },
    { onConflict: "user_id" }
  );
  showToast(
    error ? `Ledger save error: ${error.message}` : "Paper trading ledger saved to your account"
  );
}

export async function persistPortfolioLot(lot) {
  const row = {
    id: lot.id || crypto.randomUUID(),
    symbol: String(lot.symbol || "").trim().toUpperCase(),
    side: lot.side || "buy",
    shares: Number(lot.shares),
    cost_basis_per_share: Number(lot.cost_basis_per_share),
    trade_date: lot.trade_date || new Date().toISOString().slice(0, 10),
    account_label: String(lot.account_label || "Taxable").slice(0, 48),
    notes: String(lot.notes || "").slice(0, 240),
    created_at: lot.created_at || new Date().toISOString(),
  };
  if (state.sb && state.user) {
    const { data, error } = await state.sb
      .from("portfolio_lots")
      .insert({ ...row, user_id: state.user.id })
      .select("*")
      .single();
    if (!error && data) {
      state.portfolioLots = [data, ...(state.portfolioLots || [])];
      saveJsonStorage("oxide_portfolio_lots_v6", state.portfolioLots);
      notifyStore("portfolio_lots");
      return data;
    }
  }
  state.portfolioLots = [row, ...(state.portfolioLots || [])];
  saveJsonStorage("oxide_portfolio_lots_v6", state.portfolioLots);
  notifyStore("portfolio_lots");
  return row;
}

/**
 * Supabase query builders are PromiseLike (they expose `.then` but NOT `.catch`),
 * so chaining `.catch()` throws a TypeError. Always await inside try/catch instead.
 * Returns `{ error }` so callers can decide whether to surface a failure.
 */
export async function runCloudMutation(query) {
  try {
    const res = await query;
    return { error: res?.error || null };
  } catch (err) {
    return { error: err || new Error("cloud_mutation_failed") };
  }
}

export async function deletePortfolioLot(id) {
  if (state.sb && state.user) {
    await runCloudMutation(state.sb.from("portfolio_lots").delete().eq("id", id));
  }
  state.portfolioLots = (state.portfolioLots || []).filter((l) => l.id !== id);
  saveJsonStorage("oxide_portfolio_lots_v6", state.portfolioLots);
  notifyStore("portfolio_lots");
}

export async function persistPriceAlert(alert) {
  const row = {
    id: alert.id || crypto.randomUUID(),
    symbol: String(alert.symbol || "").trim().toUpperCase(),
    condition_type: alert.condition_type || "price_below",
    threshold_value: alert.threshold_value != null ? Number(alert.threshold_value) : null,
    note: String(alert.note || "").slice(0, 200),
    is_active: alert.is_active !== false,
    persistent: alert.persistent !== false,
    snoozed_until: alert.snoozed_until || null,
    created_at: alert.created_at || new Date().toISOString(),
  };
  if (state.sb && state.user) {
    const { data, error } = await state.sb
      .from("price_alerts")
      .insert({ ...row, user_id: state.user.id })
      .select("*")
      .single();
    if (!error && data) {
      state.priceAlerts = [data, ...(state.priceAlerts || [])];
      saveJsonStorage("oxide_price_alerts_v6", state.priceAlerts);
      notifyStore("alerts");
      return data;
    }
  }
  state.priceAlerts = [row, ...(state.priceAlerts || [])];
  saveJsonStorage("oxide_price_alerts_v6", state.priceAlerts);
  notifyStore("alerts");
  return row;
}

export async function updatePriceAlertState(id, patch = {}) {
  const cleanPatch = {};
  if (typeof patch.is_active === "boolean") cleanPatch.is_active = patch.is_active;
  if (typeof patch.persistent === "boolean") cleanPatch.persistent = patch.persistent;
  if ("snoozed_until" in patch) cleanPatch.snoozed_until = patch.snoozed_until || null;
  if ("triggered_at" in patch) cleanPatch.triggered_at = patch.triggered_at || null;
  if (state.sb && state.user && id) {
    await runCloudMutation(state.sb.from("price_alerts").update(cleanPatch).eq("id", id));
  }
  state.priceAlerts = (state.priceAlerts || []).map((a) =>
    a.id === id ? { ...a, ...cleanPatch } : a
  );
  saveJsonStorage("oxide_price_alerts_v6", state.priceAlerts);
  notifyStore("alerts");
}

export async function deletePriceAlert(id) {
  if (state.sb && state.user) {
    await runCloudMutation(state.sb.from("price_alerts").delete().eq("id", id));
  }
  state.priceAlerts = (state.priceAlerts || []).filter((a) => a.id !== id);
  saveJsonStorage("oxide_price_alerts_v6", state.priceAlerts);
  notifyStore("alerts");
}

export async function persistJournalEntry(entry) {
  const row = {
    id: entry.id || crypto.randomUUID(),
    symbol: String(entry.symbol || "").trim().toUpperCase(),
    stance: entry.stance || "buy_thesis",
    title: String(entry.title || "").slice(0, 160),
    thesis_notes: String(entry.thesis_notes || "").slice(0, 1000),
    target_price: entry.target_price != null ? Number(entry.target_price) : null,
    snapshot_price: entry.snapshot_price != null ? Number(entry.snapshot_price) : null,
    snapshot_pe: entry.snapshot_pe != null ? Number(entry.snapshot_pe) : null,
    snapshot_verdict: entry.snapshot_verdict || null,
    created_at: entry.created_at || new Date().toISOString(),
  };
  if (state.sb && state.user) {
    const { data, error } = await state.sb
      .from("investment_journal")
      .insert({ ...row, user_id: state.user.id })
      .select("*")
      .single();
    if (!error && data) {
      state.investmentJournal = [data, ...(state.investmentJournal || [])];
      saveJsonStorage("oxide_investment_journal_v6", state.investmentJournal);
      notifyStore("journal");
      return data;
    }
  }
  state.investmentJournal = [row, ...(state.investmentJournal || [])];
  saveJsonStorage("oxide_investment_journal_v6", state.investmentJournal);
  notifyStore("journal");
  return row;
}

export async function deleteJournalEntry(id) {
  if (state.sb && state.user) {
    await runCloudMutation(state.sb.from("investment_journal").delete().eq("id", id));
  }
  state.investmentJournal = (state.investmentJournal || []).filter((j) => j.id !== id);
  saveJsonStorage("oxide_investment_journal_v6", state.investmentJournal);
  notifyStore("journal");
}

export async function persistSavedValuation(snap) {
  const row = {
    id: snap.id || crypto.randomUUID(),
    symbol: String(snap.symbol || "").trim().toUpperCase(),
    fair_value: Number(snap.fair_value ?? 0),
    spot_price: Number(snap.spot_price ?? 0),
    upside_pct: Number(snap.upside_pct ?? 0),
    implied_cagr_pct:
      snap.implied_cagr_pct != null ? Number(snap.implied_cagr_pct) : null,
    wacc_pct: Number(snap.wacc_pct ?? 9.0),
    fcf_growth_pct: Number(snap.fcf_growth_pct ?? 10.0),
    terminal_growth_pct: Number(snap.terminal_growth_pct ?? 2.75),
    created_at: snap.created_at || new Date().toISOString(),
  };
  if (state.sb && state.user) {
    const { data, error } = await state.sb
      .from("saved_valuations")
      .insert({ ...row, user_id: state.user.id })
      .select("*")
      .single();
    if (!error && data) {
      state.savedValuations = [data, ...(state.savedValuations || [])].slice(0, 50);
      saveJsonStorage("oxide_saved_valuations_v6", state.savedValuations);
      notifyStore("valuations");
      return data;
    }
  }
  state.savedValuations = [row, ...(state.savedValuations || [])].slice(0, 50);
  saveJsonStorage("oxide_saved_valuations_v6", state.savedValuations);
  notifyStore("valuations");
  return row;
}

export async function deleteSavedValuation(id) {
  if (state.sb && state.user) {
    await runCloudMutation(state.sb.from("saved_valuations").delete().eq("id", id));
  }
  state.savedValuations = (state.savedValuations || []).filter((v) => v.id !== id);
  saveJsonStorage("oxide_saved_valuations_v6", state.savedValuations);
  notifyStore("valuations");
}

export async function persistSyncedTradesBatch(newFills) {
  const existingHashes = new Set(
    (state.syncedTrades || []).map((t) => t.dedupe_hash).filter(Boolean)
  );
  const uniqueIncoming = [];
  let skippedCount = 0;

  for (const f of newFills || []) {
    if (!f || !f.symbol || !f.dedupe_hash) continue;
    if (existingHashes.has(f.dedupe_hash)) {
      skippedCount++;
      continue;
    }
    existingHashes.add(f.dedupe_hash);
    uniqueIncoming.push({
      id: f.id || crypto.randomUUID(),
      dedupe_hash: String(f.dedupe_hash).slice(0, 128),
      broker: String(f.broker || "Wealthsimple").slice(0, 48),
      account_label: String(f.account_label || "Personal").slice(0, 64),
      symbol: String(f.symbol).trim().toUpperCase().slice(0, 20),
      side: ["buy", "sell", "dividend", "drip"].includes(f.side) ? f.side : "buy",
      quantity: Number(f.quantity),
      price: Number(f.price),
      fee: Math.max(0, Number(f.fee || 0)),
      currency: String(f.currency || "USD").toUpperCase().slice(0, 8),
      executed_at: f.executed_at || new Date().toISOString(),
      emotion_tag: f.emotion_tag ? String(f.emotion_tag).slice(0, 32) : null,
      notes: String(f.notes || "").slice(0, 300),
    });
  }

  let persistedRows = uniqueIncoming;
  if (state.sb && state.user && uniqueIncoming.length > 0) {
    const cloudAdded = [];
    for (let i = 0; i < uniqueIncoming.length; i += 200) {
      const chunk = uniqueIncoming.slice(i, i + 200).map((r) => ({
        ...r,
        user_id: state.user.id,
      }));
      const { data, error } = await state.sb
        .from("synced_trades")
        .upsert(chunk, { onConflict: "user_id,dedupe_hash", ignoreDuplicates: true })
        .select("*");
      if (!error && Array.isArray(data)) {
        cloudAdded.push(
          ...data.map((t) => ({
            ...t,
            quantity: Number(t.quantity),
            price: Number(t.price),
            fee: Number(t.fee || 0),
          }))
        );
      }
    }
    if (cloudAdded.length > 0) {
      persistedRows = cloudAdded;
    }
  }

  const merged = [...persistedRows, ...(state.syncedTrades || [])].sort((a, b) =>
    String(b.executed_at || "").localeCompare(String(a.executed_at || ""))
  );
  state.syncedTrades = merged.slice(0, 2500);
  saveJsonStorage("oxide_synced_trades_v61", state.syncedTrades);
  notifyStore("synced_trades");
  return { addedCount: uniqueIncoming.length, skippedCount };
}

export async function updateSyncedTradeEmotion(id, emotionTag, notes = undefined) {
  const cleanTag = emotionTag && emotionTag !== "Untagged" ? String(emotionTag).slice(0, 32) : null;
  const patch = { emotion_tag: cleanTag };
  if (notes !== undefined) patch.notes = String(notes || "").slice(0, 300);

  if (state.sb && state.user) {
    await runCloudMutation(state.sb.from("synced_trades").update(patch).eq("id", id));
  }
  state.syncedTrades = (state.syncedTrades || []).map((t) =>
    t.id === id ? { ...t, ...patch } : t
  );
  saveJsonStorage("oxide_synced_trades_v61", state.syncedTrades);
  notifyStore("synced_trades");
}

export async function deleteSyncedTrade(id) {
  if (state.sb && state.user) {
    await runCloudMutation(state.sb.from("synced_trades").delete().eq("id", id));
  }
  state.syncedTrades = (state.syncedTrades || []).filter((t) => t.id !== id);
  saveJsonStorage("oxide_synced_trades_v61", state.syncedTrades);
  notifyStore("synced_trades");
}

export async function clearSyncedTrades(brokerFilter = "ALL") {
  if (state.sb && state.user) {
    let q = state.sb.from("synced_trades").delete().eq("user_id", state.user.id);
    if (brokerFilter && brokerFilter !== "ALL") q = q.eq("broker", brokerFilter);
    await runCloudMutation(q);
  }
  state.syncedTrades =
    brokerFilter && brokerFilter !== "ALL"
      ? (state.syncedTrades || []).filter((t) => t.broker !== brokerFilter)
      : [];
  saveJsonStorage("oxide_synced_trades_v61", state.syncedTrades);
  notifyStore("synced_trades");
}

export async function signOutCloud(scope = "local") {
  disconnectBrokerWebSocket();
  if (state.sb) {
    const { error } = await state.sb.auth.signOut({ scope });
    if (error) showToast(`Sign out error: ${error.message}`);
  }
  state.user = null;
  state.entitlement = null;
  state.liveSnapshot = null;
  renderAuthHeaderBadge();
  notifyStore("entitlement");
  notifyStore("auth");
  showToast(
    scope === "global"
      ? "Signed out of all devices — returned to Guest Mode"
      : "Signed out — returned to Guest Mode"
  );
}
