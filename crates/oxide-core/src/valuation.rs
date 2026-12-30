use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
pub struct DcfRequest {
    pub symbol: String,
    pub current_price: f64,
    pub fcf_ttm: f64,
    pub cash_and_equivalents: f64,
    pub total_debt: f64,
    pub diluted_shares: f64,
    #[serde(default = "default_wacc")]
    pub wacc_pct: f64,
    #[serde(default = "default_fcf_growth")]
    pub fcf_growth_pct: f64,
    #[serde(default = "default_terminal_growth")]
    pub terminal_growth_pct: f64,
    #[serde(default = "default_margin_of_safety_target")]
    pub target_margin_of_safety_pct: f64,
}

fn default_wacc() -> f64 {
    9.0
}
fn default_fcf_growth() -> f64 {
    10.0
}
fn default_terminal_growth() -> f64 {
    2.75
}
fn default_margin_of_safety_target() -> f64 {
    20.0
}

#[derive(Debug, Clone, Serialize)]
pub struct DcfProjectionYear {
    pub year: usize,
    pub growth_rate_pct: f64,
    pub projected_fcf: f64,
    pub discounted_fcf: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DcfSensitivityRow {
    pub wacc_pct: f64,
    pub values: Vec<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DcfReport {
    pub symbol: String,
    pub current_price: f64,
    pub fair_value_per_share: f64,
    pub upside_downside_pct: f64,
    pub buy_below_price: f64,
    pub enterprise_value: f64,
    pub equity_value: f64,
    pub pv_stage1_fcf: f64,
    pub pv_terminal_value: f64,
    pub terminal_value_share_pct: f64,
    pub reverse_dcf_implied_cagr_pct: Option<f64>,
    pub valuation_verdict: String,
    pub valuation_summary: String,
    pub projections: Vec<DcfProjectionYear>,
    pub sensitivity_terminal_growths_pct: Vec<f64>,
    pub sensitivity_matrix: Vec<DcfSensitivityRow>,
}

const MIN_FCF_GROWTH_PCT: f64 = -25.0;
const MAX_FCF_GROWTH_PCT: f64 = 60.0;

fn evaluate_dcf_fair_value(
    fcf_ttm: f64,
    cash: f64,
    debt: f64,
    shares: f64,
    wacc_pct: f64,
    fcf_growth_pct: f64,
    terminal_growth_pct: f64,
) -> (f64, f64, f64, f64, f64, Vec<DcfProjectionYear>) {
    let safe_shares = shares.max(1.0);
    let safe_g = terminal_growth_pct.clamp(0.5, 5.5);
    let safe_wacc = wacc_pct.max(safe_g + 1.0).clamp(4.0, 22.0);
    let wacc = safe_wacc / 100.0;
    let g_term = safe_g / 100.0;
    let g_init = fcf_growth_pct.clamp(MIN_FCF_GROWTH_PCT, MAX_FCF_GROWTH_PCT) / 100.0;

    let mut cur_fcf = fcf_ttm;
    let mut pv_stage1 = 0.0;
    let mut projections = Vec::with_capacity(10);

    for yr in 1..=10 {
        let rate = if yr <= 5 {
            g_init
        } else {
            // Smooth linear fade from initial growth rate to terminal rate across years 6..10
            let t = (yr - 5) as f64 / 5.0;
            g_init + (g_term - g_init) * t
        };
        cur_fcf *= 1.0 + rate;
        let disc = cur_fcf / (1.0 + wacc).powi(yr as i32);
        pv_stage1 += disc;
        projections.push(DcfProjectionYear {
            year: yr,
            growth_rate_pct: (rate * 1000.0).round() / 10.0,
            projected_fcf: cur_fcf,
            discounted_fcf: disc,
        });
    }

    let tv = (cur_fcf * (1.0 + g_term)) / (wacc - g_term);
    let pv_tv = tv / (1.0 + wacc).powi(10);
    let ev = pv_stage1 + pv_tv;
    let eq_val = (ev + cash - debt).max(0.0);
    let fair_per_share = eq_val / safe_shares;

    (fair_per_share, ev, eq_val, pv_stage1, pv_tv, projections)
}

/// Solves for the exact Stage-1 annual FCF growth rate implied by the current market price via bisection.
fn solve_reverse_dcf_cagr(
    target_price: f64,
    fcf_ttm: f64,
    cash: f64,
    debt: f64,
    shares: f64,
    wacc_pct: f64,
    terminal_growth_pct: f64,
) -> Option<f64> {
    if !(target_price > 0.0 && fcf_ttm > 0.0 && shares > 0.0) {
        return None;
    }
    let mut lo = MIN_FCF_GROWTH_PCT;
    let mut hi = MAX_FCF_GROWTH_PCT;

    let (v_lo, _, _, _, _, _) = evaluate_dcf_fair_value(
        fcf_ttm,
        cash,
        debt,
        shares,
        wacc_pct,
        lo,
        terminal_growth_pct,
    );
    let (v_hi, _, _, _, _, _) = evaluate_dcf_fair_value(
        fcf_ttm,
        cash,
        debt,
        shares,
        wacc_pct,
        hi,
        terminal_growth_pct,
    );

    if target_price <= v_lo {
        return Some(lo);
    }
    if target_price >= v_hi {
        return Some(hi);
    }

    for _ in 0..48 {
        let mid = 0.5 * (lo + hi);
        let (v_mid, _, _, _, _, _) = evaluate_dcf_fair_value(
            fcf_ttm,
            cash,
            debt,
            shares,
            wacc_pct,
            mid,
            terminal_growth_pct,
        );
        if v_mid < target_price {
            lo = mid;
        } else {
            hi = mid;
        }
    }

    Some(((0.5 * (lo + hi)) * 100.0).round() / 100.0)
}

pub fn compute_dcf_and_reverse_dcf(req: &DcfRequest) -> DcfReport {
    let price = req.current_price.max(0.01);
    let wacc = req.wacc_pct.clamp(5.0, 20.0);
    let term_g = req.terminal_growth_pct.clamp(1.0, (wacc - 1.0).max(1.0));
    let fcf_g = req
        .fcf_growth_pct
        .clamp(MIN_FCF_GROWTH_PCT, MAX_FCF_GROWTH_PCT);
    let mos_target = req.target_margin_of_safety_pct.clamp(0.0, 50.0);

    let (fair_val, ev, eq_val, pv_s1, pv_tv, projections) = evaluate_dcf_fair_value(
        req.fcf_ttm,
        req.cash_and_equivalents,
        req.total_debt,
        req.diluted_shares,
        wacc,
        fcf_g,
        term_g,
    );

    let upside_pct = if price > 0.0 {
        ((fair_val - price) / price) * 100.0
    } else {
        0.0
    };
    let buy_below = fair_val * (1.0 - mos_target / 100.0);
    let tv_share_pct = if ev.abs() > 1e-6 {
        ((pv_tv / ev) * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };

    let implied_cagr = solve_reverse_dcf_cagr(
        price,
        req.fcf_ttm,
        req.cash_and_equivalents,
        req.total_debt,
        req.diluted_shares,
        wacc,
        term_g,
    );

    let wacc_steps = [-1.0, -0.5, 0.0, 0.5, 1.0];
    let g_steps = [-0.5, -0.25, 0.0, 0.25, 0.5];
    let sens_gs: Vec<f64> = g_steps
        .iter()
        .map(|dg| (((term_g + dg).clamp(0.5, 5.0)) * 100.0).round() / 100.0)
        .collect();

    let mut sens_matrix = Vec::with_capacity(wacc_steps.len());
    for dw in wacc_steps {
        let row_w = ((wacc + dw).clamp(5.0, 20.0) * 100.0).round() / 100.0;
        let vals = sens_gs
            .iter()
            .map(|&col_g| {
                let (fv, _, _, _, _, _) = evaluate_dcf_fair_value(
                    req.fcf_ttm,
                    req.cash_and_equivalents,
                    req.total_debt,
                    req.diluted_shares,
                    row_w,
                    fcf_g,
                    col_g,
                );
                (fv * 100.0).round() / 100.0
            })
            .collect();
        sens_matrix.push(DcfSensitivityRow {
            wacc_pct: row_w,
            values: vals,
        });
    }

    let (verdict, summary) = if req.fcf_ttm <= 0.0 {
        (
            "NEGATIVE FCF — UNSUITABLE FOR DCF".to_string(),
            "Trailing Free Cash Flow is negative; evaluate via Revenue/Sales multiples and balance-sheet cash runway instead of DCF.".to_string(),
        )
    } else if upside_pct >= mos_target {
        (
            "UNDERVALUED (MARGIN OF SAFETY)".to_string(),
            format!(
                "Intrinsic fair value (${fair_val:.2}) sits {upside_pct:+.1}% above spot (${price:.2}), clearing your {mos_target:.0}% Margin-of-Safety hurdle. Market currently prices in {:.1}% annual FCF growth.",
                implied_cagr.unwrap_or(fcf_g)
            ),
        )
    } else if upside_pct >= -10.0 {
        (
            "FAIRLY VALUED".to_string(),
            format!(
                "Spot price (${price:.2}) tracks intrinsic value (${fair_val:.2}, {upside_pct:+.1}%). Market embeds {:.1}% Stage-1 annual FCF growth at a {wacc:.1}% WACC.",
                implied_cagr.unwrap_or(fcf_g)
            ),
        )
    } else {
        (
            "PREMIUM / HIGH EXPECTATIONS".to_string(),
            format!(
                "Spot price (${price:.2}) embeds {:.1}% annual FCF growth vs. your {fcf_g:.1}% base assumption ({upside_pct:+.1}% vs. fair value ${fair_val:.2}).",
                implied_cagr.unwrap_or(fcf_g)
            ),
        )
    };

    DcfReport {
        symbol: req.symbol.to_uppercase(),
        current_price: (price * 100.0).round() / 100.0,
        fair_value_per_share: (fair_val * 100.0).round() / 100.0,
        upside_downside_pct: (upside_pct * 100.0).round() / 100.0,
        buy_below_price: (buy_below * 100.0).round() / 100.0,
        enterprise_value: ev,
        equity_value: eq_val,
        pv_stage1_fcf: pv_s1,
        pv_terminal_value: pv_tv,
        terminal_value_share_pct: (tv_share_pct * 10.0).round() / 10.0,
        reverse_dcf_implied_cagr_pct: implied_cagr,
        valuation_verdict: verdict,
        valuation_summary: summary,
        projections,
        sensitivity_terminal_growths_pct: sens_gs,
        sensitivity_matrix: sens_matrix,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reverse_dcf_exact_roundtrip_and_wacc_monotonicity() {
        let base = DcfRequest {
            symbol: "TEST".to_string(),
            current_price: 150.0,
            fcf_ttm: 10_000_000_000.0,
            cash_and_equivalents: 20_000_000_000.0,
            total_debt: 10_000_000_000.0,
            diluted_shares: 1_000_000_000.0,
            wacc_pct: 9.0,
            fcf_growth_pct: 10.0,
            terminal_growth_pct: 2.5,
            target_margin_of_safety_pct: 20.0,
        };
        let rep = compute_dcf_and_reverse_dcf(&base);
        assert!(rep.fair_value_per_share > 0.0);
        let implied = rep
            .reverse_dcf_implied_cagr_pct
            .expect("implied CAGR must exist");

        let check_req = DcfRequest {
            fcf_growth_pct: implied,
            ..base.clone()
        };
        let check_rep = compute_dcf_and_reverse_dcf(&check_req);
        let rel_err =
            (check_rep.fair_value_per_share - base.current_price).abs() / base.current_price;
        assert!(
            rel_err < 0.005,
            "Reverse DCF roundtrip mismatch: fair={} vs spot={}",
            check_rep.fair_value_per_share,
            base.current_price
        );

        let higher_wacc = DcfRequest {
            wacc_pct: 11.0,
            ..base
        };
        let rep_hi = compute_dcf_and_reverse_dcf(&higher_wacc);
        assert!(
            rep_hi.fair_value_per_share < rep.fair_value_per_share,
            "Higher WACC must strictly reduce intrinsic value"
        );
    }
}
