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
import { $, showToast } from "../utils/format.js";
import { disconnectBrokerWebSocket, executePortfolio, sendBrokerControl } from "./engine.js";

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
        ? "That email link was already used or expired. If you already clicked it once, your email is confirmed — sign in with your password below."
        : `${errDesc || "Email confirmation error"}. Try signing in with your password or request a one-time code.`;
    state.authUrlNotice = { message: friendly, kind: "info" };
    return { forceRoute: "auth", hasTokenCallback: false, tokenHash: null, tokenType: null };
  }

  const hasAccessToken = hashParams.has("access_token") || rawHash.includes("access_token=");
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const tokenType = searchParams.get("type");

  if (hasAccessToken || code || (tokenHash && tokenType)) {
    return {
      forceRoute: "workspace",
      hasTokenCallback: true,
      tokenHash,
      tokenType,
    };
  }
  return { forceRoute: null, hasTokenCallback: false, tokenHash: null, tokenType: null };
}

export function renderAuthHeaderBadge() {
  const syncPill = $("nav-sync-pill");
  const authLabel = $("header-auth-label");
  if (!syncPill || !authLabel) return;

  if (state.user) {
    authLabel.textContent = (state.user.email || "Account").split("@")[0];
    syncPill.textContent = "CLOUD";
    syncPill.classList.add("pass");
  } else {
    authLabel.textContent = "Sign In";
    syncPill.textContent = "LOCAL";
    syncPill.classList.remove("pass");
  }
}

export function initSupabaseClient(onNavigate) {
  if (!window.supabase || typeof window.supabase.createClient !== "function") return;
  state.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });

  state.sb.auth.onAuthStateChange(async (event, session) => {
    const prevUserId = state.user?.id || null;
    state.user = session?.user || null;
    if (state.user) state.pendingSignup = null;
    renderAuthHeaderBadge();
    notifyStore("auth");

    if (state.user && state.user.id !== prevUserId) {
      if ((window.location.hash || "").includes("access_token=")) {
        window.history.replaceState(null, "", `${APP_BASE}/workspace`);
      }
      await syncFromSupabaseCloud();
      if (event === "SIGNED_IN" && state.activeRoute === "auth" && onNavigate) {
        showToast(`Signed in as ${state.user.email}`);
        await onNavigate("workspace");
      }
    } else if (!state.user && prevUserId) {
      notifyStore("workspace");
    }
  });
}

export async function syncFromSupabaseCloud() {
  if (!state.sb || !state.user) return;
  try {
    const [prefRes, wlRes, stratRes, portRes, brokerRes, trackedRes] = await Promise.all([
      state.sb.from("user_preferences").select("*").maybeSingle(),
      state.sb.from("user_watchlists").select("*").order("created_at", { ascending: false }),
      state.sb.from("saved_strategies").select("*").order("created_at", { ascending: false }),
      state.sb.from("saved_portfolios").select("*").order("created_at", { ascending: false }),
      state.sb.from("paper_broker_accounts").select("*").maybeSingle(),
      state.sb
        .from("user_tracked_institutions")
        .select("*")
        .order("created_at", { ascending: false }),
    ]);

    if (prefRes.data) {
      const p = prefRes.data;
      state.displayName = p.display_name || "";
      state.defaultStartupSymbol = p.default_symbol || state.symbol || "";
      state.risk.initial_capital = Number(p.initial_capital || 10000);
      state.risk.risk_per_trade_pct = Number(p.risk_per_trade_pct || 2.0);
      state.risk.commission_bps = Number(p.commission_bps ?? 4);
      state.risk.position_sizing_mode = p.position_sizing_mode || "atr_risk_parity";
      if (p.theme) {
        state.theme = p.theme === "light" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", state.theme);
      }
      if (p.ui_layout?.experienceMode) {
        state.experienceMode = p.ui_layout.experienceMode;
      }
    }

    const syncErrors = [prefRes, wlRes, stratRes, portRes, brokerRes, trackedRes]
      .map((r) => r.error)
      .filter(Boolean);
    if (syncErrors.length > 0) {
      showToast(`Cloud sync incomplete: ${syncErrors[0].message}`);
      return;
    }
    if (Array.isArray(wlRes.data)) {
      state.savedWatchlists = wlRes.data;
    }
    if (Array.isArray(wlRes.data) && wlRes.data.length > 0) {
      state.savedWatchlists = wlRes.data;
      const activeWl = wlRes.data.find((w) => w.is_active) || wlRes.data[0];
      if (activeWl?.symbols?.length > 0) {
        state.watchlist = activeWl.symbols;
        state.activeWatchlistName = activeWl.name.toUpperCase();
      }
    }

    if (Array.isArray(stratRes.data)) state.savedStrategies = stratRes.data;
    if (Array.isArray(portRes.data)) state.savedPortfolios = portRes.data;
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

    notifyStore("cloud_synced");
    showToast("Synced workspace from Supabase Cloud");
  } catch (_) {}
}

