const ACTIVATION_STORE_NAME = "oxide_activation_v1";

export function loadActivation() {
  try {
    return JSON.parse(localStorage.getItem(ACTIVATION_STORE_NAME) || "{}") || {};
  } catch (_) {
    return {};
  }
}

export function markActivation(step) {
  try {
    const cur = loadActivation();
    if (!cur[step]) {
      cur[step] = Date.now();
      localStorage.setItem(ACTIVATION_STORE_NAME, JSON.stringify(cur));
    }
  } catch (_) {}
}

export const ACTIVATION_STEPS = [
  { id: "audit", label: "Run a 60-second strategy audit", route: "terminal" },
  { id: "dossier", label: "Open a stock dossier", route: "investor" },
  { id: "paper", label: "Visit the paper trading desk", route: "broker" },
];
