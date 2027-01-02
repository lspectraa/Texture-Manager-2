//! Slots, reading, loudness and writing of single sounds.

use std::collections::HashSet;

use crate::core::audio::clip::Clip;
use crate::core::audio::decode::{decode_bytes, decode_file, read_header, SoundFormat};
use crate::core::audio::loudness::{measure, Loudness};
use crate::core::audio::render::{can_copy, encode_for_slot, level_change, Normalize};
use crate::core::audio::resample::{output_rate, resample};
use crate::core::audio::slots::{slot_by_id, slot_of_file_name, slot_of_stem, slots, SlotFormat};
use crate::core::audio::test_support::*;
use crate::core::errors::AppError;

fn close(found: f64, expected: f64, tolerance: f64) {
    assert!(
        (found - expected).abs() <= tolerance,
        "{found} is not {expected}"
    );
}

#[test]
fn the_slots_have_the_names_of_the_games_files() {
    let mut ids = HashSet::new();
    for slot in slots() {
        assert!(ids.insert(slot.id.to_lowercase()), "{} twice", slot.id);
        let extension = match slot.format() {
            SlotFormat::Mp3 => "mp3",
            SlotFormat::Ogg => "ogg",
        };
        assert_eq!(slot.file, format!("{}.{extension}", slot.id));
        // Names only: a slot decides where a file is written.
        assert!(slot
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_'));
    }
    assert!(slots().len() > 50);
    // The format is the one of the game's file, for each kind of sound.
    for (id, format) in [
        ("menuLoop", SlotFormat::Mp3),
        ("StereoMadness", SlotFormat::Mp3),
        ("explode_11", SlotFormat::Ogg),
        ("playSound_01", SlotFormat::Ogg),
        ("achievement_01", SlotFormat::Ogg),
    ] {
        assert_eq!(slot_by_id(id).expect(id).format(), format, "{id}");
    }
}

#[test]
fn a_file_name_finds_its_slot_in_any_letter_case() {
    for name in ["menuLoop.mp3", "menuloop.mp3", "MENULOOP.MP3"] {
        assert_eq!(slot_of_file_name(name).expect(name).file, "menuLoop.mp3");
    }
    // The game does not find another extension, but the name says what was meant.
    assert!(slot_of_file_name("menuLoop.ogg").is_none());
    assert_eq!(slot_of_stem("menuloop.ogg").expect("slot").id, "menuLoop");
    assert!(slot_of_stem("menuLoop-uhd.mp3").is_none());
    assert!(slot_by_id("../menuLoop").is_none());
}

#[test]
fn the_format_comes_from_the_content_and_not_from_the_name() {
    let folder = TestFolder::new("formats");
    let clip = tone(440.0, -12.0, 0.6, 44_100, 2);
    for (bytes, format) in [
        (wav_of(&clip), SoundFormat::Wav),
        (mp3_of(&clip), SoundFormat::Mp3),
        (ogg_of(&clip), SoundFormat::Ogg),
        (TONE_FLAC.to_vec(), SoundFormat::Flac),
        (TONE_M4A.to_vec(), SoundFormat::M4a),
    ] {
        // Two packs of the survey name an M4A or an MP3 file like this.
        for name in ["sound.mp3", "sound.ogg", "sound"] {
            let path = folder.add(name, &bytes);
            let header = read_header(&path).expect("header");
            assert_eq!(header.format, format, "{name}");
            assert_eq!((header.rate, header.channels), (44_100, 2), "{format:?}");
            close(header.seconds.expect("length"), 0.6, 0.06);
            let (read, found) = decode_file(&path).expect("decode");
            assert_eq!(found, format);
            close(read.seconds(), 0.6, 0.06);
            let share = share_of_pitch(&read, 440.0);
            assert!(share > 0.9, "{format:?}: {share}");
        }
    }
}

#[test]
fn what_is_no_sound_is_refused_with_a_reason() {
    let folder = TestFolder::new("no-sound");
    for bytes in [&b""[..], b"{\"not\": \"sound\"}", &[0u8; 4096]] {
        let path = folder.add("menuLoop.mp3", bytes);
        assert!(read_header(&path).is_err());
        let err = decode_file(&path).expect_err("not a sound").to_string();
        assert!(
            err.contains("menuLoop.mp3") && err.contains("cannot be used"),
            "{err}"
        );
    }
    let empty = wav(&[], 2, 44_100);
    assert!(matches!(decode_bytes(empty), Err(AppError::ParseError(_))));
    assert!(decode_file(&folder.path().join("missing.mp3")).is_err());
}

#[test]
fn surround_becomes_stereo_and_broken_samples_become_silence() {
    let frame = [0.5, -0.5, 0.2, 0.0, f32::NAN, f32::INFINITY];
    let samples: Vec<f32> = frame.repeat(3_000);
    let (clip, _) = decode_bytes(wav(&samples, 6, 48_000)).expect("surround");
    assert_eq!(
        (clip.channels, clip.rate, clip.frames()),
        (2, 48_000, 3_000)
    );
    assert!(clip.samples.iter().all(|sample| sample.is_finite()));
    close(f64::from(clip.samples[0]), (0.5 + 0.1) / 3.0, 1e-6);
    close(f64::from(clip.samples[1]), (-0.5 + 0.1) / 3.0, 1e-6);
}

#[test]
fn a_sound_longer_than_ten_minutes_is_refused() {
    let samples = vec![0.1; 8_000 * 601];
    let err = decode_bytes(wav(&samples, 1, 8_000)).expect_err("too long");
    assert!(err.to_string().contains("10 minutes"), "{err}");
}

/// EBU Tech 3341: a stereo sine of 1 kHz with its peak at -23 dBFS has -23 LUFS.
#[test]
fn loudness_is_that_of_ebu_r128() {
    for (dbfs, rate) in [(-23.0, 48_000), (-33.0, 44_100)] {
        let found = measure(&tone(1000.0, dbfs, 3.0, rate, 2)).expect("loudness");
        close(found.lufs.expect("lufs"), dbfs, 0.1);
        close(found.true_peak.expect("peak"), dbfs, 0.1);
    }
    // One channel has half the energy of two.
    let mono = measure(&tone(1000.0, -23.0, 3.0, 48_000, 1)).expect("loudness");
    close(mono.lufs.expect("lufs"), -26.0, 0.1);
}

#[test]
fn a_click_is_measured_as_loud_as_it_is_while_it_plays() {
    for seconds in [0.05, 0.2, 0.39, 0.7] {
        let found = measure(&tone(1000.0, -20.0, seconds, 44_100, 2)).expect("loudness");
        close(found.lufs.expect("lufs"), -20.0, 0.3);
    }
}

/// Cutting can leave a single sample, and a sound of none at all must not be repeated forever.
#[test]
fn the_shortest_sounds_are_measured_in_one_go() {
    let sample = |samples: Vec<f32>| Clip {
        samples,
        channels: 1,
        rate: 384_000,
    };
    let repeated = measure(&sample([0.5, -0.5].repeat(192_000))).expect("loudness");
    let found = measure(&sample(vec![0.5, -0.5])).expect("loudness");
    assert!(found.lufs.is_some());
    assert_eq!(found.lufs, repeated.lufs);
    let nothing = measure(&sample(Vec::new())).expect("loudness");
    assert_eq!((nothing.lufs, nothing.true_peak), (None, None));
}

#[test]
fn silence_has_no_loudness_and_is_never_boosted() {
    let silence = tone(1000.0, f64::NEG_INFINITY, 1.0, 44_100, 2);
    let found = measure(&silence).expect("loudness");
    let nothing = Loudness {
        lufs: None,
        true_peak: None,
    };
    assert_eq!(found, nothing);
    let change = level_change(found, to_lufs(-14.0)).expect("change");
    assert_eq!((change.gain_db, change.peak_limited), (0.0, false));
}

/// Every sample of this tone is at 0.707, but the wave between them reaches 1.
#[test]
fn the_true_peak_is_the_one_between_the_samples() {
    let rate = 48_000;
    let samples: Vec<f32> = (0..rate * 6)
        .map(|at| {
            let phase = f64::from(at) * std::f64::consts::FRAC_PI_2 + std::f64::consts::FRAC_PI_4;
            phase.sin() as f32
        })
        .collect();
    close(
        f64::from(peak(&samples)),
        std::f64::consts::FRAC_1_SQRT_2,
        0.001,
    );
    let clip = Clip {
        samples,
        channels: 1,
        rate,
    };
    let found = measure(&clip).expect("loudness").true_peak.expect("peak");
    close(found, 0.0, 0.3);
}

#[test]
fn a_peak_is_found_in_every_part_of_a_long_sound() {
    for at in [0.01, 4.999_99, 5.0, 11.2] {
        let mut clip = tone(300.0, -30.0, 11.3, 44_100, 1);
        let frame = (at * 44_100.0) as usize;
        clip.samples[frame] = 0.9;
        let found = measure(&clip).expect("loudness").true_peak.expect("peak");
        assert!(found > -1.2, "{at}: {found}");
    }
}

#[test]
fn normalizing_goes_to_the_target_unless_a_peak_is_in_the_way() {
    let found = Loudness {
        lufs: Some(-20.0),
        true_peak: Some(-10.0),
    };
    let free = level_change(found, to_lufs(-14.0)).expect("change");
    assert_eq!((free.gain_db, free.peak_limited), (6.0, false));
    let limited = level_change(found, to_lufs(-8.0)).expect("change");
    assert_eq!((limited.gain_db, limited.peak_limited), (9.0, true));
    let quieter = level_change(found, to_lufs(-26.0)).expect("change");
    assert_eq!((quieter.gain_db, quieter.peak_limited), (-6.0, false));
    let off = level_change(found, OFF).expect("change");
    assert_eq!((off.gain_db, off.peak_limited), (0.0, false));

    let noise = Loudness {
        lufs: Some(-65.0),
        true_peak: Some(-60.0),
    };
    let boosted = level_change(noise, to_lufs(-14.0)).expect("change");
    assert_eq!(boosted.gain_db, 30.0);

    for (target_lufs, peak_limit) in [(-60.0, -1.0), (0.0, -1.0), (-14.0, 1.0), (f64::NAN, -1.0)] {
        let wrong = Normalize {
            enabled: true,
            target_lufs,
            peak_limit,
        };
        assert!(level_change(found, wrong).is_err(), "{wrong:?}");
    }
}

/// The written file is decoded again, which is what the game does with it.
#[test]
fn a_written_file_has_the_length_the_pitch_and_the_loudness_it_should_have() {
    for (rate, channels, seconds) in [(44_100, 2, 1.5), (48_000, 1, 0.7), (22_050, 1, 0.3)] {
        let clip = tone(440.0, -30.0, seconds, rate, channels);
        for (slot, format) in [
            (SlotFormat::Mp3, SoundFormat::Mp3),
            (SlotFormat::Ogg, SoundFormat::Ogg),
        ] {
            let normalize = to_lufs(-16.0);
            let change = level_change(measure(&clip).expect("found"), normalize).expect("change");
            let file = encode_for_slot(&clip, slot, normalize, change).expect("file");
            let (read, found) = decode_bytes(file.bytes).expect("decode");
            assert_eq!(found, format);
            assert_eq!((read.rate, read.channels), (output_rate(rate), channels));
            // Not one sample more or less, or a loop would have a gap.
            let frames = (clip.frames() as f64 * f64::from(read.rate) / f64::from(rate)).round();
            assert_eq!(read.frames(), frames as usize, "{slot:?} {rate}");
            let share = share_of_pitch(&read, 440.0);
            assert!(share > 0.98, "{slot:?} {rate}: {share}");
            close(file.loudness.lufs.expect("lufs"), -16.0, 0.5);
        }
    }
}

/// A second of noise. It has peaks far above its loudness, and compression moves them.
fn noise() -> Clip {
    let mut state = 1u32;
    let samples: Vec<f32> = (0..44_100)
        .map(|_| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (f64::from(state) / f64::from(u32::MAX) - 0.5) as f32
        })
        .collect();
    Clip {
        samples,
        channels: 1,
        rate: 44_100,
    }
}

