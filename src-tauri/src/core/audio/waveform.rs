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

pub fn waveform(clip: &Clip, start: usize, end: usize, columns: usize) -> Waveform {
    let frames = clip.frames();
    let end = end.clamp(1, frames);
    let start = start.min(end - 1);
    let columns = columns.clamp(1, MAX_COLUMNS);
    let length = end - start;
    let mut peaks = Vec::with_capacity(columns * 2);
    for column in 0..columns {
        let from = start + column * length / columns;
        // Zoomed in far enough, several columns show the same sample.
        let to = (start + (column + 1) * length / columns).max(from + 1);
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
