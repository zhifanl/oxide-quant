import { escapeHtml, fmtPct, fmtUsd, negHex, posHex } from "../utils/format.js";

/**
 * Draws a high-DPI cumulative realized P&L curve across closed trades chronologically,
 * overlaid with behavioral pattern markers and the Zero-Churn Buy-and-Hold Counterfactual line.
 */
export function drawCoachEquityCurve(canvas, report, hoverIdx = -1) {
  if (!canvas) return [];
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 230;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const isLight = document.documentElement.getAttribute("data-theme") === "light";
  const textMuted = isLight ? "#475569" : "#94a3b8";
  const gridColor = isLight ? "rgba(15, 23, 42, 0.08)" : "rgba(148, 163, 184, 0.12)";
  const rts = [...(report?.round_trips || [])].sort((a, b) =>
    String(a.exit_date || "").localeCompare(String(b.exit_date || ""))
  );

  if (!rts.length) {
    ctx.fillStyle = textMuted;
    ctx.font = "12px 'Plus Jakarta Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Close at least one round-trip trade to plot your behavioral equity curve.", w / 2, h / 2);
    return [];
  }

  let cum = 0;
  const pts = [{ label: "Start", cum: 0, trade: null }];
  for (const t of rts) {
    cum += Number(t.net_pnl || 0);
    pts.push({
      label: String(t.exit_date || "").slice(5, 10) || `#${t.id}`,
      cum,
      trade: t,
    });
  }

  const zeroChurn = Number(report?.summary?.zero_churn_hold_pnl);
  const showCounterfactual = Number.isFinite(zeroChurn) && Math.abs(zeroChurn) > 0.01;
  const allVals = pts.map((p) => p.cum);
  allVals.push(0);
  if (showCounterfactual) allVals.push(zeroChurn);

  const minRaw = Math.min(...allVals);
  const maxRaw = Math.max(...allVals);
  const padSpan = Math.max(25, (maxRaw - minRaw) * 0.14);
  const topVal = maxRaw + padSpan;
  const botVal = minRaw - padSpan;
  const span = Math.max(1, topVal - botVal);

  const padLeft = 64;
  const padRight = 18;
  const padTop = 20;
  const padBot = 28;
  const plotW = Math.max(80, w - padLeft - padRight);
  const plotH = Math.max(60, h - padTop - padBot);

  const xOf = (idx) => padLeft + (idx / Math.max(1, pts.length - 1)) * plotW;
  const yOf = (val) => padTop + ((topVal - val) / span) * plotH;
  const zeroY = yOf(0);

  // Horizontal grid + Y labels
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  ctx.font = "10.5px 'IBM Plex Mono', monospace";
  ctx.fillStyle = textMuted;
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const v = botVal + (span * i) / 4;
    const y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();
    const abs = Math.abs(v);
    const sign = v < 0 ? "-" : "";
    const txt = abs >= 1000 ? `${sign}$${(abs / 1000).toFixed(1)}k` : `${sign}$${abs.toFixed(0)}`;
    ctx.fillText(txt, padLeft - 7, y + 3.5);
  }

  // Zero baseline
  ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.25)" : "rgba(226, 232, 240, 0.25)";
  ctx.beginPath();
  ctx.moveTo(padLeft, zeroY);
  ctx.lineTo(w - padRight, zeroY);
  ctx.stroke();

  // Zero-Churn Buy-and-Hold Counterfactual reference line
  if (showCounterfactual) {
    const cy = yOf(zeroChurn);
    ctx.save();
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(padLeft, cy);
    ctx.lineTo(w - padRight, cy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#38bdf8";
    ctx.font = "10px 'IBM Plex Mono', monospace";
    ctx.textAlign = "right";
    const lblY = cy < padTop + 14 ? cy + 12 : cy - 5;
    ctx.fillText(`Zero-Churn Hold: ${fmtUsd(zeroChurn)}`, w - padRight - 2, lblY);
    ctx.restore();
  }

  // Soft gradient fill under curve
  const finalPos = pts[pts.length - 1].cum >= 0;
  const strokeCol = finalPos ? posHex() : negHex();
  const grad = ctx.createLinearGradient(0, padTop, 0, h - padBot);
  grad.addColorStop(0, finalPos ? "rgba(34, 197, 94, 0.20)" : "rgba(244, 63, 94, 0.20)");
  grad.addColorStop(1, "rgba(15, 23, 42, 0.0)");

  ctx.beginPath();
  ctx.moveTo(xOf(0), zeroY);
  pts.forEach((p, idx) => ctx.lineTo(xOf(idx), yOf(p.cum)));
  ctx.lineTo(xOf(pts.length - 1), zeroY);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Main realized cumulative P&L line
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  pts.forEach((p, idx) => {
    const x = xOf(idx);
    const y = yOf(p.cum);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Behavioral trade markers + hover zones
  const hitZones = [];
  const labelStep = Math.max(1, Math.ceil(pts.length / 8));
  pts.forEach((p, idx) => {
    const x = xOf(idx);
    const y = yOf(p.cum);
    hitZones.push({ idx, x, y, pt: p });

    if (idx === hoverIdx) {
      ctx.save();
      ctx.strokeStyle = "rgba(122, 167, 247, 0.55)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, padTop);
      ctx.lineTo(x, h - padBot);
      ctx.stroke();
      ctx.restore();
    }

    if (p.trade) {
      const tags = p.trade.behavior_tags || [];
      const hasSevere = tags.some((t) =>
        ["REVENGE_TILT", "LOSS_AVERSION_BAGHOLD", "PANIC_CAPITULATION"].includes(t)
      );
      const hasWarn = tags.some((t) =>
        ["FOMO_CHASE", "EARLY_PROFIT_CUT", "FALLING_KNIFE_AVG_DOWN"].includes(t)
      );
      const dotCol = hasSevere ? negHex() : hasWarn ? "#f59e0b" : posHex();
      ctx.beginPath();
      ctx.arc(x, y, idx === hoverIdx ? 5.5 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = dotCol;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = isLight ? "#ffffff" : "#0f1115";
      ctx.stroke();
    }

    if (idx % labelStep === 0 || idx === pts.length - 1) {
      ctx.fillStyle = idx === hoverIdx ? (isLight ? "#0f172a" : "#f8fafc") : textMuted;
      ctx.font = "10px 'IBM Plex Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText(p.label, x, h - 9);
    }
  });

  return hitZones;
}

/**
 * Renders a monthly P&L calendar heatmap grid from closed round-trips.
 */
export function renderMonthlyPnlHeatmapHtml(roundTrips) {
  const list = Array.isArray(roundTrips) ? roundTrips : [];
  if (!list.length) {
    return `<div class="empty-cell" style="padding:18px;">Close trades to populate your Monthly P&amp;L Calendar Heatmap.</div>`;
  }

  const byMonth = new Map();
  for (const t of list) {
    const ym = String(t.exit_date || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;
    if (!byMonth.has(ym)) {
      byMonth.set(ym, { ym, pnl: 0, trades: 0, wins: 0, bestSym: "", bestPnl: -Infinity });
    }
    const bucket = byMonth.get(ym);
    const p = Number(t.net_pnl || 0);
    bucket.pnl += p;
    bucket.trades += 1;
    if (p > 0) bucket.wins += 1;
    if (p > bucket.bestPnl) {
      bucket.bestPnl = p;
      bucket.bestSym = t.symbol;
    }
  }

  const months = Array.from(byMonth.values()).sort((a, b) => a.ym.localeCompare(b.ym));
  if (!months.length) {
    return `<div class="empty-cell" style="padding:18px;">No valid dated trade exits available for monthly heatmap.</div>`;
  }

  const maxAbs = Math.max(1, ...months.map((m) => Math.abs(m.pnl)));
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  return `
    <div class="coach-heatmap-grid">
      ${months
        .map((m) => {
          const [yr, mo] = m.ym.split("-");
          const moLbl = `${monthNames[Math.max(0, Number(mo) - 1)] || mo} ${yr}`;
          const wr = (m.wins / Math.max(1, m.trades)) * 100;
          const intensity = Math.min(0.32, Math.max(0.08, (Math.abs(m.pnl) / maxAbs) * 0.28));
          const bg =
            m.pnl >= 0
              ? `rgba(34, 197, 94, ${intensity.toFixed(2)})`
              : `rgba(244, 63, 94, ${intensity.toFixed(2)})`;
          const bd = m.pnl >= 0 ? "rgba(34, 197, 94, 0.35)" : "rgba(244, 63, 94, 0.35)";
          return `
            <div class="coach-heat-tile" style="background:${bg};border-color:${bd};">
              <div class="coach-heat-head">
                <span class="mono-val">${escapeHtml(moLbl)}</span>
                <span class="mono-val" style="font-size:10px;color:var(--text-secondary)">${m.trades} trd</span>
              </div>
              <div class="mono-val ${m.pnl >= 0 ? "positive" : "negative"}" style="font-size:14px;font-weight:700;">
                ${m.pnl >= 0 ? "+" : ""}${fmtUsd(m.pnl)}
              </div>
              <div class="mono-val" style="font-size:10.5px;color:var(--text-secondary)">
                WR ${wr.toFixed(0)}% · Top ${escapeHtml(m.bestSym || "—")}
              </div>
            </div>`;
        })
        .join("")}
    </div>
  `;
}
