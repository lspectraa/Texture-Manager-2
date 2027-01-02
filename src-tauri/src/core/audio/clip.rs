//! A decoded sound in memory.

/// Interleaved samples, where full scale is from -1 to 1. One or two channels.
#[derive(Debug, Clone, PartialEq)]
pub struct Clip {
    pub samples: Vec<f32>,
    pub channels: usize,
    pub rate: u32,
}

impl Clip {
    /// Samples per channel. Every position the editor sends is counted in these.
    pub fn frames(&self) -> usize {
        self.samples.len() / self.channels
    }

    pub fn seconds(&self) -> f64 {
        self.frames() as f64 / f64::from(self.rate)
    }

    /// The same sound with `db` decibels more.
    #[cfg(test)]
    pub fn with_gain(&self, db: f64) -> Self {
        let factor = db_to_factor(db);
        Self {
            samples: self.samples.iter().map(|sample| sample * factor).collect(),
            ..*self
        }
    }
}

pub fn db_to_factor(db: f64) -> f32 {
    10f64.powf(db / 20.0) as f32
}

/// `None` for silence, which has no level.
pub fn factor_to_db(factor: f64) -> Option<f64> {
    (factor > 0.0).then(|| 20.0 * factor.log10())
}
