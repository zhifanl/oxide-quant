import { state } from "../store.js";
import { fmtIsoDate } from "../utils/format.js";

function coordToLogicalSafe(chart, xPx, plotWidth) {
  const ts = chart.timeScale();
  if (typeof ts.coordinateToLogical === "function") {
    const logical = ts.coordinateToLogical(xPx);
    if (logical != null && Number.isFinite(logical)) return logical;
  }
  const vr = ts.getVisibleLogicalRange();
  if (!vr) return 0;
  const ratio = Math.max(0, Math.min(1, xPx / Math.max(1, plotWidth)));
  return vr.from + ratio * (vr.to - vr.from);
}

export function attachTwoFingerPinchZoom(el, getChart, getBarCount, onManualZoom = null) {
  if (!el) return () => {};
  let pinchStartDist = 0;
  let pinchStartRange = null;
  let pinchAnchorLogical = 0;

  const onTouchStart = (e) => {
    if (e.touches.length !== 2) return;
    const chart = getChart();
    const total = getBarCount();
    if (!chart || total < 5) return;
    const vr = chart.timeScale().getVisibleLogicalRange();
    if (!vr) return;

    e.preventDefault();
    const [t0, t1] = e.touches;
    pinchStartDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    pinchStartRange = { from: vr.from, to: vr.to };
    const rect = el.getBoundingClientRect();
    const plotW = Math.max(80, rect.width - 68);
    const midX = Math.max(0, Math.min(plotW, (t0.clientX + t1.clientX) / 2 - rect.left));
    pinchAnchorLogical = vr.from + (midX / plotW) * (vr.to - vr.from);
  };

  const onTouchMove = (e) => {
    if (e.touches.length !== 2 || !pinchStartRange || pinchStartDist < 8) return;
    const chart = getChart();
    const total = getBarCount();
    if (!chart || total < 5) return;

    e.preventDefault();
    const [t0, t1] = e.touches;
    const curDist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
    const scale = pinchStartDist / curDist;
    const baseSpan = Math.max(5, pinchStartRange.to - pinchStartRange.from);
    const nextSpan = Math.max(6, Math.min(total * 1.12, baseSpan * scale));

    const rect = el.getBoundingClientRect();
    const plotW = Math.max(80, rect.width - 68);
    const midX = Math.max(0, Math.min(plotW, (t0.clientX + t1.clientX) / 2 - rect.left));
    const curRatio = midX / plotW;

    const nextFrom = Math.max(-2, pinchAnchorLogical - curRatio * nextSpan);
    const nextTo = Math.min(total + 3, nextFrom + nextSpan);
    if (onManualZoom) onManualZoom();
    chart.timeScale().setVisibleLogicalRange({ from: nextFrom, to: nextTo });
  };

  const endPinch = () => {
    pinchStartDist = 0;
    pinchStartRange = null;
  };

  el.addEventListener("touchstart", onTouchStart, { passive: false });
  el.addEventListener("touchmove", onTouchMove, { passive: false });
  el.addEventListener("touchend", endPinch);
  el.addEventListener("touchcancel", endPinch);

  return () => {
    el.removeEventListener("touchstart", onTouchStart);
    el.removeEventListener("touchmove", onTouchMove);
    el.removeEventListener("touchend", endPinch);
    el.removeEventListener("touchcancel", endPinch);
  };
}

