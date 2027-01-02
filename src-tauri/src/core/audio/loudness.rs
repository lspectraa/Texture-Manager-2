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
    let (lufs, peak) = rayon::join(
        || integrated_lufs(clip),
        || highest_peak(&clip.samples, 0, clip.channels, clip.rate),
    );
    Ok(Loudness {
        lufs: lufs?,
        true_peak: factor_to_db(peak?),
    })
}

fn integrated_lufs(clip: &Clip) -> Result<Option<f64>, AppError> {
    if clip.frames() == 0 {
        return Ok(None);
    }
    let mut meter = integrated_meter(clip.channels, clip.rate)?;
    if clip.seconds() >= MIN_MEASURED_SECONDS {
        meter.add_frames_f32(&clip.samples).map_err(failed)?;
    } else {
        // Repeated before it is measured and not by the meter: a cut can leave one sample, and
        // that would be a call for each sample of a second.
        let repeats = (MIN_MEASURED_SECONDS / clip.seconds()).ceil() as usize;
        meter
            .add_frames_f32(&clip.samples.repeat(repeats))
            .map_err(failed)?;
    }
    global_lufs(&meter)
}

fn integrated_meter(channels: usize, rate: u32) -> Result<EbuR128, AppError> {
    EbuR128::new(channels as u32, rate, Mode::I).map_err(failed)
}

fn global_lufs(meter: &EbuR128) -> Result<Option<f64>, AppError> {
    let lufs = meter.loudness_global().map_err(failed)?;
    Ok((lufs.is_finite() && lufs > SILENCE_LUFS).then_some(lufs))
}

/// The highest true peak in `samples`, as a factor. The first `lead` frames were measured before
/// and are only there for the filter. The parts are measured side by side: this is the slow half
/// for a long song.
fn highest_peak(samples: &[f32], lead: usize, channels: usize, rate: u32) -> Result<f64, AppError> {
    let frames = samples.len() / channels;
    let part = PEAK_PART_SECONDS * rate as usize;
    let starts: Vec<usize> = (lead..frames).step_by(part).collect();
    let peaks = starts
        .into_par_iter()
        .map(|start| {
            let from = start.saturating_sub(PEAK_LEAD_FRAMES) * channels;
            let to = (start + part).min(frames) * channels;
            let mut meter = EbuR128::new(channels as u32, rate, Mode::TRUE_PEAK).map_err(failed)?;
            meter.add_frames_f32(&samples[from..to]).map_err(failed)?;
            let mut peak = 0.0f64;
            for channel in 0..channels as u32 {
                peak = peak.max(meter.true_peak(channel).map_err(failed)?);
            }
            Ok(peak)
        })
        .collect::<Result<Vec<f64>, AppError>>()?;
    Ok(peaks.into_iter().fold(0.0, f64::max))
}

/// Measures a sound that comes in pieces, with the same result as [`measure`] for the whole. It
/// keeps at most [`METER_PARTS`] parts of it: 15 MB for stereo at 48 kHz, however long it is.
pub struct LoudnessMeter {
    channels: usize,
    rate: u32,
    /// What is not measured yet, after the last `lead` frames that are.
    samples: Vec<f32>,
    lead: usize,
    /// `None` until the first parts are measured.
    integrated: Option<EbuR128>,
    peak: f64,
}

/// Parts that are measured side by side. A whole number of them at a time, so that they are cut
/// at the same places as in [`measure`].
const METER_PARTS: usize = 8;

impl LoudnessMeter {
    pub fn new(channels: usize, rate: u32) -> Self {
        Self {
            channels,
            rate,
            samples: Vec::new(),
            lead: 0,
            integrated: None,
            peak: 0.0,
        }
    }

    pub fn add(&mut self, samples: &[f32]) -> Result<(), AppError> {
        self.samples.extend_from_slice(samples);
        let full = METER_PARTS * PEAK_PART_SECONDS * self.rate as usize;
        while self.samples.len() / self.channels >= self.lead + full {
            self.measure_next(full)?;
        }
        Ok(())
    }

    fn measure_next(&mut self, frames: usize) -> Result<(), AppError> {
        let (channels, rate, lead) = (self.channels, self.rate, self.lead);
        let integrated = match &mut self.integrated {
            Some(meter) => meter,
            none => none.insert(integrated_meter(channels, rate)?),
        };
        let end = lead + frames;
        let samples = &self.samples[..end * channels];
        let (added, peak) = rayon::join(
            || integrated.add_frames_f32(&samples[lead * channels..]),
            || highest_peak(samples, lead, channels, rate),
        );
        added.map_err(failed)?;
        self.peak = self.peak.max(peak?);
        self.lead = end.min(PEAK_LEAD_FRAMES);
        self.samples.drain(..(end - self.lead) * channels);
        Ok(())
    }

    pub fn finish(mut self) -> Result<Loudness, AppError> {
        if self.integrated.is_none() {
            // All of it is still here. A short sound is measured in its own way.
            return measure(&Clip {
                samples: self.samples,
                channels: self.channels,
                rate: self.rate,
            });
        }
        let left = self.samples.len() / self.channels - self.lead;
        if left > 0 {
            self.measure_next(left)?;
        }
        Ok(Loudness {
            lufs: self.integrated.as_ref().map_or(Ok(None), global_lufs)?,
            true_peak: factor_to_db(self.peak),
        })
    }
}

#[cfg(test)]
mod unit {
    use super::*;
    use crate::core::audio::test_support::tone;

    #[test]
    fn a_sound_in_pieces_is_measured_as_the_whole_without_keeping_it() {
        for (seconds, channels) in [(0.3, 2), (39.0, 1), (40.0, 2), (97.3, 2)] {
            let mut clip = tone(440.0, -20.0, seconds, 8_000, channels);
            // Louder towards the end, with one peak where two windows of the meter meet.
            let frames = clip.samples.len();
            for (at, sample) in clip.samples.iter_mut().enumerate() {
                *sample *= 1.0 + at as f32 / frames as f32;
            }
            if let Some(sample) = clip.samples.get_mut(40 * 8_000 * channels) {
                *sample = 0.9;
            }
            let mut meter = LoudnessMeter::new(channels, clip.rate);
            let piece = 1_152 * channels;
            let most = (METER_PARTS * PEAK_PART_SECONDS * 8_000 + PEAK_LEAD_FRAMES) * channels;
            for part in clip.samples.chunks(piece) {
                meter.add(part).expect("add");
                assert!(meter.samples.len() < most + piece, "{seconds}");
            }
            let found = meter.finish().expect("loudness");
            assert_eq!(found, measure(&clip).expect("loudness"), "{seconds}");
            assert!(found.lufs.is_some(), "{seconds}");
        }
    }
}
