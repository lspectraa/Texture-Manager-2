//! The whole way from a pack on disk to a picture, on art made here, and samples for a person to
//! look at.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use image::{Rgba, RgbaImage};
use rayon::prelude::*;
use serde_json::json;

use super::api::{ShowcaseExportRequest, ShowcaseSession};
use super::art::Art;
use super::export::{self, ExportFormat};
use super::layout::{Item, Rect};
use super::names::{IconKind, MenuGroup};
use super::options::{
    BackgroundKind, BackgroundOptions, IconColors, Labels, Preset, Section, ShowcaseOptions,
};
use super::render::{content, lacks_pack_background, layout, render};
use super::scan::{scan, Scan, ScanStage};
use super::synthetic::{frame, quantized, scene, write_font, write_game, write_pack};
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::menu_maker::test_support::{write_sheet, SheetFrame};
use crate::core::menu_maker::Rgb;
use crate::core::pack_test_support::{tree_bytes, TestLibrary};

const PRESETS: [(Preset, &str); 4] = [
    (Preset::FullSheet, "fullSheet"),
    (Preset::Thumbnail, "thumbnail"),
    (Preset::Square, "square"),
    (Preset::Tall, "tall"),
];

fn labels() -> Labels {
    Labels {
        icons: "Icons".into(),
        buttons: "Buttons".into(),
        sprites: "Menu sprites".into(),
        fonts: "Fonts".into(),
        backgrounds: "Backgrounds".into(),
        grounds: "Grounds".into(),
        icon_types: [
            "Cube", "Ship", "Ball", "UFO", "Wave", "Robot", "Spider", "Swing", "Jetpack",
        ]
        .map(String::from)
        .to_vec(),
        watermark: "Made with Texture Manager 2".into(),
    }
}

fn options(preset: Preset) -> ShowcaseOptions {
    ShowcaseOptions {
        preset,
        sections: Section::ALL.to_vec(),
        background: BackgroundOptions {
            kind: BackgroundKind::Gradient,
            color: Rgb([0x1b, 0x1f, 0x33]),
            color_to: Rgb([0x0c, 0x0e, 0x16]),
        },
        icon_colors: IconColors {
            primary: Rgb([0x7d, 0xff, 0x00]),
            secondary: Rgb([0x00, 0xff, 0xff]),
            glow: true,
        },
        title: String::new(),
        byline: String::new(),
        pack_image: true,
        watermark: true,
        labels: labels(),
    }
}

/// The sample pack next to the sample game, read once for all tests.
fn sample_scan() -> &'static (Scan, TestLibrary) {
    static SCAN: OnceLock<(Scan, TestLibrary)> = OnceLock::new();
    SCAN.get_or_init(|| {
        let library = TestLibrary::new("showcase");
        write_game(&library.layout.resources);
        let pack = library.add_pack("Nebula", "tester.nebula");
        write_pack(&pack);
        let found = read(&pack, Some(&library.layout));
        (found, library)
    })
}

fn read(pack: &Path, game: Option<&GameFilesLayout>) -> Scan {
    scan(pack, game, &|| false, &|_| {}).expect("scan")
}

fn titled(preset: Preset) -> ShowcaseOptions {
    ShowcaseOptions {
        title: "Nebula".into(),
        byline: "by tester".into(),
        ..options(preset)
    }
}

fn names(art: &[super::art::MenuArt]) -> Vec<&str> {
    art.iter().map(|menu| menu.name.as_str()).collect()
}

/// A sprite of one color.
fn block(name: &str, side: u32, color: [u8; 4]) -> SheetFrame {
    frame(name, &RgbaImage::from_pixel(side, side, Rgba(color)))
}

// What a scan finds ----------------------------------------------------------------------------

#[test]
fn only_what_differs_from_the_game_is_shown() {
    let (found, _) = sample_scan();
    let summary = &found.summary;
    assert!(summary.compared);
    assert!(summary.unreadable.is_empty(), "{:?}", summary.unreadable);
    // Three of four icons of each type. The fourth looks as in the game.
    assert_eq!(summary.icons.len(), 9);
    for (found, kind) in summary.icons.iter().zip(IconKind::ALL) {
        assert_eq!((found.kind, found.count), (kind, 3));
    }
    // Saved again with fewer colors, which is no change.
    let (buttons, sprites) = (names(&found.art.buttons), names(&found.art.sprites));
    assert_eq!((buttons.len(), sprites.len()), (28, 17));
    for same in [
        "GJ_likeBtn_001.png",
        "GJ_newBtn_001.png",
        "GJ_timeIcon_001.png",
    ] {
        assert!(
            !buttons.contains(&same) && !sprites.contains(&same),
            "{same}"
        );
    }
    assert_eq!(
        buttons[..3],
        [
            "GJ_playBtn_001.png",
            "GJ_garageBtn_001.png",
            "GJ_creatorBtn_001.png"
        ]
    );
    assert_eq!(sprites[0], "difficulty_auto_btn_001.png");
    assert_eq!(summary.fonts, ["bigFont", "goldFont", "chatFont"]);
    assert_eq!((summary.backgrounds, summary.grounds), (5, 3));
    assert_eq!(summary.unchanged, 9 + 3);
    assert_eq!(
        (summary.name.as_str(), summary.author.as_str()),
        ("Nebula", "tester")
    );
    assert!(summary.has_pack_image);
}

#[test]
fn without_the_game_everything_is_shown_and_the_summary_says_so() {
    let library = TestLibrary::new("showcase-alone");
    let pack = library.add_pack("Alone", "a.b");
    write_sheet(
        &pack,
        "GJ_GameSheet03-uhd",
        &[block("GJ_starsIcon_001.png", 30, [255, 0, 0, 255])],
    );
    for game in [None, Some(&library.layout)] {
        let found = read(&pack, game);
        assert!(!found.summary.compared);
        assert_eq!(found.summary.sprites, 1);
        assert_eq!(found.summary.unchanged, 0);
    }
}

