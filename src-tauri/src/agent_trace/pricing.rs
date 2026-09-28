//! Public rate cards only. Fetching this catalog never sends trace content or credentials.
use super::{dto::*, store};
use rusqlite::{Connection, OptionalExtension};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, sync::OnceLock, time::Duration};

pub const URL: &str =
    "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const BUNDLED: &str = include_str!("../../resources/pricing/litellm.json");
const BUNDLED_DATE: &str = "2026-09-21";
const LIMIT: usize = 16 * 1024 * 1024;
const PREFIXES: [(&str, &str); 5] = [
    ("input_cost_per_token", "input"),
    ("output_cost_per_token", "output"),
    ("cache_read_input_token_cost", "cached"),
    ("cache_creation_input_token_cost", "write"),
    ("output_cost_per_reasoning_token", "reasoning"),
];

fn suffix(s: &str) -> Option<(String, u64)> {
    let (s, tier) = ["_priority", "_flex", "_batches"]
        .iter()
        .find_map(|v| s.strip_suffix(v).map(|rest| (rest, &v[1..])))
        .unwrap_or((s, "standard"));
    let above = if s.is_empty() {
        0
    } else {
        s.strip_prefix("_above_")?
            .strip_suffix("k_tokens")?
            .parse::<u64>()
            .ok()?
            .checked_mul(1000)?
    };
    Some((if tier == "batches" { "batch" } else { tier }.into(), above))
}

fn amount(v: &Value) -> Option<f64> {
    v.as_f64()
        .filter(|n| n.is_finite() && *n >= 0.0 && *n <= 1.0)
        .map(|n| n * 1_000_000.0)
}

