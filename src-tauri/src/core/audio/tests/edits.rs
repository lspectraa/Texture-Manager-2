//! The editor: edits, the picture of the sound, and what is kept between two questions.

use crate::core::audio::clip::Clip;
use crate::core::audio::decode::{MAX_RATE, MAX_SECONDS};
use crate::core::audio::edit::{apply_edits, Edit, MAX_EDITS};
use crate::core::audio::render::Recipe;
use crate::core::audio::session::AudioSession;
use crate::core::audio::test_support::*;
use crate::core::audio::waveform::{column_start, waveform, MAX_COLUMNS};

/// 1000 frames at 1000 Hz, so that a frame is a millisecond. Each sample says where it was.
fn ramp() -> Clip {
    Clip {
        samples: (0..1000)
            .flat_map(|at| [at as f32 / 1000.0, -(at as f32) / 1000.0])
            .collect(),
        channels: 2,
        rate: 1000,
    }
}

fn left(clip: &Clip) -> Vec<f32> {
    clip.samples.iter().step_by(2).copied().collect()
}

fn edited(edits: &[Edit]) -> Clip {
    apply_edits(&ramp(), edits).expect("edits")
}

#[test]
fn trim_keeps_the_selection_and_cut_removes_it() {
    let trimmed = edited(&[Edit::Trim {
        start: 200,
        end: 500,
    }]);
    assert_eq!(trimmed.samples[..], ramp().samples[400..1000]);

    let cut = edited(&[Edit::Cut {
        start: 200,
        end: 500,
    }]);
    assert_eq!(cut.frames(), 700);
    let samples = left(&cut);
    assert_eq!((samples[190], samples[210]), (0.19, 0.51));
    // No jump where the two parts meet.
    assert_eq!((samples[199], samples[200]), (0.0, 0.0));

    // At the ends nothing meets, so nothing is softened.
    let start = edited(&[Edit::Cut { start: 0, end: 300 }]);
    assert_eq!(left(&start)[0], 0.3);
    let end = edited(&[Edit::Cut {
        start: 300,
        end: 1000,
    }]);
    assert_eq!(*left(&end).last().expect("sample"), 0.299);
}

#[test]
fn fades_go_from_and_to_silence_and_leave_the_rest_alone() {
    let level = Clip {
        samples: vec![0.5; 2000],
        ..ramp()
    };
    let fades = [
        Edit::FadeIn { start: 0, end: 101 },
        Edit::FadeOut {
            start: 899,
            end: 1000,
        },
    ];
    let samples = left(&apply_edits(&level, &fades).expect("fades"));
    assert_eq!((samples[0], samples[999]), (0.0, 0.0));
    assert!((samples[50] - 0.25).abs() < 1e-6 && (samples[949] - 0.25).abs() < 1e-6);
    assert!(samples[101..899].iter().all(|&sample| sample == 0.5));
}

#[test]
fn gain_changes_only_the_selection() {
    let samples = left(&edited(&[Edit::Gain {
        start: 100,
        end: 200,
        db: -20.0,
    }]));
    assert_eq!((samples[99], samples[200]), (0.099, 0.2));
    assert!((samples[150] - 0.015).abs() < 1e-6);
}

#[test]
fn silence_is_trimmed_at_both_ends_but_not_inside() {
    let sound = tone(200.0, -6.0, 0.1, 1000, 2);
    let inside = padded(&sound, 300, 200);
    let twice = Clip {
        samples: [inside.samples.clone(), inside.samples].concat(),
        ..sound
    };
    let trimmed = apply_edits(&twice, &[Edit::TrimSilence { threshold: -50.0 }]).expect("trim");
    // 300 + 100 + 200 + 300 + 100 + 200, less the ends, plus 5 before and 30 after.
    assert!(
        (700..=735).contains(&trimmed.frames()),
        "{}",
        trimmed.frames()
    );
    assert!(peak(&trimmed.samples[..20]) > 0.1);

    // Of a silent file nothing is left to keep, so it stays.
    let silence = padded(&tone(200.0, -90.0, 0.1, 1000, 1), 10, 10);
    let same = apply_edits(&silence, &[Edit::TrimSilence { threshold: -50.0 }]).expect("trim");
    assert_eq!(same, silence);
}

