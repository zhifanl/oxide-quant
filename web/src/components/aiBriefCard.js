/**
 * Reusable Grounded Gemini AI Co-Analyst Research Card.
 * Renders verified metric citation pills, upside drivers vs. risk watchpoints,
 * follow-up prompt chips + custom question input, and a 1-click $0 Free Google AI Studio
 * key & live `/v1beta/models` model picker drawer.
 */
import {
  discoverLiveGeminiModelsClient,
  generateGroundedAiInsight,
  getSelectedAiModelPref,
  getStoredFreeAiKey,
  setSelectedAiModelPref,
  setStoredFreeAiKey,
} from "../services/aiInsights.js";
import { subscribeStore } from "../store.js";
import { escapeHtml, showToast } from "../utils/format.js";
import { t } from "../utils/i18n.js";

function toneBadgeClass(tone) {
  if (tone === "bullish") return "badge-pass";
  if (tone === "bearish") return "badge-fail";
  if (tone === "cautious") return "badge-warn";
  return "";
}

export function mountAiBriefCard(
  slotEl,
  { scope, title, subtitle, getRawData, followUpChips = [] }
) {
  if (!slotEl) {
    return { refresh() {}, destroy() {} };
  }

  let destroyed = false;
  let reqCounter = 0;
  let activeQuestion = "";
  let drawerOpen = false;
  let expanded = false;
  let cachedModels = [];

  const isCoach = scope === "psychology";
  const expandClosedLabel = () =>
    isCoach
      ? t("Deep Dive & Ask AI", "展开深度拆解")
      : t("Expand Brief & Ask AI", "展开分析并提问");
  const expandOpenLabel = () =>
    isCoach
      ? t("Hide Deep Dive", "收起深度拆解")
      : t("Collapse Brief", "收起分析");

  slotEl.innerHTML = `
    <div class="surface-card ai-brief-card" data-ai-scope="${escapeHtml(scope)}">
      <div class="card-header ai-brief-compact-head" style="flex-wrap:wrap;gap:10px;cursor:pointer;" data-ai-role="compact-header">
        <div style="min-width:0;flex:1;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="route-breadcrumb" style="margin:0;" data-ai-role="kicker">${escapeHtml(
              isCoach
                ? t("ONE-LINE VERDICT · YOUR NUMBERS", "一句话结论 · 您的交易数据")
                : t("AI CO-ANALYST", "AI 联合分析师")
            )}</span>
            <span class="badge" data-ai-role="stance-badge">ANALYZING</span>
            <span class="pill-tag mono-val" data-ai-role="engine-pill">Evaluating...</span>
            <span class="pill-tag mono-val" data-ai-role="grounding-pill">Grounded Telemetry</span>
          </div>
          <div style="margin-top:5px;font-size:13.5px;font-weight:600;color:var(--text-primary);line-height:1.45;" data-ai-role="headline">Synthesizing live telemetry...</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:7px;" data-ai-role="compact-citations"></div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn-tonal compact" data-ai-role="btn-toggle-expand">
            <span data-ai-role="expand-label">${escapeHtml(expandClosedLabel())}</span>
          </button>
          <button type="button" class="btn-outline compact" data-ai-role="btn-toggle-drawer">
            <svg class="icon-13"><use href="#ic-sliders"></use></svg>
            <span data-ai-role="drawer-btn-label">Gemini Key</span>
          </button>
          <button type="button" class="btn-outline compact" data-ai-role="btn-refresh" title="Refresh AI Synthesis">
            <svg class="icon-13"><use href="#ic-refresh"></use></svg>
          </button>
        </div>
      </div>

      <div data-ai-role="settings-drawer" hidden style="padding:12px 16px;border-bottom:1px solid var(--border-subtle);background:var(--bg-elevated);">
        <div style="display:flex;flex-wrap:wrap;align-items:flex-end;gap:10px;">
          <div style="flex:2;min-width:240px;">
            <label class="field-label">Free Google AI Studio Key ($0.00 Free Tier · Stored in Browser Only)</label>
            <input type="password" class="text-input mono-val" data-ai-role="input-key" placeholder="Paste AIza... free key from aistudio.google.com/apikey" autocomplete="off" />
          </div>
          <div style="flex:1;min-width:200px;">
            <label class="field-label">Live Discovered Gemini Model</label>
            <select class="text-input select-input" data-ai-role="select-model">
              <option value="auto">Auto (Best Free Flash Model)</option>
            </select>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn-primary compact" data-ai-role="btn-save-key">Verify &amp; Connect</button>
            <button type="button" class="btn-outline compact" data-ai-role="btn-clear-key">Disconnect</button>
          </div>
        </div>
        <div style="margin-top:8px;font-size:11.5px;color:var(--text-secondary);display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;">
          <span>Models are discovered dynamically from Google AI Studio <code>/v1beta/models</code> — zero hardcoded stale model IDs and $0.00 cost.</span>
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer" style="color:var(--accent-primary);text-decoration:none;display:inline-flex;align-items:center;gap:4px;">
            <span>Get a free Google AI Studio key</span>
            <svg class="icon-13"><use href="#ic-external"></use></svg>
          </a>
        </div>
      </div>

      <div style="padding:14px 16px;display:flex;flex-direction:column;gap:12px;" data-ai-role="body" hidden>
        <div style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(title)} — ${escapeHtml(subtitle)}</div>

        <p style="margin:0;font-size:13px;line-height:1.6;color:var(--text-primary);" data-ai-role="summary">
          Reading verified numbers from the quantitative engine...
        </p>

        <div style="display:flex;flex-wrap:wrap;gap:6px;" data-ai-role="citations"></div>

        <div class="grid-2col-balanced" style="gap:12px;">
          <div style="padding:10px 12px;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--bg-elevated);">
            <div class="field-label" style="margin-bottom:6px;color:var(--pos-color);" data-ai-role="drivers-heading">${escapeHtml(
              isCoach
                ? t("VERIFIED STRENGTHS & EDGE", "已验证优势与纪律")
                : t("UPSIDE DRIVERS & STRENGTHS", "上行驱动与优势")
            )}</div>
            <ul class="thesis-list bull" style="padding:0;margin:0;font-size:12px;" data-ai-role="drivers"></ul>
          </div>
          <div style="padding:10px 12px;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--bg-elevated);">
            <div class="field-label" style="margin-bottom:6px;color:var(--neg-color);" data-ai-role="risks-heading">${escapeHtml(
              isCoach
                ? t("BEHAVIORAL LEAKS & COST", "行为漏损与成本")
                : t("RISK WATCHPOINTS & CONSTRAINTS", "风险关注点与约束")
            )}</div>
            <ul class="thesis-list bear" style="padding:0;margin:0;font-size:12px;" data-ai-role="risks"></ul>
          </div>
        </div>

        <div class="info-callout" style="margin:0;font-size:12.5px;" data-ai-role="action-plan"></div>

        <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding-top:6px;border-top:1px solid var(--border-subtle);">
          <div style="display:flex;flex-wrap:wrap;gap:6px;" data-ai-role="chips">
            ${followUpChips
              .map(
                (q) =>
                  `<button type="button" class="filter-pill" data-ai-chip="${escapeHtml(q)}" style="font-size:11.5px;padding:4px 10px;">${escapeHtml(q)}</button>`
              )
              .join("")}
          </div>
          <form data-ai-role="ask-form" style="display:flex;gap:6px;flex:1;min-width:220px;max-width:440px;">
            <input type="text" class="text-input" data-ai-role="ask-input" placeholder="Ask a follow-up question grounded in live data..." maxlength="240" style="padding:5px 10px;font-size:12px;" />
            <button type="button" class="btn-outline compact" data-ai-role="ask-reset" hidden title="Reset to overview">Reset</button>
            <button type="submit" class="btn-tonal compact">Ask AI</button>
          </form>
        </div>
      </div>
    </div>
  `;

  const qEl = (role) => slotEl.querySelector(`[data-ai-role="${role}"]`);
  function setExpanded(next) {
    expanded = Boolean(next);
    const body = qEl("body");
    const lbl = qEl("expand-label");
    const compactCits = qEl("compact-citations");
    if (body) body.hidden = !expanded;
    if (compactCits) compactCits.hidden = expanded;
    if (lbl) lbl.textContent = expanded ? expandOpenLabel() : expandClosedLabel();
  }

  async function syncDrawerModels() {
    const keyInput = qEl("input-key");
    const sel = qEl("select-model");
    const btnLbl = qEl("drawer-btn-label");
    const storedKey = getStoredFreeAiKey();
    if (keyInput && document.activeElement !== keyInput) {
      keyInput.value = storedKey;
    }
    if (btnLbl) {
      btnLbl.textContent = storedKey ? "Gemini Connected" : "Connect Free Gemini Key";
    }
    try {
      cachedModels = await discoverLiveGeminiModelsClient();
    } catch (_) {
      cachedModels = [];
    }
    if (!sel || destroyed) return;
    const pref = getSelectedAiModelPref();
    const topLabel = cachedModels[0]?.id ? ` (${cachedModels[0].id})` : "";
    const opts = [`<option value="auto">Auto — Best Free Flash${escapeHtml(topLabel)}</option>`];
    for (const m of cachedModels) {
      opts.push(
        `<option value="${escapeHtml(m.id)}" ${pref === m.id ? "selected" : ""}>${escapeHtml(
          m.display_name || m.id
        )} (${escapeHtml(m.id)})</option>`
      );
    }
    sel.innerHTML = opts.join("");
    if (pref !== "auto" && cachedModels.some((m) => m.id === pref)) {
      sel.value = pref;
    } else {
      sel.value = "auto";
    }
  }

  function renderResult(res) {
    if (destroyed || !res) return;
    const enginePill = qEl("engine-pill");
    const groundPill = qEl("grounding-pill");
    const stanceEl = qEl("stance-badge");
    const headEl = qEl("headline");
    const sumEl = qEl("summary");
    const citEl = qEl("citations");
    const compactCitEl = qEl("compact-citations");
    const drvEl = qEl("drivers");
    const rskEl = qEl("risks");
    const actEl = qEl("action-plan");
    const kickerEl = qEl("kicker");
    const drvHeadEl = qEl("drivers-heading");
    const rskHeadEl = qEl("risks-heading");
    const lblEl = qEl("expand-label");

    if (kickerEl) {
      kickerEl.textContent = isCoach
        ? t("ONE-LINE VERDICT · YOUR NUMBERS", "一句话结论 · 您的交易数据")
        : t("AI CO-ANALYST", "AI 联合分析师");
    }
    if (drvHeadEl) {
      drvHeadEl.textContent = isCoach
        ? t("VERIFIED STRENGTHS & EDGE", "已验证优势与纪律")
        : t("UPSIDE DRIVERS & STRENGTHS", "上行驱动与优势");
    }
    if (rskHeadEl) {
      rskHeadEl.textContent = isCoach
        ? t("BEHAVIORAL LEAKS & COST", "行为漏损与成本")
        : t("RISK WATCHPOINTS & CONSTRAINTS", "风险关注点与约束");
    }
    if (lblEl) {
      lblEl.textContent = expanded ? expandOpenLabel() : expandClosedLabel();
    }

    if (enginePill) {
      enginePill.textContent =
        res.source_mode === "gemini_live"
          ? `Gemini Live · ${res.model}`
          : t("Quant Synthesis · $0 Gemini Ready", "量化审计合成 · $0 Gemini 就绪");
    }
    if (groundPill) {
      const cnt = res.verified_citations_count ?? (res.citations?.length || 0);
      groundPill.textContent = t(
        `Grounded: ${cnt} Verified Metrics`,
        `已核验：${cnt} 项实测指标`
      );
    }
    if (stanceEl) {
      stanceEl.textContent = res.stance_badge || "EVALUATED";
      stanceEl.className = `badge ${toneBadgeClass(res.stance_tone)}`;
    }
    if (headEl) headEl.textContent = res.headline || "";
    if (sumEl) {
      sumEl.textContent = res.fallback_reason
        ? `${res.executive_summary} (${res.fallback_reason})`
        : res.executive_summary || "";
    }
    const bindCitationPills = (container, list) => {
      if (!container) return;
      container.innerHTML = list
        .map(
          (c, i) => `
          <button type="button" class="pill-tag mono-val" data-cit-idx="${i}" style="cursor:pointer;border:1px solid var(--border-subtle);background:rgba(56,189,248,0.08);" title="Click to highlight verified metric on page">
            <span style="color:var(--text-secondary);">${escapeHtml(c.label)}:</span>
            <strong style="margin-left:4px;color:var(--text-primary);">${escapeHtml(c.value)}</strong>
          </button>`
        )
        .join("");
      container.querySelectorAll("button[data-cit-idx]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const cit = list[Number(btn.dataset.citIdx)];
          if (cit?.targetId) {
            const target = document.getElementById(cit.targetId);
            if (target) {
              target.scrollIntoView({ behavior: "smooth", block: "center" });
              target.style.transition = "box-shadow 0.25s ease";
              target.style.boxShadow = "0 0 0 2px var(--accent-primary)";
              setTimeout(() => {
                target.style.boxShadow = "";
              }, 1400);
              return;
            }
          }
          showToast(`Verified against live telemetry: ${cit.label} = ${cit.value}`);
        });
      });
    };
    const allCitations = res.citations || [];
    bindCitationPills(citEl, allCitations);
    if (compactCitEl) {
      compactCitEl.hidden = expanded;
      bindCitationPills(compactCitEl, allCitations.slice(0, isCoach ? 4 : 3));
    }
    if (drvEl) {
      drvEl.innerHTML = (res.key_drivers || [])
        .map((d) => `<li>${escapeHtml(d)}</li>`)
        .join("");
    }
    if (rskEl) {
      rskEl.innerHTML = (res.risk_watchpoints || [])
        .map((r) => `<li>${escapeHtml(r)}</li>`)
        .join("");
    }
    if (actEl) {
      actEl.textContent = res.action_plan || "";
    }
  }

  async function refresh({ force = false } = {}) {
    if (destroyed) return;
    const rawData = getRawData?.();
    if (!rawData) return;

    const mySeq = ++reqCounter;
    const enginePill = qEl("engine-pill");
    const sumEl = qEl("summary");
    if (enginePill) enginePill.textContent = "Synthesizing...";
    if (sumEl && expanded) {
      sumEl.innerHTML = `<span class="skeleton-bar" style="width:92%;margin-bottom:6px;"></span><span class="skeleton-bar" style="width:68%;"></span>`;
    }

    const res = await generateGroundedAiInsight({
      scope,
      rawData,
      question: activeQuestion,
      forceRefresh: force,
    });
    if (destroyed || mySeq !== reqCounter) return;
    renderResult(res);
  }

  qEl("btn-toggle-expand")?.addEventListener("click", (e) => {
    e.stopPropagation();
    setExpanded(!expanded);
  });
  qEl("compact-header")?.addEventListener("click", (e) => {
    if (e.target.closest("button")) return;
    setExpanded(!expanded);
  });

  qEl("btn-toggle-drawer")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    drawerOpen = !drawerOpen;
    const dr = qEl("settings-drawer");
    if (dr) dr.hidden = !drawerOpen;
    if (drawerOpen) await syncDrawerModels();
  });

  qEl("btn-refresh")?.addEventListener("click", (e) => {
    e.stopPropagation();
    setExpanded(true);
    refresh({ force: true });
  });

  qEl("btn-save-key")?.addEventListener("click", async () => {
    const raw = qEl("input-key")?.value?.trim() || "";
    if (!raw) {
      showToast("Paste your free Google AI Studio key first");
      return;
    }
    const btn = qEl("btn-save-key");
    if (btn) btn.disabled = true;
    try {
      const models = await discoverLiveGeminiModelsClient(raw);
      if (!models.length) {
        throw new Error("Key valid, but no generateContent Gemini models returned");
      }
      setStoredFreeAiKey(raw);
      await syncDrawerModels();
      showToast(`Connected live Gemini (${models[0].id}) — $0 free tier active`);
      await refresh({ force: true });
    } catch (err) {
      showToast(err?.message || "Could not verify Google AI Studio key");
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  qEl("btn-clear-key")?.addEventListener("click", async () => {
    setStoredFreeAiKey("");
    if (qEl("input-key")) qEl("input-key").value = "";
    await syncDrawerModels();
    showToast("Cleared browser Gemini key — using built-in quantitative synthesis");
    await refresh({ force: true });
  });

  qEl("select-model")?.addEventListener("change", async (e) => {
    setSelectedAiModelPref(e.target.value);
    await refresh({ force: true });
  });

  slotEl.querySelectorAll("[data-ai-chip]").forEach((chip) => {
    chip.addEventListener("click", async () => {
      const q = chip.dataset.aiChip || "";
      const isSame = activeQuestion === q;
      activeQuestion = isSame ? "" : q;
      slotEl
        .querySelectorAll("[data-ai-chip]")
        .forEach((c) => c.classList.toggle("active", c.dataset.aiChip === activeQuestion));
      if (qEl("ask-input")) qEl("ask-input").value = activeQuestion;
      if (qEl("ask-reset")) qEl("ask-reset").hidden = !activeQuestion;
      await refresh({ force: false });
    });
  });

  qEl("ask-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = qEl("ask-input")?.value?.trim() || "";
    activeQuestion = val;
    slotEl
      .querySelectorAll("[data-ai-chip]")
      .forEach((c) => c.classList.toggle("active", c.dataset.aiChip === activeQuestion));
    if (qEl("ask-reset")) qEl("ask-reset").hidden = !activeQuestion;
    await refresh({ force: true });
  });

  qEl("ask-reset")?.addEventListener("click", async () => {
    activeQuestion = "";
    if (qEl("ask-input")) qEl("ask-input").value = "";
    qEl("ask-reset").hidden = true;
    slotEl.querySelectorAll("[data-ai-chip]").forEach((c) => c.classList.remove("active"));
    await refresh({ force: false });
  });

  const unsub = subscribeStore((topic) => {
    if (topic === "ai_config" || topic === "lang") {
      syncDrawerModels();
      refresh({ force: false });
    }
  });

  syncDrawerModels();
  refresh({ force: false });

  return {
    refresh,
    destroy() {
      destroyed = true;
      unsub();
    },
  };
}
