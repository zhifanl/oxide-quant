import {
  deriveUserProfileSummary,
  ensureSupabaseClient,
  exportWorkspaceBackupJson,
  fetchAuthExternalProviders,
  importWorkspaceBackupJson,
  INVESTOR_MANDATE_PRESETS,
  saveUserPreferences,
  signOutCloud,
  startOAuthProviderFlow,
  syncFromSupabaseCloud,
  unlinkOAuthProviderFlow,
  updateAccountPassword,
} from "../services/cloudSync.js";
import { buildRouteHref } from "../router.js";
import { CASL_CONSENT_COPY, LEGAL_VERSION } from "../services/legalContent.js";
import {
  APP_BASE,
  ASSET_PREFIX,
  SIZING_LABELS,
  state,
  subscribeStore,
} from "../store.js";
import { $, escapeHtml, fmtPct, fmtUsd, showToast } from "../utils/format.js";
import { t } from "../utils/i18n.js";

const GOOGLE_SVG = `<svg class="oauth-icon" viewBox="0 0 24 24" aria-hidden="true">
  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/>
  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/>
  <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29a11.99 11.99 0 0 0 0 10.76l3.98-3.09z"/>
  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/>
</svg>`;

const GITHUB_SVG = `<svg class="oauth-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  <path d="M12 .5C5.65.5.5 5.66.5 12.02c0 5.09 3.29 9.41 7.86 10.94.58.1.79-.25.79-.56 0-.27-.01-1.17-.02-2.12-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.96 10.96 0 0 1 5.78 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.24 2.76.12 3.05.74.81 1.18 1.83 1.18 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.67.8.56A11.53 11.53 0 0 0 23.5 12.02C23.5 5.66 18.35.5 12 .5z"/>
</svg>`;

function formatShortDate(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch (_) {
    return String(iso).slice(0, 10);
  }
}

function formatProviderName(p) {
  const clean = String(p || "email").toLowerCase();
  if (clean === "google") return "Google";
  if (clean === "github") return "GitHub";
  return "Email";
}

