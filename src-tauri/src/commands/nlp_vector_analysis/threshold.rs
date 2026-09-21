//! Count before Top-50 truncation. The grid is a set of exact cutoffs, not interpolated histogram bins.
use super::{checkpoint, AnalysisOptions};
use serde_json::{json, Value};
use std::{collections::BTreeMap, sync::atomic::AtomicBool};

pub const GRID_SIZE: usize = 201;
const TOP_K: [usize; 6] = [1, 5, 10, 20, 50, 100];

pub fn cutoff(index: usize) -> f64 {
    (index as i32 - 100) as f64 / 100.
}

pub fn counts(scores: impl Iterator<Item = f64>) -> Vec<usize> {
    let grid: Vec<f64> = (0..GRID_SIZE).map(cutoff).collect();
    let mut bins = vec![0; GRID_SIZE];
    for score in scores {
        let passed = grid.partition_point(|&threshold| threshold <= score);
        if passed > 0 {
            bins[passed - 1] += 1;
        }
    }
    for index in (0..GRID_SIZE - 1).rev() {
        bins[index] += bins[index + 1];
    }
    bins
}

pub fn build(
    groups: &[Option<String>],
    indices: &[usize],
    anchor_counts: &[Vec<usize>],
    candidate_count: usize,
    pairs: &[f64],
    options: &AnalysisOptions,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let mut strata: BTreeMap<&Option<String>, (usize, usize)> = BTreeMap::new();
    for label in groups {
        strata.entry(label).or_default().0 += 1;
    }
    for &i in indices {
        strata.get_mut(&groups[i]).unwrap().1 += 1;
    }
    let complete = strata.values().all(|&(_, sampled)| sampled > 0);
    let full = options.neighbor_scope == "full";
    let census = indices.len() == groups.len();
    let corrected = full && options.stratified && !census && complete;
    let weighting = if census {
        "census"
    } else if !full {
        "sample"
    } else if corrected {
        "poststratified"
    } else if options.stratified {
        "uncoveredSample"
    } else {
        "uniform"
    };
    let weights: Vec<f64> = indices
        .iter()
        .map(|&i| {
            if corrected {
                let (total, sampled) = strata[&groups[i]];
                total as f64 / sampled as f64
            } else {
                1.
            }
        })
        .collect();
    let weight_sum: f64 = weights.iter().sum();
    // Pair sampling is uniform within the selected anchors. Do not extrapolate a
    // stratified anchor-pair distribution to the full corpus without pair weights.
    let baseline_available = !pairs.is_empty() && (!full || !options.stratified || census);
    let pair_counts = counts(pairs.iter().copied());
    let mut rows = Vec::with_capacity(GRID_SIZE);
    for t in 0..GRID_SIZE {
        checkpoint(cancel)?;
        let mut distribution: BTreeMap<usize, f64> = BTreeMap::new();
        for (values, &weight) in anchor_counts.iter().zip(&weights) {
            *distribution.entry(values[t]).or_default() += weight;
        }
        let quantile = |p: f64| {
            let mut cumulative = 0.;
            for (&value, &weight) in &distribution {
                cumulative += weight;
                if cumulative >= p * weight_sum {
                    return value;
                }
            }
            0
        };
        let average = |f: &dyn Fn(usize) -> f64| -> f64 {
            if weight_sum == 0. {
                return 0.;
            }
            distribution
                .iter()
                .map(|(&value, &weight)| f(value) * weight)
                .sum::<f64>()
                / weight_sum
        };
        rows.push(json!({
            "threshold": cutoff(t),
            "mean": average(&|n| n as f64),
            "p50": quantile(0.5), "p90": quantile(0.9),
            "zeroRate": average(&|n| if n == 0 {1.} else {0.}),
            "randomMean": if baseline_available && pair_counts[t] > 0 {
                Some(candidate_count.saturating_sub(1) as f64 * pair_counts[t] as f64 / pairs.len() as f64)
            } else {None},
            "randomHits": pair_counts[t],
            "topK": TOP_K.iter().map(|&k| json!({
                "k": k, "fillRate": average(&|n| if n >= k {1.} else {0.}),
                "meanReturned": average(&|n| n.min(k) as f64)
            })).collect::<Vec<_>>()
        }));
    }
    Ok(
        json!({"rows":rows, "step":0.01, "anchorCount":indices.len(),
        "candidateCount":candidate_count, "scope":options.neighbor_scope,
        "weighting":weighting, "baselineAvailable":baseline_available,
        "pairCount":pairs.len(), "topKValues":TOP_K}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boundaries_ties_and_more_than_fifty_are_counted() {
        let scores = [-1., -0.01, 0., 0.8, 0.8, 1.];
        let values = counts(scores.into_iter());
        assert_eq!(values[0], 6);
        assert_eq!(values[100], 4);
        assert_eq!(values[180], 3);
        assert_eq!(values[181], 1);
        assert_eq!(values[200], 1);
        assert!(values.windows(2).all(|v| v[0] >= v[1]));
        assert_eq!(counts(std::iter::repeat_n(0.8, 120))[180], 120);
    }

    #[test]
    fn weighted_distribution_and_per_anchor_top_k_are_distinct_from_clipping_mean() {
        let groups = vec![
            Some("A".into()),
            Some("A".into()),
            Some("A".into()),
            Some("B".into()),
        ];
        let mut options = AnalysisOptions {
            stratified: true,
            ..Default::default()
        };
        let values = vec![vec![0; GRID_SIZE], vec![3; GRID_SIZE]];
        let report = build(
            &groups,
            &[0, 3],
            &values,
            4,
            &[0.8],
            &options,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(report["weighting"], "poststratified");
        let row = &report["rows"][180];
        assert_eq!(row["mean"], 0.75);
        assert_eq!(row["zeroRate"], 0.75);
        assert_eq!(row["p50"], 0);
        assert_eq!(row["p90"], 3);
        assert_eq!(row["topK"][0]["meanReturned"], 0.25);
        assert_eq!(row["topK"][0]["fillRate"], 0.25);
        assert_eq!(row["topK"][1]["fillRate"], 0.);
        assert!(row["randomMean"].is_null());
        let partial = build(
            &groups,
            &[0],
            &values[..1],
            4,
            &[0.8],
            &options,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(partial["weighting"], "uncoveredSample");
        options.neighbor_scope = "sample".into();
        let sample = build(
            &groups,
            &[0, 3],
            &values,
            2,
            &[0.8],
            &options,
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(sample["weighting"], "sample");
        assert_eq!(sample["rows"][180]["mean"], 1.5);
        assert_eq!(sample["rows"][180]["randomMean"], 1.);
        assert!(sample["rows"][181]["randomMean"].is_null());
        assert!(build(
            &groups,
            &[0],
            &values[..1],
            4,
            &[],
            &options,
            &AtomicBool::new(true)
        )
        .is_err());
    }
}
