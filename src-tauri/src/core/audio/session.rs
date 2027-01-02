//! What stays in memory between the questions of the editor. Decoding a song takes a moment, and
//! the editor asks for its picture, its loudness and its sound again after every edit.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use serde::Serialize;

use crate::core::audio::clip::{db_to_factor, Clip};
use crate::core::audio::decode::{decode_file, SoundFormat};
use crate::core::audio::edit::{apply_edits, Edit};
use crate::core::audio::loudness::{measure, Loudness};
use crate::core::audio::pack::FileStamp;
use crate::core::audio::render::{can_copy, level_change, LevelChange, Recipe};
use crate::core::audio::slots::slot_by_id;
use crate::core::audio::waveform::{waveform, Waveform};
use crate::core::errors::AppError;
use crate::core::safe_fs::parse_user_absolute_path;

/// A sound with its loudness, which is measured when it is first asked for.
pub struct Sound {
    pub clip: Clip,
    loudness: OnceLock<Result<Loudness, AppError>>,
}

impl Sound {
    fn new(clip: Clip) -> Self {
        Self {
            clip,
            loudness: OnceLock::new(),
        }
    }

    pub fn loudness(&self) -> Result<Loudness, AppError> {
        self.loudness.get_or_init(|| measure(&self.clip)).clone()
    }
}

/// A file as it was decoded, and as the edits left it.
pub struct OpenSound {
    pub format: SoundFormat,
    pub source: Arc<Sound>,
    pub edited: Arc<Sound>,
}

struct Kept {
    path: PathBuf,
    stamp: FileStamp,
    format: SoundFormat,
    source: Arc<Sound>,
    edits: Vec<Edit>,
    edited: Arc<Sound>,
}

/// What the app keeps for the Audio tool while it runs.
#[derive(Default)]
pub struct AudioSession {
    /// One sound: a song is about 20 MB for each minute, and twice that once it is edited.
    kept: Arc<Mutex<Option<Kept>>>,
    cancel: Arc<AtomicBool>,
    writing: Arc<AtomicBool>,
}

/// The handle that a command takes to its own thread.
#[derive(Clone)]
pub struct SoundStore(Arc<Mutex<Option<Kept>>>);

impl AudioSession {
    pub fn sounds(&self) -> SoundStore {
        SoundStore(Arc::clone(&self.kept))
    }

    /// Starts a write: one at a time, with the cancel flag of the last one cleared.
    pub fn begin_write(&self) -> Result<WriteGuard, AppError> {
        if self.writing.swap(true, Ordering::AcqRel) {
            return Err(AppError::InvalidOperation(
                "the Audio tool is already writing into a pack",
            ));
        }
        self.cancel.store(false, Ordering::Release);
        Ok(WriteGuard {
            cancel: Arc::clone(&self.cancel),
            writing: Arc::clone(&self.writing),
        })
    }

    pub fn cancel_write(&self) {
        self.cancel.store(true, Ordering::Release);
    }
}

/// The session is free for the next write when this is dropped.
pub struct WriteGuard {
    cancel: Arc<AtomicBool>,
    writing: Arc<AtomicBool>,
}

impl WriteGuard {
    pub fn cancel(&self) -> &AtomicBool {
        &self.cancel
    }
}

impl Drop for WriteGuard {
    fn drop(&mut self) {
        self.writing.store(false, Ordering::Release);
    }
}

/// What the editor shows beside the waveform.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Analysis {
    pub format: SoundFormat,
    pub rate: u32,
    pub channels: usize,
    /// Of the file, before any edit.
    pub source_frames: usize,
    pub source: Loudness,
    pub frames: usize,
    /// After the edits, before normalizing.
    pub edited: Loudness,
    /// After normalizing, as far as it is known before the file is written.
    pub result: Loudness,
    #[serde(flatten)]
    pub change: LevelChange,
    /// Nothing changes, so the file would be copied byte for byte.
    pub copied: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Measured {
    pub seconds: f64,
    #[serde(flatten)]
    pub loudness: Loudness,
}