#[test]
fn icons_come_from_old_and_new_sheets_and_any_quality() {
    let library = TestLibrary::new("showcase-icons");
    let game = &library.layout.resources;
    let red = [255, 0, 0, 255];
    let cube = |color| {
        vec![
            block("player_01_001.png", 20, color),
            block("player_01_2_001.png", 10, color),
            block("player_01_glow_001.png", 24, [255; 4]),
        ]
    };
    write_sheet(game, "GJ_GameSheet02-hd", &[block("portal_01.png", 9, red)]);
    write_sheet(&game.join("icons"), "player_01-hd", &cube([255; 4]));
    write_sheet(
        &game.join("icons"),
        "player_02-hd",
        &[
            block("player_02_001.png", 20, red),
            block("player_02_glow_001.png", 22, [255; 4]),
        ],
    );

    // An old pack has its icons in the sheet the game has since split.
    let old = library.add_pack("Old", "a.old");
    let mut frames = cube([255; 4]);
    frames.push(block("player_02_001.png", 20, red));
    frames.push(block("player_02_glow_001.png", 22, [0, 0, 0, 255]));
    frames.push(block("ship_07_001.png", 20, red));
    frames.push(block("portal_02_front_001.png", 20, red));
    write_sheet(&old, "GJ_GameSheet02-hd", &frames);
    let found = read(&old, Some(&library.layout));
    let icons: Vec<(IconKind, u32, bool)> = found
        .art
        .icons
        .iter()
        .map(|icon| (icon.id.kind, icon.id.number, icon.only_glow))
        .collect();
    // Cube 1 is the game's. Of cube 2 only the glow differs. The game has no ship 7.
    assert_eq!(
        icons,
        [(IconKind::Cube, 2, true), (IconKind::Ship, 7, false)]
    );
    assert_eq!(found.summary.unchanged, 1);
    // Half the pixels of the high setting are the same size in the picture.
    assert_eq!(found.art.icons[1].side, 40.0);

    let mut options = options(Preset::Square);
    assert_eq!(content(&found.art, &options).icons.len(), 2);
    options.icon_colors.glow = false;
    assert_eq!(content(&found.art, &options).icons.len(), 1);

    // The best quality is read, and an icon is taken from its own sheet first.
    let new = library.add_pack("New", "a.new");
    write_sheet(
        &new,
        "GJ_GameSheet02-uhd",
        &[block("player_01_001.png", 80, red)],
    );
    write_sheet(&new.join("icons"), "player_01-hd", &cube(red));
    write_sheet(
        &new.join("icons"),
        "player_01",
        &[block("player_01_001.png", 10, red)],
    );
    let found = read(&new, Some(&library.layout));
    assert_eq!(found.art.icons.len(), 1);
    assert_eq!(found.art.icons[0].side, 48.0);
}

#[test]
fn what_the_game_never_draws_is_left_out() {
    let library = TestLibrary::new("showcase-extra");
    let game = &library.layout.resources;
    let red = [255, 0, 0, 255];
    write_sheet(
        game,
        "GJ_GameSheet03-uhd",
        &[
            block("GJ_playBtn_001.png", 30, [9, 9, 9, 255]),
            block("GJ_infoBtn_001.png", 30, [9, 9, 9, 255]),
        ],
    );
    let pack = library.add_pack("Extra", "a.extra");
    write_sheet(
        &pack,
        "GJ_GameSheet03-uhd",
        &[
            block("GJ_playBtn_001.png", 30, red),
            block("GJ_goneBtn_001.png", 30, red),
            // Emptied by the creator, but for the rest of a shadow.
            block("GJ_infoBtn_001.png", 30, [0, 0, 0, 20]),
        ],
    );
    // The mod is not installed here, so its art cannot be judged and is shown.
    write_sheet(
        &pack.join("some.mod"),
        "Sheet-uhd",
        &[block("some.mod/button.png", 30, red)],
    );
    scene(1, false)
        .save(pack.join("game_bg_77_001-uhd.png"))
        .expect("background");
    let found = read(&pack, Some(&library.layout));
    assert_eq!(
        names(&found.art.buttons),
        ["GJ_playBtn_001.png", "some.mod/button.png"]
    );
    assert_eq!(found.summary.backgrounds, 0);
    assert!(found
        .art
        .buttons
        .iter()
        .all(|art| art.place.group == MenuGroup::Button));
}

#[test]
fn loose_images_and_a_sheet_without_its_plist_are_read() {
    let library = TestLibrary::new("showcase-loose");
    let game = &library.layout.resources;
    let (red, blue) = ([255, 0, 0, 255], [0, 0, 255, 255]);
    write_sheet(
        game,
        "GJ_GameSheet04-uhd",
        &[
            block("GJ_playBtn_001.png", 30, blue),
            block("GJ_statsBtn_001.png", 20, blue),
        ],
    );
    let solid = |side: u32, color| RgbaImage::from_pixel(side, side, Rgba(color));
    solid(40, blue)
        .save(game.join("GJ_button_01-uhd.png"))
        .expect("image");
    solid(40, blue)
        .save(game.join("GJ_button_02-uhd.png"))
        .expect("image");

    let pack = library.add_pack("Loose", "a.loose");
    solid(40, red)
        .save(pack.join("GJ_button_01-uhd.png"))
        .expect("image");
    solid(40, blue)
        .save(pack.join("GJ_button_02-uhd.png"))
        .expect("image");
    solid(40, red)
        .save(pack.join("holiday.png"))
        .expect("image");
    // The same atlas with one sprite painted over.
    let mut atlas = image::open(game.join("GJ_GameSheet04-uhd.png"))
        .expect("atlas")
        .into_rgba8();
    for y in 0..30 {
        for x in 0..30 {
            atlas.put_pixel(x, y, Rgba(red));
        }
    }
    atlas
        .save(pack.join("GJ_GameSheet04-uhd.png"))
        .expect("atlas");
    let found = read(&pack, Some(&library.layout));
    assert_eq!(
        names(&found.art.buttons),
        ["GJ_playBtn_001.png", "gj_button_01"]
    );
    assert_eq!(found.summary.unchanged, 2);

    // An atlas of another size would be cut in the wrong places.
    solid(64, red)
        .save(pack.join("GJ_GameSheet04-uhd.png"))
        .expect("atlas");
    let found = read(&pack, Some(&library.layout));
    assert_eq!(names(&found.art.buttons), ["gj_button_01"]);
    assert_eq!(found.summary.unreadable, ["GJ_GameSheet04-uhd.png"]);
}

