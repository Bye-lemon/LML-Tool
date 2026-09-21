use super::{checkpoint, mean, VectorDataset};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::AtomicBool;

#[derive(Default)]
struct GroupProfile {
    total: usize,
    sampled: usize,
    density: Vec<f64>,
    purity: Vec<f64>,
    baseline: Vec<f64>,
    entropy: Vec<f64>,
    labeled_edges: usize,
    edges: usize,
}

/// Descriptive diagnostics only: group membership is not query relevance.
pub(super) fn build(
    data: &VectorDataset,
    groups: &[Option<String>],
    indices: &[usize],
    candidates: &[usize],
    neighborhoods: &[Vec<(usize, f64)>],
    k: usize,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let mut profiles: BTreeMap<Option<String>, GroupProfile> = BTreeMap::new();
    let mut text_groups: HashMap<&str, BTreeSet<&str>> = HashMap::new();
    for (i, row) in data.rows.iter().enumerate() {
        checkpoint(cancel)?;
        profiles.entry(groups[i].clone()).or_default().total += 1;
        if let Some(group) = groups[i].as_deref() {
            text_groups.entry(&row.text).or_default().insert(group);
        }
    }
    let candidate_set: BTreeSet<usize> = candidates.iter().copied().collect();
    let mut candidate_groups: BTreeMap<&str, usize> = BTreeMap::new();
    for &i in candidates {
        if let Some(group) = groups[i].as_deref() {
            *candidate_groups.entry(group).or_default() += 1;
        }
    }
    let labeled_candidates = candidate_groups.values().sum::<usize>();
    let mut observed = Vec::new();
    let mut expected = Vec::new();
    let mut total_edges = 0;
    let mut labeled_edges = 0;
    for (anchor, neighbors) in indices.iter().zip(neighborhoods) {
        checkpoint(cancel)?;
        let profile = profiles.entry(groups[*anchor].clone()).or_default();
        profile.sampled += 1;
        let chosen: Vec<_> = neighbors.iter().take(k).collect();
        if !chosen.is_empty() {
            profile
                .density
                .push(chosen.iter().map(|(_, score)| score).sum::<f64>() / chosen.len() as f64);
        }
        let Some(own) = groups[*anchor].as_deref() else {
            continue;
        };
        let mut neighbor_groups: BTreeMap<&str, usize> = BTreeMap::new();
        for (index, _) in &chosen {
            if let Some(group) = groups[*index].as_deref() {
                *neighbor_groups.entry(group).or_default() += 1;
            }
        }
        let labeled = neighbor_groups.values().sum::<usize>();
        profile.edges += chosen.len();
        profile.labeled_edges += labeled;
        total_edges += chosen.len();
        labeled_edges += labeled;
        if labeled == 0 {
            continue;
        }
        let purity = *neighbor_groups.get(own).unwrap_or(&0) as f64 / labeled as f64;
        // Exclude the anchor itself, just as in the actual nearest-neighbor search.
        let own_in_candidates = usize::from(candidate_set.contains(anchor));
        let available = labeled_candidates.saturating_sub(own_in_candidates);
        if available == 0 {
            continue;
        }
        let same = candidate_groups
            .get(own)
            .copied()
            .unwrap_or(0)
            .saturating_sub(own_in_candidates);
        let baseline = same as f64 / available as f64;
        profile.purity.push(purity);
        profile.baseline.push(baseline);
        profile.entropy.push(
            -neighbor_groups
                .values()
                .map(|&count| {
                    let p = count as f64 / labeled as f64;
                    p * p.log2()
                })
                .sum::<f64>(),
        );
        observed.push(purity);
        expected.push(baseline);
    }
    let group_rows: Vec<Value> = profiles.iter().map(|(group, profile)| json!({
        "label":group,"total":profile.total,"sampled":profile.sampled,
        "coverage":profile.sampled as f64 / profile.total as f64,
        "anchors":profile.purity.len(),"purity":mean(&profile.purity),"baseline":mean(&profile.baseline),
        "gap":mean(&profile.purity).zip(mean(&profile.baseline)).map(|(a,b)|a-b),
        "density":mean(&profile.density),"entropy":mean(&profile.entropy),
        "labeledNeighborRate":(profile.edges>0).then(||profile.labeled_edges as f64 / profile.edges as f64)
    })).collect();
    let conflict_texts = text_groups.values().filter(|set| set.len() > 1).count();
    let mut conflict_rows = Vec::new();
    let mut conflict_count = 0;
    for (index, row) in data.rows.iter().enumerate() {
        checkpoint(cancel)?;
        if text_groups
            .get(row.text.as_str())
            .is_some_and(|set| set.len() > 1)
        {
            conflict_count += 1;
            if conflict_rows.len() < 100 {
                conflict_rows.push(json!({"line":row.line,"id":row.id,"label":groups[index],"text":row.text.chars().take(180).collect::<String>()}));
            }
        }
    }
    let labeled = groups.iter().filter(|group| group.is_some()).count();
    Ok(json!({
        "groups":group_rows,"labeledRate":labeled as f64 / data.rows.len() as f64,
        "labeledCandidates":labeled_candidates,"evaluatedAnchors":observed.len(),
        "purity":mean(&observed),"baseline":mean(&expected),
        "gap":mean(&observed).zip(mean(&expected)).map(|(a,b)|a-b),
        "labeledNeighborRate":(total_edges>0).then(||labeled_edges as f64 / total_edges as f64),
        "conflictingTexts":conflict_texts,"conflictingRows":conflict_count,"conflicts":conflict_rows
    }))
}
