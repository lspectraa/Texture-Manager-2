//! Which folder of a pack the game reads, and what the tool lists.

use std::fs;
use std::path::{Path, PathBuf};

use crate::core::audio::decode::SoundFormat;
use crate::core::audio::pack::{game_folder, scan_pack, PackAudio, UnusedReason};
use crate::core::audio::test_support::*;

fn scan(pack: &Path) -> PackAudio {
    scan_pack(pack.to_str().expect("path")).expect("scan")
}

/// The cases of `findResourcesPath` in Texture Loader's `src/Pack.cpp`.
#[test]
fn the_game_folder_is_the_one_texture_loader_picks() {
    for (files, expected) in [
        (&["pack.json", "Resources/a.plist"][..], ""),
        (&["pack.png", "Resources/a.plist"], ""),
        (&["Resources/a.txt", "icons/a.png"], "Resources"),
        (&["icons/player.png", "other/a.plist"], ""),
        (&["GJ_GameSheet.plist", "other/Resources/a"], ""),
        (&["GJ_button_01.png"], ""),
        (&["sheet-uhd.png"], ""),
        (&["menuLoop.mp3"], ""),
        (&["readme.txt", "b/menuLoop.mp3", "c/menuLoop.mp3"], "b"),
        (
            &["readme.txt", "My pack/Resources/a.plist"],
            "My pack/Resources",
        ),
        (&["photo.png", "a/deep/x/pack.json"], "a/deep/x"),
        (&["readme.txt", "docs/readme.txt"], ""),
    ] {
        let pack = TestFolder::new("game-folder");
        for file in files {
            pack.add(file, b"");
        }
        let found = game_folder(pack.path()).expect("game folder");
        let expected: PathBuf = pack.path().join(expected);
        assert_eq!(
            found,
            expected.components().collect::<PathBuf>(),
            "{files:?}"
        );
    }
}

#[test]
fn every_audio_file_of_the_pack_is_listed() {
    let pack = TestFolder::new("scan");
    let clip = tone(440.0, -12.0, 0.2, 44_100, 1);
    let (mp3, ogg) = (mp3_of(&clip), ogg_of(&clip));
    pack.add("pack.json", b"{}");
    pack.add("menuloop.mp3", &mp3);
    pack.add("explode_11.ogg", &ogg);
    pack.add("quitSound_01.ogg", &mp3);
    pack.add("StereoMadness.mp3", TONE_M4A);
    pack.add("playSound_01.ogg", b"broken");
    pack.add("__BLANKNOISE.ogg", &ogg);
    pack.add("achievement_01.mp3", &mp3);
    pack.add("Death Sounds/explode_11.ogg", &ogg);
    pack.add("extra/song.WAV", &wav_of(&clip));
    pack.add("notes.txt", b"");

    let found = scan(pack.path());
    assert_eq!(found.game_folder, "");
    assert!(!found.incomplete);
    let used: Vec<_> = found
        .replacements
        .iter()
        .map(|used| {
            let format = used.sound.header.as_ref().map(|header| header.format);
            (used.slot, format, used.case_differs, used.format_differs)
        })
        .collect();
    assert_eq!(
        used,
        [
            ("StereoMadness", Some(SoundFormat::M4a), false, true),
            ("explode_11", Some(SoundFormat::Ogg), false, false),
            ("menuLoop", Some(SoundFormat::Mp3), true, false),
            ("playSound_01", None, false, false),
            ("quitSound_01", Some(SoundFormat::Mp3), false, true),
        ]
    );
    let unused: Vec<_> = found
        .unused
        .iter()
        .map(|file| (file.sound.relative.as_str(), file.reason, file.slot))
        .collect();
    assert_eq!(
        unused,
        [
            (
                "Death Sounds/explode_11.ogg",
                UnusedReason::WrongFolder,
                Some("explode_11")
            ),
            ("__BLANKNOISE.ogg", UnusedReason::UnknownName, None),
            (
                "achievement_01.mp3",
                UnusedReason::WrongExtension,
                Some("achievement_01")
            ),
            ("extra/song.WAV", UnusedReason::UnknownName, None),
        ]
    );
}