#[test]
fn a_font_without_its_fnt_is_read_with_the_games_and_grounds_have_two_layers() {
    let library = TestLibrary::new("showcase-fonts");
    let game = &library.layout.resources;
    write_sheet(game, "GJ_GameSheet03-uhd", &[block("a.png", 9, [1; 4])]);
    write_font(game, "bigFont-uhd", [255; 3], true, 50.0);
    write_font(game, "goldFont-uhd", [255; 3], true, 50.0);
    let gray =
        |value: u8, alpha: u8| RgbaImage::from_pixel(64, 64, Rgba([value, value, value, alpha]));
    gray(10, 255)
        .save(game.join("groundSquare_01_001-uhd.png"))
        .expect("ground");
    gray(10, 255)
        .save(game.join("groundSquare_01_2_001-uhd.png"))
        .expect("ground");

    let pack = library.add_pack("Fonts", "a.fonts");
    // One font saved again, one in another color.
    for (font, red) in [("bigFont", false), ("goldFont", true)] {
        let mut page = quantized(
            &image::open(game.join(format!("{font}-uhd.png")))
                .expect("page")
                .into_rgba8(),
        );
        if red {
            page.pixels_mut().for_each(|pixel| pixel[1] /= 3);
        }
        page.save(pack.join(format!("{font}-uhd.png")))
            .expect("page");
    }
    gray(200, 255)
        .save(pack.join("groundSquare_01_001-uhd.png"))
        .expect("ground");
    let mut upper = gray(100, 0);
    for y in 0..32 {
        for x in 0..64 {
            upper.put_pixel(x, y, Rgba([100, 100, 100, 255]));
        }
    }
    upper
        .save(pack.join("groundSquare_01_2_001-uhd.png"))
        .expect("ground");
    let found = read(&pack, Some(&library.layout));
    assert_eq!(found.summary.fonts, ["goldFont"]);
    assert!(found.art.fonts[0].can_write("Nebula 2.2"));
    assert_eq!(found.summary.grounds, 1);
    let ground = &found.art.grounds[0].picture.image;
    // Gray, so in the game's blue: the second layer above and the first below.
    assert_eq!(ground.get_pixel(5, 5).0, [0, 40, 100, 255]);
    assert_eq!(ground.get_pixel(5, 50).0, [0, 80, 200, 255]);
}

/// A gray square, as the game has its backgrounds and grounds.
fn save_gray(folder: &Path, name: &str, side: u32, value: u8) {
    RgbaImage::from_pixel(side, side, Rgba([value, value, value, 255]))
        .save(folder.join(name))
        .expect("image");
}

#[test]
fn backgrounds_and_grounds_are_found_in_another_quality_than_the_games() {
    let library = TestLibrary::new("showcase-scene-quality");
    let game = &library.layout.resources;
    write_sheet(game, "GJ_GameSheet03-uhd", &[block("a.png", 9, [1; 4])]);
    save_gray(game, "game_bg_01_001.png", 32, 10);
    save_gray(game, "game_bg_02_001-uhd.png", 128, 10);
    save_gray(game, "groundSquare_01_001-hd.png", 64, 10);

    let pack = library.add_pack("Scenes", "a.scenes");
    save_gray(&pack, "game_bg_01_001-uhd.png", 128, 200);
    // The game's picture at half the size, which is no change.
    save_gray(&pack, "game_bg_02_001-hd.png", 64, 10);
    // The game has no such background in any quality.
    save_gray(&pack, "game_bg_03_001-uhd.png", 128, 200);
    save_gray(&pack, "groundSquare_01_001-uhd.png", 128, 200);
    let found = read(&pack, Some(&library.layout));
    let numbers = |scenes: &[super::art::SceneArt]| -> Vec<u32> {
        scenes.iter().map(|scene| scene.number).collect()
    };
    assert_eq!(numbers(&found.art.backgrounds), [1]);
    assert_eq!(numbers(&found.art.grounds), [1]);
    assert_eq!(found.summary.unchanged, 1);
    assert!(found.summary.unreadable.is_empty());
}

#[test]
fn a_ground_with_one_layer_gets_the_other_from_the_game() {
    let library = TestLibrary::new("showcase-ground-layers");
    let game = &library.layout.resources;
    write_sheet(game, "GJ_GameSheet03-uhd", &[block("a.png", 9, [1; 4])]);
    // A second layer covers the upper half.
    let upper = |folder: &Path, name: &str, side: u32, value: u8| {
        RgbaImage::from_fn(side, side, |_, y| {
            let alpha = if y < side / 2 { 255 } else { 0 };
            Rgba([value, value, value, alpha])
        })
        .save(folder.join(name))
        .expect("image");
    };
    for number in ["08", "09", "10", "11"] {
        save_gray(game, &format!("groundSquare_{number}_001-uhd.png"), 64, 50);
        upper(
            game,
            &format!("groundSquare_{number}_2_001-uhd.png"),
            64,
            250,
        );
    }
    fs::write(game.join("groundSquare_11_001-uhd.png"), b"broken").expect("image");

    let pack = library.add_pack("Grounds", "a.grounds");
    upper(&pack, "groundSquare_08_2_001-uhd.png", 64, 100);
    save_gray(&pack, "groundSquare_09_001-hd.png", 32, 200);
    // As in the game, so there is nothing to show whatever the other layer is.
    upper(&pack, "groundSquare_10_2_001-uhd.png", 64, 250);
    // The pack's layer is shown when the game's file is broken.
    upper(&pack, "groundSquare_11_2_001-uhd.png", 64, 100);
    let found = read(&pack, Some(&library.layout));
    assert_eq!(found.summary.unchanged, 1);
    assert!(found.summary.unreadable.is_empty());
    let grounds: Vec<_> = found
        .art
        .grounds
        .iter()
        .map(|ground| {
            let image = &ground.picture.image;
            let (width, height) = image.dimensions();
            let at = |y: u32| image.get_pixel(width / 2, y)[2];
            (ground.number, (width, height), at(5), at(height - 5))
        })
        .collect();
    assert_eq!(
        grounds,
        [
            (8, (64, 64), 100, 50),
            // At the size of the better one of both.
            (9, (64, 64), 250, 200),
            (11, (64, 32), 100, 100),
        ]
    );
}

#[test]
fn a_font_file_that_makes_no_sense_is_named() {
    let library = TestLibrary::new("showcase-broken-font");
    let pack = library.add_pack("Broken font", "a.font");
    write_font(&pack, "goldFont-uhd", [255, 0, 0], true, 50.0);
    write_font(&pack, "bigFont-uhd", [255, 0, 0], true, 50.0);
    fs::write(pack.join("bigFont-uhd.fnt"), b"\x00\x01 no font").expect("fnt");
    let found = read(&pack, None);
    assert_eq!(found.summary.fonts, ["goldFont"]);
    assert_eq!(found.summary.unreadable, ["bigFont-uhd.fnt"]);
}

