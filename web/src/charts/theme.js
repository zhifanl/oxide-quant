import { notifyStore, state } from "../store.js";
import { $ } from "../utils/format.js";

export function getLwc() {
  return window.LightweightCharts;
}

export function tvThemeOptions(allowPressedPan = true) {
  const LWC = getLwc();
  const isLight = state.theme === "light";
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
        separatorColor: isLight ? "#e5e7eb" : "#252a36",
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
    rightPriceScale: { borderColor: isLight ? "#e5e7eb" : "#252a36" },
    timeScale: {
      borderColor: isLight ? "#e5e7eb" : "#252a36",
      timeVisible: true,
      secondsVisible: false,
    },
  };
}

export function applyTheme(theme) {
  state.theme = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", state.theme);
  localStorage.setItem("oxide_theme_v3", state.theme);

  const iconSvg = $("theme-icon-svg");
  if (iconSvg) {
    iconSvg.innerHTML = `<use href="${state.theme === "dark" ? "#ic-sun" : "#ic-moon"}"></use>`;
  }
  notifyStore("theme");
}
