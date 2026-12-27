//! Configurable BM25 over Tantivy statistics. Keep f32 operations in the same order
//! as Tantivy 0.26.2 Bm25Weight so default parameters agree within rounding error.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct Bm25Params {
    pub k1: f32,
    pub b: f32,
}

impl Default for Bm25Params {
    fn default() -> Self {
        Self { k1: 1.2, b: 0.75 }
    }
}

impl Bm25Params {
    pub fn validate(self) -> Result<(), String> {
        if !self.k1.is_finite()
            || !(0.0..=100.0).contains(&self.k1)
            || !self.b.is_finite()
            || !(0.0..=1.0).contains(&self.b)
        {
            return Err("BM25 k1 需要 0–100 的有限数值，b 需要 0–1 的有限数值。".into());
        }
        Ok(())
    }

    pub fn score(self, frequency: u32, field_length: u32, average_length: f32, idf: f32) -> f32 {
        if frequency == 0 {
            return 0.0;
        }
        // A matching posting implies average_length > 0. Handle k1=0 explicitly:
        // binary term presence, independent of frequency and length.
        if self.k1 == 0.0 {
            return idf;
        }
        let norm = self.k1 * (1.0 - self.b + self.b * field_length as f32 / average_length);
        let tf_factor = frequency as f32 / (frequency as f32 + norm);
        idf * (1.0 + self.k1) * tf_factor
    }
}

pub fn idf(document_frequency: u64, document_count: u64) -> f32 {
    let x =
        ((document_count - document_frequency) as f32 + 0.5) / (document_frequency as f32 + 0.5);
    (1.0 + x).ln()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn boundaries_and_parameter_effects() {
        let binary = Bm25Params { k1: 0.0, b: 1.0 };
        assert_eq!(
            binary.score(1, 10, 10.0, 0.5),
            binary.score(20, 100, 10.0, 0.5)
        );
        assert_eq!(binary.score(0, 10, 10.0, 0.5), 0.0);
        let no_length = Bm25Params { k1: 1.2, b: 0.0 };
        assert_eq!(
            no_length.score(2, 10, 10.0, 0.5),
            no_length.score(2, 100, 10.0, 0.5)
        );
        let full_length = Bm25Params { k1: 1.2, b: 1.0 };
        assert!(full_length.score(2, 10, 10.0, 0.5) > full_length.score(2, 100, 10.0, 0.5));
        let low = Bm25Params { k1: 0.2, b: 0.75 };
        let high = Bm25Params { k1: 5.0, b: 0.75 };
        assert!(high.score(10, 10, 10.0, 0.5) > low.score(10, 10, 10.0, 0.5));
        for params in [
            binary,
            no_length,
            full_length,
            Bm25Params { k1: 100.0, b: 0.0 },
        ] {
            assert!(params.validate().is_ok());
        }
        for params in [
            Bm25Params { k1: -0.1, b: 0.5 },
            Bm25Params { k1: 101.0, b: 0.5 },
            Bm25Params {
                k1: f32::NAN,
                b: 0.5,
            },
            Bm25Params {
                k1: f32::INFINITY,
                b: 0.5,
            },
            Bm25Params { k1: 1.2, b: -0.1 },
            Bm25Params { k1: 1.2, b: 1.1 },
            Bm25Params {
                k1: 1.2,
                b: f32::NAN,
            },
            Bm25Params {
                k1: 1.2,
                b: f32::INFINITY,
            },
        ] {
            assert!(params.validate().is_err());
        }
    }
}
