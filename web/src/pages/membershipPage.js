import { buildRouteHref } from "../router.js";
import { CHECKOUT_DISCLOSURE } from "../services/legalContent.js";
import {
  MEMBERSHIP_RULES,
  MEMBERSHIP_RULES_ZH,
  MEMBERSHIP_TIERS,
  fetchBillingStatus,
  fetchServerEntitlement,
  getEffectiveMembership,
  hasPaidMembership,
  openStripeBillingPortal,
  redeemMemberAccessCode,
  startStripeCheckout,
} from "../services/membership.js";
import { notifyStore, state, subscribeStore } from "../store.js";
import { t } from "../utils/i18n.js";
import { escapeHtml, showToast } from "../utils/format.js";

const WHEEL_OPTIN_STORAGE_KEY = "oxide_wheel_lab_optin_v1";

function formatEntitlementStatus(eff) {
  if (eff.tier === "founding" && eff.active) {
    return {
      cls: "badge-pass",
      label: t("FOUNDING MEMBER · LIFETIME", "创始会员 · 终身有效"),
      detail: t(
        `Full private terminal active with ${eff.inviteQuota} member invite codes available.`,
        `已激活完整终端权限，当前包含 ${eff.inviteQuota} 个可分享邀请名额。`
      ),
    };
  }
  if (eff.status === "past_due") {
    return {
      cls: "badge-warn",
      label: t("PAYMENT PAST DUE", "续费扣款失败"),
      detail: t(
        "Your latest subscription renewal failed. Open Manage Subscription below to update your payment method and keep uninterrupted access.",
        "最近一次订阅续费扣款失败，请点击下方「管理订阅与发票」更新支付方式，以免中断会员权益。"
      ),
    };
  }
  if ((eff.tier === "member" || eff.tier === "pro") && eff.active) {
    return {
      cls: "badge-pass",
      label: t("ACTIVE MEMBER", "正式会员 · 有效"),
      detail: t(
        `Full private terminal active with ${eff.inviteQuota} member invite codes available.`,
        `已激活完整终端权限，当前包含 ${eff.inviteQuota} 个可分享邀请名额。`
      ),
    };
  }
  if (eff.isTrial && eff.active) {
    const expStr = eff.trialExpiresAt ? String(eff.trialExpiresAt).slice(0, 10) : "";
    return {
      cls: "badge-warn",
      label: t(
        `14-DAY TRIAL · ${eff.trialDaysLeft}D LEFT`,
        `14 天试用中 · 剩余 ${eff.trialDaysLeft} 天`
      ),
      detail: t(
        `Your private access-code trial is active${expStr ? ` through ${expStr}` : ""}. Upgrade before expiry to keep your desk and history.`,
        `你的专属准入码试用期正在生效${expStr ? `（截止 ${expStr}）` : ""}。到期前升级会员可保留完整台账与终端权限。`
      ),
    };
  }
  if (eff.trialExpired || eff.status === "expired") {
    return {
      cls: "badge-fail",
      label: t("TRIAL EXPIRED", "试用已到期"),
      detail: t(
        "Your 14-day trial window has ended. Redeem a new member access code or activate membership to continue.",
        "你的 14 天试用窗口已结束。请输入新的正式会员准入码或开通会员以继续使用。"
      ),
    };
  }
  if (eff.status === "revoked") {
    return {
      cls: "badge-fail",
      label: t("ACCESS REVOKED", "权限已停用"),
      detail: t(
        "This access code has been revoked. Contact the club organizer if you believe this is an error.",
        "当前准入码已失效或被撤销；如有疑问请联系俱乐部管理员。"
      ),
    };
  }
  return {
    cls: "",
    label: t("GUEST · NO ACTIVE CODE", "访客 · 未激活准入码"),
    detail: t(
      "Sign in and redeem your per-member access code below to start your 14-day trial or activate membership.",
      "登录后在下方输入你的专属准入码，即可开启 14 天试用期或激活正式会员。"
    ),
  };
}