pub fn parse(
    raw: &str,
    checked_at: &str,
    bundled: bool,
) -> Result<(Vec<TracePrice>, TracePriceStatus), String> {
    if raw.len() > LIMIT {
        return Err("价格表超过 16 MiB".into());
    }
    let value: Value = serde_json::from_str(raw.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("价格表 JSON 无效：{e}"))?;
    let map = value.as_object().ok_or("价格表必须是模型字典")?;
    if map.len() > 50_000 {
        return Err("价格表条目过多".into());
    }
    let snapshot = format!("{:x}", Sha256::digest(raw.as_bytes()));
    let mut prices = Vec::new();
    for (model, data) in map {
        if model == "sample_spec" || !matches!(data["mode"].as_str(), Some("chat" | "completion")) {
            continue;
        }
        let Some(provider) = data["litellm_provider"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 160)
        else {
            continue;
        };
        if model.len() > 512 {
            continue;
        }
        let Some(fields) = data.as_object() else {
            continue;
        };
        let mut rates = Vec::new();
        let mut warnings = Vec::new();
        let mut invalid = false;
        let mut write_ambiguous = false;
        for (key, v) in fields {
            if let Some((prefix, kind)) =
                PREFIXES.iter().find(|(prefix, _)| key.starts_with(prefix))
            {
                let rest = &key[prefix.len()..];
                if rest.contains("1hr") {
                    write_ambiguous = true;
                    continue;
                }
                if let Some((tier, above_tokens)) = suffix(rest) {
                    if let Some(usd_per_million) = amount(v) {
                        rates.push(TracePriceRate {
                            kind: (*kind).into(),
                            tier,
                            above_tokens,
                            up_to_tokens: None,
                            usd_per_million,
                        });
                    } else {
                        invalid = true;
                    }
                } else if rest != "_cache_hit" {
                    // A new input/output pricing dimension must not silently degrade to flat pricing.
                    warnings.push(format!("未支持的价格条件：{key}"));
                }
            }
        }
        // Some DeepSeek-compatible providers publish the cache-hit price under this key.
        if !rates
            .iter()
            .any(|r| r.kind == "cached" && r.tier == "standard" && r.above_tokens == 0)
        {
            if let Some(n) = amount(&data["input_cost_per_token_cache_hit"]) {
                rates.push(TracePriceRate {
                    kind: "cached".into(),
                    tier: "standard".into(),
                    usd_per_million: n,
                    ..Default::default()
                });
            }
        }
        if let Some(tiers) = data.get("tiered_pricing") {
            if let Some(tiers) = tiers.as_array() {
                for tier in tiers {
                    let range = tier["range"].as_array();
                    let range = range
                        .filter(|r| r.len() == 2)
                        .and_then(|r| Some((r[0].as_f64()?, r[1].as_f64()?)));
                    let Some((lo, hi)) = range.filter(|(lo, hi)| {
                        lo.is_finite()
                            && hi.is_finite()
                            && *lo >= 0.0
                            && hi > lo
                            && *hi < 1e10
                            && lo.fract() == 0.0
                            && hi.fract() == 0.0
                    }) else {
                        invalid = true;
                        continue;
                    };
                    for (key, kind) in PREFIXES {
                        if let Some(v) = tier.get(key) {
                            if let Some(n) = amount(v) {
                                rates.push(TracePriceRate {
                                    kind: kind.into(),
                                    tier: "standard".into(),
                                    above_tokens: lo as u64,
                                    up_to_tokens: Some(hi as u64),
                                    usd_per_million: n,
                                });
                            } else {
                                invalid = true;
                            }
                        }
                    }
                }
            } else {
                invalid = true;
            }
        }
        if data.get("off_peak_pricing").is_some() {
            warnings.push("未支持的价格条件：分时价格".into());
        }
        if fields
            .keys()
            .any(|k| k.contains("regional") && k.contains("multiplier"))
        {
            warnings.push("未包含地区加价".into());
        }
        if fields.keys().any(|k| {
            k.contains("cost")
                && (k.contains("audio")
                    || k.contains("image")
                    || k.contains("video")
                    || k.contains("per_query")
                    || k.contains("per_request"))
        }) {
            warnings.push("仅估算文本 Token；不含独立多模态与工具费用".into());
        }
        if write_ambiguous {
            warnings.push("存在缓存写入时长档位；Trace 未记录时长时该部分未知".into());
        }
        let base = |kind: &str| {
            rates
                .iter()
                .find(|r| r.kind == kind && r.tier == "standard" && r.above_tokens == 0)
                .map(|r| r.usd_per_million)
        };
        let (Some(input), Some(output)) = (base("input"), base("output")) else {
            continue;
        };
        if invalid || rates.len() > 128 {
            continue;
        }
        let cached = base("cached").unwrap_or(0.0); // Availability is determined by rates, never this compatibility field.
        let cache_write = base("write");
        let aliases = data["aliases"]
            .as_array()
            .map(|v| {
                v.iter()
                    .filter_map(Value::as_str)
                    .filter(|s| s.len() <= 512)
                    .take(64)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        prices.push(TracePrice {
            model: model.clone(),
            provider: provider.into(),
            input,
            cached,
            cache_write,
            output,
            long_threshold: None,
            long_input_multiplier: 1.0,
            long_output_multiplier: 1.0,
            source: URL.into(),
            checked_at: checked_at.into(),
            aliases,
            rates,
            snapshot: snapshot.clone(),
            warnings,
            cache_write_ambiguous: write_ambiguous,
        });
    }
    if prices.is_empty() {
        return Err("价格表没有可用的文本模型价格，已保留原快照".into());
    }
    let status = TracePriceStatus {
        source: URL.into(),
        checked_at: checked_at.into(),
        snapshot,
        models: prices.len() as u64,
        providers: prices
            .iter()
            .map(|p| &p.provider)
            .collect::<BTreeSet<_>>()
            .len() as u64,
        skipped: (map.len() - prices.len()) as u64,
        bundled,
    };
    Ok((prices, status))
}

fn catalog(db: &Connection) -> Result<(Vec<TracePrice>, TracePriceStatus), String> {
    let saved: Option<String> = db
        .query_row(
            "SELECT data FROM settings WHERE key='litellm_catalog'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(s) = saved {
        return serde_json::from_str(&s).map_err(|e| format!("价格快照损坏：{e}"));
    }
    static BUILTIN: OnceLock<Result<(Vec<TracePrice>, TracePriceStatus), String>> = OnceLock::new();
    BUILTIN
        .get_or_init(|| parse(BUNDLED, BUNDLED_DATE, true))
        .clone()
}

pub fn prices(db: &Connection) -> Result<Vec<TracePrice>, String> {
    let (mut prices, _) = catalog(db)?;
    let custom: Option<String> = db
        .query_row("SELECT data FROM settings WHERE key='prices'", [], |r| {
            r.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some(s) = custom {
        prices.extend(serde_json::from_str::<Vec<TracePrice>>(&s).map_err(|e| e.to_string())?);
    }
    Ok(prices)
}

pub fn status() -> Result<TracePriceStatus, String> {
    Ok(catalog(&store::open()?)?.1)
}

pub fn install(db: &Connection, raw: &str, date: &str) -> Result<TracePriceStatus, String> {
    let catalog = parse(raw, date, false)?;
    let json = serde_json::to_string(&catalog).map_err(|e| e.to_string())?;
    // One SQLite statement publishes the complete validated snapshot atomically.
    db.execute("INSERT INTO settings(key,data) VALUES('litellm_catalog',?1) ON CONFLICT(key) DO UPDATE SET data=excluded.data", [json]).map_err(|e|e.to_string())?;
    Ok(catalog.1)
}

async fn download(url: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("价格更新失败，保留原快照：{e}"))?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    if response.content_length().is_some_and(|n| n > LIMIT as u64) {
        return Err("价格表超过 16 MiB".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        if bytes.len() + chunk.len() > LIMIT {
            return Err("价格表超过 16 MiB".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|_| "价格表不是 UTF-8".into())
}

pub async fn update() -> Result<TracePriceStatus, String> {
    static UPDATING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = UPDATING.try_lock().map_err(|_| "价格更新正在进行")?;
    let raw = download(URL).await?;
    let date = chrono::Utc::now().to_rfc3339();
    crate::blocking::run(move || install(&store::open()?, &raw, &date))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bundled_catalog_has_distinct_providers_and_explicit_rates() {
        let (rows, status) = parse(BUNDLED, BUNDLED_DATE, true).unwrap();
        assert!(status.models > 1000);
        println!(
            "LiteLLM bundled snapshot: {} models, {} providers, {} skipped, sha256={}",
            status.models, status.providers, status.skipped, status.snapshot
        );
        let p = rows
            .iter()
            .find(|p| p.model == "gpt-5.4" && p.provider == "openai")
            .unwrap();
        assert!(p
            .rates
            .iter()
            .any(|r| r.tier == "flex" && r.above_tokens == 272000));
        assert!(rows.iter().any(|p| p.provider == "deepseek"));
    }
    #[test]
    fn validates_and_does_not_overwrite_on_invalid_update() {
        let db = Connection::open_in_memory().unwrap();
        db.execute("CREATE TABLE settings(key TEXT PRIMARY KEY,data TEXT)", [])
            .unwrap();
        let raw = r#"{"x":{"mode":"chat","litellm_provider":"private","input_cost_per_token":0,"output_cost_per_token":0,"cache_creation_input_token_cost_above_1hr":0.000002,"aliases":["alias"]}}"#;
        let status = install(&db, raw, "today").unwrap();
        assert_eq!(status.models, 1);
        assert!(install(&db, "{}", "tomorrow").is_err());
        let rows = prices(&db).unwrap();
        assert_eq!(rows[0].checked_at, "today");
        assert!(rows[0].cache_write_ambiguous);
        assert!(!rows[0].rates.iter().any(|r| r.kind == "cached"));
        assert_eq!(rows[0].aliases, vec!["alias"]);
    }

    #[test]
    fn tiered_ranges_keep_boundaries_and_invalid_models_are_excluded() {
        let raw = r#"{"q":{"mode":"chat","litellm_provider":"dashscope","tiered_pricing":[{"range":[0,200000],"input_cost_per_token":0.000001,"output_cost_per_token":0.000002},{"range":[200000,1000000],"input_cost_per_token":0.000003,"output_cost_per_token":0.000004}]},"bad":{"mode":"chat","litellm_provider":"x","input_cost_per_token":-1,"output_cost_per_token":1}}"#;
        let (rows, status) = parse(raw, "today", false).unwrap();
        assert_eq!(status.models, 1);
        assert_eq!(status.skipped, 1);
        assert!(rows[0].rates.iter().any(|r| r.above_tokens == 200000
            && r.up_to_tokens == Some(1000000)
            && r.usd_per_million == 3.0));
    }

    #[tokio::test]
    async fn downloads_public_data_without_credentials_and_rejects_oversized_response() {
        use std::io::{Read, Write};
        for oversized in [false, true] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut request = vec![0; 8192];
                let n = socket.read(&mut request).unwrap();
                let request = String::from_utf8_lossy(&request[..n]).to_lowercase();
                assert!(request.starts_with("get /prices "));
                assert!(!request.contains("authorization"));
                let body = "{}";
                let length = if oversized { LIMIT + 1 } else { body.len() };
                write!(socket,"HTTP/1.1 200 OK\r\nContent-Length: {length}\r\nConnection: close\r\n\r\n{body}").unwrap();
            });
            let result = download(&format!("http://{addr}/prices")).await;
            if oversized {
                assert!(result.unwrap_err().contains("16 MiB"));
            } else {
                assert_eq!(result.unwrap(), "{}");
            }
            server.join().unwrap();
        }
    }
}

pub fn policy(db: &Connection) -> Result<TracePricePolicy, String> {
    let json: Option<String> = db
        .query_row(
            "SELECT data FROM settings WHERE key='price_policy'",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    json.map(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .unwrap_or_else(|| Ok(TracePricePolicy::default()))
}

pub fn save_policy(db: &Connection, mut policy: TracePricePolicy) -> Result<(), String> {
    if policy.provider_order.len() > 256 || policy.bindings.len() > 500 {
        return Err("供应商优先级或绑定数量超限".into());
    }
    let mut providers = BTreeSet::new();
    for p in &mut policy.provider_order {
        *p = p.trim().to_lowercase();
        if p.is_empty() || p.len() > 160 || !providers.insert(p.clone()) {
            return Err("供应商优先级包含空值、重复项或过长名称".into());
        }
    }
    let mut keys = BTreeSet::new();
    for b in &mut policy.bindings {
        b.model = b.model.trim().into();
        b.provider = b.provider.trim().to_lowercase();
        b.target_model = b.target_model.trim().into();
        b.target_provider = b.target_provider.trim().to_lowercase();
        if b.model.is_empty()
            || b.model.len() > 512
            || b.provider.len() > 160
            || b.target_model.is_empty()
            || b.target_model.len() > 512
            || b.target_provider.is_empty()
            || b.target_provider.len() > 160
            || b.application.len() > 160
            || b.source_id.len() > 512
            || (!b.source_id.is_empty() && b.application.is_empty())
            || !keys.insert((
                b.model.clone(),
                b.provider.clone(),
                b.application.clone(),
                b.source_id.clone(),
            ))
        {
            return Err("模型绑定无效或在同一范围内重复".into());
        }
    }
    db.execute("INSERT INTO settings(key,data) VALUES('price_policy',?1) ON CONFLICT(key) DO UPDATE SET data=excluded.data", [serde_json::to_string(&policy).map_err(|e| e.to_string())?]).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn save(prices: Vec<TracePrice>) -> Result<(), String> {
    if prices.len() > 100 {
        return Err("最多保存 100 个模型价格".into());
    }
    for p in &prices {
        if p.model.trim().is_empty()
            || p.model.len() > 512
            || p.provider.len() > 160
            || p.source != "custom"
            || p.rates.len() > 128
            || p.rates.iter().any(|r| {
                !["input", "output", "cached", "write", "reasoning"].contains(&r.kind.as_str())
                    || !["standard", "priority", "flex", "batch"].contains(&r.tier.as_str())
                    || !r.usd_per_million.is_finite()
                    || r.usd_per_million < 0.0
                    || r.usd_per_million > 1_000_000.0
                    || r.up_to_tokens.is_some_and(|hi| hi <= r.above_tokens)
            })
            || ![
                p.input,
                p.cached,
                p.output,
                p.cache_write.unwrap_or(0.0),
                p.long_input_multiplier,
                p.long_output_multiplier,
            ]
            .iter()
            .all(|n| n.is_finite() && *n >= 0.0 && *n <= 1_000_000.0)
        {
            return Err("模型名或价格无效".into());
        }
    }
    store::open()?.execute("INSERT INTO settings(key,data) VALUES('prices',?1) ON CONFLICT(key) DO UPDATE SET data=excluded.data",[serde_json::to_string(&prices).map_err(|e|e.to_string())?]).map_err(|e|e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod policy_tests {
    use super::*;

    #[test]
    fn policy_round_trip_and_invalid_changes_preserve_saved_policy() {
        let db = Connection::open_in_memory().unwrap();
        db.execute("CREATE TABLE settings(key TEXT PRIMARY KEY,data TEXT)", [])
            .unwrap();
        assert!(policy(&db).unwrap().bindings.is_empty());
        let value = TracePricePolicy {
            provider_order: vec![" OpenAI ".into()],
            bindings: vec![TracePriceBinding {
                model: "deployment".into(),
                provider: "".into(),
                application: "workbuddy".into(),
                source_id: "source".into(),
                target_model: "canonical".into(),
                target_provider: "OpenAI".into(),
            }],
        };
        save_policy(&db, value).unwrap();
        let saved = policy(&db).unwrap();
        assert_eq!(saved.provider_order, vec!["openai"]);
        assert_eq!(saved.bindings[0].target_provider, "openai");
        assert!(saved.bindings[0].provider.is_empty());
        let mut duplicate = saved.clone();
        duplicate.bindings.push(saved.bindings[0].clone());
        assert!(save_policy(&db, duplicate).is_err());
        let mut invalid_scope = saved.clone();
        invalid_scope.bindings[0].application.clear();
        assert!(save_policy(&db, invalid_scope).is_err());
        let mut duplicate_provider = saved.clone();
        duplicate_provider.provider_order.push("OPENAI".into());
        assert!(save_policy(&db, duplicate_provider).is_err());
        assert_eq!(
            serde_json::to_string(&policy(&db).unwrap()).unwrap(),
            serde_json::to_string(&saved).unwrap()
        );
    }
}
