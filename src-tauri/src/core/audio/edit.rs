//! What the editor does to a sound. The edits are a list that is applied in order to the decoded
//! file, so undo only has to take the last one away and the file itself is never touched.

use serde::{Deserialize, Serialize};

use crate::core::audio::clip::{db_to_factor, Clip};
use crate::core::errors::AppError;

/// Positions are samples per channel at the rate of the file, in the sound as the edits before
/// this one left it. `end` is the first one that is not part of the range.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Edit {
    /// Keeps only the range.
    Trim {
        start: usize,
        end: usize,
    },
    /// Removes the range.
    Cut {
        start: usize,
        end: usize,
    },
    /// From silence at `start` to full level at `end`.
    FadeIn {
        start: usize,
        end: usize,
    },
    /// From full level at `start` to silence at `end`.
    FadeOut {
        start: usize,
        end: usize,
    },
    Gain {
        start: usize,
        end: usize,
        db: f64,
    },
    /// Removes what is quieter than `threshold` dBFS at the start and at the end.
    TrimSilence {
        threshold: f64,
    },
}

pub const MAX_EDITS: usize = 500;
const GAIN_RANGE_DB: f64 = 60.0;
/// Kept around the sound by [`Edit::TrimSilence`], so that a soft start or end is not cut.
const SILENCE_LEAD_SECONDS: f64 = 0.005;
const SILENCE_TAIL_SECONDS: f64 = 0.03;
/// Where a cut joins two places of the sound, a jump between them would click.
const JOIN_FADE_SECONDS: f64 = 0.002;

pub fn apply_edits(clip: &Clip, edits: &[Edit]) -> Result<Clip, AppError> {
    if edits.len() > MAX_EDITS {
        return Err(AppError::InvalidOperation("there are too many edits"));
    }
    let mut edited = clip.clone();
    for edit in edits {
        apply(&mut edited, edit)?;
    }
    Ok(edited)
}

fn apply(clip: &mut Clip, edit: &Edit) -> Result<(), AppError> {
    let channels = clip.channels;
    match *edit {
        Edit::Trim { start, end } => {
            let (start, end) = range(clip, start, end)?;
            clip.samples.truncate(end * channels);
            clip.samples.drain(..start * channels);
        }
        Edit::Cut { start, end } => {
            let (start, end) = range(clip, start, end)?;
            if start == 0 && end == clip.frames() {
                return Err(AppError::InvalidOperation(
                    "nothing would be left of the sound",
                ));
            }
            clip.samples.drain(start * channels..end * channels);
            soften_join(clip, start);
        }
        Edit::FadeIn { start, end } => fade(clip, start, end, |at| at)?,
        Edit::FadeOut { start, end } => fade(clip, start, end, |at| 1.0 - at)?,
        Edit::Gain { start, end, db } => {
            let (start, end) = range(clip, start, end)?;
            if !db.is_finite() || db.abs() > GAIN_RANGE_DB {
                return Err(AppError::InvalidOperation("the volume change is too large"));
            }
            let factor = db_to_factor(db);
            for sample in &mut clip.samples[start * channels..end * channels] {
                *sample *= factor;
            }
        }
        Edit::TrimSilence { threshold } => {
            if !threshold.is_finite() {
                return Err(AppError::InvalidOperation(
                    "the level of silence is not a number",
                ));
            }
            if let Some((start, end)) = sounding_range(clip, threshold) {
                clip.samples.truncate(end * channels);
                clip.samples.drain(..start * channels);
            }
        }
    }
    Ok(())
}

fn range(clip: &Clip, start: usize, end: usize) -> Result<(usize, usize), AppError> {
    let end = end.min(clip.frames());
    if start >= end {
        return Err(AppError::InvalidOperation("the selection is empty"));
    }
    Ok((start, end))
}

/// `level` gets how far into the range a frame is, from 0 to 1.
fn fade(
    clip: &mut Clip,
    start: usize,
    end: usize,
    level: impl Fn(f32) -> f32,
) -> Result<(), AppError> {
    let (start, end) = range(clip, start, end)?;
    let channels = clip.channels;
    let last = (end - start).saturating_sub(1).max(1) as f32;
    let frames = clip.samples[start * channels..end * channels].chunks_exact_mut(channels);
    for (at, frame) in frames.enumerate() {
        let level = level(at as f32 / last);
        frame.iter_mut().for_each(|sample| *sample *= level);
    }
    Ok(())
}

/// Lowers the level for a moment on both sides of `join`. The length stays as it is.
fn soften_join(clip: &mut Clip, join: usize) {
    let frames = clip.frames();
    // At the start or the end of the sound nothing was joined.
    if join == 0 || join >= frames {
        return;
    }
    let length = ((JOIN_FADE_SECONDS * f64::from(clip.rate)) as usize).max(1);
    let (before, after) = clip.samples.split_at_mut(join * clip.channels);
    let fade = |at: usize| at as f32 / length as f32;
    for (at, frame) in before
        .chunks_exact_mut(clip.channels)
        .rev()
        .enumerate()
        .take(length)
    {
        frame.iter_mut().for_each(|sample| *sample *= fade(at));
    }
    for (at, frame) in after
        .chunks_exact_mut(clip.channels)
        .enumerate()
        .take(length)
    {
        frame.iter_mut().for_each(|sample| *sample *= fade(at));
    }
}

/// `None` when the whole sound is below the threshold: then there is nothing to keep.
fn sounding_range(clip: &Clip, threshold: f64) -> Option<(usize, usize)> {
    let level = db_to_factor(threshold.clamp(-120.0, 0.0));
    let loud = |frame: &[f32]| frame.iter().any(|sample| sample.abs() > level);
    let first = clip.samples.chunks_exact(clip.channels).position(loud)?;
    let last = clip.samples.chunks_exact(clip.channels).rposition(loud)?;
    let seconds = |seconds: f64| (seconds * f64::from(clip.rate)) as usize;
    Some((
        first.saturating_sub(seconds(SILENCE_LEAD_SECONDS)),
        (last + 1 + seconds(SILENCE_TAIL_SECONDS)).min(clip.frames()),
    ))
}
