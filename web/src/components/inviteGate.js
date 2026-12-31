/**
 * Invitation-only blurred access gate.
 * - On Cloudflare Edge / Rust Server: verifies via POST /api/invite/verify (constant-time
 *   against encrypted server secret) and persists an HttpOnly signed session cookie.
 * - On static WASM mirrors with no API server: verifies via Web Crypto salted SHA-256
 *   against the one-way digest (never stores plaintext passkeys in client code).
 */

import { isPublicLegalRoute } from "../router.js";
import {
  ASSET_PREFIX,
  CLOUDFLARE_EDGE_API_BASE,
  getEdgeInviteToken,
  notifyStore,
  setEdgeInviteToken,
  state,
  subscribeStore,
} from "../store.js";
import { $, showToast } from "../utils/format.js";
import { t } from "../utils/i18n.js";

const FALLBACK_SALT = "oxidequant-invite-v1:";
const FALLBACK_DIGEST_HEX = "13a8af6c056369992fd5739031970e1b8434eea02d64baa3a15a02022bfb4121";
const LOCAL_TOKEN_KEY = "oxide_invite_session_hash_v1";

let serverGateSupported = null;
let sessionUnlocked = false;

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeHexEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function setLockedVisualState(locked) {
  const shell = $("app-shell");
  const overlay = $("invite-gate-overlay");
  if (shell) {
    shell.classList.toggle("invite-locked", locked);
    if (locked) shell.setAttribute("inert", "");
    else shell.removeAttribute("inert");
  }
  if (overlay) {
    if (locked) {
      overlay.hidden = false;
      overlay.setAttribute("aria-hidden", "false");
      requestAnimationFrame(() => overlay.classList.add("open"));
      setTimeout(() => {
        const inp = $("invite-code-input");
        if (inp) inp.focus();
      }, 120);
    } else {
      overlay.classList.remove("open");
      overlay.setAttribute("aria-hidden", "true");
      setTimeout(() => {
        if (!overlay.classList.contains("open")) overlay.hidden = true;
      }, 320);
    }
  }
}

async function checkInviteStatus() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2200);
    const resp = await fetch(`${ASSET_PREFIX}api/invite/status`, {
      method: "GET",
      credentials: "same-origin",
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      const data = await resp.json();
      if (data && typeof data.unlocked === "boolean") {
        serverGateSupported = true;
        return Boolean(data.unlocked);
      }
    }
  } catch (_) {}

  // Cross-origin mirror (e.g. GitHub Pages): verify stored Edge invite token with Cloudflare Edge
  serverGateSupported = false;
  const edgeToken = getEdgeInviteToken();
  if (edgeToken) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      const resp = await fetch(`${CLOUDFLARE_EDGE_API_BASE}/api/invite/status`, {
        method: "GET",
        credentials: "omit",
        headers: { "X-Oxide-Invite-Token": edgeToken },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (resp.ok) {
        const data = await resp.json();
        if (data?.unlocked) return true;
        setEdgeInviteToken("");
        return false;
      }
    } catch (_) {
      // Edge temporarily unreachable: fall back to local digest check below
    }
  } else {
    // Force a one-time Edge verification so mirror sessions obtain a real X-Oxide-Invite-Token
    return false;
  }

  try {
    const saved = localStorage.getItem(LOCAL_TOKEN_KEY) || "";
    return constantTimeHexEqual(saved, FALLBACK_DIGEST_HEX);
  } catch (_) {
    return false;
  }
}

