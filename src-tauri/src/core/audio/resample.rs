//! Sample rate conversion.

use rubato::audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Async, FixedAsync, Resampler, SincInterpolationParameters, WindowFunction};

use crate::core::audio::clip::Clip;
use crate::core::errors::AppError;

/// Both are common in packs and work in MP3 and in Ogg Vorbis, so they stay as they are.
const KEPT_RATES: [u32; 2] = [44_100, 48_000];
const DEFAULT_RATE: u32 = 44_100;
const CHUNK_FRAMES: usize = 1024;
const SINC_LENGTH: usize = 256;

pub fn output_rate(rate: u32) -> u32 {
    if KEPT_RATES.contains(&rate) {
        rate
    } else {
        DEFAULT_RATE
    }
}

pub fn resample(clip: &Clip, rate: u32) -> Result<Clip, AppError> {
    if clip.rate == rate {
        return Ok(clip.clone());
    }
    let failed = |err: &dyn std::fmt::Display| {
        AppError::ParseError(format!("the sample rate could not be converted: {err}"))
    };
    let input = InterleavedSlice::new(clip.samples.as_slice(), clip.channels, clip.frames())
        .map_err(|err| failed(&err))?;
    let mut resampler = Async::<f32>::new_sinc(
        f64::from(rate) / f64::from(clip.rate),
        1.0,
        &SincInterpolationParameters::new(SINC_LENGTH, WindowFunction::BlackmanHarris2),
        CHUNK_FRAMES,
        clip.channels,
        FixedAsync::Input,
    )
    .map_err(|err| failed(&err))?;
    let output = resampler
        .process_all(&input, clip.frames(), None)
        .map_err(|err| failed(&err))?;
    Ok(Clip {
        samples: output.take_data(),
        channels: clip.channels,
        rate,
    })
}