#[test]
fn a_file_beside_the_resources_folder_is_not_used_by_the_game() {
    let pack = TestFolder::new("beside");
    pack.add("Resources/GJ_GameSheet.plist", b"");
    pack.add("menuLoop.mp3", b"x");
    pack.add("Resources/explode_11.ogg", b"x");
    let found = scan(pack.path());
    assert_eq!(found.game_folder, "Resources");
    assert_eq!(found.replacements[0].slot, "explode_11");
    assert_eq!(found.unused[0].reason, UnusedReason::WrongFolder);
}

#[cfg(unix)]
#[test]
fn links_are_listed_but_not_followed() {
    let outside = TestFolder::new("outside");
    let secret = outside.add("menuLoop.mp3", &mp3_of(&tone(440.0, -12.0, 0.1, 44_100, 1)));
    let pack = TestFolder::new("links");
    pack.add("pack.json", b"{}");
    std::os::unix::fs::symlink(&secret, pack.path().join("menuLoop.mp3")).expect("link");
    std::os::unix::fs::symlink(outside.path(), pack.path().join("folder")).expect("link");
    let found = scan(pack.path());
    assert!(found.replacements.is_empty());
    assert_eq!(found.unused.len(), 1);
    assert_eq!(found.unused[0].reason, UnusedReason::Link);
    assert!(found.unused[0].sound.header.is_none());

    // Texture Loader would follow this one, so writing anywhere else would be wrong too.
    let linked = TestFolder::new("linked-resources");
    std::os::unix::fs::symlink(outside.path(), linked.path().join("Resources")).expect("link");
    assert!(game_folder(linked.path()).is_err());

    // The same below a folder that was unpacked with the pack in it.
    let nested = TestFolder::new("linked-resources-nested");
    nested.add("readme.txt", b"");
    nested.add("My pack/readme.txt", b"");
    let link = nested.path().join("My pack/Resources");
    std::os::unix::fs::symlink(outside.path(), &link).expect("link");
    let err = scan_pack(nested.path().to_str().expect("path")).expect_err("linked");
    assert!(err.to_string().contains("is a link"), "{err}");
    // With a pack.json the game looks in the folder itself, and the link does not matter.
    nested.add("My pack/pack.json", b"{}");
    let found = game_folder(nested.path()).expect("game folder");
    assert_eq!(found, nested.path().join("My pack"));
}

#[cfg(target_os = "linux")]
#[test]
fn the_exact_name_wins_over_one_in_other_letter_case() {
    let pack = TestFolder::new("case");
    pack.add("pack.json", b"{}");
    for name in ["MENULOOP.mp3", "menuLoop.mp3", "menuloop.mp3"] {
        pack.add(name, b"x");
    }
    let found = scan(pack.path());
    assert_eq!(found.replacements.len(), 1);
    assert_eq!(found.replacements[0].sound.stamp.name, "menuLoop.mp3");
    assert!(!found.replacements[0].case_differs);
    assert!(found
        .unused
        .iter()
        .all(|file| file.reason == UnusedReason::Duplicate));
    assert_eq!(found.unused.len(), 2);
}

#[test]
fn a_folder_that_is_not_there_or_not_absolute_is_refused() {
    let pack = TestFolder::new("paths");
    let file = pack.add("menuLoop.mp3", b"x");
    let climbing = pack.path().join("..");
    for path in [
        Path::new("packs"),
        &file,
        &climbing,
        &pack.path().join("gone"),
    ] {
        assert!(scan_pack(path.to_str().expect("path")).is_err(), "{path:?}");
    }
}

/// Reads real packs when they are on this computer. Nothing is written or copied.
#[test]
fn the_test_packs_can_be_read() {
    let Ok(packs) = fs::read_dir("/workspace/tm2-test-packs") else {
        eprintln!("skipped: no test packs here");
        return;
    };
    for pack in packs.flatten().filter(|entry| entry.path().is_dir()) {
        let found = scan(&pack.path());
        assert!(!found.incomplete, "{:?}", pack.path());
        for used in &found.replacements {
            let header = used.sound.header.as_ref();
            assert!(header.is_some(), "{} has no header", used.sound.relative);
        }
    }
}