function formatRedeemError(code) {
  switch (code) {
    case "authentication_required":
      return t("Please sign in first before redeeming an access code.", "请先登录账号后再兑换专属准入码。");
    case "code_revoked":
      return t("This access code has been revoked.", "该准入码已被撤销。");
    case "code_expired":
      return t("This access code has expired.", "该准入码已过兑换有效期。");
    case "code_exhausted":
      return t("This access code has already been claimed.", "该准入码已被使用完。");
    default:
      return t("Invalid access code. Please check and try again.", "准入码无效，请核对后重试。");
  }
}

function formatBillingError(code) {
  switch (code) {
    case "authentication_required":
      return t("Please sign in first to open secure checkout.", "请先登录账号后再进入安全结账页。");
    case "billing_not_configured":
      return t(
        "Online checkout is being finalized. Redeem an access code above or check back shortly.",
        "在线结账通道正在完成配置，请先使用上方专属准入码或稍后再试。"
      );
    case "already_founding_member":
      return t("You already hold a lifetime Founding Member seat.", "你已是终身创始会员，无需重复购买。");
    case "already_active_member":
      return t("You already have an active subscription. Use Manage Subscription to change plans or update billing.", "你已有生效中的订阅，请点击「管理订阅与发票」修改方案或更新支付方式。");
    case "founding_seats_sold_out":
      return t("All 50 Founding Member seats have been claimed.", "前 50 席创始会员名额已全部售罄。");
    case "no_billing_customer":
      return t("No active Stripe billing profile found for this account.", "当前账号暂无可管理的在线订阅账单。");
    default:
      return t("Unable to open checkout right now. Please try again.", "暂时无法打开结账页面，请稍后重试。");
  }
}

function isSafeHttpsRedirect(urlStr) {
  try {
    const parsed = new URL(String(urlStr || ""));
    return parsed.protocol === "https:";
  } catch (_) {
    return false;
  }
}

