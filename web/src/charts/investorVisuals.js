import { getLwc, tvThemeOptions } from "./theme.js";
import { negHex, posHex } from "../utils/format.js";

function fmtCompactAxis(v, isPct = false, isEps = false) {
  if (v == null || !Number.isFinite(v)) return "—";
  if (isPct) return `${v.toFixed(0)}%`;
  if (isEps) return `$${v.toFixed(2)}`;
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(1)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(0)}M`;
  return `${sign}$${abs.toFixed(0)}`;
}

export const XBRL_CHART_GROUPS = {
  rev_ni: {
    label: "Revenue & Net Income",
    isPct: false,
    isEps: false,
    series: [
      { key: "revenue", label: "Revenue", color: "#60a5fa" },
      { key: "net_income", label: "Net Income", color: "#22c55e" },
    ],
  },
  cashflow: {
    label: "Operating & Free Cash Flow",
    isPct: false,
    isEps: false,
    series: [
      { key: "operating_cash_flow", label: "Operating Cash Flow", color: "#38bdf8" },
      { key: "free_cash_flow", label: "Free Cash Flow", color: "#22c55e" },
    ],
  },
  margins: {
    label: "Margins % (Gross / Op / Net / FCF)",
    isPct: true,
    isEps: false,
    series: [
      { key: "gross_margin_pct", label: "Gross Margin %", color: "#60a5fa" },
      { key: "operating_margin_pct", label: "Operating Margin %", color: "#a78bfa" },
      { key: "net_margin_pct", label: "Net Margin %", color: "#22c55e" },
      { key: "fcf_margin_pct", label: "FCF Margin %", color: "#f59e0b" },
    ],
  },
  eps: {
    label: "Diluted EPS ($)",
    isPct: false,
    isEps: true,
    series: [{ key: "eps_diluted", label: "Diluted EPS", color: "#38bdf8" }],
  },
  balance: {
    label: "Cash vs. Total Debt",
    isPct: false,
    isEps: false,
    series: [
      { key: "cash", label: "Cash & Equivalents", color: "#22c55e" },
      { key: "total_debt", label: "Total Debt", color: "#f59e0b" },
    ],
  },
  capital: {
    label: "Buybacks, Dividends & SBC",
    isPct: false,
    isEps: false,
    series: [
      { key: "buybacks", label: "Share Buybacks", color: "#60a5fa" },
      { key: "dividends_paid", label: "Dividends Paid", color: "#22c55e" },
      { key: "sbc", label: "Stock-Based Comp", color: "#f43f5e" },
    ],
  },
};

export function drawFinancialBarChart(
  canvas,
  periods,
  groupKey = "rev_ni",
  hoverIdx = -1,
  showYoyLine = true
) {
  if (!canvas) return [];
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 250;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const spec = XBRL_CHART_GROUPS[groupKey] || XBRL_CHART_GROUPS.rev_ni;
  const rows = Array.isArray(periods) ? periods : [];
  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  const textMuted = isLight ? "#475569" : "#94a3b8";
  const gridColor = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(148, 163, 184, 0.12)";
  const hoverBg = isLight ? "rgba(37, 99, 235, 0.08)" : "rgba(122, 167, 247, 0.10)";

  if (!rows.length) {
    ctx.fillStyle = textMuted;
    ctx.font = "12px 'Plus Jakarta Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No SEC EDGAR XBRL series available for this metric.", w / 2, h / 2);
    return [];
  }

  // Primary metric key eligible for YoY % growth trend line overlay
  const yoyKey =
    showYoyLine && !spec.isPct
      ? groupKey === "rev_ni"
        ? "revenue"
        : groupKey === "cashflow"
        ? "free_cash_flow"
        : groupKey === "eps"
        ? "eps_diluted"
        : null
      : null;

  const yoyPts = [];
  if (yoyKey && rows.length >= 2) {
    for (let i = 0; i < rows.length; i++) {
      if (i === 0) {
        yoyPts.push(null);
        continue;
      }
      const cur = Number(rows[i]?.[yoyKey]);
      const prev = Number(rows[i - 1]?.[yoyKey]);
      if (Number.isFinite(cur) && Number.isFinite(prev) && Math.abs(prev) > 1e-6 && prev > 0) {
        const g = Math.max(-80, Math.min(160, ((cur - prev) / prev) * 100));
        yoyPts.push(g);
      } else {
        yoyPts.push(null);
      }
    }
  }
  const validYoy = yoyPts.filter((v) => v != null);
  const hasYoy = validYoy.length >= 2;

  let minV = 0;
  let maxV = 0;
  for (const r of rows) {
    for (const s of spec.series) {
      const v = Number(r?.[s.key]);
      if (Number.isFinite(v)) {
        if (v > maxV) maxV = v;
        if (v < minV) minV = v;
      }
    }
  }
  if (maxV === 0 && minV === 0) maxV = 1;
  const padTop = 18;
  const padBot = 30;
  const padLeft = 58;
  const padRight = hasYoy ? 46 : 14;
  const plotW = Math.max(60, w - padLeft - padRight);
  const plotH = Math.max(60, h - padTop - padBot);

  const rangeSpan = maxV - minV || 1;
  const topVal = maxV + rangeSpan * 0.08;
  const botVal = minV < 0 ? minV - rangeSpan * 0.08 : 0;
  const span = topVal - botVal || 1;
  const yOf = (val) => padTop + ((topVal - val) / span) * plotH;
  const zeroY = yOf(0);

  // Horizontal grid lines
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  ctx.font = "10.5px 'IBM Plex Mono', monospace";
  ctx.fillStyle = textMuted;
  ctx.textAlign = "right";
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const val = botVal + (span * i) / ticks;
    const y = yOf(val);
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();
    ctx.fillText(fmtCompactAxis(val, spec.isPct, spec.isEps), padLeft - 6, y + 3.5);
  }

  const slotW = plotW / rows.length;
  const groupPad = Math.max(3, slotW * 0.14);
  const innerW = Math.max(4, slotW - groupPad * 2);
  const nSer = spec.series.length;
  const barGap = nSer > 1 ? 2 : 0;
  const barW = Math.max(2, (innerW - barGap * (nSer - 1)) / nSer);
  const hitZones = [];

  rows.forEach((r, idx) => {
    const x0 = padLeft + idx * slotW;
    hitZones.push({ idx, xStart: x0, xEnd: x0 + slotW, row: r });

    if (idx === hoverIdx) {
      ctx.fillStyle = hoverBg;
      ctx.fillRect(x0 + 1, padTop, slotW - 2, plotH);
    }

    spec.series.forEach((s, sIdx) => {
      const val = Number(r?.[s.key]);
      if (!Number.isFinite(val)) return;
      const bx = x0 + groupPad + sIdx * (barW + barGap);
      const yVal = yOf(val);
      const by = Math.min(yVal, zeroY);
      const bh = Math.max(1.5, Math.abs(zeroY - yVal));
      ctx.fillStyle = val < 0 && s.key !== "total_debt" ? negHex() : s.color;
      ctx.fillRect(bx, by, barW, bh);
    });

    // X-axis labels (thin out neatly when 18–24 periods)
    const step = rows.length > 16 ? 2 : 1;
    if (idx % step === 0 || idx === rows.length - 1) {
      ctx.fillStyle = idx === hoverIdx ? (isLight ? "#0f172a" : "#f8fafc") : textMuted;
      ctx.textAlign = "center";
      ctx.font = "10px 'IBM Plex Mono', monospace";
      const lbl = String(r.period || "").length > 7 ? String(r.period).slice(0, 7) : String(r.period || "");
      ctx.fillText(lbl, x0 + slotW / 2, h - 10);
    }
  });

  // Zero baseline
  if (minV < 0) {
    ctx.strokeStyle = isLight ? "rgba(15,23,42,0.28)" : "rgba(226,232,240,0.28)";
    ctx.beginPath();
    ctx.moveTo(padLeft, zeroY);
    ctx.lineTo(w - padRight, zeroY);
    ctx.stroke();
  }

  // Secondary Right-Axis YoY Growth % Dashed Trend Line
  if (hasYoy) {
    const yoyMin = Math.min(0, ...validYoy) - 6;
    const yoyMax = Math.max(15, ...validYoy) + 6;
    const yoySpan = Math.max(10, yoyMax - yoyMin);
    const yG = (g) => padTop + ((yoyMax - g) / yoySpan) * plotH;
    const lineColor = isLight ? "#d97706" : "#fbbf24";

    ctx.save();
    ctx.font = "10px 'IBM Plex Mono', monospace";
    ctx.fillStyle = lineColor;
    ctx.textAlign = "left";
    for (let i = 0; i <= 3; i++) {
      const gv = yoyMin + (yoySpan * i) / 3;
      ctx.fillText(`${gv >= 0 ? "+" : ""}${gv.toFixed(0)}%`, w - padRight + 5, yG(gv) + 3.5);
    }

    ctx.strokeStyle = lineColor;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    let started = false;
    yoyPts.forEach((g, idx) => {
      if (g == null) {
        started = false;
        return;
      }
      const cx = padLeft + idx * slotW + slotW / 2;
      const cy = yG(g);
      if (!started) {
        ctx.moveTo(cx, cy);
        started = true;
      } else {
        ctx.lineTo(cx, cy);
      }
    });
    ctx.stroke();
    ctx.setLineDash([]);

    yoyPts.forEach((g, idx) => {
      if (g == null) return;
      const cx = padLeft + idx * slotW + slotW / 2;
      const cy = yG(g);
      ctx.beginPath();
      ctx.arc(cx, cy, idx === hoverIdx ? 4 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = lineColor;
      ctx.fill();
    });
    ctx.restore();
  }

  return hitZones;
}

function percentile(sortedArr, p) {
  if (!sortedArr.length) return null;
  const idx = (p / 100) * (sortedArr.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedArr[lo];
  return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (idx - lo);
}

/**
 * Computes exact Historical P/E, P/S, or P/FCF Valuation Bands from multi-decade adjusted daily
 * candles and SEC EDGAR XBRL GAAP Diluted EPS / Revenue / Free Cash Flow per Share.
 */
export function computeHistoricalValuationBands(candles, xbrlPayload, metric = "pe") {
  const annual = Array.isArray(xbrlPayload?.annual) ? xbrlPayload.annual : [];
  if (!candles?.length || annual.length < 3) return null;

  // Build sorted annual fundamental anchor points: { ts, perShare }
  const anchors = [];
  for (const row of annual) {
    const yr = Number(String(row.period || "").slice(0, 4));
    if (!Number.isFinite(yr) || yr < 1995) continue;
    // Anchor fiscal year near year-end (Oct 15 proxy if exact month unavailable)
    const ts = Math.floor(Date.UTC(yr, 9, 15) / 1000);
    let perShare = null;
    if (metric === "pe") {
      if (row.eps_diluted != null && Number(row.eps_diluted) > 0.05) {
        perShare = Number(row.eps_diluted);
      } else if (
        row.net_income != null &&
        row.shares_diluted != null &&
        Number(row.net_income) > 0 &&
        Number(row.shares_diluted) > 0
      ) {
        perShare = Number(row.net_income) / Number(row.shares_diluted);
      }
    } else if (metric === "pfcf") {
      if (
        row.free_cash_flow != null &&
        row.shares_diluted != null &&
        Number(row.free_cash_flow) > 0 &&
        Number(row.shares_diluted) > 0
      ) {
        perShare = Number(row.free_cash_flow) / Number(row.shares_diluted);
      }
    } else {
      if (
        row.revenue != null &&
        row.shares_diluted != null &&
        Number(row.revenue) > 0 &&
        Number(row.shares_diluted) > 0
      ) {
        perShare = Number(row.revenue) / Number(row.shares_diluted);
      }
    }
    if (perShare != null && Number.isFinite(perShare) && perShare > 0) {
      anchors.push({ yr, ts, perShare });
    }
  }
  anchors.sort((a, b) => a.ts - b.ts);
  if (anchors.length < 3) return null;

  // Sample weekly candles (every 5th daily bar + last bar) within [firstAnchor - 180d, latest]
  const minTs = anchors[0].ts - 180 * 86_400;
  const sampled = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (c.timestamp < minTs) continue;
    if (i % 5 === 0 || i === candles.length - 1) sampled.push(c);
  }
  if (sampled.length < 20) return null;

  const interpPerShare = (ts) => {
    if (ts <= anchors[0].ts) return anchors[0].perShare;
    if (ts >= anchors[anchors.length - 1].ts) return anchors[anchors.length - 1].perShare;
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (ts >= a.ts && ts <= b.ts) {
        const t = (ts - a.ts) / Math.max(1, b.ts - a.ts);
        return a.perShare + (b.perShare - a.perShare) * t;
      }
    }
    return anchors[anchors.length - 1].perShare;
  };

  const maxCap = metric === "pe" ? 140 : metric === "pfcf" ? 160 : 50;
  const minFloor = metric === "pe" ? 2.5 : metric === "pfcf" ? 2.0 : 0.15;
  const validMultiples = [];
  const aligned = [];

  for (const c of sampled) {
    const ps = interpPerShare(c.timestamp);
    if (!(ps > 0) || !(c.close > 0)) continue;
    const mult = c.close / ps;
    if (mult >= minFloor && mult <= maxCap) {
      validMultiples.push(mult);
    }
    aligned.push({ time: c.timestamp, price: c.close, perShare: ps, multiple: Math.min(maxCap, mult) });
  }
  if (validMultiples.length < 15) return null;

  const sortedM = [...validMultiples].sort((a, b) => a - b);
  const lowM = percentile(sortedM, 15);
  const medM = percentile(sortedM, 50);
  const highM = percentile(sortedM, 85);
  const currentM = aligned[aligned.length - 1].multiple;
  const belowCount = sortedM.filter((m) => m <= currentM).length;
  const pctRank = (belowCount / sortedM.length) * 100;

  return {
    metric,
    stats: {
      currentMultiple: currentM,
      lowMultiple: lowM,
      medianMultiple: medM,
      highMultiple: highM,
      percentileRank: pctRank,
      yearsCovered: anchors.length,
    },
    priceSeries: aligned.map((p) => ({ time: p.time, value: p.price })),
    lowBandSeries: aligned.map((p) => ({ time: p.time, value: p.perShare * lowM })),
    medianBandSeries: aligned.map((p) => ({ time: p.time, value: p.perShare * medM })),
    highBandSeries: aligned.map((p) => ({ time: p.time, value: p.perShare * highM })),
    ratioSeries: aligned.map((p) => ({ time: p.time, value: p.multiple })),
  };
}

export function renderValuationBandsChart(containerEl, bandData, displayMode = "bands") {
  if (!containerEl || !bandData) return null;
  const LWC = getLwc();
  containerEl.innerHTML = "";
  const chart = LWC.createChart(containerEl, tvThemeOptions(true, { timeVisible: false }));

  if (displayMode === "ratio") {
    const ratioSer = chart.addSeries(LWC.AreaSeries, {
      lineColor: "#7aa7f7",
      topColor: "rgba(122, 167, 247, 0.28)",
      bottomColor: "rgba(122, 167, 247, 0.02)",
      lineWidth: 2,
    });
    ratioSer.setData(bandData.ratioSeries);
    ratioSer.createPriceLine({
      price: bandData.stats.medianMultiple,
      color: "#38bdf8",
      lineWidth: 1.5,
      lineStyle: LWC.LineStyle.Dashed,
      axisLabelVisible: true,
      title: `Median ${bandData.stats.medianMultiple.toFixed(1)}x`,
    });
    ratioSer.createPriceLine({
      price: bandData.stats.lowMultiple,
      color: posHex(),
      lineWidth: 1,
      lineStyle: LWC.LineStyle.Dotted,
      axisLabelVisible: true,
      title: `15th ${bandData.stats.lowMultiple.toFixed(1)}x`,
    });
    ratioSer.createPriceLine({
      price: bandData.stats.highMultiple,
      color: negHex(),
      lineWidth: 1,
      lineStyle: LWC.LineStyle.Dotted,
      axisLabelVisible: true,
      title: `85th ${bandData.stats.highMultiple.toFixed(1)}x`,
    });
  } else {
    const hiSer = chart.addSeries(LWC.LineSeries, {
      color: negHex(),
      lineWidth: 1.4,
      lineStyle: LWC.LineStyle.Dashed,
      priceLineVisible: false,
      title: `Rich (${bandData.stats.highMultiple.toFixed(1)}x)`,
    });
    const medSer = chart.addSeries(LWC.LineSeries, {
      color: "#38bdf8",
      lineWidth: 1.6,
      lineStyle: LWC.LineStyle.Solid,
      priceLineVisible: false,
      title: `Median (${bandData.stats.medianMultiple.toFixed(1)}x)`,
    });
    const loSer = chart.addSeries(LWC.LineSeries, {
      color: posHex(),
      lineWidth: 1.4,
      lineStyle: LWC.LineStyle.Dashed,
      priceLineVisible: false,
      title: `Cheap (${bandData.stats.lowMultiple.toFixed(1)}x)`,
    });
    const pxSer = chart.addSeries(LWC.LineSeries, {
      color: document.documentElement.getAttribute("data-theme") === "light" ? "#0f172a" : "#f8fafc",
      lineWidth: 2.4,
      priceLineVisible: true,
      title: "Spot Price",
    });
    hiSer.setData(bandData.highBandSeries);
    medSer.setData(bandData.medianBandSeries);
    loSer.setData(bandData.lowBandSeries);
    pxSer.setData(bandData.priceSeries);
  }

  chart.timeScale().fitContent();
  return chart;
}

export function renderAnalystTargetConeChart(containerEl, analystData, spotPrice) {
  if (!containerEl || !analystData?.available) return null;
  const LWC = getLwc();
  containerEl.innerHTML = "";

  const histPts = (analystData.target_chart || [])
    .filter((p) => p.close != null && p.date)
    .map((p) => ({ time: p.date.slice(0, 10), value: Number(p.close) }))
    .sort((a, b) => a.time.localeCompare(b.time));

  if (!histPts.length) return null;

  const lastHist = histPts[histPts.length - 1];
  const anchorVal = Number(spotPrice || lastHist.value);
  const futureDateObj = new Date(Date.parse(lastHist.time) + 365 * 86_400_000);
  const futureDate = futureDateObj.toISOString().slice(0, 10);

  const chart = LWC.createChart(containerEl, tvThemeOptions(true, { timeVisible: false }));
  const histSer = chart.addSeries(LWC.LineSeries, {
    color: "#60a5fa",
    lineWidth: 2.4,
    title: "Historical Price",
  });
  histSer.setData(histPts);

  const pt = analystData.price_targets || {};
  const addTargetRay = (val, color, label, style) => {
    if (val == null || !Number.isFinite(Number(val))) return;
    const s = chart.addSeries(LWC.LineSeries, {
      color,
      lineWidth: 1.8,
      lineStyle: style,
      title: label,
    });
    s.setData([
      { time: lastHist.time, value: anchorVal },
      { time: futureDate, value: Number(val) },
    ]);
  };

  addTargetRay(pt.high, posHex(), `High $${Number(pt.high).toFixed(0)}`, LWC.LineStyle.Dashed);
  addTargetRay(pt.average, "#38bdf8", `Avg $${Number(pt.average).toFixed(0)}`, LWC.LineStyle.Solid);
  addTargetRay(pt.low, negHex(), `Low $${Number(pt.low).toFixed(0)}`, LWC.LineStyle.Dashed);

  chart.timeScale().fitContent();
  return chart;
}

/**
 * Draws a crisp Wall Street firm-by-firm target dispersion & revision chart comparing
 * each institutional desk's prior -> new price target against Spot Price and Street Average.
 */
export function drawAnalystDispersionChart(canvas, ratings, spotPrice, avgTarget) {
  if (!canvas) return;
  const valid = (Array.isArray(ratings) ? ratings : [])
    .filter((r) => r && r.pt_now != null && Number.isFinite(Number(r.pt_now)))
    .slice(0, 10);

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 720;
  const rowH = 26;
  const h = Math.max(160, Math.min(310, 44 + valid.length * rowH));
  canvas.style.height = `${h}px`;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  const textMain = isLight ? "#0f172a" : "#eef1f6";
  const textMuted = isLight ? "#475569" : "#94a3b8";
  const gridColor = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(148, 163, 184, 0.12)";

  if (!valid.length) {
    ctx.fillStyle = textMuted;
    ctx.font = "12px 'Plus Jakarta Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No individual Wall Street firm price targets reported yet.", w / 2, h / 2);
    return;
  }

  const vals = valid.flatMap((r) => [Number(r.pt_now), r.pt_old != null ? Number(r.pt_old) : null]).filter((v) => v != null && Number.isFinite(v));
  if (Number.isFinite(Number(spotPrice)) && Number(spotPrice) > 0) vals.push(Number(spotPrice));
  if (Number.isFinite(Number(avgTarget)) && Number(avgTarget) > 0) vals.push(Number(avgTarget));
  const minVal = Math.min(...vals) * 0.92;
  const maxVal = Math.max(...vals) * 1.08;
  const span = Math.max(1, maxVal - minVal);

  const padLeft = Math.min(165, Math.max(108, w * 0.23));
  const padRight = 56;
  const padTop = 24;
  const padBot = 20;
  const plotW = Math.max(80, w - padLeft - padRight);
  const xOf = (v) => padLeft + ((v - minVal) / span) * plotW;

  // Vertical price grid ticks
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  ctx.font = "10px 'IBM Plex Mono', monospace";
  ctx.fillStyle = textMuted;
  ctx.textAlign = "center";
  for (let i = 0; i <= 4; i++) {
    const pv = minVal + (span * i) / 4;
    const x = xOf(pv);
    ctx.beginPath();
    ctx.moveTo(x, padTop);
    ctx.lineTo(x, h - padBot);
    ctx.stroke();
    ctx.fillText(`$${pv.toFixed(0)}`, x, h - 5);
  }

  // Spot Price vertical reference line
  if (spotPrice > 0) {
    const sx = xOf(spotPrice);
    ctx.save();
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(sx, padTop - 4);
    ctx.lineTo(sx, h - padBot);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#f59e0b";
    ctx.font = "10px 'IBM Plex Mono', monospace";
    ctx.textAlign = "center";
    ctx.fillText(`Spot $${Number(spotPrice).toFixed(0)}`, sx, 13);
    ctx.restore();
  }

  // Street Avg vertical reference line
  if (avgTarget > 0) {
    const ax = xOf(avgTarget);
    ctx.save();
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ax, padTop - 4);
    ctx.lineTo(ax, h - padBot);
    ctx.stroke();
    ctx.fillStyle = "#38bdf8";
    ctx.font = "10px 'IBM Plex Mono', monospace";
    ctx.textAlign = "center";
    const avoidOverlap = spotPrice > 0 && Math.abs(xOf(spotPrice) - ax) < 62;
    ctx.fillText(`Avg $${Number(avgTarget).toFixed(0)}`, ax, avoidOverlap ? 23 : 13);
    ctx.restore();
  }

  // Draw each firm row
  valid.forEach((r, i) => {
    const cy = padTop + i * rowH + rowH / 2;
    const xNow = xOf(Number(r.pt_now));
    const isBull = /buy|outperform|overweight/i.test(r.rating_new || "");
    const isBear = /sell|underperform|underweight/i.test(r.rating_new || "");
    const dotCol = isBull ? posHex() : isBear ? negHex() : "#f59e0b";

    // Subtle horizontal track
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, cy);
    ctx.lineTo(w - padRight, cy);
    ctx.stroke();

    // Firm label
    ctx.fillStyle = textMain;
    ctx.font = "11px 'Plus Jakarta Sans', sans-serif";
    ctx.textAlign = "right";
    const firmTxt = String(r.firm || "").length > 18 ? `${String(r.firm).slice(0, 17)}…` : String(r.firm || "");
    ctx.fillText(firmTxt, padLeft - 10, cy + 4);

    // Revision bar if pt_old exists
    if (r.pt_old != null && Number.isFinite(Number(r.pt_old))) {
      const xOld = xOf(Number(r.pt_old));
      ctx.strokeStyle = Number(r.pt_now) >= Number(r.pt_old) ? posHex() : negHex();
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(xOld, cy);
      ctx.lineTo(xNow, cy);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(xOld, cy, 3, 0, Math.PI * 2);
      ctx.fillStyle = isLight ? "#94a3b8" : "#64748b";
      ctx.fill();
    }

    // Current target marker
    ctx.beginPath();
    ctx.arc(xNow, cy, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = dotCol;
    ctx.fill();

    // Target price label on right side
    ctx.fillStyle = dotCol;
    ctx.font = "10.5px 'IBM Plex Mono', monospace";
    ctx.textAlign = "left";
    ctx.fillText(`$${Number(r.pt_now).toFixed(0)}`, w - padRight + 8, cy + 3.5);
  });
}
