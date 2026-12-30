import { markActivation } from "../components/activation.js";
import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { openCommandModal } from "../components/commandModal.js";
import { syncActiveSecurityChrome } from "../components/shell.js";
import { syncPaperBrokerToCloud } from "../services/cloudSync.js";
import {
  connectBrokerWebSocket,
  disconnectBrokerWebSocket,
  pollServerBrokerStatus,
  sendBrokerControl,
} from "../services/engine.js";
import { getInstrumentMeta } from "../services/liveIntel.js";
import { loadJsonStorage, saveJsonStorage, state, subscribeStore } from "../store.js";
import {
  $,
  escapeHtml,
  fmtPct,
  fmtPrice,
  fmtTime,
  fmtUsd,
  isCryptoSymbol,
  negHex,
  posAlpha,
  posHex,
  showToast,
} from "../utils/format.js";

function describeLiveBrokerState(snap) {
  const sym = snap.symbol || "—";
  const tf = snap.timeframe || "1h";
  const strat = snap.strategy_name || "Adaptive Regime Ensemble";
  const ind = snap.latest_indicator || {};
  const rsiTxt = ind.rsi != null ? ind.rsi.toFixed(1) : "—";
  const adxTxt = ind.adx != null ? ind.adx.toFixed(1) : "—";
  const feedTxt =
    snap.feed_mode === "live_exchange_quote"
      ? "Live Exchange Spot Quotes"
      : `Bar-Replay Stream (${snap.speed_multiplier || 4}x speed)`;
  const subStep = Math.min(3, Number(snap.subticks_in_bar || 0));

  if (snap.circuit_breaker_triggered) {
    return {
      tone: "badge-fail",
      badge: "CIRCUIT BREAKER TRIPPED",
      headline: `Max-Drawdown Guardrail Halted Desk at -${(snap.max_drawdown_pct || 0).toFixed(2)}%`,
      detail: `Session drawdown reached your ${(
        state.risk?.max_drawdown_circuit_breaker_pct || 22
      ).toFixed(
        1
      )}% protective threshold, automatically flattening open risk to cash (${fmtUsd(
        snap.cash,
        2
      )}). Click "Reset Desk" to re-arm a fresh forward session.`,
    };
  }

  if (snap.has_pending_order && snap.pending_order) {
    return {
      tone: "badge-warn",
      badge: "T+1 ORDER STAGED IN QUEUE",
      headline: `Signal Fired on ${sym} (${tf}) — Queued for Next Bar Open`,
      detail: `${strat} emitted a bar-close order (${
        snap.pending_order.reason || "Strategy Signal"
      }). To prevent same-bar close look-ahead bias, the order is held in the T+1 pending queue and fills on the next bar's opening print plus spread & impact friction.`,
    };
  }

  if (snap.open_position) {
    const pos = snap.open_position;
    const stopDistPct =
      snap.last_price > 0
        ? (((snap.last_price - pos.stop_loss) / snap.last_price) * 100).toFixed(2)
        : "0.00";
    const tpNote =
      pos.take_profit != null ? ` · Take-Profit Target: ${fmtPrice(pos.take_profit)}` : "";
    return {
      tone: "badge-pass",
      badge: snap.running ? "LONG POSITION ACTIVE (MONITORING)" : "LONG POSITION HELD (PAUSED)",
      headline: `Holding ${pos.quantity.toFixed(4)} ${sym} from ${fmtPrice(
        pos.entry_price
      )} (Unrealized ${fmtUsd(snap.unrealized_pnl, 2)} / ${fmtPct(snap.unrealized_pnl_pct)})`,
      detail: `Intrabar risk guard is actively protecting downside on every tick via a ratcheting ATR Stop-Loss at ${fmtPrice(
        pos.stop_loss
      )} (-${stopDistPct}% from spot ${fmtPrice(snap.last_price)})${tpNote}. Feed: ${feedTxt}.`,
    };
  }

  if (!snap.running && (snap.ticks_processed || 0) === 0) {
    return {
      tone: "",
      badge: "READY TO START OR STEP",
      headline: `Paper Desk Armed on ${sym} (${tf}) with ${fmtUsd(
        snap.equity,
        2
      )} Starting Cash — ${strat}`,
      detail: `Choose any stock, ETF, mutual fund, or 24/7 digital asset below. Click "Step +1 Bar" to advance and inspect one causal bar at a time, or click "Start Forward Broker" to run continuously via ${feedTxt}.`,
    };
  }

  if (snap.running) {
    return {
      tone: "badge-pass",
      badge: `SCANNING LIVE (${subStep}/3 BAR TICKS)`,
      headline: `Streaming ${sym} @ ${fmtPrice(snap.last_price)} via ${feedTxt} — 100% Cash (Waiting for Entry Signal)`,
      detail: `${strat} evaluates entry criteria strictly on completed ${tf} bar closes. Current regime is "${
        snap.current_regime_label || "Evaluated"
      }" (RSI ${rsiTxt}, ADX ${adxTxt}); capital stays safely in cash until all causal entry rules align.`,
    };
  }

  return {
    tone: "",
    badge: "DESK PAUSED (100% CASH)",
    headline: `Paused on ${sym} (${tf}) after ${snap.ticks_processed} ticks — Equity ${fmtUsd(
      snap.equity,
      2
    )} (${fmtPct(snap.total_return_pct)})`,
    detail: `Position is flat in cash. Resume continuous streaming with "Start Forward Broker", advance one bar with "Step +1 Bar", or switch to any other ticker or strategy below.`,
  };
}

