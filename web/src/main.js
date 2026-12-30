import { initCommandModal, openCommandModal } from "./components/commandModal.js";
import { initInviteGate } from "./components/inviteGate.js";
import { initShellChrome, syncActiveSecurityChrome } from "./components/shell.js";
import {
  initRouterEvents,
  navigateTo,
  parseWindowLocation,
  restoreSpaRedirectIfNeeded,
} from "./router.js";
import {
  initSupabaseClient,
  inspectAuthCallbackParams,
  renderAuthHeaderBadge,
} from "./services/cloudSync.js";
import {
  connectBrokerWebSocket,
  initRuntimeEngine,
  pollServerBrokerStatus,
} from "./services/engine.js";
import { APP_BASE, state } from "./store.js";
import { installEntityIconFallbackHandler } from "./utils/entityIcons.js";
import { $ } from "./utils/format.js";
import { applyLanguageToSubtree, initI18n } from "./utils/i18n.js";

async function bootstrapApp() {
  installEntityIconFallbackHandler(document);
  initI18n();
  initInviteGate();
  restoreSpaRedirectIfNeeded();
  const authCallback = inspectAuthCallbackParams();
  const initialRoute = parseWindowLocation();
  if (authCallback.forceRoute) {
    initialRoute.route = authCallback.forceRoute;
  }
  if (initialRoute.symbol) {
    state.symbol = initialRoute.symbol;
  }

  initSupabaseClient(navigateTo);
  if (state.sb && authCallback.oauthCode) {
    try {
      await state.sb.auth.exchangeCodeForSession(authCallback.oauthCode);
      window.history.replaceState(null, "", `${APP_BASE}/workspace`);
    } catch (_) {
      await state.sb.auth.getSession().catch(() => {});
      window.history.replaceState(null, "", `${APP_BASE}/workspace`);
    }
  } else if (state.sb && authCallback.tokenHash && authCallback.tokenType) {
    try {
      await state.sb.auth.verifyOtp({
        token_hash: authCallback.tokenHash,
        type: authCallback.tokenType,
      });
      window.history.replaceState(null, "", `${APP_BASE}/workspace`);
    } catch (_) {
      window.history.replaceState(null, "", `${APP_BASE}/auth`);
    }
  } else if (state.sb && authCallback.hasTokenCallback) {
    try {
      await state.sb.auth.getSession();
      if ((window.location.hash || "").includes("access_token=")) {
        window.history.replaceState(null, "", `${APP_BASE}/workspace`);
      }
    } catch (_) {}
  }
  renderAuthHeaderBadge();

  try {
    await initRuntimeEngine();
  } catch (err) {
    if ($("global-datasource")) {
      $("global-datasource").textContent = `Engine initialization error: ${err.message || err}`;
    }
  }

  initCommandModal();
  initShellChrome({ openCommandModal });
  syncActiveSecurityChrome();
  initRouterEvents();

  await navigateTo(initialRoute.route, {
    symbol: state.symbol,
    pushHistory:
      window.location.pathname === "/" || window.location.pathname === `${APP_BASE}/`,
  });
  applyLanguageToSubtree(document.body);

  if (state.runtimeMode === "server") {
    await pollServerBrokerStatus();
    if (state.edgeCapabilities?.websocket_streaming) {
      if (state.activeRoute === "broker" || state.liveSnapshot?.running) {
        connectBrokerWebSocket();
      }
    } else {
      state.serverPollTimer = setInterval(pollServerBrokerStatus, 1400);
    }
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrapApp);
} else {
  bootstrapApp();
}
