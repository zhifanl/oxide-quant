import { state } from "../store.js";
import { escapeHtml, fmtPct, fmtUsd, negAlpha, negHex, posAlpha, posHex } from "../utils/format.js";

function ensureCanvasTooltip(canvas) {
  const wrap = canvas?.parentElement;
  if (!wrap) return null;
  if (getComputedStyle(wrap).position === "static") {
    wrap.style.position = "relative";
  }
  let tip = wrap.querySelector(".canvas-tooltip-floating");
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "canvas-tooltip-floating";
    tip.hidden = true;
    wrap.appendChild(tip);
  }
  return tip;
}

export function drawMonteCarloCanvas(canvas, mc, hoverIdx = null) {
  if (!canvas || !mc?.fan?.p50 || mc.fan.p50.length < 2) return;
  const rect = canvas.parentElement.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const w = rect.width;
  const h = rect.height;
  ctx.clearRect(0, 0, w, h);

  const { p5, p25, p50, p75, p95 } = mc.fan;
  const n = p50.length;
  const allVals = [...p5, ...p95];
  const minV = Math.min(...allVals) * 0.98;
  const maxV = Math.max(...allVals) * 1.02 || 1;

  const pad = { l: 58, r: 16, t: 14, b: 24 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;
  const xAt = (i) => pad.l + (i / (n - 1)) * pw;
  const yAt = (v) => pad.t + (1 - (v - minV) / (maxV - minV || 1)) * ph;

  ctx.strokeStyle = state.theme === "light" ? "rgba(15, 23, 42, 0.08)" : "rgba(255, 255, 255, 0.07)";
  ctx.fillStyle = state.theme === "light" ? "#6b7280" : "#8b95a5";
  ctx.font = "11px 'IBM Plex Mono', monospace";
  for (let g = 0; g <= 4; g++) {
    const val = minV + ((maxV - minV) * g) / 4;
    const y = yAt(val);
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(w - pad.r, y);
    ctx.stroke();
    ctx.fillText(fmtUsd(val, 0), 4, y + 4);
  }

  const fillBand = (upper, lower, fill) => {
    ctx.beginPath();
    upper.forEach((v, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(v)) : ctx.lineTo(xAt(i), yAt(v))));
    for (let i = lower.length - 1; i >= 0; i--) ctx.lineTo(xAt(i), yAt(lower[i]));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };

  fillBand(p95, p5, "rgba(122, 167, 247, 0.12)");
  fillBand(p75, p25, "rgba(122, 167, 247, 0.24)");

  ctx.beginPath();
  p50.forEach((v, i) => (i === 0 ? ctx.moveTo(xAt(i), yAt(v)) : ctx.lineTo(xAt(i), yAt(v))));
  ctx.strokeStyle = posHex();
  ctx.lineWidth = 2.2;
  ctx.stroke();

  if (hoverIdx != null && hoverIdx >= 0 && hoverIdx < n) {
    const hx = xAt(hoverIdx);
    ctx.save();
    ctx.strokeStyle = state.theme === "light" ? "rgba(37, 99, 235, 0.55)" : "rgba(122, 167, 247, 0.65)";
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(hx, pad.t);
    ctx.lineTo(hx, pad.t + ph);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = posHex();
    ctx.beginPath();
    ctx.arc(hx, yAt(p50[hoverIdx]), 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  canvas._mcState = { mc, pad, pw, n };
  if (!canvas.dataset.hoverBound) {
    canvas.dataset.hoverBound = "1";
    const tip = ensureCanvasTooltip(canvas);
    canvas.addEventListener("mousemove", (ev) => {
      const st = canvas._mcState;
      if (!st || !tip) return;
      const r = canvas.getBoundingClientRect();
      const rx = ev.clientX - r.left;
      const ratio = Math.max(0, Math.min(1, (rx - st.pad.l) / Math.max(1, st.pw)));
      const idx = Math.round(ratio * (st.n - 1));
      drawMonteCarloCanvas(canvas, st.mc, idx);
      const fan = st.mc.fan;
      tip.hidden = false;
      tip.innerHTML = `
        <div style="font-weight:700;margin-bottom:2px">Horizon Step ${idx + 1} / ${st.n}</div>
        <div>P95: ${fmtUsd(fan.p95[idx], 0)} · P75: ${fmtUsd(fan.p75[idx], 0)}</div>
        <div style="color:${posHex()};font-weight:600">Median P50: ${fmtUsd(fan.p50[idx], 0)}</div>
        <div>P25: ${fmtUsd(fan.p25[idx], 0)} · P5: ${fmtUsd(fan.p5[idx], 0)}</div>
      `;
      const leftPx = Math.min(r.width - tip.offsetWidth - 8, Math.max(8, rx + 12));
      tip.style.left = `${leftPx}px`;
      tip.style.top = `12px`;
    });
    canvas.addEventListener("mouseleave", () => {
      const st = canvas._mcState;
      if (tip) tip.hidden = true;
      if (st) drawMonteCarloCanvas(canvas, st.mc, null);
    });
  }
}

export function drawTradeDistributionCanvas(canvas, trades, hoverBinIdx = null) {
  if (!canvas) return;
  const rect = canvas.parentElement.getBoundingClientRect();
  if (rect.width < 20 || rect.height < 20) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const w = rect.width;
  const h = rect.height;
  ctx.clearRect(0, 0, w, h);

  if (!trades || trades.length === 0) {
    canvas._distState = null;
    ctx.fillStyle = state.theme === "light" ? "#6b7280" : "#8b95a5";
    ctx.font = "12px 'IBM Plex Mono', monospace";
    ctx.fillText("No closed trades in sample window.", 20, h / 2);
    return;
  }

  const bins = [
    { label: "<-8%", min: -999, max: -8, count: 0, sumPnl: 0, pos: false },
    { label: "-8..-4%", min: -8, max: -4, count: 0, sumPnl: 0, pos: false },
    { label: "-4..-1%", min: -4, max: -1, count: 0, sumPnl: 0, pos: false },
    { label: "-1..0%", min: -1, max: 0, count: 0, sumPnl: 0, pos: false },
    { label: "0..+2%", min: 0, max: 2, count: 0, sumPnl: 0, pos: true },
    { label: "+2..+5%", min: 2, max: 5, count: 0, sumPnl: 0, pos: true },
    { label: "+5..+10%", min: 5, max: 10, count: 0, sumPnl: 0, pos: true },
    { label: ">+10%", min: 10, max: 999, count: 0, sumPnl: 0, pos: true },
  ];

  for (const t of trades) {
    const r = t.return_pct;
    const b = bins.find((x) => r >= x.min && r < x.max) || bins[bins.length - 1];
    b.count += 1;
    b.sumPnl += t.net_pnl || 0;
  }

  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const pad = { l: 18, r: 18, t: 22, b: 28 };
  const plotW = w - pad.l - pad.r;
  const plotH = h - pad.t - pad.b;
  const slotW = plotW / bins.length;

  ctx.font = "10px 'IBM Plex Mono', monospace";
  ctx.textAlign = "center";

  bins.forEach((b, idx) => {
    const barH = (b.count / maxCount) * plotH;
    const x = pad.l + idx * slotW + slotW * 0.14;
    const bw = slotW * 0.72;
    const y = pad.t + plotH - barH;
    const isHovered = hoverBinIdx === idx;

    ctx.fillStyle = b.pos ? posAlpha(isHovered ? 0.95 : 0.75) : negAlpha(isHovered ? 0.95 : 0.75);
    ctx.fillRect(x, y, bw, Math.max(2, barH));

    if (isHovered) {
      ctx.strokeStyle = state.theme === "light" ? "#2563eb" : "#8ab4f8";
      ctx.lineWidth = 1.4;
      ctx.strokeRect(x, y, bw, Math.max(2, barH));
    }

    if (b.count > 0) {
      ctx.fillStyle = state.theme === "light" ? "#111827" : "#eef1f6";
      ctx.fillText(String(b.count), x + bw / 2, y - 5);
    }
    ctx.fillStyle = state.theme === "light" ? "#6b7280" : "#8b95a5";
    ctx.fillText(b.label, x + bw / 2, h - 8);
  });

  canvas._distState = { trades, bins, pad, slotW };
  if (!canvas.dataset.hoverBound) {
    canvas.dataset.hoverBound = "1";
    const tip = ensureCanvasTooltip(canvas);
    canvas.addEventListener("mousemove", (ev) => {
      const st = canvas._distState;
      if (!st || !tip) return;
      const r = canvas.getBoundingClientRect();
      const rx = ev.clientX - r.left;
      const idx = Math.floor((rx - st.pad.l) / Math.max(1, st.slotW));
      if (idx < 0 || idx >= st.bins.length) {
        tip.hidden = true;
        drawTradeDistributionCanvas(canvas, st.trades, null);
        return;
      }
      drawTradeDistributionCanvas(canvas, st.trades, idx);
      const b = st.bins[idx];
      const share = st.trades.length > 0 ? ((b.count / st.trades.length) * 100).toFixed(1) : "0.0";
      tip.hidden = false;
      tip.innerHTML = `
        <div style="font-weight:700">Return Bucket ${escapeHtml(b.label)}</div>
        <div>Trades: <strong>${b.count}</strong> (${share}% of ${st.trades.length})</div>
        <div>Net Bucket PnL: <strong>${fmtUsd(b.sumPnl, 2)}</strong></div>
      `;
      const leftPx = Math.min(r.width - tip.offsetWidth - 8, Math.max(8, rx + 10));
      tip.style.left = `${leftPx}px`;
      tip.style.top = `10px`;
    });
    canvas.addEventListener("mouseleave", () => {
      const st = canvas._distState;
      if (tip) tip.hidden = true;
      if (st) drawTradeDistributionCanvas(canvas, st.trades, null);
    });
  }
}

export function renderFrictionAndExpectancyHTML(res) {
  const m = res.metrics;
  const trades = res.trades || [];
  const initCap = Math.max(100, Number(state.risk.initial_capital) || 10000);

  const totalFeesUsd = trades.reduce((acc, t) => acc + (t.fees_paid || 0), 0);
  const totalImpactUsd = trades.reduce(
    (acc, t) => acc + ((t.notional || 0) * ((t.slippage_impact_bps || 0) * 2)) / 10000,
    0
  );
  const netPnlUsd = m.final_equity - initCap;
  const grossPnlUsd = netPnlUsd + totalFeesUsd + totalImpactUsd;
  const grossRetPct = (grossPnlUsd / initCap) * 100;
  const feeDragPct = (totalFeesUsd / initCap) * 100;
  const impactDragPct = (totalImpactUsd / initCap) * 100;
  const totalNotionalTurned = trades.reduce((acc, t) => acc + (t.notional || 0) * 2, 0);
  const breakEvenExtraBps =
    totalNotionalTurned > 0 && netPnlUsd > 0 ? (netPnlUsd / totalNotionalTurned) * 10000 : 0;

  const maxAbs = Math.max(1, Math.abs(grossRetPct), Math.abs(m.total_return_pct), feeDragPct + impactDragPct);

  const frictionHtml = `
    <div class="friction-bar-row">
      <div class="friction-bar-head">
        <span>Pre-Friction Gross Alpha</span>
        <strong class="mono-val ${grossRetPct >= 0 ? "positive" : "negative"}">${fmtPct(grossRetPct)} (${fmtUsd(grossPnlUsd, 0)})</strong>
      </div>
      <div class="friction-track"><div class="friction-fill" style="width:${Math.min(100, (Math.abs(grossRetPct) / maxAbs) * 100).toFixed(1)}%;background:var(--accent-primary)"></div></div>
    </div>
    <div class="friction-bar-row">
      <div class="friction-bar-head">
        <span>Brokerage Commission Drag</span>
        <strong class="mono-val negative">-${feeDragPct.toFixed(2)}% (${fmtUsd(totalFeesUsd, 2)})</strong>
      </div>
      <div class="friction-track"><div class="friction-fill" style="width:${Math.min(100, (feeDragPct / maxAbs) * 100).toFixed(1)}%;background:var(--warn-color)"></div></div>
    </div>
    <div class="friction-bar-row">
      <div class="friction-bar-head">
        <span>Spread + Sqrt(Volume) Slippage Impact (avg ${m.avg_impact_bps.toFixed(1)} bps/side)</span>
        <strong class="mono-val negative">-${impactDragPct.toFixed(2)}% (${fmtUsd(totalImpactUsd, 2)})</strong>
      </div>
      <div class="friction-track"><div class="friction-fill" style="width:${Math.min(100, (impactDragPct / maxAbs) * 100).toFixed(1)}%;background:var(--neg-color)"></div></div>
    </div>
    <div class="friction-bar-row">
      <div class="friction-bar-head">
        <span>Realized Net T+1 Return</span>
        <strong class="mono-val ${m.total_return_pct >= 0 ? "positive" : "negative"}">${fmtPct(m.total_return_pct)} (${fmtUsd(netPnlUsd, 0)})</strong>
      </div>
      <div class="friction-track"><div class="friction-fill" style="width:${Math.min(100, (Math.abs(m.total_return_pct) / maxAbs) * 100).toFixed(1)}%;background:${m.total_return_pct >= 0 ? posHex() : negHex()}"></div></div>
    </div>
    <div class="info-callout mt-8" style="font-size:11.5px">
      Turnover: <strong>${(totalNotionalTurned / initCap).toFixed(1)}x capital</strong> across ${trades.length} round-trips · Break-even extra friction headroom: <strong>${netPnlUsd > 0 ? `+${breakEvenExtraBps.toFixed(1)} bps/side` : "0.0 bps"}</strong>.
    </div>
  `;

  const wins = trades.filter((t) => t.return_pct >= 0);
  const losses = trades.filter((t) => t.return_pct < 0);
  const avgWin = wins.length ? wins.reduce((a, t) => a + t.return_pct, 0) / wins.length : 0;
  const avgLoss = losses.length ? losses.reduce((a, t) => a + t.return_pct, 0) / losses.length : 0;
  const expectancyPct = trades.length ? trades.reduce((a, t) => a + t.return_pct, 0) / trades.length : 0;
  let maxW = 0;
  let maxL = 0;
  let curW = 0;
  let curL = 0;
  for (const t of trades) {
    if (t.return_pct >= 0) {
      curW += 1;
      curL = 0;
      if (curW > maxW) maxW = curW;
    } else {
      curL += 1;
      curW = 0;
      if (curL > maxL) maxL = curL;
    }
  }

  const expectancyHtml = `
    <div class="exp-stat"><span>Expectancy / Trade</span><strong class="${expectancyPct >= 0 ? "positive" : "negative"}">${fmtPct(expectancyPct)}</strong></div>
    <div class="exp-stat"><span>Avg Win / Loss</span><strong>+${avgWin.toFixed(1)}% / ${avgLoss.toFixed(1)}%</strong></div>
    <div class="exp-stat"><span>Payoff Ratio</span><strong>${Math.abs(avgLoss) > 0.01 ? (avgWin / Math.abs(avgLoss)).toFixed(2) : "—"}x</strong></div>
    <div class="exp-stat"><span>Max Streaks</span><strong>${maxW}W / ${maxL}L</strong></div>
  `;

  return { frictionHtml, expectancyHtml };
}
