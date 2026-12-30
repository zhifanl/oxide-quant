use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
pub struct DripProjectionRequest {
    pub initial_investment_usd: f64,
    #[serde(default)]
    pub monthly_contribution_usd: f64,
    pub starting_yield_pct: f64,
    #[serde(default = "default_div_growth")]
    pub dividend_growth_pct: f64,
    #[serde(default = "default_price_growth")]
    pub price_growth_pct: f64,
    #[serde(default = "default_years")]
    pub years: usize,
    #[serde(default = "default_reinvest")]
    pub reinvest_dividends: bool,
    #[serde(default)]
    pub dividend_tax_rate_pct: f64,
    #[serde(default)]
    pub fcf_payout_ratio_pct: Option<f64>,
}

fn default_div_growth() -> f64 {
    6.5
}
fn default_price_growth() -> f64 {
    6.0
}
fn default_years() -> usize {
    20
}
fn default_reinvest() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
pub struct DripYearPoint {
    pub year: usize,
    pub total_contributed_usd: f64,
    pub portfolio_value_drip_usd: f64,
    pub portfolio_value_no_drip_usd: f64,
    pub annual_dividend_usd: f64,
    pub monthly_dividend_usd: f64,
    pub cumulative_dividends_usd: f64,
    pub yield_on_cost_pct: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DripProjectionReport {
    pub years: usize,
    pub total_contributed_usd: f64,
    pub final_value_drip_usd: f64,
    pub final_value_no_drip_usd: f64,
    pub drip_compounding_bonus_usd: f64,
    pub final_annual_dividend_usd: f64,
    pub final_monthly_dividend_usd: f64,
    pub cumulative_dividends_usd: f64,
    pub final_yield_on_cost_pct: f64,
    pub payout_safety_badge: String,
    pub schedule: Vec<DripYearPoint>,
}

pub fn compute_drip_income_projection(req: &DripProjectionRequest) -> DripProjectionReport {
    let horizon = req.years.clamp(1, 40);
    let init_cap = req.initial_investment_usd.max(0.0);
    let monthly_dca = req.monthly_contribution_usd.max(0.0);
    let init_yield = req.starting_yield_pct.clamp(0.0, 25.0) / 100.0;
    let div_g = req.dividend_growth_pct.clamp(-15.0, 25.0) / 100.0;
    let px_g = req.price_growth_pct.clamp(-10.0, 25.0) / 100.0;
    let tax_keep = 1.0 - req.dividend_tax_rate_pct.clamp(0.0, 50.0) / 100.0;

    let mut share_price = 100.0_f64;
    let mut dps_annual = share_price * init_yield;
    let mut shares_drip = if share_price > 0.0 {
        init_cap / share_price
    } else {
        0.0
    };
    let mut shares_nodrip = shares_drip;
    let mut cash_div_drip = 0.0_f64;
    let mut cash_div_nodrip = 0.0_f64;
    let mut total_contributed = init_cap;
    let mut cumulative_divs = 0.0_f64;

    let mut schedule = Vec::with_capacity(horizon);

    for yr in 1..=horizon {
        let mut yr_div_drip = 0.0;
        let q_px_mult = (1.0 + px_g).powf(0.25);

        for _q in 0..4 {
            // 3 months of DCA per quarter
            let q_contrib = monthly_dca * 3.0;
            if q_contrib > 0.0 {
                total_contributed += q_contrib;
                shares_drip += q_contrib / share_price;
                shares_nodrip += q_contrib / share_price;
            }

            let q_div_per_share = (dps_annual / 4.0) * tax_keep;
            let q_div_drip = shares_drip * q_div_per_share;
            let q_div_nodrip = shares_nodrip * q_div_per_share;

            yr_div_drip += q_div_drip;
            cumulative_divs += q_div_drip;
            cash_div_nodrip += q_div_nodrip;

            if req.reinvest_dividends && share_price > 0.0 {
                shares_drip += q_div_drip / share_price;
            } else {
                cash_div_drip += q_div_drip;
            }
            share_price *= q_px_mult;
        }

        dps_annual *= 1.0 + div_g;

        let val_drip = shares_drip * share_price + cash_div_drip;
        let val_nodrip = shares_nodrip * share_price + cash_div_nodrip;
        let yoc = if total_contributed > 0.0 {
            (yr_div_drip / total_contributed) * 100.0
        } else {
            0.0
        };

        schedule.push(DripYearPoint {
            year: yr,
            total_contributed_usd: (total_contributed * 100.0).round() / 100.0,
            portfolio_value_drip_usd: (val_drip * 100.0).round() / 100.0,
            portfolio_value_no_drip_usd: (val_nodrip * 100.0).round() / 100.0,
            annual_dividend_usd: (yr_div_drip * 100.0).round() / 100.0,
            monthly_dividend_usd: ((yr_div_drip / 12.0) * 100.0).round() / 100.0,
            cumulative_dividends_usd: (cumulative_divs * 100.0).round() / 100.0,
            yield_on_cost_pct: (yoc * 100.0).round() / 100.0,
        });
    }

    let last = schedule.last().cloned().unwrap_or(DripYearPoint {
        year: horizon,
        total_contributed_usd: total_contributed,
        portfolio_value_drip_usd: init_cap,
        portfolio_value_no_drip_usd: init_cap,
        annual_dividend_usd: 0.0,
        monthly_dividend_usd: 0.0,
        cumulative_dividends_usd: 0.0,
        yield_on_cost_pct: 0.0,
    });

    let safety = match req.fcf_payout_ratio_pct {
        Some(p) if p > 90.0 => "ELEVATED PAYOUT RISK (>90% FCF)".to_string(),
        Some(p) if p > 65.0 => "MODERATE FCF COVERAGE (65-90%)".to_string(),
        Some(p) if p > 0.0 => "WELL-COVERED BY FCF (<65%)".to_string(),
        _ => "PORTFOLIO BLENDED INCOME".to_string(),
    };

    DripProjectionReport {
        years: horizon,
        total_contributed_usd: last.total_contributed_usd,
        final_value_drip_usd: last.portfolio_value_drip_usd,
        final_value_no_drip_usd: last.portfolio_value_no_drip_usd,
        drip_compounding_bonus_usd: ((last.portfolio_value_drip_usd
            - last.portfolio_value_no_drip_usd)
            * 100.0)
            .round()
            / 100.0,
        final_annual_dividend_usd: last.annual_dividend_usd,
        final_monthly_dividend_usd: last.monthly_dividend_usd,
        cumulative_dividends_usd: last.cumulative_dividends_usd,
        final_yield_on_cost_pct: last.yield_on_cost_pct,
        payout_safety_badge: safety,
        schedule,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drip_strictly_outperforms_cash_dividends_over_20_years() {
        let rep = compute_drip_income_projection(&DripProjectionRequest {
            initial_investment_usd: 50_000.0,
            monthly_contribution_usd: 500.0,
            starting_yield_pct: 3.5,
            dividend_growth_pct: 7.0,
            price_growth_pct: 6.5,
            years: 20,
            reinvest_dividends: true,
            dividend_tax_rate_pct: 15.0,
            fcf_payout_ratio_pct: Some(42.0),
        });
        assert_eq!(rep.schedule.len(), 20);
        assert!(rep.final_value_drip_usd > rep.final_value_no_drip_usd);
        assert!(rep.drip_compounding_bonus_usd > 0.0);
        assert!(rep.final_yield_on_cost_pct > 3.5);
    }
}