#[test]
fn a_font_whose_picture_is_not_there_is_named() {
    let library = TestLibrary::new("showcase-font-page");
    let pack = library.add_pack("No page", "a.page");
    for stem in ["bigFont-uhd", "goldFont-uhd", "chatFont-uhd"] {
        write_font(&pack, stem, [255, 0, 0], true, 50.0);
    }
    let point_to = |stem: &str, page: &str| {
        let fnt = pack.join(format!("{stem}.fnt"));
        let text = fs::read_to_string(&fnt).expect("fnt");
        let other = text.replace(&format!("file=\"{stem}.png\""), &format!("file=\"{page}\""));
        assert_ne!(other, text);
        fs::write(&fnt, other).expect("fnt");
    };
    // One that is missing, one outside of the folder, and a wrong name beside the right picture.
    fs::remove_file(pack.join("bigFont-uhd.png")).expect("page");
    fs::rename(
        pack.join("goldFont-uhd.png"),
        library.base().join("gold.png"),
    )
    .expect("page");
    point_to("goldFont-uhd", "../../gold.png");
    point_to("chatFont-uhd", "gone.png");
    let found = read(&pack, None);
    assert_eq!(found.summary.fonts, ["chatFont"]);
    assert_eq!(
        found.summary.unreadable,
        ["bigFont-uhd.fnt", "goldFont-uhd.fnt"]
    );
}

/// The sprites of a sheet that is too large to open are still shown from another one.
#[test]
fn a_sheet_that_is_too_large_hides_no_other_sheet() {
    let library = TestLibrary::new("showcase-large-sheet");
    let pack = library.add_pack("Large", "a.large");
    let frame = block("GJ_playBtn_001.png", 30, [255, 0, 0, 255]);
    write_sheet(&pack, "GJ_GameSheet03-uhd", &[frame]);
    let frame = block("GJ_playBtn_001.png", 30, [255, 0, 0, 255]);
    write_sheet(&pack, "GJ_GameSheet04-uhd", &[frame]);
    // The size that is written in the file is enough.
    let image = pack.join("GJ_GameSheet03-uhd.png");
    let mut png = fs::read(&image).expect("png");
    for at in [16, 20] {
        png[at..at + 4].copy_from_slice(&9_000u32.to_be_bytes());
    }
    let checksum = png[12..29].iter().fold(u32::MAX, |sum, byte| {
        (0..8).fold(sum ^ u32::from(*byte), |sum, _| {
            (sum >> 1) ^ (0xEDB8_8320 * (sum & 1))
        })
    });
    png[29..33].copy_from_slice(&(!checksum).to_be_bytes());
    fs::write(&image, png).expect("png");
    assert_eq!(
        image::image_dimensions(&image).expect("size"),
        (9_000, 9_000)
    );
    let found = read(&pack, None);
    assert_eq!(names(&found.art.buttons), ["GJ_playBtn_001.png"]);
    assert_eq!(found.summary.unreadable, ["GJ_GameSheet03-uhd.png"]);
}

/// A sheet and loose images that would each fill the limit, and some names in both.
#[test]
fn a_pack_with_far_too_many_menu_pieces_stays_in_its_memory() {
    const SIDE: u32 = 80;
    let library = TestLibrary::new("showcase-pathological");
    let pack = library.add_pack("Many", "a.many");
    write_sheet(
        &pack,
        "GJ_GameSheet03-uhd",
        &[block("GJ_button_01.png", SIDE, [255, 0, 0, 255])],
    );
    // All frames are the same part of the sheet.
    let plist = pack.join("GJ_GameSheet03-uhd.plist");
    let mut sheet = plist::Value::from_file(&plist).expect("plist");
    let frames = sheet
        .as_dictionary_mut()
        .and_then(|root| root.get_mut("frames")?.as_dictionary_mut())
        .expect("frames");
    let same = frames.get("GJ_button_01.png").expect("frame").clone();
    for number in 1..=4_000 {
        frames.insert(format!("GJ_button_{number:02}.png"), same.clone());
    }
    sheet.to_file_xml(&plist).expect("plist");
    let image = pack.join("GJ_button_3001-uhd.png");
    save_gray(&pack, "GJ_button_3001-uhd.png", SIDE, 200);
    for number in 3_002..=7_000 {
        fs::copy(&image, pack.join(format!("GJ_button_{number}-uhd.png"))).expect("image");
    }

    let found = read(&pack, None);
    let kept = || found.art.buttons.iter().chain(&found.art.sprites);
    // Each name once, though a thousand of them come twice.
    let names: HashSet<String> = kept()
        .map(|menu| {
            menu.name
                .to_lowercase()
                .trim_end_matches(".png")
                .to_string()
        })
        .collect();
    assert_eq!((kept().count(), names.len()), (6_000, 6_000));
    let bytes: usize = kept().map(|menu| menu.picture.image.as_raw().len()).sum();
    assert!(bytes <= 128_000_000, "{bytes}");
}

#[test]
fn broken_files_are_named_and_the_rest_is_shown() {
    let library = TestLibrary::new("showcase-broken");
    let pack = library.add_pack("Broken", "a.broken");
    write_sheet(
        &pack,
        "GJ_GameSheet03-uhd",
        &[block("GJ_playBtn_001.png", 30, [255; 4])],
    );
    fs::write(
        pack.join("GJ_LaunchSheet-uhd.plist"),
        b"<plist><dict><key>frames",
    )
    .expect("plist");
    fs::write(pack.join("GJ_LaunchSheet-uhd.png"), b"not a png").expect("png");
    write_sheet(
        &pack,
        "GJ_GameSheet04-uhd",
        &[block("GJ_statsBtn_001.png", 30, [255; 4])],
    );
    fs::write(pack.join("GJ_GameSheet04-uhd.png"), b"\x89PNG\r\n\x1a\n").expect("png");
    fs::write(pack.join("game_bg_01_001-uhd.png"), b"").expect("png");
    // An offset that asks for a sprite of two billion pixels a side.
    let plist = fs::read_to_string(pack.join("GJ_GameSheet03-uhd.plist")).expect("plist");
    let huge = plist.replace("{0,0}", "{1e9,1e9}");
    assert_ne!(huge, plist);
    fs::create_dir_all(pack.join("more")).expect("folder");
    fs::write(
        pack.join("more/GJ_ShopSheet-uhd.plist"),
        huge.replace("playBtn", "hugeBtn"),
    )
    .expect("plist");
    fs::copy(
        pack.join("GJ_GameSheet03-uhd.png"),
        pack.join("more/GJ_ShopSheet-uhd.png"),
    )
    .expect("png");
    fs::write(pack.join("pack.json"), b"{ not json").expect("json");
    let found = read(&pack, None);
    assert_eq!(names(&found.art.buttons), ["GJ_playBtn_001.png"]);
    assert_eq!(
        found.summary.unreadable,
        [
            "GJ_GameSheet04-uhd.png",
            "GJ_LaunchSheet-uhd.plist",
            "game_bg_01_001-uhd.png"
        ]
    );
    // Named by its folder.
    assert_eq!(
        (found.summary.name.as_str(), found.summary.author.as_str()),
        ("Broken", "")
    );
}

