import { getLwc, tvThemeOptions } from "../charts/theme.js";
import { syncPaperBrokerToCloud } from "../services/cloudSync.js";
import {
  connectBrokerWebSocket,
  disconnectBrokerWebSocket,
  pollServerBrokerStatus,
  sendBrokerControl,
} from "../services/engine.js";
import { state, subscribeStore } from "../store.js";
import {
  $,
  escapeHtml,
  fmtPct,
  fmtPrice,
  fmtTime,
  fmtUsd,
  negHex,
  posAlpha,
  posHex,
} from "../utils/format.js";

export function createPageController({ navigateTo }) {
  let priceChart = null;
  let candleSeries = null;
  let fastSeries = null;
  let slowSeries = null;
  let stopPriceLine = null;
  let eqChart = null;
  let stratEq = null;
  let benchEq = null;
  let unsubStore = null;
  let onResize = null;

  function template() {
    const feed = state.liveSnapshot?.feed_mode || "simulated_ticks";
    const speed = state.liveSnapshot?.speed_multiplier || 4;
    const autoMs =
      state.liveSnapshot?.edge_durable_object?.autonomous_interval_ms || 15000;
    const showEdgeBar =
      state.isCloudflareEdge || Boolean(state.liveSnapshot?.edge_durable_object);
    return `
      <section class="route-view active">
        <div class="info-callout" id="edge-do-banner" ${showEdgeBar ? "" : "hidden"} style="display:${showEdgeBar ? "flex" : "none"};align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="status-chip pass" id="edge-ws-badge">${
              state.brokerWsConnected ? "WS LIVE" : "EDGE DO"
            }</span>
            <strong>24/7 Autonomous Cloudflare Durable Object (Zero-Latency SQLite)</strong>
            <span class="mono-val" id="edge-do-telemetry" style="font-size:11.5px;color:var(--text-secondary)">Executes on Cloudflare's edge via DO Alarms &amp; Cron Watchdog even when your browser is closed</span>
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

        <div class="live-bar">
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
            <button type="button" class="btn-tonal compact" id="btn-live-step">
              <svg class="icon-14"><use href="#ic-step"></use></svg>
              <span>Step +1 Bar</span>
            </button>

            <div class="seg-control compact" id="live-feed-group">
              <button type="button" class="seg-item ${feed === "simulated_ticks" ? "active" : ""}" data-feed="simulated_ticks">Rehearsal Stream</button>
              <button type="button" class="seg-item ${feed === "live_exchange_quote" ? "active" : ""}" data-feed="live_exchange_quote">Live Spot Quote</button>
            </div>

            <div class="seg-control compact" id="live-speed-group">
              ${[1, 4, 12]
                .map(
                  (s) =>
                    `<button type="button" class="seg-item ${
                      speed === s ? "active" : ""
                    }" data-speed="${s}">${s}x</button>`
                )
                .join("")}
            </div>

            <button type="button" class="btn-tonal compact" id="btn-live-sync-cloud" title="Persist current cash, open position, and trade ledger to Supabase Postgres">
              <svg class="icon-14"><use href="#ic-cloud"></use></svg>
              <span>Sync Ledger</span>
            </button>
            <button type="button" class="btn-danger-tonal compact" id="btn-live-flatten">Flatten</button>
            <button type="button" class="btn-outline compact" id="btn-live-reset">
              <svg class="icon-14"><use href="#ic-refresh"></use></svg>
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card"><div class="kpi-label">Paper Account Equity</div><div class="kpi-value" id="live-equity">$10,000.00</div><div class="kpi-sub" id="live-return">Return: 0.00% | Ticks: 0</div></div>
          <div class="kpi-card"><div class="kpi-label">Uninvested Cash</div><div class="kpi-value" id="live-cash">$10,000.00</div><div class="meter-track"><div class="meter-fill" id="live-alloc-fill" style="width:0%"></div></div></div>
          <div class="kpi-card"><div class="kpi-label">Open Position &amp; ATR Stop</div><div class="kpi-value" id="live-pos-status">FLAT (100% Cash)</div><div class="kpi-sub" id="live-pos-stop">Monitoring bar closes for entry signal</div></div>
          <div class="kpi-card"><div class="kpi-label">Unrealized Open PnL</div><div class="kpi-value" id="live-upnl">$0.00</div><div class="kpi-sub" id="live-rpnl">Realized PnL: $0.00</div></div>
          <div class="kpi-card"><div class="kpi-label">Detected Regime</div><div class="kpi-value" id="live-regime">—</div><div class="kpi-sub" id="live-adx-atr">ADX: — | ATR: —</div></div>
          <div class="kpi-card"><div class="kpi-label">RSI &amp; Z-Score</div><div class="kpi-value" id="live-rsi-z">RSI —</div><div class="meter-track"><div class="meter-fill accent" id="live-rsi-bar" style="width:50%"></div></div></div>
        </div>

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header"><h2 class="card-title">Live Candlestick Feed &amp; Ratcheting ATR Stop Level</h2></div>
            <div class="tv-chart-wrap medium-height"><div id="tv-live-price-chart" class="tv-container"></div></div>
          </div>

          <div class="surface-card">
            <div class="card-header"><h2 class="card-title">Session Paper Equity vs. Underlying Spot Benchmark</h2></div>
            <div class="tv-chart-wrap medium-height"><div id="tv-live-equity-chart" class="tv-container"></div></div>
          </div>
        </div>

        <div class="grid-2col-balanced">
          <div class="surface-card">
            <div class="card-header"><h2 class="card-title">Execution Event Log</h2></div>
            <div class="event-stream" id="live-log-stream"></div>
          </div>

          <div class="surface-card">
            <div class="card-header"><h2 class="card-title">Completed Session Trades</h2></div>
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

  function renderSnapshot() {
    const snap = state.liveSnapshot;
    if (!snap || !$("live-title-symbol")) return;
    const LWC = getLwc();

    const doInfo = snap.edge_durable_object;
    if (doInfo && $("edge-do-banner")) {
      $("edge-do-banner").hidden = false;
      $("edge-do-banner").style.display = "flex";
      if ($("edge-ws-badge")) {
        $("edge-ws-badge").textContent = state.brokerWsConnected
          ? "WS LIVE · SQLITE DO"
          : "EDGE DO · HTTP";
      }
      if ($("edge-do-telemetry")) {
        const lastAt = doInfo.last_alarm_at
          ? ` · Last Edge Tick: ${doInfo.last_alarm_at.slice(11, 19)} UTC`
          : "";
        $("edge-do-telemetry").textContent = `Desk: ${doInfo.desk_id} · 24/7 Cloud Alarms Fired: ${doInfo.autonomous_alarms_fired}${lastAt} · Active WS Clients: ${doInfo.connected_websockets}`;
      }
    }

    $("live-orb").classList.toggle("active", snap.running);
    $("live-title-symbol").textContent = `${snap.symbol} · ${snap.timeframe}`;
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
    } else {
      $("live-pos-status").textContent = "FLAT (100% Cash)";
      $("live-pos-stop").textContent = snap.has_pending_order
        ? "Order queued for next-bar open"
        : "Scanning bar closes for signal";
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
    $("live-rsi-bar").style.width = `${Math.min(100, Math.max(0, rsiVal))}%`;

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

      if (stopPriceLine) {
        try {
          candleSeries.removePriceLine(stopPriceLine);
        } catch (_) {}
        stopPriceLine = null;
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
      trTbody.innerHTML = `<tr><td colspan="4" class="empty-cell">No closed session trades yet.</td></tr>`;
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

      $("btn-live-toggle").addEventListener("click", () =>
        sendBrokerControl({ action: state.liveSnapshot?.running ? "pause" : "start" })
      );
      $("btn-live-step").addEventListener("click", () => sendBrokerControl({ action: "step" }));
      $("btn-live-flatten").addEventListener("click", () =>
        sendBrokerControl({ action: "flatten" })
      );
      $("btn-live-reset").addEventListener("click", () => sendBrokerControl({ action: "reset" }));
      $("btn-live-sync-cloud").addEventListener("click", () =>
        syncPaperBrokerToCloud(navigateTo)
      );

      outlet.querySelectorAll("#live-feed-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          outlet
            .querySelectorAll("#live-feed-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          sendBrokerControl({ action: "configure", feed_mode: btn.dataset.feed });
        });
      });

      outlet.querySelectorAll("#live-speed-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          outlet
            .querySelectorAll("#live-speed-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          sendBrokerControl({ action: "configure", speed_multiplier: Number(btn.dataset.speed) });
        });
      });

      outlet.querySelectorAll("#edge-auto-interval-group .seg-item").forEach((btn) => {
        btn.addEventListener("click", () => {
          outlet
            .querySelectorAll("#edge-auto-interval-group .seg-item")
            .forEach((b) => b.classList.toggle("active", b === btn));
          sendBrokerControl({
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