#[test]
fn an_edit_that_makes_no_sense_is_refused() {
    for edit in [
        Edit::Trim {
            start: 500,
            end: 500,
        },
        Edit::TrimSilence {
            threshold: f64::NAN,
        },
        Edit::TrimSilence {
            threshold: f64::NEG_INFINITY,
        },
        Edit::Cut {
            start: 2000,
            end: 3000,
        },
        Edit::Cut {
            start: 0,
            end: 1000,
        },
        Edit::Gain {
            start: 0,
            end: 10,
            db: f64::NAN,
        },
        Edit::Gain {
            start: 0,
            end: 10,
            db: 100.0,
        },
        Edit::FadeIn { start: 9, end: 3 },
    ] {
        assert!(apply_edits(&ramp(), &[edit]).is_err(), "{edit:?}");
    }
    let quieter = Edit::Gain {
        start: 0,
        end: 10,
        db: -0.1,
    };
    assert!(apply_edits(&ramp(), &vec![quieter; MAX_EDITS + 1]).is_err());
    // The end of a selection may lie behind the end of the sound.
    assert_eq!(
        edited(&[Edit::Trim {
            start: 900,
            end: 9999
        }])
        .frames(),
        100
    );
}

#[test]
fn edits_have_the_names_the_screen_sends() {
    let sent = r#"{"edits":[{"type":"trim","start":1,"end":2},{"type":"cut","start":1,"end":2},
        {"type":"fadeIn","start":0,"end":9},{"type":"fadeOut","start":0,"end":9},
        {"type":"gain","start":0,"end":9,"db":-3.5},{"type":"trimSilence","threshold":-50}],
        "normalize":{"enabled":true,"targetLufs":-14,"peakLimit":-1}}"#;
    let recipe: Recipe = serde_json::from_str(sent).expect("recipe");
    assert_eq!(recipe.edits.len(), 6);
    assert_eq!(
        recipe.edits[4],
        Edit::Gain {
            start: 0,
            end: 9,
            db: -3.5
        }
    );
    assert_eq!(recipe.normalize, to_lufs(-14.0));
}

#[test]
fn the_waveform_has_the_lowest_and_highest_sample_of_each_column() {
    let clip = ramp();
    let whole = waveform(&clip, 0, None, 4);
    assert_eq!((whole.frames, whole.start, whole.end), (1000, 0, 1000));
    // The right channel is the left one upside down, and both are in the picture.
    assert_eq!(whole.peaks, [-249, 249, -499, 499, -749, 749, -999, 999]);

    let part = waveform(&clip, 500, Some(600), 2);
    assert_eq!(part.peaks, [-549, 549, -599, 599]);
    // More columns than samples: each still has one.
    let close = waveform(&clip, 10, Some(12), 4);
    assert_eq!(close.peaks, [-10, 10, -10, 10, -11, 11, -11, 11]);
    // A range outside the sound still gives a picture.
    let outside = waveform(&clip, 5000, Some(9000), 1);
    assert_eq!((outside.start, outside.end), (999, 1000));
    assert_eq!(
        waveform(&clip, 0, Some(1000), usize::MAX).peaks.len(),
        2 * 4096
    );
    // Louder than full scale stays inside the picture.
    let loud = clip.with_gain(20.0);
    assert_eq!(waveform(&loud, 0, Some(1000), 1).peaks, [-1000, 1000]);
}

/// The numbers are 32 bits wide here on every computer, so a product that does not fit stops the
/// test as it would stop a 32-bit phone.
#[test]
fn the_columns_of_the_longest_sound_are_counted_in_32_bits() {
    let columns = MAX_COLUMNS as u32;
    let length = MAX_SECONDS as u32 * MAX_RATE;
    assert_eq!(column_start(0, columns, length), 0);
    assert_eq!(column_start(1, columns, length), 56_250);
    assert_eq!(column_start(columns / 2, columns, length), length / 2);
    assert_eq!(column_start(columns, columns, length), length);
    // A song of three minutes on a phone 1000 pixels wide is too much for 32 bits as well.
    let song = 180 * 44_100;
    assert_eq!(column_start(999, 1000, song), song / 1000 * 999);
}