#[cfg(unix)]
#[test]
fn links_out_of_the_pack_are_not_followed() {
    let library = TestLibrary::new("showcase-links");
    let outside = library.base().join("outside");
    write_sheet(
        &outside,
        "GJ_GameSheet03-uhd",
        &[block("GJ_playBtn_001.png", 30, [255; 4])],
    );
    let pack = library.base().join("pack");
    fs::create_dir_all(&pack).expect("pack");
    std::os::unix::fs::symlink(&outside, pack.join("linked")).expect("link");
    for file in ["GJ_GameSheet03-uhd.png", "GJ_GameSheet03-uhd.plist"] {
        std::os::unix::fs::symlink(outside.join(file), pack.join(file)).expect("link");
    }
    std::os::unix::fs::symlink(
        outside.join("GJ_GameSheet03-uhd.png"),
        pack.join("pack.png"),
    )
    .expect("link");
    let found = read(&pack, None);
    let shown = content(&found.art, &options(Preset::Square));
    assert!(shown.icons.is_empty() && shown.buttons.is_empty() && shown.sprites.is_empty());
    assert!(shown.fonts.is_empty() && shown.backgrounds + shown.grounds == 0);
    assert!(!found.summary.has_pack_image);
}

#[test]
fn a_scan_tells_how_far_it_is_and_can_be_stopped() {
    let (_, library) = sample_scan();
    let pack = library.layout.texture_loader_packs().join("Nebula");
    let steps = Mutex::new(Vec::new());
    scan(&pack, Some(&library.layout), &|| false, &|step| {
        let mut steps = steps.lock().expect("steps");
        steps.push((step.stage, step.done, step.total));
    })
    .expect("scan");
    let mut steps = steps.into_inner().expect("steps");
    // One stage after the other, and each from 0 to its end.
    assert!(steps.is_sorted_by_key(|(stage, ..)| *stage));
    steps.sort_unstable();
    // The names in 36 icon sheets and 2 menu sheets, of the pack and of the game. Then these
    // sheets, 3 fonts, 5 backgrounds and 3 grounds.
    let stage = |stage: ScanStage, total: usize| (0..=total).map(move |done| (stage, done, total));
    let expected: Vec<_> = stage(ScanStage::Planning, 76)
        .chain(stage(ScanStage::Reading, 49))
        .collect();
    assert_eq!(steps, expected);
}

/// Whenever it is stopped, no other sheet is read: not while the names are read either.
#[test]
fn a_scan_can_be_stopped_in_every_stage() {
    let (_, library) = sample_scan();
    let pack = library.layout.texture_loader_packs().join("Nebula");
    for (stop_in, after) in [
        (ScanStage::Planning, 0),
        (ScanStage::Planning, 50),
        (ScanStage::Reading, 0),
        (ScanStage::Reading, 5),
    ] {
        let stop = AtomicBool::new(false);
        let late = AtomicUsize::new(0);
        let stopped = scan(
            &pack,
            Some(&library.layout),
            &|| stop.load(Ordering::SeqCst),
            &|step| {
                if stop.load(Ordering::SeqCst) {
                    late.fetch_add(1, Ordering::SeqCst);
                    assert_eq!(step.stage, stop_in);
                } else if step.stage == stop_in && step.done >= after {
                    stop.store(true, Ordering::SeqCst);
                }
            },
        );
        let case = format!("{stop_in:?} after {after}");
        assert_eq!(stopped.expect_err(&case), AppError::Cancelled);
        // Only what the other threads had begun.
        let late = late.into_inner();
        assert!(late < rayon::current_num_threads(), "{case}: {late}");
    }
}

// Pictures -------------------------------------------------------------------------------------

fn box_of(item: &Item) -> Option<Rect> {
    match item {
        Item::Panel(at)
        | Item::PackImage(at)
        | Item::Icon { cell: at, .. }
        | Item::Menu { at, .. }
        | Item::Scene { at, .. }
        | Item::FontLine { at, .. }
        | Item::More { at, .. } => Some(*at),
        Item::Text(_) => None,
    }
}

fn overlap(a: Rect, b: Rect) -> bool {
    const SLACK: f32 = 0.5;
    a.x + SLACK < b.right()
        && b.x + SLACK < a.right()
        && a.y + SLACK < b.bottom()
        && b.y + SLACK < a.bottom()
}

fn within(inner: Rect, outer: Rect) -> bool {
    const SLACK: f32 = 0.5;
    inner.x + SLACK >= outer.x
        && inner.y + SLACK >= outer.y
        && inner.right() <= outer.right() + SLACK
        && inner.bottom() <= outer.bottom() + SLACK
}

/// Every piece is on the picture, in one panel, and over no other piece.
fn check_layout(art: &Art, options: &ShowcaseOptions, label: &str) {
    let layout = layout(art, options);
    let page = Rect::new(0.0, 0.0, layout.width, layout.height);
    let panels: Vec<Rect> = layout
        .items
        .iter()
        .filter_map(|item| match item {
            Item::Panel(at) => Some(*at),
            _ => None,
        })
        .collect();
    let pieces: Vec<Rect> = layout
        .items
        .iter()
        .filter(|item| !matches!(item, Item::Panel(_)))
        .filter_map(box_of)
        .collect();
    for (index, piece) in pieces.iter().enumerate() {
        assert!(piece.w > 0.0 && piece.h > 0.0, "{label}: {piece:?}");
        assert!(within(*piece, page), "{label}: {piece:?} is off the page");
        for other in &pieces[..index] {
            assert!(
                !overlap(*piece, *other),
                "{label}: {piece:?} over {other:?}"
            );
        }
    }
    for (index, panel) in panels.iter().enumerate() {
        assert!(within(*panel, page), "{label}: {panel:?} is off the page");
        for other in &panels[..index] {
            assert!(
                !overlap(*panel, *other),
                "{label}: {panel:?} over {other:?}"
            );
        }
    }
    for item in &layout.items {
        let Some(at) = box_of(item) else {
            let Item::Text(text) = item else { continue };
            let width = super::text::width(&text.text, text.bold) * text.size;
            let at = Rect::new(
                text.x,
                text.baseline - text.size * 0.7,
                width,
                text.size * 0.7,
            );
            assert!(within(at, page), "{label}: {text:?} is off the page");
            // A word is in one panel as a whole, or on none.
            for panel in &panels {
                assert!(
                    !overlap(at, *panel) || within(at, *panel),
                    "{label}: {text:?}"
                );
            }
            assert!(
                pieces.iter().all(|piece| !overlap(at, *piece)),
                "{label}: {text:?}"
            );
            continue;
        };
        if !matches!(item, Item::Panel(_) | Item::PackImage(_)) {
            assert!(
                panels.iter().any(|panel| within(at, *panel)),
                "{label}: {item:?} is in no panel"
            );
        }
    }
}

