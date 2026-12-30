import { executeBacktest } from "../services/engine.js";
import { dedupSortCandles, getInstrumentMeta } from "../services/liveIntel.js";
import { state, STRAT_COLORS } from "../store.js";
import { $, escapeHtml, fmtUsd } from "../utils/format.js";
import { selectPrimarySymbol, syncActiveSecurityChrome } from "./shell.js";

function handleCsvUpload(file, onRun) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (ev) => {
    const lines = String(ev.target.result || "").trim().split(/\r?\n/);
    if (lines.length < 35) return;
    const header = lines[0].toLowerCase().split(",");
    const idxDate = header.findIndex((h) => h.includes("date") || h.includes("time"));
    const idxOpen = header.findIndex((h) => h.includes("open"));
    const idxHigh = header.findIndex((h) => h.includes("high"));
    const idxLow = header.findIndex((h) => h.includes("low"));
    const idxClose = header.findIndex((h) => h.includes("adj") || h.includes("close"));
    const idxVol = header.findIndex((h) => h.includes("vol"));
    if (idxDate < 0 || idxClose < 0) return;

    const parsed = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",");
      if (cols.length <= idxClose) continue;
      const rawDt = cols[idxDate].trim();
      const ts = /^\d+$/.test(rawDt)
        ? Number(rawDt) > 1e12
          ? Math.floor(Number(rawDt) / 1000)
          : Number(rawDt)
        : Math.floor(new Date(rawDt).getTime() / 1000);
      const close = parseFloat(cols[idxClose]);
      if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0) continue;
      parsed.push({
        timestamp: ts,
        open: idxOpen >= 0 ? parseFloat(cols[idxOpen]) : close,
        high: idxHigh >= 0 ? parseFloat(cols[idxHigh]) : close,
        low: idxLow >= 0 ? parseFloat(cols[idxLow]) : close,
        close,
        volume: idxVol >= 0 ? parseFloat(cols[idxVol] || "0") : 0,
      });
    }

    const candles = dedupSortCandles(parsed);
    if (candles.length >= 35) {
      state.symbol = file.name.replace(/\.csv$/i, "").toUpperCase().slice(0, 14) || "CUSTOM";
      state.customCandles = candles;
      state.customSource = `Imported CSV (${file.name})`;
      syncActiveSecurityChrome();
      await onRun();
    }
  };
  reader.readAsText(file);
}