#[test]
fn undo_and_redo_give_the_same_sound_as_starting_over() {
    let folder = TestFolder::new("undo");
    let source = tone(440.0, -12.0, 0.5, 8000, 2);
    let path = folder.add("sound.wav", &wav_of(&source));
    let edits = [
        Edit::Cut {
            start: 100,
            end: 900,
        },
        Edit::FadeIn { start: 0, end: 500 },
        Edit::Gain {
            start: 0,
            end: 2000,
            db: 3.0,
        },
    ];
    let session = AudioSession::default();
    // Forward, back and forward again. What is kept in between must not show.
    for count in [1, 2, 3, 2, 1, 0, 3] {
        let open = session.sounds().open(&path, &edits[..count]).expect("open");
        let fresh = apply_edits(&source, &edits[..count]).expect("edits");
        assert_eq!(open.edited.clip, fresh, "{count} edits");
        assert_eq!(open.source.clip, source);
    }
    // An edit that fails leaves the sound as it was.
    assert!(session
        .sounds()
        .open(&path, &[Edit::Trim { start: 9, end: 9 }])
        .is_err());
    assert_eq!(
        session.sounds().open(&path, &[]).expect("open").edited.clip,
        source
    );

    // Another file at the same place is read again.
    let other = tone(440.0, -12.0, 0.25, 8000, 2);
    folder.add("sound.wav", &wav_of(&other));
    assert_eq!(
        session.sounds().open(&path, &[]).expect("open").edited.clip,
        other
    );
}

#[test]
fn the_analysis_says_what_the_sound_is_before_and_after() {
    let folder = TestFolder::new("analysis");
    let sound = padded(&tone(1000.0, -30.0, 1.0, 48_000, 2), 48_000, 0);
    let path = folder.add("sound.ogg", &ogg_of(&sound));
    let path = path.to_str().expect("path");
    let sounds = AudioSession::default().sounds();
    let recipe = Recipe {
        edits: vec![Edit::Trim {
            start: 48_000,
            end: 96_000,
        }],
        normalize: to_lufs(-14.0),
    };
    let found = sounds
        .analyze(path, "explode_11", &recipe)
        .expect("analysis");
    assert_eq!((found.source_frames, found.frames), (96_000, 48_000));
    assert_eq!(
        (found.rate, found.channels, found.copied),
        (48_000, 2, false)
    );
    assert!((found.edited.lufs.expect("lufs") + 30.0).abs() < 0.3);
    assert!((found.result.lufs.expect("lufs") + 14.0).abs() < 0.01);
    assert!((found.change.gain_db - 16.0).abs() < 0.3);

    let untouched = sounds
        .analyze(path, "explode_11", &plain(OFF))
        .expect("analysis");
    assert!(untouched.copied);
    assert_eq!(untouched.result, untouched.source);
    // The same file for a slot that wants MP3 has to be converted.
    assert!(
        !sounds
            .analyze(path, "menuLoop", &plain(OFF))
            .expect("analysis")
            .copied
    );
    assert!(sounds.analyze(path, "noSuchSound", &plain(OFF)).is_err());
}

#[test]
fn playback_gets_the_part_it_asked_for_with_the_gain() {
    let folder = TestFolder::new("pcm");
    let clip = ramp();
    let path = folder.add("sound.wav", &wav_of(&clip));
    let path = path.to_str().expect("path");
    let sounds = AudioSession::default().sounds();
    let samples = |edits: &[Edit], gain_db: f64, range| -> Vec<i16> {
        sounds
            .pcm(path, edits, gain_db, range)
            .expect("pcm")
            .as_chunks()
            .0
            .iter()
            .map(|&pair| i16::from_le_bytes(pair))
            .collect()
    };
    assert_eq!(samples(&[], 0.0, (500, 501)), [16384, -16384]);
    assert_eq!(samples(&[], -20.0, (500, 501)), [1638, -1638]);
    // Too loud is cut off at full scale and does not wrap around.
    assert_eq!(samples(&[], 20.0, (500, 501)), [32767, -32767]);
    let trim = [Edit::Trim {
        start: 500,
        end: 600,
    }];
    assert_eq!(samples(&trim, 0.0, (0, 1)), [16384, -16384]);
    assert_eq!(samples(&trim, 0.0, (90, 5000)).len(), 20);
    assert!(samples(&trim, 0.0, (100, 200)).is_empty());
}
