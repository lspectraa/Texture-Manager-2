//! A run from a session to the files in a folder, and the generated fonts beside the game's own.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

use super::build::tests::no_patterns;
use super::config::FontConfig;
use super::face::tests::any_font;
use super::fnt::reader::read;
use super::fnt::FntFile;
use super::generate::*;
use super::presets::starting_entry;
use super::slots::{all_slots, DEFAULT_SLOTS};
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::menu_maker::test_support::{snapshot, TempDir};
use crate::core::menu_maker::Quality;

static NOT_CANCELLED: AtomicBool = AtomicBool::new(false);

/// The three main fonts in a font of this computer, small so a test is quick. `None` when
/// the computer has no font.
fn session() -> Option<FontConfig> {
    let font = any_font()?;
    let fonts = DEFAULT_SLOTS
        .iter()
        .map(|slot| {
            let mut entry = starting_entry(slot, font.clone());
            entry.size /= 2;
            entry
        })
        .collect();
    Some(FontConfig::new(fonts))
}

fn env<'a>(
    root: &'a Path,
    layout: Option<&'a GameFilesLayout>,
    cancel: &'a AtomicBool,
) -> GenerateEnv<'a> {
    GenerateEnv {
        game_files_root: root,
        layout,
        cancel,
    }
}

fn request(config: &FontConfig, output_dir: Option<&Path>) -> GenerateRequest {
    GenerateRequest {
        config: config.clone(),
        output_dir: output_dir.map(|dir| dir.to_string_lossy().to_string()),
        name: Some("Neon Harbor".to_string()),
    }
}

fn names_in(dir: &Path) -> BTreeSet<String> {
    fs::read_dir(dir)
        .expect("the folder")
        .map(|entry| {
            entry
                .expect("entry")
                .file_name()
                .to_string_lossy()
                .to_string()
        })
        .collect()
}

fn run(root: &Path, config: &FontConfig, out: Option<&Path>) -> Result<GenerateReport, AppError> {
    generate(
        &env(root, None, &NOT_CANCELLED),
        &request(config, out),
        &|_| {},
    )
}

const EIGHTEEN: [&str; 18] = [
    "bigFont.fnt",
    "bigFont.png",
    "bigFont-hd.fnt",
    "bigFont-hd.png",
    "bigFont-uhd.fnt",
    "bigFont-uhd.png",
    "goldFont.fnt",
    "goldFont.png",
    "goldFont-hd.fnt",
    "goldFont-hd.png",
    "goldFont-uhd.fnt",
    "goldFont-uhd.png",
    "chatFont.fnt",
    "chatFont.png",
    "chatFont-hd.fnt",
    "chatFont-hd.png",
    "chatFont-uhd.fnt",
    "chatFont-uhd.png",
];

