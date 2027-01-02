//! Writing into a pack: only what was announced, all of it or nothing, and never outside it.

use std::cell::RefCell;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::core::audio::decode::{decode_file, SoundFormat};
use crate::core::audio::edit::Edit;
use crate::core::audio::pack::{scan_pack, FileStamp};
use crate::core::audio::render::Recipe;
use crate::core::audio::session::AudioSession;
use crate::core::audio::test_support::*;
use crate::core::audio::write::{
    write_sounds, Action, Change, Outcome, WriteEnv, WriteProgress, WriteReport, WriteRequest,
    WriteStage,
};
use crate::core::contracts::OperationKind;
use crate::core::errors::AppError;
use crate::core::pack_backup::{previous_pack_version, restore_previous_pack_version};
use crate::core::pack_test_support::{tree_bytes, TestLibrary};

fn replace(pack: &Path, slot: &str, source: &Path, recipe: Recipe) -> Change {
    Change {
        slot: slot.to_string(),
        seen: seen(pack, slot),
        action: Action::Replace {
            source: source.to_str().expect("path").to_string(),
            recipe,
        },
    }
}

fn remove(pack: &Path, slot: &str) -> Change {
    Change {
        slot: slot.to_string(),
        seen: seen(pack, slot),
        action: Action::Remove,
    }
}

fn seen(pack: &Path, slot: &str) -> Option<FileStamp> {
    let found = scan_pack(pack.to_str().expect("path")).expect("scan");
    let used = found
        .replacements
        .into_iter()
        .find(|used| used.slot == slot);
    used.map(|used| used.sound.stamp)
}

fn write_with(
    library: &TestLibrary,
    pack: &Path,
    changes: Vec<Change>,
    backup: bool,
    cancel: &AtomicBool,
    on_progress: &dyn Fn(WriteProgress),
) -> Result<WriteReport, AppError> {
    let env = WriteEnv {
        layout: &library.layout,
        backup,
        cancel,
    };
    let request = WriteRequest {
        pack_dir: pack.to_str().expect("path").to_string(),
        changes,
    };
    write_sounds(
        &env,
        &request,
        &AudioSession::default().sounds(),
        on_progress,
    )
}

fn write(
    library: &TestLibrary,
    pack: &Path,
    changes: Vec<Change>,
) -> Result<WriteReport, AppError> {
    write_with(
        library,
        pack,
        changes,
        true,
        &AtomicBool::new(false),
        &|_| {},
    )
}

#[test]
fn a_wav_becomes_the_file_the_game_looks_for() {
    let library = TestLibrary::new("audio-write");
    let pack = library.add_pack("Pack", "tester.pack");
    let source = add_file(
        library.base(),
        "in/boom.wav",
        &wav_of(&padded(&tone(440.0, -30.0, 0.6, 48_000, 2), 24_000, 24_000)),
    );
    let recipe = Recipe {
        edits: vec![Edit::TrimSilence { threshold: -50.0 }],
        normalize: to_lufs(-14.0),
    };
    let changes = vec![
        replace(&pack, "explode_11", &source, recipe.clone()),
        replace(&pack, "menuLoop", &source, recipe),
    ];
    let steps = RefCell::new(Vec::new());
    let report = write_with(
        &library,
        &pack,
        changes,
        true,
        &AtomicBool::new(false),
        &|step| {
            steps.borrow_mut().push((step.stage, step.done, step.slot));
        },
    )
    .expect("write");

    for (name, format) in [
        ("explode_11.ogg", SoundFormat::Ogg),
        ("menuLoop.mp3", SoundFormat::Mp3),
    ] {
        let (clip, found) = decode_file(&pack.join(name)).expect("decode");
        assert_eq!(found, format);
        assert!((clip.seconds() - 0.63).abs() < 0.02, "{}", clip.seconds());
    }
    for sound in &report.sounds {
        assert_eq!(sound.outcome, Outcome::Written);
        let lufs = sound.loudness.expect("loudness").lufs.expect("lufs");
        assert!((lufs + 14.0).abs() < 0.6, "{lufs}");
    }
    assert_eq!(report.pack.replacements.len(), 2);
    assert_eq!(
        steps.into_inner(),
        [
            (WriteStage::Preparing, 0, Some("explode_11".to_string())),
            (WriteStage::Preparing, 1, Some("menuLoop".to_string())),
            (WriteStage::BackingUp, 2, None),
            (WriteStage::Writing, 2, None),
        ]
    );
    // Nothing but the two sounds, and no folder left behind.
    let names: Vec<_> = tree_bytes(&pack).into_keys().collect();
    assert_eq!(names.len(), 3, "{names:?}");
}

