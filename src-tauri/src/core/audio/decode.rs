//! Reading sound files. What a file is follows from its content: packs have M4A files named
//! `.mp3` and MP3 files named `.ogg`.

use std::fs::{self, File};
use std::path::Path;

use serde::Serialize;
use symphonia::core::codecs::audio::well_known::{
    CODEC_ID_AAC, CODEC_ID_FLAC, CODEC_ID_MP3, CODEC_ID_VORBIS,
};
use symphonia::core::codecs::audio::{AudioCodecId, AudioDecoder, AudioDecoderOptions};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::well_known::{FORMAT_ID_ISOMP4, FORMAT_ID_OGG, FORMAT_ID_WAVE};
use symphonia::core::formats::{FormatId, FormatOptions, FormatReader, TrackType};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;

use crate::core::audio::clip::Clip;
use crate::core::errors::AppError;
use crate::core::safe_fs::{ensure_existing_user_file, shorten_path_for_display};

/// A sound is held in memory while it is edited, about 20 MB for each minute of stereo.
pub const MAX_SECONDS: usize = 10 * 60;
const MAX_FILE_BYTES: u64 = 256 * 1024 * 1024;
pub const MAX_RATE: u32 = 384_000;

/// What a file really is, whatever its name says.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SoundFormat {
    Mp3,
    /// Vorbis in an Ogg file, which is what the game's own `.ogg` files are.
    Ogg,
    Wav,
    Flac,
    M4a,
    Aac,
    Other,
}

fn sound_format(container: FormatId, codec: AudioCodecId) -> SoundFormat {
    match (container, codec) {
        (_, CODEC_ID_MP3) => SoundFormat::Mp3,
        (FORMAT_ID_OGG, CODEC_ID_VORBIS) => SoundFormat::Ogg,
        (FORMAT_ID_ISOMP4, _) => SoundFormat::M4a,
        (_, CODEC_ID_AAC) => SoundFormat::Aac,
        (_, CODEC_ID_FLAC) => SoundFormat::Flac,
        (FORMAT_ID_WAVE, _) => SoundFormat::Wav,
        _ => SoundFormat::Other,
    }
}

/// What the header of a file says, without decoding it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SoundHeader {
    pub format: SoundFormat,
    pub rate: u32,
    pub channels: usize,
    /// Not every file says how long it is.
    pub seconds: Option<f64>,
}

struct OpenSound {
    reader: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track: u32,
    header: SoundHeader,
}

fn open(source: Box<dyn MediaSource>) -> Result<OpenSound, AppError> {
    let stream = MediaSourceStream::new(source, Default::default());
    // No hint: the extension would only mislead.
    let reader = symphonia::default::get_probe()
        .probe(
            &Hint::new(),
            stream,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|_| unreadable("it is not an MP3, OGG, WAV, FLAC or M4A file"))?;
    let container = reader.format_info().format;
    let track = reader
        .default_track(TrackType::Audio)
        .ok_or_else(|| unreadable("there is no sound in it"))?;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|params| params.audio())
        .ok_or_else(|| unreadable("its sound is in a format that cannot be read"))?;
    let rate = params.sample_rate.unwrap_or(0);
    let seconds = track
        .num_frames
        .filter(|_| rate > 0)
        .map(|frames| frames as f64 / f64::from(rate));
    let header = SoundHeader {
        format: sound_format(container, params.codec),
        rate,
        channels: params.channels.as_ref().map_or(0, |found| found.count()),
        seconds,
    };
    let track = track.id;
    let decoder = symphonia::default::get_codecs()
        .make_audio_decoder(params, &AudioDecoderOptions::default())
        .map_err(|_| unreadable("its sound is in a format that cannot be read"))?;
    Ok(OpenSound {
        reader,
        decoder,
        track,
        header,
    })
}

fn unreadable(reason: &str) -> AppError {
    AppError::ParseError(reason.to_string())
}

fn open_file(path: &Path) -> Result<OpenSound, AppError> {
    ensure_existing_user_file(path)?;
    if fs::metadata(path)?.len() > MAX_FILE_BYTES {
        return Err(unreadable("it is larger than 256 MB"));
    }
    open(Box::new(File::open(path)?))
}

/// Reads only the header. Fast enough for every sound of a pack.
pub fn read_header(path: &Path) -> Result<SoundHeader, AppError> {
    Ok(open_file(path)?.header)
}

pub fn decode_file(path: &Path) -> Result<(Clip, SoundFormat), AppError> {
    open_file(path).and_then(decode).map_err(|err| match err {
        AppError::ParseError(reason) => AppError::ParseError(format!(
            "`{}` cannot be used: {reason}",
            shorten_path_for_display(path)
        )),
        other => other,
    })
}

/// Decodes a file that is in memory.
pub fn decode_bytes(bytes: Vec<u8>) -> Result<(Clip, SoundFormat), AppError> {
    decode(open(Box::new(std::io::Cursor::new(bytes)))?)
}

fn decode(mut sound: OpenSound) -> Result<(Clip, SoundFormat), AppError> {
    let mut samples: Vec<f32> = Vec::new();
    let mut packet_samples: Vec<f32> = Vec::new();
    let mut layout: Option<(u32, usize)> = None;
    // A file that stops in the middle plays up to there, as it does in other players.
    while let Ok(Some(packet)) = sound.reader.next_packet() {
        if packet.track_id != sound.track {
            continue;
        }
        let decoded = match sound.decoder.decode(&packet) {
            Ok(decoded) => decoded,
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(_) => break,
        };
        let found = (decoded.spec().rate(), decoded.spec().channels().count());
        let (rate, channels) = *layout.get_or_insert(found);
        if found != (rate, channels) {
            return Err(unreadable("its sample rate or channels change partway"));
        }
        if rate == 0 || rate > MAX_RATE || channels == 0 {
            return Err(unreadable("its sample rate or channels are not valid"));
        }
        packet_samples.resize(decoded.samples_interleaved(), 0.0);
        decoded.copy_to_slice_interleaved(&mut packet_samples);
        append_as_stereo(&mut samples, &packet_samples, channels);
        if samples.len() > MAX_SECONDS * rate as usize * channels.min(2) {
            return Err(AppError::InvalidOperation(
                "this sound is longer than 10 minutes. Shorten it first",
            ));
        }
    }
    let (rate, channels) = layout.ok_or_else(|| unreadable("there is no sound in it"))?;
    if samples.is_empty() {
        return Err(unreadable("there is no sound in it"));
    }
    let clip = Clip {
        samples,
        channels: channels.min(2),
        rate,
    };
    Ok((clip, sound.header.format))
}

/// Mono and stereo stay as they are. Of surround sound, the channels after the first two go to
/// both sides at half their level.
fn append_as_stereo(samples: &mut Vec<f32>, packet: &[f32], channels: usize) {
    // A float WAV can hold anything, and one NaN would silence the whole file.
    let finite = |sample: f32| if sample.is_finite() { sample } else { 0.0 };
    if channels <= 2 {
        samples.extend(packet.iter().map(|&sample| finite(sample)));
        return;
    }
    let scale = 1.0 / (1.0 + 0.5 * (channels - 2) as f32);
    for frame in packet.chunks_exact(channels) {
        let others = 0.5 * frame[2..].iter().map(|&sample| finite(sample)).sum::<f32>();
        samples.push((finite(frame[0]) + others) * scale);
        samples.push((finite(frame[1]) + others) * scale);
    }
}