#[test]
fn a_new_session_writes_exactly_the_eighteen_files_of_the_three_main_fonts() {
    let Some(config) = session() else { return };
    assert_eq!(planned_files(&config), EIGHTEEN);
    let dir = TempDir::new("font-generate");
    let (root, out) = (dir.path().join("game-files"), dir.path().join("My Fonts"));
    let progress: Mutex<Vec<GenerateProgress>> = Mutex::new(Vec::new());
    let report = generate(
        &env(&root, None, &NOT_CANCELLED),
        &request(&config, Some(&out)),
        &|step| progress.lock().expect("lock").push(step),
    )
    .expect("generated");
    assert_eq!(report.files, EIGHTEEN);
    assert_eq!(report.output_dir, out.to_string_lossy());
    assert_eq!(report.record_file, "font-maker-provenance.json");
    let mut expected: BTreeSet<String> = EIGHTEEN.iter().map(|name| name.to_string()).collect();
    expected.insert(RECORD_FILE.to_string());
    assert_eq!(
        names_in(&out),
        expected,
        "nothing else: no level font, no hidden folder"
    );

    // Each font file names the page beside it, and the page is the size it says.
    for font in &report.fonts {
        assert_eq!(font.pages.len(), 3);
        for page in &font.pages {
            let stem = format!("{}{}", font.slot, page.quality.suffix());
            let fnt = read(&fs::read_to_string(out.join(format!("{stem}.fnt"))).expect("fnt"))
                .expect("read");
            assert_eq!(fnt.page_file, format!("{stem}.png"));
            let png = image::open(out.join(&fnt.page_file))
                .expect("png")
                .to_rgba8();
            assert_eq!(png.dimensions(), (fnt.scale_w, fnt.scale_h));
            assert_eq!(
                (page.width, page.height, page.size),
                (fnt.scale_w, fnt.scale_h, fnt.size)
            );
            assert_eq!(fnt.chars.len(), font.characters);
            assert_eq!(fnt.kernings.len(), page.kerning_pairs);
        }
        let sizes: Vec<i32> = font.pages.iter().map(|page| page.size).collect();
        assert_eq!(
            sizes[1],
            sizes[2] / 2,
            "{}: lowest quality first",
            font.slot
        );
    }
    let slots: Vec<&str> = report.fonts.iter().map(|font| font.slot.as_str()).collect();
    assert_eq!(slots, DEFAULT_SLOTS);

    // One step for each font file, counted up to the end.
    let progress = progress.into_inner().expect("lock");
    assert_eq!(progress.len(), 9);
    assert_eq!(
        progress.last().map(|step| (step.done, step.total)),
        Some((9, 9))
    );
    assert_eq!(progress[0].file, "bigFont-uhd.fnt", "the largest first");

    // The record lists every file with its hash, and says whose fonts they are.
    let record: serde_json::Value =
        serde_json::from_slice(&fs::read(out.join(RECORD_FILE)).expect("record")).expect("json");
    assert_eq!(record["project"]["id"], config.id.as_str());
    assert_eq!(record["files"].as_object().expect("files").len(), 18);
    assert!(record["files"]["goldFont-hd.png"]
        .as_str()
        .expect("hash")
        .starts_with("sha256:"));
    assert_eq!(record["fonts"][1]["slot"], "goldFont");
    assert!(record["note"].as_str().expect("note").contains("license"));
}

#[test]
fn a_level_font_is_written_only_when_it_is_in_the_session() {
    let Some(mut config) = session() else { return };
    let font = any_font().expect("a font");
    let mut level = starting_entry("gjFont07", font);
    level.size = 40;
    config.fonts.push(level);
    let dir = TempDir::new("font-generate-level");
    let out = dir.path().join("out");
    let report = run(&dir.path().join("root"), &config, Some(&out)).expect("generated");
    assert_eq!(report.files.len(), 24);
    assert_eq!(
        &report.files[18..],
        [
            "gjFont07.fnt",
            "gjFont07.png",
            "gjFont07-hd.fnt",
            "gjFont07-hd.png",
            "gjFont07-uhd.fnt",
            "gjFont07-uhd.png",
        ]
    );
    let written = names_in(&out);
    assert_eq!(written.len(), 25);
    for slot in all_slots() {
        let in_session = config.font(&slot).is_some();
        for quality in Quality::ALL {
            let name = format!("{slot}{}.fnt", quality.suffix());
            assert_eq!(written.contains(&name), in_session, "{name}");
        }
    }
    // One font alone is a session too: six files.
    config.fonts.truncate(1);
    let alone = dir.path().join("alone");
    let report = run(&dir.path().join("root"), &config, Some(&alone)).expect("generated");
    assert_eq!(report.files.len(), 6);
    assert_eq!(names_in(&alone).len(), 7);
}

#[test]
fn without_a_folder_the_fonts_go_to_a_new_one_of_the_apps_own() {
    let Some(mut config) = session() else { return };
    config.fonts.truncate(1);
    let dir = TempDir::new("font-generate-default");
    let root = dir.path().join("game-files");
    let first = run(&root, &config, None).expect("generated");
    let second = run(&root, &config, None).expect("generated");
    assert_ne!(
        first.output_dir, second.output_dir,
        "each run gets a folder of its own"
    );
    for report in [&first, &second] {
        let out = PathBuf::from(&report.output_dir);
        assert_eq!(
            out.parent(),
            Some(root.join("font-maker").join("output").as_path())
        );
        let name = out.file_name().expect("name").to_string_lossy().to_string();
        assert!(name.starts_with("neon-harbor-2"), "{name}");
        assert_eq!(names_in(&out).len(), 7);
    }
    // A session without a name is "fonts".
    let unnamed = GenerateRequest {
        config: config.clone(),
        output_dir: None,
        name: None,
    };
    let report = generate(&env(&root, None, &NOT_CANCELLED), &unnamed, &|_| {}).expect("generated");
    let name = PathBuf::from(&report.output_dir)
        .file_name()
        .expect("name")
        .to_string_lossy()
        .to_string();
    assert!(name.starts_with("fonts-2"), "{name}");
}

