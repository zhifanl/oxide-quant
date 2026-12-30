import { state } from "../store.js";

export const $ = (id) => document.getElementById(id);

export const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function showToast(msg) {
  const el = $("app-toast");
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3400);
}

export function posHex() {
  if (state.colorblindSafe) return state.theme === "light" ? "#0284c7" : "#38bdf8";
  return state.theme === "light" ? "#15803d" : "#22c55e";
}

export function negHex() {
  if (state.colorblindSafe) return state.theme === "light" ? "#d97706" : "#fb923c";
  return state.theme === "light" ? "#be123c" : "#f43f5e";
}

export function posAlpha(alpha) {
  if (state.colorblindSafe) {
    return state.theme === "light"
      ? `rgba(2, 132, 199, ${alpha})`
      : `rgba(56, 189, 248, ${alpha})`;
  }
  return state.theme === "light"
    ? `rgba(21, 128, 61, ${alpha})`
    : `rgba(34, 197, 94, ${alpha})`;
}

export function negAlpha(alpha) {
  if (state.colorblindSafe) {
    return state.theme === "light"
      ? `rgba(217, 119, 6, ${alpha})`
      : `rgba(251, 146, 60, ${alpha})`;
  }
  return state.theme === "light"
    ? `rgba(190, 18, 60, ${alpha})`
    : `rgba(244, 63, 94, ${alpha})`;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeHttpUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "#";
  try {
    const parsed = new URL(s);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch (_) {}
  return "#";
}

export function fmtUsd(v, digits = 2) {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v < 0 ? "-" : "";
  return `${sign}$${Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function fmtCompactUsd(val) {
  if (val == null || !Number.isFinite(val)) return "—";
  const sign = val < 0 ? "-" : "";
  const abs = Math.abs(val);
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function fmtPrice(v) {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v);
  const digits = abs >= 1000 ? 2 : abs >= 5 ? 2 : 4;
  return `${sign}$${abs.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function fmtPct(v, plus = true) {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = plus && v > 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}%`;
}

export function fmtVol(v) {
  if (v == null || !Number.isFinite(v) || v <= 0) return "—";
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return v.toFixed(0);
}

export function fmtIsoDate(ts) {
  return ts ? new Date(ts * 1000).toISOString().slice(0, 10) : "";
}

export function fmtTime(ts, tf = state.timeframe) {
  if (!ts) return "—";
  const d = new Date(ts * 1000);
  if (tf === "1d" || tf === "1w") return d.toISOString().slice(0, 10);
  return d.toLocaleString("en-US", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function isCryptoSymbol(sym) {
  const s = String(sym || "").toUpperCase();
  return s.endsWith("-USD") || s.endsWith("USDT");
}

export function normalizeCnbcEquitySymbol(sym) {
  const upper = String(sym || "").trim().toUpperCase();
  if (isCryptoSymbol(upper) || upper.startsWith("STRESS-")) return upper;
  if (upper.endsWith(".TO")) return `${upper.slice(0, -3)}-CA`;
  if (upper.endsWith(".V")) return `${upper.slice(0, -2)}-V`;
  if (upper.endsWith("-CA") || upper.endsWith("-V")) return upper;
  return upper.replace(/-/g, ".");
}

export function gradeCssClass(grade) {
  const g = String(grade || "C");
  if (g.startsWith("A")) return "grade-a";
  if (g.startsWith("B")) return "grade-b";
  if (g.startsWith("C")) return "grade-c";
  return "grade-df";
}

export function plainSignalLabel(row) {
  if (row.signal_badge === "ENTRY_SIGNAL" || row.signal_badge === "TREND_LEADER") {
    return { text: "Strong Uptrend", cls: "badge-pass" };
  }
  if (row.signal_badge === "SQUEEZE_COIL") {
    return { text: "Breakout Coil", cls: "badge-warn" };
  }
  if (row.signal_badge === "OVERSOLD_SETUP") {
    return { text: "Oversold Value", cls: "badge-warn" };
  }
  return row.return_60d_pct >= 0
    ? { text: "Steady Compounder", cls: "badge-pass" }
    : { text: "Consolidating", cls: "" };
}

export function downloadFile(filename, mime, content) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
