//! The picture of a sound: for each column the lowest and the highest sample in it. The screen
//! gets only these, so a ten minute song is as light to draw as a click.

use serde::Serialize;

use crate::core::audio::clip::Clip;

pub const MAX_COLUMNS: usize = 4096;
/// Full scale of a peak. Whole numbers are a third of the text that fractions would be.
pub const PEAK_SCALE: f32 = 1000.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Waveform {
    /// Of the whole sound, not of the range.
    pub frames: usize,
    pub rate: u32,
    pub channels: usize,
    pub start: usize,
    pub end: usize,
    /// Lowest and highest of each column in turn, from -1000 to 1000, over all channels.
    pub peaks: Vec<i16>,
}

/// Where a column starts in a range of `length` frames. A length fits into 32 bits (a sound has at
/// most ten minutes), but not its product with a column, and `usize` is no larger than that on a
/// 32-bit phone.
pub fn column_start(column: u32, columns: u32, length: u32) -> u32 {
    (u64::from(column) * u64::from(length) / u64::from(columns)) as u32
}

/// `end` is `None` for the end of the sound, which the screen does not know before it asks.
pub fn waveform(clip: &Clip, start: usize, end: Option<usize>, columns: usize) -> Waveform {
    let frames = clip.frames();
    let end = end.unwrap_or(frames).clamp(1, frames);
    let start = start.min(end - 1);
    let columns = columns.clamp(1, MAX_COLUMNS);
    let length = (end - start) as u32;
    let frame_of = |column| start + column_start(column as u32, columns as u32, length) as usize;
    let mut peaks = Vec::with_capacity(columns * 2);
    for column in 0..columns {
        let from = frame_of(column);
        // Zoomed in far enough, several columns show the same sample.
        let to = frame_of(column + 1).max(from + 1);
        let part = &clip.samples[from * clip.channels..to * clip.channels];
        let (low, high) = part
            .iter()
            .fold((f32::MAX, f32::MIN), |(low, high), &sample| {
                (low.min(sample), high.max(sample))
            });
        let scaled = |sample: f32| (sample.clamp(-1.0, 1.0) * PEAK_SCALE).round() as i16;
        peaks.extend([scaled(low), scaled(high)]);
    }
    Waveform {
        frames,
        rate: clip.rate,
        channels: clip.channels,
        start,
        end,
        peaks,
    }
}