export function createPageController({ navigateTo, setExperienceMode }) {
  let unsubStore = null;
  let onFocus = null;
  let onVisChange = null;
  let turnstileWidgetId = null;

  function syncSignedOutOauthButtons() {
    const grid = $("auth-oauth-grid");
    const div = $("auth-oauth-divider");
    const gBtn = $("btn-oauth-google");
    const ghBtn = $("btn-oauth-github");
    if (!grid || !div || !gBtn || !ghBtn) return;

    const ext = state.authExternalProviders;
    const googleOn = ext ? Boolean(ext.google) : false;
    const githubOn = ext ? Boolean(ext.github) : false;

    gBtn.hidden = !googleOn;
    ghBtn.hidden = !githubOn;
    const activeCount = (googleOn ? 1 : 0) + (githubOn ? 1 : 0);
    grid.hidden = activeCount === 0;
    div.hidden = activeCount === 0;
    grid.style.gridTemplateColumns = activeCount === 1 ? "1fr" : "";
  }

  function loadTurnstileScriptOnce() {
    if (!state.turnstileSitekey) return Promise.resolve(false);
    if (window.turnstile && typeof window.turnstile.render === "function") {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let existing = document.getElementById("cf-turnstile-script");
      if (!existing) {
        existing = document.createElement("script");
        existing.id = "cf-turnstile-script";
        existing.src =
          "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        existing.async = true;
        existing.defer = true;
        document.head.appendChild(existing);
      }
      const checkTimer = setInterval(() => {
        if (window.turnstile && typeof window.turnstile.render === "function") {
          clearInterval(checkTimer);
          resolve(true);
        }
      }, 80);
      setTimeout(() => {
        clearInterval(checkTimer);
        resolve(Boolean(window.turnstile));
      }, 6000);
    });
  }

  async function mountTurnstileWidget() {
    const slot = $("auth-turnstile-slot");
    const wrap = $("auth-turnstile-wrap");
    if (
      !slot ||
      !wrap ||
      state.user ||
      !state.turnstileSitekey ||
      !state.edgeCapabilities?.turnstile_siteverify
    ) {
      return;
    }
    const ready = await loadTurnstileScriptOnce();
    if (!ready || !window.turnstile || !$("auth-turnstile-slot")) return;
    if (turnstileWidgetId != null) {
      try {
        window.turnstile.remove(turnstileWidgetId);
      } catch (_) {}
      turnstileWidgetId = null;
    }
    wrap.hidden = false;
    slot.innerHTML = "";
    turnstileWidgetId = window.turnstile.render(slot, {
      sitekey: state.turnstileSitekey,
      action: "auth_submit",
      theme: state.theme === "light" ? "light" : "dark",
    });
  }

  async function verifyTurnstileIfEnabled() {
    if (!state.turnstileSitekey || !state.edgeCapabilities?.turnstile_siteverify) return;
    const token =
      turnstileWidgetId != null && window.turnstile
        ? window.turnstile.getResponse(turnstileWidgetId)
        : "";
    if (!token) {
      throw new Error("Complete the automated security verification below first.");
    }
    const resp = await fetch(`${ASSET_PREFIX}api/turnstile/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        "cf-turnstile-response": token,
        action: "auth_submit",
      }),
    });
    if (!resp.ok) {
      throw new Error("Security verification expired or failed — please try again.");
    }
  }

  function setFeedback(message, kind = "info", targetId = "auth-feedback-msg") {
    const el = $(targetId);
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.className = `auth-status-msg ${kind}`;
    el.textContent = message;
  }

  function detectActiveMandateId() {
    const curRisk = Number(state.risk.risk_per_trade_pct);
    const curVol = Number(state.risk.target_volatility_pct);
    const curSize = state.risk.position_sizing_mode;
    const match = INVESTOR_MANDATE_PRESETS.find(
      (p) =>
        Math.abs(p.riskPct - curRisk) < 0.05 &&
        Math.abs(p.targetVolPct - curVol) < 0.5 &&
        p.sizingMode === curSize
    );
    return match ? match.id : "";
  }

  function renderSignedInHub() {
    const hubEl = $("auth-profile-hub");
    if (!hubEl || !state.user) return;
    const profile = deriveUserProfileSummary(state.user);
    const activeMandate = detectActiveMandateId();
    const paperEquity = Number(state.liveSnapshot?.equity ?? state.risk.initial_capital ?? 10000);
    const paperRet = Number(state.liveSnapshot?.total_return_pct ?? 0);
    const syncTimeTxt = state.lastCloudSyncAt
      ? `Synced ${new Date(state.lastCloudSyncAt).toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
        })}`
      : "Cloud Sync Ready";

    const avatarMarkup = profile.avatarUrl
      ? `<img src="${escapeHtml(profile.avatarUrl)}" alt="" class="profile-avatar-lg" referrerpolicy="no-referrer" />`
      : `<div class="profile-monogram-lg">${escapeHtml(profile.initials)}</div>`;

    const hasGoogle = profile.providers.includes("google");
    const hasGithub = profile.providers.includes("github");
    const hasEmail = profile.providers.includes("email") || Boolean(profile.email);
    const canUnlink = profile.providers.length >= 2;
    const ext = state.authExternalProviders;
    const googleConfigured = ext ? Boolean(ext.google) : true;
    const githubConfigured = ext ? Boolean(ext.github) : true;

    hubEl.innerHTML = `
      <div class="surface-card profile-hero-card">
        <div class="profile-hero-left">
          ${avatarMarkup}
          <div class="profile-hero-meta">
            <div class="profile-title-row">
              <h2>${escapeHtml(profile.label)}</h2>
              <span class="badge badge-pass">SIGNED IN · ${escapeHtml(
                formatProviderName(profile.primaryProvider).toUpperCase()
              )}</span>
              <span class="pill-tag">${escapeHtml(syncTimeTxt)}</span>
            </div>
            <div class="profile-sub-row">
              <span>${escapeHtml(profile.email || "Verified Account")}</span>
              ${
                state.investorTitle
                  ? `<span>· ${escapeHtml(state.investorTitle)}</span>`
                  : ""
              }
              <span>· Member since ${escapeHtml(formatShortDate(profile.createdAt))}</span>
            </div>
          </div>
        </div>
        <div class="hero-actions" style="flex-wrap:wrap;">
          <button type="button" class="btn-outline compact" id="btn-prof-sync-now">
            <svg class="icon-14"><use href="#ic-refresh"></use></svg>
            <span>Sync Now</span>
          </button>
          <a href="${buildRouteHref("workspace")}" class="btn-primary compact" data-route="workspace">
            <svg class="icon-14"><use href="#ic-layers"></use></svg>
            <span>Open Watchlists &amp; Portfolios</span>
          </a>
          <button type="button" class="btn-outline compact" id="btn-auth-signout">
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      <div class="kpi-grid profile-kpi-grid">
        <a href="${buildRouteHref("workspace")}" class="kpi-card profile-kpi-link" data-route="workspace">
          <div class="kpi-label"><span>Named Watchlists</span><span class="kpi-tag">VIEW</span></div>
          <div class="kpi-value">${state.savedWatchlists.length}</div>
          <div class="kpi-sub">${state.watchlist.length} symbols pinned on top bar</div>
        </a>
        <a href="${buildRouteHref("institutions")}" class="kpi-card profile-kpi-link" data-route="institutions">
          <div class="kpi-label"><span>Pinned 13F Filers</span><span class="kpi-tag">13F</span></div>
          <div class="kpi-value">${state.trackedInstitutions.length}</div>
          <div class="kpi-sub">Tracked institutional SEC managers</div>
        </a>
        <a href="${buildRouteHref("portfolio")}" class="kpi-card profile-kpi-link" data-route="portfolio">
          <div class="kpi-label"><span>Saved Portfolios</span><span class="kpi-tag">ALLOC</span></div>
          <div class="kpi-value">${state.savedPortfolios.length}</div>
          <div class="kpi-sub">${state.portfolioSymbols.length} active studio constituents</div>
        </a>
        <a href="${buildRouteHref("terminal")}" class="kpi-card profile-kpi-link" data-route="terminal">
          <div class="kpi-label"><span>Strategy Snapshots</span><span class="kpi-tag">T+1</span></div>
          <div class="kpi-value">${state.savedStrategies.length}</div>
          <div class="kpi-sub">Model: ${escapeHtml(
            SIZING_LABELS[state.risk.position_sizing_mode] || "ATR Parity"
          )}</div>
        </a>
        <a href="${buildRouteHref("broker")}" class="kpi-card profile-kpi-link" data-route="broker">
          <div class="kpi-label"><span>Paper Desk Equity</span><span class="kpi-tag">${
            state.liveSnapshot?.running ? "LIVE" : "READY"
          }</span></div>
          <div class="kpi-value">${fmtUsd(paperEquity, 2)}</div>
          <div class="kpi-sub ${paperRet >= 0 ? "positive" : "negative"}">Session Return: ${fmtPct(
      paperRet
    )}</div>
        </a>
      </div>

      <div class="grid-2col-balanced">
        <div class="surface-card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Investor Profile &amp; Risk Mandate</h2>
              <span class="card-subtitle">Choose a 1-click risk mandate preset or fine-tune your personal defaults across devices</span>
            </div>
            <button type="button" class="btn-primary compact" id="btn-prof-save">
              <svg class="icon-14"><use href="#ic-save"></use></svg>
              <span>Save Profile</span>
            </button>
          </div>

          <div class="form-grid-pad">
            <span class="field-label">1-CLICK INVESTOR RISK MANDATE PRESETS</span>
            <div class="mandate-preset-grid mb-12">
              ${INVESTOR_MANDATE_PRESETS.map(
                (m) => `
                <button type="button" class="mandate-card ${
                  activeMandate === m.id ? "active" : ""
                }" data-mandate="${escapeHtml(m.id)}">
                  <div class="mandate-card-top">
                    <strong>${escapeHtml(m.title)}</strong>
                    <span class="mono-val">${m.riskPct.toFixed(2)}% risk</span>
                  </div>
                  <span class="mandate-card-desc">${escapeHtml(m.subtitle)}</span>
                  <span class="mandate-card-tags">${escapeHtml(
                    SIZING_LABELS[m.sizingMode]
                  )} · ${m.targetVolPct.toFixed(0)}% Target Vol</span>
                </button>`
              ).join("")}
            </div>

            <div class="grid-2col">
              <div>
                <label class="field-label" for="prof-display-name">Display Name</label>
                <input type="text" id="prof-display-name" class="text-input" value="${escapeHtml(
                  state.displayName || profile.label
                )}" placeholder="Your Name" maxlength="60" />
              </div>
              <div>
                <label class="field-label" for="prof-investor-title">Investor Focus / Desk Label</label>
                <input type="text" id="prof-investor-title" class="text-input" value="${escapeHtml(
                  state.investorTitle || ""
                )}" placeholder="e.g. Long-Horizon Compounding, Macro Quant" maxlength="80" />
              </div>
            </div>

            <div class="grid-2col mt-10">
              <div>
                <label class="field-label" for="prof-default-symbol">Default Startup Ticker</label>
                <input type="text" id="prof-default-symbol" class="text-input mono-val" value="${escapeHtml(
                  state.defaultStartupSymbol || state.symbol || ""
                )}" placeholder="Auto (Live Top Liquid)" maxlength="16" />
              </div>
              <div>
                <label class="field-label" for="prof-exp-mode">Default Startup Workspace Mode</label>
                <select id="prof-exp-mode" class="text-input">
                  <option value="investor" ${
                    state.experienceMode === "investor" ? "selected" : ""
                  }>Investor Hub (Everyday Research)</option>
                  <option value="advanced" ${
                    state.experienceMode === "advanced" ? "selected" : ""
                  }>Advanced Mode (Screener &amp; Portfolio)</option>
                  <option value="quant" ${
                    state.experienceMode === "quant" ? "selected" : ""
                  }>Pure Quant Lab (Full Backtest Workstation)</option>
                </select>
              </div>
            </div>

            <div class="grid-2col mt-10">
              <div>
                <label class="field-label" for="prof-capital">Default Starting Capital (USD)</label>
                <input type="number" id="prof-capital" class="text-input" value="${
                  state.risk.initial_capital
                }" min="100" step="500" />
              </div>
              <div>
                <label class="field-label" for="prof-sizing-mode">Position Sizing Methodology</label>
                <select id="prof-sizing-mode" class="text-input">
                  <option value="atr_risk_parity" ${
                    state.risk.position_sizing_mode === "atr_risk_parity" ? "selected" : ""
                  }>ATR Stop Risk Parity</option>
                  <option value="volatility_target" ${
                    state.risk.position_sizing_mode === "volatility_target" ? "selected" : ""
                  }>Annualized Volatility Target</option>
                  <option value="half_kelly" ${
                    state.risk.position_sizing_mode === "half_kelly" ? "selected" : ""
                  }>Empirical Half-Kelly</option>
                  <option value="cvar_tail_parity" ${
                    state.risk.position_sizing_mode === "cvar_tail_parity" ? "selected" : ""
                  }>Tail-Risk 95% CVaR Parity</option>
                </select>
              </div>
            </div>

            <div class="grid-2col mt-10">
              <div>
                <label class="field-label" for="prof-risk-pct">Risk Budget per Trade (%)</label>
                <input type="number" id="prof-risk-pct" class="text-input" value="${
                  state.risk.risk_per_trade_pct
                }" min="0.25" max="10" step="0.25" />
              </div>
              <div>
                <label class="field-label" for="prof-target-vol">Target Annualized Volatility (%)</label>
                <input type="number" id="prof-target-vol" class="text-input" value="${
                  state.risk.target_volatility_pct
                }" min="5" max="60" step="1" />
              </div>
            </div>

            <div class="grid-2col mt-10">
              <div>
                <label class="field-label" for="prof-theme">Interface Theme</label>
                <select id="prof-theme" class="text-input">
                  <option value="dark" ${state.theme === "dark" ? "selected" : ""}>Dark Institutional Slate</option>
                  <option value="light" ${state.theme === "light" ? "selected" : ""}>Crisp Daylight Paper</option>
                </select>
              </div>
              <div style="display:flex;align-items:flex-end;">
                <label class="switch-row full-width" style="border:1px solid var(--border-subtle);padding:8px 10px;border-radius:var(--radius-sm);">
                  <span>Colorblind-Safe Chart Palette</span>
                  <input type="checkbox" id="prof-colorblind" ${
                    state.colorblindSafe ? "checked" : ""
                  } />
                  <span class="switch-ui"></span>
                </label>
              </div>
            </div>
          </div>
        </div>

        <div class="profile-right-stack">
          <div class="surface-card">
            <div class="card-header" style="flex-wrap:wrap;gap:8px;">
              <div>
                <h2 class="card-title">Connected Sign-In Methods &amp; Security</h2>
                <span class="card-subtitle">Manage linked 1-click social accounts, password login, and active sessions</span>
              </div>
              <button type="button" class="btn-outline xs" id="btn-recheck-oauth-providers" title="Refresh OAuth provider status from live Auth settings">
                <svg class="icon-13"><use href="#ic-refresh"></use></svg>
                <span>Re-check Status</span>
              </button>
            </div>
            <div class="form-grid-pad">
              <div class="identity-list">
                <div class="identity-row">
                  <div class="identity-left">
                    ${GOOGLE_SVG}
                    <div>
                      <strong>Google</strong>
                      <span>${
                        hasGoogle
                          ? "Linked 1-click Google identity"
                          : googleConfigured
                          ? "1-click Google account sign-in ready"
                          : "Requires free Google OAuth Client ID & Secret"
                      }</span>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                    ${
                      hasGoogle
                        ? `<span class="badge badge-pass">CONNECTED</span>${
                            canUnlink
                              ? `<button type="button" class="btn-outline xs" id="btn-unlink-google">Unlink</button>`
                              : ""
                          }`
                        : googleConfigured
                        ? `<button type="button" class="btn-tonal xs" id="btn-link-google">Connect</button>`
                        : `<span class="pill-tag mono-val">UNAVAILABLE</span>`
                    }
                  </div>
                </div>

                <div class="identity-row">
                  <div class="identity-left">
                    ${GITHUB_SVG}
                    <div>
                      <strong>GitHub</strong>
                      <span>${
                        hasGithub
                          ? "Linked 1-click GitHub identity"
                          : githubConfigured
                          ? "1-click GitHub developer sign-in ready"
                          : "Currently unavailable on this workspace"
                      }</span>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                    ${
                      hasGithub
                        ? `<span class="badge badge-pass">CONNECTED</span>${
                            canUnlink
                              ? `<button type="button" class="btn-outline xs" id="btn-unlink-github">Unlink</button>`
                              : ""
                          }`
                        : githubConfigured
                        ? `<button type="button" class="btn-tonal xs" id="btn-link-github">Connect</button>`
                        : `<span class="pill-tag mono-val">UNAVAILABLE</span>`
                    }
                  </div>
                </div>

                <div class="identity-row">
                  <div class="identity-left">
                    <svg class="icon-18"><use href="#ic-shield"></use></svg>
                    <div>
                      <strong>Email &amp; Magic Code</strong>
                      <span>${escapeHtml(profile.email || "Verified email login")}</span>
                    </div>
                  </div>
                  <span class="badge ${hasEmail ? "badge-pass" : ""}">${
      hasEmail ? "VERIFIED" : "OPTIONAL"
    }</span>
                </div>
              </div>

              <form id="prof-password-form" class="mt-12" style="padding-top:12px;border-top:1px solid var(--border-subtle);">
                <span class="field-label">SET OR UPDATE ACCOUNT PASSWORD</span>
                <div class="basket-add-row mt-6">
                  <input type="password" id="prof-new-password" class="text-input" placeholder="New password (min 6 characters)" minlength="6" autocomplete="new-password" />
                  <button type="submit" class="btn-tonal compact" id="btn-prof-update-pw">Update Password</button>
                </div>
              </form>

              <div class="auth-status-msg mt-10" id="prof-security-feedback" hidden></div>

              <div class="auth-btn-row mt-12" style="padding-top:12px;border-top:1px solid var(--border-subtle);">
                <button type="button" class="btn-outline compact" id="btn-prof-signout-local">Sign Out This Browser</button>
                <button type="button" class="btn-danger-tonal compact" id="btn-prof-signout-global">Sign Out All Devices</button>
              </div>
            </div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Portable Workspace Backup &amp; Optional Market Key</h2>
                <span class="card-subtitle">Export or restore your full watchlists, 13F pins, portfolios, and settings anytime as JSON</span>
              </div>
            </div>
            <div class="form-grid-pad">
              <div class="auth-btn-row">
                <button type="button" class="btn-tonal compact" id="btn-prof-export-json">
                  <svg class="icon-14"><use href="#ic-download"></use></svg>
                  <span>Export Workspace JSON</span>
                </button>
                <label class="btn-outline compact" style="cursor:pointer;justify-content:center;">
                  <svg class="icon-14"><use href="#ic-upload"></use></svg>
                  <span>Import Workspace JSON</span>
                  <input type="file" id="input-prof-import-json" accept=".json,application/json" hidden />
                </label>
              </div>

              <div class="mt-12" style="padding-top:12px;border-top:1px solid var(--border-subtle);">
                <label class="field-label" for="prof-td-key">Optional Twelve Data API Key (Current Session Only)</label>
                <div class="basket-add-row">
                  <input type="password" id="prof-td-key" class="text-input mono-val" value="${escapeHtml(
                    state.twelveDataKey || ""
                  )}" placeholder="Optional — public feeds work out of the box at $0" autocomplete="off" />
                  <button type="button" class="btn-outline compact" id="btn-prof-save-td">Save Key</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    $("btn-auth-signout")?.addEventListener("click", () => signOutCloud("local"));
    $("btn-prof-signout-local")?.addEventListener("click", () => signOutCloud("local"));
    $("btn-prof-signout-global")?.addEventListener("click", () => signOutCloud("global"));
    $("btn-prof-sync-now")?.addEventListener("click", () => syncFromSupabaseCloud({ silent: false }));

    hubEl.querySelectorAll(".mandate-card[data-mandate]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const preset = INVESTOR_MANDATE_PRESETS.find((m) => m.id === btn.dataset.mandate);
        if (!preset) return;
        await saveUserPreferences({
          displayName: $("prof-display-name")?.value.trim() ?? state.displayName,
          investorTitle: $("prof-investor-title")?.value.trim() ?? state.investorTitle,
          defaultSymbol: (
            $("prof-default-symbol")?.value.trim() ||
            state.defaultStartupSymbol ||
            state.symbol ||
            ""
          ).toUpperCase(),
          initialCapital: Number($("prof-capital")?.value) || state.risk.initial_capital,
          riskPct: preset.riskPct,
          targetVolPct: preset.targetVolPct,
          sizingMode: preset.sizingMode,
          expMode: preset.expMode,
          theme: $("prof-theme")?.value || state.theme,
          colorblindSafe: Boolean($("prof-colorblind")?.checked),
        });
        if (setExperienceMode) {
          await setExperienceMode(preset.expMode, { navigateIfHidden: false });
        }
        renderSignedInHub();
      });
    });

    $("btn-prof-save")?.addEventListener("click", async () => {
      const expMode = $("prof-exp-mode")?.value || state.experienceMode;
      await saveUserPreferences({
        displayName: $("prof-display-name")?.value.trim() || "",
        investorTitle: $("prof-investor-title")?.value.trim() || "",
        defaultSymbol: ($("prof-default-symbol")?.value.trim() || state.symbol || "").toUpperCase(),
        initialCapital: Number($("prof-capital")?.value) || 10000,
        riskPct: Number($("prof-risk-pct")?.value) || 2.0,
        targetVolPct: Number($("prof-target-vol")?.value) || 15.0,
        sizingMode: $("prof-sizing-mode")?.value || "atr_risk_parity",
        expMode,
        theme: $("prof-theme")?.value || "dark",
        colorblindSafe: Boolean($("prof-colorblind")?.checked),
      });
      if (setExperienceMode) {
        await setExperienceMode(expMode, { navigateIfHidden: false });
      }
      renderSignedInHub();
    });

    for (const [btnId, prov] of [
      ["btn-link-google", "google"],
      ["btn-link-github", "github"],
    ]) {
      $(btnId)?.addEventListener("click", async () => {
        setFeedback("", "info", "prof-security-feedback");
        const res = await startOAuthProviderFlow(prov, true);
        if (!res.ok) {
          setFeedback(res.message, res.providerDisabled ? "info" : "error", "prof-security-feedback");
        }
      });
    }

    for (const [btnId, prov] of [
      ["btn-unlink-google", "google"],
      ["btn-unlink-github", "github"],
    ]) {
      $(btnId)?.addEventListener("click", async () => {
        setFeedback("", "info", "prof-security-feedback");
        const res = await unlinkOAuthProviderFlow(prov);
        if (!res.ok) {
          setFeedback(res.message, "error", "prof-security-feedback");
        } else {
          renderSignedInHub();
        }
      });
    }

    $("btn-recheck-oauth-providers")?.addEventListener("click", async () => {
      const btn = $("btn-recheck-oauth-providers");
      if (btn) btn.disabled = true;
      try {
        const extNow = await fetchAuthExternalProviders(true);
        renderSignedInHub();
        const activeNames = [
          extNow?.google ? "Google" : null,
          extNow?.github ? "GitHub" : null,
        ].filter(Boolean);
        showToast(
          activeNames.length
            ? `Active 1-click OAuth providers: ${activeNames.join(" & ")}`
            : "GitHub & Google OAuth are still off in project Auth settings"
        );
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    $("prof-password-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pw = $("prof-new-password")?.value || "";
      const btn = $("btn-prof-update-pw");
      if (btn) btn.disabled = true;
      setFeedback("", "info", "prof-security-feedback");
      try {
        await updateAccountPassword(pw);
        if ($("prof-new-password")) $("prof-new-password").value = "";
        setFeedback("Password updated cleanly.", "ok", "prof-security-feedback");
      } catch (err) {
        setFeedback(err.message || String(err), "error", "prof-security-feedback");
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    $("btn-prof-export-json")?.addEventListener("click", exportWorkspaceBackupJson);
    $("input-prof-import-json")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        await importWorkspaceBackupJson(text);
        renderSignedInHub();
      } catch (err) {
        showToast(`Import failed: ${err.message || err}`);
      } finally {
        e.target.value = "";
      }
    });

    if (state.passwordRecoveryActive) {
      state.passwordRecoveryActive = false;
      setFeedback(
        "Recovery session active — enter a new password above and click Update Password.",
        "info",
        "prof-security-feedback"
      );
      setTimeout(() => $("prof-new-password")?.focus(), 40);
    }

    $("btn-prof-save-td")?.addEventListener("click", () => {
      const key = ($("prof-td-key")?.value || "").trim();
      state.twelveDataKey = key;
      try {
        localStorage.removeItem("oxide_td_api_key");
      } catch (_) {}
      showToast(key ? "Applied Twelve Data key for this session" : "Cleared Twelve Data key");
    });
  }

  function renderAuthState() {
    const signedPanel = $("auth-signed-in-panel");
    const formsCard = $("auth-forms-card");
    if (!signedPanel || !formsCard) return;

    if (state.user) {
      signedPanel.hidden = false;
      formsCard.hidden = true;
      renderSignedInHub();
    } else {
      signedPanel.hidden = true;
      formsCard.hidden = false;
      syncSignedOutOauthButtons();
      mountTurnstileWidget();
    }
  }

  function switchTab(tabName) {
    state.authTabMode = tabName;
    state.otpSentToEmail = "";
    state.pendingSignup = null;
    document
      .querySelectorAll("#auth-mode-tabs .seg-item")
      .forEach((b) => b.classList.toggle("active", b.dataset.authTab === tabName));

    const pwWrap = $("auth-password-field-wrap");
    const otpWrap = $("auth-otp-verify-wrap");
    const caslWrap = $("auth-casl-consent-wrap");
    const confirmActions = $("auth-signup-confirm-actions");
    const submitBtn = $("btn-auth-submit");
    if (!pwWrap || !otpWrap || !submitBtn) return;

    $("auth-otp-code").value = "";
    if (confirmActions) confirmActions.hidden = true;
    if (caslWrap) caslWrap.hidden = tabName !== "signup";
    setFeedback("");

    if (tabName === "otp") {
      pwWrap.hidden = true;
      $("auth-password").required = false;
      otpWrap.hidden = true;
      $("auth-otp-label").textContent = "6-Digit One-Time Code (from email)";
      submitBtn.textContent = "Send 1-Click Magic Link & Code";
    } else {
      pwWrap.hidden = false;
      $("auth-password").required = true;
      otpWrap.hidden = true;
      submitBtn.textContent =
        tabName === "signup" ? "Create Account" : "Sign In to Workspace";
    }
  }

  async function tryAutoSignInAfterConfirmation(manualClick = false) {
    if (!state.sb || !state.pendingSignup || state.user) return;
    const now = Date.now();
    if (!manualClick && now - (state.pendingSignup.lastAutoCheckAt || 0) < 4000) return;
    state.pendingSignup.lastAutoCheckAt = now;

    const { email, password } = state.pendingSignup;
    const { data, error } = await state.sb.auth.signInWithPassword({ email, password });
    if (!error && data?.session) {
      state.pendingSignup = null;
      if ($("auth-signup-confirm-actions")) $("auth-signup-confirm-actions").hidden = true;
      setFeedback("Email confirmed and signed in. Opening Workspace...", "ok");
      showToast(`Welcome ${email}`);
      await navigateTo("workspace");
    } else if (manualClick) {
      setFeedback(
        error?.message?.toLowerCase().includes("not confirmed")
          ? "Email is not confirmed yet — click the confirmation link in your inbox (check Spam/Promotions), or click Resend Confirmation."
          : error?.message || "Could not sign in yet.",
        "error"
      );
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = `
        <section class="route-view active">
          <div id="auth-signed-in-panel" hidden>
            <div id="auth-profile-hub" class="profile-hub-stack"></div>
          </div>

          <div class="auth-stage" id="auth-forms-card">
            <div class="auth-card surface-card">
              <div class="auth-brand-row">
                <img src="${escapeHtml(ASSET_PREFIX)}assets/logo-128.png" alt="OxideQuant Logo" class="modal-logo-img" width="44" height="44" />
                <div>
                  <div class="route-breadcrumb">ACCOUNT &amp; DEVICE SYNC</div>
                  <h2>Sign in to OxideQuant</h2>
                </div>
              </div>

              <p class="auth-lead">
                Sync your watchlists, pinned SEC 13F institutions, saved portfolios, strategy snapshots, risk mandate, and paper trading ledger across devices.
              </p>

              <div class="oauth-btn-grid" id="auth-oauth-grid" hidden>
                <button type="button" class="oauth-btn" id="btn-oauth-google" hidden>
                  ${GOOGLE_SVG}
                  <span>Continue with Google</span>
                </button>
                <button type="button" class="oauth-btn" id="btn-oauth-github" hidden>
                  ${GITHUB_SVG}
                  <span>Continue with GitHub</span>
                </button>
              </div>

              <div class="auth-divider" id="auth-oauth-divider" hidden><span>OR CONTINUE WITH EMAIL</span></div>

              <div id="auth-forms-panel">
                <div class="seg-control mb-12" id="auth-mode-tabs">
                  <button type="button" class="seg-item active" data-auth-tab="signin">Sign In</button>
                  <button type="button" class="seg-item" data-auth-tab="signup">Create Account</button>
                  <button type="button" class="seg-item" data-auth-tab="otp">Magic Link / Code</button>
                </div>

                <form id="auth-password-form" class="auth-form">
                  <div>
                    <label class="field-label" for="auth-email">Email Address</label>
                    <input type="email" id="auth-email" class="text-input" placeholder="investor@domain.com" required autocomplete="email" />
                  </div>
                  <div id="auth-password-field-wrap">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                      <label class="field-label" for="auth-password">Password (minimum 6 characters)</label>
                      <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;">
                        <button type="button" class="text-action" id="btn-forgot-password" style="background:none;border:0;font-size:11px;cursor:pointer;padding:0;">Forgot Password?</button>
                        <button type="button" class="text-action" id="btn-toggle-pw-vis" style="background:none;border:0;font-size:11px;cursor:pointer;padding:0;">Show</button>
                      </div>
                    </div>
                    <input type="password" id="auth-password" class="text-input" placeholder="Enter password" minlength="6" required autocomplete="current-password" />
                  </div>
                  <div id="auth-otp-verify-wrap" hidden>
                    <label class="field-label" for="auth-otp-code" id="auth-otp-label">6-Digit Confirmation / One-Time Code (optional)</label>
                    <input type="text" id="auth-otp-code" class="text-input mono-val" placeholder="123456" maxlength="10" autocomplete="one-time-code" />
                  </div>

                  <div id="auth-casl-consent-wrap" class="auth-casl-box" hidden>
                    <label class="room-checkbox-row" style="align-items:flex-start;">
                      <input type="checkbox" id="auth-casl-optin" />
                      <span>${escapeHtml(
                        state.lang === "zh" ? CASL_CONSENT_COPY.zh.checkboxLabel : CASL_CONSENT_COPY.en.checkboxLabel
                      )}</span>
                    </label>
                    <p class="auth-casl-hint">${escapeHtml(
                      state.lang === "zh" ? CASL_CONSENT_COPY.zh.checkboxHint : CASL_CONSENT_COPY.en.checkboxHint
                    )}</p>
                    <p class="auth-casl-hint">
                      ${escapeHtml(
                        state.lang === "zh" ? CASL_CONSENT_COPY.zh.termsAckPrefix : CASL_CONSENT_COPY.en.termsAckPrefix
                      )}<a href="${buildRouteHref("terms")}" data-route="terms">${escapeHtml(t("Terms", "服务条款"))}</a>, <a href="${buildRouteHref("privacy")}" data-route="privacy">${escapeHtml(t("Privacy Policy", "隐私政策"))}</a>, <a href="${buildRouteHref("refund")}" data-route="refund">${escapeHtml(t("Refund Policy", "退款政策"))}</a>, ${escapeHtml(t("and", "及"))} <a href="${buildRouteHref("disclaimers")}" data-route="disclaimers">${escapeHtml(t("Disclaimers", "免责声明"))}</a>${escapeHtml(
                        state.lang === "zh" ? CASL_CONSENT_COPY.zh.termsAckSuffix : CASL_CONSENT_COPY.en.termsAckSuffix
                      )}
                    </p>
                  </div>

                  <div id="auth-turnstile-wrap" class="mt-8" hidden>
                    <span class="field-label">Automated Security Verification</span>
                    <div id="auth-turnstile-slot"></div>
                  </div>

                  <div class="auth-status-msg" id="auth-feedback-msg" hidden></div>

                  <button type="submit" class="btn-primary full-width" id="btn-auth-submit">
                    Sign In to Workspace
                  </button>

                  <div id="auth-signup-confirm-actions" class="auth-btn-row" hidden>
                    <button type="button" class="btn-tonal full-width" id="btn-auth-check-confirmed">
                      I Clicked the Email Link
                    </button>
                    <button type="button" class="btn-outline full-width" id="btn-auth-resend-confirm">
                      Resend Confirmation
                    </button>
                  </div>
                </form>

                <div class="auth-guest-footer">
                  <span>No account needed for live market research:</span>
                  <a href="${buildRouteHref("investor")}" class="text-action" data-route="investor">Continue in Guest Mode</a>
                </div>
              </div>
            </div>
          </div>
        </section>
      `;

      fetchAuthExternalProviders(true).catch(() => {});
      renderAuthState();
      if (state.authUrlNotice) {
        setFeedback(state.authUrlNotice.message, state.authUrlNotice.kind);
        state.authUrlNotice = null;
      }

      for (const [btnId, provider] of [
        ["btn-oauth-google", "google"],
        ["btn-oauth-github", "github"],
      ]) {
        $(btnId)?.addEventListener("click", async () => {
          const btn = $(btnId);
          if (btn) btn.disabled = true;
          setFeedback("");
          try {
            const res = await startOAuthProviderFlow(provider, false);
            if (!res.ok) {
              setFeedback(res.message, res.providerDisabled ? "info" : "error");
            }
          } finally {
            if (btn) btn.disabled = false;
          }
        });
      }

      $("btn-toggle-pw-vis")?.addEventListener("click", () => {
        const inp = $("auth-password");
        const btn = $("btn-toggle-pw-vis");
        if (!inp || !btn) return;
        const nextType = inp.type === "password" ? "text" : "password";
        inp.type = nextType;
        btn.textContent = nextType === "password" ? "Show" : "Hide";
      });

      $("btn-forgot-password")?.addEventListener("click", async () => {
        await ensureSupabaseClient();
        if (!state.sb) {
          setFeedback("Please reload the page or disable script blockers to reset your password.", "error");
          return;
        }
        const email = ($("auth-email")?.value || "").trim();
        if (!email) {
          setFeedback("Enter your email address above first, then click Forgot Password?.", "info");
          $("auth-email")?.focus();
          return;
        }
        const btn = $("btn-forgot-password");
        if (btn) btn.disabled = true;
        setFeedback("");
        try {
          const redirectTo = `${window.location.origin}${APP_BASE}/auth`;
          const { error } = await state.sb.auth.resetPasswordForEmail(email, { redirectTo });
          if (error) throw error;
          setFeedback(
            `Password recovery link sent to ${email}. Click the link in your inbox to set a new password.`,
            "ok"
          );
        } catch (err) {
          setFeedback(err.message || String(err), "error");
        } finally {
          if (btn) btn.disabled = false;
        }
      });

      outlet.querySelectorAll("#auth-mode-tabs .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => switchTab(btn.dataset.authTab));
      });
      switchTab(state.authTabMode || "signin");

      $("btn-auth-check-confirmed")?.addEventListener("click", () =>
        tryAutoSignInAfterConfirmation(true)
      );
      $("btn-auth-resend-confirm")?.addEventListener("click", async () => {
        await ensureSupabaseClient();
        if (!state.sb) return;
        const email = (state.pendingSignup?.email || $("auth-email").value || "").trim();
        if (!email) {
          setFeedback("Enter your email address first.", "error");
          return;
        }
        const redirectTo = `${window.location.origin}${APP_BASE}/workspace`;
        const { error } = await state.sb.auth.resend({
          type: "signup",
          email,
          options: { emailRedirectTo: redirectTo },
        });
        if (error) setFeedback(error.message, "error");
        else {
          setFeedback(
            `Resent confirmation email to ${email}. Click the link in your email and return here.`,
            "ok"
          );
        }
      });

      onFocus = () => {
        if (state.pendingSignup && !state.user) tryAutoSignInAfterConfirmation(false);
      };
      onVisChange = () => {
        if (document.visibilityState === "visible" && state.pendingSignup && !state.user) {
          tryAutoSignInAfterConfirmation(false);
        }
      };
      window.addEventListener("focus", onFocus);
      document.addEventListener("visibilitychange", onVisChange);

      $("auth-password-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        await ensureSupabaseClient();
        if (!state.sb) {
          setFeedback("Please reload the page or disable script blockers to sign in with email.", "error");
          return;
        }
        const email = $("auth-email").value.trim();
        const password = $("auth-password").value;
        const otpCode = $("auth-otp-code").value.trim();
        const submitBtn = $("btn-auth-submit");
        submitBtn.disabled = true;
        setFeedback("");

        try {
          if (state.authTabMode === "signup" || state.authTabMode === "otp") {
            await verifyTurnstileIfEnabled();
          }
          if (state.authTabMode === "signin") {
            const { error } = await state.sb.auth.signInWithPassword({ email, password });
            if (error) {
              if (error.message?.toLowerCase().includes("not confirmed")) {
                state.pendingSignup = { email, password, lastAutoCheckAt: Date.now() };
                $("auth-signup-confirm-actions").hidden = false;
                $("auth-otp-verify-wrap").hidden = false;
                $("auth-otp-label").textContent =
                  "Or Paste 6-Digit Confirmation Code (if shown in email)";
                throw new Error(
                  "Email not confirmed yet. Click the confirmation link in your email (or click Resend Confirmation below), then click 'I Clicked the Email Link'."
                );
              }
              throw error;
            }
            setFeedback("Signed in. Opening Workspace...", "ok");
            await navigateTo("workspace");
          } else if (state.authTabMode === "signup") {
            if (state.pendingSignup && otpCode) {
              let verifyRes = await state.sb.auth.verifyOtp({
                email,
                token: otpCode,
                type: "signup",
              });
              if (verifyRes.error) {
                verifyRes = await state.sb.auth.verifyOtp({
                  email,
                  token: otpCode,
                  type: "email",
                });
              }
              if (verifyRes.error) throw verifyRes.error;
              state.pendingSignup = null;
              $("auth-signup-confirm-actions").hidden = true;
              setFeedback("Email verified and signed in.", "ok");
              await navigateTo("workspace");
              return;
            }

            if (state.pendingSignup && !otpCode) {
              await tryAutoSignInAfterConfirmation(true);
              return;
            }

            const redirectTo = `${window.location.origin}${APP_BASE}/workspace`;
            const caslOptIn = Boolean($("auth-casl-optin")?.checked);
            const caslConsentAt = new Date().toISOString();
            try {
              localStorage.setItem(
                "oxide_casl_consent_v1",
                JSON.stringify({
                  email,
                  casl_marketing_opt_in: caslOptIn,
                  casl_consent_at: caslConsentAt,
                  legal_terms_version: LEGAL_VERSION,
                })
              );
            } catch (_) {}
            const { data, error } = await state.sb.auth.signUp({
              email,
              password,
              options: {
                emailRedirectTo: redirectTo,
                data: {
                  casl_marketing_opt_in: caslOptIn,
                  casl_consent_at: caslConsentAt,
                  legal_terms_version: LEGAL_VERSION,
                },
              },
            });
            if (error) throw error;

            if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
              switchTab("signin");
              $("auth-email").value = email;
              setFeedback(
                `An account for ${email} already exists. Sign in with your password or 1-click social account.`,
                "info"
              );
              return;
            }

            if (data.session) {
              setFeedback("Account created and signed in.", "ok");
              await navigateTo("workspace");
            } else {
              state.pendingSignup = { email, password, lastAutoCheckAt: Date.now() };
              $("auth-signup-confirm-actions").hidden = false;
              $("auth-otp-verify-wrap").hidden = false;
              $("auth-otp-label").textContent = "Or Paste 6-Digit Code (if included in email)";
              submitBtn.textContent = "Verify Code / Complete Sign-In";
              setFeedback(
                `Confirmation email sent to ${email}. Click the confirmation link in your inbox — switching back to this tab will sign you in automatically.`,
                "ok"
              );
            }
          } else if (state.authTabMode === "otp") {
            if (!state.otpSentToEmail || !otpCode) {
              const redirectTo = `${window.location.origin}${APP_BASE}/workspace`;
              const { error } = await state.sb.auth.signInWithOtp({
                email,
                options: { emailRedirectTo: redirectTo },
              });
              if (error) throw error;
              state.otpSentToEmail = email;
              $("auth-otp-verify-wrap").hidden = false;
              submitBtn.textContent = "Verify 6-Digit Email Code";
              setFeedback(
                `Sent one-time sign-in code & magic link to ${email}. Paste the 6-digit code or click the email link.`,
                "ok"
              );
            } else {
              let verifyRes = await state.sb.auth.verifyOtp({
                email: state.otpSentToEmail,
                token: otpCode,
                type: "email",
              });
              if (verifyRes.error) {
                verifyRes = await state.sb.auth.verifyOtp({
                  email: state.otpSentToEmail,
                  token: otpCode,
                  type: "signup",
                });
              }
              if (verifyRes.error) throw verifyRes.error;
              setFeedback("Verified and signed in.", "ok");
              await navigateTo("workspace");
            }
          }
        } catch (err) {
          setFeedback(err.message || String(err), "error");
        } finally {
          if (turnstileWidgetId != null && window.turnstile) {
            try {
              window.turnstile.reset(turnstileWidgetId);
            } catch (_) {}
          }
          submitBtn.disabled = false;
        }
      });

      unsubStore = subscribeStore((topic) => {
        if (
          topic === "auth" ||
          topic === "auth_providers" ||
          topic === "cloud_synced" ||
          topic === "workspace" ||
          topic === "preferences"
        ) {
          renderAuthState();
        }
        if (topic === "theme" && turnstileWidgetId != null && !state.user) {
          mountTurnstileWidget();
        }
      });
    },

    unmount() {
      if (turnstileWidgetId != null && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetId);
        } catch (_) {}
        turnstileWidgetId = null;
      }
      if (unsubStore) unsubStore();
      if (onFocus) window.removeEventListener("focus", onFocus);
      if (onVisChange) document.removeEventListener("visibilitychange", onVisChange);
    },
  };
}