/// The gain that was planned fits under the limit, and only the encoder goes over it.
#[test]
fn a_peak_that_is_corrected_after_encoding_is_in_the_report() {
    let clip = noise();
    let found = measure(&clip).expect("found");
    let (lufs, peak) = (found.lufs.expect("lufs"), found.true_peak.expect("peak"));
    for slot in [SlotFormat::Mp3, SlotFormat::Ogg] {
        for (headroom, corrected) in [(0.01, true), (6.0, false)] {
            let normalize = to_lufs(lufs + (-1.0 - peak) - headroom);
            let change = level_change(found, normalize).expect("change");
            assert!(!change.peak_limited);
            let file = encode_for_slot(&clip, slot, normalize, change).expect("file");
            assert_eq!(file.peak_limited, corrected, "{slot:?} {headroom}");
            if corrected {
                let written = file.loudness.lufs.expect("lufs");
                assert!(written < normalize.target_lufs - 0.1, "{slot:?}: {written}");
            }
        }
    }
}

/// What is measured piece by piece is the file as a player decodes it.
#[test]
fn the_loudness_of_a_written_file_is_that_of_the_whole_file() {
    for (rate, channels, seconds) in [(44_100, 2, 0.2), (48_000, 2, 42.0)] {
        let clip = tone(440.0, -20.0, seconds, rate, channels);
        let normalize = to_lufs(-16.0);
        let change = level_change(measure(&clip).expect("found"), normalize).expect("change");
        let file = encode_for_slot(&clip, SlotFormat::Ogg, normalize, change).expect("file");
        let (read, _) = decode_bytes(file.bytes).expect("decode");
        assert_eq!(
            file.loudness,
            measure(&read).expect("loudness"),
            "{seconds}"
        );
    }
}