async function submitInviteCode(rawCode) {
  const clean = String(rawCode || "").trim();
  if (!clean) {
    return { unlocked: false, errorKey: "invalid" };
  }

  if (serverGateSupported !== false) {
    try {
      const resp = await fetch(`${ASSET_PREFIX}api/invite/verify`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: clean }),
      });
      if (resp.status === 429) {
        return { unlocked: false, errorKey: "rate_limited" };
      }
      if (resp.ok || resp.status === 401 || resp.status === 403) {
        const data = await resp.json().catch(() => ({}));
        serverGateSupported = true;
        if (data.invite_token) setEdgeInviteToken(data.invite_token);
        return {
          unlocked: Boolean(data.unlocked),
          errorKey: data.unlocked ? null : "invalid",
        };
      }
    } catch (_) {}
  }

  // Cross-origin mirror (GitHub Pages): obtain a real 30-day HMAC invite_token from Cloudflare Edge
  try {
    const resp = await fetch(`${CLOUDFLARE_EDGE_API_BASE}/api/invite/verify`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: clean }),
      signal: AbortSignal.timeout(5_000),
    });
    if (resp.status === 429) {
      return { unlocked: false, errorKey: "rate_limited" };
    }
    if (resp.ok || resp.status === 401 || resp.status === 403) {
      const data = await resp.json().catch(() => ({}));
      if (data.unlocked && data.invite_token) {
        setEdgeInviteToken(data.invite_token);
        const digest = await sha256Hex(`${FALLBACK_SALT}${clean}`);
        try {
          localStorage.setItem(LOCAL_TOKEN_KEY, digest);
        } catch (_) {}
        return { unlocked: true, errorKey: null };
      }
      return { unlocked: false, errorKey: "invalid" };
    }
  } catch (_) {}

  // Offline-only fallback verification using salted SHA-256
  const digest = await sha256Hex(`${FALLBACK_SALT}${clean}`);
  if (constantTimeHexEqual(digest, FALLBACK_DIGEST_HEX)) {
    try {
      localStorage.setItem(LOCAL_TOKEN_KEY, digest);
    } catch (_) {}
    return { unlocked: true, errorKey: null };
  }
  return { unlocked: false, errorKey: "invalid" };
}

function syncGateForCurrentRoute() {
  const shouldLock = !sessionUnlocked && !isPublicLegalRoute(state.activeRoute);
  setLockedVisualState(shouldLock);
}

export async function lockInviteSession() {
  sessionUnlocked = false;
  setEdgeInviteToken("");
  try {
    localStorage.removeItem(LOCAL_TOKEN_KEY);
  } catch (_) {}
  if (serverGateSupported !== false) {
    try {
      await fetch(`${ASSET_PREFIX}api/invite/lock`, {
        method: "POST",
        credentials: "same-origin",
      });
    } catch (_) {}
  }
  const inp = $("invite-code-input");
  if (inp) inp.value = "";
  const errEl = $("invite-gate-error");
  if (errEl) errEl.hidden = true;
  syncGateForCurrentRoute();
}

export async function initInviteGate() {
  const form = $("invite-gate-form");
  const input = $("invite-code-input");
  const submitBtn = $("btn-invite-submit");
  const errEl = $("invite-gate-error");
  const eyeBtn = $("btn-invite-toggle-vis");

  eyeBtn?.addEventListener("click", () => {
    if (!input) return;
    const isPass = input.type === "password";
    input.type = isPass ? "text" : "password";
    const useEl = eyeBtn.querySelector("use");
    if (useEl) useEl.setAttribute("href", isPass ? "#ic-eye-off" : "#ic-eye");
    eyeBtn.setAttribute("aria-pressed", String(isPass));
  });

  input?.addEventListener("input", () => {
    if (errEl) errEl.hidden = true;
    input.classList.remove("is-invalid");
  });

  form?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!input || !submitBtn) return;
    const code = input.value;
    submitBtn.disabled = true;
    const labelSpan = submitBtn.querySelector("span");
    const origLabel = labelSpan?.textContent || "Unlock Terminal";
    if (labelSpan) labelSpan.textContent = t("Verifying...", "验证中...");

    try {
      const res = await submitInviteCode(code);
      if (res.unlocked) {
        sessionUnlocked = true;
        if (errEl) errEl.hidden = true;
        input.value = "";
        syncGateForCurrentRoute();
        notifyStore("invite_unlocked");
        showToast(t("Access granted — welcome to OxideQuant", "邀请码验证通过 — 欢迎进入 OxideQuant"));
      } else {
        if (errEl) {
          errEl.textContent =
            res.errorKey === "rate_limited"
              ? t(
                  "Too many attempts. Please wait a few minutes and try again.",
                  "尝试次数过多，请稍后再试。"
                )
              : t(
                  "Invalid invitation code. Please check your passkey and try again.",
                  "邀请码不正确，请检查后重试。"
                );
          errEl.hidden = false;
        }
        input.classList.remove("shake-anim");
        void input.offsetWidth;
        input.classList.add("is-invalid", "shake-anim");
        input.select();
        input.focus();
      }
    } finally {
      submitBtn.disabled = false;
      if (labelSpan) labelSpan.textContent = origLabel;
    }
  });

  $("btn-lock-session")?.addEventListener("click", () => {
    lockInviteSession();
  });

  subscribeStore((topic) => {
    if (topic === "route") {
      syncGateForCurrentRoute();
    }
  });

  // Immediately verify session cookie / static digest; allow public legal routes to render unblocked
  sessionUnlocked = await checkInviteStatus();
  syncGateForCurrentRoute();
}
