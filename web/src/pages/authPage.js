import { signOutCloud } from "../services/cloudSync.js";
import { APP_BASE, ASSET_PREFIX, state, subscribeStore } from "../store.js";
import { $, escapeHtml, showToast } from "../utils/format.js";

export function createPageController({ navigateTo }) {
  let unsubStore = null;
  let onFocus = null;
  let onVisChange = null;
  let turnstileWidgetId = null;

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
      throw new Error("Complete the Cloudflare Turnstile security check below first.");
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
      throw new Error("Cloudflare Turnstile verification failed — please try again.");
    }
  }

  function setFeedback(message, kind = "info") {
    const el = $("auth-feedback-msg");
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

  function renderAuthState() {
    const signedPanel = $("auth-signed-in-panel");
    const formsPanel = $("auth-forms-panel");
    if (!signedPanel || !formsPanel) return;

    if (state.user) {
      signedPanel.hidden = false;
      formsPanel.hidden = true;
      $("auth-user-email").textContent = state.user.email || "Authenticated User";
      $("auth-user-id").textContent = state.user.id || "—";
    } else {
      signedPanel.hidden = true;
      formsPanel.hidden = false;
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
    const confirmActions = $("auth-signup-confirm-actions");
    const submitBtn = $("btn-auth-submit");
    if (!pwWrap || !otpWrap || !submitBtn) return;

    $("auth-otp-code").value = "";
    if (confirmActions) confirmActions.hidden = true;
    setFeedback("");

    if (tabName === "otp") {
      pwWrap.hidden = true;
      $("auth-password").required = false;
      otpWrap.hidden = true;
      $("auth-otp-label").textContent = "6-Digit One-Time Code (from email)";
      submitBtn.textContent = "Send One-Time Code / Magic Link";
    } else {
      pwWrap.hidden = false;
      $("auth-password").required = true;
      otpWrap.hidden = true;
      submitBtn.textContent =
        tabName === "signup" ? "Create Cloud Account" : "Sign In to Workspace";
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
      setFeedback("Email confirmed and signed in. Opening Cloud Workspace...", "ok");
      showToast(`Email confirmed — welcome ${email}`);
      await navigateTo("workspace");
    } else if (manualClick) {
      setFeedback(
        error?.message?.toLowerCase().includes("not confirmed")
          ? "Email is not confirmed yet — click the 'Confirm your mail' link in your inbox (check Spam/Promotions), or click Resend Confirmation."
          : error?.message || "Could not sign in yet.",
        "error"
      );
    }
  }

  return {
    async mount(outlet) {
      outlet.innerHTML = `
        <section class="route-view active">
          <div class="auth-stage">
            <div class="auth-card surface-card">
              <div class="auth-brand-row">
                <img src="${escapeHtml(ASSET_PREFIX)}assets/logo-128.png" alt="OxideQuant Logo" class="modal-logo-img" width="44" height="44" />
                <div>
                  <div class="route-breadcrumb">SUPABASE POSTGRES + AUTH</div>
                  <h2>OxideQuant Cloud Account</h2>
                </div>
              </div>

              <p class="auth-lead">
                Sign in or create an account to persist your default hub mode, tracked SEC 13F institutions, watchlists, saved portfolios, strategy snapshots, and paper brokerage ledger in Postgres protected by Row-Level Security.
              </p>

              <div id="auth-signed-in-panel" hidden>
                <div class="info-callout">
                  <div><strong>Signed in as:</strong> <span id="auth-user-email" class="mono-val">—</span></div>
                  <div class="mt-8" style="font-size:11.5px;color:var(--text-secondary)">User ID: <code id="auth-user-id">—</code></div>
                </div>
                <div class="auth-btn-row mt-12">
                  <a href="/workspace" class="btn-primary full-width" data-route="workspace">Open Cloud Workspace</a>
                  <button type="button" class="btn-outline full-width" id="btn-auth-signout">Sign Out</button>
                </div>
              </div>

              <div id="auth-forms-panel">
                <div class="seg-control mb-12" id="auth-mode-tabs">
                  <button type="button" class="seg-item active" data-auth-tab="signin">Sign In</button>
                  <button type="button" class="seg-item" data-auth-tab="signup">Create Account</button>
                  <button type="button" class="seg-item" data-auth-tab="otp">Email Code / Magic Link</button>
                </div>

                <form id="auth-password-form" class="auth-form">
                  <div>
                    <label class="field-label" for="auth-email">Email Address</label>
                    <input type="email" id="auth-email" class="text-input" placeholder="investor@domain.com" required autocomplete="email" />
                  </div>
                  <div id="auth-password-field-wrap">
                    <label class="field-label" for="auth-password">Password (minimum 6 characters)</label>
                    <input type="password" id="auth-password" class="text-input" placeholder="Enter password" minlength="6" required autocomplete="current-password" />
                  </div>
                  <div id="auth-otp-verify-wrap" hidden>
                    <label class="field-label" for="auth-otp-code" id="auth-otp-label">6-Digit Confirmation / One-Time Code (optional)</label>
                    <input type="text" id="auth-otp-code" class="text-input mono-val" placeholder="123456" maxlength="10" autocomplete="one-time-code" />
                  </div>

                  <div id="auth-turnstile-wrap" class="mt-8" hidden>
                    <span class="field-label">Cloudflare Turnstile Bot Protection</span>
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
                  <span>No account needed for live research:</span>
                  <a href="/investor" class="text-action" data-route="investor">Continue in Guest Mode</a>
                </div>
              </div>
            </div>
          </div>
        </section>
      `;

      renderAuthState();
      if (state.authUrlNotice) {
        setFeedback(state.authUrlNotice.message, state.authUrlNotice.kind);
        state.authUrlNotice = null;
      }

      outlet.querySelectorAll("#auth-mode-tabs .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => switchTab(btn.dataset.authTab));
      });
      switchTab(state.authTabMode || "signin");

      $("btn-auth-signout").addEventListener("click", signOutCloud);
      $("btn-auth-check-confirmed").addEventListener("click", () =>
        tryAutoSignInAfterConfirmation(true)
      );
      $("btn-auth-resend-confirm").addEventListener("click", async () => {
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

      $("auth-password-form").addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!state.sb) {
          setFeedback("Supabase client unavailable.", "error");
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
            setFeedback("Signed in. Redirecting to Cloud Workspace...", "ok");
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
            const { data, error } = await state.sb.auth.signUp({
              email,
              password,
              options: { emailRedirectTo: redirectTo },
            });
            if (error) throw error;

            if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
              switchTab("signin");
              $("auth-email").value = email;
              setFeedback(
                `An account for ${email} is already registered and confirmed. Enter your password below to sign in.`,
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
                `Confirmation email sent to ${email}. Click the 'Confirm your mail' link in your inbox — as soon as you switch back to this tab (or click 'I Clicked the Email Link'), you will be signed in automatically.`,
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
        if (topic === "auth") renderAuthState();
        if (topic === "theme" && turnstileWidgetId != null) mountTurnstileWidget();
      });

      mountTurnstileWidget();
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