#[test]
fn a_library_pack_is_backed_up_as_the_settings_say() {
    let library = TestLibrary::new("audio-backup");
    let pack = library.add_pack("Pack", "tester.pack");
    fs::write(pack.join("menuLoop.mp3"), b"old").expect("old sound");
    let before = tree_bytes(&pack);
    let source = add_file(
        library.base(),
        "in.mp3",
        &mp3_of(&tone(440.0, -14.0, 0.5, 44_100, 2)),
    );

    let changes = vec![replace(&pack, "menuLoop", &source, plain(OFF))];
    let report = write(&library, &pack, changes).expect("write");
    assert!(report.backed_up);
    let saved = previous_pack_version(&pack, &library.layout).expect("backup");
    assert_eq!(saved.operation, OperationKind::Audio);
    restore_previous_pack_version(pack.to_str().expect("path"), &library.layout).expect("restore");
    assert_eq!(tree_bytes(&pack), before);

    // Off in the settings.
    let changes = vec![replace(&pack, "menuLoop", &source, plain(OFF))];
    let off = write_with(
        &library,
        &pack,
        changes,
        false,
        &AtomicBool::new(false),
        &|_| {},
    );
    assert!(!off.expect("write").backed_up);
    assert!(previous_pack_version(&pack, &library.layout).is_none());

    // A folder outside the library has no backups.
    let other = library.base().join("My pack");
    add_file(&other, "pack.json", b"{}");
    let changes = vec![replace(&other, "menuLoop", &source, plain(OFF))];
    let report = write(&library, &other, changes).expect("write");
    assert!(!report.backed_up && other.join("menuLoop.mp3").exists());
}

#[test]
fn a_file_that_fits_is_copied_and_one_that_is_there_already_stays() {
    let library = TestLibrary::new("audio-copy");
    let pack = library.add_pack("Pack", "tester.pack");
    let bytes = ogg_of(&tone(1000.0, -14.0, 0.5, 44_100, 2));
    let source = add_file(library.base(), "in.ogg", &bytes);
    let first = vec![replace(&pack, "explode_11", &source, plain(to_lufs(-14.0)))];
    let report = write(&library, &pack, first).expect("write");
    assert_eq!(report.sounds[0].outcome, Outcome::Copied);
    assert_eq!(fs::read(pack.join("explode_11.ogg")).expect("sound"), bytes);

    // The batch normalizes the pack's own files. One that is right is not encoded again, and a
    // write that changes nothing makes no backup.
    let _ = fs::remove_dir_all(library.layout.root.join("pack-backups"));
    let own = pack.join("explode_11.ogg");
    let second = vec![replace(&pack, "explode_11", &own, plain(to_lufs(-14.0)))];
    let report = write(&library, &pack, second).expect("write");
    assert_eq!(report.sounds[0].outcome, Outcome::Unchanged);
    assert!(!report.backed_up);
    assert!(previous_pack_version(&pack, &library.layout).is_none());
}