#[test]
fn a_written_file_keeps_the_peak_limit() {
    let clip = noise();
    let normalize = to_lufs(-5.0);
    let change = level_change(measure(&clip).expect("found"), normalize).expect("change");
    assert!(change.peak_limited);
    for slot in [SlotFormat::Mp3, SlotFormat::Ogg] {
        let file = encode_for_slot(&clip, slot, normalize, change).expect("file");
        let found = file.loudness.true_peak.expect("peak");
        assert!(found <= -0.9 && found > -3.0, "{slot:?}: {found}");
    }
}

#[test]
fn a_changed_sample_rate_keeps_length_level_and_pitch() {
    for (from, to) in [(22_050, 44_100), (96_000, 44_100), (32_000, 44_100)] {
        assert_eq!(output_rate(from), to);
        let clip = tone(440.0, -6.0, 0.5, from, 2);
        let found = resample(&clip, to).expect("resample");
        assert_eq!((found.rate, found.channels), (to, 2));
        close(found.seconds(), 0.5, 0.0001);
        assert!(share_of_pitch(&found, 440.0) > 0.999);
        close(
            f64::from(peak(&found.samples[4_000..40_000])),
            0.5012,
            0.005,
        );
    }
    for kept in [44_100, 48_000] {
        assert_eq!(output_rate(kept), kept);
    }
}

#[test]
fn a_file_that_is_right_already_is_copied() {
    let clip = tone(1000.0, -14.0, 1.0, 44_100, 2);
    let found = measure(&clip).expect("loudness");
    let copies = |format, slot, normalize: Normalize| {
        let change = level_change(found, normalize).expect("change");
        can_copy(&clip, format, slot, &plain(normalize), change)
    };
    assert!(copies(SoundFormat::Mp3, SlotFormat::Mp3, OFF));
    assert!(copies(SoundFormat::Ogg, SlotFormat::Ogg, to_lufs(-14.0)));
    assert!(!copies(SoundFormat::Ogg, SlotFormat::Ogg, to_lufs(-16.0)));
    assert!(!copies(SoundFormat::Mp3, SlotFormat::Ogg, OFF));
    assert!(!copies(SoundFormat::M4a, SlotFormat::Mp3, OFF));
}
