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
  { id: "audit", label: "Run a 60-second strategy audit", labelZh: "运行 60 秒策略审计", route: "terminal" },
  { id: "dossier", label: "Open a stock dossier", labelZh: "打开一只个股档案", route: "investor" },
  { id: "paper", label: "Visit the paper trading desk", labelZh: "去模拟交易台看看", route: "broker" },
];
