use super::nlp_vectors::{VectorDataset, VectorRow};
#[path = "nlp_vector_analysis/multiscale.rs"]
mod multiscale;
#[path = "nlp_vector_analysis/profile.rs"]
mod profile;
#[path = "nlp_vector_analysis/threshold.rs"]
mod threshold;
use crate::task_manager::{manager, TaskError, TaskKind};
use nalgebra::{DMatrix, SymmetricEigen};
use rand::{rngs::StdRng, seq::SliceRandom, RngExt, SeedableRng};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};

fn checkpoint(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::Acquire) {
        Err("向量分析已取消".into())
    } else {
        Ok(())
    }
}

const SAMPLE_LIMIT: usize = 768;
const SEED: u64 = 42;
#[derive(Clone, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct AnalysisOptions {
    pub sample_size: usize,
    pub seed: u64,
    pub group_field: String,
    pub neighbor_scope: String,
    pub stratified: bool,
}
impl Default for AnalysisOptions {
    fn default() -> Self {
        Self {
            sample_size: SAMPLE_LIMIT,
            seed: SEED,
            group_field: "label".into(),
            neighbor_scope: "full".into(),
            stratified: false,
        }
    }
}
fn validate_options(options: &AnalysisOptions) -> Result<(), String> {
    if !(1..=2048).contains(&options.sample_size)
        || !["full", "sample"].contains(&options.neighbor_scope.as_str())
        || options.group_field.chars().count() > 80
    {
        return Err(
            "分析样本数为 1–2048；近邻范围必须为 full 或 sample，分组字段最多 80 字符".into(),
        );
    }
    Ok(())
}
fn group(row: &VectorRow, field: &str) -> Option<String> {
    match field {
        "label" => row.label.clone(),
        "documentId" | "document_id" => row.document_id.clone(),
        "id" => row.id.clone(),
        _ => row
            .metadata
            .get(field.strip_prefix("metadata.").unwrap_or(field))
            .and_then(|v| match v {
                Value::Null => None,
                Value::String(s) => Some(s.clone()),
                _ => Some(v.to_string()),
            }),
    }
}
fn sample_indices(
    groups: &[Option<String>],
    limit: usize,
    stratified: bool,
    rng: &mut StdRng,
) -> Vec<usize> {
    if groups.len() <= limit {
        return (0..groups.len()).collect();
    }
    if !stratified {
        let mut indices: Vec<usize> = (0..groups.len()).collect();
        indices.shuffle(rng);
        indices.truncate(limit);
        indices.sort_unstable();
        return indices;
    }
    let mut buckets: BTreeMap<Option<String>, Vec<usize>> = BTreeMap::new();
    for (index, key) in groups.iter().enumerate() {
        buckets.entry(key.clone()).or_default().push(index);
    }
    let bucket_count = buckets.len();
    let reserve = if bucket_count <= limit { 1 } else { 0 };
    let remaining = limit.saturating_sub(bucket_count * reserve);
    let mut selected = Vec::new();
    let mut rest = Vec::new();
    for bucket in buckets.values_mut() {
        bucket.shuffle(rng);
        let quota = (reserve + remaining * bucket.len() / groups.len()).min(bucket.len());
        selected.extend(bucket.drain(..quota));
        rest.append(bucket);
    }
    rest.shuffle(rng);
    selected.extend(rest.into_iter().take(limit - selected.len()));
    selected.sort_unstable();
    selected
}
fn mean(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        None
    } else {
        Some(values.iter().sum::<f64>() / values.len() as f64)
    }
}
fn quantile(values: &[f64], p: f64) -> f64 {
    if values.is_empty() {
        return 0.;
    }
    let mut ordered = values.to_vec();
    ordered.sort_by(f64::total_cmp);
    let x = (ordered.len() - 1) as f64 * p;
    let lower = x.floor() as usize;
    let upper = x.ceil() as usize;
    ordered[lower] + (ordered[upper] - ordered[lower]) * x.fract()
}
fn stats(values: &[f64]) -> Value {
    let Some(avg) = mean(values) else {
        return Value::Null;
    };
    json!({"mean":avg,"std":(values.iter().map(|x|(x-avg).powi(2)).sum::<f64>()/values.len() as f64).sqrt(),"min":values.iter().copied().fold(f64::INFINITY,f64::min),"max":values.iter().copied().fold(f64::NEG_INFINITY,f64::max),"p01":quantile(values,0.01),"p05":quantile(values,0.05),"p25":quantile(values,0.25),"p50":quantile(values,0.5),"p75":quantile(values,0.75),"p95":quantile(values,0.95),"p99":quantile(values,0.99)})
}
fn histogram(values: &[f64], min: f64, max: f64) -> Vec<Value> {
    let width = if max > min {
        (max - min) / 24.
    } else {
        1. / 24.
    };
    let mut bins = [0usize; 24];
    for value in values {
        let i = (((value - min) / width).floor() as isize).clamp(0, 23) as usize;
        bins[i] += 1;
    }
    bins.iter()
        .enumerate()
        .map(|(i, n)| json!({"x":min+(i as f64+0.5)*width,"count":n}))
        .collect()
}
fn cosine(a: &[f64], b: &[f64]) -> f64 {
    a.iter()
        .zip(b)
        .map(|(a, b)| a * b)
        .sum::<f64>()
        .clamp(-1., 1.)
}