#[test]
fn a_session_replaces_its_own_earlier_fonts_and_nothing_else() {
    let Some(mut config) = session() else { return };
    config.fonts.truncate(2);
    let dir = TempDir::new("font-generate-again");
    let (root, out) = (dir.path().join("root"), dir.path().join("out"));
    run(&root, &config, Some(&out)).expect("generated");
    let before = snapshot(&out);

    // Generated again with another size, the files are the new ones.
    config.fonts[0].size += 12;
    run(&root, &config, Some(&out)).expect("generated again");
    let after = snapshot(&out);
    assert_eq!(after.len(), before.len());
    assert_ne!(
        after[&out.join("bigFont-uhd.png")],
        before[&out.join("bigFont-uhd.png")]
    );
    assert_eq!(
        after[&out.join("goldFont-uhd.png")],
        before[&out.join("goldFont-uhd.png")]
    );
    // With one font fewer, that font's files are taken away with the rest of the earlier run.
    config.fonts.truncate(1);
    run(&root, &config, Some(&out)).expect("generated a third time");
    assert_eq!(names_in(&out).len(), 7);
    assert!(!out.join("goldFont.fnt").exists());

    // Another session does not write over this one's fonts.
    let other = FontConfig::new(config.fonts.clone());
    let kept = snapshot(&out);
    let refused = run(&root, &other, Some(&out))
        .expect_err("refused")
        .to_string();
    assert!(refused.contains("already has files in it"), "{refused}");
    assert_eq!(snapshot(&out), kept);

    // A font the user changed by hand is not written over either.
    fs::write(out.join("bigFont.fnt"), "mine now").expect("changed");
    let refused = run(&root, &config, Some(&out))
        .expect_err("refused")
        .to_string();
    assert!(refused.contains("added or changed"), "{refused}");
    assert_eq!(
        fs::read_to_string(out.join("bigFont.fnt")).expect("file"),
        "mine now"
    );

    // Nor a folder with anything else in it.
    let photos = dir.path().join("photos");
    fs::create_dir_all(&photos).expect("folder");
    fs::write(photos.join("bigFont.png"), "a photo").expect("file");
    let refused = run(&root, &config, Some(&photos))
        .expect_err("refused")
        .to_string();
    assert!(refused.contains("already has files in it"), "{refused}");
    assert_eq!(names_in(&photos).len(), 1);
}

#[test]
fn nothing_is_ever_written_into_the_game_or_the_apps_own_folders() {
    let Some(mut config) = session() else { return };
    config.fonts.truncate(1);
    let dir = TempDir::new("font-generate-game");
    let root = dir.path().join("TextureManager2").join("game-files");
    let game = dir.path().join("Geometry Dash");
    fs::create_dir_all(game.join("Resources")).expect("game");
    fs::create_dir_all(root.join("menu-maker").join("library")).expect("library");
    fs::create_dir_all(root.join("font-maker")).expect("own");
    let layout = GameFilesLayout {
        root: root.clone(),
        geometry_dash_dir: game.clone(),
        resources: game.join("Resources"),
        geode_resources: game.join("geode").join("resources"),
        geode_unzipped: game.join("geode").join("unzipped"),
        current_split: root.join("split"),
        legacy: root.join("legacy"),
    };
    let before = snapshot(dir.path());
    for refused_dir in [
        game.clone(),
        game.join("Resources"),
        game.join("Resources").join("fonts"),
        game.join("new folder"),
        dir.path().to_path_buf(),
        root.clone(),
        root.parent().expect("parent").to_path_buf(),
        root.join("font-maker"),
        root.join("menu-maker"),
        root.join("menu-maker").join("library").join("fonts"),
    ] {
        let refused = generate(
            &env(&root, Some(&layout), &NOT_CANCELLED),
            &request(&config, Some(&refused_dir)),
            &|_| {},
        )
        .expect_err("refused")
        .to_string();
        assert!(
            refused.contains(PROTECTED_MESSAGE),
            "{}: {refused}",
            refused_dir.display()
        );
    }
    assert!(!game.join("Resources").join("fonts").exists() && !game.join("new folder").exists());
    assert_eq!(
        snapshot(dir.path()),
        before,
        "not a file was made or changed"
    );
    // A path that is not a full one is refused too.
    let relative = GenerateRequest {
        config: config.clone(),
        output_dir: Some("fonts".to_string()),
        name: None,
    };
    assert!(generate(
        &env(&root, Some(&layout), &NOT_CANCELLED),
        &relative,
        &|_| {}
    )
    .is_err());
    // Beside the game and in the app's output folder it works.
    for fine in [
        dir.path().join("pack"),
        root.join("font-maker").join("output").join("mine"),
    ] {
        generate(
            &env(&root, Some(&layout), &NOT_CANCELLED),
            &request(&config, Some(&fine)),
            &|_| {},
        )
        .expect("generated");
        assert_eq!(names_in(&fine).len(), 7);
    }
}

