//! From a decoded file and what the user chose to the sound that is written.

use serde::{Deserialize, Serialize};

use crate::core::audio::clip::Clip;
use crate::core::audio::decode::{decode_bytes, SoundFormat};
use crate::core::audio::edit::Edit;
use crate::core::audio::encode::encode;
use crate::core::audio::loudness::{measure, Loudness};
use crate::core::audio::resample::{output_rate, resample};
use crate::core::audio::slots::SlotFormat;
use crate::core::errors::AppError;

const TARGET_LUFS_RANGE: (f64, f64) = (-40.0, -5.0);
const PEAK_LIMIT_RANGE: (f64, f64) = (-12.0, 0.0);
/// Noise that was meant to be silence is not pulled up to the level of music.
const MAX_BOOST_DB: f64 = 30.0;
/// A change this small is not heard, and writing a compressed file again costs quality.
const SAME_LEVEL_DB: f64 = 0.3;
/// Compression moves the peaks a little. More than this over the limit is corrected.
const PEAK_TOLERANCE_DB: f64 = 0.1;
const PEAK_CORRECTIONS: usize = 3;

/// How loud a sound is made. The level of the whole sound changes by one amount: there is no
/// compressor, so what stays is the sound as it was made.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Normalize {
    pub enabled: bool,
    pub target_lufs: f64,
    /// dBTP. Where the target would go over this, the sound stays quieter.
    pub peak_limit: f64,
}

impl Normalize {
    fn checked(self) -> Result<Self, AppError> {
        let inside = |value: f64, (low, high): (f64, f64)| (low..=high).contains(&value);
        if inside(self.target_lufs, TARGET_LUFS_RANGE) && inside(self.peak_limit, PEAK_LIMIT_RANGE)
        {
            Ok(self)
        } else {
            Err(AppError::InvalidOperation(
                "the loudness target or the peak limit is out of range",
            ))
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recipe {
    #[serde(default)]
    pub edits: Vec<Edit>,
    pub normalize: Normalize,
}

/// What normalizing does to a sound.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LevelChange {
    pub gain_db: f64,
    /// The peak limit kept the sound below the target.
    pub peak_limited: bool,
}

pub fn level_change(found: Loudness, normalize: Normalize) -> Result<LevelChange, AppError> {
    let normalize = normalize.checked()?;
    let unchanged = LevelChange {
        gain_db: 0.0,
        peak_limited: false,
    };
    let (true, Some(lufs), Some(peak)) = (normalize.enabled, found.lufs, found.true_peak) else {
        return Ok(unchanged);
    };
    let wanted = (normalize.target_lufs - lufs).min(MAX_BOOST_DB);
    let headroom = normalize.peak_limit - peak;
    Ok(LevelChange {
        gain_db: wanted.min(headroom),
        peak_limited: headroom < wanted,
    })
}

/// True when the file already is what would be written: then it is copied byte for byte.
pub fn can_copy(
    source: &Clip,
    format: SoundFormat,
    slot: SlotFormat,
    recipe: &Recipe,
    change: LevelChange,
) -> bool {
    let same_format = matches!(
        (format, slot),
        (SoundFormat::Mp3, SlotFormat::Mp3) | (SoundFormat::Ogg, SlotFormat::Ogg)
    );
    same_format
        && recipe.edits.is_empty()
        && change.gain_db.abs() < SAME_LEVEL_DB
        && output_rate(source.rate) == source.rate
}

/// A finished file with the loudness that was measured in it.
pub struct Encoded {
    pub bytes: Vec<u8>,
    pub loudness: Loudness,
}

/// Encodes `edited` with `change`, then reads the result back: the values the user sees are
/// those of the file, and the peak limit holds for it too.
pub fn encode_for_slot(
    edited: &Clip,
    slot: SlotFormat,
    normalize: Normalize,
    change: LevelChange,
) -> Result<Encoded, AppError> {
    let sound = resample(edited, output_rate(edited.rate))?;
    let mut gain = change.gain_db;
    let mut corrections = 0;
    loop {
        let bytes = encode(&sound.with_gain(gain), slot)?;
        let (written, _) = decode_bytes(bytes.clone())?;
        let loudness = measure(&written)?;
        let over = loudness.true_peak.unwrap_or(f64::MIN) - normalize.peak_limit;
        if normalize.enabled && over > PEAK_TOLERANCE_DB && corrections < PEAK_CORRECTIONS {
            gain -= over;
            corrections += 1;
            continue;
        }
        return Ok(Encoded { bytes, loudness });
    }
}