#[test]
fn a_sound_of_the_pack_can_be_edited_in_place() {
    let library = TestLibrary::new("audio-in-place");
    let pack = library.add_pack("Pack", "tester.pack");
    let own = pack.join("explode_11.ogg");
    fs::write(&own, ogg_of(&tone(440.0, -14.0, 1.0, 44_100, 2))).expect("sound");
    let recipe = Recipe {
        edits: vec![Edit::Trim {
            start: 0,
            end: 22_050,
        }],
        normalize: OFF,
    };
    let changes = vec![replace(&pack, "explode_11", &own, recipe)];
    write(&library, &pack, changes).expect("write");
    assert_eq!(decode_file(&own).expect("decode").0.frames(), 22_050);
}

#[test]
fn removing_a_replacement_takes_only_that_file_away() {
    let library = TestLibrary::new("audio-remove");
    let pack = library.add_pack("Pack", "tester.pack");
    fs::write(pack.join("menuloop.mp3"), b"old").expect("sound");
    fs::write(pack.join("explode_11.ogg"), b"other").expect("sound");
    let changes = vec![remove(&pack, "menuLoop")];
    let report = write(&library, &pack, changes).expect("write");
    assert_eq!(report.sounds[0].outcome, Outcome::Removed);
    assert!(report.backed_up);
    assert!(!pack.join("menuloop.mp3").exists());
    assert!(pack.join("explode_11.ogg").exists());
}

#[test]
fn a_name_in_wrong_letter_case_is_replaced_by_the_right_one() {
    let library = TestLibrary::new("audio-case");
    let pack = library.add_pack("Pack", "tester.pack");
    let bytes = mp3_of(&tone(440.0, -14.0, 0.5, 44_100, 2));
    let own = add_file(&pack, "menuloop.mp3", &bytes);
    // The same bytes, but not the same name: this is a change.
    let changes = vec![replace(&pack, "menuLoop", &own, plain(OFF))];
    let report = write(&library, &pack, changes).expect("write");
    assert_eq!(report.sounds[0].outcome, Outcome::Copied);
    let names: Vec<_> = tree_bytes(&pack).into_keys().collect();
    assert_eq!(names, [Path::new("menuLoop.mp3"), Path::new("pack.json")]);
}

#[test]
fn nothing_is_written_when_the_pack_is_not_as_the_user_saw_it() {
    let library = TestLibrary::new("audio-stale");
    let pack = library.add_pack("Pack", "tester.pack");
    let source = add_file(
        library.base(),
        "in.mp3",
        &mp3_of(&tone(440.0, -14.0, 0.3, 44_100, 1)),
    );
    let change = replace(&pack, "menuLoop", &source, plain(OFF));
    fs::write(pack.join("menuLoop.mp3"), b"someone else's").expect("sound");
    let before = tree_bytes(&pack);
    let err = write(&library, &pack, vec![change]).expect_err("stale");
    assert!(err.to_string().contains("menuLoop.mp3"), "{err}");
    assert_eq!(tree_bytes(&pack), before);
    assert!(previous_pack_version(&pack, &library.layout).is_none());
}

#[test]
fn a_write_that_fails_halfway_puts_everything_back() {
    let library = TestLibrary::new("audio-rollback");
    let pack = library.add_pack("Pack", "tester.pack");
    fs::write(pack.join("menuLoop.mp3"), b"old").expect("sound");
    // Something that is not a file is in the way of the second sound.
    fs::create_dir(pack.join("explode_11.ogg")).expect("folder");
    let before = tree_bytes(&pack);
    let source = add_file(
        library.base(),
        "in.mp3",
        &mp3_of(&tone(440.0, -14.0, 0.3, 44_100, 1)),
    );
    let changes = vec![
        replace(&pack, "menuLoop", &source, plain(OFF)),
        replace(&pack, "explode_11", &source, plain(OFF)),
    ];
    let err = write(&library, &pack, changes).expect_err("blocked");
    assert!(err.to_string().contains("explode_11.ogg"), "{err}");
    assert_eq!(tree_bytes(&pack), before);
}