export function mountParameterRail(sidebarEl, onRunBacktest) {
  if (!sidebarEl) return () => {};
  const meta = getInstrumentMeta(state.symbol);

  sidebarEl.innerHTML = `
    <div class="rail-section">
      <div class="rail-header">
        <span class="rail-title">Horizon &amp; Data Feed</span>
        <span class="pill-tag" id="sector-pill">${escapeHtml(meta.universe)}</span>
      </div>
      <div class="custom-ticker-box">
        <input type="text" id="input-custom-ticker" class="text-input" placeholder="Enter any live ticker or Cmd+K" maxlength="18" />
        <button type="button" class="btn-tonal" id="btn-load-ticker">Load</button>
      </div>
      <div class="grid-2col">
        <div>
          <span class="field-label">Bar Interval</span>
          <div class="seg-control" id="tf-group">
            <button type="button" class="seg-item ${state.timeframe === "15m" ? "active" : ""}" data-tf="15m">15m</button>
            <button type="button" class="seg-item ${state.timeframe === "1h" ? "active" : ""}" data-tf="1h">1H</button>
            <button type="button" class="seg-item ${state.timeframe === "4h" ? "active" : ""}" data-tf="4h">4H</button>
            <button type="button" class="seg-item ${state.timeframe === "1d" ? "active" : ""}" data-tf="1d">1D</button>
            <button type="button" class="seg-item ${state.timeframe === "1w" ? "active" : ""}" data-tf="1w">1W</button>
          </div>
        </div>
        <div>
          <span class="field-label">Sample Window</span>
          <div class="seg-control" id="depth-group">
            <button type="button" class="seg-item ${state.limit === 252 ? "active" : ""}" data-limit="252">1Y</button>
            <button type="button" class="seg-item ${state.limit === 756 ? "active" : ""}" data-limit="756">3Y</button>
            <button type="button" class="seg-item ${state.limit === 1260 ? "active" : ""}" data-limit="1260">5Y</button>
            <button type="button" class="seg-item ${state.limit === 2520 ? "active" : ""}" data-limit="2520">10Y</button>
            <button type="button" class="seg-item ${state.limit >= 10000 ? "active" : ""}" data-limit="12000">MAX</button>
          </div>
        </div>
      </div>

      <details class="subtle-disclosure">
        <summary class="disclosure-summary">
          <span class="summary-left">
            <svg class="icon-13"><use href="#ic-upload"></use></svg>
            <span>Import OHLCV CSV or API Key</span>
          </span>
          <svg class="icon-13 chevron-rot"><use href="#ic-chevron-down"></use></svg>
        </summary>
        <div class="disclosure-body">
          <label class="field-label" for="input-csv-file">Custom OHLCV CSV File</label>
          <input type="file" id="input-csv-file" accept=".csv,text/csv" class="file-control" />
          <label class="field-label mt-8" for="input-td-key">Optional Twelve Data Key (BYOK)</label>
          <input type="password" id="input-td-key" class="text-input" value="${escapeHtml(state.twelveDataKey)}" placeholder="Optional API key for global feeds" />
        </div>
      </details>
    </div>

    <div class="rail-section">
      <div class="rail-header">
        <span class="rail-title">Signal Architecture</span>
        <span class="rail-count">8 Models</span>
      </div>
      <div class="strategy-list" id="strategy-cards"></div>
      <div class="blueprint-card" id="strategy-blueprint">
        <div class="bp-desc" id="bp-summary">—</div>
        <div class="bp-rule"><span class="bp-pill entry">ENTRY</span><span id="bp-entry">—</span></div>
        <div class="bp-rule"><span class="bp-pill exit">EXIT</span><span id="bp-exit">—</span></div>
        <div class="bp-foot" id="bp-profile">—</div>
      </div>
    </div>

    <div class="rail-section">
      <div class="rail-header">
        <span class="rail-title">Sizing &amp; Microstructure</span>
        <button type="button" class="text-action" id="btn-reset-params">Reset</button>
      </div>
      <div class="mb-10">
        <span class="field-label">Execution Direction</span>
        <div class="seg-control" id="direction-mode-group">
          <button type="button" class="seg-item ${(state.tradeDirectionMode || "long_only") === "long_only" ? "active" : ""}" data-dir="long_only">Long Only</button>
          <button type="button" class="seg-item ${state.tradeDirectionMode === "long_short" ? "active" : ""}" data-dir="long_short">Long / Short</button>
        </div>
      </div>

      <div class="mb-10">
        <span class="field-label">Position Sizing Engine</span>
        <div class="seg-control" id="sizing-mode-group">
          <button type="button" class="seg-item ${state.risk.position_sizing_mode === "atr_risk_parity" ? "active" : ""}" data-sizing="atr_risk_parity">ATR</button>
          <button type="button" class="seg-item ${state.risk.position_sizing_mode === "volatility_target" ? "active" : ""}" data-sizing="volatility_target">Vol</button>
          <button type="button" class="seg-item ${state.risk.position_sizing_mode === "half_kelly" ? "active" : ""}" data-sizing="half_kelly">Kelly</button>
          <button type="button" class="seg-item ${state.risk.position_sizing_mode === "cvar_tail_parity" ? "active" : ""}" data-sizing="cvar_tail_parity">CVaR</button>
        </div>
      </div>

      <div class="param-control" id="target-vol-control" ${state.risk.position_sizing_mode === "volatility_target" ? "" : "hidden"}>
        <div class="param-row"><span>Target Annualized Vol</span><output id="val-target-vol" class="mono-val"></output></div>
        <input type="range" id="param-target-vol" min="6" max="35" step="1" value="${state.risk.target_volatility_pct}" />
      </div>
      <div class="param-control">
        <div class="param-row"><span>Initial Capital</span><output id="val-capital" class="mono-val"></output></div>
        <input type="range" id="param-capital" min="1000" max="100000" step="1000" value="${state.risk.initial_capital}" />
      </div>
      <div class="param-control">
        <div class="param-row"><span>ATR Risk / Trade</span><output id="val-risk-pct" class="mono-val"></output></div>
        <input type="range" id="param-risk-pct" min="0.5" max="5.0" step="0.25" value="${state.risk.risk_per_trade_pct}" />
      </div>
      <div class="param-control">
        <div class="param-row"><span>ATR Stop Distance</span><output id="val-atr-mult" class="mono-val"></output></div>
        <input type="range" id="param-atr-mult" min="1.2" max="4.5" step="0.1" value="${state.risk.atr_stop_multiplier}" />
      </div>
      <div class="param-control">
        <div class="param-row"><span>Fee + Spread + Impact</span><output id="val-fee-bps" class="mono-val"></output></div>
        <input type="range" id="param-fee-bps" min="0" max="25" step="1" value="${state.risk.commission_bps}" />
      </div>
      <div class="param-control">
        <div class="param-row"><span>Treasury Cash Rate (Rf)</span><output id="val-rf" class="mono-val"></output></div>
        <input type="range" id="param-rf" min="0.0" max="6.0" step="0.5" value="${state.risk.risk_free_rate_pct}" />
      </div>
      <div class="param-control">
        <div class="param-row"><span>Drawdown Circuit Breaker</span><output id="val-kill-dd" class="mono-val"></output></div>
        <input type="range" id="param-kill-dd" min="8" max="50" step="2" value="${state.risk.max_drawdown_circuit_breaker_pct}" />
      </div>
    </div>

    <details class="rail-section disclosure-section">
      <summary class="rail-header clickable">
        <span class="rail-title">Indicator Parameters</span>
        <svg class="icon-14 chevron-rot"><use href="#ic-chevron-down"></use></svg>
      </summary>
      <div class="disclosure-inner">
        <div class="param-control">
          <div class="param-row"><span>Fast / Slow EMA</span><output id="val-ema" class="mono-val"></output></div>
          <div class="dual-sliders">
            <input type="range" id="param-fast-ema" min="5" max="40" step="1" value="${state.params.fast_ema_period}" />
            <input type="range" id="param-slow-ema" min="25" max="120" step="5" value="${state.params.slow_ema_period}" />
          </div>
        </div>
        <div class="param-control">
          <div class="param-row"><span>RSI Oversold / Overbought</span><output id="val-rsi-thresh" class="mono-val"></output></div>
          <div class="dual-sliders">
            <input type="range" id="param-rsi-os" min="15" max="45" step="1" value="${state.params.rsi_oversold}" />
            <input type="range" id="param-rsi-ob" min="55" max="85" step="1" value="${state.params.rsi_overbought}" />
          </div>
        </div>
        <div class="param-control">
          <div class="param-row"><span>Bollinger Sigma</span><output id="val-bb-std" class="mono-val"></output></div>
          <input type="range" id="param-bb-std" min="1.4" max="3.0" step="0.1" value="${state.params.bollinger_std_dev}" />
        </div>
        <div class="param-control">
          <div class="param-row"><span>Donchian Window</span><output id="val-donchian" class="mono-val"></output></div>
          <input type="range" id="param-donchian" min="10" max="55" step="1" value="${state.params.donchian_period}" />
        </div>
        <div class="param-control">
          <div class="param-row"><span>ADX Trend Floor</span><output id="val-adx" class="mono-val"></output></div>
          <input type="range" id="param-adx" min="15" max="35" step="1" value="${state.params.adx_trend_threshold}" />
        </div>
      </div>
    </details>

    <div class="rail-footer">
      <button type="button" class="btn-primary full-width" id="btn-run-primary">
        <svg class="icon-15"><use href="#ic-refresh"></use></svg>
        <span>Execute Backtest</span>
      </button>
    </div>
  `;

  const renderStrategyCards = () => {
    const wrap = $("strategy-cards");
    if (!wrap || !state.catalog) return;
    wrap.innerHTML = "";
    for (const strat of state.catalog.strategies) {
      const active = strat.id === state.strategyId;
      const card = document.createElement("div");
      card.className = `strat-card ${active ? "active" : ""}`;
      card.innerHTML = `
        <div>
          <div class="strat-name">${escapeHtml(strat.name)}</div>
          <div class="strat-cat">${escapeHtml(strat.category)}</div>
        </div>
        <span class="strat-indicator" style="background:${STRAT_COLORS[strat.id] || "#7aa7f7"}"></span>
      `;
      card.addEventListener("click", async () => {
        state.strategyId = strat.id;
        renderStrategyCards();
        await onRunBacktest();
      });
      wrap.appendChild(card);

      if (active) {
        $("bp-summary").textContent = strat.summary;
        $("bp-entry").textContent = strat.entry_rule;
        $("bp-exit").textContent = strat.exit_rule;
        $("bp-profile").textContent = `${strat.expected_profile} · Ideal: ${strat.ideal_regime}`;
      }
    }
  };

  const syncLabelsAndState = () => {
    state.risk.target_volatility_pct = Number($("param-target-vol").value) || 15;
    state.risk.initial_capital = Number($("param-capital").value) || 10000;
    state.risk.risk_per_trade_pct = Number($("param-risk-pct").value) || 2.0;
    state.risk.atr_stop_multiplier = Number($("param-atr-mult").value) || 2.8;
    state.risk.commission_bps = Number($("param-fee-bps").value);
    state.risk.risk_free_rate_pct = Number($("param-rf").value);
    state.risk.max_drawdown_circuit_breaker_pct = Number($("param-kill-dd").value);

    state.params.fast_ema_period = Number($("param-fast-ema").value);
    state.params.slow_ema_period = Number($("param-slow-ema").value);
    state.params.rsi_oversold = Number($("param-rsi-os").value);
    state.params.rsi_overbought = Number($("param-rsi-ob").value);
    state.params.bollinger_std_dev = Number($("param-bb-std").value);
    state.params.donchian_period = Number($("param-donchian").value);
    state.params.adx_trend_threshold = Number($("param-adx").value);

    $("val-target-vol").textContent = `${state.risk.target_volatility_pct.toFixed(1)}%`;
    $("val-capital").textContent = fmtUsd(state.risk.initial_capital, 0);
    $("val-risk-pct").textContent = `${state.risk.risk_per_trade_pct.toFixed(2)}%`;
    $("val-atr-mult").textContent = `${state.risk.atr_stop_multiplier.toFixed(1)}x ATR`;
    $("val-fee-bps").textContent =
      state.risk.commission_bps > 0
        ? `${state.risk.commission_bps} + 3 bps + SqrtVol`
        : "0 bps (Frictionless)";
    $("val-rf").textContent = `${state.risk.risk_free_rate_pct.toFixed(1)}%`;
    $("val-kill-dd").textContent = `${state.risk.max_drawdown_circuit_breaker_pct}%`;
    $("val-ema").textContent = `${state.params.fast_ema_period} / ${state.params.slow_ema_period}`;
    $("val-rsi-thresh").textContent = `${state.params.rsi_oversold} / ${state.params.rsi_overbought}`;
    $("val-bb-std").textContent = `${state.params.bollinger_std_dev.toFixed(1)} SD`;
    $("val-donchian").textContent = `${state.params.donchian_period} bars`;
    $("val-adx").textContent = String(state.params.adx_trend_threshold);
  };

  renderStrategyCards();
  syncLabelsAndState();

  $("btn-load-ticker").addEventListener("click", async () => {
    const val = $("input-custom-ticker").value.trim().toUpperCase();
    if (val) await selectPrimarySymbol(val);
  });
  $("input-custom-ticker").addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      const val = $("input-custom-ticker").value.trim().toUpperCase();
      if (val) await selectPrimarySymbol(val);
    }
  });

  sidebarEl.querySelectorAll("#direction-mode-group .seg-item").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.tradeDirectionMode = btn.dataset.dir || "long_only";
      sidebarEl
        .querySelectorAll("#direction-mode-group .seg-item")
        .forEach((b) => b.classList.toggle("active", b === btn));
      await onRunBacktest();
    });
  });

  sidebarEl.querySelectorAll("#tf-group .seg-item").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.timeframe = btn.dataset.tf;
      sidebarEl.querySelectorAll("#tf-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
      await onRunBacktest();
    });
  });

  sidebarEl.querySelectorAll("#depth-group .seg-item").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.limit = Number(btn.dataset.limit);
      sidebarEl.querySelectorAll("#depth-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
      await onRunBacktest();
    });
  });

  sidebarEl.querySelectorAll("#sizing-mode-group .seg-item").forEach((btn) => {
    btn.addEventListener("click", async () => {
      state.risk.position_sizing_mode = btn.dataset.sizing;
      sidebarEl.querySelectorAll("#sizing-mode-group .seg-item").forEach((b) => b.classList.toggle("active", b === btn));
      $("target-vol-control").hidden = state.risk.position_sizing_mode !== "volatility_target";
      await onRunBacktest();
    });
  });

  $("input-csv-file").addEventListener("change", (e) => handleCsvUpload(e.target.files?.[0], onRunBacktest));
  $("input-td-key").addEventListener("change", (e) => {
    state.twelveDataKey = e.target.value.trim();
    localStorage.setItem("oxide_td_api_key", state.twelveDataKey);
  });

  [
    "param-target-vol", "param-capital", "param-risk-pct", "param-atr-mult",
    "param-fee-bps", "param-rf", "param-kill-dd", "param-fast-ema",
    "param-slow-ema", "param-rsi-os", "param-rsi-ob", "param-bb-std",
    "param-donchian", "param-adx",
  ].forEach((id) => {
    $(id).addEventListener("input", syncLabelsAndState);
    $(id).addEventListener("change", () => onRunBacktest());
  });

  $("btn-reset-params").addEventListener("click", async () => {
    $("param-capital").value = "10000";
    $("param-risk-pct").value = "2.0";
    $("param-atr-mult").value = "2.8";
    $("param-fee-bps").value = "4";
    $("param-rf").value = "3.5";
    $("param-kill-dd").value = "22";
    $("param-fast-ema").value = "20";
    $("param-slow-ema").value = "50";
    $("param-rsi-os").value = "34";
    $("param-rsi-ob").value = "68";
    $("param-bb-std").value = "2.0";
    $("param-donchian").value = "20";
    $("param-adx").value = "23";
    $("param-target-vol").value = "15";
    state.risk.position_sizing_mode = "atr_risk_parity";
    sidebarEl.querySelectorAll("#sizing-mode-group .seg-item").forEach((b) =>
      b.classList.toggle("active", b.dataset.sizing === "atr_risk_parity")
    );
    $("target-vol-control").hidden = true;
    syncLabelsAndState();
    await executeBacktest();
  });

  $("btn-run-primary").addEventListener("click", onRunBacktest);

  return () => {
    sidebarEl.innerHTML = "";
  };
}
