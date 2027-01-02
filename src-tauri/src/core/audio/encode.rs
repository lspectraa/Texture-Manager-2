//! Writing the two formats the game plays.

use std::num::{NonZeroU32, NonZeroU8};

use rusty_mp3::{Mp3Encoder, Mp3EncoderConfig};
use vorbis_enc::{BitrateManagementStrategy, EncoderBuilder};

use crate::core::audio::clip::{db_to_factor, Clip};
use crate::core::audio::slots::SlotFormat;
use crate::core::errors::AppError;

/// Constant bitrate: the game seeks in music, and a constant rate needs no table for that.
const MP3_STEREO_KBPS: u32 = 192;
const MP3_MONO_KBPS: u32 = 128;
/// `oggenc -q 6`, about 192 kbit/s for stereo.
const VORBIS_QUALITY: f32 = 0.6;
const BLOCK_FRAMES: usize = 1024;

/// Writes `clip` with `gain_db` decibels more. The gain is applied block by block, so that a song
/// is not in memory once more for it.
pub fn encode(clip: &Clip, gain_db: f64, format: SlotFormat) -> Result<Vec<u8>, AppError> {
    let factor = db_to_factor(gain_db);
    match format {
        SlotFormat::Mp3 => encode_mp3(clip, factor),
        SlotFormat::Ogg => encode_ogg(clip, factor),
    }
}

fn each_block(
    clip: &Clip,
    factor: f32,
    mut write: impl FnMut(&[f32]) -> Result<(), AppError>,
) -> Result<(), AppError> {
    let mut louder: Vec<f32> = Vec::with_capacity(BLOCK_FRAMES * clip.channels);
    for block in clip.samples.chunks(BLOCK_FRAMES * clip.channels) {
        louder.clear();
        louder.extend(block.iter().map(|sample| sample * factor));
        write(&louder)?;
    }
    Ok(())
}

fn encode_mp3(clip: &Clip, factor: f32) -> Result<Vec<u8>, AppError> {
    let failed =
        |err: rusty_mp3::Error| AppError::ParseError(format!("the MP3 file failed: {err}"));
    let mut encoder = Mp3Encoder::new(Mp3EncoderConfig {
        bitrate_kbps: if clip.channels == 1 {
            MP3_MONO_KBPS
        } else {
            MP3_STEREO_KBPS
        },
        vbr_quality: None,
    });
    each_block(clip, factor, |block| {
        encoder
            .push_pcm_f32(block, clip.channels as u16, clip.rate)
            .map_err(failed)
    })?;
    // Also writes how much the encoder added at both ends, so that a loop has no gap in players
    // that read it.
    encoder.finish();
    let mut file = Vec::new();
    while let Ok(packet) = encoder.next_packet() {
        file.extend_from_slice(&packet);
    }
    Ok(file)
}

fn encode_ogg(clip: &Clip, factor: f32) -> Result<Vec<u8>, AppError> {
    let failed =
        |err: vorbis_enc::Error| AppError::ParseError(format!("the OGG file failed: {err}"));
    let invalid = AppError::InvalidOperation("the sound has no sample rate or channels");
    let rate = NonZeroU32::new(clip.rate).ok_or(invalid.clone())?;
    let channels = NonZeroU8::new(clip.channels as u8).ok_or(invalid)?;
    let mut encoder = EncoderBuilder::new(rate, channels, Vec::new())
        .bitrate_management_strategy(BitrateManagementStrategy::QualityVbr {
            target_quality: VORBIS_QUALITY,
        })
        // With the default pages, a sound shorter than about a second plays at the wrong length
        // in some players.
        .page_samples(rate)
        .build()
        .map_err(failed)?;
    each_block(clip, factor, |block| {
        encoder.encode_interleaved(block).map_err(failed)
    })?;
    encoder.finish().map_err(failed)
}
