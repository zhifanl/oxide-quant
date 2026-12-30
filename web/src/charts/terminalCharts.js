import { state } from "../store.js";
import {
  $,
  fmtIsoDate,
  fmtPct,
  fmtPrice,
  fmtTime,
  fmtUsd,
  fmtVol,
  negAlpha,
  negHex,
  posAlpha,
  posHex,
} from "../utils/format.js";
import {
  attachRubberBandDragZoom,
  attachTwoFingerPinchZoom,
} from "./gestures.js";
import { getLwc, tvThemeOptions } from "./theme.js";

export function createTerminalChartsManager({ clearPresetHighlight }) {
  const candleByTs = new Map();
  const prevCloseByTs = new Map();
  const indicatorByTs = new Map();
  const equityByTs = new Map();
  const rollingSharpeByTs = new Map();

  let syncingRange = false;
  let syncingCrosshair = false;
  let detachPriceGestures = null;
  let detachEqPinch = null;

  let priceChart = null;
  let candleSeries = null;
  let fastEmaSeries = null;
  let slowEmaSeries = null;
  let smaRegimeSeries = null;
  let bbUpperSeries = null;
  let bbLowerSeries = null;
  let donchianUpperSeries = null;
  let donchianLowerSeries = null;
  let markersPlugin = null;
  let volumeSeries = null;
  let rsiSeries = null;
  let macdHistSeries = null;
  let macdLineSeries = null;
  let macdSignalSeries = null;
  let adxSeries = null;
  let atrSeries = null;

  let equityChart = null;
  let stratEqSeries = null;
  let benchEqSeries = null;
  let drawdownSeries = null;
  let rollingSharpeSeries = null;

  function indexTelemetry(res) {
    candleByTs.clear();
    prevCloseByTs.clear();
    indicatorByTs.clear();
    equityByTs.clear();
    rollingSharpeByTs.clear();
    const candles = res?.candles || [];
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      candleByTs.set(c.timestamp, c);
      prevCloseByTs.set(c.timestamp, i > 0 ? candles[i - 1].close : c.open);
    }
    for (const ind of res?.indicators || []) {
      indicatorByTs.set(ind.timestamp, ind);
    }
    for (const eq of res?.equity_curve || []) {
      equityByTs.set(eq.timestamp, eq);
    }
    for (const rm of res?.rolling_metrics || []) {
      if (rm.rolling_sharpe != null) rollingSharpeByTs.set(rm.timestamp, rm.rolling_sharpe);
    }
  }

  function renderEquityInspector(ts) {
    const eqPt = equityByTs.get(ts);
    if (!eqPt || !$("hud-equity")) return;
    const rs = rollingSharpeByTs.get(ts);
    $("hud-equity").innerHTML = `
      <span class="insp-item"><span class="insp-k">Date</span><span class="insp-v">${fmtTime(ts)}</span></span>
      <span class="insp-item"><span class="insp-k">Strategy</span><span class="insp-v">${fmtUsd(eqPt.equity, 2)}</span></span>
      <span class="insp-item"><span class="insp-k">Benchmark</span><span class="insp-v">${fmtUsd(eqPt.benchmark_equity, 2)}</span></span>
      <span class="insp-item"><span class="insp-k">Drawdown</span><span class="insp-v negative">-${Math.abs(eqPt.drawdown_pct).toFixed(2)}%</span></span>
      <span class="insp-item"><span class="insp-k">50B Sharpe</span><span class="insp-v">${rs != null ? rs.toFixed(2) : "—"}</span></span>
    `;
  }

  function renderPriceInspector(ts) {
    const bar = candleByTs.get(ts);
    if (!bar || !$("hud-price")) return;
    const prevClose = prevCloseByTs.get(ts) || bar.open;
    const chgPct = prevClose > 0 ? ((bar.close - prevClose) / prevClose) * 100 : 0;
    const rangePct = bar.low > 0 ? ((bar.high - bar.low) / bar.low) * 100 : 0;
    const ind = indicatorByTs.get(ts);
    const chgCls = chgPct >= 0 ? "positive" : "negative";

    const parts = [
      `<span class="insp-item"><span class="insp-k">Date</span><span class="insp-v">${fmtTime(ts)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">O</span><span class="insp-v">${fmtPrice(bar.open)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">H</span><span class="insp-v">${fmtPrice(bar.high)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">L</span><span class="insp-v">${fmtPrice(bar.low)}</span></span>`,
      `<span class="insp-item"><span class="insp-k">C</span><span class="insp-v ${chgCls}">${fmtPrice(bar.close)} (${fmtPct(chgPct)})</span></span>`,
      `<span class="insp-item"><span class="insp-k">Rng</span><span class="insp-v">${rangePct.toFixed(2)}%</span></span>`,
      `<span class="insp-item"><span class="insp-k">Vol</span><span class="insp-v">${fmtVol(bar.volume)}</span></span>`,
    ];
    if (ind) {
      if (ind.ema_fast != null)
        parts.push(`<span class="insp-item"><span class="insp-k">EMA-F</span><span class="insp-v" style="color:#38bdf8">${fmtPrice(ind.ema_fast)}</span></span>`);
      if (ind.ema_slow != null)
        parts.push(`<span class="insp-item"><span class="insp-k">EMA-S</span><span class="insp-v" style="color:#a78bfa">${fmtPrice(ind.ema_slow)}</span></span>`);
      if (ind.rsi != null)
        parts.push(`<span class="insp-item"><span class="insp-k">RSI</span><span class="insp-v">${ind.rsi.toFixed(1)}</span></span>`);
      if (ind.macd_hist != null)
        parts.push(`<span class="insp-item"><span class="insp-k">MACD-H</span><span class="insp-v">${ind.macd_hist.toFixed(3)}</span></span>`);
      if (ind.adx != null && ind.atr != null)
        parts.push(`<span class="insp-item"><span class="insp-k">ADX/ATR</span><span class="insp-v">${ind.adx.toFixed(1)} / ${fmtPrice(ind.atr)}</span></span>`);
    }
    $("hud-price").innerHTML = parts.join("");
  }

  function syncDateInputsFromLogicalRange(range) {
    const candles = state.backtestResult?.candles;
    if (!candles?.length || !range) return;
    const i0 = Math.max(0, Math.min(candles.length - 1, Math.floor(range.from)));
    const i1 = Math.max(0, Math.min(candles.length - 1, Math.ceil(range.to)));
    const fromEl = $("chart-date-from");
    const toEl = $("chart-date-to");
    if (fromEl && document.activeElement !== fromEl) fromEl.value = fmtIsoDate(candles[i0].timestamp);
    if (toEl && document.activeElement !== toEl) toEl.value = fmtIsoDate(candles[i1].timestamp);
    const resetFloatBtn = $("btn-floating-reset-zoom");
    if (resetFloatBtn) {
      resetFloatBtn.hidden = !(range.to - range.from < candles.length * 0.93);
    }
  }

  function updatePriceMarkers(res) {
    if (!markersPlugin || !res) return;
    const markers = [];
    if (state.chartLayers.markers) {
      for (const tr of res.trades || []) {
        markers.push({
          time: tr.entry_time,
          position: "belowBar",
          color: posHex(),
          shape: "arrowUp",
          text: `BUY ${fmtPrice(tr.entry_price)}`,
        });
        if (tr.exit_reason !== "End-of-test mark-to-market close") {
          markers.push({
            time: tr.exit_time,
            position: "aboveBar",
            color: tr.net_pnl >= 0 ? posHex() : negHex(),
            shape: "arrowDown",
            text: `${tr.net_pnl >= 0 ? "+" : ""}${tr.return_pct.toFixed(1)}%`,
          });
        }
      }
    }
    if (state.chartLayers.oosSplit && res.walk_forward?.split_timestamp) {
      markers.push({
        time: res.walk_forward.split_timestamp,
        position: "aboveBar",
        color: "#f59e0b",
        shape: "circle",
        text: "70/30 OOS SPLIT",
      });
    }
    markers.sort((a, b) => a.time - b.time);
    markersPlugin.setMarkers(markers);
  }

  function populateMasterPriceData(res, preserveLogicalRange) {
    if (!priceChart || !candleSeries || !res) return;
    indexTelemetry(res);
    candleSeries.applyOptions({
      upColor: posHex(),
      downColor: negHex(),
      borderUpColor: posHex(),
      borderDownColor: negHex(),
      wickUpColor: posHex(),
      wickDownColor: negHex(),
    });
    candleSeries.setData(
      res.candles.map((c) => ({
        time: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    const fastData = [];
    const slowData = [];
    const smaData = [];
    const bbUp = [];
    const bbLo = [];
    const dcUp = [];
    const dcLo = [];
    const rsiData = [];
    const macdHist = [];
    const macdLine = [];
    const macdSig = [];
    const adxData = [];
    const atrData = [];

    for (const ind of res.indicators || []) {
      const t = ind.timestamp;
      if (ind.ema_fast != null) fastData.push({ time: t, value: ind.ema_fast });
      if (ind.ema_slow != null) slowData.push({ time: t, value: ind.ema_slow });
      if (ind.sma_regime != null) smaData.push({ time: t, value: ind.sma_regime });
      if (ind.bb_upper != null) bbUp.push({ time: t, value: ind.bb_upper });
      if (ind.bb_lower != null) bbLo.push({ time: t, value: ind.bb_lower });
      if (ind.donchian_upper != null) dcUp.push({ time: t, value: ind.donchian_upper });
      if (ind.donchian_lower != null) dcLo.push({ time: t, value: ind.donchian_lower });
      if (ind.rsi != null) rsiData.push({ time: t, value: ind.rsi });
      if (ind.macd_hist != null) {
        macdHist.push({
          time: t,
          value: ind.macd_hist,
          color: ind.macd_hist >= 0 ? posAlpha(0.65) : negAlpha(0.65),
        });
      }
      if (ind.macd_line != null) macdLine.push({ time: t, value: ind.macd_line });
      if (ind.macd_signal != null) macdSig.push({ time: t, value: ind.macd_signal });
      if (ind.adx != null) adxData.push({ time: t, value: ind.adx });
      if (ind.atr != null) atrData.push({ time: t, value: ind.atr });
    }

    fastEmaSeries.setData(fastData);
    slowEmaSeries.setData(slowData);
    smaRegimeSeries.setData(smaData);
    bbUpperSeries.setData(bbUp);
    bbLowerSeries.setData(bbLo);
    donchianUpperSeries.setData(dcUp);
    donchianLowerSeries.setData(dcLo);

    if (volumeSeries) {
      volumeSeries.setData(
        res.candles.map((c) => ({
          time: c.timestamp,
          value: c.volume,
          color: c.close >= c.open ? posAlpha(0.45) : negAlpha(0.45),
        }))
      );
    }
    if (rsiSeries) rsiSeries.setData(rsiData);
    if (macdHistSeries) macdHistSeries.setData(macdHist);
    if (macdLineSeries) macdLineSeries.setData(macdLine);
    if (macdSignalSeries) macdSignalSeries.setData(macdSig);
    if (adxSeries) adxSeries.setData(adxData);
    if (atrSeries) atrSeries.setData(atrData);

    updatePriceMarkers(res);

    if (preserveLogicalRange) {
      priceChart.timeScale().setVisibleLogicalRange(preserveLogicalRange);
    } else {
      document
        .querySelectorAll("#chart-range-presets .seg-item")
        .forEach((b) =>
          b.classList.toggle("active", b.dataset.range === "MAX" || b.dataset.range === "ALL")
        );
      priceChart.timeScale().fitContent();
    }

    if (res.candles.length > 0) {
      if ($("chart-date-from")) $("chart-date-from").value = fmtIsoDate(res.candles[0].timestamp);
      if ($("chart-date-to")) {
        $("chart-date-to").value = fmtIsoDate(res.candles[res.candles.length - 1].timestamp);
      }
      renderPriceInspector(res.candles[res.candles.length - 1].timestamp);
    }
  }

  function buildMasterPriceChart(preserveLogicalRange = null) {
    const LWC = getLwc();
    if (priceChart) {
      priceChart.remove();
      priceChart = null;
    }

    const activePaneCount =
      (state.chartSubpanes.volume ? 1 : 0) +
      (state.chartSubpanes.rsi ? 1 : 0) +
      (state.chartSubpanes.macd ? 1 : 0) +
      (state.chartSubpanes.adxAtr ? 1 : 0);

    const wrapEl = $("price-chart-wrap");
    if (wrapEl) wrapEl.style.height = `${Math.min(760, 390 + activePaneCount * 95)}px`;

    const priceEl = $("tv-price-chart");
    priceEl.innerHTML = "";
    priceChart = LWC.createChart(
      priceEl,
      tvThemeOptions(state.chartDragMode === "pan", {
        leftPriceScaleVisible: Boolean(state.chartSubpanes.adxAtr),
      })
    );

    candleSeries = priceChart.addSeries(
      LWC.CandlestickSeries,
      { upColor: posHex(), downColor: negHex(), borderUpColor: posHex(), borderDownColor: negHex(), wickUpColor: posHex(), wickDownColor: negHex() },
      0
    );
    fastEmaSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "#38bdf8", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.emaFast },
      0
    );
    slowEmaSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "#a78bfa", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.emaSlow },
      0
    );
    smaRegimeSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "#f59e0b", lineWidth: 1.8, lineStyle: LWC.LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.smaRegime },
      0
    );
    bbUpperSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "rgba(148, 163, 184, 0.55)", lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.bollinger },
      0
    );
    bbLowerSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "rgba(148, 163, 184, 0.55)", lineWidth: 1, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.bollinger },
      0
    );
    donchianUpperSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "rgba(20, 184, 166, 0.75)", lineWidth: 1.2, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.donchian },
      0
    );
    donchianLowerSeries = priceChart.addSeries(
      LWC.LineSeries,
      { color: "rgba(20, 184, 166, 0.75)", lineWidth: 1.2, priceLineVisible: false, lastValueVisible: false, visible: state.chartLayers.donchian },
      0
    );
    markersPlugin = LWC.createSeriesMarkers(candleSeries, []);

    let nextPaneIdx = 1;
    const stretchFactors = [3.3];

    volumeSeries = state.chartSubpanes.volume
      ? (stretchFactors.push(0.85),
        priceChart.addSeries(
          LWC.HistogramSeries,
          { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false },
          nextPaneIdx++
        ))
      : null;

    if (state.chartSubpanes.rsi) {
      stretchFactors.push(0.95);
      rsiSeries = priceChart.addSeries(
        LWC.LineSeries,
        { color: "#f59e0b", lineWidth: 1.6, priceLineVisible: false },
        nextPaneIdx++
      );
      rsiSeries.createPriceLine({
        price: 70,
        color: "rgba(244, 63, 94, 0.55)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: "OB 70",
      });
      rsiSeries.createPriceLine({
        price: 50,
        color: "rgba(148, 163, 184, 0.35)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dotted,
        axisLabelVisible: false,
        title: "",
      });
      rsiSeries.createPriceLine({
        price: 30,
        color: "rgba(34, 197, 94, 0.55)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: "OS 30",
      });
    } else {
      rsiSeries = null;
    }

    if (state.chartSubpanes.macd) {
      macdHistSeries = priceChart.addSeries(LWC.HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, nextPaneIdx);
      macdLineSeries = priceChart.addSeries(LWC.LineSeries, { color: "#38bdf8", lineWidth: 1.4, priceLineVisible: false, lastValueVisible: false }, nextPaneIdx);
      macdSignalSeries = priceChart.addSeries(LWC.LineSeries, { color: "#fb923c", lineWidth: 1.3, priceLineVisible: false, lastValueVisible: false }, nextPaneIdx);
      macdLineSeries.createPriceLine({
        price: 0,
        color: "rgba(148, 163, 184, 0.35)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dotted,
        axisLabelVisible: false,
        title: "",
      });
      nextPaneIdx += 1;
      stretchFactors.push(1.0);
    } else {
      macdHistSeries = null;
      macdLineSeries = null;
      macdSignalSeries = null;
    }

    if (state.chartSubpanes.adxAtr) {
      adxSeries = priceChart.addSeries(
        LWC.LineSeries,
        {
          color: "#a78bfa",
          lineWidth: 1.6,
          priceLineVisible: false,
          priceScaleId: "left",
        },
        nextPaneIdx
      );
      adxSeries.createPriceLine({
        price: 25,
        color: "rgba(167, 139, 250, 0.45)",
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dashed,
        axisLabelVisible: true,
        title: "TREND 25",
      });
      atrSeries = priceChart.addSeries(
        LWC.LineSeries,
        {
          color: "#14b8a6",
          lineWidth: 1.3,
          lineStyle: LWC.LineStyle.Dashed,
          priceLineVisible: false,
          lastValueVisible: true,
          priceScaleId: "right",
        },
        nextPaneIdx
      );
      stretchFactors.push(0.95);
    } else {
      adxSeries = null;
      atrSeries = null;
    }

    if (typeof priceChart.panes === "function") {
      const panes = priceChart.panes();
      stretchFactors.forEach((factor, idx) => panes[idx]?.setStretchFactor?.(factor));
    }

    priceChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range) return;
      syncDateInputsFromLogicalRange(range);
      if (syncingRange || !equityChart) return;
      syncingRange = true;
      equityChart.timeScale().setVisibleLogicalRange(range);
      syncingRange = false;
    });

    priceChart.subscribeCrosshairMove((param) => {
      if (!state.backtestResult || syncingCrosshair) return;
      syncingCrosshair = true;
      try {
        if (param?.time) {
          const ts = Number(param.time);
          renderPriceInspector(ts);
          renderEquityInspector(ts);
          const eqPt = equityByTs.get(ts);
          if (eqPt && equityChart && stratEqSeries && typeof equityChart.setCrosshairPosition === "function") {
            equityChart.setCrosshairPosition(eqPt.equity, ts, stratEqSeries);
          }
        } else {
          const candles = state.backtestResult.candles;
          if (candles?.length) {
            const lastTs = candles[candles.length - 1].timestamp;
            renderPriceInspector(lastTs);
            renderEquityInspector(lastTs);
          }
          equityChart?.clearCrosshairPosition?.();
        }
      } finally {
        syncingCrosshair = false;
      }
    });

    if (state.backtestResult) {
      populateMasterPriceData(state.backtestResult, preserveLogicalRange);
    }
  }

  function initCharts(onResetZoom) {
    const LWC = getLwc();
    buildMasterPriceChart(null);

    const eqEl = $("tv-equity-chart");
    equityChart = LWC.createChart(eqEl, tvThemeOptions(true));
    stratEqSeries = equityChart.addSeries(
      LWC.AreaSeries,
      { lineColor: posHex(), topColor: posAlpha(0.24), bottomColor: posAlpha(0.01), lineWidth: 2 },
      0
    );
    benchEqSeries = equityChart.addSeries(
      LWC.LineSeries,
      { color: "#94a3b8", lineWidth: 1.5, lineStyle: LWC.LineStyle.Dashed, priceLineVisible: false },
      0
    );
    drawdownSeries = equityChart.addSeries(
      LWC.AreaSeries,
      { lineColor: negHex(), topColor: negAlpha(0.04), bottomColor: negAlpha(0.32), lineWidth: 1.6, invertFilledArea: true },
      1
    );
    rollingSharpeSeries = equityChart.addSeries(
      LWC.BaselineSeries,
      {
        baseValue: { type: "price", price: 0 },
        topLineColor: "#38bdf8",
        topFillColor1: "rgba(56, 189, 248, 0.22)",
        topFillColor2: "rgba(56, 189, 248, 0.02)",
        bottomLineColor: "#fb923c",
        bottomFillColor1: "rgba(251, 146, 60, 0.02)",
        bottomFillColor2: "rgba(251, 146, 60, 0.22)",
        lineWidth: 1.5,
      },
      2
    );
    if (typeof equityChart.panes === "function") {
      const panes = equityChart.panes();
      panes[0]?.setStretchFactor?.(2.4);
      panes[1]?.setStretchFactor?.(1.0);
      panes[2]?.setStretchFactor?.(1.0);
    }

    equityChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || syncingRange || !priceChart) return;
      syncingRange = true;
      priceChart.timeScale().setVisibleLogicalRange(range);
      syncingRange = false;
    });

    equityChart.subscribeCrosshairMove((param) => {
      if (!state.backtestResult || syncingCrosshair) return;
      syncingCrosshair = true;
      try {
        if (param?.time) {
          const ts = Number(param.time);
          renderEquityInspector(ts);
          renderPriceInspector(ts);
          const bar = candleByTs.get(ts);
          if (bar && priceChart && candleSeries && typeof priceChart.setCrosshairPosition === "function") {
            priceChart.setCrosshairPosition(bar.close, ts, candleSeries);
          }
        } else {
          priceChart?.clearCrosshairPosition?.();
        }
      } finally {
        syncingCrosshair = false;
      }
    });

    detachPriceGestures = attachRubberBandDragZoom({
      wrapEl: $("price-chart-wrap"),
      marqueeEl: $("price-zoom-marquee"),
      badgeEl: $("price-zoom-badge"),
      getChart: () => priceChart,
      getCandles: () => state.backtestResult?.candles,
      onResetZoom,
      onManualZoom: clearPresetHighlight,
    });

    detachEqPinch = attachTwoFingerPinchZoom(
      eqEl,
      () => equityChart,
      () => state.backtestResult?.equity_curve?.length || 0,
      clearPresetHighlight
    );
  }

  function populateEquityData(res) {
    if (!equityChart || !res) return;
    const LWC = getLwc();
    stratEqSeries.applyOptions({ lineColor: posHex(), topColor: posAlpha(0.24), bottomColor: posAlpha(0.01) });
    drawdownSeries.applyOptions({ lineColor: negHex(), topColor: negAlpha(0.04), bottomColor: negAlpha(0.32) });
    stratEqSeries.setData(res.equity_curve.map((e) => ({ time: e.timestamp, value: e.equity })));
    benchEqSeries.setData(res.equity_curve.map((e) => ({ time: e.timestamp, value: e.benchmark_equity })));
    drawdownSeries.setData(res.equity_curve.map((e) => ({ time: e.timestamp, value: -e.drawdown_pct })));
    rollingSharpeSeries.setData(
      (res.rolling_metrics || [])
        .filter((r) => r.rolling_sharpe != null)
        .map((r) => ({ time: r.timestamp, value: r.rolling_sharpe }))
    );
    equityChart.priceScale("right").applyOptions({
      mode: state.equityLogScale ? LWC.PriceScaleMode.Logarithmic : LWC.PriceScaleMode.Normal,
    });
    equityChart.applyOptions({
      timeScale: { timeVisible: state.timeframe !== "1d" && state.timeframe !== "1w" },
    });
    equityChart.timeScale().fitContent();
    if (res.equity_curve?.length) {
      renderEquityInspector(res.equity_curve[res.equity_curve.length - 1].timestamp);
    }
  }

  function applyOverlayVisibilities() {
    fastEmaSeries?.applyOptions({ visible: state.chartLayers.emaFast });
    slowEmaSeries?.applyOptions({ visible: state.chartLayers.emaSlow });
    smaRegimeSeries?.applyOptions({ visible: state.chartLayers.smaRegime });
    bbUpperSeries?.applyOptions({ visible: state.chartLayers.bollinger });
    bbLowerSeries?.applyOptions({ visible: state.chartLayers.bollinger });
    donchianUpperSeries?.applyOptions({ visible: state.chartLayers.donchian });
    donchianLowerSeries?.applyOptions({ visible: state.chartLayers.donchian });
    if (state.backtestResult) updatePriceMarkers(state.backtestResult);
  }

  function setDragMode(mode) {
    priceChart?.applyOptions({
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: mode === "pan",
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
    });
  }

  function setEquityLogScale(isLog) {
    const LWC = getLwc();
    equityChart?.priceScale("right").applyOptions({
      mode: isLog ? LWC.PriceScaleMode.Logarithmic : LWC.PriceScaleMode.Normal,
    });
  }

  function applyThemeToCharts() {
    priceChart?.applyOptions(
      tvThemeOptions(state.chartDragMode === "pan", {
        leftPriceScaleVisible: Boolean(state.chartSubpanes.adxAtr),
      })
    );
    equityChart?.applyOptions(tvThemeOptions(true));
  }

  function resize() {
    for (const [ch, el] of [
      [priceChart, $("tv-price-chart")],
      [equityChart, $("tv-equity-chart")],
    ]) {
      if (ch && el && el.clientWidth > 0 && el.clientHeight > 0) {
        ch.resize(el.clientWidth, el.clientHeight);
      }
    }
  }

  function applyHorizonPreset(code) {
    const candles = state.backtestResult?.candles;
    if (!priceChart || !candles?.length) return;
    if (code === "ALL" || code === "MAX") {
      priceChart.timeScale().fitContent();
      equityChart?.timeScale().fitContent();
      return;
    }
    const lastTs = candles[candles.length - 1].timestamp;
    const lastDate = new Date(lastTs * 1000);
    let cutoffSec = candles[0].timestamp;
    if (code === "1M") cutoffSec = lastTs - 31 * 86400;
    else if (code === "3M") cutoffSec = lastTs - 92 * 86400;
    else if (code === "6M") cutoffSec = lastTs - 183 * 86400;
    else if (code === "1Y") cutoffSec = lastTs - 366 * 86400;
    else if (code === "3Y") cutoffSec = lastTs - 1096 * 86400;
    else if (code === "5Y") cutoffSec = lastTs - 1827 * 86400;
    else if (code === "10Y") cutoffSec = lastTs - 3653 * 86400;
    else if (code === "YTD") cutoffSec = Math.floor(Date.UTC(lastDate.getUTCFullYear(), 0, 1) / 1000);

    let startIdx = candles.findIndex((c) => c.timestamp >= cutoffSec);
    if (startIdx < 0) startIdx = 0;
    priceChart.timeScale().setVisibleLogicalRange({ from: Math.max(0, startIdx - 1), to: candles.length + 1 });
  }

  function applyExactDateWindow(fromStr, toStr) {
    const candles = state.backtestResult?.candles;
    if (!priceChart || !candles?.length || (!fromStr && !toStr)) return;
    const fromSec = fromStr ? Math.floor(new Date(`${fromStr}T00:00:00Z`).getTime() / 1000) : candles[0].timestamp;
    const toSec = toStr ? Math.floor(new Date(`${toStr}T23:59:59Z`).getTime() / 1000) : candles[candles.length - 1].timestamp;
    const lo = Math.min(fromSec, toSec);
    const hi = Math.max(fromSec, toSec);
    let startIdx = candles.findIndex((c) => c.timestamp >= lo);
    if (startIdx < 0) startIdx = 0;
    let endIdx = candles.length - 1;
    for (let i = candles.length - 1; i >= 0; i--) {
      if (candles[i].timestamp <= hi) {
        endIdx = i;
        break;
      }
    }
    if (endIdx <= startIdx) endIdx = Math.min(candles.length - 1, startIdx + 8);
    clearPresetHighlight();
    priceChart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, startIdx - 1),
      to: Math.min(candles.length + 1, endIdx + 1),
    });
    renderPriceInspector(candles[endIdx].timestamp);
  }

  function zoom(scaleFactor) {
    const candles = state.backtestResult?.candles;
    if (!priceChart || !candles || candles.length < 5) return;
    const ts = priceChart.timeScale();
    const cur = ts.getVisibleLogicalRange() || { from: 0, to: candles.length - 1 };
    const span = Math.min(candles.length * 1.12, Math.max(6, (cur.to - cur.from) * scaleFactor));
    const center = (cur.from + cur.to) / 2;
    const nextFrom = Math.max(-2, center - span / 2);
    clearPresetHighlight();
    ts.setVisibleLogicalRange({ from: nextFrom, to: Math.min(candles.length + 3, nextFrom + span) });
  }

  function pan(direction) {
    const candles = state.backtestResult?.candles;
    if (!priceChart || !candles || candles.length < 5) return;
    const ts = priceChart.timeScale();
    const cur = ts.getVisibleLogicalRange() || { from: 0, to: candles.length - 1 };
    const span = Math.max(6, cur.to - cur.from);
    const delta = span * 0.28 * direction;
    let nextFrom = cur.from + delta;
    let nextTo = cur.to + delta;
    if (nextFrom < -2) {
      nextFrom = -2;
      nextTo = nextFrom + span;
    }
    if (nextTo > candles.length + 2) {
      nextTo = candles.length + 2;
      nextFrom = nextTo - span;
    }
    clearPresetHighlight();
    ts.setVisibleLogicalRange({ from: nextFrom, to: nextTo });
  }

  function zoomToTrade(trade) {
    const candles = state.backtestResult?.candles;
    if (!candles || !priceChart || !trade) return;
    const entryIdx = candles.findIndex((c) => c.timestamp >= trade.entry_time);
    const exitIdx = candles.findIndex((c) => c.timestamp >= trade.exit_time);
    if (entryIdx < 0) return;
    clearPresetHighlight();
    priceChart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, entryIdx - 16),
      to: Math.min(candles.length + 1, (exitIdx >= entryIdx ? exitIdx : entryIdx + 10) + 16),
    });
    renderPriceInspector(candles[entryIdx].timestamp);
  }

  function rebuildSubpanes() {
    const savedRange = priceChart?.timeScale().getVisibleLogicalRange();
    buildMasterPriceChart(savedRange);
  }

  function destroy() {
    if (detachPriceGestures) detachPriceGestures();
    if (detachEqPinch) detachEqPinch();
    if (priceChart) {
      priceChart.remove();
      priceChart = null;
    }
    if (equityChart) {
      equityChart.remove();
      equityChart = null;
    }
  }

  return {
    initCharts,
    populateMasterPriceData,
    populateEquityData,
    applyOverlayVisibilities,
    rebuildSubpanes,
    setDragMode,
    setEquityLogScale,
    applyThemeToCharts,
    applyHorizonPreset,
    applyExactDateWindow,
    zoom,
    pan,
    zoomToTrade,
    resize,
    destroy,
  };
}
