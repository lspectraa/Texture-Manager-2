//! Sounds made in code. No sound of the game or of a pack is used in a test.

use std::f64::consts::TAU;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use crate::core::audio::clip::Clip;
use crate::core::audio::encode::encode;
use crate::core::audio::render::{Normalize, Recipe};
use crate::core::audio::slots::SlotFormat;

/// 0.6 s of a 440 Hz sine in stereo, made with ffmpeg's `sine` source: the app has no encoder for
/// these two formats.
pub const TONE_M4A: &[u8] = include_bytes!("testdata/tone.m4a");
pub const TONE_FLAC: &[u8] = include_bytes!("testdata/tone.flac");

pub const OFF: Normalize = Normalize {
    enabled: false,
    target_lufs: -14.0,
    peak_limit: -1.0,
};

pub fn to_lufs(target_lufs: f64) -> Normalize {
    Normalize {
        enabled: true,
        target_lufs,
        peak_limit: -1.0,
    }
}

pub fn plain(normalize: Normalize) -> Recipe {
    Recipe {
        edits: Vec::new(),
        normalize,
    }
}

/// A sine with its peak at `dbfs`, the same on every channel.
pub fn tone(hertz: f64, dbfs: f64, seconds: f64, rate: u32, channels: usize) -> Clip {
    let peak = 10f64.powf(dbfs / 20.0);
    let frames = (seconds * f64::from(rate)).round() as usize;
    let samples = (0..frames)
        .flat_map(|frame| {
            let at = frame as f64 / f64::from(rate);
            std::iter::repeat_n(((TAU * hertz * at).sin() * peak) as f32, channels)
        })
        .collect();
    Clip {
        samples,
        channels,
        rate,
    }
}

/// `clip` with silence before and after it.
pub fn padded(clip: &Clip, before: usize, after: usize) -> Clip {
    let silence = |frames: usize| std::iter::repeat_n(0.0, frames * clip.channels);
    Clip {
        samples: silence(before)
            .chain(clip.samples.iter().copied())
            .chain(silence(after))
            .collect(),
        ..*clip
    }
}

/// A WAV file with 32-bit float samples, which keeps a clip exactly.
pub fn wav(samples: &[f32], channels: usize, rate: u32) -> Vec<u8> {
    let data = samples.len() as u32 * 4;
    let align = channels as u16 * 4;
    let mut file = Vec::new();
    file.extend(b"RIFF");
    file.extend((36 + data).to_le_bytes());
    file.extend(b"WAVEfmt ");
    file.extend(16u32.to_le_bytes());
    file.extend(3u16.to_le_bytes());
    file.extend((channels as u16).to_le_bytes());
    file.extend(rate.to_le_bytes());
    file.extend((rate * u32::from(align)).to_le_bytes());
    file.extend(align.to_le_bytes());
    file.extend(32u16.to_le_bytes());
    file.extend(b"data");
    file.extend(data.to_le_bytes());
    file.extend(samples.iter().flat_map(|sample| sample.to_le_bytes()));
    file
}

pub fn wav_of(clip: &Clip) -> Vec<u8> {
    wav(&clip.samples, clip.channels, clip.rate)
}

pub fn mp3_of(clip: &Clip) -> Vec<u8> {
    encode(clip, 0.0, SlotFormat::Mp3).expect("mp3")
}

pub fn ogg_of(clip: &Clip) -> Vec<u8> {
    encode(clip, 0.0, SlotFormat::Ogg).expect("ogg")
}

/// How much of the sound is a sine of this pitch, from 0 to 1.
pub fn share_of_pitch(clip: &Clip, hertz: f64) -> f64 {
    let (mut sine, mut cosine, mut energy) = (0.0, 0.0, 0.0);
    for (at, frame) in clip.samples.chunks_exact(clip.channels).enumerate() {
        let angle = TAU * hertz * at as f64 / f64::from(clip.rate);
        let sample = f64::from(frame[0]);
        sine += sample * angle.sin();
        cosine += sample * angle.cos();
        energy += sample * sample;
    }
    2.0 * (sine * sine + cosine * cosine) / (energy * clip.frames() as f64)
}

pub fn peak(samples: &[f32]) -> f32 {
    samples
        .iter()
        .fold(0.0, |peak, sample| peak.max(sample.abs()))
}

/// A folder that is removed when the test ends.
pub struct TestFolder(PathBuf);

impl TestFolder {
    pub fn new(label: &str) -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let path = std::env::temp_dir().join(format!(
            "tm2-audio-{label}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("test folder");
        Self(path)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    pub fn add(&self, relative: &str, bytes: &[u8]) -> PathBuf {
        add_file(&self.0, relative, bytes)
    }
}

impl Drop for TestFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub fn add_file(folder: &Path, relative: &str, bytes: &[u8]) -> PathBuf {
    let path = folder.join(relative);
    fs::create_dir_all(path.parent().expect("parent")).expect("folder");
    fs::write(&path, bytes).expect("file");
    path
}