export function createPageController({ navigateTo }) {
  let priceChart = null;
  let candleSeries = null;
  let markersPlugin = null;
  let fastSeries = null;
  let slowSeries = null;
  let stopPriceLine = null;
  let tpPriceLine = null;
  let pendingPriceLine = null;
  let eqChart = null;
  let stratEq = null;
  let benchEq = null;
  let unsubStore = null;
  let onResize = null;
  let switchingMarket = false;
  let autoSyncedUntouchedDesk = false;
  let showExplainer = localStorage.getItem("oxide_broker_guide_expanded") === "1";

  async function safeBrokerControl(payload, okToast = "") {
    try {
      await sendBrokerControl(payload);
      if (okToast) showToast(okToast);
    } catch (err) {
      showToast(`Paper Broker error: ${err?.message || err}`);
    }
  }

  function getQuickSwitchSymbols(activeDeskSym) {
    const out = [];
    const seen = new Set();
    const pushSym = (s) => {
      const u = String(s || "").trim().toUpperCase();
      if (u && !seen.has(u)) {
        seen.add(u);
        out.push(u);
      }
    };
    if (state.symbol) pushSym(state.symbol);
    if (activeDeskSym) pushSym(activeDeskSym);
    for (const s of state.watchlist || []) pushSym(s);
    for (const s of state.liveUniverse?.default_watchlist || []) pushSym(s);
    return out.slice(0, 10);
  }

  async function switchDeskMarket(nextSym, nextTf = null, nextStrat = null) {
    const cleanSym = String(nextSym || state.liveSnapshot?.symbol || state.symbol || "")
      .trim()
      .toUpperCase();
    if (!cleanSym || switchingMarket) return;
    switchingMarket = true;
    try {
      const isMf = cleanSym.length === 5 && cleanSym.endsWith("X");
      const rawTf = nextTf || state.liveSnapshot?.timeframe || "1h";
      const effectiveTf = isMf && rawTf !== "1w" ? "1d" : rawTf;
      const strat = nextStrat || state.liveSnapshot?.strategy_id || state.strategyId;

      state.symbol = cleanSym;
      state.strategyId = strat;
      syncActiveSecurityChrome();

      if ($("broker-narrator-headline")) {
        $("broker-narrator-headline").textContent = `Loading live ${cleanSym} (${effectiveTf}) market bars into Paper Execution Desk...`;
      }

      await sendBrokerControl({
        action: "configure",
        symbol: cleanSym,
        timeframe: effectiveTf,
        strategy_id: strat,
      });
      showToast(`Paper Broker armed on ${cleanSym} (${effectiveTf})`);
    } catch (err) {
      showToast(`Failed to arm ${cleanSym}: ${err?.message || err}`);
    } finally {
      switchingMarket = false;
    }
  }

  function template() {
    const feed = state.liveSnapshot?.feed_mode || "simulated_ticks";
    const speed = state.liveSnapshot?.speed_multiplier || 4;
    const activeTf = state.liveSnapshot?.timeframe || "1h";
    const activeStrat = state.liveSnapshot?.strategy_id || state.strategyId || "regime_ensemble";
    const strategies = state.catalog?.strategies || [];
    const autoMs =
      state.liveSnapshot?.edge_durable_object?.autonomous_interval_ms || 15000;
    const showEdgeBar =
      state.isCloudflareEdge || Boolean(state.liveSnapshot?.edge_durable_object);

    return `
      <section class="route-view active">
        <div class="section-hero">
          <div>
            <div class="route-breadcrumb">PURE QUANT LAB / FORWARD PAPER EXECUTION DESK</div>
            <h2>Walk-Forward Paper Execution Desk (Stocks, ETFs, Funds &amp; 24/7 Crypto)</h2>
            <p>Validate any of the 8 causal Rust strategies <strong>forward bar-by-bar without hindsight</strong> before risking capital: signals queue into a strict <strong>T+1 next-bar-open order book</strong> with realistic spread/impact slippage, intrabar trailing ATR stops, and a hard Max-Drawdown Circuit Breaker.</p>
          </div>
          <div class="hero-actions">
            <button type="button" class="btn-outline" id="btn-broker-toggle-guide">
              <span>${showExplainer ? "Hide How It Works" : "Why & How Paper Broker Works"}</span>
            </button>
            <button type="button" class="btn-tonal" id="btn-broker-pick-any">
              <svg class="icon-14"><use href="#ic-search"></use></svg>
              <span>Pick Any Security</span>
            </button>
          </div>
        </div>

        <div class="surface-card" id="broker-explainer-card" ${showExplainer ? "" : "hidden"}>
          <div style="padding:14px 16px;" class="portfolio-council-grid">
            <div class="pc-verdict-card">
              <div class="pc-head"><strong>1. Why Use a Paper Broker After Backtesting?</strong><span class="badge badge-pass">OUT-OF-SAMPLE PROOF</span></div>
              <div class="pc-feedback" style="margin-top:6px;">Historical backtests run on past bars where parameters were tuned. Forward paper trading proves a strategy survives live bar formation, realistic bid-ask + market-impact costs, and overnight gaps without overfitting.</div>
            </div>
            <div class="pc-verdict-card">
              <div class="pc-head"><strong>2. Bar-Replay Stream vs. Live Exchange Quotes</strong><span class="badge badge-warn">2 FEED MODES</span></div>
              <div class="pc-feedback" style="margin-top:6px;"><strong>Bar-Replay (1x–12x)</strong> walks forward tick-by-tick on any NYSE/Nasdaq stock, ETF, mutual fund, or crypto 24/7 (even on nights &amp; weekends when US equity markets are closed). <strong>Live Spot Quote</strong> polls real-time exchange prints.</div>
            </div>
            <div class="pc-verdict-card">
              <div class="pc-head"><strong>3. Causal T+1 Queue &amp; 24/7 Cloud State</strong><span class="badge">24/7 DESK</span></div>
              <div class="pc-feedback" style="margin-top:6px;">Bar-close signals stage a <strong>Pending T+1 Order</strong> filled on the next bar open while intrabar ticks enforce your trailing ATR Stop. Active cloud desks persist state continuously even when your browser closes.</div>
            </div>
          </div>
        </div>

        <div class="info-callout" id="edge-do-banner" ${showEdgeBar ? "" : "hidden"} style="display:${showEdgeBar ? "flex" : "none"};align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="status-chip pass" id="edge-ws-badge">${
              state.brokerWsConnected ? "LIVE STREAM" : "CLOUD DESK"
            }</span>
            <strong>24/7 Autonomous Cloud Execution Desk</strong>
            <span class="mono-val" id="edge-do-telemetry" style="font-size:11.5px;color:var(--text-secondary)">Maintains forward order book and position state continuously even when your browser is closed</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            <span style="font-size:11.5px;color:var(--text-secondary)">24/7 Cloud Cadence:</span>
            <div class="seg-control compact" id="edge-auto-interval-group">
              ${[
                [5000, "5s"],
                [15000, "15s"],
                [60000, "60s"],
              ]
                .map(
                  ([ms, lbl]) =>
                    `<button type="button" class="seg-item ${
                      autoMs === ms ? "active" : ""
                    }" data-automs="${ms}">${lbl}</button>`
                )
                .join("")}
            </div>
          </div>
        </div>

        <div class="surface-card">
          <div style="padding:12px 16px;border-bottom:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="field-label" style="margin:0">DESK INSTRUMENT (SWITCH ANY STOCK, ETF, FUND OR CRYPTO)</span>
                <button type="button" class="btn-tonal xs" id="btn-broker-sync-header" hidden>Sync to Header Ticker</button>
              </div>
              <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;">
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="field-label" style="margin:0">BAR INTERVAL</span>
                  <div class="seg-control compact" id="broker-tf-group">
                    ${["15m", "1h", "4h", "1d"]
                      .map(
                        (tf) =>
                          `<button type="button" class="seg-item ${
                            activeTf === tf ? "active" : ""
                          }" data-btf="${tf}">${tf.toUpperCase()}</button>`
                      )
                      .join("")}
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="field-label" style="margin:0">STRATEGY</span>
                  <select id="broker-strategy-select" class="select-input" style="min-width:220px;padding:5px 10px;font-size:12px;">
                    ${strategies
                      .map(
                        (s) =>
                          `<option value="${escapeHtml(s.id)}" ${
                            s.id === activeStrat ? "selected" : ""
                          }>${escapeHtml(s.name)}</option>`
                      )
                      .join("")}
                  </select>
                </div>
              </div>
            </div>

            <div class="cmd-filter-bar" id="broker-quick-symbols" style="padding:0;border:none;background:transparent;flex-wrap:wrap;overflow:visible;"></div>

            <div id="broker-strategy-rule-hint" style="font-size:11.5px;color:var(--text-secondary);display:flex;flex-wrap:wrap;gap:12px;"></div>
          </div>

          <div class="live-bar" style="border:none;border-radius:0;margin:0;">
            <div class="live-identity">
              <span class="status-dot" id="live-orb"></span>
              <div>
                <div class="live-title-line">
                  <strong id="live-title-symbol">Live Feed · 1h</strong>
                  <span class="status-chip" id="live-state-badge">PAUSED</span>
                  <span class="live-quote" id="live-spot-price">$—</span>
                </div>
                <div class="card-subtitle" id="live-source-label">Event-driven paper execution engine ready</div>
              </div>
            </div>

            <div class="live-actions">
              <button type="button" class="btn-primary compact" id="btn-live-toggle">
                <svg class="icon-14"><use href="#ic-play"></use></svg>
                <span>Start Forward Broker</span>
              </button>
              <button type="button" class="btn-tonal compact" id="btn-live-step" title="Advance one bar immediately to inspect signal &amp; T+1 fill behavior">
                <svg class="icon-14"><use href="#ic-step"></use></svg>
                <span>Step +1 Bar</span>
              </button>

              <div class="seg-control compact" id="live-feed-group" title="Bar-Replay works 24/7 on all stocks/ETFs/crypto; Live Spot Quote polls exchange spot prices">
                <button type="button" class="seg-item ${feed === "simulated_ticks" ? "active" : ""}" data-feed="simulated_ticks">Bar-Replay (24/7 Any Asset)</button>
                <button type="button" class="seg-item ${feed === "live_exchange_quote" ? "active" : ""}" data-feed="live_exchange_quote">Live Spot Quote</button>
              </div>

              <div class="seg-control compact" id="live-speed-group" title="Replay speed multiplier">
                ${[1, 4, 12]
                  .map(
                    (s) =>
                      `<button type="button" class="seg-item ${
                        speed === s ? "active" : ""
                      }" data-speed="${s}">${s}x</button>`
                  )
                  .join("")}
              </div>

              <button type="button" class="btn-tonal compact" id="btn-live-sync-cloud" title="Save current cash, open position, and trade ledger to your account">
                <svg class="icon-14"><use href="#ic-cloud"></use></svg>
                <span>Save Ledger</span>
              </button>
              <button type="button" class="btn-danger-tonal compact" id="btn-live-flatten" title="Close any open position immediately to 100% cash">Flatten</button>
              <button type="button" class="btn-outline compact" id="btn-live-reset" title="Reset paper account cash &amp; reload latest market bars">
                <svg class="icon-14"><use href="#ic-refresh"></use></svg>
                <span>Reset Desk</span>
              </button>
            </div>
          </div>

          <div style="padding:10px 16px;border-top:1px solid var(--border-subtle);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;background:var(--bg-elevated);">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="field-label" style="margin:0;">DISCRETIONARY PAPER ORDER TICKET</span>
              <input type="number" id="input-broker-manual-usd" class="text-input mono-val" value="2500" min="50" max="100000" step="250" style="width:110px;height:28px;" title="Notional USD size for manual market buy" />
              <button type="button" class="btn-primary xs" id="btn-broker-manual-buy">Market Buy (Spot)</button>
              <button type="button" class="btn-danger-tonal xs" id="btn-broker-manual-sell">Market Sell / Close</button>
            </div>
            <span style="font-size:11px;color:var(--text-muted);">Manual orders apply identical spread, slippage &amp; automatic ATR trailing stop protection</span>
          </div>

          <div style="padding:12px 16px;border-top:1px solid var(--border-subtle);background:var(--bg-canvas);">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
              <span class="field-label" style="margin:0">WHAT THE ENGINE IS DOING RIGHT NOW</span>
              <span class="badge" id="broker-narrator-badge">INITIALIZING</span>
            </div>
            <div style="font-weight:600;font-size:13.5px;margin-bottom:4px;" id="broker-narrator-headline">Connecting to Paper Execution Desk...</div>
            <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;" id="broker-narrator-detail">—</div>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">Paper Account Equity</div><div class="kpi-value" id="live-equity">$10,000.00</div><div class="kpi-sub" id="live-return">Return: 0.00% | Ticks: 0</div></div>
          <div class="kpi-card"><div class="kpi-label">Cash &amp; Capital Deployed</div><div class="kpi-value" id="live-cash">$10,000.00</div><div class="meter-track"><div class="meter-fill" id="live-alloc-fill" style="width:0%"></div></div></div>
          <div class="kpi-card"><div class="kpi-label">T+1 Queue &amp; Open Position</div><div class="kpi-value" id="live-pos-status">FLAT (100% Cash)</div><div class="kpi-sub" id="live-pos-stop">Monitoring bar closes for entry signal</div></div>
          <div class="kpi-card"><div class="kpi-label">Unrealized / Realized PnL</div><div class="kpi-value" id="live-upnl">$0.00</div><div class="kpi-sub" id="live-rpnl">Realized PnL: $0.00</div></div>
          <div class="kpi-card"><div class="kpi-label">Detected Market Regime</div><div class="kpi-value" id="live-regime">—</div><div class="kpi-sub" id="live-adx-atr">ADX: — | ATR: —</div></div>
          <div class="kpi-card"><div class="kpi-label">Momentum &amp; Drawdown Guard</div><div class="kpi-value" id="live-rsi-z">RSI —</div><div class="kpi-sub" id="live-dd-guard">Session Max DD: 0.00% / 22.0% Limit</div></div>
        </div>

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Live Candlestick Feed, Fast/Slow EMAs &amp; Ratcheting ATR Stop</h2>
                <span class="card-subtitle">Cyan = Fast EMA · Violet = Slow EMA · Red Dashed = Active Trailing Stop-Loss</span>
              </div>
            </div>
            <div class="tv-chart-wrap medium-height"><div id="tv-live-price-chart" class="tv-container"></div></div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Session Paper Equity vs. Buy-and-Hold Spot Benchmark</h2>
                <span class="card-subtitle">Solid Area = Strategy Paper Account · Dashed Line = Passive Underlying Asset</span>
              </div>
            </div>
            <div class="tv-chart-wrap medium-height"><div id="tv-live-equity-chart" class="tv-container"></div></div>
          </div>
        </div>

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Step-by-Step Execution Event Log</h2>
                <span class="card-subtitle">Timestamped audit trail of bar closes, T+1 staged orders, friction fills &amp; ATR stops</span>
              </div>
            </div>
            <div class="event-stream" id="live-log-stream"></div>
          </div>

          <div class="surface-card">
            <div class="card-header">
              <div>
                <h2 class="card-title">Completed Forward Session Trades</h2>
                <span class="card-subtitle">Net PnL after exchange fee, half-spread &amp; square-root market impact</span>
              </div>
            </div>
            <div class="table-scroll compact">
              <table class="quant-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th class="num-col">Entry &rarr; Exit</th>
                    <th class="num-col">Net PnL</th>
                    <th>Exit Trigger</th>
                  </tr>
                </thead>
                <tbody id="live-trades-tbody"></tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    `;
  }

  function renderQuickSwitchBar(snap) {
    const wrap = $("broker-quick-symbols");
    if (!wrap) return;
    const deskSym = snap?.symbol || state.symbol || "";
    const syms = getQuickSwitchSymbols(deskSym);
    wrap.innerHTML = "";

    for (const sym of syms) {
      const meta = getInstrumentMeta(sym);
      const tag = isCryptoSymbol(sym)
        ? "24/7 Crypto"
        : meta.universe === "Passive ETFs" || meta.universe === "Bond & Commodity ETFs"
        ? "ETF"
        : meta.universe === "Mutual Funds"
        ? "Fund"
        : "Equity";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `filter-pill ${sym === deskSym ? "active" : ""}`;
      btn.title = `${meta.name} (${meta.universe}) — Click to load into Paper Broker`;
      btn.innerHTML = `<strong>${escapeHtml(sym)}</strong> <span style="opacity:0.75;font-size:10.5px;margin-left:3px;">${escapeHtml(
        tag
      )}</span>`;
      btn.addEventListener("click", () => {
        if (sym !== deskSym) switchDeskMarket(sym);
      });
      wrap.appendChild(btn);
    }

    const syncBtn = $("btn-broker-sync-header");
    if (syncBtn) {
      if (state.symbol && deskSym && state.symbol !== deskSym) {
        syncBtn.hidden = false;
        syncBtn.textContent = `Switch Desk to Active Ticker (${state.symbol})`;
      } else {
        syncBtn.hidden = true;
      }
    }

    const stratSel = $("broker-strategy-select");
    if (stratSel && snap?.strategy_id && stratSel.value !== snap.strategy_id) {
      stratSel.value = snap.strategy_id;
    }
    const stratMeta = (state.catalog?.strategies || []).find(
      (s) => s.id === (snap?.strategy_id || state.strategyId)
    );
    if (stratMeta && $("broker-strategy-rule-hint")) {
      $("broker-strategy-rule-hint").innerHTML = `
        <span><strong>Entry Rule:</strong> ${escapeHtml(stratMeta.entry_rule)}</span>
        <span><strong>Exit / Risk Rule:</strong> ${escapeHtml(stratMeta.exit_rule)}</span>
      `;
    }

    document.querySelectorAll("#broker-tf-group .seg-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.btf === (snap?.timeframe || "1h"));
    });
    document.querySelectorAll("#live-feed-group .seg-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.feed === (snap?.feed_mode || "simulated_ticks"));
    });
    document.querySelectorAll("#live-speed-group .seg-item").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.speed) === Number(snap?.speed_multiplier || 4));
    });
  }

  function renderSnapshot() {
    const snap = state.liveSnapshot;
    if (!snap || !$("live-title-symbol")) return;

    // If an untouched idle desk hydrated on a legacy symbol (e.g. BTC-USD) while user is researching SPY/NVDA, sync automatically once
    if (
      !autoSyncedUntouchedDesk &&
      !switchingMarket &&
      state.symbol &&
      snap.symbol &&
      snap.symbol !== state.symbol &&
      !snap.running &&
      (snap.ticks_processed || 0) === 0 &&
      !snap.open_position &&
      (!snap.trades || snap.trades.length === 0)
    ) {
      autoSyncedUntouchedDesk = true;
      switchDeskMarket(state.symbol);
      return;
    }

    const LWC = getLwc();
    const meta = getInstrumentMeta(snap.symbol);

    const doInfo = snap.edge_durable_object;
    if (doInfo && $("edge-do-banner")) {
      $("edge-do-banner").hidden = false;
      $("edge-do-banner").style.display = "flex";
      if ($("edge-ws-badge")) {
        $("edge-ws-badge").textContent = state.brokerWsConnected
          ? "LIVE STREAM"
          : "CLOUD DESK";
      }
      if ($("edge-do-telemetry")) {
        const lastAt = doInfo.last_alarm_at
          ? ` · Last Check: ${doInfo.last_alarm_at.slice(11, 19)} UTC`
          : "";
        $("edge-do-telemetry").textContent = `Desk: ${doInfo.desk_id} · Background Cycles: ${doInfo.autonomous_alarms_fired}${lastAt} · Connected Tabs: ${doInfo.connected_websockets}`;
      }
    }

    renderQuickSwitchBar(snap);

    const narrator = describeLiveBrokerState(snap);
    if ($("broker-narrator-badge")) {
      $("broker-narrator-badge").textContent = narrator.badge;
      $("broker-narrator-badge").className = `badge ${narrator.tone}`;
    }
    if ($("broker-narrator-headline")) {
      $("broker-narrator-headline").textContent = narrator.headline;
    }
    if ($("broker-narrator-detail")) {
      $("broker-narrator-detail").textContent = narrator.detail;
    }

    $("live-orb").classList.toggle("active", snap.running);
    $("live-title-symbol").textContent = `${snap.symbol} (${meta.name}) · ${snap.timeframe}`;
    $("live-state-badge").textContent = snap.running ? "RUNNING" : "PAUSED";
    $("live-state-badge").classList.toggle("live-on", snap.running);
    $("live-spot-price").textContent = fmtPrice(snap.last_price);
    $("live-source-label").textContent = `${snap.strategy_name} · ${snap.data_source}`;

    $("btn-live-toggle").innerHTML = snap.running
      ? `<svg class="icon-14"><use href="#ic-pause"></use></svg><span>Pause Broker</span>`
      : `<svg class="icon-14"><use href="#ic-play"></use></svg><span>Start Forward Broker</span>`;

    $("live-equity").textContent = fmtUsd(snap.equity, 2);
    $("live-return").textContent = `Return: ${fmtPct(snap.total_return_pct)} | Ticks: ${snap.ticks_processed}`;
    $("live-cash").textContent = fmtUsd(snap.cash, 2);
    const allocPct =
      snap.equity > 0 ? Math.min(100, Math.max(0, ((snap.equity - snap.cash) / snap.equity) * 100)) : 0;
    $("live-alloc-fill").style.width = `${allocPct.toFixed(1)}%`;

    if (snap.open_position) {
      const p = snap.open_position;
      $("live-pos-status").textContent = `LONG ${p.quantity.toFixed(4)} @ ${fmtPrice(p.entry_price)}`;
      $("live-pos-stop").textContent = `Trailing ATR Stop: ${fmtPrice(p.stop_loss)}`;
    } else if (snap.has_pending_order) {
      $("live-pos-status").textContent = "T+1 ORDER QUEUED";
      $("live-pos-stop").textContent = "Fills on next bar open (zero look-ahead)";
    } else {
      $("live-pos-status").textContent = "FLAT (100% Cash)";
      $("live-pos-stop").textContent = "Scanning completed bar closes for signal";
    }

    const upnlEl = $("live-upnl");
    upnlEl.textContent = fmtUsd(snap.unrealized_pnl, 2);
    upnlEl.className = `kpi-value ${snap.unrealized_pnl >= 0 ? "positive" : "negative"}`;
    $("live-rpnl").textContent = `Realized PnL: ${fmtUsd(snap.realized_pnl, 2)}`;

    const lastInd = snap.latest_indicator;
    $("live-regime").textContent = snap.current_regime_label || "—";
    $("live-adx-atr").textContent = `ADX: ${
      lastInd?.adx != null ? lastInd.adx.toFixed(1) : "—"
    } | ATR: ${lastInd?.atr != null ? fmtPrice(lastInd.atr) : "—"}`;

    const rsiVal = lastInd?.rsi != null ? lastInd.rsi : 50;
    $("live-rsi-z").textContent = `RSI ${rsiVal.toFixed(1)} | Z ${
      lastInd?.z_score != null ? lastInd.z_score.toFixed(2) : "0.00"
    }`;
    if ($("live-dd-guard")) {
      const maxLim = Number(state.risk?.max_drawdown_circuit_breaker_pct || 22).toFixed(1);
      $("live-dd-guard").textContent = `Max DD: -${(snap.max_drawdown_pct || 0).toFixed(
        2
      )}% / -${maxLim}% Breaker`;
    }

    if (candleSeries && snap.candles?.length) {
      candleSeries.applyOptions({
        upColor: posHex(),
        downColor: negHex(),
        borderUpColor: posHex(),
        borderDownColor: negHex(),
        wickUpColor: posHex(),
        wickDownColor: negHex(),
      });
      candleSeries.setData(
        snap.candles.map((c) => ({
          time: c.timestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
      const fData = [];
      const sData = [];
      for (const ind of snap.indicators || []) {
        if (ind.ema_fast != null) fData.push({ time: ind.timestamp, value: ind.ema_fast });
        if (ind.ema_slow != null) sData.push({ time: ind.timestamp, value: ind.ema_slow });
      }
      fastSeries.setData(fData);
      slowSeries.setData(sData);

      for (const line of [stopPriceLine, tpPriceLine, pendingPriceLine]) {
        if (line) {
          try {
            candleSeries.removePriceLine(line);
          } catch (_) {}
        }
      }
      stopPriceLine = null;
      tpPriceLine = null;
      pendingPriceLine = null;

      const isDaily = snap.timeframe === "1d" || snap.timeframe === "1w";
      priceChart?.applyOptions({ timeScale: { timeVisible: !isDaily } });
      eqChart?.applyOptions({ timeScale: { timeVisible: !isDaily } });

      if (snap.has_pending_order && snap.last_price > 0) {
        pendingPriceLine = candleSeries.createPriceLine({
          price: snap.last_price,
          color: "#f59e0b",
          lineWidth: 1,
          lineStyle: LWC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "T+1 QUEUED ORDER",
        });
      }

      if (snap.open_position) {
        stopPriceLine = candleSeries.createPriceLine({
          price: snap.open_position.stop_loss,
          color: negHex(),
          lineWidth: 1,
          lineStyle: LWC.LineStyle.Dashed,
          axisLabelVisible: true,
          title: "ATR STOP",
        });
        if (snap.open_position.take_profit != null) {
          tpPriceLine = candleSeries.createPriceLine({
            price: snap.open_position.take_profit,
            color: posHex(),
            lineWidth: 1,
            lineStyle: LWC.LineStyle.Dashed,
            axisLabelVisible: true,
            title: "TAKE PROFIT",
          });
        }
      }

      if (markersPlugin) {
        const candleTimes = new Set(snap.candles.map((c) => c.timestamp));
        const markers = [];
        for (const tr of snap.trades || []) {
          if (candleTimes.has(tr.entry_time)) {
            markers.push({
              time: tr.entry_time,
              position: "belowBar",
              color: posHex(),
              shape: "arrowUp",
              text: `BUY ${fmtPrice(tr.entry_price)}`,
            });
          }
          if (candleTimes.has(tr.exit_time)) {
            markers.push({
              time: tr.exit_time,
              position: "aboveBar",
              color: tr.net_pnl >= 0 ? posHex() : negHex(),
              shape: "arrowDown",
              text: `${tr.net_pnl >= 0 ? "+" : ""}${tr.return_pct.toFixed(1)}%`,
            });
          }
        }
        if (snap.open_position && candleTimes.has(snap.open_position.entry_time)) {
          markers.push({
            time: snap.open_position.entry_time,
            position: "belowBar",
            color: posHex(),
            shape: "arrowUp",
            text: `OPEN ${fmtPrice(snap.open_position.entry_price)}`,
          });
        }
        markers.sort((a, b) => a.time - b.time);
        markersPlugin.setMarkers(markers);
      }
    }

    if (stratEq && snap.equity_curve?.length) {
      stratEq.applyOptions({
        lineColor: posHex(),
        topColor: posAlpha(0.24),
        bottomColor: posAlpha(0.01),
      });
      stratEq.setData(snap.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity })));
      benchEq.setData(
        snap.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity }))
      );
    }

    $("live-log-stream").innerHTML = (snap.logs || [])
      .map(
        (l) => `
        <div class="log-entry">
          <span class="log-ts">${fmtTime(l.timestamp)}</span>
          <span class="log-lvl ${escapeHtml(l.level)}">${escapeHtml(l.level)}</span>
          <span>${escapeHtml(l.message)}</span>
        </div>`
      )
      .join("");

    const trTbody = $("live-trades-tbody");
    if (!snap.trades?.length) {
      trTbody.innerHTML = `<tr><td colspan="4" class="empty-cell">No closed session trades yet — click "Step +1 Bar" or "Start Forward Broker" to advance forward bars.</td></tr>`;
    } else {
      trTbody.innerHTML = snap.trades
        .map((t) => {
          const cls = t.net_pnl >= 0 ? "positive" : "negative";
          return `
            <tr>
              <td class="mono-val">#${t.id}</td>
              <td class="num-col">${fmtPrice(t.entry_price)} &rarr; ${fmtPrice(t.exit_price)}</td>
              <td class="num-col ${cls}" style="font-weight:600">${fmtUsd(t.net_pnl, 2)}</td>
              <td>${escapeHtml(t.exit_reason)}</td>
            </tr>`;
        })
        .join("");
    }
  }

  return {
    async mount(outlet) {
      markActivation("paper");
      outlet.innerHTML = template();
      const LWC = getLwc();
      const pEl = $("tv-live-price-chart");
      const eEl = $("tv-live-equity-chart");

      priceChart = LWC.createChart(pEl, tvThemeOptions(true));
      candleSeries = priceChart.addSeries(LWC.CandlestickSeries, {
        upColor: posHex(),
        downColor: negHex(),
        borderUpColor: posHex(),
        borderDownColor: negHex(),
        wickUpColor: posHex(),
        wickDownColor: negHex(),
      });
      markersPlugin = LWC.createSeriesMarkers(candleSeries, []);
      fastSeries = priceChart.addSeries(LWC.LineSeries, {
        color: "#38bdf8",
        lineWidth: 1.8,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      slowSeries = priceChart.addSeries(LWC.LineSeries, {
        color: "#a78bfa",
        lineWidth: 1.8,
        priceLineVisible: false,
        lastValueVisible: false,
      });

      eqChart = LWC.createChart(eEl, tvThemeOptions(true));
      stratEq = eqChart.addSeries(LWC.AreaSeries, {
        lineColor: posHex(),
        topColor: posAlpha(0.24),
        bottomColor: posAlpha(0.01),
        lineWidth: 2,
      });
      benchEq = eqChart.addSeries(LWC.LineSeries, {
        color: "#94a3b8",
        lineWidth: 1.4,
        lineStyle: LWC.LineStyle.Dashed,
        priceLineVisible: false,
      });

      onResize = () => {
        for (const [ch, el] of [
          [priceChart, pEl],
          [eqChart, eEl],
        ]) {
          if (ch && el.clientWidth > 0 && el.clientHeight > 0) {
            ch.resize(el.clientWidth, el.clientHeight);
          }
        }
      };
      window.addEventListener("resize", onResize);

      $("btn-broker-toggle-guide").addEventListener("click", () => {
        showExplainer = !showExplainer;
        localStorage.setItem("oxide_broker_guide_expanded", showExplainer ? "1" : "0");
        if ($("broker-explainer-card")) $("broker-explainer-card").hidden = !showExplainer;
        $("btn-broker-toggle-guide").querySelector("span").textContent = showExplainer
          ? "Hide How It Works"
          : "Why & How Paper Broker Works";
      });

      $("btn-broker-pick-any").addEventListener("click", () => openCommandModal("primary"));
      $("btn-broker-sync-header").addEventListener("click", () => {
        if (state.symbol) switchDeskMarket(state.symbol);
      });

      outlet.querySelectorAll("#broker-tf-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          const tf = btn.dataset.btf;
          const sym = state.liveSnapshot?.symbol || state.symbol;
          switchDeskMarket(sym, tf);
        });
      });

      $("broker-strategy-select")?.addEventListener("change", async (e) => {
        const nextStrat = e.target.value;
        state.strategyId = nextStrat;
        saveJsonStorage("oxide_prefs_v3", {
          ...(loadJsonStorage("oxide_prefs_v3", {}) || {}),
          default_strategy: nextStrat,
        });
        await safeBrokerControl(
          { action: "configure", strategy_id: nextStrat },
          `Switched Paper Broker strategy to ${e.target.selectedOptions[0]?.textContent || nextStrat}`
        );
      });

      $("btn-live-toggle").addEventListener("click", () =>
        safeBrokerControl({ action: state.liveSnapshot?.running ? "pause" : "start" })
      );
      $("btn-live-step").addEventListener("click", () => safeBrokerControl({ action: "step" }));
      $("btn-live-flatten").addEventListener("click", () =>
        safeBrokerControl({ action: "flatten" }, "Flattened open position to 100% cash")
      );
      $("btn-live-reset").addEventListener("click", () =>
        safeBrokerControl(
          {
            action: "reset",
            symbol: state.liveSnapshot?.symbol || state.symbol,
            timeframe: state.liveSnapshot?.timeframe || "1h",
          },
          "Paper Execution Desk reset"
        )
      );
      $("btn-broker-manual-buy")?.addEventListener("click", () => {
        const usd = Math.max(50, Number($("input-broker-manual-usd")?.value) || 2500);
        safeBrokerControl(
          { action: "manual_order", manual_side: "buy", manual_notional_usd: usd },
          `Submitted manual Market Buy ($${usd.toLocaleString()})`
        );
      });
      $("btn-broker-manual-sell")?.addEventListener("click", () =>
        safeBrokerControl(
          { action: "manual_order", manual_side: "sell", manual_notional_usd: 0 },
          "Submitted manual Market Sell / Close"
        )
      );
      $("btn-live-sync-cloud").addEventListener("click", () =>
        syncPaperBrokerToCloud(navigateTo)
      );

      outlet.querySelectorAll("#live-feed-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          outlet
            .querySelectorAll("#live-feed-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          safeBrokerControl({ action: "configure", feed_mode: btn.dataset.feed });
        });
      });

      outlet.querySelectorAll("#live-speed-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          outlet
            .querySelectorAll("#live-speed-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          safeBrokerControl({ action: "configure", speed_multiplier: Number(btn.dataset.speed) });
        });
      });

      outlet.querySelectorAll("#edge-auto-interval-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          outlet
            .querySelectorAll("#edge-auto-interval-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          safeBrokerControl({
            action: "configure",
            autonomous_interval_ms: Number(btn.dataset.automs),
          });
        });
      });

      if (state.edgeCapabilities?.websocket_streaming || state.isCloudflareEdge) {
        connectBrokerWebSocket();
      }

      unsubStore = subscribeStore((topic) => {
        if (topic === "broker" || topic === "broker_ws") renderSnapshot();
        if (topic === "watchlist" && state.liveSnapshot) renderQuickSwitchBar(state.liveSnapshot);
        if (topic === "theme") {
          priceChart?.applyOptions(tvThemeOptions(true));
          eqChart?.applyOptions(tvThemeOptions(true));
          renderSnapshot();
        }
      });

      if (!state.liveSnapshot && state.runtimeMode === "server") {
        await pollServerBrokerStatus();
      }
      renderSnapshot();
      priceChart.timeScale().fitContent();
      eqChart.timeScale().fitContent();
      requestAnimationFrame(onResize);
    },

    async onSymbolChange() {
      if (state.symbol && state.symbol !== state.liveSnapshot?.symbol) {
        await switchDeskMarket(state.symbol);
      }
    },

    unmount() {
      if (unsubStore) unsubStore();
      if (onResize) window.removeEventListener("resize", onResize);
      if (
        (state.edgeCapabilities?.websocket_streaming || state.isCloudflareEdge) &&
        !state.liveSnapshot?.running
      ) {
        disconnectBrokerWebSocket();
      }
      if (priceChart) {
        priceChart.remove();
        priceChart = null;
      }
      if (eqChart) {
        eqChart.remove();
        eqChart = null;
      }
    },
  };
}
