use crate::strategies::strategy_catalog;
use crate::types::{AssetSector, CatalogResponse, ExecutionRiskConfig, StrategyParameters};

/// Classifies any symbol dynamically by structural market convention (zero hardcoded tickers).
pub fn infer_sector_for_symbol(symbol: &str) -> AssetSector {
    let upper = symbol.trim().to_uppercase();
    if upper.starts_with("STRESS-") {
        AssetSector::StressScenario
    } else if upper.ends_with("-USD") || upper.ends_with("USDT") {
        AssetSector::CryptoSpot
    } else if upper.len() == 5 && upper.ends_with('X') {
        AssetSector::MutualFund
    } else {
        AssetSector::ListedEquity
    }
}

/// Fallback dynamic metadata when live exchange/quote metadata is not provided by the caller.
pub fn lookup_instrument_meta(symbol: &str) -> (String, String, f64) {
    let upper = symbol.trim().to_uppercase();
    let sector = infer_sector_for_symbol(&upper);
    let kind_label = match sector {
        AssetSector::CryptoSpot => "Digital Assets (24/7)",
        AssetSector::MutualFund => "Open-End Mutual Funds",
        AssetSector::StressScenario => "Controlled Stress Lab",
        _ => "Live Listed Security",
    };
    (
        upper,
        kind_label.to_string(),
        sector.trading_days_per_year(),
    )
}

/// Engine metadata containing strictly mathematical strategies and default numeric parameters.
/// Live market securities are discovered dynamically at runtime from live exchange & SEC feeds.
pub fn default_catalog() -> CatalogResponse {
    CatalogResponse {
        engine_version: env!("CARGO_PKG_VERSION"),
        execution_model: "Strict T+1 Next-Bar Open + Spread & Sqrt Volume Impact",
        strategies: strategy_catalog(),
        default_params: StrategyParameters::default(),
        default_risk: ExecutionRiskConfig::default(),
        instruments: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_engine_catalog_holds_zero_hardcoded_securities() {
        let cat = default_catalog();
        assert_eq!(cat.strategies.len(), 5);
        assert!(
            cat.instruments.is_empty(),
            "Backend engine catalog must hold zero hardcoded stock/fund tickers"
        );
        assert_eq!(
            infer_sector_for_symbol("ASSET-USD"),
            AssetSector::CryptoSpot
        );
        assert_eq!(infer_sector_for_symbol("FUNDX"), AssetSector::MutualFund);
    }
}