export async function saveUserPreferences(formValues) {
  state.displayName = formValues.displayName;
  state.defaultStartupSymbol = formValues.defaultSymbol;
  state.risk.initial_capital = formValues.initialCapital;
  state.risk.risk_per_trade_pct = formValues.riskPct;
  state.risk.position_sizing_mode = formValues.sizingMode;
  state.experienceMode = formValues.expMode;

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
      visiblePanels: state.visiblePanels,
      chartLayers: state.chartLayers,
      chartSubpanes: state.chartSubpanes,
    },
  };
  saveJsonStorage("oxide_prefs_v3", payload);

  if (state.sb && state.user) {
    const { error } = await state.sb
      .from("user_preferences")
      .upsert({ user_id: state.user.id, ...payload }, { onConflict: "user_id" });
    if (error) {
      showToast(`Cloud save error: ${error.message}`);
      return;
    }
    showToast("Saved preferences to Supabase Postgres");
  } else {
    showToast("Saved preferences locally (Sign in to sync to Supabase)");
  }
  notifyStore("preferences");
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
      showToast(`Cloud save error: ${error.message}`);
      return;
    }
    state.savedStrategies.unshift(data);
    showToast("Strategy snapshot saved to Supabase Postgres");
  } else {
    item.id = `local-${Date.now()}`;
    state.savedStrategies.unshift(item);
    saveJsonStorage("oxide_saved_strategies_v3", state.savedStrategies);
    showToast("Snapshot saved locally (Sign in on /auth for cloud sync)");
  }
  notifyStore("workspace");
}

export async function savePortfolioSnapshot() {
  if (!state.portfolioReport) await executePortfolio();
  if (!state.portfolioReport) return;
  const rep = state.portfolioReport;
  const item = {
    name: `${rep.symbols.slice(0, 4).join("+")}${rep.symbols.length > 4 ? "..." : ""} (${
      ALLOC_LABELS[state.portfolioMode] || state.portfolioMode
    })`,
    symbols: rep.symbols,
    allocation_mode: state.portfolioMode,
    rebalance_cadence: state.portfolioCadence,
    custom_weights: {},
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
      showToast(`Cloud save error: ${error.message}`);
      return;
    }
    state.savedPortfolios.unshift(data);
    showToast("Portfolio saved to Supabase Postgres");
  } else {
    item.id = `local-${Date.now()}`;
    state.savedPortfolios.unshift(item);
    saveJsonStorage("oxide_saved_portfolios_v3", state.savedPortfolios);
    showToast("Portfolio saved locally (Sign in on /auth for cloud sync)");
  }
  notifyStore("workspace");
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
        showToast(`Cloud unpin error: ${error.message}`);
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
        showToast(`Cloud pin error: ${error.message}`);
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
        ? `Pinned ${rep.institution_name} to Supabase Postgres`
        : `Pinned ${rep.institution_name} locally`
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
    showToast("Sign in to persist your paper brokerage ledger in Supabase Postgres");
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
    error ? `Ledger sync error: ${error.message}` : "Paper brokerage ledger synced to Supabase Postgres"
  );
}

export async function signOutCloud() {
  disconnectBrokerWebSocket();
  if (state.sb) {
    const { error } = await state.sb.auth.signOut();
    if (error) showToast(`Sign out error: ${error.message}`);
  }
  state.user = null;
  state.liveSnapshot = null;
  renderAuthHeaderBadge();
  notifyStore("auth");
  showToast("Signed out — returned to local Guest Mode");
}