#[test]
fn a_bad_source_or_a_cancel_leaves_the_pack_alone() {
    let library = TestLibrary::new("audio-cancel");
    let pack = library.add_pack("Pack", "tester.pack");
    fs::write(pack.join("menuLoop.mp3"), b"old").expect("sound");
    let before = tree_bytes(&pack);
    let good = add_file(
        library.base(),
        "in.mp3",
        &mp3_of(&tone(440.0, -14.0, 0.3, 44_100, 1)),
    );
    let bad = add_file(library.base(), "bad.mp3", b"no sound");
    let changes = vec![
        replace(&pack, "menuLoop", &good, plain(OFF)),
        replace(&pack, "explode_11", &bad, plain(OFF)),
    ];
    assert!(write(&library, &pack, changes).is_err());
    assert_eq!(tree_bytes(&pack), before);

    let cancel = AtomicBool::new(false);
    let changes = vec![
        replace(&pack, "menuLoop", &good, plain(OFF)),
        replace(&pack, "explode_11", &good, plain(OFF)),
    ];
    // Pressed while the first sound is prepared.
    let result = write_with(&library, &pack, changes, true, &cancel, &|_| {
        cancel.store(true, Ordering::Release);
    });
    assert_eq!(result.expect_err("cancelled"), AppError::Cancelled);
    assert_eq!(tree_bytes(&pack), before);
    assert!(previous_pack_version(&pack, &library.layout).is_none());
}

#[test]
fn only_sounds_of_the_game_are_written_and_never_into_the_game() {
    let library = TestLibrary::new("audio-names");
    let pack = library.add_pack("Pack", "tester.pack");
    let source = add_file(
        library.base(),
        "in.mp3",
        &mp3_of(&tone(440.0, -14.0, 0.3, 44_100, 1)),
    );
    for name in ["../menuLoop", "menuLoop.mp3", "", "pack"] {
        let changes = vec![Change {
            slot: name.to_string(),
            seen: None,
            action: Action::Remove,
        }];
        assert!(write(&library, &pack, changes).is_err(), "{name}");
    }
    let twice = vec![
        replace(&pack, "menuLoop", &source, plain(OFF)),
        remove(&pack, "menuLoop"),
    ];
    assert!(write(&library, &pack, twice).is_err());
    assert!(write(&library, &pack, Vec::new()).is_err());

    // The game's own folder, and the Geometry Dash folder that holds it.
    fs::write(library.layout.resources.join("menuLoop.mp3"), b"vanilla").expect("vanilla");
    for folder in [&library.layout.resources, &library.layout.geometry_dash_dir] {
        let changes = vec![remove(folder, "menuLoop")];
        let err = write(&library, folder, changes).expect_err("the game");
        assert!(err.to_string().contains("own Resources folder"), "{err}");
    }
    assert!(library.layout.resources.join("menuLoop.mp3").exists());
}

#[cfg(unix)]
#[test]
fn a_link_in_the_pack_is_not_written_through() {
    let library = TestLibrary::new("audio-link");
    let pack = library.add_pack("Pack", "tester.pack");
    let outside = add_file(library.base(), "outside.mp3", b"precious");
    std::os::unix::fs::symlink(&outside, pack.join("menuLoop.mp3")).expect("link");
    let source = add_file(
        library.base(),
        "in.mp3",
        &mp3_of(&tone(440.0, -14.0, 0.3, 44_100, 1)),
    );
    for backup in [true, false] {
        let changes = vec![replace(&pack, "menuLoop", &source, plain(OFF))];
        let result = write_with(
            &library,
            &pack,
            changes,
            backup,
            &AtomicBool::new(false),
            &|_| {},
        );
        assert!(result.expect_err("link").to_string().contains("link"));
    }
    assert_eq!(fs::read(&outside).expect("outside"), b"precious");
}

#[test]
fn one_write_at_a_time_and_a_new_one_is_not_cancelled() {
    let session = AudioSession::default();
    let first = session.begin_write().expect("first");
    assert!(session.begin_write().is_err());
    session.cancel_write();
    assert!(first.cancel().load(Ordering::Acquire));
    drop(first);
    let second = session.begin_write().expect("second");
    assert!(!second.cancel().load(Ordering::Acquire));
}