#[cfg(test)]
fn analyze(data: VectorDataset) -> Result<Value, String> {
    analyze_with_options(data, AnalysisOptions::default())
}
#[cfg(test)]
fn analyze_with_options(data: VectorDataset, options: AnalysisOptions) -> Result<Value, String> {
    analyze_with_cancellation(data, options, &AtomicBool::new(false), &|_| {})
}
fn analyze_with_cancellation(
    data: VectorDataset,
    options: AnalysisOptions,
    cancel: &AtomicBool,
    progress: &dyn Fn(f64),
) -> Result<Value, String> {
    checkpoint(cancel)?;
    let start = std::time::Instant::now();
    let n = data.rows.len();
    if n == 0 {
        return Err("向量库为空".into());
    }
    validate_options(&options)?;
    let dimensions = data.collection.dimensions;
    if !(2..=4096).contains(&dimensions) {
        return Err("向量维度或数值无效".into());
    }
    for row in &data.rows {
        checkpoint(cancel)?;
        if row.vector.len() != dimensions || row.vector.iter().any(|value| !value.is_finite()) {
            return Err("向量维度或数值无效".into());
        }
    }
    let groups: Vec<Option<String>> = data
        .rows
        .iter()
        .map(|r| group(r, &options.group_field))
        .collect();
    let mut rng = StdRng::seed_from_u64(options.seed);
    let indices = sample_indices(&groups, options.sample_size, options.stratified, &mut rng);
    let rows: Vec<_> = indices.iter().map(|&i| &data.rows[i]).collect();
    let count = rows.len();
    let mut duplicate_texts = HashSet::new();
    let mut duplicate_vectors = HashSet::new();
    let mut norms = Vec::with_capacity(n);
    for row in &data.rows {
        checkpoint(cancel)?;
        norms.push(
            row.vector
                .iter()
                .map(|v| (*v as f64).powi(2))
                .sum::<f64>()
                .sqrt(),
        );
    }
    if norms.iter().any(|v| *v < 1e-12 || !v.is_finite()) {
        return Err("向量库包含零向量或无效范数".into());
    }
    let normalized: Vec<Vec<f64>> = indices
        .iter()
        .map(|&i| {
            data.rows[i]
                .vector
                .iter()
                .map(|v| *v as f64 / norms[i])
                .collect()
        })
        .collect();
    let candidates: Vec<usize> = if options.neighbor_scope == "full" {
        (0..n).collect()
    } else {
        indices.clone()
    };
    let candidate_count = candidates.len();
    let mut group_counts: BTreeMap<Option<String>, (usize, usize)> = BTreeMap::new();
    for key in &groups {
        group_counts.entry(key.clone()).or_default().0 += 1;
    }
    for &i in &indices {
        group_counts.entry(groups[i].clone()).or_default().1 += 1;
    }
    let group_coverage:Vec<Value>=group_counts.iter().map(|(key,(total,sampled))|json!({"group":key.as_deref().unwrap_or("未分组"),"total":total,"sampled":sampled,"coverage":*sampled as f64 / *total as f64})).collect();
    for row in &data.rows {
        duplicate_texts.insert(row.text.as_str());
        checkpoint(cancel)?;
        duplicate_vectors.insert(row.vector.iter().map(|v| v.to_bits()).collect::<Vec<_>>());
    }
    let mut pairs = Vec::new();
    let mut intra = Vec::new();
    let mut inter = Vec::new();
    let pair_indices: Vec<(usize, usize)> = if count <= 200 {
        (0..count)
            .flat_map(|i| (i + 1..count).map(move |j| (i, j)))
            .collect()
    } else {
        (0..20000)
            .map(|_| {
                let i = rng.random_range(0..count);
                let mut j = rng.random_range(0..count - 1);
                if j >= i {
                    j += 1;
                }
                (i, j)
            })
            .collect()
    };
    for (i, j) in pair_indices {
        checkpoint(cancel)?;
        let score = cosine(&normalized[i], &normalized[j]);
        pairs.push(score);
        if let (Some(a), Some(b)) = (&groups[indices[i]], &groups[indices[j]]) {
            if a == b {
                intra.push(score)
            } else {
                inter.push(score)
            }
        }
    }
    let k = 10.min(candidate_count.saturating_sub(1));
    let mut k_values: Vec<usize> = [1, 5, 10, 20, 50]
        .into_iter()
        .filter(|&v| v < candidate_count)
        .collect();
    if k > 0 && !k_values.contains(&k) {
        k_values.push(k);
        k_values.sort_unstable();
    }
    let mut neighborhoods = Vec::new();
    let mut threshold_counts = Vec::with_capacity(count);
    let mut densities = Vec::new();
    let mut hubs = vec![0usize; n];
    let mut review: HashMap<(usize, usize), f64> = HashMap::new();
    for i in 0..count {
        checkpoint(cancel)?;
        progress(0.1 + 0.65 * i as f64 / count as f64);
        let mut neighbors: Vec<(usize, f64)> = candidates
            .iter()
            .copied()
            .filter(|&j| j != indices[i])
            .map(|j| (j, 0.))
            .collect();
        for (j, score) in &mut neighbors {
            checkpoint(cancel)?;
            *score = normalized[i]
                .iter()
                .zip(&data.rows[*j].vector)
                .map(|(a, b)| a * (*b as f64))
                .sum::<f64>()
                / norms[*j];
            *score = score.clamp(-1., 1.);
        }
        threshold_counts.push(threshold::counts(neighbors.iter().map(|&(_, score)| score)));
        // Retain only 50 candidates per anchor; never allocate a full corpus pair matrix.
        if neighbors.len() > 50 {
            neighbors.select_nth_unstable_by(49, |a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
            neighbors.truncate(50);
        }
        neighbors.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        for &(j, score) in &neighbors {
            if score >= 0.9 {
                let a = indices[i].min(j);
                let b = indices[i].max(j);
                review.insert((a, b), score);
            }
        }
        if k > 0 {
            densities.push(neighbors.iter().take(k).map(|x| x.1).sum::<f64>() / k as f64);
            for (j, _) in neighbors.iter().take(k) {
                hubs[*j] += 1;
            }
        }
        neighborhoods.push(neighbors);
    }
    let purity: Vec<Value>=k_values.iter().map(|&size| {
        let mut pure=Vec::new(); let mut entropies=Vec::new(); let mut normalized_entropies=Vec::new(); let mut sims=Vec::new();
        for (i,neighbors) in neighborhoods.iter().enumerate() {
            sims.push(neighbors.iter().take(size).map(|x|x.1).sum::<f64>()/size as f64);
            let Some(own)=&groups[indices[i]] else {continue};
            let mut labels: HashMap<&str,usize>=HashMap::new();
            for (j,_) in neighbors.iter().take(size) {if let Some(label)=&groups[*j] {*labels.entry(label).or_default()+=1;}}
            let total=labels.values().sum::<usize>();
            if total==0 {continue;}
            pure.push(*labels.get(own.as_str()).unwrap_or(&0) as f64/total as f64);
            let entropy = -labels.values().map(|&v| {let p=v as f64/total as f64;p*p.log2()}).sum::<f64>();
            entropies.push(entropy);
            normalized_entropies.push(if labels.len()>1 {(entropy/(labels.len() as f64).log2()).clamp(0.,1.)} else {0.});
        }
        json!({"k":size,"purity":mean(&pure),"entropy":mean(&entropies),"normalizedEntropy":mean(&normalized_entropies),"similarity":mean(&sims),"labeledAnchors":pure.len()})
    }).collect();
    let multiscale_profile = multiscale::build(
        &neighborhoods,
        &indices,
        &candidates,
        &data.rows.iter().map(|r| r.line).collect::<Vec<_>>(),
        &k_values,
        &options,
        cancel,
    )?;
    let candidate_hubs: Vec<usize> = candidates.iter().map(|&i| hubs[i]).collect();
    let mut sorted_hubs: Vec<f64> = candidate_hubs.iter().map(|&v| v as f64).collect();
    sorted_hubs.sort_by(f64::total_cmp);
    let total_hubs = sorted_hubs.iter().sum::<f64>();
    let mut cumulative = 0.;
    let mut lorenz = vec![json!({"population":0.,"share":0.})];
    for (i, value) in sorted_hubs.iter().enumerate() {
        cumulative += value;
        lorenz.push(json!({"population":(i+1) as f64/candidate_count as f64,"share":if total_hubs>0. {cumulative/total_hubs}else{0.}}));
    }
    let gini = if total_hubs > 0. {
        Some(
            sorted_hubs
                .iter()
                .enumerate()
                .map(|(i, v)| (2. * (i + 1) as f64 - candidate_count as f64 - 1.) * v)
                .sum::<f64>()
                / (candidate_count as f64 * total_hubs),
        )
    } else {
        None
    };
    let density_mean = mean(&densities).unwrap_or(0.);
    let density_std = (densities
        .iter()
        .map(|x| (x - density_mean).powi(2))
        .sum::<f64>()
        / count as f64)
        .sqrt();
    let p01 = quantile(&densities, 0.01);
    let three_sigma = density_mean - 3. * density_std;
    let median = quantile(&densities, 0.5);
    let mad = quantile(
        &densities
            .iter()
            .map(|v| (v - median).abs())
            .collect::<Vec<_>>(),
        0.5,
    );
    let robust_scale = 1.4826 * mad;
    let robust_threshold = if robust_scale > 1e-12 {
        Some(median - 3.5 * robust_scale)
    } else {
        None
    };
    let robust_outliers: Vec<Value> = densities
        .iter()
        .enumerate()
        .filter_map(|(i, &density)| {
            let score = if robust_scale > 1e-12 {
                (median - density) / robust_scale
            } else {
                0.
            };
            (score > 3.5).then(|| json!({"line":rows[i].line,"density":density,"score":score}))
        })
        .collect();

    // Work on the smaller of feature covariance and the bounded anchor Gram matrix.
    // This is at most 2048² elements, regardless of the corpus size; never N_corpus².
    let center: Vec<f64> = (0..dimensions)
        .map(|d| normalized.iter().map(|v| v[d]).sum::<f64>() / count as f64)
        .collect();
    checkpoint(cancel)?;
    progress(0.8);
    let centered = DMatrix::from_fn(count, dimensions, |i, d| normalized[i][d] - center[d]);
    let divisor = count.saturating_sub(1).max(1) as f64;
    let dual = count < dimensions;
    let covariance = if dual {
        (&centered * &centered.transpose()) / divisor
    } else {
        (&centered.transpose() * &centered) / divisor
    };
    checkpoint(cancel)?;
    // nalgebra's multiplication/eigensolver cannot be interrupted midway.
    // Leave the task cancel_requested and retain its worker until return.
    let eig = SymmetricEigen::new(covariance);
    checkpoint(cancel)?;
    progress(0.9);
    let mut order: Vec<usize> = (0..eig.eigenvalues.len()).collect();
    order.sort_by(|&i, &j| eig.eigenvalues[j].total_cmp(&eig.eigenvalues[i]));
    let eigenvalues: Vec<f64> = order.iter().map(|&i| eig.eigenvalues[i].max(0.)).collect();
    let total_variance = eigenvalues.iter().sum::<f64>();
    let ratios: Vec<f64> = eigenvalues
        .iter()
        .map(|v| {
            if total_variance > 1e-14 {
                v / total_variance
            } else {
                0.
            }
        })
        .collect();
    let mut cumulative_variance = 0.;
    let spectrum: Vec<Value> = ratios
        .iter()
        .enumerate()
        .map(|(i, &ratio)| {
            cumulative_variance += ratio;
            json!({"pc":i+1,"ratio":ratio,"cumulative":cumulative_variance.min(1.)})
        })
        .collect();
    let effective_dimension = |p: f64| -> Option<usize> {
        if total_variance <= 1e-14 {
            return None;
        }
        let mut c = 0.;
        ratios
            .iter()
            .position(|v| {
                c += v;
                c + 1e-10 >= p
            })
            .map(|i| i + 1)
    };
    let effective_rank = if total_variance > 1e-14 {
        Some(
            (-ratios
                .iter()
                .filter(|&&p| p > 1e-14)
                .map(|p| p * p.ln())
                .sum::<f64>())
            .exp(),
        )
    } else {
        None
    };
    let mut components: Vec<Vec<f64>> = order
        .iter()
        .take(3)
        .map(|&i| {
            if dual {
                let scale = (eig.eigenvalues[i].max(0.) * divisor).sqrt();
                if scale < 1e-10 {
                    vec![0.; dimensions]
                } else {
                    (0..dimensions)
                        .map(|d| {
                            (0..count)
                                .map(|r| centered[(r, d)] * eig.eigenvectors[(r, i)])
                                .sum::<f64>()
                                / scale
                        })
                        .collect()
                }
            } else {
                eig.eigenvectors.column(i).iter().copied().collect()
            }
        })
        .collect();
    while components.len() < 3 {
        components.push(vec![0.; dimensions]);
    }
    let sample_position: HashMap<usize, usize> = indices
        .iter()
        .enumerate()
        .map(|(position, &index)| (index, position))
        .collect();
    let all_points:Vec<Value>=data.rows.iter().enumerate().map(|(i,row)| -> Result<Value, String> {
        checkpoint(cancel)?;
        let coord=|axis:usize|row.vector.iter().enumerate().map(|(d,&v)|(v as f64/norms[i]-center[d])*components[axis][d]).sum::<f64>();
        let density=sample_position.get(&i).and_then(|&position|densities.get(position)).copied();
        let robust_score=density.and_then(|v|if robust_scale>1e-12 {Some((median-v)/robust_scale)}else{None});
        Ok(json!({"line":row.line,"text":row.text.chars().take(180).collect::<String>(),"label":groups[i],"id":row.id,"documentId":row.document_id,"metadata":row.metadata,"x":coord(0),"y":coord(1),"z":coord(2),"density":density,"hub":hubs[i],"outlier":density.is_some_and(|v|v<p01),"robustScore":robust_score}))
    }).collect::<Result<_, _>>()?;
    let points: Vec<Value> = indices.iter().map(|&i| all_points[i].clone()).collect();
    let mut reviewed: Vec<((usize, usize), f64)> = review.into_iter().collect();
    reviewed.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    let pair_value = |&((a, b), score): &((usize, usize), f64)| json!({"lineA":data.rows[a].line,"lineB":data.rows[b].line,"score":score,"groupA":groups[a],"groupB":groups[b]});
    let near_duplicates: Vec<Value> = reviewed
        .iter()
        .filter(|(_, score)| *score >= 0.95)
        .take(50)
        .map(pair_value)
        .collect();
    let cross_group: Vec<Value> = reviewed
        .iter()
        .filter(|((a, b), _)| {
            groups[*a].is_some() && groups[*b].is_some() && groups[*a] != groups[*b]
        })
        .take(50)
        .map(pair_value)
        .collect();
    let max_rank = dimensions.min(count.saturating_sub(1));
    let mut warnings = Vec::new();
    if n > count {
        warnings.push(format!("几何与分组样本对使用种子 {} 抽样 {count} / {n} 条；近邻以样本为分析对象，在 {candidate_count} 条候选中查找。Hubness 是这些分析对象对候选的引用分布估计。",options.seed));
    }
    if options.stratified {
        warnings.push(
            "分层抽样尽量保留各组覆盖；小组可能相对过采样，分组总体指标使用样本内权重。".into(),
        );
    }
    if group_counts.values().any(|(_, sampled)| *sampled == 0) {
        warnings.push("部分分组未进入分析样本，请增加样本数或启用分层抽样。".into());
    }
    warnings.push("P1 是低密度尾部筛选阈值，比例通常接近 1%，不能单独作为检索质量指标。".into());
    if robust_scale <= 1e-12 {
        warnings
            .push("密度的中位绝对偏差为零，稳健异常分数不适用；可使用尾部筛选并检查原文。".into());
    }
    if max_rank < dimensions {
        warnings.push(format!("中心化秩最多为 min(样本数−1, 维度) = {max_rank}；跨库比较请使用按该上限归一化的有效秩。"));
    }
    if count < 3 {
        warnings.push("样本少于 3 条，邻域与二维结构的解释能力有限。".into());
    }
    if total_variance <= 1e-14 {
        warnings.push("向量没有可分辨的中心化方差，PCA 有效维度和解释方差不适用。".into());
    }
    let labeled = groups.iter().filter(|g| g.is_some()).count();
    if labeled < n {
        warnings.push(format!("{labeled} / {n} 条带分组标签；结构指标仅使用有标签样本，邻域纯度的分母仅含有标签邻居。"));
    }
    if intra.is_empty() || inter.is_empty() {
        warnings.push(
            "组内内聚度需要同组样本对；组间分离度需要不同组样本对。缺少所需样本对时显示不适用。"
                .into(),
        );
    }
    let gap = mean(&intra).zip(mean(&inter)).map(|(a, b)| a - b);
    let threshold_profile = threshold::build(
        &groups,
        &indices,
        &threshold_counts,
        candidate_count,
        &pairs,
        &options,
        cancel,
    )?;
    let label_profile = profile::build(
        &data,
        &groups,
        &indices,
        &candidates,
        &neighborhoods,
        k,
        cancel,
    )?;
    Ok(
        json!({"collection":data.collection,"sampleCount":count,"seed":options.seed,"options":options,"candidateCount":candidate_count,"groupCoverage":group_coverage,"pairCount":pairs.len(),"k":k,
        "quality":{"duplicateTexts":n-duplicate_texts.len(),"duplicateVectors":n-duplicate_vectors.len(),"norms":stats(&norms),"labeled":labeled},"labelProfile":label_profile,"thresholdProfile":threshold_profile,"multiscaleProfile":multiscale_profile,
        "global":{"cosine":stats(&pairs),"cosineHistogram":histogram(&pairs,-1.,1.),"spectrum":spectrum,"pc1":if total_variance>1e-14 {ratios.first().copied()}else{None},"d90":effective_dimension(0.9),"d95":effective_dimension(0.95),"d99":effective_dimension(0.99),"effectiveRank":effective_rank,"isotropy":effective_rank.map(|r|r/dimensions as f64),"maxRank":max_rank,"normalizedIsotropy":effective_rank.filter(|_|max_rank>0).map(|r|(r/max_rank as f64).min(1.))},
        "local":{"density":stats(&densities),"densityHistogram":histogram(&densities,-1.,1.),"hubHistogram":histogram(&candidate_hubs.iter().map(|&n|n as f64).collect::<Vec<_>>(),0.,candidate_hubs.iter().copied().max().unwrap_or(1).max(1) as f64),"lorenz":lorenz,"gini":gini,"top1Share":if total_hubs>0. {Some(sorted_hubs.iter().rev().take((candidate_count as f64*0.01).ceil() as usize).sum::<f64>()/total_hubs)}else{None},"outlierThreshold":if k>0 {Some(p01)}else{None},"outlierRate":if k>0 {Some(densities.iter().filter(|&&v|v<p01).count() as f64/count as f64)}else{None},"threeSigmaRate":if k>0 {Some(densities.iter().filter(|&&v|v<three_sigma).count() as f64/count as f64)}else{None},"robustThreshold":robust_threshold,"robustOutlierRate":if robust_scale>1e-12 {Some(robust_outliers.len() as f64/count as f64)}else{None},"robustOutliers":robust_outliers,"tailSelectionNote":"P1 用于尾部筛选，不能作为检索质量指标"},
        "structure":{"intra":stats(&intra),"inter":stats(&inter),"intraPairs":intra.len(),"interPairs":inter.len(),"gap":gap,"purity":purity,"intraHistogram":histogram(&intra,-1.,1.),"interHistogram":histogram(&inter,-1.,1.)},
        "pairReview":{"nearDuplicates":near_duplicates,"crossGroup":cross_group,"threshold":0.95,"scope":"分析样本的最近 50 个候选；跨组候选最低相似度 0.9，仅供人工复核"},
        "projection":{"method":"PCA","center":center,"components":components,"explained":ratios.iter().take(2).sum::<f64>(),"explained3d":ratios.iter().take(3).sum::<f64>(),"points":points,"allPoints":all_points},"warnings":warnings,"analysisMs":start.elapsed().as_secs_f64()*1000.}),
    )
}

#[tauri::command]
pub async fn nlp_vector_analyze(
    id: String,
    options: Option<AnalysisOptions>,
) -> Result<Value, TaskError> {
    analyze_task(id, options, None).await
}

pub(super) async fn analyze_task(
    id: String,
    options: Option<AnalysisOptions>,
    on_task: Option<crate::progress_channel::HostChannel<u64>>,
) -> Result<Value, TaskError> {
    let options = options.unwrap_or_default();
    validate_options(&options).map_err(TaskError::invalid_input)?;
    if id.trim().is_empty() {
        return Err(TaskError::invalid_input("请选择向量库"));
    }
    let task = manager()?.submit(TaskKind::VectorAnalysis, move |context| {
        context.checkpoint()?;
        let data = super::nlp_vectors::read_store(&id).map_err(TaskError::failed)?;
        context.checkpoint()?;
        analyze_with_cancellation(data, options, context.cancellation_flag(), &|fraction| {
            context.progress(fraction)
        })
        .map_err(TaskError::failed)
    })?;
    if on_task.is_some_and(|channel| channel.send(task.id).is_err()) {
        let _ = crate::task_manager::task_cancel(task.id);
    }
    task.result().await
}

#[cfg(test)]
mod tests {
    use super::super::nlp_vectors::{Collection, VectorRow};
    use super::*;
    #[test]
    fn threshold_profile_counts_before_truncation_excludes_self_and_respects_scope() {
        let make_data = || {
            let mut data = dataset(61);
            for row in &mut data.rows {
                row.vector = vec![1., 0., 0.];
            }
            data
        };
        let full = analyze(make_data()).unwrap();
        let rows = full["thresholdProfile"]["rows"].as_array().unwrap();
        assert_eq!(rows.len(), 201);
        for row in rows {
            assert_eq!(row["mean"], 60.);
            assert_eq!(row["p50"], 60);
            assert_eq!(row["p90"], 60);
            assert_eq!(row["zeroRate"], 0.);
            assert_eq!(row["randomMean"], 60.);
            assert_eq!(row["topK"][5]["fillRate"], 0.);
            assert_eq!(row["topK"][5]["meanReturned"], 60.);
        }
        let sampled = analyze_with_options(
            make_data(),
            AnalysisOptions {
                sample_size: 2,
                neighbor_scope: "sample".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(sampled["thresholdProfile"]["weighting"], "sample");
        assert_eq!(sampled["thresholdProfile"]["candidateCount"], 2);
        assert_eq!(sampled["thresholdProfile"]["rows"][200]["mean"], 1.);
        let singleton = analyze(dataset(1)).unwrap();
        assert_eq!(singleton["thresholdProfile"]["rows"][100]["mean"], 0.);
        assert_eq!(singleton["thresholdProfile"]["rows"][100]["zeroRate"], 1.);
        assert!(singleton["thresholdProfile"]["rows"][100]["randomMean"].is_null());
    }
    #[test]
    fn multiscale_matches_existing_metrics_and_handles_labels_and_ci_scope() {
        let report = analyze(dataset(60)).unwrap();
        let rows = report["multiscaleProfile"]["rows"].as_array().unwrap();
        let at10 = rows.iter().find(|r| r["k"] == 10).unwrap();
        assert_eq!(at10["density"], report["local"]["density"]);
        assert_eq!(at10["gini"], report["local"]["gini"]);
        assert_eq!(at10["top1Share"], report["local"]["top1Share"]);
        for curve in report["structure"]["purity"].as_array().unwrap() {
            let h = curve["normalizedEntropy"].as_f64().unwrap();
            assert!((0.0..=1.0 + 1e-12).contains(&h));
        }
        let mut no_labels = dataset(5);
        let known = analyze(dataset(6)).unwrap();
        let entropy = &known["structure"]["purity"][1];
        assert_eq!(entropy["k"], 5);
        let expected = -(0.2_f64 * 0.2_f64.log2() + 0.8_f64 * 0.4_f64.log2()) / 3_f64.log2();
        assert!((entropy["normalizedEntropy"].as_f64().unwrap() - expected).abs() < 1e-12);
        for row in &mut no_labels.rows {
            row.label = None;
        }
        let report = analyze(no_labels).unwrap();
        assert!(report["structure"]["purity"][0]["normalizedEntropy"].is_null());
        assert_eq!(
            analyze(dataset(1)).unwrap()["multiscaleProfile"]["rows"],
            json!([])
        );
        let options = AnalysisOptions {
            sample_size: 10,
            ..Default::default()
        };
        let report = analyze_with_options(dataset(60), options.clone()).unwrap();
        assert!(report["multiscaleProfile"]["rows"][0]["densityMeanCi"].is_object());
        for settings in [
            AnalysisOptions {
                stratified: true,
                ..options.clone()
            },
            AnalysisOptions {
                neighbor_scope: "sample".into(),
                ..options
            },
        ] {
            let report = analyze_with_options(dataset(60), settings).unwrap();
            assert!(report["multiscaleProfile"]["rows"][0]["densityMeanCi"].is_null());
            assert!(report["multiscaleProfile"]["ciUnavailableReason"].is_string());
        }
    }
    fn dataset(n: usize) -> VectorDataset {
        VectorDataset {
            collection: Collection {
                id: "test".into(),
                name: "test".into(),
                model: "test".into(),
                revision: "test".into(),
                dimensions: 3,
                count: n,
                created_at: "test".into(),
                truncated: 0,
                source: "test".into(),
                fingerprint: None,
                embedding_config: None,
            },
            rows: (0..n)
                .map(|i| {
                    let mut v = vec![0.; 3];
                    v[i % 3] = 1.;
                    VectorRow {
                        line: i + 1,
                        text: i.to_string(),
                        label: Some((i % 3).to_string()),
                        id: None,
                        document_id: Some(format!("document-{}", i % 3)),
                        metadata: serde_json::Map::new(),
                        tokens: 1,
                        used_tokens: 1,
                        vector: v,
                    }
                })
                .collect(),
        }
    }
    #[test]
    fn label_profile_excludes_self_and_respects_the_actual_candidate_scope() {
        let mut data = dataset(4);
        let groups = vec![
            Some("A".into()),
            Some("A".into()),
            Some("A".into()),
            Some("B".into()),
        ];
        let neighbors = vec![vec![(1, 1.)], vec![(0, 1.)], vec![(0, 1.)], vec![(0, 0.)]];
        let report = profile::build(
            &data,
            &groups,
            &[0, 1, 2, 3],
            &[0, 1, 2, 3],
            &neighbors,
            1,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(report["purity"], 0.75);
        assert!((report["baseline"].as_f64().unwrap() - 0.5).abs() < 1e-12);
        assert!((report["gap"].as_f64().unwrap() - 0.25).abs() < 1e-12);
        assert_eq!(report["evaluatedAnchors"], 4);
        assert_eq!(report["groups"][0]["total"], 3);
        assert!((report["groups"][0]["baseline"].as_f64().unwrap() - 2. / 3.).abs() < 1e-12);
        let sampled = profile::build(
            &data,
            &groups,
            &[0],
            &[0, 1],
            &neighbors[..1],
            1,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(sampled["baseline"], 1.);
        assert_eq!(sampled["gap"], 0.);
        // The same text under two different group values is a review candidate, regardless of sampling.
        data.rows[0].text = "same text".into();
        data.rows[0].id = Some("first-id".into());
        data.rows[3].text = "same text".into();
        data.rows[3].id = Some("other-id".into());
        let conflicts = profile::build(
            &data,
            &groups,
            &[1],
            &[0, 1, 2, 3],
            &neighbors[1..2],
            1,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(conflicts["conflictingTexts"], 1);
        assert_eq!(conflicts["conflictingRows"], 2);
        assert_eq!(conflicts["conflicts"][0]["id"], "first-id");
        assert_eq!(conflicts["conflicts"][1]["line"], 4);
    }
    #[test]
    fn label_profile_separates_missing_labels_from_negative_evidence() {
        let data = dataset(4);
        let groups = vec![Some("A".into()), Some("A".into()), Some("B".into()), None];
        let neighbors = vec![vec![(3, 1.)], vec![(0, 1.)], vec![(1, 0.)], vec![(0, 0.)]];
        let report = profile::build(
            &data,
            &groups,
            &[0, 1, 2, 3],
            &[0, 1, 2, 3],
            &neighbors,
            1,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(report["labeledRate"], 0.75);
        assert_eq!(report["evaluatedAnchors"], 2);
        assert_eq!(report["purity"], 0.5);
        assert_eq!(report["baseline"], 0.25);
        assert!((report["labeledNeighborRate"].as_f64().unwrap() - 2. / 3.).abs() < 1e-12);
        let missing = profile::build(
            &data,
            &vec![None; 4],
            &[0, 1, 2, 3],
            &[0, 1, 2, 3],
            &neighbors,
            1,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(missing["labeledRate"], 0.);
        assert!(missing["purity"].is_null());
        assert!(missing["baseline"].is_null());
        assert!(missing["labeledNeighborRate"].is_null());
        let single_group = profile::build(
            &data,
            &vec![Some("A".into()); 4],
            &[0, 1, 2, 3],
            &[0, 1, 2, 3],
            &neighbors,
            1,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(single_group["purity"], 1.);
        assert_eq!(single_group["baseline"], 1.);
        assert_eq!(single_group["gap"], 0.);
    }
    #[test]
    fn label_profile_matches_existing_purity_and_reports_real_quantiles() {
        let report = analyze(dataset(15)).unwrap();
        let purity = report["structure"]["purity"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["k"] == 10)
            .unwrap();
        assert_eq!(report["labelProfile"]["purity"], purity["purity"]);
        assert!((report["labelProfile"]["baseline"].as_f64().unwrap() - 4. / 14.).abs() < 1e-12);
        let summary = stats(&[0., 10., 20., 30.]);
        assert!((summary["p05"].as_f64().unwrap() - 1.5).abs() < 1e-12);
        assert_eq!(summary["p25"], 7.5);
        assert_eq!(summary["p75"], 22.5);
        assert!((summary["p99"].as_f64().unwrap() - 29.7).abs() < 1e-12);
    }
    #[test]
    fn cancellation_during_neighbors_stops_before_projection() {
        let cancel = AtomicBool::new(false);
        let result = analyze_with_cancellation(
            dataset(30),
            AnalysisOptions::default(),
            &cancel,
            &|fraction| {
                if fraction >= 0.1 {
                    cancel.store(true, Ordering::Release);
                }
            },
        );
        assert!(cancel.load(Ordering::Acquire));
        assert_eq!(result.unwrap_err(), "向量分析已取消");
    }
    #[test]
    fn known_geometry_and_neighbors_are_reproducible() {
        let report = analyze(dataset(9)).unwrap();
        assert_eq!(report["global"]["d95"], 2);
        assert!((report["global"]["pc1"].as_f64().unwrap() - 0.5).abs() < 1e-6);
        assert_eq!(report["structure"]["intra"]["mean"], 1.);
        assert_eq!(report["structure"]["inter"]["mean"], 0.);
        assert_eq!(report["structure"]["gap"], 1.);
        assert_eq!(report["pairCount"], 36);
        assert_eq!(report["structure"]["purity"][0]["purity"], 1.);
        assert_eq!(
            report["projection"],
            analyze(dataset(9)).unwrap()["projection"]
        );
    }
    #[test]
    fn singleton_and_identical_vectors_have_no_fake_pca_or_neighbors() {
        let single = analyze(dataset(1)).unwrap();
        assert!(single["global"]["d95"].is_null());
        assert!(single["local"]["density"].is_null());
        assert_eq!(single["k"], 0);
        let mut identical = dataset(3);
        for row in &mut identical.rows {
            row.vector = vec![1., 0., 0.];
            row.label = None;
        }
        let report = analyze(identical).unwrap();
        assert!(report["global"]["effectiveRank"].is_null());
        assert_eq!(report["quality"]["duplicateVectors"], 2);
        assert!(report["structure"]["gap"].is_null());
        assert_eq!(report["local"]["outlierRate"], 0.);
    }
    #[test]
    fn sampled_anchors_find_full_corpus_neighbors_and_project_every_row() {
        let options = AnalysisOptions {
            sample_size: 1,
            ..Default::default()
        };
        let full = analyze_with_options(dataset(30), options.clone()).unwrap();
        assert_eq!(full["sampleCount"], 1);
        assert_eq!(full["candidateCount"], 30);
        assert_eq!(full["k"], 10);
        assert_eq!(full["structure"]["purity"][0]["purity"], 1.);
        assert_eq!(
            full["projection"]["allPoints"].as_array().unwrap().len(),
            30
        );
        assert_eq!(
            full["projection"]["components"].as_array().unwrap().len(),
            3
        );
        let known = full["projection"]["allPoints"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|p| !p["density"].is_null())
            .count();
        assert_eq!(known, 1);
        assert_eq!(
            full["projection"]["allPoints"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| p["hub"].as_u64().unwrap())
                .sum::<u64>(),
            10
        );
        let sample = analyze_with_options(
            dataset(30),
            AnalysisOptions {
                neighbor_scope: "sample".into(),
                ..options
            },
        )
        .unwrap();
        assert_eq!(sample["candidateCount"], 1);
        assert!(sample["local"]["density"].is_null());
    }
    #[test]
    fn stratification_groups_and_rank_upper_bound_are_explicit() {
        let options = AnalysisOptions {
            sample_size: 6,
            seed: 7,
            stratified: true,
            group_field: "documentId".into(),
            ..Default::default()
        };
        let report = analyze_with_options(dataset(30), options.clone()).unwrap();
        assert_eq!(report["groupCoverage"].as_array().unwrap().len(), 3);
        assert!(report["groupCoverage"]
            .as_array()
            .unwrap()
            .iter()
            .all(|g| g["sampled"].as_u64().unwrap() > 0));
        assert_eq!(
            report["projection"],
            analyze_with_options(dataset(30), options).unwrap()["projection"]
        );
        let rank = analyze(dataset(3)).unwrap();
        assert_eq!(rank["global"]["maxRank"], 2);
        assert!((rank["global"]["normalizedIsotropy"].as_f64().unwrap() - 1.).abs() < 1e-6);
        assert_eq!(
            rank["projection"]["components"].as_array().unwrap().len(),
            3
        );
        assert!(!report["pairReview"]["nearDuplicates"]
            .as_array()
            .unwrap()
            .is_empty());
    }
    #[test]
    fn high_dimension_dual_pca_and_invalid_analysis_are_safe() {
        let mut data = dataset(6);
        data.collection.dimensions = 4096;
        for row in &mut data.rows {
            row.vector.resize(4096, 0.);
        }
        let report = analyze(data).unwrap();
        assert_eq!(report["global"]["d95"], 2);
        assert_eq!(
            report["projection"]["components"][0]
                .as_array()
                .unwrap()
                .len(),
            4096
        );
        assert!(analyze_with_options(
            dataset(6),
            AnalysisOptions {
                sample_size: 2049,
                ..Default::default()
            }
        )
        .is_err());
        let mut zero = dataset(1);
        zero.rows[0].vector = vec![0.; 3];
        assert!(analyze(zero).is_err());
    }
    #[test]
    fn robust_density_flags_isolated_points_without_forcing_one_percent() {
        let mut data = dataset(31);
        for (i, row) in data.rows.iter_mut().enumerate() {
            let angle = if i == 30 { 3.0 } else { i as f64 * 0.014 };
            row.vector = vec![angle.cos() as f32, angle.sin() as f32, 0.];
        }
        let report = analyze(data).unwrap();
        assert!(report["local"]["robustThreshold"].is_number());
        assert!(report["local"]["robustOutliers"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["line"] == 31));
        assert!(report["local"]["robustOutlierRate"].as_f64().unwrap() > 0.01);
        assert!(report["projection"]["allPoints"]
            .as_array()
            .unwrap()
            .iter()
            .all(|point| point["z"].as_f64().unwrap().is_finite()));
    }
}
