use crate::market_provider::fetch_live_universe;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    http::{HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{Duration as ChronoDuration, Utc};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering;
use std::time::Duration;

const SEC_USER_AGENT: &str = concat!(
    "OxideQuantLiveResearch/",
    env!("CARGO_PKG_VERSION"),
    " (live-edgar-institutional-engine@oxidequant.org)"
);
const EDGE_INTEL_FALLBACK_URL: &str = "https://oxide-quant.zhifanli2000.workers.dev/api/intel";

#[derive(Debug, Default, Deserialize)]
pub struct IntelQuery {
    pub action: Option<String>,
    pub q: Option<String>,
    pub cik: Option<String>,
    pub symbol: Option<String>,
    pub category: Option<String>,
    pub page: Option<usize>,
    pub days: Option<i64>,
    pub limit: Option<usize>,
}

/// Maps each institutional category ID to generic legal/regulatory entity-structure facets
/// for querying live SEC EDGAR EFTS Form 13F-HR filings (strictly zero hardcoded firm names or CIKs).
fn category_efts_facets(category: &str) -> (&'static str, &'static [&'static str], &'static str) {
    match category {
        "asset_managers" => (
            "Global Asset Managers & Advisers",
            &[
                "ASSET MANAGEMENT",
                "INVESTMENT MANAGEMENT",
                "ADVISORS",
                "TRUST",
            ],
            "13F-HR",
        ),
        "hedge_funds" => (
            "Multi-Strategy & Long/Short Funds",
            &[
                "CAPITAL MANAGEMENT",
                "PARTNERS LP",
                "FUND MANAGEMENT",
                "MANAGEMENT LP",
            ],
            "13F-HR",
        ),
        "quant_systematic" => (
            "Quantitative & Systematic Desks",
            &[
                "QUANTITATIVE",
                "SYSTEMATIC",
                "TECHNOLOGIES",
                "ANALYTICS",
                "ALGORITHMIC",
            ],
            "13F-HR",
        ),
        "pensions_sovereign" => (
            "Public Pensions & Retirement Boards",
            &[
                "RETIREMENT",
                "PENSION",
                "TEACHERS",
                "EMPLOYEES",
                "INVESTMENT BOARD",
            ],
            "13F-HR",
        ),
        "endowments_foundations" => (
            "University Endowments & Foundations",
            &[
                "UNIVERSITY",
                "ENDOWMENT",
                "FOUNDATION",
                "COLLEGE",
                "INSTITUTE",
            ],
            "13F-HR",
        ),
        "banks_insurers" => (
            "Banks, Insurers & Capital Markets",
            &["BANK", "BANCORP", "INSURANCE", "SECURITIES", "FINANCIAL"],
            "13F-HR",
        ),
        "family_offices" => (
            "Family Offices & Private Wealth",
            &["FAMILY", "WEALTH MANAGEMENT", "PRIVATE WEALTH", "FIDUCIARY"],
            "13F-HR",
        ),
        "venture_crossover" => (
            "Venture, Crossover & Sector Specialists",
            &["VENTURES", "VENTURE", "GROWTH", "SCIENCES", "HEALTHCARE"],
            "13F-HR",
        ),
        "amendments_restatements" => (
            "13F-HR/A Restatements & Confidential Unsealings",
            &["CAPITAL", "MANAGEMENT", "ADVISORS", "PARTNERS"],
            "13F-HR/A",
        ),
        _ => (
            "All Live SEC Form 13F-HR Filers",
            &[
                "CAPITAL MANAGEMENT",
                "ASSET MANAGEMENT",
                "INVESTMENT MANAGEMENT",
                "ADVISORS",
                "PARTNERS",
                "RETIREMENT",
                "UNIVERSITY",
                "QUANTITATIVE",
            ],
            "13F-HR",
        ),
    }
}

pub fn infer_institution_category_label(name: &str, form_type: &str) -> &'static str {
    let u = name.to_uppercase();
    if form_type == "13F-HR/A" {
        "13F-HR/A Amendment"
    } else if u.contains("RETIREMENT")
        || u.contains("PENSION")
        || u.contains("TEACHERS")
        || u.contains("INVESTMENT BOARD")
        || u.contains("EMPLOYEES")
    {
        "Pension / Sovereign Board"
    } else if u.contains("UNIVERSITY")
        || u.contains("ENDOWMENT")
        || u.contains("FOUNDATION")
        || u.contains("COLLEGE")
    {
        "Endowment / Foundation"
    } else if u.contains("QUANT")
        || u.contains("SYSTEMATIC")
        || u.contains("TECHNOLOGIES")
        || u.contains("ALGORITHMIC")
        || u.contains("ANALYTICS")
    {
        "Quantitative / Systematic"
    } else if u.contains("BANK")
        || u.contains("BANCORP")
        || u.contains("INSURANCE")
        || u.contains("SECURITIES")
    {
        "Bank / Insurer"
    } else if u.contains("VENTURE") || u.contains("SCIENCES") || u.contains("BIO") {
        "Venture / Crossover"
    } else if u.contains("FAMILY") || u.contains("WEALTH") || u.contains("FIDUCIARY") {
        "Wealth / Family Office"
    } else if u.contains("ASSET MANAGEMENT")
        || u.contains("INVESTMENT MANAGEMENT")
        || u.contains("TRUST")
        || u.contains("ADVISORS")
        || u.contains("ADVISERS")
    {
        "Institutional Asset Manager"
    } else if u.contains("CAPITAL") || u.contains("PARTNERS") || u.contains("LP") {
        "Hedge Fund / Alternative"
    } else {
        "SEC 13F Institutional Manager"
    }
}

fn pad_cik(raw: &str) -> String {
    let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
    format!("{:0>10}", digits)
}

fn url_encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.' {
                (b as char).to_string()
            } else if b == b' ' {
                "%20".to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn normalize_company_name(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    for ch in raw.to_uppercase().chars() {
        if ch.is_ascii_alphanumeric() || ch == ' ' {
            cleaned.push(ch);
        } else {
            cleaned.push(' ');
        }
    }
    let stop = [
        "INC",
        "INCORPORATED",
        "CORP",
        "CORPORATION",
        "CO",
        "COMPANY",
        "LTD",
        "LIMITED",
        "PLC",
        "LP",
        "LLC",
        "HOLDINGS",
        "HLDGS",
        "GROUP",
        "GRP",
        "NV",
        "SA",
        "AG",
        "NEW",
        "THE",
        "CL",
        "CLASS",
        "COM",
        "SHS",
        "ORD",
        "ADR",
        "DEL",
    ];
    cleaned
        .split_whitespace()
        .filter(|w| !stop.contains(w))
        .collect::<Vec<_>>()
        .join(" ")
}

fn is_xml_boundary_byte(b: u8) -> bool {
    matches!(b, b'>' | b' ' | b'\t' | b'\r' | b'\n' | b'/')
}

fn decode_xml_entities(raw: &str) -> String {
    raw.trim()
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&#39;", "'")
}

fn extract_xml_tag(block: &str, tag: &str) -> String {
    let lower = block.to_ascii_lowercase();
    let hay = lower.as_bytes();
    let t_low = tag.to_ascii_lowercase();
    let needle = t_low.as_bytes();
    let t_len = needle.len();
    if t_len == 0 || hay.len() <= t_len {
        return String::new();
    }

    let mut search_from = 0_usize;
    while let Some(rel) = lower[search_from..].find(&t_low) {
        let idx = search_from + rel;
        if idx == 0 {
            search_from = idx + t_len;
            continue;
        }
        let prev = hay[idx - 1];
        let next = hay.get(idx + t_len).copied().unwrap_or(0);
        if (prev == b'<' || prev == b':') && is_xml_boundary_byte(next) {
            let mut scan_back = idx - 1;
            if prev == b':' {
                while scan_back > 0 && hay[scan_back] != b'<' {
                    scan_back -= 1;
                }
            }
            if hay.get(scan_back + 1) == Some(&b'/') {
                search_from = idx + t_len;
                continue;
            }
            let Some(gt_rel) = block[(idx + t_len)..].find('>') else {
                return String::new();
            };
            let open_end = idx + t_len + gt_rel;
            if open_end > 0 && hay[open_end - 1] == b'/' {
                return String::new();
            }
            let content_start = open_end + 1;

            let mut close_search = content_start;
            while let Some(c_rel) = lower[close_search..].find(&t_low) {
                let c_idx = close_search + c_rel;
                let c_prev = hay[c_idx - 1];
                let c_next = hay.get(c_idx + t_len).copied().unwrap_or(0);
                if (c_prev == b'/' || c_prev == b':') && is_xml_boundary_byte(c_next) {
                    if let Some(slash_rel) = lower[content_start..c_idx].rfind("</") {
                        let slash_pos = content_start + slash_rel;
                        if c_idx - slash_pos <= 24 {
                            return decode_xml_entities(&block[content_start..slash_pos]);
                        }
                    }
                }
                close_search = c_idx + t_len;
            }
            return String::new();
        }
        search_from = idx + t_len;
    }
    String::new()
}

#[derive(Default, Clone)]
struct Parsed13fPosition {
    key: String,
    cusip: String,
    issuer: String,
    title_of_class: String,
    value: f64,
    shares: f64,
}

#[derive(Default, Clone)]
struct Parsed13fOption {
    cusip: String,
    issuer: String,
    option_type: &'static str,
    value: f64,
    shares: f64,
}

struct Parsed13fBook {
    positions: Vec<Parsed13fPosition>,
    options: Vec<Parsed13fOption>,
    call_count: usize,
    put_count: usize,
}

fn parse_13f_xml_positions(xml: &str, value_multiplier: f64) -> Parsed13fBook {
    let mut agg: HashMap<String, Parsed13fPosition> = HashMap::new();
    let mut opt_agg: HashMap<String, Parsed13fOption> = HashMap::new();
    let mut call_count = 0_usize;
    let mut put_count = 0_usize;
    let lower = xml.to_ascii_lowercase();
    let hay = lower.as_bytes();
    let mut cursor = 0_usize;

    while cursor < lower.len() {
        let Some(rel_open) = lower[cursor..].find("infotable") else {
            break;
        };
        let abs_pos = cursor + rel_open;
        let prev_ok = abs_pos > 0 && (hay[abs_pos - 1] == b'<' || hay[abs_pos - 1] == b':');
        let next_ok = hay
            .get(abs_pos + 9)
            .copied()
            .map(is_xml_boundary_byte)
            .unwrap_or(false);
        if !prev_ok || !next_ok {
            cursor = abs_pos + 9;
            continue;
        }
        let mut open_start = abs_pos - 1;
        if hay[abs_pos - 1] == b':' {
            while open_start > 0 && hay[open_start] != b'<' {
                open_start -= 1;
            }
        }
        if hay.get(open_start + 1) == Some(&b'/') {
            cursor = abs_pos + 9;
            continue;
        }
        let Some(gt_rel) = xml[(abs_pos + 9)..].find('>') else {
            break;
        };
        let body_start = abs_pos + 9 + gt_rel + 1;

        let mut close_cursor = body_start;
        let mut block_end_opt = None;
        let mut next_cursor = body_start;
        while let Some(c_rel) = lower[close_cursor..].find("infotable") {
            let c_idx = close_cursor + c_rel;
            let c_prev = hay[c_idx - 1];
            let c_next = hay.get(c_idx + 9).copied().unwrap_or(0);
            if (c_prev == b'/' || c_prev == b':') && is_xml_boundary_byte(c_next) {
                if let Some(slash_rel) = lower[body_start..c_idx].rfind("</") {
                    let slash_pos = body_start + slash_rel;
                    if c_idx - slash_pos <= 24 {
                        block_end_opt = Some(slash_pos);
                        next_cursor = xml[(c_idx + 9)..]
                            .find('>')
                            .map(|g| c_idx + 9 + g + 1)
                            .unwrap_or(xml.len());
                        break;
                    }
                }
            }
            close_cursor = c_idx + 9;
        }
        let Some(block_end) = block_end_opt else {
            break;
        };
        let block = &xml[body_start..block_end];
        cursor = next_cursor;

        let issuer = extract_xml_tag(block, "nameOfIssuer");
        let cusip = extract_xml_tag(block, "cusip");
        let title_of_class = extract_xml_tag(block, "titleOfClass");
        let raw_val: f64 = extract_xml_tag(block, "value")
            .replace(',', "")
            .parse()
            .unwrap_or(0.0);
        let val = if raw_val.is_finite() && raw_val >= 0.0 {
            raw_val * value_multiplier
        } else {
            0.0
        };
        let raw_shrs: f64 = extract_xml_tag(block, "sshPrnamt")
            .replace(',', "")
            .parse()
            .unwrap_or(0.0);
        let shrs = if raw_shrs.is_finite() && raw_shrs >= 0.0 {
            raw_shrs
        } else {
            0.0
        };
        let put_call = extract_xml_tag(block, "putCall").to_uppercase();

        if put_call.contains("CALL") || put_call.contains("PUT") {
            let opt_type = if put_call.contains("CALL") {
                call_count += 1;
                "CALL"
            } else {
                put_count += 1;
                "PUT"
            };
            if !issuer.is_empty() && val > 0.0 {
                let opt_key = format!(
                    "{}:{opt_type}",
                    if cusip.is_empty() {
                        normalize_company_name(&issuer)
                    } else {
                        cusip.clone()
                    }
                );
                let entry = opt_agg.entry(opt_key).or_insert_with(|| Parsed13fOption {
                    cusip,
                    issuer,
                    option_type: opt_type,
                    value: 0.0,
                    shares: 0.0,
                });
                entry.value += val;
                entry.shares += if shrs.is_finite() { shrs } else { 0.0 };
            }
            continue;
        }

        if issuer.is_empty() || val <= 0.0 {
            continue;
        }
        let key = if cusip.is_empty() {
            normalize_company_name(&issuer)
        } else {
            cusip.clone()
        };
        let entry = agg.entry(key.clone()).or_insert_with(|| Parsed13fPosition {
            key,
            cusip,
            issuer,
            title_of_class,
            value: 0.0,
            shares: 0.0,
        });
        entry.value += val;
        entry.shares += if shrs.is_finite() { shrs } else { 0.0 };
    }

    let mut positions: Vec<Parsed13fPosition> = agg.into_values().collect();
    positions.sort_by(|a, b| {
        b.value
            .partial_cmp(&a.value)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut options: Vec<Parsed13fOption> = opt_agg.into_values().collect();
    options.sort_by(|a, b| {
        b.value
            .partial_cmp(&a.value)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Parsed13fBook {
        positions,
        options,
        call_count,
        put_count,
    }
}

async fn fetch_accession_13f_xml(
    client: &reqwest::Client,
    numeric_cik: &str,
    accession: &str,
) -> Result<String, String> {
    let acc_no_dash = accession.replace('-', "");
    let dir_url =
        format!("https://www.sec.gov/Archives/edgar/data/{numeric_cik}/{acc_no_dash}/index.json");
    let dir_resp = client
        .get(&dir_url)
        .header("User-Agent", SEC_USER_AGENT)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !dir_resp.status().is_success() {
        return Err(format!("SEC index HTTP {}", dir_resp.status()));
    }
    let dir_json: serde_json::Value = dir_resp.json().await.map_err(|e| e.to_string())?;
    let items = dir_json
        .get("directory")
        .and_then(|d| d.get("item"))
        .and_then(|i| i.as_array())
        .ok_or_else(|| "Missing directory items".to_string())?;

    let xml_name = items
        .iter()
        .filter_map(|it| it.get("name").and_then(|n| n.as_str()))
        .find(|name| {
            let low = name.to_lowercase();
            low.ends_with(".xml") && !low.contains("primary_doc")
        })
        .ok_or_else(|| format!("No 13F informationTable XML in {accession}"))?;

    let xml_url =
        format!("https://www.sec.gov/Archives/edgar/data/{numeric_cik}/{acc_no_dash}/{xml_name}");
    let mut xml_resp = client
        .get(&xml_url)
        .header("User-Agent", SEC_USER_AGENT)
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !xml_resp.status().is_success() {
        return Err(format!("SEC XML HTTP {}", xml_resp.status()));
    }
    const MAX_XML_BYTES: usize = 12 * 1024 * 1024;
    let mut buf = Vec::with_capacity(256 * 1024);
    while let Some(chunk) = xml_resp.chunk().await.map_err(|e| e.to_string())? {
        if buf.len() + chunk.len() > MAX_XML_BYTES {
            let take = MAX_XML_BYTES.saturating_sub(buf.len());
            buf.extend_from_slice(&chunk[..take]);
            break;
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

async fn discover_institutions_native(
    client: &reqwest::Client,
    q: &str,
    category: &str,
    page: usize,
    days: i64,
) -> serde_json::Value {
    let q_trim = q.trim();
    let window_days = days.clamp(30, 1825);
    let page_idx = page.min(20);
    let (cat_label, facets, form_filter) = category_efts_facets(category);

    if !q_trim.is_empty() && q_trim.chars().all(|c| c.is_ascii_digit()) && q_trim.len() >= 4 {
        let cik = pad_cik(q_trim);
        let url = format!("https://data.sec.gov/submissions/CIK{cik}.json");
        if let Ok(resp) = client
            .get(&url)
            .header("User-Agent", SEC_USER_AGENT)
            .timeout(Duration::from_secs(7))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(sub) = resp.json::<serde_json::Value>().await {
                    let name = sub
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("SEC Filer")
                        .to_string();
                    let state_or_country = sub
                        .get("addresses")
                        .and_then(|a| a.get("business"))
                        .and_then(|b| {
                            b.get("stateOrCountryDescription")
                                .or_else(|| b.get("stateOrCountry"))
                        })
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let forms = sub["filings"]["recent"]["form"].as_array();
                    let dates = sub["filings"]["recent"]["filingDate"].as_array();
                    let mut f_date = String::new();
                    let mut f_type = "13F-HR".to_string();
                    if let (Some(fs), Some(ds)) = (forms, dates) {
                        if let Some(idx) = fs.iter().position(|f| {
                            let s = f.as_str().unwrap_or("");
                            s == "13F-HR" || s == "13F-HR/A"
                        }) {
                            f_date = ds
                                .get(idx)
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            f_type = fs
                                .get(idx)
                                .and_then(|v| v.as_str())
                                .unwrap_or("13F-HR")
                                .to_string();
                        }
                    }
                    let inst_cat = infer_institution_category_label(&name, &f_type);
                    return serde_json::json!({
                        "category": category,
                        "category_label": cat_label,
                        "page": 0,
                        "total_estimate": 1,
                        "has_more": false,
                        "institutions": [{
                            "cik": cik,
                            "name": name,
                            "latest_filing_date": f_date,
                            "form_type": f_type,
                            "category_label": inst_cat,
                            "location": state_or_country,
                        }]
                    });
                }
            }
        }
    }

    let now = Utc::now();
    let start = (now - ChronoDuration::days(window_days))
        .format("%Y-%m-%d")
        .to_string();
    let end = now.format("%Y-%m-%d").to_string();
    let offset = page_idx * 40;

    let urls: Vec<String> = if !q_trim.is_empty() {
        let eq = url_encode(q_trim);
        vec![
            format!("https://efts.sec.gov/LATEST/search-index?entityName={eq}&forms=13F-HR,13F-HR/A&dateRange=custom&startdt={start}&enddt={end}&from={offset}&size=50"),
            format!("https://efts.sec.gov/LATEST/search-index?q={eq}&forms=13F-HR,13F-HR/A&dateRange=custom&startdt={start}&enddt={end}&from={offset}&size=50"),
        ]
    } else {
        facets
            .iter()
            .map(|facet| {
                let ef = url_encode(facet);
                let per_from = page_idx * 20;
                format!(
                    "https://efts.sec.gov/LATEST/search-index?entityName={ef}&forms={form_filter}&dateRange=custom&startdt={start}&enddt={end}&from={per_from}&size=35"
                )
            })
            .collect()
    };

    let mut handles = Vec::with_capacity(urls.len());
    for u in urls {
        let cli = client.clone();
        handles.push(tokio::spawn(async move {
            let r = cli
                .get(&u)
                .header("User-Agent", SEC_USER_AGENT)
                .timeout(Duration::from_secs(8))
                .send()
                .await
                .ok()?;
            if r.status().is_success() {
                r.json::<serde_json::Value>().await.ok()
            } else {
                None
            }
        }));
    }

    let mut seen = HashSet::new();
    let mut items = Vec::new();
    let mut total_estimate = 0_u64;
    let q_low = q_trim.to_lowercase();

    for h in handles {
        if let Ok(Some(data)) = h.await {
            let tot = data["hits"]["total"]["value"].as_u64().unwrap_or(0);
            total_estimate = total_estimate.saturating_add(tot);
            if let Some(hits) = data["hits"]["hits"].as_array() {
                for hit in hits {
                    let src = &hit["_source"];
                    let Some(raw_cik) = src["ciks"]
                        .as_array()
                        .and_then(|a| a.first())
                        .and_then(|v| v.as_str())
                    else {
                        continue;
                    };
                    let cik = pad_cik(raw_cik);
                    if !seen.insert(cik.clone()) {
                        continue;
                    }
                    let raw_disp = src["display_names"]
                        .as_array()
                        .and_then(|a| a.first())
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let clean_name = raw_disp
                        .split("(CIK")
                        .next()
                        .unwrap_or(raw_disp)
                        .trim()
                        .to_string();
                    let name = if clean_name.is_empty() {
                        format!("CIK {cik}")
                    } else {
                        clean_name
                    };
                    let f_date = src["file_date"].as_str().unwrap_or("").to_string();
                    let f_type = src["form"]
                        .as_str()
                        .or_else(|| {
                            src["root_forms"]
                                .as_array()
                                .and_then(|a| a.first())
                                .and_then(|v| v.as_str())
                        })
                        .unwrap_or(form_filter)
                        .to_string();
                    let loc = src["biz_locations"]
                        .as_array()
                        .and_then(|a| a.first())
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let cat_tag = infer_institution_category_label(&name, &f_type);
                    let name_match = q_low.is_empty() || name.to_lowercase().contains(&q_low);
                    items.push((
                        name_match,
                        f_date.clone(),
                        serde_json::json!({
                            "cik": cik,
                            "name": name,
                            "latest_filing_date": f_date,
                            "form_type": f_type,
                            "category_label": cat_tag,
                            "location": loc,
                        }),
                    ));
                }
            }
        }
    }

    items.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    let max_out = 48_usize;
    let has_more = items.len() > max_out || total_estimate > ((page_idx + 1) * max_out) as u64;
    let institutions: Vec<serde_json::Value> =
        items.into_iter().take(max_out).map(|x| x.2).collect();

    serde_json::json!({
        "category": category,
        "category_label": cat_label,
        "page": page_idx,
        "window_days": window_days,
        "total_estimate": total_estimate.max(institutions.len() as u64),
        "has_more": has_more,
        "institutions": institutions,
    })
}

async fn fetch_institution_13f_native(
    client: &reqwest::Client,
    raw_cik: &str,
    top_limit: usize,
) -> Result<serde_json::Value, String> {
    let cik = pad_cik(raw_cik);
    let sub_url = format!("https://data.sec.gov/submissions/CIK{cik}.json");
    let sub_resp = client
        .get(&sub_url)
        .header("User-Agent", SEC_USER_AGENT)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !sub_resp.status().is_success() {
        return Err(format!(
            "SEC submissions HTTP {} for CIK {cik}",
            sub_resp.status()
        ));
    }
    let sub: serde_json::Value = sub_resp.json().await.map_err(|e| e.to_string())?;
    let institution_name = sub["name"]
        .as_str()
        .unwrap_or("Institutional Filer")
        .to_string();
    let sic_desc = sub["sicDescription"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Institutional Investment Manager")
        .to_string();
    let location = sub["addresses"]["business"]["city"]
        .as_str()
        .map(|city| {
            let st = sub["addresses"]["business"]["stateOrCountry"]
                .as_str()
                .unwrap_or("");
            if st.is_empty() {
                city.to_string()
            } else {
                format!("{city}, {st}")
            }
        })
        .unwrap_or_default();

    let recent = &sub["filings"]["recent"];
    let forms = recent["form"]
        .as_array()
        .ok_or_else(|| "Missing SEC recent forms".to_string())?;
    let accessions = recent["accessionNumber"]
        .as_array()
        .ok_or_else(|| "Missing SEC accession numbers".to_string())?;
    let filing_dates = recent["filingDate"].as_array();
    let report_dates = recent["reportDate"].as_array();

    let matching_indices: Vec<usize> = forms
        .iter()
        .enumerate()
        .filter_map(|(i, f)| {
            let s = f.as_str().unwrap_or("");
            if s == "13F-HR" || s == "13F-HR/A" {
                Some(i)
            } else {
                None
            }
        })
        .collect();

    let &latest_idx = matching_indices
        .first()
        .ok_or_else(|| format!("{institution_name} (CIK {cik}) has no Form 13F-HR filing"))?;

    let form_type = forms[latest_idx].as_str().unwrap_or("13F-HR").to_string();
    let accession = accessions[latest_idx].as_str().unwrap_or("").to_string();
    let filing_date = filing_dates
        .and_then(|d| d.get(latest_idx))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let report_period = report_dates
        .and_then(|d| d.get(latest_idx))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let numeric_cik = cik.trim_start_matches('0');
    let numeric_cik = if numeric_cik.is_empty() {
        "0"
    } else {
        numeric_cik
    };

    // Skip same-quarter 13F-HR/A amendments so QoQ compares against a genuinely prior reporting period
    let prior_idx = matching_indices.iter().skip(1).copied().find(|&cand_idx| {
        let cand_date = report_dates
            .and_then(|d| d.get(cand_idx))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        report_period.is_empty() || cand_date.is_empty() || cand_date != report_period
    });

    let prior_acc = prior_idx
        .and_then(|pi| accessions.get(pi))
        .and_then(|v| v.as_str())
        .map(String::from);
    let prior_report_period = prior_idx
        .and_then(|pi| report_dates.and_then(|d| d.get(pi)))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let cli_a = client.clone();
    let cli_b = client.clone();
    let cli_c = client.clone();
    let nc_a = numeric_cik.to_string();
    let nc_b = numeric_cik.to_string();
    let acc_a = accession.clone();

    let (latest_xml_res, prior_xml_opt, sec_map) = tokio::join!(
        async move { fetch_accession_13f_xml(&cli_a, &nc_a, &acc_a).await },
        async move {
            if let Some(pa) = prior_acc {
                fetch_accession_13f_xml(&cli_b, &nc_b, &pa).await.ok()
            } else {
                None
            }
        },
        async move {
            let mut map = HashMap::new();
            if let Ok(r) = cli_c
                .get("https://www.sec.gov/files/company_tickers_exchange.json")
                .header("User-Agent", SEC_USER_AGENT)
                .timeout(Duration::from_secs(7))
                .send()
                .await
            {
                if let Ok(j) = r.json::<serde_json::Value>().await {
                    if let Some(rows) = j["data"].as_array() {
                        for row in rows {
                            let name = row.get(1).and_then(|v| v.as_str()).unwrap_or("");
                            let sym = row.get(2).and_then(|v| v.as_str()).unwrap_or("");
                            if !name.is_empty()
                                && !sym.is_empty()
                                && sym.len() <= 6
                                && !sym.contains('/')
                            {
                                map.entry(normalize_company_name(name))
                                    .or_insert_with(|| sym.to_uppercase());
                            }
                        }
                    }
                }
            }
            map
        }
    );

    let latest_xml = latest_xml_res?;
    let latest_mult = if !report_period.is_empty() && report_period.as_str() < "2023-01-01" {
        1000.0
    } else {
        1.0
    };
    let prior_mult =
        if !prior_report_period.is_empty() && prior_report_period.as_str() < "2023-01-01" {
            1000.0
        } else {
            1.0
        };

    let latest_book = parse_13f_xml_positions(&latest_xml, latest_mult);
    let all_positions = latest_book.positions;
    let all_options = latest_book.options;
    let call_positions_count = latest_book.call_count;
    let put_positions_count = latest_book.put_count;
    let total_val: f64 = all_positions.iter().map(|p| p.value).sum::<f64>().max(1.0);

    let mut current_keys: HashSet<String> = HashSet::new();
    for p in &all_positions {
        current_keys.insert(p.key.clone());
        if !p.cusip.is_empty() {
            current_keys.insert(p.cusip.clone());
        }
    }

    let mut prior_by_cusip: HashMap<String, Parsed13fPosition> = HashMap::new();
    let mut prior_positions_list: Vec<Parsed13fPosition> = Vec::new();
    let mut prior_total_val: Option<f64> = None;
    if let Some(pxml) = prior_xml_opt {
        let p_book = parse_13f_xml_positions(&pxml, prior_mult);
        prior_positions_list = p_book.positions;
        let p_sum: f64 = prior_positions_list.iter().map(|p| p.value).sum();
        if p_sum > 0.0 {
            prior_total_val = Some(p_sum);
        }
        for p in &prior_positions_list {
            prior_by_cusip.insert(p.key.clone(), p.clone());
            if !p.cusip.is_empty() {
                prior_by_cusip.insert(p.cusip.clone(), p.clone());
            }
        }
    }

    let resolve_local_sym = |issuer: &str, cusip: &str| -> String {
        let norm = normalize_company_name(issuer);
        let first_two = norm
            .split_whitespace()
            .take(2)
            .collect::<Vec<_>>()
            .join(" ");
        sec_map
            .get(&norm)
            .cloned()
            .or_else(|| {
                if first_two.len() >= 4 {
                    sec_map
                        .iter()
                        .find(|(k, _)| k.starts_with(&first_two))
                        .map(|(_, v)| v.clone())
                } else {
                    None
                }
            })
            .unwrap_or_else(|| cusip.to_string())
    };

    let mut new_buys_count = 0_usize;
    let mut top_new_buys = Vec::new();
    let mut exited_positions_count = 0_usize;
    let mut exited_positions = Vec::new();

    if let Some(pv) = prior_total_val {
        for p in &all_positions {
            let had_prev = prior_by_cusip.contains_key(&p.key)
                || (!p.cusip.is_empty() && prior_by_cusip.contains_key(&p.cusip));
            if !had_prev {
                new_buys_count += 1;
                if top_new_buys.len() < 12 {
                    let sym = resolve_local_sym(&p.issuer, &p.cusip);
                    top_new_buys.push(serde_json::json!({
                        "symbol": sym,
                        "name": p.issuer,
                        "cusip": p.cusip,
                        "reported_value_usd": p.value.round() as i64,
                        "shares": p.shares.round() as i64,
                        "weight_pct": (((p.value / total_val) * 100.0) * 100.0).round() / 100.0,
                        "qoq_action": "NEW_BUY",
                        "qoq_shares_change_pct": 100.0,
                    }));
                }
            }
        }
        for prev in &prior_positions_list {
            let still_held = current_keys.contains(&prev.key)
                || (!prev.cusip.is_empty() && current_keys.contains(&prev.cusip));
            if !still_held {
                exited_positions_count += 1;
                if exited_positions.len() < 12 {
                    let sym = resolve_local_sym(&prev.issuer, &prev.cusip);
                    exited_positions.push(serde_json::json!({
                        "symbol": sym,
                        "name": prev.issuer,
                        "cusip": prev.cusip,
                        "prior_value_usd": prev.value.round() as i64,
                        "prior_shares": prev.shares.round() as i64,
                        "prior_weight_pct": if pv > 0.0 {
                            (((prev.value / pv) * 100.0) * 100.0).round() / 100.0
                        } else {
                            0.0
                        },
                        "qoq_action": "SOLD_OUT",
                        "qoq_shares_change_pct": -100.0,
                    }));
                }
            }
        }
    }

    let options_overlay: Vec<serde_json::Value> = all_options
        .iter()
        .take(12)
        .map(|opt| {
            let sym = resolve_local_sym(&opt.issuer, &opt.cusip);
            serde_json::json!({
                "symbol": sym,
                "name": opt.issuer,
                "cusip": opt.cusip,
                "option_type": opt.option_type,
                "reported_value_usd": opt.value.round() as i64,
                "shares_or_contracts": opt.shares.round() as i64,
                "pct_of_equity_aum": (((opt.value / total_val) * 100.0) * 100.0).round() / 100.0,
            })
        })
        .collect();

    let qoq_aum_change_pct = prior_total_val.map(|pv| ((total_val - pv) / pv) * 100.0);

    // Concentration metrics (HHI & Top-5 / Top-10 concentration)
    let hhi: f64 = all_positions
        .iter()
        .map(|p| {
            let w = (p.value / total_val) * 100.0;
            w * w
        })
        .sum();
    let top5_weight_pct: f64 = all_positions
        .iter()
        .take(5)
        .map(|p| (p.value / total_val) * 100.0)
        .sum();
    let top10_weight_pct: f64 = all_positions
        .iter()
        .take(10)
        .map(|p| (p.value / total_val) * 100.0)
        .sum();

    let cap_n = top_limit.clamp(10, 40);
    let mut holdings = Vec::with_capacity(cap_n);
    for pos in all_positions.iter().take(cap_n) {
        let norm = normalize_company_name(&pos.issuer);
        let first_two = norm
            .split_whitespace()
            .take(2)
            .collect::<Vec<_>>()
            .join(" ");
        let resolved_sym = sec_map
            .get(&norm)
            .cloned()
            .or_else(|| {
                if first_two.len() >= 4 {
                    sec_map
                        .iter()
                        .find(|(k, _)| k.starts_with(&first_two))
                        .map(|(_, v)| v.clone())
                } else {
                    None
                }
            })
            .unwrap_or_else(|| pos.cusip.clone());

        let lookup_key = if pos.cusip.is_empty() {
            norm
        } else {
            pos.cusip.clone()
        };
        let (qoq_action, qoq_shares_change_pct) = if prior_total_val.is_some() {
            if let Some(prev) = prior_by_cusip.get(&lookup_key) {
                if prev.shares > 0.0 {
                    let delta = ((pos.shares - prev.shares) / prev.shares) * 100.0;
                    let act = if delta >= 5.0 {
                        "ADDED"
                    } else if delta <= -5.0 {
                        "TRIMMED"
                    } else {
                        "HELD"
                    };
                    (act, Some((delta * 10.0).round() / 10.0))
                } else {
                    ("HELD", Some(0.0))
                }
            } else {
                ("NEW_BUY", Some(100.0))
            }
        } else {
            ("REPORTED", None)
        };

        let w_pct = (pos.value / total_val) * 100.0;
        holdings.push(serde_json::json!({
            "symbol": resolved_sym,
            "name": pos.issuer,
            "cusip": pos.cusip,
            "title_of_class": pos.title_of_class,
            "reported_value_usd": pos.value.round() as i64,
            "shares": pos.shares.round() as i64,
            "weight_pct": (w_pct * 100.0).round() / 100.0,
            "qoq_action": qoq_action,
            "qoq_shares_change_pct": qoq_shares_change_pct,
        }));
    }

    // Enrich top tradeable 13F holdings with live CNBC quotes & compute empirical factor fingerprint
    let tradeable_syms: Vec<String> = holdings
        .iter()
        .filter_map(|h| h["symbol"].as_str())
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 6
                && s.chars()
                    .all(|c| c.is_ascii_uppercase() || c == '.' || c == '-')
        })
        .map(|s| s.replace('-', "."))
        .collect();

    let mut quote_map: HashMap<String, serde_json::Value> = HashMap::new();
    for chunk in tradeable_syms.chunks(20) {
        let joined = chunk.join("%7C");
        let q_url = format!(
            "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols={joined}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json"
        );
        if let Ok(r) = client
            .get(&q_url)
            .timeout(Duration::from_secs(5))
            .send()
            .await
        {
            if let Ok(j) = r.json::<serde_json::Value>().await {
                let raw_fq = &j["FormattedQuoteResult"]["FormattedQuote"];
                let items: Vec<&serde_json::Value> = if let Some(arr) = raw_fq.as_array() {
                    arr.iter().collect()
                } else if raw_fq.is_object() {
                    vec![raw_fq]
                } else {
                    Vec::new()
                };
                for q in items {
                    if let Some(sym) = q["symbol"].as_str() {
                        quote_map.insert(sym.trim().to_uppercase(), q.clone());
                    }
                }
            }
        }
    }

    let parse_q_num = |v: &serde_json::Value| -> Option<f64> {
        match v {
            serde_json::Value::Number(n) => n.as_f64().filter(|x| x.is_finite()),
            serde_json::Value::String(s) => s
                .trim()
                .trim_end_matches('%')
                .replace(',', "")
                .parse::<f64>()
                .ok()
                .filter(|x| x.is_finite()),
            _ => None,
        }
    };

    let mut w_roe_sum = 0.0_f64;
    let mut roe_acc = 0.0_f64;
    let mut w_fpe_sum = 0.0_f64;
    let mut fpe_acc = 0.0_f64;
    let mut gm_acc = 0.0_f64;
    let mut w_gm_sum = 0.0_f64;
    let mut nm_acc = 0.0_f64;
    let mut w_nm_sum = 0.0_f64;
    let mut beta_acc = 0.0_f64;
    let mut beta_w_sum = 0.0_f64;

    for h in &mut holdings {
        let sym = h["symbol"].as_str().unwrap_or("").replace('-', ".");
        let w = h["weight_pct"].as_f64().unwrap_or(0.0).max(0.01);
        if let Some(q) = quote_map.get(&sym) {
            let last_px = parse_q_num(&q["last"]);
            let chg_pct = parse_q_num(&q["change_pct"]);
            let fpe = parse_q_num(&q["fpe"]).or_else(|| parse_q_num(&q["pe"]));
            let roe = parse_q_num(&q["ROETTM"]);
            let gm = parse_q_num(&q["GROSMGNTTM"]);
            let nm = parse_q_num(&q["NETPROFTTM"]);
            let beta = parse_q_num(&q["beta"]);
            let div_y = parse_q_num(&q["dividendyield"]);

            if let Some(r_val) = roe {
                roe_acc += r_val * w;
                w_roe_sum += w;
            }
            if let Some(p_val) = fpe.filter(|&p| p > 0.0 && p < 150.0) {
                fpe_acc += p_val * w;
                w_fpe_sum += w;
            }
            if let Some(g_val) = gm {
                gm_acc += g_val * w;
                w_gm_sum += w;
            }
            if let Some(n_val) = nm {
                nm_acc += n_val * w;
                w_nm_sum += w;
            }
            if let Some(b_val) = beta {
                beta_acc += b_val * w;
                beta_w_sum += w;
            }

            if let Some(obj) = h.as_object_mut() {
                if let Some(q_name) = q["name"].as_str().filter(|s| !s.trim().is_empty()) {
                    obj.insert("name".to_string(), serde_json::json!(q_name.trim()));
                }
                obj.insert("live_price".to_string(), serde_json::json!(last_px));
                obj.insert("day_change_pct".to_string(), serde_json::json!(chg_pct));
                obj.insert("forward_pe".to_string(), serde_json::json!(fpe));
                obj.insert("roe_pct".to_string(), serde_json::json!(roe));
                obj.insert("gross_margin_pct".to_string(), serde_json::json!(gm));
                obj.insert("net_margin_pct".to_string(), serde_json::json!(nm));
                obj.insert("dividend_yield_pct".to_string(), serde_json::json!(div_y));
                obj.insert("beta".to_string(), serde_json::json!(beta));
            }
        }
    }

    let empirical_profile = serde_json::json!({
        "weighted_roe_pct": if w_roe_sum > 0.0 { Some(((roe_acc / w_roe_sum) * 10.0).round() / 10.0) } else { None },
        "weighted_forward_pe": if w_fpe_sum > 0.0 { Some(((fpe_acc / w_fpe_sum) * 10.0).round() / 10.0) } else { None },
        "weighted_gross_margin_pct": if w_gm_sum > 0.0 { Some(((gm_acc / w_gm_sum) * 10.0).round() / 10.0) } else { None },
        "weighted_net_margin_pct": if w_nm_sum > 0.0 { Some(((nm_acc / w_nm_sum) * 10.0).round() / 10.0) } else { None },
        "weighted_beta": if beta_w_sum > 0.0 { Some(((beta_acc / beta_w_sum) * 100.0).round() / 100.0) } else { None },
    });

    let acc_no_dash = accession.replace('-', "");
    let sec_filing_url = format!(
        "https://www.sec.gov/Archives/edgar/data/{numeric_cik}/{acc_no_dash}/{accession}-index.htm"
    );
    let cat_label = infer_institution_category_label(&institution_name, &form_type);

    Ok(serde_json::json!({
        "cik": cik,
        "institution_name": institution_name,
        "institution_category": cat_label,
        "sic_description": sic_desc,
        "location": location,
        "form_type": form_type,
        "accession_number": accession,
        "filing_date": filing_date,
        "report_period": report_period,
        "prior_report_period": prior_report_period,
        "sec_filing_url": sec_filing_url,
        "total_reported_value_usd": total_val.round() as i64,
        "qoq_aum_change_pct": qoq_aum_change_pct.map(|v| (v * 10.0).round() / 10.0),
        "total_positions_count": all_positions.len(),
        "new_buys_count": new_buys_count,
        "exited_positions_count": exited_positions_count,
        "call_option_positions_count": call_positions_count,
        "put_option_positions_count": put_positions_count,
        "concentration_metrics": {
            "hhi_index": hhi.round(),
            "top5_weight_pct": (top5_weight_pct * 10.0).round() / 10.0,
            "top10_weight_pct": (top10_weight_pct * 10.0).round() / 10.0,
        },
        "empirical_factor_profile": empirical_profile,
        "holdings": holdings,
        "top_new_buys": top_new_buys,
        "exited_positions": exited_positions,
        "options_overlay": options_overlay,
    }))
}

async fn fetch_company_filings_native(
    client: &reqwest::Client,
    raw_symbol_or_cik: &str,
) -> Result<serde_json::Value, String> {
    let query = raw_symbol_or_cik.trim().to_uppercase();
    if query.is_empty() || query.starts_with("STRESS-") || query.ends_with("-USD") {
        return Ok(serde_json::json!({
            "symbol": query,
            "cik": serde_json::Value::Null,
            "filings": [],
        }));
    }

    let is_numeric_cik =
        query.len() >= 4 && query.len() <= 10 && query.chars().all(|c| c.is_ascii_digit());
    let mut cik_opt = if is_numeric_cik {
        Some(pad_cik(&query))
    } else {
        None
    };
    let mut resolved_sym = query.clone();

    if let Ok(r) = client
        .get("https://www.sec.gov/files/company_tickers_exchange.json")
        .header("User-Agent", SEC_USER_AGENT)
        .timeout(Duration::from_secs(7))
        .send()
        .await
    {
        if let Ok(j) = r.json::<serde_json::Value>().await {
            if let Some(rows) = j["data"].as_array() {
                let alt_hyphen = query.replace('.', "-");
                let alt_dot = query.replace('-', ".");
                for row in rows {
                    let row_cik =
                        pad_cik(&row.get(0).and_then(|v| v.as_i64()).unwrap_or(0).to_string());
                    let sym = row
                        .get(2)
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_uppercase();
                    if let Some(ref wanted_cik) = cik_opt {
                        if &row_cik == wanted_cik && !sym.is_empty() {
                            resolved_sym = sym;
                            break;
                        }
                    } else if sym == query || sym == alt_hyphen || sym == alt_dot {
                        cik_opt = Some(row_cik);
                        resolved_sym = sym;
                        break;
                    }
                }
            }
        }
    }

    let Some(cik) = cik_opt else {
        return Ok(serde_json::json!({
            "symbol": query,
            "cik": serde_json::Value::Null,
            "filings": [],
        }));
    };

    let sub_url = format!("https://data.sec.gov/submissions/CIK{cik}.json");
    let sub_resp = client
        .get(&sub_url)
        .header("User-Agent", SEC_USER_AGENT)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !sub_resp.status().is_success() {
        return Ok(serde_json::json!({
            "symbol": resolved_sym,
            "cik": cik,
            "filings": [],
        }));
    }
    let sub: serde_json::Value = sub_resp.json().await.map_err(|e| e.to_string())?;
    let company_name = sub["name"].as_str().unwrap_or(&resolved_sym).to_string();
    let sic_desc = sub["sicDescription"].as_str().unwrap_or("").to_string();
    let fiscal_year_end = sub["fiscalYearEnd"].as_str().unwrap_or("").to_string();

    let recent = &sub["filings"]["recent"];
    let forms = recent["form"].as_array();
    let accessions = recent["accessionNumber"].as_array();
    let filing_dates = recent["filingDate"].as_array();
    let report_dates = recent["reportDate"].as_array();
    let primary_docs = recent["primaryDocument"].as_array();
    let primary_descs = recent["primaryDocDescription"].as_array();
    let items_arr = recent["items"].as_array();

    let material_forms = [
        "10-K", "10-K/A", "10-Q", "10-Q/A", "8-K", "8-K/A", "20-F", "40-F", "6-K", "4", "SC 13D",
        "SC 13D/A", "SC 13G", "SC 13G/A", "DEF 14A", "S-1", "S-3",
    ];
    let numeric_cik = cik.trim_start_matches('0');
    let numeric_cik = if numeric_cik.is_empty() {
        "0"
    } else {
        numeric_cik
    };

    let mut filings = Vec::new();
    let mut form4_count = 0_usize;

    if let (Some(fs), Some(accs)) = (forms, accessions) {
        for (i, f_val) in fs.iter().enumerate() {
            if filings.len() >= 14 {
                break;
            }
            let form = f_val.as_str().unwrap_or("").trim();
            if !material_forms.contains(&form) {
                continue;
            }
            if form == "4" {
                if form4_count >= 4 {
                    continue;
                }
                form4_count += 1;
            }
            let acc = accs.get(i).and_then(|v| v.as_str()).unwrap_or("");
            let acc_no_dash = acc.replace('-', "");
            let prim_doc = primary_docs
                .and_then(|d| d.get(i))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let desc = primary_descs
                .and_then(|d| d.get(i))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let raw_items = items_arr
                .and_then(|arr| arr.get(i))
                .map(|v| {
                    if let Some(list) = v.as_array() {
                        list.iter()
                            .filter_map(|x| x.as_str())
                            .collect::<Vec<_>>()
                            .join(", ")
                    } else {
                        v.as_str().unwrap_or("").to_string()
                    }
                })
                .unwrap_or_default();

            let category = if form.starts_with("10-K") || form == "20-F" || form == "40-F" {
                "Annual Report".to_string()
            } else if form.starts_with("10-Q") {
                "Quarterly Report".to_string()
            } else if form.starts_with("8-K") || form == "6-K" {
                if raw_items.is_empty() {
                    "Current Material Event".to_string()
                } else {
                    format!("Current Material Event (Items {raw_items})")
                }
            } else if form == "4" {
                "Insider Ownership Change".to_string()
            } else if form.starts_with("SC 13") {
                "5%+ Beneficial Ownership".to_string()
            } else if form == "DEF 14A" {
                "Proxy Statement".to_string()
            } else if !desc.is_empty() {
                desc.to_string()
            } else {
                "SEC Filing".to_string()
            };

            let doc_url = if !prim_doc.is_empty() {
                format!("https://www.sec.gov/Archives/edgar/data/{numeric_cik}/{acc_no_dash}/{prim_doc}")
            } else {
                format!("https://www.sec.gov/Archives/edgar/data/{numeric_cik}/{acc_no_dash}/{acc}-index.htm")
            };

            filings.push(serde_json::json!({
                "form": form,
                "category": category,
                "filing_date": filing_dates.and_then(|d| d.get(i)).and_then(|v| v.as_str()).unwrap_or(""),
                "report_date": report_dates.and_then(|d| d.get(i)).and_then(|v| v.as_str()).unwrap_or(""),
                "accession_number": acc,
                "description": if desc.is_empty() { category } else { desc.to_string() },
                "url": doc_url,
            }));
        }
    }

    Ok(serde_json::json!({
        "symbol": resolved_sym,
        "cik": cik,
        "company_name": company_name,
        "sic_description": sic_desc,
        "fiscal_year_end": fiscal_year_end,
        "filings": filings,
    }))
}

async fn proxy_edge_intel_action(
    client: &reqwest::Client,
    action: &str,
    params: &IntelQuery,
) -> Result<serde_json::Value, String> {
    let mut query_pairs: Vec<(&str, String)> = vec![("action", action.to_string())];
    if let Some(ref sym) = params.symbol {
        if !sym.trim().is_empty() {
            query_pairs.push(("symbol", sym.trim().to_string()));
        }
    }
    if let Some(ref cik) = params.cik {
        if !cik.trim().is_empty() {
            query_pairs.push(("cik", cik.trim().to_string()));
        }
    }
    if let Some(ref q) = params.q {
        if !q.trim().is_empty() {
            query_pairs.push(("q", q.trim().to_string()));
        }
    }
    if let Some(ref cat) = params.category {
        if !cat.trim().is_empty() {
            query_pairs.push(("category", cat.trim().to_string()));
        }
    }
    if let Some(page) = params.page {
        query_pairs.push(("page", page.to_string()));
    }
    if let Some(days) = params.days {
        query_pairs.push(("days", days.to_string()));
    }
    if let Some(limit) = params.limit {
        query_pairs.push(("limit", limit.to_string()));
    }

    let resp = client
        .get(EDGE_INTEL_FALLBACK_URL)
        .query(&query_pairs)
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .map_err(|e| format!("Edge intel proxy unavailable for '{action}': {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Edge intel proxy returned HTTP {} for '{action}'",
            resp.status().as_u16()
        ));
    }
    resp.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Edge intel proxy invalid JSON for '{action}': {e}"))
}

pub async fn api_intel(
    State(state): State<AppState>,
    Query(params): Query<IntelQuery>,
) -> Response {
    let action = params.action.as_deref().unwrap_or("universe").trim();
    let q = params.q.as_deref().unwrap_or("").trim();
    let cik = params.cik.as_deref().unwrap_or("").trim();
    let symbol = params.symbol.as_deref().unwrap_or("").trim();
    let category = params.category.as_deref().unwrap_or("all_recent").trim();
    let page = params.page.unwrap_or(0);
    let days = params.days.unwrap_or(365);
    let limit = params.limit.unwrap_or(25);

    let (cache_key, ttl_secs) = match action {
        "universe" => ("universe:v2".to_string(), 600_u64),
        "institution_13f" => (format!("13f:v3:{}:{limit}", pad_cik(cik)), 3600_u64),
        "company_filings" => {
            let target = if !symbol.is_empty() {
                symbol
            } else if !cik.is_empty() {
                cik
            } else {
                q
            };
            (format!("filings:v1:{}", target.to_uppercase()), 1800)
        }
        "discover_institutions" => (
            format!(
                "disc:v2:{}:{}:{page}:{days}",
                category.to_lowercase(),
                q.to_lowercase()
            ),
            900,
        ),
        "search" => (format!("search:v2:{}", q.to_lowercase()), 600),
        "xbrl_financials" | "analyst_targets" | "insider_flow" | "reverse_13f" => {
            let target = if !symbol.is_empty() {
                symbol
            } else if !cik.is_empty() {
                cik
            } else {
                q
            };
            (
                format!("edge:{action}:v1:{}:{limit}", target.to_uppercase()),
                1800,
            )
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({
                    "error": "unsupported_intel_action",
                    "action": action,
                })),
            )
                .into_response();
        }
    };

    if let Some(cached) = state.intel_cache.get(&cache_key).await {
        state.telemetry.cache_hits.fetch_add(1, Ordering::Relaxed);
        let mut resp = Json(cached).into_response();
        resp.headers_mut().insert(
            "X-Oxide-Edge-Cache",
            HeaderValue::from_static("HIT-RUST-CACHE"),
        );
        return resp;
    }

    state.telemetry.cache_misses.fetch_add(1, Ordering::Relaxed);

    let result_json = match action {
        "universe" => {
            let uni = fetch_live_universe(&state.http_client).await;
            serde_json::to_value(&uni).map_err(|e| e.to_string())
        }
        "discover_institutions" if category.eq_ignore_ascii_case("superstar_funds") => {
            match proxy_edge_intel_action(&state.http_client, action, &params).await {
                Ok(v) => Ok(v),
                Err(_) => Ok(discover_institutions_native(
                    &state.http_client,
                    q,
                    "all_recent",
                    page,
                    days,
                )
                .await),
            }
        }
        "discover_institutions" => {
            Ok(discover_institutions_native(&state.http_client, q, category, page, days).await)
        }
        "institution_13f" => fetch_institution_13f_native(&state.http_client, cik, limit).await,
        "company_filings" => {
            let target = if !symbol.is_empty() {
                symbol
            } else if !cik.is_empty() {
                cik
            } else {
                q
            };
            fetch_company_filings_native(&state.http_client, target).await
        }
        "search" => {
            let uni = fetch_live_universe(&state.http_client).await;
            let q_up = q.to_uppercase();
            let matches: Vec<_> = uni
                .instruments
                .into_iter()
                .filter(|i| i.symbol.contains(&q_up) || i.name.to_uppercase().contains(&q_up))
                .take(35)
                .collect();
            Ok(serde_json::json!({ "results": matches }))
        }
        "xbrl_financials" | "analyst_targets" | "insider_flow" | "reverse_13f" => {
            proxy_edge_intel_action(&state.http_client, action, &params).await
        }
        _ => Err(format!("Unsupported intel action: {action}")),
    };

    match result_json {
        Ok(val) => {
            state
                .intel_cache
                .put(cache_key, val.clone(), Duration::from_secs(ttl_secs))
                .await;
            let mut resp = Json(val).into_response();
            resp.headers_mut()
                .insert("X-Oxide-Edge-Cache", HeaderValue::from_static("MISS"));
            resp
        }
        Err(err) => {
            let mut resp = (
                StatusCode::BAD_GATEWAY,
                Json(serde_json::json!({ "error": err })),
            )
                .into_response();
            resp.headers_mut()
                .insert("X-Oxide-Edge-Cache", HeaderValue::from_static("BYPASS"));
            resp
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_xml_tag_boundary_prevents_sshprnamttype_collision() {
        let block = r#"
          <ns1:infoTable>
            <ns1:nameOfIssuer>BERKSHIRE &amp; CO</ns1:nameOfIssuer>
            <ns1:cusip>084670702</ns1:cusip>
            <ns1:value>250000</ns1:value>
            <ns1:shrsOrPrnAmt>
              <ns1:sshPrnamtType>SH</ns1:sshPrnamtType>
              <ns1:sshPrnamt>615400</ns1:sshPrnamt>
            </ns1:shrsOrPrnAmt>
          </ns1:infoTable>
        "#;
        assert_eq!(extract_xml_tag(block, "nameOfIssuer"), "BERKSHIRE & CO");
        assert_eq!(extract_xml_tag(block, "sshPrnamt"), "615400");
        assert_eq!(extract_xml_tag(block, "sshPrnamtType"), "SH");
    }

    #[test]
    fn test_parse_13f_xml_positions_pre2023_multiplier_and_options_overlay() {
        let xml = r#"
          <informationTable>
            <infoTable>
              <nameOfIssuer>APPLE INC</nameOfIssuer>
              <titleOfClass>COM</titleOfClass>
              <cusip>037833100</cusip>
              <value>150000</value>
              <shrsOrPrnAmt><sshPrnamtType>SH</sshPrnamtType><sshPrnamt>1000000</sshPrnamt></shrsOrPrnAmt>
            </infoTable>
            <infoTable>
              <nameOfIssuer>NVIDIA CORP</nameOfIssuer>
              <titleOfClass>COM</titleOfClass>
              <cusip>67066G104</cusip>
              <value>45000</value>
              <shrsOrPrnAmt><sshPrnamt>300000</sshPrnamt></shrsOrPrnAmt>
              <putCall>Call</putCall>
            </infoTable>
          </informationTable>
        "#;
        let book = parse_13f_xml_positions(xml, 1000.0);
        assert_eq!(book.positions.len(), 1);
        assert_eq!(book.positions[0].value, 150_000_000.0);
        assert_eq!(book.positions[0].shares, 1_000_000.0);
        assert_eq!(book.call_count, 1);
        assert_eq!(book.options.len(), 1);
        assert_eq!(book.options[0].option_type, "CALL");
        assert_eq!(book.options[0].value, 45_000_000.0);
    }

    #[test]
    fn test_parse_13f_xml_handles_truncated_close_tag_commas_and_apos() {
        // Truncated closing `</infoTable ` (missing `>`) must parse cleanly without slicing past xml.len()
        let truncated_space = r#"
          <informationTable>
            <infoTable>
              <nameOfIssuer>MCDONALD&apos;S CORP</nameOfIssuer>
              <titleOfClass>COM</titleOfClass>
              <cusip>580135101</cusip>
              <value>1,250,000</value>
              <shrsOrPrnAmt><sshPrnamt>50,000</sshPrnamt></shrsOrPrnAmt>
            </infoTable "#;
        let book = parse_13f_xml_positions(truncated_space, 1.0);
        assert_eq!(book.positions.len(), 1);
        assert_eq!(book.positions[0].issuer, "MCDONALD'S CORP");
        assert_eq!(book.positions[0].value, 1_250_000.0);
        assert_eq!(book.positions[0].shares, 50_000.0);

        // Truncated right at EOF without trailing whitespace must also never panic
        let truncated_eof =
            "<informationTable><infoTable><nameOfIssuer>EOF</nameOfIssuer></infoTable";
        let _ = parse_13f_xml_positions(truncated_eof, 1.0);
    }

    #[test]
    fn test_pad_cik_and_decode_xml_entities() {
        assert_eq!(pad_cik("1067983"), "0001067983");
        assert_eq!(pad_cik("CIK 0000320193"), "0000320193");
        assert_eq!(
            decode_xml_entities("S&amp;P &apos;500&apos; &lt;Index&gt; &quot;ETF&quot;"),
            "S&P '500' <Index> \"ETF\""
        );
    }
}
