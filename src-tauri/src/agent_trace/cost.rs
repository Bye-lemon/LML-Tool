//! Price selection and token valuation shared by all application entry points.
use super::dto::*;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedPrice {
    #[serde(flatten)]
    pub price: TracePrice,
    pub binding: Option<TracePriceBinding>,
    pub missing_target: bool,
    pub preference_rank: Option<usize>,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PriceContext {
    pub application: String,
    pub source_id: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CostRow {
    pub usage: TraceModelUsage,
    pub price: Option<ResolvedPrice>,
    pub usd: Option<f64>,
    pub reason: String,
    pub long: bool,
    pub priced_tokens: u64,
    pub match_note: String,
}
#[derive(Serialize)]
pub struct CostTotal {
    pub rows: Vec<CostRow>,
    pub usd: Option<f64>,
    pub complete: bool,
    pub coverage: Option<f64>,
}
pub struct PriceIndex {
    prices: Vec<ResolvedPrice>,
    exact: HashMap<(String, String), Vec<usize>>,
    unknown: HashMap<String, Vec<usize>>,
    bindings: HashMap<(String, String), usize>,
    providers: HashSet<String>,
    direct: HashSet<String>,
}
impl PriceIndex {
    pub fn new(prices: Vec<ResolvedPrice>) -> Self {
        let ordinary: Vec<_> = prices
            .iter()
            .filter(|p| p.binding.is_none() && !p.price.provider.trim().is_empty())
            .collect();
        let providers: HashSet<_> = ordinary
            .iter()
            .map(|p| p.price.provider.to_lowercase())
            .collect();
        let direct: HashSet<_> = ordinary.iter().flat_map(|p| names(&p.price)).collect();
        let mut result = Self {
            prices,
            exact: HashMap::new(),
            unknown: HashMap::new(),
            bindings: HashMap::new(),
            providers,
            direct,
        };
        for (i, p) in result.prices.iter().enumerate() {
            if let Some(binding) = &p.binding {
                let key = (binding.model.clone(), binding.provider.to_lowercase());
                let existing = result
                    .bindings
                    .get(&key)
                    .map(|index| scope(result.prices[*index].binding.as_ref().unwrap()));
                if existing.is_none_or(|old| scope(binding) > old) {
                    result.bindings.insert(key, i);
                }
            } else if !p.price.provider.trim().is_empty() {
                for name in names(&p.price) {
                    result
                        .exact
                        .entry((p.price.provider.to_lowercase(), name.clone()))
                        .or_default()
                        .push(i);
                    for candidate in result.candidates(&name) {
                        result.unknown.entry(candidate).or_default().push(i);
                    }
                }
            }
        }
        result
    }
    fn candidates(&self, model: &str) -> Vec<String> {
        let mut result = vec![model.to_owned()];
        if let Some((prefix, short)) = model.split_once('/') {
            if !prefix.is_empty()
                && (self.providers.contains(&prefix.to_lowercase()) || self.direct.contains(short))
            {
                result.push(short.to_owned());
            }
        }
        result
    }
    pub fn select(&self, usage: &TraceModelUsage) -> Option<&ResolvedPrice> {
        let provider = usage.provider.trim().to_lowercase();
        if let Some(index) = self.bindings.get(&(usage.model.clone(), provider.clone())) {
            return Some(&self.prices[*index]);
        }
        let mut indexes = if provider.is_empty() {
            self.candidates(&usage.model)
                .iter()
                .flat_map(|name| self.unknown.get(name).into_iter().flatten().copied())
                .collect::<Vec<_>>()
        } else {
            self.exact
                .get(&(provider, usage.model.clone()))
                .cloned()
                .unwrap_or_default()
        };
        indexes.sort_unstable();
        indexes.dedup();
        let mut matches: Vec<_> = indexes.into_iter().map(|i| &self.prices[i]).collect();
        if usage.provider.trim().is_empty() {
            matches.sort_by_key(|p| {
                (
                    p.preference_rank.unwrap_or(usize::MAX),
                    p.price.model != usage.model,
                    p.price.provider.to_lowercase(),
                    p.price.source != "custom",
                    p.price.model.clone(),
                    p.price.source.clone(),
                    p.price.snapshot.clone(),
                )
            });
            return matches.first().copied();
        }
        if matches.iter().any(|p| p.price.source == "custom") {
            matches.retain(|p| p.price.source == "custom");
        }
        if matches.iter().any(|p| p.price.model == usage.model) {
            matches.retain(|p| p.price.model == usage.model);
        }
        (matches.len() == 1).then(|| matches[0])
    }
}

/// One bounded cache. The key covers every persisted input and the binding scope.
pub fn snapshot(
    db: &rusqlite::Connection,
    context: Option<&PriceContext>,
) -> Result<std::sync::Arc<PriceIndex>, String> {
    use rusqlite::OptionalExtension;
    use sha2::{Digest, Sha256};
    use std::sync::{Arc, Mutex, OnceLock};
    type CachedIndex = Option<(Vec<u8>, Arc<PriceIndex>)>;
    static CACHE: OnceLock<Mutex<CachedIndex>> = OnceLock::new();
    let mut hash = Sha256::new();
    for key in ["litellm_catalog", "prices", "price_policy"] {
        let value: Option<String> = db
            .query_row("SELECT data FROM settings WHERE key=?1", [key], |r| {
                r.get(0)
            })
            .optional()
            .map_err(|e| e.to_string())?;
        if let Some(value) = value {
            hash.update([1]);
            hash.update((value.len() as u64).to_le_bytes());
            hash.update(value.as_bytes());
        } else {
            hash.update([0]);
        }
    }
    hash.update(serde_json::to_vec(&context).map_err(|e| e.to_string())?);
    let key = hash.finalize().to_vec();
    let mut cached = CACHE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "计价缓存锁错误")?;
    if let Some((old, index)) = cached.as_ref().filter(|(old, _)| *old == key) {
        let _ = old;
        return Ok(index.clone());
    }
    let index = Arc::new(PriceIndex::new(resolve(
        &super::pricing::prices(db)?,
        &super::pricing::policy(db)?,
        context,
    )));
    *cached = Some((key, index.clone()));
    Ok(index)
}

fn scope(binding: &TracePriceBinding) -> u8 {
    if !binding.source_id.is_empty() {
        2
    } else if !binding.application.is_empty() {
        1
    } else {
        0
    }
}
pub fn resolve(
    prices: &[TracePrice],
    policy: &TracePricePolicy,
    context: Option<&PriceContext>,
) -> Vec<ResolvedPrice> {
    let mut result: Vec<_> = prices
        .iter()
        .map(|p| ResolvedPrice {
            price: p.clone(),
            binding: None,
            missing_target: false,
            preference_rank: policy
                .provider_order
                .iter()
                .position(|v| v.eq_ignore_ascii_case(&p.provider)),
        })
        .collect();
    for binding in &policy.bindings {
        if (!binding.application.is_empty()
            && context.is_none_or(|c| c.application != binding.application))
            || (!binding.source_id.is_empty()
                && context.is_none_or(|c| c.source_id != binding.source_id))
        {
            continue;
        }
        let target = prices.iter().find(|p| {
            p.source != "custom"
                && p.source != "binding"
                && p.provider.eq_ignore_ascii_case(&binding.target_provider)
                && p.model == binding.target_model
        });
        let mut price = target.cloned().unwrap_or_else(|| TracePrice {
            model: binding.target_model.clone(),
            provider: binding.target_provider.clone(),
            input: 0.0,
            cached: 0.0,
            output: 0.0,
            cache_write: None,
            long_threshold: None,
            long_input_multiplier: 1.0,
            long_output_multiplier: 1.0,
            source: String::new(),
            checked_at: String::new(),
            aliases: vec![],
            rates: vec![],
            snapshot: String::new(),
            warnings: vec![],
            cache_write_ambiguous: false,
        });
        price.source = "binding".into();
        result.push(ResolvedPrice {
            price,
            binding: Some(binding.clone()),
            missing_target: target.is_none(),
            preference_rank: None,
        });
    }
    result
}
fn names(p: &TracePrice) -> Vec<String> {
    let prefix = format!("{}/", p.provider);
    std::iter::once(&p.model)
        .chain(p.aliases.iter())
        .flat_map(|s| {
            let mut result = vec![s.clone()];
            if let Some(short) = s.strip_prefix(&prefix) {
                result.push(short.to_owned());
            }
            result
        })
        .collect()
}
fn rates(p: &TracePrice) -> Vec<TracePriceRate> {
    if !p.rates.is_empty() {
        return p.rates.clone();
    }
    let mut result = vec![];
    for (kind, value) in [
        ("input", Some(p.input)),
        ("cached", Some(p.cached)),
        ("write", p.cache_write),
        ("output", Some(p.output)),
    ] {
        if let Some(value) = value {
            result.push(TracePriceRate {
                kind: kind.into(),
                tier: "standard".into(),
                above_tokens: 0,
                up_to_tokens: None,
                usd_per_million: value,
            });
            if let Some(threshold) = p.long_threshold {
                result.push(TracePriceRate {
                    kind: kind.into(),
                    tier: "standard".into(),
                    above_tokens: threshold,
                    up_to_tokens: None,
                    usd_per_million: value
                        * if kind == "output" {
                            p.long_output_multiplier
                        } else {
                            p.long_input_multiplier
                        },
                });
            }
        }
    }
    result
}
fn bucket(
    tokens: &TraceTokens,
    context: Option<u64>,
    tier: &str,
    price: &TracePrice,
) -> Result<f64, String> {
    if tokens.cached.saturating_add(tokens.cache_write) > tokens.input
        || tokens.reasoning > tokens.output
    {
        return Err("Token 分类超出总量".into());
    }
    if price
        .warnings
        .iter()
        .any(|s| s.starts_with("未支持的价格条件"))
    {
        return Err("价目包含暂不支持的计费条件".into());
    }
    if tokens.cache_write > 0 && price.cache_write_ambiguous {
        return Err("未记录缓存写入时长，无法选择价格".into());
    }
    let rates = rates(price);
    if rates
        .iter()
        .any(|r| r.above_tokens > 0 || r.up_to_tokens.is_some())
        && context.is_none()
    {
        return Err("缺少逐次上下文用量，无法确定价格档位".into());
    }
    if !rates.iter().any(|r| r.tier == tier) {
        return Err("该服务等级没有明确价格".into());
    }
    if tier != "standard"
        && rates.iter().any(|r| {
            r.tier == "standard"
                && r.above_tokens > 0
                && context.is_some_and(|c| c > r.above_tokens)
        })
        && !rates.iter().any(|r| {
            r.tier == tier && r.above_tokens > 0 && context.is_some_and(|c| c > r.above_tokens)
        })
    {
        return Err("缺少该服务等级的长上下文价目".into());
    }
    let rate = |kind: &str| {
        let mut matching: Vec<_> = rates
            .iter()
            .filter(|r| {
                r.kind == kind
                    && r.tier == tier
                    && (r.above_tokens == 0 || context.is_some_and(|c| c > r.above_tokens))
                    && r.up_to_tokens
                        .is_none_or(|limit| context.is_some_and(|c| c <= limit))
            })
            .collect();
        matching.sort_by_key(|r| std::cmp::Reverse(r.above_tokens));
        if matching.len() > 1 && matching[0].above_tokens == matching[1].above_tokens {
            None
        } else {
            matching.first().map(|r| r.usd_per_million)
        }
    };
    let output = rate("output");
    let mut sum = 0.0;
    for (count, amount, label) in [
        (
            tokens.input - tokens.cached - tokens.cache_write,
            rate("input"),
            "输入",
        ),
        (tokens.cached, rate("cached"), "缓存读取"),
        (tokens.cache_write, rate("write"), "缓存写入"),
        (tokens.output - tokens.reasoning, output, "输出"),
        (tokens.reasoning, rate("reasoning").or(output), "推理输出"),
    ] {
        if count > 0 && amount.is_none() {
            return Err(format!("缺少{label}单价"));
        }
        sum += count as f64 * amount.unwrap_or(0.0);
    }
    Ok(sum / 1e6)
}
fn row(usage: &TraceModelUsage, index: &PriceIndex) -> CostRow {
    let prices = &index.prices;
    let selected = index.select(usage);
    let mut result = CostRow {
        usage: usage.clone(),
        price: selected.cloned(),
        usd: None,
        reason: String::new(),
        long: false,
        priced_tokens: 0,
        match_note: String::new(),
    };
    let Some(p) = selected else {
        result.reason = if usage.provider.is_empty() {
            "服务商未记录，且未找到同名模型价目"
        } else if prices.iter().any(|p| {
            p.price.source == "custom"
                && p.price.provider.is_empty()
                && p.price.model == usage.model
        }) {
            "旧自定义价格未绑定服务商，请重新保存"
        } else {
            "未找到唯一的服务商与模型价目"
        }
        .into();
        return result;
    };
    if let Some(b) = &p.binding {
        result.match_note = format!(
            "用户绑定：{} / {}（{}）{}",
            p.price.provider,
            p.price.model,
            if !b.source_id.is_empty() {
                "当前来源"
            } else if !b.application.is_empty() {
                "当前应用"
            } else {
                "全局"
            },
            if p.missing_target {
                "；目录目标已不存在"
            } else {
                "；跟随目录更新"
            }
        );
    } else if usage.provider.trim().is_empty() {
        result.match_note = format!(
            "服务商未记录，{}：{} / {}；仅作估算",
            if p.preference_rank.is_some() {
                "按配置优先级匹配"
            } else if p.price.model == usage.model {
                "按精确模型名及稳定排序回退匹配"
            } else {
                "按目录别名及稳定排序回退匹配"
            },
            p.price.provider,
            p.price.model
        );
    }
    if p.missing_target {
        result.reason = "绑定的目录价目不存在，请重新绑定".into();
        return result;
    }
    let fallback = vec![TracePricingBucket {
        context_tokens: if usage.points == 1 {
            usage.max_context_tokens
        } else {
            None
        },
        tokens: usage.tokens.clone(),
    }];
    let buckets = if usage.pricing_buckets.is_empty() {
        &fallback
    } else {
        &usage.pricing_buckets
    };
    let tier = usage.service_tier.to_lowercase();
    let tier = match tier.as_str() {
        "" | "default" | "auto" => "standard",
        "fast" => "priority",
        "batches" => "batch",
        value => value,
    };
    let mut reasons = vec![];
    for b in buckets {
        let mut context = b.context_tokens;
        let provider = if usage.provider.trim().is_empty() {
            &p.price.provider
        } else {
            usage.provider.trim()
        };
        if provider.eq_ignore_ascii_case("openai")
            && usage.model.strip_prefix("openai/").unwrap_or(&usage.model) == "gpt-5.4"
            && usage.session_long_context
        {
            context = context.map(|c| c.max(272001));
        }
        result.long |= p
            .price
            .rates
            .iter()
            .any(|r| r.above_tokens > 0 && context.is_some_and(|c| c > r.above_tokens));
        match bucket(&b.tokens, context, tier, &p.price) {
            Ok(value) => {
                result.usd = Some(result.usd.unwrap_or(0.0) + value);
                result.priced_tokens += b.tokens.input + b.tokens.output;
            }
            Err(error) => {
                if !reasons.contains(&error) {
                    reasons.push(error);
                }
            }
        }
    }
    result.reason = reasons.join("；");
    result
}
#[cfg(test)]
fn calculate(
    summary: &TraceSummary,
    prices: &[TracePrice],
    policy: &TracePricePolicy,
    context: Option<&PriceContext>,
) -> CostTotal {
    calculate_indexed(summary, &PriceIndex::new(resolve(prices, policy, context)))
}
pub fn calculate_indexed(summary: &TraceSummary, index: &PriceIndex) -> CostTotal {
    let rows: Vec<_> = summary
        .models
        .iter()
        .map(|usage| row(usage, index))
        .collect();
    let known: Vec<_> = rows.iter().filter(|r| r.usd.is_some()).collect();
    let total = summary.tokens.input + summary.tokens.output;
    let cost = CostTotal {
        usd: if known.is_empty() {
            None
        } else {
            Some(known.iter().filter_map(|r| r.usd).sum())
        },
        complete: summary.usage_points > 0
            && known.len() == rows.len()
            && rows.iter().all(|r| r.reason.is_empty()),
        coverage: (total > 0)
            .then(|| known.iter().map(|r| r.priced_tokens).sum::<u64>() as f64 / total as f64),
        rows,
    };
    cost
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn snapshot_reuses_index_and_invalidates_on_catalog_override_and_policy_changes() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE settings(key TEXT PRIMARY KEY,data TEXT NOT NULL)")
            .unwrap();
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/agent-trace-cost.json"
        ))
        .unwrap();
        let price: TracePrice = serde_json::from_value(cases[0]["prices"][0].clone()).unwrap();
        let catalog =
            serde_json::to_string(&(vec![price.clone()], TracePriceStatus::default())).unwrap();
        db.execute(
            "INSERT INTO settings VALUES('litellm_catalog',?1)",
            [catalog],
        )
        .unwrap();
        let first = snapshot(&db, None).unwrap();
        assert!(std::sync::Arc::ptr_eq(
            &first,
            &snapshot(&db, None).unwrap()
        ));
        let policy = TracePricePolicy {
            provider_order: vec!["openai".into()],
            bindings: vec![],
        };
        db.execute(
            "INSERT INTO settings VALUES('price_policy',?1)",
            [serde_json::to_string(&policy).unwrap()],
        )
        .unwrap();
        let second = snapshot(&db, None).unwrap();
        assert!(!std::sync::Arc::ptr_eq(&first, &second));
        let mut custom = price;
        custom.source = "custom".into();
        custom.input = 9.0;
        db.execute(
            "INSERT INTO settings VALUES('prices',?1)",
            [serde_json::to_string(&vec![custom.clone()]).unwrap()],
        )
        .unwrap();
        let third = snapshot(&db, None).unwrap();
        assert!(!std::sync::Arc::ptr_eq(&second, &third));
        let usage = TraceModelUsage {
            model: custom.model.clone(),
            provider: custom.provider.clone(),
            ..Default::default()
        };
        assert_eq!(third.select(&usage).unwrap().price.source, "custom");
        let catalog = serde_json::to_string(&(vec![custom], TracePriceStatus::default())).unwrap();
        db.execute(
            "UPDATE settings SET data=?1 WHERE key='litellm_catalog'",
            [catalog],
        )
        .unwrap();
        assert!(!std::sync::Arc::ptr_eq(
            &third,
            &snapshot(&db, None).unwrap()
        ));
    }
    #[test]
    fn matches_established_ts_pricing_cases() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/agent-trace-cost.json"
        ))
        .unwrap();
        for (index, case) in cases.as_array().unwrap().iter().enumerate() {
            let result = calculate(
                &serde_json::from_value(case["summary"].clone()).unwrap(),
                &serde_json::from_value::<Vec<TracePrice>>(case["prices"].clone()).unwrap(),
                &serde_json::from_value(case["policy"].clone()).unwrap(),
                serde_json::from_value::<Option<PriceContext>>(case["context"].clone())
                    .unwrap()
                    .as_ref(),
            );
            let mut actual = serde_json::to_value(result).unwrap();
            for row in actual["rows"].as_array_mut().unwrap() {
                if !row["price"].is_null() {
                    row["price"] = serde_json::json!({"model":row["price"]["model"], "provider":row["price"]["provider"], "source":row["price"]["source"]});
                }
            }
            fn compare(actual: &serde_json::Value, expected: &serde_json::Value, case: usize) {
                match (actual, expected) {
                    (serde_json::Value::Number(a), serde_json::Value::Number(b)) => assert!(
                        (a.as_f64().unwrap() - b.as_f64().unwrap()).abs() < 1e-10,
                        "case {case}: {a} != {b}"
                    ),
                    (serde_json::Value::Object(a), serde_json::Value::Object(b)) => {
                        assert_eq!(a.len(), b.len());
                        for (key, value) in b {
                            compare(&a[key], value, case);
                        }
                    }
                    (serde_json::Value::Array(a), serde_json::Value::Array(b)) => {
                        assert_eq!(a.len(), b.len());
                        for (a, b) in a.iter().zip(b) {
                            compare(a, b, case);
                        }
                    }
                    _ => assert_eq!(actual, expected, "case {case}"),
                }
            }
            compare(&actual, &case["expected"], index);
        }
    }
}