#[test]
fn a_run_that_cannot_finish_leaves_the_folder_as_it_was() {
    let Some(mut config) = session() else { return };
    config.fonts.truncate(2);
    let dir = TempDir::new("font-generate-stop");
    let (root, out) = (dir.path().join("root"), dir.path().join("out"));
    // Stopped by the user.
    let cancelled = AtomicBool::new(true);
    let stopped = generate(
        &env(&root, None, &cancelled),
        &request(&config, Some(&out)),
        &|_| {},
    );
    assert!(matches!(stopped, Err(AppError::Cancelled)));
    assert!(
        !out.exists() || names_in(&out).is_empty(),
        "nothing of the run stays"
    );

    // A font of the session is not installed: said before anything is written, with its name.
    config.fonts[1].font.family = "No Such Font 12345".to_string();
    let refused = run(&root, &config, Some(&out))
        .expect_err("refused")
        .to_string();
    assert!(
        refused.contains("not installed") && refused.contains("No Such Font 12345"),
        "{refused}"
    );
    assert!(!out.exists() || names_in(&out).is_empty());

    // A session that is not valid.
    config.fonts[1].slot = "gjFont77".to_string();
    assert!(run(&root, &config, Some(&out)).is_err());

    // A good run into a folder that has an earlier one: stopped, the earlier files stay.
    let Some(mut config) = session() else { return };
    config.fonts.truncate(1);
    run(&root, &config, Some(&out)).expect("generated");
    let before = snapshot(&out);
    config.fonts[0].size += 10;
    let stopped = generate(
        &env(&root, None, &cancelled),
        &request(&config, Some(&out)),
        &|_| {},
    );
    assert!(matches!(stopped, Err(AppError::Cancelled)));
    assert_eq!(snapshot(&out), before);
}

/// The game's own fonts, when `TM2_GD_VANILLA_FONTS` names the folder they are in. They are
/// only ever read. Without the variable, or without the fonts in the folder, the tests that
/// compare with them return at once.
fn vanilla_dir() -> Option<PathBuf> {
    let dir = PathBuf::from(std::env::var_os("TM2_GD_VANILLA_FONTS")?);
    let found = dir.join("bigFont-uhd.fnt").is_file();
    if !found {
        eprintln!("TM2_GD_VANILLA_FONTS has no bigFont-uhd.fnt: the comparison is skipped");
    }
    found.then_some(dir)
}

fn vanilla(dir: &Path, slot: &str, quality: Quality) -> FntFile {
    let stem = format!("{slot}{}", quality.suffix());
    // The game's files have two spellings of one line, which the game reads the same.
    let text = fs::read_to_string(dir.join(format!("{stem}.fnt")))
        .expect("the game's file")
        .replace("page=0  chnl=0  letter", "page=0 chnl=0 letter");
    read(&text).unwrap_or_else(|flaw| panic!("{stem}: {flaw}"))
}