#[test]
fn nothing_overlaps_or_is_cut_off_in_any_preset() {
    let (found, _) = sample_scan();
    let long = "A very long pack name that hardly fits on any picture at all (2.2 edition)";
    PRESETS.into_par_iter().for_each(|(preset, label)| {
        for title in ["", "Nebula", "Nebula Night Menu Pack", long] {
            for pack_image in [true, false] {
                let mut options = titled(preset);
                options.title = title.into();
                options.pack_image = pack_image;
                check_layout(&found.art, &options, &format!("{label} {title:?}"));
                options.byline = String::new();
                options.watermark = false;
                check_layout(&found.art, &options, &format!("{label} {title:?} bare"));
            }
        }
        // Every choice of sections.
        for choice in 0..64u32 {
            let mut options = titled(preset);
            options.sections = Section::ALL
                .into_iter()
                .enumerate()
                .filter(|(index, _)| choice & (1 << index) != 0)
                .map(|(_, section)| section)
                .collect();
            check_layout(
                &found.art,
                &options,
                &format!("{label} sections {choice:06b}"),
            );
        }
    });
}

/// The art many times over, as a pack that changes everything has it.
fn many(art: &Art, times: usize) -> Art {
    let mut icons: Vec<_> = (0..times).flat_map(|_| art.icons.clone()).collect();
    icons.sort_by_key(|icon| icon.id);
    let repeat = |menu: &[super::art::MenuArt]| -> Vec<_> {
        (0..times).flat_map(|_| menu.to_vec()).collect()
    };
    Art {
        icons,
        buttons: repeat(&art.buttons),
        sprites: repeat(&art.sprites),
        fonts: art.fonts.clone(),
        backgrounds: (0..times).flat_map(|_| art.backgrounds.clone()).collect(),
        grounds: (0..times).flat_map(|_| art.grounds.clone()).collect(),
        pack_image: art.pack_image.clone(),
    }
}

#[test]
fn a_picture_without_room_says_how_many_more_there_are() {
    let (found, _) = sample_scan();
    for times in [1, 4, 30, 120] {
        let art = many(&found.art, times);
        for (preset, label) in PRESETS {
            let options = titled(preset);
            check_layout(&art, &options, &format!("{label} x{times}"));
            let layout = layout(&art, &options);
            let mut shown: BTreeMap<&str, usize> = BTreeMap::new();
            let mut more = 0;
            for item in &layout.items {
                match item {
                    Item::Icon { .. } => *shown.entry("icons").or_default() += 1,
                    Item::Menu { .. } => *shown.entry("menu").or_default() += 1,
                    Item::Scene { .. } => *shown.entry("scenes").or_default() += 1,
                    Item::More { count, .. } => more += count,
                    _ => {}
                }
            }
            let shown: usize = shown.values().sum();
            let all = (27 + 28 + 17 + 5 + 3) * times;
            assert_eq!(shown + more, all, "{label} x{times}");
            // The full sheet has room for 810 icons, which is more than the game has.
            let most = if preset == Preset::FullSheet { 30 } else { 4 };
            if preset == Preset::FullSheet && times <= most {
                assert_eq!(more, 0, "{label} x{times}");
            }
            if times > most {
                assert!(more > 0, "{label} x{times}");
                let (width, height) = (layout.width, layout.height);
                assert!(
                    export::sizes(&layout).iter().any(|size| size.scale <= 100),
                    "{width} x {height}"
                );
            }
        }
    }
}

#[test]
fn every_type_of_icon_is_shown_when_there_is_room_for_a_few() {
    let (found, _) = sample_scan();
    let art = many(&found.art, 20);
    let layout = layout(&art, &titled(Preset::Thumbnail));
    let kinds: std::collections::BTreeSet<IconKind> = layout
        .items
        .iter()
        .filter_map(|item| match item {
            Item::Icon { index, .. } => Some(art.icons[*index].id.kind),
            _ => None,
        })
        .collect();
    assert_eq!(kinds.len(), 9);
}

#[test]
fn a_picture_has_its_presets_size_at_every_scale_and_is_the_same_each_time() {
    let (found, _) = sample_scan();
    for (preset, width, height) in [
        (Preset::Thumbnail, 1280, 720),
        (Preset::Square, 1080, 1080),
        (Preset::Tall, 1080, 1920),
    ] {
        let options = titled(preset);
        let layout = layout(&found.art, &options);
        let sizes = export::sizes(&layout);
        let plain = sizes[0];
        assert_eq!(
            (plain.scale, plain.width, plain.height),
            (100, width, height)
        );
        assert_eq!((sizes[2].width, sizes[2].height), (width * 2, height * 2));
        let small = render(&found.art, &options, &layout, 0.25).expect("render");
        assert_eq!(small.dimensions(), (width / 4, height / 4));
        assert!(small.pixels().all(|pixel| pixel[3] == 255));
        let again = render(&found.art, &options, &layout, 0.25).expect("render");
        assert_eq!(small, again);
    }
    let sheet = layout(&found.art, &titled(Preset::FullSheet));
    assert_eq!(sheet.width, 1920.0);
    assert!((900.0..4000.0).contains(&sheet.height), "{}", sheet.height);
}

#[test]
fn the_options_change_the_picture() {
    let (found, _) = sample_scan();
    let draw = |options: &ShowcaseOptions| {
        let layout = layout(&found.art, options);
        render(&found.art, options, &layout, 0.25).expect("render")
    };
    let plain = titled(Preset::Square);
    let base = draw(&plain);
    let changed = |change: &dyn Fn(&mut ShowcaseOptions)| {
        let mut options = plain.clone();
        change(&mut options);
        let image = draw(&options);
        assert_ne!(image, base);
        image
    };
    let solid = changed(&|options| {
        options.background.kind = BackgroundKind::Solid;
        options.background.color = Rgb([250, 240, 230]);
    });
    assert_eq!(solid.get_pixel(1, 1).0, [250, 240, 230, 255]);
    let blurred = changed(&|options| options.background.kind = BackgroundKind::Pack);
    // The first background is gray, so it is shown in the game's blue, and dark.
    let corner = blurred.get_pixel(1, 1).0;
    assert!(
        corner[2] > corner[1] && corner[1] > corner[0] && corner[2] < 140,
        "{corner:?}"
    );
    changed(&|options| options.icon_colors.primary = Rgb([255, 0, 0]));
    changed(&|options| options.icon_colors.glow = false);
    changed(&|options| options.title = "Other".into());
    changed(&|options| options.byline = String::new());
    changed(&|options| options.watermark = false);
    changed(&|options| options.pack_image = false);
    changed(&|options| options.sections = vec![Section::Icons]);
    changed(&|options| options.labels.icons = "Iconos".into());

    // A pack without backgrounds gets the gradient.
    let bare = Art::default();
    let mut options = titled(Preset::Square);
    let gradient = layout(&bare, &options);
    let expected = render(&bare, &options, &gradient, 0.2).expect("render");
    options.background.kind = BackgroundKind::Pack;
    assert!(lacks_pack_background(&bare, &options));
    assert!(!lacks_pack_background(&found.art, &options));
    assert_eq!(
        render(&bare, &options, &gradient, 0.2).expect("render"),
        expected
    );
}