impl SoundStore {
    fn lock(&self) -> MutexGuard<'_, Option<Kept>> {
        self.0.lock().unwrap_or_else(|err| err.into_inner())
    }

    /// Decodes the file unless it is the one that is kept, and applies only the edits that are
    /// new since the last call. A second call for the same sound waits here for the first.
    pub fn open(&self, path: &Path, edits: &[Edit]) -> Result<OpenSound, AppError> {
        let mut kept = self.lock();
        let stamp = FileStamp::of(path)?;
        let same = kept
            .as_ref()
            .is_some_and(|kept| kept.path == path && kept.stamp == stamp);
        if !same {
            // Freed first: two songs at once may be more than a phone has.
            *kept = None;
            let (clip, format) = decode_file(path)?;
            let source = Arc::new(Sound::new(clip));
            *kept = Some(Kept {
                path: path.to_path_buf(),
                stamp,
                format,
                edited: Arc::clone(&source),
                source,
                edits: Vec::new(),
            });
        }
        let kept = kept.as_mut().expect("set above");
        if kept.edits != edits {
            kept.edited = if edits.is_empty() {
                Arc::clone(&kept.source)
            } else if let Some(added) = edits.strip_prefix(kept.edits.as_slice()) {
                Arc::new(Sound::new(apply_edits(&kept.edited.clip, added)?))
            } else {
                Arc::new(Sound::new(apply_edits(&kept.source.clip, edits)?))
            };
            kept.edits = edits.to_vec();
        }
        Ok(OpenSound {
            format: kept.format,
            source: Arc::clone(&kept.source),
            edited: Arc::clone(&kept.edited),
        })
    }

    pub fn open_user_file(&self, path: &str, edits: &[Edit]) -> Result<OpenSound, AppError> {
        self.open(&parse_user_absolute_path(path)?, edits)
    }

    pub fn release(&self) {
        *self.lock() = None;
    }

    pub fn analyze(&self, path: &str, slot: &str, recipe: &Recipe) -> Result<Analysis, AppError> {
        let slot = slot_by_id(slot).ok_or(UNKNOWN_SLOT)?;
        let sound = self.open_user_file(path, &recipe.edits)?;
        let source = sound.source.loudness()?;
        let edited = sound.edited.loudness()?;
        let change = level_change(edited, recipe.normalize)?;
        let clip = &sound.edited.clip;
        let copied = can_copy(
            &sound.source.clip,
            sound.format,
            slot.format(),
            recipe,
            change,
        );
        Ok(Analysis {
            format: sound.format,
            rate: clip.rate,
            channels: clip.channels,
            source_frames: sound.source.clip.frames(),
            source,
            frames: clip.frames(),
            edited,
            result: if copied {
                edited
            } else {
                edited.with_gain(change.gain_db)
            },
            change,
            copied,
        })
    }

    pub fn waveform(
        &self,
        path: &str,
        edits: &[Edit],
        range: (usize, Option<usize>),
        columns: usize,
    ) -> Result<Waveform, AppError> {
        let sound = self.open_user_file(path, edits)?;
        Ok(waveform(&sound.edited.clip, range.0, range.1, columns))
    }

    /// Part of the sound as 16-bit little-endian samples, which is half the size of what is kept
    /// and all that a speaker plays.
    pub fn pcm(
        &self,
        path: &str,
        edits: &[Edit],
        gain_db: f64,
        range: (usize, usize),
    ) -> Result<Vec<u8>, AppError> {
        let sound = self.open_user_file(path, edits)?;
        let clip = &sound.edited.clip;
        let end = range.1.min(clip.frames());
        let start = range.0.min(end);
        let factor = if gain_db.is_finite() {
            db_to_factor(gain_db)
        } else {
            1.0
        };
        Ok(clip.samples[start * clip.channels..end * clip.channels]
            .iter()
            .flat_map(|sample| {
                let scaled = (sample * factor).clamp(-1.0, 1.0) * f32::from(i16::MAX);
                (scaled.round() as i16).to_le_bytes()
            })
            .collect())
    }
}

pub const UNKNOWN_SLOT: AppError =
    AppError::InvalidOperation("Geometry Dash has no sound of this name");

/// The loudness of a file that is not open in the editor, for the list of the pack's sounds.
pub fn measure_file(path: &str) -> Result<Measured, AppError> {
    let (clip, _) = decode_file(&parse_user_absolute_path(path)?)?;
    Ok(Measured {
        seconds: clip.seconds(),
        loudness: measure(&clip)?,
    })
}
