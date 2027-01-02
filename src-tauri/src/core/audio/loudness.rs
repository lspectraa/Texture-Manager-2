//! Loudness after EBU R128 (integrated, in LUFS) and the true peak.

use ebur128::{EbuR128, Mode};
use rayon::prelude::*;
use serde::Serialize;

use crate::core::audio::clip::{factor_to_db, Clip};
use crate::core::errors::AppError;

/// R128 measures blocks of 400 ms. A shorter sound is measured as if it were repeated, which
/// gives the level it has while it plays. Without this a click would measure as silence.
const MIN_MEASURED_SECONDS: f64 = 1.0;
/// Anything this quiet is silence to R128.
const SILENCE_LUFS: f64 = -70.0;
const PEAK_PART_SECONDS: usize = 5;
/// The filter that finds the peaks between samples looks at a few samples before each one.
const PEAK_LEAD_FRAMES: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loudness {
    /// `None` for silence.
    pub lufs: Option<f64>,
    /// dBTP. `None` for silence.
    pub true_peak: Option<f64>,
}

impl Loudness {
    /// Both values of the same sound with `db` more.
    pub fn with_gain(self, db: f64) -> Self {
        Self {
            lufs: self.lufs.map(|lufs| lufs + db),
            true_peak: self.true_peak.map(|peak| peak + db),
        }
    }
}

fn failed(err: ebur128::Error) -> AppError {
    AppError::ParseError(format!("the loudness could not be measured: {err}"))
}

pub fn measure(clip: &Clip) -> Result<Loudness, AppError> {
    let (lufs, true_peak) = rayon::join(|| integrated_lufs(clip), || true_peak(clip));
    Ok(Loudness {
        lufs: lufs?,
        true_peak: true_peak?,
    })
}

fn integrated_lufs(clip: &Clip) -> Result<Option<f64>, AppError> {
    let mut meter = EbuR128::new(clip.channels as u32, clip.rate, Mode::I).map_err(failed)?;
    let repeats = if clip.seconds() >= MIN_MEASURED_SECONDS {
        1
    } else {
        (MIN_MEASURED_SECONDS / clip.seconds()).ceil() as usize
    };
    for _ in 0..repeats {
        meter.add_frames_f32(&clip.samples).map_err(failed)?;
    }
    let lufs = meter.loudness_global().map_err(failed)?;
    Ok((lufs.is_finite() && lufs > SILENCE_LUFS).then_some(lufs))
}

/// The parts are measured side by side: this is the slow half for a long song.
fn true_peak(clip: &Clip) -> Result<Option<f64>, AppError> {
    let part = PEAK_PART_SECONDS * clip.rate as usize;
    let starts: Vec<usize> = (0..clip.frames()).step_by(part).collect();
    let peaks = starts
        .into_par_iter()
        .map(|start| {
            let from = start.saturating_sub(PEAK_LEAD_FRAMES) * clip.channels;
            let to = (start + part).min(clip.frames()) * clip.channels;
            let mut meter =
                EbuR128::new(clip.channels as u32, clip.rate, Mode::TRUE_PEAK).map_err(failed)?;
            meter
                .add_frames_f32(&clip.samples[from..to])
                .map_err(failed)?;
            let mut peak = 0.0f64;
            for channel in 0..clip.channels as u32 {
                peak = peak.max(meter.true_peak(channel).map_err(failed)?);
            }
            Ok(peak)
        })
        .collect::<Result<Vec<f64>, AppError>>()?;
    Ok(factor_to_db(peaks.into_iter().fold(0.0, f64::max)))
}