// Commands -------------------------------------------------------------------------------------

fn request(dest: &Path, format: ExportFormat, options: ShowcaseOptions) -> ShowcaseExportRequest {
    ShowcaseExportRequest {
        dest: dest.to_string_lossy().into_owned(),
        format,
        scale: 100,
        options,
    }
}

#[test]
fn a_session_reads_previews_and_exports_without_touching_the_pack() {
    let (_, library) = sample_scan();
    let pack = library.layout.texture_loader_packs().join("Nebula");
    let pack_dir = pack.to_string_lossy();
    let before = tree_bytes(&pack);
    let out = library.base().join("out");
    fs::create_dir_all(&out).expect("folder");

    let session = ShowcaseSession::default();
    assert!(session.preview(titled(Preset::Thumbnail)).is_err());
    for wrong in ["relative/path", "/no/such/pack"] {
        let refused = session.scan(session.begin(), wrong, None, &|_| {});
        assert!(refused.is_err());
    }
    assert!(session.exported_folder().is_err());
    let summary = session
        .scan(session.begin(), &pack_dir, Some(&library.layout), &|_| {})
        .expect("scan");
    assert_eq!(summary.buttons, 28);
    let preview = session.preview(titled(Preset::Thumbnail)).expect("preview");
    assert!(preview.data_url.starts_with("data:image/png;base64,"));
    assert_eq!(
        preview
            .sizes
            .iter()
            .map(|size| size.scale)
            .collect::<Vec<_>>(),
        [100, 150, 200, 300]
    );
    assert!(!preview.lacks_pack_background);

    for (name, format, expected) in [
        ("sheet.png", ExportFormat::Png, "sheet.png"),
        ("no extension", ExportFormat::Png, "no extension.png"),
        ("sheet", ExportFormat::Jpg, "sheet.jpg"),
        ("photo.jpeg", ExportFormat::Jpg, "photo.jpeg"),
    ] {
        let done = session
            .export(request(&out.join(name), format, titled(Preset::Thumbnail)))
            .expect("export");
        assert!(done.path.ends_with(expected), "{}", done.path);
        let image = image::open(out.join(expected)).expect("picture");
        assert_eq!((image.width(), image.height()), (1280, 720));
        assert_eq!((done.width, done.height), (1280, 720));
        assert_eq!(
            done.bytes,
            fs::metadata(out.join(expected)).expect("file").len()
        );
    }
    assert_eq!(session.exported_folder().expect("folder"), out);
    // Nothing else is left beside them.
    assert_eq!(fs::read_dir(&out).expect("folder").count(), 4);

    // Never into the pack, and never a size that is not offered.
    for dest in [pack.join("showcase.png"), pack.join("icons/showcase.png")] {
        let refused = session.export(request(&dest, ExportFormat::Png, titled(Preset::Square)));
        assert!(refused.is_err());
    }
    let mut odd = request(
        &out.join("odd.png"),
        ExportFormat::Png,
        titled(Preset::Square),
    );
    odd.scale = 100_000;
    assert!(session.export(odd).is_err());
    assert_eq!(tree_bytes(&pack), before);

    session.close();
    assert!(session.preview(titled(Preset::Thumbnail)).is_err());
}

#[test]
fn a_cancelled_or_newer_scan_leaves_no_pack_open() {
    let (_, library) = sample_scan();
    let pack = library.layout.texture_loader_packs().join("Nebula");
    let session = ShowcaseSession::default();
    let pack_dir = pack.to_string_lossy();
    let turn = session.begin();
    let stopped = session.scan(turn, &pack_dir, None, &|_| session.cancel());
    assert_eq!(stopped.expect_err("stopped"), AppError::Cancelled);
    assert!(session.preview(titled(Preset::Square)).is_err());
}

/// The commands run on threads of their own, so a scan can come after the close of its page.
#[test]
fn a_scan_that_was_given_up_before_it_ran_reads_nothing() {
    let (_, library) = sample_scan();
    let pack = library.layout.texture_loader_packs().join("Nebula");
    let pack_dir = pack.to_string_lossy();
    let session = ShowcaseSession::default();
    let give_up: [fn(&ShowcaseSession); 3] =
        [ShowcaseSession::cancel, ShowcaseSession::close, |session| {
            session.begin();
        }];
    for end in give_up {
        let turn = session.begin();
        end(&session);
        let asked = AtomicUsize::new(0);
        let late = session.scan(turn, &pack_dir, None, &|_| {
            asked.fetch_add(1, Ordering::Relaxed);
        });
        assert_eq!(late.expect_err("given up"), AppError::Cancelled);
        assert_eq!(asked.into_inner(), 0);
        assert!(session.preview(titled(Preset::Square)).is_err());
    }

    // It does not take the pack of the scan that came after it either.
    let old = session.begin();
    let turn = session.begin();
    session
        .scan(turn, &pack_dir, None, &|_| {})
        .expect("the newer scan");
    assert!(session.scan(old, &pack_dir, None, &|_| {}).is_err());
    assert!(session.preview(titled(Preset::Square)).is_ok());
}

#[test]
fn a_sheet_too_high_for_a_picture_is_offered_smaller() {
    let layout = |height: f32| super::layout::Layout {
        width: 1920.0,
        height,
        items: Vec::new(),
    };
    let scales = |height| -> Vec<u32> {
        export::sizes(&layout(height))
            .iter()
            .map(|size| size.scale)
            .collect()
    };
    assert_eq!(scales(2000.0), [100, 150, 200, 300]);
    assert_eq!(scales(6000.0), [100, 150, 200]);
    assert_eq!(scales(12_000.0), [100]);
    assert_eq!(scales(20_000.0), [81]);
    assert!(export::checked_scale(&layout(20_000.0), 100).is_err());
    assert!(export::checked_scale(&layout(20_000.0), 81).is_ok());
}