/// The presets beside the game's own fonts: the numbers that do not depend on the font are the
/// same, and those that do are near. The differences are printed, for the report of a run.
#[test]
fn the_presets_come_close_to_the_games_own_fonts() {
    let Some(dir) = vanilla_dir() else { return };
    let Some(font) = any_font() else { return };
    let mut lines = vec![format!("font used: {}", font.family)];
    for slot in DEFAULT_SLOTS {
        let entry = starting_entry(slot, font.clone());
        let prepared = super::build::prepare(&entry, &no_patterns()).expect("prepared");
        for quality in Quality::ALL {
            let ours = prepared.build(quality, &NOT_CANCELLED).expect("built").fnt;
            let theirs = vanilla(&dir, slot, quality);
            let width_of = |fnt: &FntFile, id: u32| fnt.char(id).map_or(0, |entry| entry.xadvance);
            let height_of =
                |fnt: &FntFile, id: u32| fnt.char(id).map_or(0, |entry| entry.height as i32);
            lines.push(format!(
                "{slot} {quality:?}: size {}/{} lineHeight {}/{} base {}/{} page {}x{}/{}x{} chars {}/{} kernings {}/{} H advance {}/{} H height {}/{} space {}/{} (generated/game)",
                ours.size, theirs.size,
                ours.line_height, theirs.line_height,
                ours.base, theirs.base,
                ours.scale_w, ours.scale_h, theirs.scale_w, theirs.scale_h,
                ours.chars.len(), theirs.chars.len(),
                ours.kernings.len(), theirs.kernings.len(),
                width_of(&ours, 72), width_of(&theirs, 72),
                height_of(&ours, 72), height_of(&theirs, 72),
                width_of(&ours, 32), width_of(&theirs, 32),
            ));
            // The same whatever the font is.
            assert_eq!(ours.size, theirs.size, "{slot} {quality:?}: size");
            // The game's own lines are not the same share of the size at every quality: at SD
            // and HD they are a little higher than a quarter and a half of the UHD line. The
            // tool's are exactly that, so UHD is the game's and the others are up to a seventh lower.
            let line = ours.line_height as f32 / theirs.line_height as f32;
            match quality {
                Quality::Uhd => {
                    assert_eq!(ours.line_height, theirs.line_height, "{slot}: lineHeight")
                }
                _ => assert!(
                    (0.85..=1.0).contains(&line),
                    "{slot} {quality:?}: lineHeight {line}"
                ),
            }
            // The characters: the game's, less those this computer's font does not have.
            let ours_ids: BTreeSet<u32> = ours.chars.iter().map(|entry| entry.id).collect();
            let theirs_ids: BTreeSet<u32> = theirs.chars.iter().map(|entry| entry.id).collect();
            let missing: BTreeSet<u32> =
                prepared.shapes.missing.iter().map(|c| *c as u32).collect();
            assert!(
                ours_ids.is_subset(&theirs_ids),
                "{slot} {quality:?}: no character the game lacks"
            );
            let lacking: BTreeSet<u32> = theirs_ids.difference(&ours_ids).copied().collect();
            assert_eq!(
                lacking, missing,
                "{slot} {quality:?}: all of the game's characters but the missing"
            );
            // The entries that are only a width are the game's at UHD, and like the line within
            // a seventh of them at the other qualities.
            for id in [30, 127] {
                if let Some(theirs) = theirs.char(id) {
                    let ours = ours.char(id).expect("the entry");
                    let near = |ours: i32, theirs: i32| match quality {
                        Quality::Uhd => (ours - theirs).abs() <= 1,
                        _ => (ours - theirs).abs() as f32 <= theirs as f32 * 0.15 + 1.0,
                    };
                    assert!(
                        near(ours.xadvance, theirs.xadvance),
                        "{slot} {quality:?} {id}"
                    );
                    // Where an entry without a picture is does not show. It is about the
                    // middle of its width and of the line, as the game's is.
                    assert!(
                        near(ours.xoffset, theirs.xoffset),
                        "{slot} {quality:?} {id}"
                    );
                    assert!(
                        (ours.yoffset - theirs.yoffset).abs() <= 4,
                        "{slot} {quality:?} {id}"
                    );
                }
            }
            // The order of the game's file.
            let order = |fnt: &FntFile| -> Vec<u32> {
                fnt.chars
                    .iter()
                    .map(|entry| entry.id)
                    .filter(|id| ours_ids.contains(id))
                    .collect()
            };
            assert_eq!(
                order(&ours),
                order(&theirs),
                "{slot} {quality:?}: the order of the characters"
            );
            // What depends on the font is near: a capital is within a third of the game's
            // height, and the page is no more than twice as large or as small on each side.
            let (h, their_h) = (height_of(&ours, 72) as f32, height_of(&theirs, 72) as f32);
            assert!(
                (h / their_h - 1.0).abs() < 0.34,
                "{slot} {quality:?}: an H is {h} for {their_h}"
            );
            assert!(
                ours.scale_w <= theirs.scale_w * 2 && ours.scale_w * 2 >= theirs.scale_w,
                "{slot} {quality:?}"
            );
        }
    }
    let report = lines.join("\n");
    eprintln!("{report}");
    if let Some(out) = std::env::var_os("TM2_FONT_MAKER_COMPARISON") {
        fs::write(out, report).expect("the comparison");
    }
}