export function createPageController({ navigateTo }) {
  let unsubStore = null;
  let billingStatus = null;
  let pollTimers = [];

  const clearPollTimers = () => {
    for (const id of pollTimers) clearTimeout(id);
    pollTimers = [];
  };

  return {
    async mount(outlet) {
      const refreshEntitlement = async () => {
        if (!state.sb || !state.user) return false;
        const ent = await fetchServerEntitlement(state.sb);
        if (ent) {
          state.entitlement = ent;
          notifyStore("entitlement");
        }
        return hasPaidMembership(state.user, state.entitlement);
      };

      const refreshBillingStatus = async () => {
        const st = await fetchBillingStatus();
        if (st) {
          billingStatus = st;
          render();
        }
      };

      const renderTierCta = (tier, eff) => {
        const enabled = Boolean(billingStatus?.checkout_enabled);
        const plans = new Set(billingStatus?.available_plans || []);
        const seats = billingStatus?.founding_seats || { claimed: 0, limit: 50, remaining: 50 };

        if (tier.id === "guest") return "";

        if (tier.id === "member") {
          if (eff.tier === "founding" && eff.active) {
            return `<div class="kpi-sub" style="margin-top:10px;">${escapeHtml(t("Included in your Founding seat", "已包含在你的终身创始会员中"))}</div>`;
          }
          if ((eff.tier === "member" && eff.active) || eff.status === "past_due") {
            return `
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
                <button type="button" class="${eff.status === "past_due" ? "btn-primary" : "btn-outline"} compact" id="btn-manage-billing">
                  ${escapeHtml(eff.status === "past_due" ? t("Update Payment Method", "更新支付方式") : t("Manage Subscription & Invoices", "管理订阅与发票"))}
                </button>
              </div>
            `;
          }
          const annualReady = enabled && plans.has("member_annual");
          const monthlyReady = enabled && plans.has("member_monthly");
          return `
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
              <button type="button" class="btn-primary compact" data-checkout-plan="member_annual" ${annualReady ? "" : "disabled"}>
                ${escapeHtml(annualReady ? t("Subscribe Annual (US$180/yr)", "开通年付会员（US$180/年）") : t("Checkout Opening Soon", "在线结账即将开放"))}
              </button>
              ${
                monthlyReady
                  ? `<button type="button" class="btn-outline compact" data-checkout-plan="member_monthly">${escapeHtml(t("Monthly (US$19/mo)", "月付（US$19/月）"))}</button>`
                  : ""
              }
            </div>
          `;
        }

        if (tier.id === "founding") {
          const soldOut = seats.remaining <= 0;
          const foundingReady = enabled && plans.has("founding") && !soldOut;
          const seatLine = t(
            `${seats.remaining} of ${seats.limit} Founding seats remaining`,
            `创始会员剩余 ${seats.remaining} / ${seats.limit} 席`
          );
          if (eff.tier === "founding" && eff.active) {
            return `<div class="kpi-sub" style="margin-top:10px;">${escapeHtml(t("Active Lifetime Founding Seat", "已拥有终身创始席位"))}</div>`;
          }
          return `
            <div class="kpi-sub" style="margin-top:10px;">${escapeHtml(seatLine)}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
              <button type="button" class="btn-primary compact" data-checkout-plan="founding" ${foundingReady ? "" : "disabled"}>
                ${escapeHtml(
                  soldOut
                    ? t("Founding Cohort Sold Out", "创始席位已满")
                    : foundingReady
                    ? t("Claim Founding Seat (US$299)", "锁定创始席位（US$299 买断）")
                    : t("Checkout Opening Soon", "在线结账即将开放")
                )}
              </button>
            </div>
          `;
        }
        return "";
      };

      const getActiveTierCardId = (eff) => {
        if (eff.tier === "founding" && eff.active) return "founding";
        if ((eff.tier === "member" || eff.tier === "pro") && (eff.active || eff.status === "past_due")) {
          return "member";
        }
        return "guest";
      };

      const render = () => {
        const eff = getEffectiveMembership(state.user, state.entitlement);
        const isPaid = hasPaidMembership(state.user, state.entitlement);
        const optedIn = Boolean(state.wheelLabOptedIn);
        const statusInfo = formatEntitlementStatus(eff);
        const activeTierId = getActiveTierCardId(eff);
        const paidUntilStr = eff.paidExpiresAt ? String(eff.paidExpiresAt).slice(0, 10) : "";
        const currentPlanHeading =
          eff.tier === "founding" && eff.active
            ? t("Current Plan: Founding Member (Lifetime)", "当前方案：创始会员（终身有效）")
            : (eff.tier === "member" || eff.tier === "pro") && eff.active
            ? t(
                `Current Plan: Member${paidUntilStr ? ` (Active through ${paidUntilStr})` : ""}`,
                `当前方案：正式会员${paidUntilStr ? `（有效期至 ${paidUntilStr}）` : ""}`
              )
            : eff.status === "past_due"
            ? t("Current Plan: Member (Payment Past Due)", "当前方案：正式会员（续费扣款失败）")
            : eff.isTrial && eff.active
            ? t(
                `Current Plan: 14-Day Trial (${eff.trialDaysLeft}d left)`,
                `当前方案：14 天试用（剩余 ${eff.trialDaysLeft} 天）`
              )
            : t("Current Plan: Guest", "当前方案：访客");

        outlet.innerHTML = `
          <section class="route-view active">
            <div class="section-hero">
              <div>
                <div class="route-breadcrumb">${escapeHtml(t("PRIVATE MEMBERSHIP", "会员体系"))}</div>
                <h2>${escapeHtml(t("Public Proof. Private Terminal.", "公开审计证据，私密投研终端。"))}</h2>
                <p>${escapeHtml(
                  t(
                    "OxideQuant is a members-only quant club. Anyone can read the audit evidence; the terminal itself opens with a private access code and a membership.",
                    "OxideQuant 为邀请制投研与量化俱乐部：审计证据全部公开可查，终端需凭专属准入码与会员权限使用。"
                  )
                )}</p>
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header" style="flex-wrap:wrap;gap:8px;">
                <div>
                  <div class="route-breadcrumb">${escapeHtml(t("YOUR CURRENT MEMBERSHIP", "你的当前会员状态"))}</div>
                  <h2 class="card-title">${escapeHtml(currentPlanHeading)}</h2>
                  <span class="card-subtitle">${escapeHtml(statusInfo.detail)}</span>
                </div>
                <span class="badge ${statusInfo.cls}">${escapeHtml(statusInfo.label)}</span>
              </div>
              <div class="membership-tier-body" style="padding-top:12px;">
                ${
                  state.user
                    ? `
                      <form id="form-redeem-access-code" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                        <input
                          type="text"
                          id="input-member-access-code"
                          class="text-input"
                          placeholder="${escapeHtml(t("Enter per-member access code (e.g. OXQ-XXXX-XXXX)", "输入专属准入码（如 OXQ-XXXX-XXXX）"))}"
                          maxlength="64"
                          style="min-width:260px;flex:1;"
                        />
                        <button type="submit" class="btn-primary compact" id="btn-redeem-access-code">
                          ${escapeHtml(t("Redeem Access Code", "兑换准入码"))}
                        </button>
                      </form>
                    `
                    : `
                      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                        <span style="font-size:12.5px;color:var(--text-secondary);">
                          ${escapeHtml(t("Sign in to bind a per-member access code and track your 14-day trial window across devices.", "登录后即可绑定专属准入码，并在网页与移动端同步 14 天试用与会员状态。"))}
                        </span>
                        <button type="button" class="btn-tonal xs" id="btn-membership-signin">
                          ${escapeHtml(t("Sign In / Create Account", "前往登录 / 注册"))}
                        </button>
                      </div>
                    `
                }
              </div>
            </div>

            <div class="membership-tier-grid">
              ${MEMBERSHIP_TIERS.map((tier) => {
                const isCurrent = tier.id === activeTierId;
                const currentBadge = isCurrent
                  ? `<span class="badge ${eff.status === "past_due" ? "badge-warn" : isPaid ? "badge-pass" : ""}">${escapeHtml(
                      eff.status === "past_due"
                        ? t("PAST DUE", "待补缴")
                        : eff.isTrial && eff.active && tier.id === "guest"
                        ? t("TRIAL ACTIVE", "试用中")
                        : t("CURRENT PLAN", "当前方案")
                    )}</span>`
                  : "";
                return `
                <div class="surface-card membership-tier-card" ${isCurrent ? 'style="border-color:var(--accent);box-shadow:0 0 0 1px var(--accent);"' : ""}>
                  <div class="card-header" style="align-items:flex-start;gap:8px;"><div>
                    <h2 class="card-title">${escapeHtml(t(tier.name, tier.nameZh))}</h2>
                    <span class="card-subtitle">${escapeHtml(t(tier.tagline, tier.taglineZh))}</span>
                  </div>${currentBadge}</div>
                  <div class="membership-tier-body">
                    <div class="kpi-value">${escapeHtml(t(tier.priceLabel, tier.priceLabelZh))}</div>
                    ${tier.altPriceLabel ? `<div class="kpi-sub">${escapeHtml(t(tier.altPriceLabel, tier.altPriceLabelZh))}</div>` : ""}
                    <ul class="membership-feature-list">
                      ${t(tier.features, tier.featuresZh).map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
                    </ul>
                    ${renderTierCta(tier, eff)}
                  </div>
                </div>`;
              }).join("")}
            </div>

            <div class="info-callout legal-checkout-disclosure" role="note">
              <strong>${escapeHtml(state.lang === "zh" ? CHECKOUT_DISCLOSURE.zh.heading : CHECKOUT_DISCLOSURE.en.heading)}</strong>
              <p style="margin:6px 0 8px;font-size:12px;line-height:1.5;color:var(--text-secondary);">${escapeHtml(
                state.lang === "zh" ? CHECKOUT_DISCLOSURE.zh.body : CHECKOUT_DISCLOSURE.en.body
              )}</p>
              <div class="legal-inline-links">
                <a href="${buildRouteHref("terms")}" data-route="terms">${escapeHtml(t("Terms of Service", "服务条款"))}</a>
                <span aria-hidden="true">·</span>
                <a href="${buildRouteHref("privacy")}" data-route="privacy">${escapeHtml(t("Privacy Policy (PIPEDA / BC PIPA)", "隐私政策"))}</a>
                <span aria-hidden="true">·</span>
                <a href="${buildRouteHref("refund")}" data-route="refund">${escapeHtml(t("14-Day Refund & Auto-Renewal", "14天退款与自动续费"))}</a>
                <span aria-hidden="true">·</span>
                <a href="${buildRouteHref("disclaimers")}" data-route="disclaimers">${escapeHtml(t("Disclaimers & CASL", "免责声明与 CASL"))}</a>
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header" style="flex-wrap:wrap;gap:8px;">
                <div>
                  <div class="route-breadcrumb">${escapeHtml(t("ADVANCED DERIVATIVES OPT-IN", "进阶衍生品模块（默认隐藏）"))}</div>
                  <h2 class="card-title">${escapeHtml(t("Wheel Income & Risk-Reward Lab (CSP / Covered Call)", "Wheel 收租与风险回报实验室（卖 Put / 备兑 Call）"))}</h2>
                  <span class="card-subtitle">${escapeHtml(
                    t(
                      "Hidden from regular users by default. Requires an active Membership plus explicit risk opt-in to unlock as a dedicated tab in Portfolio Hub.",
                      "默认不对普通用户开放。需具备有效会员资格并主动确认风险提示（Opt-in）后，才会在投资组合中心显示独立收租与风险回报标签。"
                    )
                  )}</span>
                </div>
                <span class="badge ${isPaid && optedIn ? "badge-pass" : "badge-warn"}">
                  ${escapeHtml(
                    isPaid
                      ? optedIn
                        ? t("OPTED IN", "已开启")
                        : t("MEMBER READY · OPT-IN OFF", "会员可用 · 未开启")
                      : t("MEMBERS ONLY · OPT-IN REQUIRED", "仅限会员 · 需主动开启")
                  )}
                </span>
              </div>
              <div class="membership-tier-body" style="padding-top:12px;">
                ${
                  isPaid
                    ? `
                      <label class="room-checkbox-row" style="align-items:flex-start;">
                        <input type="checkbox" id="chk-wheel-optin" ${optedIn ? "checked" : ""} />
                        <span>${escapeHtml(
                          t(
                            "I understand Cash-Secured Puts and Covered Calls involve assignment risk and capped upside, and I want to enable the Wheel Income & Risk-Reward tab in Portfolio Hub.",
                            "我已知悉现金担保卖 Put（CSP）与备兑卖 Call（CC）涉及接盘下跌风险与上涨收益封顶风险，确认在投资组合中心开启「Wheel 收租与风险回报」独立标签。"
                          )
                        )}</span>
                      </label>
                      ${
                        optedIn
                          ? `<div><button type="button" class="btn-tonal xs" id="btn-open-wheel-lab">${escapeHtml(t("Open Wheel Income & Risk-Reward Lab", "前往 Wheel 收租与风险回报实验室"))}</button></div>`
                          : ""
                      }
                    `
                    : `
                      <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
                        ${escapeHtml(
                          t(
                            "This module is currently locked for non-members so regular investors are not exposed to options workflows. Once your Member or Founding entitlement is active, you can opt in here.",
                            "为避免普通用户误触期权衍生品操作，该模块目前对非会员隐藏。激活正式会员或创始会员权益后，可在此手动开启。"
                          )
                        )}
                      </div>
                    `
                }
              </div>
            </div>

            <div class="surface-card">
              <div class="card-header"><div>
                <h2 class="card-title">${escapeHtml(t("How Membership Works", "会员使用规则"))}</h2>
              </div></div>
              <div class="membership-tier-body">
                <ul class="membership-feature-list">${t(MEMBERSHIP_RULES, MEMBERSHIP_RULES_ZH).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
                <button type="button" class="btn-primary" id="btn-membership-audit">${escapeHtml(t("Open Trade Coach", "打开交易教练"))}</button>
              </div>
            </div>
          </section>`;

        outlet
          .querySelector("#btn-membership-signin")
          ?.addEventListener("click", () => navigateTo("auth"));

        outlet.querySelectorAll("[data-checkout-plan]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            if (!state.user) {
              showToast(formatBillingError("authentication_required"), { tone: "warn" });
              navigateTo("auth");
              return;
            }
            const plan = btn.dataset.checkoutPlan;
            btn.disabled = true;
            try {
              const res = await startStripeCheckout(plan, state.sb);
              if (res.ok && isSafeHttpsRedirect(res.checkout_url)) {
                window.location.assign(res.checkout_url);
              } else {
                showToast(formatBillingError(res.error), { tone: "warn" });
              }
            } finally {
              btn.disabled = false;
            }
          });
        });

        outlet.querySelector("#btn-manage-billing")?.addEventListener("click", async (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          try {
            const res = await openStripeBillingPortal(state.sb);
            if (res.ok && isSafeHttpsRedirect(res.portal_url)) {
              window.location.assign(res.portal_url);
            } else {
              showToast(formatBillingError(res.error), { tone: "warn" });
            }
          } finally {
            btn.disabled = false;
          }
        });

        outlet
          .querySelector("#form-redeem-access-code")
          ?.addEventListener("submit", async (e) => {
            e.preventDefault();
            const inp = outlet.querySelector("#input-member-access-code");
            const btn = outlet.querySelector("#btn-redeem-access-code");
            const rawCode = String(inp?.value || "").trim();
            if (!rawCode) {
              showToast(t("Enter an access code first", "请先输入专属准入码"), { tone: "warn" });
              return;
            }
            if (btn) btn.disabled = true;
            try {
              const res = await redeemMemberAccessCode(rawCode, state.sb);
              if (res.ok) {
                state.entitlement = res.entitlement;
                notifyStore("entitlement");
                if (inp) inp.value = "";
                showToast(
                  t("Access code activated — entitlement updated", "专属准入码已激活 — 会员权益已更新"),
                  { tone: "success" }
                );
                render();
              } else {
                showToast(formatRedeemError(res.error), { tone: "warn" });
              }
            } finally {
              if (btn) btn.disabled = false;
            }
          });

        outlet
          .querySelector("#btn-membership-audit")
          ?.addEventListener("click", () => navigateTo("coach"));

        outlet.querySelector("#chk-wheel-optin")?.addEventListener("change", (e) => {
          const next = Boolean(e.target.checked);
          state.wheelLabOptedIn = next;
          try {
            localStorage.setItem(WHEEL_OPTIN_STORAGE_KEY, next ? "1" : "0");
          } catch (_) {}
          notifyStore("wheel_optin");
          showToast(
            next
              ? t("Enabled Wheel Income & Risk-Reward tab in Portfolio Hub", "已在投资组合中心开启「Wheel 收租与风险回报」标签")
              : t("Hidden Wheel Income & Risk-Reward tab", "已关闭并隐藏「Wheel 收租与风险回报」标签"),
            { tone: "info" }
          );
          render();
        });

        outlet.querySelector("#btn-open-wheel-lab")?.addEventListener("click", () => {
          state.portfolioActiveSubtab = "wheel";
          navigateTo("portfolio");
        });
      };

      // Handle Stripe Checkout return query flags cleanly & strip sticky URL params
      let shouldPollEntitlement = false;
      try {
        const urlObj = new URL(window.location.href);
        const ck = urlObj.searchParams.get("checkout");
        if (ck === "success") {
          shouldPollEntitlement = true;
          showToast(
            t(
              "Payment received — syncing your membership entitlement...",
              "支付已完成 — 正在同步你的会员权益..."
            ),
            { tone: "success" }
          );
        } else if (ck === "cancelled") {
          showToast(t("Checkout cancelled — no charge was made.", "已取消结账，未产生任何扣款。"), {
            tone: "info",
          });
        }
        if (ck) {
          urlObj.searchParams.delete("checkout");
          urlObj.searchParams.delete("plan");
          window.history.replaceState(null, "", `${urlObj.pathname}${urlObj.search}${urlObj.hash}`);
        }
      } catch (_) {}

      render();
      const immediatePaid = await refreshEntitlement();
      refreshBillingStatus();
      if (shouldPollEntitlement && !immediatePaid) {
        for (const delayMs of [2000, 4500, 8000]) {
          const tid = setTimeout(async () => {
            const paid = await refreshEntitlement();
            if (paid) {
              clearPollTimers();
              refreshBillingStatus();
            }
          }, delayMs);
          pollTimers.push(tid);
        }
      }
      unsubStore = subscribeStore((topic) => {
        if (topic === "lang" || topic === "auth" || topic === "wheel_optin" || topic === "entitlement") {
          render();
        }
      });
    },
    unmount() {
      clearPollTimers();
      if (unsubStore) unsubStore();
      unsubStore = null;
    },
  };
}