#[test]
fn the_options_have_the_shape_the_ui_sends() {
    let sent = json!({
        "preset": "fullSheet",
        "sections": ["icons", "buttons", "sprites", "fonts", "backgrounds", "grounds"],
        "background": { "kind": "gradient", "color": "#1B1F33", "colorTo": "#0C0E16" },
        "iconColors": { "primary": "#7DFF00", "secondary": "#00FFFF", "glow": true },
        "title": "",
        "byline": "",
        "packImage": true,
        "watermark": true,
        "labels": {
            "icons": "Icons",
            "buttons": "Buttons",
            "sprites": "Menu sprites",
            "fonts": "Fonts",
            "backgrounds": "Backgrounds",
            "grounds": "Grounds",
            "iconTypes": ["Cube", "Ship", "Ball", "UFO", "Wave", "Robot", "Spider", "Swing", "Jetpack"],
            "watermark": "Made with Texture Manager 2"
        }
    });
    let read: ShowcaseOptions = serde_json::from_value(sent.clone()).expect("options");
    assert_eq!(read, options(Preset::FullSheet));
    assert_eq!(serde_json::to_value(&read).expect("json"), sent);
    for (preset, name) in PRESETS {
        assert_eq!(serde_json::to_value(preset).expect("json"), name);
    }
    let mut wrong = sent;
    wrong["background"]["color"] = "url(#x)".into();
    assert!(serde_json::from_value::<ShowcaseOptions>(wrong).is_err());
}

// Samples --------------------------------------------------------------------------------------

/// The sample pack's showcases, and what the commands answer for it as JSON, for the screenshots
/// of the page. Written only when `TM2_SHOWCASE_SYNTHETIC_DIR` names a folder.
#[test]
fn samples_of_the_sample_pack() {
    let Some(out) = std::env::var_os("TM2_SHOWCASE_SYNTHETIC_DIR").map(PathBuf::from) else {
        return;
    };
    fs::create_dir_all(&out).expect("samples folder");
    let (_, library) = sample_scan();
    let pack = library.layout.texture_loader_packs().join("Nebula");
    let session = ShowcaseSession::default();
    let summary = session
        .scan(
            session.begin(),
            &pack.to_string_lossy(),
            Some(&library.layout),
            &|_| {},
        )
        .expect("scan");
    let mut previews = serde_json::Map::new();
    for (preset, name) in PRESETS {
        for (kind, background) in [
            (BackgroundKind::Gradient, "gradient"),
            (BackgroundKind::Solid, "solid"),
            (BackgroundKind::Pack, "pack"),
        ] {
            let mut options = titled(preset);
            options.byline = "by Tester".into();
            options.background.kind = kind;
            if kind == BackgroundKind::Solid {
                options.background.color = Rgb([0xf4, 0xf1, 0xea]);
            }
            let preview = session.preview(options.clone()).expect("preview");
            let key = format!("{name}-{background}");
            previews.insert(key.clone(), serde_json::to_value(preview).expect("json"));
            let dest = out.join(format!("{key}.png"));
            let _ = fs::remove_file(&dest);
            session
                .export(request(&dest, ExportFormat::Png, options))
                .expect("export");
        }
    }
    let harness = json!({ "summary": summary, "previews": previews });
    fs::write(out.join("harness.json"), harness.to_string()).expect("harness");
}

/// An install of the game with the art of `folders`, which are only linked to.
#[cfg(unix)]
fn install_of(folders: &[PathBuf]) -> (TestLibrary, GameFilesLayout) {
    let library = TestLibrary::new("showcase-samples");
    for folder in folders {
        for entry in std::fs::read_dir(folder).expect("folder").flatten() {
            let to = library.layout.resources.join(entry.file_name());
            let _ = std::os::unix::fs::symlink(entry.path(), to);
        }
    }
    let layout = library.layout.clone();
    (library, layout)
}

/// Showcases of real packs, to look at and to measure. Nothing of them is in the repository, and
/// nothing is done unless these name folders:
///
/// - `TM2_SHOWCASE_PACKS`: packs, separated as in `PATH`.
/// - `TM2_SHOWCASE_SAMPLES_DIR`: where the pictures go.
/// - `TM2_SHOWCASE_VANILLA`: folders with the game's own files, separated the same way. Without
///   it the packs are compared with nothing.
///
/// ```text
/// TM2_SHOWCASE_PACKS=/packs/one:/packs/two TM2_SHOWCASE_SAMPLES_DIR=/some/folder \
///   cargo test --locked --lib showcase::tests::samples -- --nocapture
/// ```
#[cfg(unix)]
#[test]
fn samples_of_real_packs() {
    let folders = |name: &str| -> Vec<PathBuf> {
        std::env::var_os(name)
            .map(|paths| std::env::split_paths(&paths).collect())
            .unwrap_or_default()
    };
    let packs = folders("TM2_SHOWCASE_PACKS");
    let Some(out) = std::env::var_os("TM2_SHOWCASE_SAMPLES_DIR").map(PathBuf::from) else {
        return;
    };
    let vanilla = folders("TM2_SHOWCASE_VANILLA");
    let install = (!vanilla.is_empty()).then(|| install_of(&vanilla));
    let game = install.as_ref().map(|(_, layout)| layout);
    std::fs::create_dir_all(&out).expect("samples folder");
    for pack in packs {
        sample(&pack, game, &out);
    }
}

#[cfg(unix)]
fn sample(pack: &Path, game: Option<&GameFilesLayout>, out: &Path) {
    let start = Instant::now();
    let found = scan(pack, game, &|| false, &|_| {}).expect("scan");
    let summary = &found.summary;
    println!(
        "{} scanned in {:?}: {summary:?}",
        pack.display(),
        start.elapsed()
    );
    for (section, art) in [
        ("buttons", &found.art.buttons),
        ("sprites", &found.art.sprites),
    ] {
        let names: Vec<&str> = art.iter().map(|menu| menu.name.as_str()).collect();
        println!("  {section}: {}", names.join(" "));
    }
    let name = pack.file_name().expect("name").to_string_lossy();
    for (preset, label) in [
        (Preset::FullSheet, "full-sheet"),
        (Preset::Thumbnail, "thumbnail"),
        (Preset::Square, "square"),
        (Preset::Tall, "tall"),
    ] {
        let mut options = options(preset);
        options.title = summary.name.clone();
        if !summary.author.is_empty() {
            options.byline = format!("by {}", summary.author);
        }
        let start = Instant::now();
        let layout = layout(&found.art, &options);
        let laid_out = start.elapsed();
        let image = render(&found.art, &options, &layout, 1.0).expect("render");
        println!(
            "  {label} {}x{}: laid out in {laid_out:?}, done in {:?}",
            image.width(),
            image.height(),
            start.elapsed()
        );
        image
            .save(out.join(format!("{name}-{label}.png")))
            .expect("save");
    }
}