export function attachRubberBandDragZoom({
  wrapEl,
  marqueeEl,
  badgeEl,
  getChart,
  getCandles,
  isZoomMode = null,
  onResetZoom,
  onManualZoom,
  onZoomApplied,
}) {
  if (!wrapEl) return () => {};
  const notifyManualZoom = onManualZoom || onZoomApplied || null;
  const checkZoomMode =
    typeof isZoomMode === "function"
      ? isZoomMode
      : () => state.chartDragMode === "zoom";

  const detachPinch = attachTwoFingerPinchZoom(
    wrapEl,
    getChart,
    () => getCandles()?.length || 0,
    notifyManualZoom
  );

  let draggingZoom = false;
  let shiftPanActive = false;
  let startX = 0;
  let panStartRange = null;
  let plotWidth = 1;

  const onMouseDown = (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    const chart = getChart();
    const candles = getCandles();
    if (!chart || !candles || candles.length < 5) return;

    const rect = wrapEl.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const relY = e.clientY - rect.top;
    plotWidth = Math.max(80, rect.width - 70);
    if (relX > plotWidth || relY > rect.height - 30) return;

    const zoomDefault = checkZoomMode();
    const wantZoom = zoomDefault ? !e.shiftKey : e.shiftKey;
    if (wantZoom) {
      draggingZoom = true;
      startX = Math.max(0, Math.min(plotWidth, relX));
    } else if (zoomDefault && e.shiftKey) {
      shiftPanActive = true;
      startX = relX;
      panStartRange = chart.timeScale().getVisibleLogicalRange();
    }
  };

  const onMouseMove = (e) => {
    const chart = getChart();
    const candles = getCandles();
    if (!chart || !candles || candles.length < 5) return;

    if (shiftPanActive && panStartRange) {
      const rect = wrapEl.getBoundingClientRect();
      const dx = e.clientX - rect.left - startX;
      const span = panStartRange.to - panStartRange.from;
      const shiftBars = (dx / Math.max(80, plotWidth)) * span;
      if (notifyManualZoom) notifyManualZoom();
      chart.timeScale().setVisibleLogicalRange({
        from: panStartRange.from - shiftBars,
        to: panStartRange.to - shiftBars,
      });
      return;
    }

    if (!draggingZoom) return;
    const rect = wrapEl.getBoundingClientRect();
    const curX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
    if (Math.abs(curX - startX) < 6) {
      marqueeEl.hidden = true;
      return;
    }

    const leftPx = Math.min(startX, curX);
    const rightPx = Math.max(startX, curX);
    marqueeEl.hidden = false;
    marqueeEl.style.left = `${leftPx}px`;
    marqueeEl.style.width = `${rightPx - leftPx}px`;

    const l0 = Math.max(0, Math.min(candles.length - 1, Math.floor(coordToLogicalSafe(chart, leftPx, plotWidth))));
    const l1 = Math.max(0, Math.min(candles.length - 1, Math.ceil(coordToLogicalSafe(chart, rightPx, plotWidth))));
    badgeEl.textContent = `${fmtIsoDate(candles[l0].timestamp)} -> ${fmtIsoDate(
      candles[l1].timestamp
    )} · ${Math.max(1, l1 - l0 + 1)} bars`;
  };

  const onMouseUp = (e) => {
    if (shiftPanActive) {
      shiftPanActive = false;
      panStartRange = null;
      return;
    }
    if (!draggingZoom) return;
    draggingZoom = false;
    marqueeEl.hidden = true;

    const chart = getChart();
    const candles = getCandles();
    if (!chart || !candles || candles.length < 5) return;

    const rect = wrapEl.getBoundingClientRect();
    const endX = Math.max(0, Math.min(plotWidth, e.clientX - rect.left));
    if (Math.abs(endX - startX) < 10) return;

    const leftPx = Math.min(startX, endX);
    const rightPx = Math.max(startX, endX);
    let fromLog = coordToLogicalSafe(chart, leftPx, plotWidth);
    let toLog = coordToLogicalSafe(chart, rightPx, plotWidth);
    if (toLog - fromLog < 5) {
      const mid = (fromLog + toLog) / 2;
      fromLog = mid - 2.5;
      toLog = mid + 2.5;
    }
    if (notifyManualZoom) notifyManualZoom();
    chart.timeScale().setVisibleLogicalRange({
      from: Math.max(-1, fromLog - 0.5),
      to: Math.min(candles.length + 1, toLog + 0.5),
    });
  };

  const onDblClick = (e) => {
    if (e.target.closest("button")) return;
    const rect = wrapEl.getBoundingClientRect();
    if (e.clientX - rect.left > rect.width - 70 || e.clientY - rect.top > rect.height - 30) return;
    if (onResetZoom) onResetZoom();
  };

  wrapEl.addEventListener("mousedown", onMouseDown);
  wrapEl.addEventListener("dblclick", onDblClick);
  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", onMouseUp);

  return () => {
    detachPinch();
    wrapEl.removeEventListener("mousedown", onMouseDown);
    wrapEl.removeEventListener("dblclick", onDblClick);
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);
  };
}
