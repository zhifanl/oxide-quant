use crate::strategies::strategy_catalog;
use crate::types::{
    AssetSector, CatalogResponse, ExecutionRiskConfig, MarketInstrument, StrategyParameters,
};

pub fn infer_sector_for_symbol(symbol: &str) -> AssetSector {
    let upper = symbol.to_uppercase();
    if let Some(inst) = market_instruments().into_iter().find(|i| i.symbol == upper) {
        return inst.sector;
    }
    if upper.starts_with("STRESS-") {
        AssetSector::StressScenario
    } else if upper.ends_with("-USD") || upper.ends_with("USDT") {
        AssetSector::CryptoSpot
    } else {
        AssetSector::BroadMarketEtf
    }
}

pub fn lookup_instrument_meta(symbol: &str) -> (String, String, f64) {
    let upper = symbol.to_uppercase();
    if let Some(inst) = market_instruments().into_iter().find(|i| i.symbol == upper) {
        return (
            inst.name.to_string(),
            inst.sector_label.to_string(),
            inst.trading_days_per_year,
        );
    }
    let sector = infer_sector_for_symbol(&upper);
    (
        format!("{upper} (Custom Ticker)"),
        sector.label().to_string(),
        sector.trading_days_per_year(),
    )
}

pub fn market_instruments() -> Vec<MarketInstrument> {
    let item = |symbol: &'static str,
                name: &'static str,
                sector: AssetSector,
                provider: &'static str| MarketInstrument {
        symbol,
        name,
        sector,
        sector_label: sector.label(),
        provider,
        trading_days_per_year: sector.trading_days_per_year(),
    };

    vec![
        // Broad & Sector Benchmark ETFs
        item(
            "SPY",
            "SPDR S&P 500 ETF Trust",
            AssetSector::BroadMarketEtf,
            "Live Adjusted Equities CDN",
        ),
        item(
            "QQQ",
            "Invesco QQQ Trust (Nasdaq-100)",
            AssetSector::BroadMarketEtf,
            "Live Adjusted Equities CDN",
        ),
        item(
            "XLK",
            "Technology Select Sector SPDR",
            AssetSector::BroadMarketEtf,
            "Live Adjusted Equities CDN",
        ),
        item(
            "XLV",
            "Health Care Select Sector SPDR",
            AssetSector::BroadMarketEtf,
            "Live Adjusted Equities CDN",
        ),
        item(
            "XLY",
            "Consumer Discretionary SPDR",
            AssetSector::BroadMarketEtf,
            "Live Adjusted Equities CDN",
        ),
        // Information Technology & Enterprise Software
        item(
            "MSFT",
            "Microsoft Corporation",
            AssetSector::InformationTechnology,
            "Live Adjusted Equities CDN",
        ),
        item(
            "IBM",
            "International Business Machines",
            AssetSector::InformationTechnology,
            "Live Adjusted Equities CDN",
        ),
        item(
            "CRM",
            "Salesforce Inc.",
            AssetSector::InformationTechnology,
            "Live Adjusted Equities CDN",
        ),
        // Technology & Semiconductors
        item(
            "NVDA",
            "NVIDIA Corporation",
            AssetSector::TechnologySemis,
            "Live Adjusted Equities CDN",
        ),
        item(
            "AAPL",
            "Apple Inc.",
            AssetSector::TechnologySemis,
            "Live Adjusted Equities CDN",
        ),
        item(
            "AVGO",
            "Broadcom Inc.",
            AssetSector::TechnologySemis,
            "Live Adjusted Equities CDN",
        ),
        // Healthcare & Pharmaceuticals
        item(
            "LLY",
            "Eli Lilly and Company",
            AssetSector::Healthcare,
            "Live Adjusted Equities CDN",
        ),
        item(
            "UNH",
            "UnitedHealth Group Inc.",
            AssetSector::Healthcare,
            "Live Adjusted Equities CDN",
        ),
        item(
            "JNJ",
            "Johnson & Johnson",
            AssetSector::Healthcare,
            "Live Adjusted Equities CDN",
        ),
        // Consumer (Discretionary & Staples)
        item(
            "AMZN",
            "Amazon.com Inc.",
            AssetSector::Consumer,
            "Live Adjusted Equities CDN",
        ),
        item(
            "COST",
            "Costco Wholesale Corp.",
            AssetSector::Consumer,
            "Live Adjusted Equities CDN",
        ),
        item(
            "WMT",
            "Walmart Inc.",
            AssetSector::Consumer,
            "Live Adjusted Equities CDN",
        ),
        item(
            "MCD",
            "McDonald's Corporation",
            AssetSector::Consumer,
            "Live Adjusted Equities CDN",
        ),
        // 24/7 Crypto Spot (Binance Vision CDN + Coinbase Exchange)
        item(
            "BTC-USD",
            "Bitcoin / USD Spot",
            AssetSector::CryptoSpot,
            "Binance Vision / Coinbase",
        ),
        item(
            "ETH-USD",
            "Ethereum / USD Spot",
            AssetSector::CryptoSpot,
            "Binance Vision / Coinbase",
        ),
        item(
            "SOL-USD",
            "Solana / USD Spot",
            AssetSector::CryptoSpot,
            "Binance Vision / Coinbase",
        ),
        // Explicit Opt-In Controlled Stress Scenario
        item(
            "STRESS-REGIME",
            "Multi-Regime Controlled Stress Benchmark",
            AssetSector::StressScenario,
            "Deterministic Stress Generator",
        ),
    ]
}

pub fn default_catalog() -> CatalogResponse {
    CatalogResponse {
        engine_version: env!("CARGO_PKG_VERSION"),
        execution_model: "Strict T+1 Next-Bar Open + Spread & Sqrt Volume Impact",
        strategies: strategy_catalog(),
        default_params: StrategyParameters::default(),
        default_risk: ExecutionRiskConfig::default(),
        instruments: market_instruments(),
    }
}
