use super::{checkpoint, histogram, mean, quantile, stats, AnalysisOptions};
use rand::{rngs::StdRng, RngExt, SeedableRng};
use serde_json::{json, Value};
use std::sync::atomic::AtomicBool;

const REPLICATES: usize = 1000;

fn mean_ci(values: &[f64], seed: u64, cancel: &AtomicBool) -> Result<Value, String> {
    if values.len() < 2 {
        return Ok(Value::Null);
    }
    let mut rng = StdRng::seed_from_u64(seed);
    let mut means = Vec::with_capacity(REPLICATES);
    for _ in 0..REPLICATES {
        checkpoint(cancel)?;
        means.push(
            (0..values.len())
                .map(|_| values[rng.random_range(0..values.len())])
                .sum::<f64>()
                / values.len() as f64,
        );
    }
    Ok(json!({"lower":quantile(&means,0.025),"upper":quantile(&means,0.975)}))
}

pub(super) fn build(
    neighborhoods: &[Vec<(usize, f64)>],
    anchors: &[usize],
    candidates: &[usize],
    lines: &[usize],
    k_values: &[usize],
    options: &AnalysisOptions,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    // Candidates are fixed; only a uniform subsample of anchors has sampling uncertainty.
    let ci_reason = if anchors.len() < 2 {
        Some("分析锚点少于 2 条")
    } else if options.neighbor_scope != "full" {
        Some("样本内候选随抽样变化，未估计候选集合的不确定性")
    } else if anchors.len() == candidates.len() {
        Some("已分析全部候选，当前库的密度均值没有锚点抽样误差")
    } else if options.stratified {
        Some("分层抽样未采用分层重采样，不提供等权全库置信区间")
    } else {
        None
    };
    let mut result = Vec::new();
    for &k in k_values {
        checkpoint(cancel)?;
        let densities: Vec<f64> = neighborhoods
            .iter()
            .map(|ns| ns.iter().take(k).map(|p| p.1).sum::<f64>() / k as f64)
            .collect();
        let mut hubs = vec![0usize; lines.len()];
        for ns in neighborhoods {
            for &(index, _) in ns.iter().take(k) {
                hubs[index] += 1;
            }
        }
        let mut counts: Vec<f64> = candidates.iter().map(|&i| hubs[i] as f64).collect();
        counts.sort_by(f64::total_cmp);
        let total = counts.iter().sum::<f64>();
        let share = |fraction: f64| {
            counts
                .iter()
                .rev()
                .take((counts.len() as f64 * fraction).ceil() as usize)
                .sum::<f64>()
                / total
        };
        let gini = counts
            .iter()
            .enumerate()
            .map(|(i, v)| (2. * (i + 1) as f64 - counts.len() as f64 - 1.) * v)
            .sum::<f64>()
            / (counts.len() as f64 * total);
        let mut cumulative = 0.;
        let mut lorenz = vec![json!({"population":0.,"share":0.})];
        for (i, value) in counts.iter().enumerate() {
            cumulative += value;
            // Equal-count runs form exact straight segments; retain their endpoints.
            if counts.get(i + 1) != Some(value) {
                lorenz.push(
                    json!({"population":(i+1) as f64/counts.len() as f64,"share":cumulative/total}),
                );
            }
        }
        let avg = mean(&densities).unwrap_or(0.);
        let std = (densities.iter().map(|v| (v - avg).powi(2)).sum::<f64>()
            / densities.len() as f64)
            .sqrt();
        let median = quantile(&densities, 0.5);
        let scale = 1.4826
            * quantile(
                &densities
                    .iter()
                    .map(|v| (v - median).abs())
                    .collect::<Vec<_>>(),
                0.5,
            );
        let p005 = quantile(&densities, 0.005);
        let p01 = quantile(&densities, 0.01);
        let robust = (scale > 1e-12).then_some(median - 3.5 * scale);
        let rate = |threshold: f64| {
            densities.iter().filter(|&&v| v < threshold).count() as f64 / densities.len() as f64
        };
        let rows: Vec<Value> = anchors.iter().zip(&densities).map(|(&i,&density)|json!({"line":lines[i],"density":density,"p005":density<p005,"p01":density<p01,"threeSigma":density<avg-3.*std,"mad":robust.map(|t|density<t)})).collect();
        let hub_rows: Vec<Value> = candidates
            .iter()
            .map(|&i| json!({"line":lines[i],"count":hubs[i]}))
            .collect();
        result.push(json!({"k":k,"density":stats(&densities),"densityHistogram":histogram(&densities,-1.,1.),
            "densityMeanCi":if ci_reason.is_none() {mean_ci(&densities,options.seed.wrapping_add(k as u64),cancel)?} else {Value::Null},
            "hubHistogram":histogram(&counts,0.,counts.last().copied().unwrap_or(1.).max(1.)),"lorenz":lorenz,"gini":gini,"top1Share":share(0.01),"top5Share":share(0.05),
            "p005Threshold":p005,"p005Rate":rate(p005),"p01Threshold":p01,"p01Rate":rate(p01),"threeSigmaThreshold":avg-3.*std,"threeSigmaRate":rate(avg-3.*std),"madThreshold":robust,"madRate":robust.map(rate),"anchors":rows,"hubs":hub_rows}));
    }
    Ok(
        json!({"rows":result,"ciUnavailableReason":ci_reason,"confidenceLevel":0.95,"bootstrapReplicates":REPLICATES}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn multik_counts_tails_and_census_are_exact() {
        let ns = vec![
            vec![(1, 0.9), (2, 0.2)],
            vec![(0, 0.9), (2, 0.1)],
            vec![(0, 0.2), (1, 0.1)],
        ];
        let value = build(
            &ns,
            &[0, 1, 2],
            &[0, 1, 2],
            &[10, 20, 30],
            &[1, 2],
            &AnalysisOptions::default(),
            &AtomicBool::new(false),
        )
        .unwrap();
        assert_eq!(value["rows"][0]["hubs"][0]["count"], 2);
        assert_eq!(value["rows"][1]["hubs"][0]["count"], 2);
        assert_eq!(value["rows"][1]["gini"], 0.);
        assert_eq!(value["rows"][0]["anchors"][2]["line"], 30);
        assert_eq!(value["rows"][0]["anchors"][2]["p005"], true);
        assert!(value["rows"][0]["densityMeanCi"].is_null());
        assert!(value["rows"][0]["madRate"].is_null());
    }
    #[test]
    fn bootstrap_is_reproducible_bounded_and_cancellable() {
        let flag = AtomicBool::new(false);
        let a = mean_ci(&[0.1, 0.4, 0.8], 42, &flag).unwrap();
        assert_eq!(a, mean_ci(&[0.1, 0.4, 0.8], 42, &flag).unwrap());
        assert!(a["lower"].as_f64().unwrap() >= 0.1 - 1e-12);
        assert!(a["upper"].as_f64().unwrap() <= 0.8 + 1e-12);
        assert!(mean_ci(&[1.], 42, &flag).unwrap().is_null());
        assert!(mean_ci(&[1., 2.], 42, &AtomicBool::new(true)).is_err());
    }
}
