import { loadJsonStorage, notifyStore, saveJsonStorage, state } from "../store.js";
import { $ } from "../utils/format.js";

export function getLwc() {
  return window.LightweightCharts;
}

export function tvThemeOptions(allowPressedPan = true, extra = {}) {
  const LWC = getLwc();
  const isLight = state.theme === "light";
  const borderCol = isLight ? "#e5e7eb" : "#252a36";
  const timeVisible =
    typeof extra.timeVisible === "boolean"
      ? extra.timeVisible
      : state.timeframe !== "1d" && state.timeframe !== "1w";
  return {
    layout: {
      background: {
        type: LWC.ColorType.Solid,
        color: isLight ? "#ffffff" : "#15181e",
      },
      textColor: isLight ? "#4b5563" : "#9aa3b2",
      fontFamily: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 11,
      attributionLogo: true,
      panes: {
        separatorColor: borderCol,
        separatorHoverColor: isLight ? "#2563eb" : "#7aa7f7",
        enableResize: true,
      },
    },
    grid: {
      vertLines: { color: isLight ? "rgba(15, 23, 42, 0.055)" : "rgba(255, 255, 255, 0.045)" },
      horzLines: { color: isLight ? "rgba(15, 23, 42, 0.055)" : "rgba(255, 255, 255, 0.045)" },
    },
    crosshair: { mode: LWC.CrosshairMode.Normal },
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: allowPressedPan,
      horzTouchDrag: true,
      vertTouchDrag: false,
    },
    handleScale: {
      mouseWheel: true,
      pinch: false,
      axisPressedMouseMove: { time: true, price: true },
      axisDoubleClickReset: { time: true, price: true },
    },
    leftPriceScale: {
      visible: Boolean(extra.leftPriceScaleVisible),
      borderColor: borderCol,
    },
    rightPriceScale: { borderColor: borderCol },
    timeScale: {
      borderColor: borderCol,
      minBarSpacing: 0.04,
      timeVisible,
      secondsVisible: false,
    },
  };
}

export function applyColorblindMode(enabled = state.colorblindSafe) {
  state.colorblindSafe = Boolean(enabled);
  document.documentElement.setAttribute("data-colorblind", String(state.colorblindSafe));
  const existingPrefs = loadJsonStorage("oxide_prefs_v3", {}) || {};
  saveJsonStorage("oxide_prefs_v3", {
    ...existingPrefs,
    colorblind_safe: state.colorblindSafe,
  });
  notifyStore("colorblind");
}

export function applyTheme(theme) {
  const normalizedTheme = theme === "light" ? "light" : "dark";
  state.theme = normalizedTheme;
  document.documentElement.setAttribute("data-theme", normalizedTheme);
  document.documentElement.setAttribute("data-colorblind", String(Boolean(state.colorblindSafe)));
  localStorage.setItem("oxide_theme_v3", normalizedTheme);

  const iconSvg = $("theme-icon-svg");
  if (iconSvg) {
    iconSvg.innerHTML = `<use href="${state.theme === "dark" ? "#ic-sun" : "#ic-moon"}"></use>`;
  }
  notifyStore("theme");
}