/// Writes what the engine makes of a new session, for a person to look at. Nothing is written
/// unless `TM2_FONT_MAKER_SAMPLES_DIR` names a folder: then the fonts of a new session go into
/// `fonts` in it as a run writes them, and each font's sample text at UHD beside them.
/// `TM2_FONT_MAKER_SAMPLE_FONT` names the family all of them are set in; without it each slot
/// has the font a new session gives it.
///
/// ```text
/// TM2_FONT_MAKER_SAMPLES_DIR=/some/folder cargo test --lib font_maker::generate_tests::samples
/// ```
#[test]
fn samples_of_a_new_session_are_written_where_asked() {
    let Some(out) = std::env::var_os("TM2_FONT_MAKER_SAMPLES_DIR").map(PathBuf::from) else {
        return;
    };
    let list = super::face::font_list();
    let Some(mut config) = super::presets::new_session(list) else {
        eprintln!("no font is installed on this computer: no samples");
        return;
    };
    if let Some(family) = std::env::var_os("TM2_FONT_MAKER_SAMPLE_FONT") {
        let family = family.to_string_lossy().to_string();
        assert!(list.is_installed(&family), "{family} is not installed");
        for font in &mut config.fonts {
            font.font.family = family.clone();
        }
    }
    let root = TempDir::new("font-samples");
    let fonts = out.join("fonts");
    let report = run(root.path(), &config, Some(&fonts)).expect("generated");
    assert_eq!(report.files, EIGHTEEN);
    for entry in &config.fonts {
        let prepared = super::build::prepare(entry, &no_patterns()).expect("prepared");
        let sample = prepared
            .sample(Quality::Uhd, &entry.sample_text, &NOT_CANCELLED)
            .expect("sample");
        let png = crate::core::image_io::encode_rgba_png(&sample).expect("png");
        fs::write(out.join(format!("{}-sample-uhd.png", entry.slot)), png).expect("written");
        eprintln!(
            "{}: {} {}",
            entry.slot, prepared.face.family, prepared.face.weight
        );
    }
}

/// The reader of the tests takes every one of the game's own font files, so what it checks of
/// a generated file is what the game's files do.
#[test]
fn the_games_own_font_files_are_read_by_the_reader_of_the_tests() {
    let Some(dir) = vanilla_dir() else { return };
    let mut read_files = 0;
    for slot in all_slots() {
        for quality in Quality::ALL {
            let stem = format!("{slot}{}", quality.suffix());
            let Ok(text) = fs::read_to_string(dir.join(format!("{stem}.fnt"))) else {
                continue;
            };
            // Some of the game's files have no kernings line, which the reader takes. One level
            // font says it has more kerning pairs than it has: the game does not read the count.
            match read(&text.replace("page=0  chnl=0  letter", "page=0 chnl=0 letter")) {
                Ok(fnt) => {
                    assert_eq!(fnt.page_file, format!("{stem}.png"), "{stem}");
                    assert!(fnt.chars.len() >= 60, "{stem}");
                    let own: BTreeSet<u32> = super::slots::vanilla_characters(&slot)
                        .into_iter()
                        .map(|character| character as u32)
                        .chain(
                            super::slots::advance_only(&slot)
                                .iter()
                                .map(|entry| entry.id),
                        )
                        .collect();
                    if quality == Quality::Uhd {
                        let ids: BTreeSet<u32> = fnt.chars.iter().map(|entry| entry.id).collect();
                        assert_eq!(ids, own, "{slot}: the characters the app has for the slot");
                    }
                    read_files += 1;
                }
                Err(flaw) => assert!(
                    slot == "gjFont57" && flaw.contains("kernings count"),
                    "{stem}: {flaw}"
                ),
            }
        }
    }
    assert!(
        read_files >= 150,
        "{read_files} of the game's files were read"
    );
}
