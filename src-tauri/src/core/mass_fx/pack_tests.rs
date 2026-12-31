//! Mass FX on whole sheets and packs.
//!
//! The first tests build their own small icon sheets. The tests at the end read real texture
//! packs that are not part of the repository: `TM_MASS_FX_PACKS_DIR` names a folder with one
//! sub-folder per pack, and without it they return at once. The packs are only read; everything
//! is written to copies in the temporary folder. `TM_MASS_FX_REPORT_DIR` names a folder for the
//! results and the before/after pictures; nothing from either folder may be committed.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use base64::prelude::{Engine as _, BASE64_STANDARD};
use image::{Rgba, RgbaImage};

use super::batch::styled_dir_of;
use super::memory::{StyleTooLarge, STYLE_TOO_LARGE_MESSAGE};
use super::pixel_art::{render_sprite, style_sheet_sprites, style_shown_sprites, PixelArt};
use super::preview::{mass_fx_preview, mass_fx_preview_of, MassFxPreview, MassFxPreviewIcon};
use super::render::{draw_padded, style_extent, Padding, RenderOptions, Styled};
use super::sprite_types::{SpriteType, StyledSpriteTypes};
use super::style::{
    BevelEmbossEffect, BevelStyle, BlendMode, ColorOverlayEffect, Effect, EffectKind, GlowEffect,
    GradientOverlayEffect, MassFxOptions, MassFxStyle, PatternOverlayEffect, PixelArtMode,
    SatinEffect, ShadowEffect, StrokeEffect, MAX_DISTANCE_PX, MAX_SIZE_PX,
};
use super::MASS_FX_OUTPUT_DIR;
use crate::core::contracts::{
    phase_defaults, OperationKind, OperationOptions, OperationPlan, OperationRequest,
};
use crate::core::discovery::SheetCandidate;
use crate::core::errors::AppError;
use crate::core::executor::execute_operation_plan;
use crate::core::game_files::GameFilesLayout;
use crate::core::glow_composite::composite_whole_icon;
use crate::core::image_alpha::{clear_orthogonally_isolated_pixels, occupied_bounds};
use crate::core::merger::merge_plist_from_memory;
use crate::core::operations::build_operation_plan;
use crate::core::pack_test_support::{tree_bytes, TestLibrary};
use crate::core::report::{OperationReport, ReportLevel};
use crate::core::splitter::split_sheet_candidate_memory;

pub(super) struct Scratch(PathBuf);

impl Scratch {
    pub(super) fn new(label: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("tm-mass-fx-{label}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&dir).expect("scratch folder");
        Self(dir)
    }

    pub(super) fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub(super) fn layout_without_geometry_dash(root: &Path) -> GameFilesLayout {
    GameFilesLayout {
        root: root.to_path_buf(),
        geometry_dash_dir: root.join("missing-gd"),
        resources: root.join("Resources"),
        geode_resources: root.join("geode").join("resources"),
        geode_unzipped: root.join("geode").join("unzipped"),
        current_split: root.join("split-cache"),
        legacy: root.join("legacy"),
    }
}

pub(super) fn soft_disc(side: u32, color: [u8; 3]) -> RgbaImage {
    let mut image = RgbaImage::new(side, side);
    let center = (side as f32 - 1.0) / 2.0;
    let radius = side as f32 / 2.0 - 1.0;
    for (x, y, pixel) in image.enumerate_pixels_mut() {
        let distance = ((x as f32 - center).powi(2) + (y as f32 - center).powi(2)).sqrt();
        let alpha = (radius - distance + 0.5).clamp(0.0, 1.0);
        *pixel = Rgba([color[0], color[1], color[2], (alpha * 255.0).round() as u8]);
    }
    image
}

/// Writes `{stem}.plist` and `{stem}.png` with the frames side by side.
pub(super) fn write_icon_sheet(folder: &Path, stem: &str, frames: &[(&str, RgbaImage)]) {
    const GAP: u32 = 2;
    fs::create_dir_all(folder).expect("sheet folder");
    let width: u32 = frames.iter().map(|(_, sprite)| sprite.width() + GAP).sum();
    let height = frames
        .iter()
        .map(|(_, sprite)| sprite.height())
        .max()
        .unwrap_or(1);
    let mut atlas = RgbaImage::new(width.max(1), height);
    let mut entries = String::new();
    let mut x = 0u32;
    for (name, sprite) in frames {
        image::imageops::replace(&mut atlas, sprite, i64::from(x), 0);
        let (w, h) = sprite.dimensions();
        entries.push_str(&format!(
            "<key>{name}</key><dict>\
             <key>aliases</key><array/>\
             <key>spriteOffset</key><string>{{0,0}}</string>\
             <key>spriteSize</key><string>{{{w},{h}}}</string>\
             <key>spriteSourceSize</key><string>{{{w},{h}}}</string>\
             <key>textureRect</key><string>{{{{{x},0}},{{{w},{h}}}}}</string>\
             <key>textureRotated</key><false/></dict>"
        ));
        x += w + GAP;
    }
    let plist = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict>\
         <key>frames</key><dict>{entries}</dict>\
         <key>metadata</key><dict><key>format</key><integer>3</integer>\
         <key>size</key><string>{{{},{height}}}</string>\
         <key>textureFileName</key><string>{stem}.png</string></dict></dict></plist>",
        atlas.width()
    );
    fs::write(folder.join(format!("{stem}.plist")), plist).expect("plist");
    atlas.save(folder.join(format!("{stem}.png"))).expect("png");
}

pub(super) fn read_sheet(folder: &Path, stem: &str) -> (plist::Value, BTreeMap<String, RgbaImage>) {
    let candidate = SheetCandidate {
        stem: stem.to_string(),
        relative_dir: PathBuf::new(),
        plist_path: folder.join(format!("{stem}.plist")),
        png_path: folder.join(format!("{stem}.png")),
    };
    let split = split_sheet_candidate_memory(&candidate, &phase_defaults().splitter, || {})
        .expect("split sheet");
    (split.plist_root, split.sprites)
}

/// The picture without the empty rows and columns around it, and without the colour a fully
/// transparent pixel may carry.
pub(super) fn trimmed(image: &RgbaImage) -> RgbaImage {
    let mut picture = match occupied_bounds(image) {
        Some((x, y, w, h)) => image::imageops::crop_imm(image, x, y, w, h).to_image(),
        None => RgbaImage::new(1, 1),
    };
    for pixel in picture.pixels_mut() {
        if pixel[3] == 0 {
            pixel.0 = [0; 4];
        }
    }
    picture
}

/// Why two pictures are not the same. Packing a sheet can move the colour of a part-transparent
/// pixel by one level, which is not a difference.
pub(super) fn picture_difference(packed: &RgbaImage, drawn: &RgbaImage) -> Option<String> {
    if packed.dimensions() != drawn.dimensions() {
        return Some(format!(
            "{:?} against {:?}",
            packed.dimensions(),
            drawn.dimensions()
        ));
    }
    for ((x, y, a), b) in packed.enumerate_pixels().zip(drawn.pixels()) {
        let close = (0..3).all(|channel| a[channel].abs_diff(b[channel]) <= 1);
        if a[3] != b[3] || !close {
            return Some(format!("{:?} against {:?} at {x},{y}", a.0, b.0));
        }
    }
    None
}

pub(super) fn assert_same_picture(label: &str, packed: &RgbaImage, drawn: &RgbaImage) {
    if let Some(difference) = picture_difference(packed, drawn) {
        panic!("{label}: {difference}");
    }
}

pub(super) fn stroke(size: u16, color: [u8; 3]) -> Effect {
    Effect::Stroke(StrokeEffect {
        size,
        color,
        ..StrokeEffect::default()
    })
}

pub(super) fn shadow(distance: u16, size: u16) -> Effect {
    Effect::DropShadow(ShadowEffect {
        distance,
        size,
        opacity: 75,
        ..ShadowEffect::default()
    })
}

pub(super) fn options_with(effects: Vec<Effect>) -> MassFxOptions {
    MassFxOptions {
        style: MassFxStyle {
            effects,
            ..MassFxStyle::default()
        },
        ..MassFxOptions::default()
    }
}

pub(super) fn run(
    root: &Path,
    input: &Path,
    output: &Path,
    options: MassFxOptions,
) -> Result<OperationReport, AppError> {
    let plan = build_operation_plan(OperationRequest {
        kind: OperationKind::MassFx,
        input_dir: input.to_string_lossy().into_owned(),
        output_dir: output.to_string_lossy().into_owned(),
        options: Some(OperationOptions::MassFx(options)),
    })?;
    execute_operation_plan(
        &plan,
        &layout_without_geometry_dash(root),
        |_| {},
        Arc::new(AtomicBool::new(false)),
    )
}

struct Pack {
    scratch: Scratch,
    pack: PathBuf,
    primary: RgbaImage,
    secondary: RgbaImage,
    glow: RgbaImage,
    ship: RgbaImage,
}

/// A pack with a three-frame icon in two qualities and a one-frame ship.
fn synthetic_pack(label: &str) -> Pack {
    let scratch = Scratch::new(label);
    let pack = scratch.path().join("pack");
    let icons = pack.join("icons");
    let primary = soft_disc(40, [240, 240, 240]);
    let secondary = RgbaImage::from_pixel(24, 20, Rgba([90, 200, 255, 255]));
    let glow = soft_disc(46, [255, 255, 255]);
    let ship = soft_disc(30, [255, 180, 40]);
    write_icon_sheet(
        &icons,
        "player_01-uhd",
        &[
            ("player_01_001.png", primary.clone()),
            ("player_01_2_001.png", secondary.clone()),
            ("player_01_glow_001.png", glow.clone()),
        ],
    );
    write_icon_sheet(
        &icons,
        "player_01-hd",
        &[
            ("player_01_001.png", soft_disc(20, [240, 240, 240])),
            ("player_01_glow_001.png", soft_disc(23, [255, 255, 255])),
        ],
    );
    write_icon_sheet(&icons, "ship_02-uhd", &[("ship_02_001.png", ship.clone())]);
    Pack {
        scratch,
        pack,
        primary,
        secondary,
        glow,
        ship,
    }
}

#[test]
fn a_run_writes_styled_sheets_to_its_own_folder_and_leaves_the_pack_alone() {
    let pack = synthetic_pack("run");
    let output = pack.scratch.path().join("out");
    let before = tree_bytes(&pack.pack);
    let options = options_with(vec![stroke(4, [255, 0, 0]), shadow(6, 5)]);
    let report = run(pack.scratch.path(), &pack.pack, &output, options.clone()).expect("run");

    assert_eq!(report.operation, "MassFx");
    assert_eq!(
        (report.files_seen, report.files_processed),
        (3, 3),
        "{report:?}"
    );
    assert!(
        report
            .issues
            .iter()
            .all(|issue| issue.level == ReportLevel::Info),
        "{report:?}"
    );
    assert_eq!(
        tree_bytes(&pack.pack),
        before,
        "the pack that was read has changed"
    );

    let styled_dir = output.join("icons").join(MASS_FX_OUTPUT_DIR);
    assert_eq!(Path::new(&report.output_dir), styled_dir);
    let (_, sprites) = read_sheet(&styled_dir, "player_01-uhd");
    assert_eq!(
        sprites.keys().map(String::as_str).collect::<Vec<_>>(),
        [
            "player_01_001.png",
            "player_01_2_001.png",
            "player_01_glow_001.png"
        ]
    );
    // By default the primary frame is what the engine draws, and the others are left as they were.
    let name = "player_01_001.png";
    let expected = render_sprite(&pack.primary, &options.style, 1.0, PixelArt::SMOOTH).image;
    assert_same_picture(name, &trimmed(&sprites[name]), &trimmed(&expected));
    assert!(
        sprites[name].width() > pack.primary.width(),
        "{name} did not grow"
    );
    assert_eq!(
        trimmed(&sprites["player_01_2_001.png"]),
        trimmed(&pack.secondary)
    );
    assert_eq!(
        trimmed(&sprites["player_01_glow_001.png"]),
        trimmed(&pack.glow)
    );
    let summary = &report.issues.last().expect("summary").message;
    assert!(
        summary.starts_with(
            "Mass FX styled 3 frames in 3 sheets; 3 frames of other sprite types left as they were;"
        ),
        "{summary}"
    );
}

pub(super) fn sprite_offset(plist_root: &plist::Value, frame: &str) -> (f32, f32) {
    let text = plist_root
        .as_dictionary()
        .and_then(|root| root.get("frames"))
        .and_then(plist::Value::as_dictionary)
        .and_then(|frames| frames.get(frame))
        .and_then(plist::Value::as_dictionary)
        .and_then(|frame| frame.get("spriteOffset"))
        .and_then(plist::Value::as_string)
        .expect("spriteOffset");
    let numbers: Vec<f32> = text
        .trim_matches(|c| c == '{' || c == '}')
        .split(',')
        .map(|part| part.trim().parse().expect("offset number"))
        .collect();
    (numbers[0], numbers[1])
}

#[test]
fn a_styled_icon_keeps_its_place_in_the_game() {
    let pack = synthetic_pack("place");
    let output = pack.scratch.path().join("out");
    // The shadow falls straight down, so the frame grows more below the icon than above it.
    let options = options_with(vec![shadow(10, 0)]);
    run(pack.scratch.path(), &pack.pack, &output, options.clone()).expect("run");
    // The file itself: a sheet that is split has its offsets folded back into its frames.
    let plist_root = plist::Value::from_file(styled_dir_of(&output).join("ship_02-uhd.plist"))
        .expect("styled plist");
    let Styled { image, padding } =
        render_sprite(&pack.ship, &options.style, 1.0, PixelArt::SMOOTH);
    assert!(padding.bottom > padding.top, "{padding:?}");
    let (left, top, width, height) = occupied_bounds(&image).expect("styled ship");
    // The offset says where the trimmed frame's middle lies from the icon's middle, with y
    // pointing up.
    let icon_x = padding.left as f32 + pack.ship.width() as f32 / 2.0;
    let icon_y = padding.top as f32 + pack.ship.height() as f32 / 2.0;
    let expected_x = left as f32 + width as f32 / 2.0 - icon_x;
    let expected_y = icon_y - (top as f32 + height as f32 / 2.0);
    let (x, y) = sprite_offset(&plist_root, "ship_02_001.png");
    assert!((x - expected_x).abs() <= 0.5, "x {x} against {expected_x}");
    assert!((y - expected_y).abs() <= 0.5, "y {y} against {expected_y}");
    assert!(
        y <= -4.0,
        "the shadow below the ship moves the frame's middle down: {y}"
    );
}

#[test]
fn an_hd_sheet_uses_half_the_pixel_values_unless_told_not_to() {
    let pack = synthetic_pack("quality");
    let width_of = |options: MassFxOptions, label: &str| {
        let output = pack.scratch.path().join(label);
        run(pack.scratch.path(), &pack.pack, &output, options).expect("run");
        let (_, sprites) = read_sheet(&styled_dir_of(&output), "player_01-hd");
        trimmed(&sprites["player_01_001.png"]).width()
    };
    let scaled = width_of(options_with(vec![stroke(8, [0, 0, 0])]), "scaled");
    let unscaled = width_of(
        MassFxOptions {
            scale_with_quality: false,
            ..options_with(vec![stroke(8, [0, 0, 0])])
        },
        "unscaled",
    );
    // The disc is 18 px wide: 4 px of stroke on either side when scaled, 8 px when not.
    assert_eq!(scaled, 26);
    assert_eq!(unscaled, 34);
}

/// The sprite types that are on in each of the sixteen ways to set the four toggles.
pub(super) fn every_choice_of_sprite_types() -> impl Iterator<Item = StyledSpriteTypes> {
    (0..16u8).map(|bits| StyledSpriteTypes {
        primary: bits & 1 != 0,
        secondary: bits & 2 != 0,
        extra: bits & 4 != 0,
        glow: bits & 8 != 0,
    })
}

pub(super) const ALL_SPRITE_TYPES: StyledSpriteTypes = StyledSpriteTypes {
    primary: true,
    secondary: true,
    extra: true,
    glow: true,
};

/// A UFO, the icon with the most layers. Every layer has a colour and a size of its own.
pub(super) fn ufo_layers() -> [(&'static str, RgbaImage); 5] {
    [
        ("bird_01_001.png", soft_disc(40, [240, 240, 240])),
        (
            "bird_01_2_001.png",
            RgbaImage::from_pixel(50, 12, Rgba([90, 200, 255, 255])),
        ),
        (
            "bird_01_3_001.png",
            RgbaImage::from_pixel(12, 54, Rgba([200, 255, 200, 255])),
        ),
        ("bird_01_extra_001.png", soft_disc(16, [30, 30, 30])),
        ("bird_01_glow_001.png", soft_disc(60, [255, 255, 0])),
    ]
}

#[test]
fn each_toggle_styles_its_own_sprites_in_a_run_and_in_the_preview() {
    let scratch = Scratch::new("toggles");
    let layout = layout_without_geometry_dash(scratch.path());
    let pack = scratch.path().join("pack");
    let layers = ufo_layers();
    write_icon_sheet(&pack.join("icons"), "bird_01-uhd", &layers);
    let plist_root = plist_of(&layers.each_ref().map(|(name, _)| *name));
    let mut pictures = Vec::new();
    for (index, sprite_types) in every_choice_of_sprite_types().enumerate() {
        let options = MassFxOptions {
            sprite_types,
            // Auto looks at the frames that are styled, and some of these have no soft edge.
            pixel_art: PixelArtMode::Off,
            ..options_with(vec![stroke(4, [255, 0, 0])])
        };
        let is_on = |name: &str| match name {
            "bird_01_001.png" => sprite_types.primary,
            "bird_01_2_001.png" => sprite_types.secondary,
            // The capsule has no toggle of its own.
            "bird_01_extra_001.png" | "bird_01_3_001.png" => sprite_types.extra,
            "bird_01_glow_001.png" => sprite_types.glow,
            other => panic!("unexpected frame {other}"),
        };
        let expected: BTreeMap<String, RgbaImage> = layers
            .iter()
            .map(|(name, source)| {
                let picture = if is_on(name) {
                    render_sprite(source, &options.style, 1.0, PixelArt::SMOOTH).image
                } else {
                    source.clone()
                };
                (name.to_string(), picture)
            })
            .collect();

        // The sheets are read from disk once. After that only the toggles change, and the
        // preview has to follow them all the same.
        let preview = mass_fx_preview(&pack, &options, index == 0, &layout).expect("preview");
        let whole =
            composite_whole_icon(&expected, &plist_root, "bird_01_001.png", sprite_types.glow)
                .expect("layers")
                .expect("a stack");
        let after = trimmed(&decode_data_url(&preview.icons[0].after));
        assert_same_picture(
            &format!("preview, {sprite_types:?}"),
            &after,
            &trimmed(&whole.0),
        );
        let sources: BTreeMap<String, RgbaImage> = layers
            .iter()
            .map(|(name, sprite)| (name.to_string(), sprite.clone()))
            .collect();
        let whole =
            composite_whole_icon(&sources, &plist_root, "bird_01_001.png", sprite_types.glow)
                .expect("layers")
                .expect("a stack");
        let before = trimmed(&decode_data_url(&preview.icons[0].before));
        assert_same_picture(
            &format!("before, {sprite_types:?}"),
            &before,
            &trimmed(&whole.0),
        );
        pictures.push(after);

        let output = scratch.path().join(format!("out-{index}"));
        let report = run(scratch.path(), &pack, &output, options);
        if index == 0 {
            // Nothing is on: the preview shows the icon as it is, and a run says why it stops.
            assert!(before == pictures[0], "the preview changed the icon");
            assert!(
                matches!(report, Err(AppError::InvalidOperation(message)) if message.contains("no sprite type")),
                "{report:?}"
            );
            assert!(
                !output.join("icons").exists(),
                "a refused run wrote something"
            );
            continue;
        }
        report.expect("run");
        let (_, written) = read_sheet(&styled_dir_of(&output), "bird_01-uhd");
        assert_eq!(
            written.len(),
            layers.len(),
            "a layer is missing with {sprite_types:?}"
        );
        for (name, picture) in &expected {
            let label = format!("{name} with {sprite_types:?}");
            assert_same_picture(&label, &trimmed(&written[name]), &trimmed(picture));
        }
    }
    // No toggle is without effect on the preview, whatever the others are.
    for (index, picture) in pictures.iter().enumerate() {
        assert!(
            !pictures[..index].contains(picture),
            "choice {index} looks like an earlier one"
        );
    }
}

#[test]
fn the_preview_shows_the_first_uhd_icon_of_every_type() {
    let scratch = Scratch::new("first-icons");
    let layout = layout_without_geometry_dash(scratch.path());
    let icons = scratch.path().join("pack").join("icons");
    let sheet = |folder: &Path, stem: &str| {
        let icon = stem.trim_end_matches("-uhd").trim_end_matches("-hd");
        // A robot is drawn from numbered parts; the first one is its head.
        let icon = if icon.starts_with("robot") {
            format!("{icon}_01")
        } else {
            icon.to_string()
        };
        write_icon_sheet(
            folder,
            stem,
            &[(&format!("{icon}_001.png"), soft_disc(24, [9, 90, 200]))],
        );
    };
    for stem in [
        // All types of the game, with more than one icon and in more than one quality.
        "player_01-uhd",
        "player_01-hd",
        "player_01",
        "player_02-uhd",
        "player_10-uhd",
        "ship_01-uhd",
        "ship_02-uhd",
        "player_ball_01-uhd",
        "bird_01-uhd",
        "robot_01-uhd",
        "swing_01-uhd",
        "jetpack_01-uhd",
        // The game's icons are counted from 01; it also has a 00 that nobody can pick.
        "player_00-uhd",
        "player_ball_00-uhd",
        // No first icon: the lowest number there is, which is not the first name.
        "dart_100-uhd",
        "dart_12-uhd",
        // The first icon is only there in HD: a UHD icon goes before it.
        "spider_01-hd",
        "spider_03-uhd",
        // Not icons of the game.
        "GJ_GameSheet02-uhd",
        "dart_remaster-consistent_glow",
        "player_x-uhd",
    ] {
        sheet(&icons, stem);
    }
    // A backup in a folder of its own does not go before the pack's own icons.
    sheet(&icons.join("backup"), "dart_01-uhd");
    let options = options_with(vec![stroke(4, [255, 0, 0])]);
    let shown = || -> Vec<(String, &'static str)> {
        mass_fx_preview(&scratch.path().join("pack"), &options, true, &layout)
            .expect("preview")
            .icons
            .into_iter()
            .map(|icon| (icon.sheet, icon.quality))
            .collect()
    };
    let uhd = |stem: &str| (stem.to_string(), "uhd");
    assert_eq!(
        shown(),
        [
            uhd("player_01-uhd"),
            uhd("ship_01-uhd"),
            uhd("player_ball_01-uhd"),
            uhd("bird_01-uhd"),
            uhd("dart_12-uhd"),
            uhd("robot_01-uhd"),
            uhd("spider_03-uhd"),
            uhd("swing_01-uhd"),
            uhd("jetpack_01-uhd"),
        ]
    );

    // The first sheet of a type cannot be read, and the next one takes its place.
    fs::write(icons.join("ship_01-uhd.png"), b"not a picture").expect("broken sheet");
    assert_eq!(shown()[1], uhd("ship_02-uhd"));

    // The preview limits nothing else: a run still styles every sheet it can read.
    fs::remove_file(icons.join("ship_01-uhd.png")).expect("remove");
    fs::remove_file(icons.join("ship_01-uhd.plist")).expect("remove");
    let output = scratch.path().join("out");
    let report = run(
        scratch.path(),
        &scratch.path().join("pack"),
        &output,
        options.clone(),
    )
    .expect("run");
    assert_eq!(
        (report.files_seen, report.files_processed),
        (21, 21),
        "{report:?}"
    );
}

#[test]
fn a_pack_without_uhd_sheets_or_known_names_still_has_a_preview() {
    let scratch = Scratch::new("fallback");
    let layout = layout_without_geometry_dash(scratch.path());
    let options = options_with(vec![stroke(4, [255, 0, 0])]);
    let shown = |label: &str, stems: &[&str]| -> Vec<(String, &'static str)> {
        let pack = scratch.path().join(label);
        for stem in stems {
            let frame = [("some_icon_01_001.png", soft_disc(24, [9, 90, 200]))];
            write_icon_sheet(&pack.join("icons"), stem, &frame);
        }
        mass_fx_preview(&pack, &options, true, &layout)
            .expect("preview")
            .icons
            .into_iter()
            .map(|icon| (icon.sheet, icon.quality))
            .collect()
    };
    let named = |stem: &str, quality| (stem.to_string(), quality);
    // Each type falls back on its own: HD where there is no UHD, low where there is neither.
    assert_eq!(
        shown(
            "mixed",
            &[
                "player_01-uhd",
                "ship_02-hd",
                "ship_02",
                "ship_04-hd",
                "swing_01"
            ]
        ),
        [
            named("player_01-uhd", "uhd"),
            named("ship_02-hd", "hd"),
            named("swing_01", "low")
        ]
    );
    // The 00 icon is shown when it is the only one.
    assert_eq!(
        shown("zero", &["player_00-uhd"]),
        [named("player_00-uhd", "uhd")]
    );
    // No sheet is named like an icon of the game: the first one of the best quality.
    assert_eq!(
        shown("custom", &["my_icons-hd", "zebra-uhd", "other-uhd"]),
        [named("other-uhd", "uhd")]
    );
    fs::create_dir_all(scratch.path().join("empty").join("icons")).expect("folder");
    assert!(shown("empty", &[]).is_empty());
}

#[test]
fn the_preview_draws_only_the_part_it_shows_and_a_run_draws_all() {
    let frame = |name: &str| (name.to_string(), soft_disc(24, [9, 90, 200]));
    let names = [
        "robot_01_01_001.png",
        "robot_01_01_2_001.png",
        "robot_01_02_001.png",
    ];
    let source: BTreeMap<String, RgbaImage> = names.into_iter().map(frame).collect();
    let style = options_with(vec![stroke(4, [255, 0, 0])]).style;
    let mut all = source.clone();
    let mut shown = source.clone();
    let (mut all_plist, mut shown_plist) = (plist_of(&names), plist_of(&names));
    let mode = PixelArtMode::Auto;
    let every = style_sheet_sprites(&mut all, &mut all_plist, &style, 1.0, mode, |_| false);
    let some = style_shown_sprites(
        &mut shown,
        &mut shown_plist,
        &style,
        1.0,
        mode,
        |_| false,
        |name| name.starts_with("robot_01_01"),
    );
    assert_eq!((every.expect("all").1, some.expect("some").1), (3, 2));
    for name in &names[..2] {
        assert_eq!(shown[*name], all[*name], "{name}");
    }
    assert_eq!(shown[names[2]], source[names[2]]);
    assert_ne!(all[names[2]], source[names[2]]);
}

#[test]
fn a_run_into_the_pack_itself_does_not_read_its_own_output_again() {
    let pack = synthetic_pack("again");
    let options = options_with(vec![stroke(3, [0, 255, 0])]);
    let first = run(pack.scratch.path(), &pack.pack, &pack.pack, options.clone()).expect("first");
    let styled_dir = pack.pack.join("icons").join(MASS_FX_OUTPUT_DIR);
    let written = tree_bytes(&styled_dir);
    assert_eq!(written.len(), 6, "three sheets, two files each");
    let second = run(pack.scratch.path(), &pack.pack, &pack.pack, options).expect("second");
    assert_eq!(first.files_seen, 3);
    assert_eq!(second.files_seen, 3, "the styled sheets were read as input");
    assert_eq!(
        tree_bytes(&styled_dir),
        written,
        "the second run drew something else"
    );
}

#[test]
fn a_run_is_refused_when_it_would_do_nothing_or_has_nothing_to_read() {
    let pack = synthetic_pack("refused");
    let output = pack.scratch.path().join("out");
    let nothing_on = run(
        pack.scratch.path(),
        &pack.pack,
        &output,
        MassFxOptions::default(),
    );
    assert!(
        matches!(nothing_on, Err(AppError::InvalidOperation(message)) if message.contains("no effect")),
        "{nothing_on:?}"
    );
    let off = StrokeEffect {
        enabled: false,
        ..StrokeEffect::default()
    };
    let only_off = run(
        pack.scratch.path(),
        &pack.pack,
        &output,
        options_with(vec![Effect::Stroke(off)]),
    );
    assert!(
        matches!(only_off, Err(AppError::InvalidOperation(_))),
        "{only_off:?}"
    );

    let no_icons = pack.scratch.path().join("empty");
    fs::create_dir_all(&no_icons).expect("folder");
    let missing = run(
        pack.scratch.path(),
        &no_icons,
        &output,
        options_with(vec![stroke(3, [0, 0, 0])]),
    );
    assert!(
        matches!(missing, Err(AppError::InvalidPath(_))),
        "{missing:?}"
    );
    assert!(
        !output.join("icons").exists(),
        "a refused run wrote something"
    );
}

#[test]
fn a_cancelled_run_stops() {
    let pack = synthetic_pack("cancel");
    let plan = OperationPlan {
        kind: OperationKind::MassFx,
        input_dir: pack.pack.to_string_lossy().into_owned(),
        output_dir: pack
            .scratch
            .path()
            .join("out")
            .to_string_lossy()
            .into_owned(),
        options: OperationOptions::MassFx(options_with(vec![stroke(3, [0, 0, 0])])),
    };
    let cancel = Arc::new(AtomicBool::new(false));
    cancel.store(true, Ordering::Relaxed);
    let result = execute_operation_plan(
        &plan,
        &layout_without_geometry_dash(pack.scratch.path()),
        |_| {},
        cancel,
    );
    assert!(matches!(result, Err(AppError::Cancelled)), "{result:?}");
}

#[test]
fn a_run_reports_its_progress_to_the_end() {
    let pack = synthetic_pack("progress");
    let plan = OperationPlan {
        kind: OperationKind::MassFx,
        input_dir: pack.pack.to_string_lossy().into_owned(),
        output_dir: pack
            .scratch
            .path()
            .join("out")
            .to_string_lossy()
            .into_owned(),
        options: OperationOptions::MassFx(options_with(vec![stroke(3, [0, 0, 0])])),
    };
    let last = Arc::new(std::sync::Mutex::new(None));
    let seen = Arc::clone(&last);
    execute_operation_plan(
        &plan,
        &layout_without_geometry_dash(pack.scratch.path()),
        move |progress| *seen.lock().unwrap() = Some(progress),
        Arc::new(AtomicBool::new(false)),
    )
    .expect("run");
    let last = last.lock().unwrap().clone().expect("progress");
    assert_eq!((last.plists_completed, last.plists_total), (3, 3));
    // Six frames, each counted when it is cut out and when it is packed.
    assert_eq!((last.sprites_completed, last.sprites_total), (12, 12));
}

pub(super) fn decode_data_url(url: &str) -> RgbaImage {
    let encoded = url
        .strip_prefix("data:image/png;base64,")
        .expect("png data url");
    let bytes = BASE64_STANDARD.decode(encoded).expect("base64");
    image::load_from_memory(&bytes).expect("png").to_rgba8()
}

#[test]
fn the_preview_shows_what_a_run_writes() {
    let pack = synthetic_pack("preview");
    let layout = layout_without_geometry_dash(pack.scratch.path());
    let options = options_with(vec![stroke(4, [255, 0, 0]), shadow(6, 5)]);
    let preview = mass_fx_preview(&pack.pack, &options, true, &layout).expect("preview");
    // One icon of every type the pack has, in the best quality.
    assert!(preview.icons.iter().all(|icon| icon.quality == "uhd"));
    let names: Vec<(&str, &str)> = preview
        .icons
        .iter()
        .map(|icon| (icon.sheet.as_str(), icon.frame.as_str()))
        .collect();
    assert_eq!(
        names,
        [
            ("player_01-uhd", "player_01_001.png"),
            ("ship_02-uhd", "ship_02_001.png")
        ]
    );
    for icon in &preview.icons {
        let (before, after) = (decode_data_url(&icon.before), decode_data_url(&icon.after));
        assert_eq!(before.dimensions(), after.dimensions(), "{}", icon.sheet);
        assert_eq!((icon.width, icon.height), after.dimensions());
        assert_ne!(before, after, "{} shows no change", icon.sheet);
        assert!(!icon.pixel_art);
    }
    // The ship has one frame, so its picture is that frame.
    let ship = &preview.icons[1];
    let expected = render_sprite(&pack.ship, &options.style, 1.0, PixelArt::SMOOTH).image;
    assert_eq!(trimmed(&decode_data_url(&ship.after)), trimmed(&expected));
    assert_eq!(trimmed(&decode_data_url(&ship.before)), trimmed(&pack.ship));
    // The icon lies at the same place in both pictures.
    let (before, after) = (decode_data_url(&ship.before), decode_data_url(&ship.after));
    let (bx, by, bw, bh) = occupied_bounds(&before).expect("before");
    let middle = after.get_pixel(bx + bw / 2, by + bh / 2);
    assert_eq!(middle.0, [255, 180, 40, 255]);
}

#[test]
fn a_preview_that_leaves_the_before_pictures_out_draws_the_same_icons() {
    let pack = synthetic_pack("preview-after-only");
    let layout = layout_without_geometry_dash(pack.scratch.path());
    let options = options_with(vec![stroke(4, [255, 0, 0]), shadow(6, 5)]);
    let both = mass_fx_preview(&pack.pack, &options, true, &layout).expect("preview");
    let after_only =
        mass_fx_preview_of(&pack.pack, &options, false, &layout, false).expect("preview");
    assert_eq!(after_only.icons.len(), both.icons.len());
    assert!(!both.icons.is_empty());
    for (shown, whole) in after_only.icons.iter().zip(&both.icons) {
        assert!(shown.before.is_empty(), "{}", shown.sheet);
        assert!(!whole.before.is_empty(), "{}", whole.sheet);
        // Everything else is the same: the styled picture, its size, how the sheet was read.
        let with_before = MassFxPreviewIcon {
            before: whole.before.clone(),
            ..shown.clone()
        };
        assert_eq!(&with_before, whole);
    }
}

#[test]
fn a_preview_drawn_from_what_the_last_one_kept_is_the_one_drawn_from_disk() {
    let pack = synthetic_pack("preview-kept");
    let layout = layout_without_geometry_dash(pack.scratch.path());
    // Styles that grow the frames by different amounts, so the picture without the style moves
    // on its canvas from one to the next; and sprite types and pixel art modes, which change the
    // frames a sheet's grid is read from.
    let mut steps = vec![
        options_with(vec![stroke(4, [255, 0, 0])]),
        options_with(vec![stroke(4, [0, 0, 255])]),
        options_with(vec![stroke(9, [255, 0, 0]), shadow(30, 12)]),
        options_with(vec![shadow(6, 5)]),
    ];
    let mut no_secondary = steps[0].clone();
    no_secondary.sprite_types.secondary = false;
    let mut no_glow = steps[2].clone();
    no_glow.sprite_types.glow = false;
    let mut as_pixel_art = steps[0].clone();
    as_pixel_art.pixel_art = PixelArtMode::On;
    steps.extend([no_secondary, no_glow, as_pixel_art]);
    // Each one asked for in turn without a reload, twice over, and then read from disk again.
    let kept: Vec<MassFxPreview> = steps
        .iter()
        .chain(steps.iter())
        .map(|options| mass_fx_preview(&pack.pack, options, false, &layout).expect("preview"))
        .collect();
    for (index, options) in steps.iter().enumerate() {
        let fresh = mass_fx_preview(&pack.pack, options, true, &layout).expect("preview");
        assert!(!fresh.icons.is_empty());
        assert_eq!(kept[index], fresh, "step {index}");
        assert_eq!(
            kept[index + steps.len()],
            fresh,
            "step {index}, the second time"
        );
    }
}

#[test]
fn previews_asked_for_at_the_same_time_are_each_the_one_asked_for_alone() {
    use std::sync::mpsc;
    use std::time::Duration;

    // The tool has one question out at a time, but a tool that is opened again while its first
    // question is out asks at once, and so does every test of this file.
    let pack = synthetic_pack("preview-at-once");
    let layout = layout_without_geometry_dash(pack.scratch.path());
    let steps = [
        options_with(vec![stroke(4, [255, 0, 0])]),
        options_with(vec![stroke(9, [0, 0, 255]), shadow(30, 12)]),
        options_with(vec![shadow(6, 5)]),
    ];
    let alone: Vec<MassFxPreview> = steps
        .iter()
        .map(|options| mass_fx_preview(&pack.pack, options, true, &layout).expect("preview"))
        .collect();
    assert!(alone.iter().all(|preview| !preview.icons.is_empty()));

    let (done, waiting) = mpsc::channel();
    for round in 0..12 {
        let (pack_dir, layout, steps) = (pack.pack.clone(), layout.clone(), steps.clone());
        let done = done.clone();
        std::thread::spawn(move || {
            let step = round % steps.len();
            // The first round reads the pack again, so that the others meet sheets nobody has
            // drawn from yet.
            let preview = mass_fx_preview(&pack_dir, &steps[step], round == 0, &layout);
            done.send((step, preview.expect("preview")))
                .expect("the test still waits");
        });
    }
    for _ in 0..12 {
        let (step, preview) = waiting
            .recv_timeout(Duration::from_secs(120))
            .expect("the previews wait for each other and never finish");
        assert_eq!(preview, alone[step], "step {step}");
    }
}

#[test]
fn the_preview_follows_a_change_of_the_game_files_without_a_reload() {
    // A sheet of the pack that has no plist of its own takes the game's plist of that name, so
    // the pack has that sheet only while the game is found.
    let library = TestLibrary::new("mass-fx-preview-game-files");
    let stem = "player_01-uhd";
    let game_icons = library.layout.resources.join("icons");
    write_icon_sheet(
        &game_icons,
        stem,
        &[("player_01_001.png", soft_disc(24, [255, 180, 40]))],
    );
    let pack = library.base().join("pack");
    fs::create_dir_all(pack.join("icons")).expect("pack icons");
    fs::copy(
        game_icons.join(format!("{stem}.png")),
        pack.join("icons").join(format!("{stem}.png")),
    )
    .expect("pack sheet");
    let options = options_with(vec![stroke(4, [255, 0, 0])]);
    let sheets = |layout: &GameFilesLayout, refresh: bool| -> Vec<String> {
        let preview = mass_fx_preview(&pack, &options, refresh, layout).expect("preview");
        preview.icons.into_iter().map(|icon| icon.sheet).collect()
    };

    // The game folder is set to a place where no game is.
    let no_game = layout_without_geometry_dash(library.base());
    assert!(sheets(&no_game, true).is_empty());
    // It is set to the game. Nothing asks for a reload, and the sheet is there.
    assert_eq!(sheets(&library.layout, false), [stem]);
    // And back.
    assert!(sheets(&no_game, false).is_empty());

    // The same holds when the folder stays what it was and the game turns up in it.
    let later = library.base().join("installed-later");
    let moved = GameFilesLayout {
        geometry_dash_dir: later.clone(),
        resources: later.join("Resources"),
        ..no_game.clone()
    };
    assert!(sheets(&moved, false).is_empty());
    write_icon_sheet(
        &later.join("Resources").join("icons"),
        stem,
        &[("player_01_001.png", soft_disc(24, [255, 180, 40]))],
    );
    fs::write(later.join("GeometryDash.exe"), b"").expect("game");
    assert_eq!(sheets(&moved, false), [stem]);
}

#[test]
fn sheets_of_one_name_in_different_folders_are_each_written_to_their_own_folder() {
    let scratch = Scratch::new("subfolders");
    let pack = scratch.path().join("pack");
    let icons = pack.join("icons");
    let stem = "player_01-uhd";
    // One sheet name in three folders, each with an icon of its own colour and size.
    let places: [(&[&str], RgbaImage); 3] = [
        (&[], soft_disc(40, [240, 40, 40])),
        (&["alt"], soft_disc(32, [40, 240, 40])),
        (&["alt", "deep"], soft_disc(24, [40, 40, 240])),
    ];
    let below = |root: &Path, parts: &[&str]| -> PathBuf {
        parts
            .iter()
            .fold(root.to_path_buf(), |dir, part| dir.join(part))
    };
    for (parts, sprite) in &places {
        write_icon_sheet(
            &below(&icons, parts),
            stem,
            &[("player_01_001.png", sprite.clone())],
        );
    }
    let output = scratch.path().join("out");
    let options = options_with(vec![stroke(4, [255, 255, 255])]);
    let report = run(scratch.path(), &pack, &output, options.clone()).expect("run");
    assert_eq!(
        (report.files_seen, report.files_processed),
        (3, 3),
        "{report:?}"
    );

    let styled_dir = styled_dir_of(&output);
    for (parts, sprite) in &places {
        let folder = below(&styled_dir, parts);
        let (_, sprites) = read_sheet(&folder, stem);
        let expected = render_sprite(sprite, &options.style, 1.0, PixelArt::SMOOTH).image;
        assert_same_picture(
            &folder.to_string_lossy(),
            &trimmed(&sprites["player_01_001.png"]),
            &trimmed(&expected),
        );
    }
    // Nothing else was written: three sheets, a plist and a picture each.
    let files = tree_bytes(&styled_dir).into_values().flatten().count();
    assert_eq!(files, 6);
}

#[test]
fn the_plan_brings_a_style_into_range_and_refuses_too_many_instances() {
    let pack = synthetic_pack("plan");
    let request = |options: Option<OperationOptions>| OperationRequest {
        kind: OperationKind::MassFx,
        input_dir: pack.pack.to_string_lossy().into_owned(),
        output_dir: pack.pack.to_string_lossy().into_owned(),
        options,
    };
    let wild = options_with(vec![Effect::Stroke(StrokeEffect {
        size: 9999,
        opacity: 250,
        ..StrokeEffect::default()
    })]);
    let plan = build_operation_plan(request(Some(OperationOptions::MassFx(wild)))).expect("plan");
    let OperationOptions::MassFx(options) = plan.options else {
        panic!("not mass fx options");
    };
    let Effect::Stroke(stroke) = &options.style.effects[0] else {
        panic!("not a stroke");
    };
    assert_eq!((stroke.size, stroke.opacity), (MAX_SIZE_PX, 100));

    let eleven = options_with(vec![stroke_effect(); 11]);
    assert!(matches!(
        build_operation_plan(request(Some(OperationOptions::MassFx(eleven)))),
        Err(AppError::InvalidOperation(_))
    ));
    let two_glows = options_with(vec![
        Effect::OuterGlow(GlowEffect::default()),
        Effect::OuterGlow(GlowEffect::default()),
    ]);
    assert!(matches!(
        build_operation_plan(request(Some(OperationOptions::MassFx(two_glows)))),
        Err(AppError::InvalidOperation(_))
    ));
    let other =
        OperationOptions::Randomizer(crate::core::contracts::RandomizerOptions { seed: None });
    assert!(matches!(
        build_operation_plan(request(Some(other))),
        Err(AppError::InvalidOperation("mass fx options mismatch"))
    ));
    let defaults = build_operation_plan(request(None)).expect("defaults");
    assert_eq!(
        defaults.options,
        OperationOptions::MassFx(MassFxOptions::default())
    );
}

fn stroke_effect() -> Effect {
    Effect::Stroke(StrokeEffect::default())
}

#[test]
fn a_request_from_the_app_is_read_as_it_is_sent() {
    let json = r##"{
        "kind": "massFx",
        "inputDir": "/packs/mine",
        "outputDir": "/packs/out",
        "options": {
            "type": "massFx",
            "scaleWithQuality": false,
            "pixelArt": "on",
            "spriteTypes": { "primary": false, "extra": true },
            "style": {
                "blending": { "blendMode": "normal", "opacity": 80, "fillOpacity": 50,
                              "channels": { "r": true, "g": false, "b": true },
                              "blendInteriorEffectsAsGroup": true, "transparencyShapesLayer": true },
                "globalLight": { "angle": 120, "altitude": 45 },
                "effects": [
                    { "type": "stroke", "enabled": true, "size": 5, "position": "center",
                      "blendMode": "linearDodge", "opacity": 90, "fillType": "gradient" },
                    { "type": "dropShadow", "distance": 12, "layerKnocksOut": false },
                    { "type": "bevelEmboss", "style": "pillowEmboss", "technique": "chiselHard" }
                ]
            }
        }
    }"##;
    let request: OperationRequest = serde_json::from_str(json).expect("request");
    let Some(OperationOptions::MassFx(options)) = request.options else {
        panic!("not mass fx options");
    };
    assert!(!options.scale_with_quality);
    // A toggle that is left out keeps its default.
    let expected = StyledSpriteTypes {
        primary: false,
        secondary: false,
        extra: true,
        glow: false,
    };
    assert_eq!(options.sprite_types, expected);
    assert_eq!(options.pixel_art, PixelArtMode::On);
    assert_eq!(options.style.blending.fill_opacity, 50);
    assert!(!options.style.blending.channels.g);
    assert_eq!(options.style.global_light.angle, 120);
    let kinds: Vec<EffectKind> = options.style.effects.iter().map(Effect::kind).collect();
    assert_eq!(
        kinds,
        [
            EffectKind::Stroke,
            EffectKind::DropShadow,
            EffectKind::BevelEmboss
        ]
    );
    let Effect::Stroke(stroke) = &options.style.effects[0] else {
        panic!("not a stroke");
    };
    assert_eq!(stroke.blend_mode, BlendMode::LinearDodge);
    // What a row leaves out keeps Photoshop's default.
    let Effect::DropShadow(shadow) = &options.style.effects[1] else {
        panic!("not a shadow");
    };
    assert_eq!((shadow.distance, shadow.size, shadow.opacity), (12, 7, 35));
    assert!(shadow.enabled && !shadow.layer_knocks_out);
    let Effect::BevelEmboss(bevel) = &options.style.effects[2] else {
        panic!("not a bevel");
    };
    assert_eq!(bevel.style, BevelStyle::PillowEmboss);
}

#[test]
fn options_from_before_the_toggles_are_read_with_the_new_defaults() {
    for skip_glow_frames in [true, false] {
        let old = serde_json::json!({
            "scaleWithQuality": false,
            "skipGlowFrames": skip_glow_frames,
            "style": { "effects": [{ "type": "stroke", "size": 5 }] }
        });
        let options: MassFxOptions = serde_json::from_value(old).expect("old options");
        assert_eq!(options.sprite_types, StyledSpriteTypes::default());
        assert!(!options.scale_with_quality);
        assert_eq!(options.style.effects.len(), 1);
    }
}

// ---------------------------------------------------------------------------------------------
// Real packs

pub(super) const PACKS_DIR_ENV: &str = "TM_MASS_FX_PACKS_DIR";
const REPORT_DIR_ENV: &str = "TM_MASS_FX_REPORT_DIR";

/// Packs with an `icons` folder: the pack's folder, and the folder inside it that holds `icons`.
pub(super) const REAL_PACKS: [(&str, &str); 5] = [
    ("technical-emiika", ""),
    ("meikyu", "Resources"),
    ("sunix-thingy-2", "Sunix Thingy 2"),
    (
        "sunix-complete-2026",
        "config/geode.texture-loader/packs/Sunix Icons",
    ),
    ("ssoh", "ssoh v3"),
];
/// Sheets of each pack every single effect is applied to.
const EFFECT_SAMPLE_SHEETS: usize = 12;

/// One style per effect of the Layer Style dialog, set strong enough to see on a small icon.
fn single_effect_styles() -> Vec<(&'static str, MassFxStyle)> {
    let style = |effect: Effect| MassFxStyle {
        effects: vec![effect],
        ..MassFxStyle::default()
    };
    vec![
        (
            "bevel-emboss",
            style(Effect::BevelEmboss(BevelEmbossEffect {
                size: 10,
                depth: 200,
                highlight_opacity: 75,
                shadow_opacity: 75,
                ..BevelEmbossEffect::default()
            })),
        ),
        ("stroke", style(stroke(6, [255, 40, 40]))),
        (
            "inner-shadow",
            style(Effect::InnerShadow(ShadowEffect {
                distance: 6,
                size: 8,
                opacity: 75,
                ..ShadowEffect::default()
            })),
        ),
        (
            "inner-glow",
            // Normal instead of Screen, so that it shows on the white frames too.
            style(Effect::InnerGlow(GlowEffect {
                size: 12,
                opacity: 75,
                blend_mode: BlendMode::Normal,
                color: [255, 60, 200],
                ..GlowEffect::default()
            })),
        ),
        (
            "satin",
            style(Effect::Satin(SatinEffect {
                opacity: 60,
                ..SatinEffect::default()
            })),
        ),
        (
            "color-overlay",
            style(Effect::ColorOverlay(ColorOverlayEffect {
                color: [40, 160, 255],
                opacity: 70,
                ..ColorOverlayEffect::default()
            })),
        ),
        (
            "gradient-overlay",
            style(Effect::GradientOverlay(GradientOverlayEffect {
                opacity: 80,
                fill: super::style::GradientFill {
                    gradient: super::style::Gradient::two_colors([255, 60, 160], [60, 220, 255]),
                    ..super::style::GradientFill::default()
                },
                ..GradientOverlayEffect::default()
            })),
        ),
        (
            "pattern-overlay",
            style(Effect::PatternOverlay(PatternOverlayEffect {
                opacity: 70,
                blend_mode: BlendMode::Multiply,
                ..PatternOverlayEffect::default()
            })),
        ),
        (
            "outer-glow",
            style(Effect::OuterGlow(GlowEffect {
                size: 14,
                spread: 10,
                opacity: 90,
                color: [80, 255, 160],
                ..GlowEffect::default()
            })),
        ),
        ("drop-shadow", style(shadow(8, 8))),
    ]
}

/// The effects together, as a pack author might stack them.
pub(super) fn combined_style() -> MassFxStyle {
    MassFxStyle {
        effects: vec![
            Effect::BevelEmboss(BevelEmbossEffect {
                size: 6,
                depth: 150,
                ..BevelEmbossEffect::default()
            }),
            stroke(3, [20, 20, 30]),
            stroke(6, [255, 255, 255]),
            Effect::InnerGlow(GlowEffect {
                size: 8,
                opacity: 40,
                ..GlowEffect::default()
            }),
            Effect::GradientOverlay(GradientOverlayEffect {
                opacity: 35,
                blend_mode: BlendMode::Overlay,
                ..GradientOverlayEffect::default()
            }),
            Effect::OuterGlow(GlowEffect {
                size: 12,
                opacity: 60,
                color: [90, 200, 255],
                ..GlowEffect::default()
            }),
            shadow(6, 8),
        ],
        ..MassFxStyle::default()
    }
}

pub(super) fn sheet_stems(icons: &Path) -> Vec<String> {
    let mut stems: Vec<String> = fs::read_dir(icons)
        .expect("icons folder")
        .filter_map(|entry| {
            let path = entry.ok()?.path();
            let is_plist = path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("plist"));
            let stem = path.file_stem()?.to_str()?.to_string();
            (is_plist && path.with_extension("png").is_file()).then_some(stem)
        })
        .collect();
    stems.sort();
    stems
}

/// Copies the sheets named in `stems` from a read-only pack to a folder a test may write to.
pub(super) fn copy_sheets(source_icons: &Path, stems: &[String], target_pack: &Path) {
    let icons = target_pack.join("icons");
    fs::create_dir_all(&icons).expect("copy folder");
    for stem in stems {
        for extension in ["plist", "png"] {
            let name = format!("{stem}.{extension}");
            fs::copy(source_icons.join(&name), icons.join(&name)).expect("copy sheet");
        }
    }
}

/// What must hold for every frame whatever the style: nothing of the icon is lost.
fn check_frame(
    name: &str,
    before: &RgbaImage,
    styled: &Styled,
    only_on_icon: bool,
) -> Result<(), String> {
    let Styled {
        image: after,
        padding,
    } = styled;
    let (pad_x, pad_y) = (padding.left, padding.top);
    if after.width() != before.width() + pad_x + padding.right
        || after.height() != before.height() + pad_y + padding.bottom
    {
        return Err(format!("{name}: the frame did not grow by its padding"));
    }
    if only_on_icon && *padding != Padding::default() {
        return Err(format!(
            "{name}: an effect that lies on the icon made the frame larger"
        ));
    }
    for (x, y, pixel) in before.enumerate_pixels() {
        let out = after.get_pixel(x + pad_x, y + pad_y);
        if only_on_icon && out[3] != pixel[3] {
            return Err(format!(
                "{name}: alpha changed at {x},{y}: {} to {}",
                pixel[3], out[3]
            ));
        }
        if out[3] < pixel[3] {
            return Err(format!(
                "{name}: the icon lost alpha at {x},{y}: {} to {}",
                pixel[3], out[3]
            ));
        }
    }
    Ok(())
}

/// Icons of the whole-pack picture, and how many pairs go in one row of it.
const WHOLE_PACK_ICONS: usize = 96;
const WHOLE_PACK_COLUMNS: usize = 8;
/// Longest side of an icon in the whole-pack picture.
const THUMBNAIL_SIDE: u32 = 88;

/// The frame of a sheet that shows the icon: the first that is not a glow or a detail layer.
fn main_frame(sprites: &BTreeMap<String, RgbaImage>) -> Option<String> {
    sprites
        .keys()
        .find(|name| SpriteType::of(name) == SpriteType::Primary)
        .or_else(|| sprites.keys().next())
        .cloned()
}

/// `picture` made small enough for the whole-pack picture; small pictures stay as they are.
fn thumbnail(picture: &RgbaImage) -> RgbaImage {
    let longest = picture.width().max(picture.height());
    if longest <= THUMBNAIL_SIDE {
        return picture.clone();
    }
    let scale = THUMBNAIL_SIDE as f32 / longest as f32;
    image::imageops::resize(
        picture,
        ((picture.width() as f32 * scale).round() as u32).max(1),
        ((picture.height() as f32 * scale).round() as u32).max(1),
        image::imageops::FilterType::Triangle,
    )
}

fn checker(width: u32, height: u32) -> RgbaImage {
    RgbaImage::from_fn(width, height, |x, y| {
        if (x / 8 + y / 8) % 2 == 0 {
            Rgba([92, 94, 104, 255])
        } else {
            Rgba([116, 118, 130, 255])
        }
    })
}

/// Rows of icons, one column per picture, on a checkerboard.
fn contact_sheet(rows: &[Vec<RgbaImage>]) -> RgbaImage {
    let cell_w = rows
        .iter()
        .flatten()
        .map(RgbaImage::width)
        .max()
        .unwrap_or(1)
        + 12;
    let cell_h = rows
        .iter()
        .flatten()
        .map(RgbaImage::height)
        .max()
        .unwrap_or(1)
        + 12;
    let columns = rows.iter().map(Vec::len).max().unwrap_or(1) as u32;
    let mut sheet = checker(cell_w * columns, cell_h * rows.len().max(1) as u32);
    for (row, pictures) in rows.iter().enumerate() {
        for (column, picture) in pictures.iter().enumerate() {
            let x = column as u32 * cell_w + (cell_w - picture.width()) / 2;
            let y = row as u32 * cell_h + (cell_h - picture.height()) / 2;
            image::imageops::overlay(&mut sheet, picture, i64::from(x), i64::from(y));
        }
    }
    sheet
}

#[test]
fn every_effect_and_a_whole_pack_run_on_real_packs() {
    let Some(packs_dir) = std::env::var_os(PACKS_DIR_ENV)
        .map(PathBuf::from)
        .filter(|dir| dir.is_dir())
    else {
        eprintln!("{PACKS_DIR_ENV} is not set; skipping the real pack tests");
        return;
    };
    let report_dir = std::env::var_os(REPORT_DIR_ENV).map(PathBuf::from);
    if let Some(dir) = &report_dir {
        fs::create_dir_all(dir).expect("report folder");
    }
    let scratch = Scratch::new("real-packs");
    let layout = layout_without_geometry_dash(scratch.path());
    let styles = single_effect_styles();
    let mut lines = vec![
        "| Pack | Sheets | Frames styled | Other frames kept | Pixel-art sheets | Whole pack, combined style | Single effects on a sample |".to_string(),
        "|---|---|---|---|---|---|---|".to_string(),
    ];
    let mut failures: Vec<String> = Vec::new();
    let mut notes: Vec<String> = Vec::new();
    let mut tested = 0usize;

    for (pack_name, inner) in REAL_PACKS {
        let source_icons = packs_dir.join(pack_name).join(inner).join("icons");
        if !source_icons.is_dir() {
            eprintln!(
                "{pack_name}: no icons folder at {}; skipped",
                source_icons.display()
            );
            continue;
        }
        tested += 1;
        let stems = sheet_stems(&source_icons);
        let pack = scratch.path().join(pack_name);
        copy_sheets(&source_icons, &stems, &pack);

        // The whole pack with the combined style, through the app's own run.
        let output = scratch.path().join(format!("{pack_name}-out"));
        let options = MassFxOptions {
            style: combined_style(),
            ..MassFxOptions::default()
        };
        let started = Instant::now();
        let report = match run(scratch.path(), &pack, &output, options.clone()) {
            Ok(report) => report,
            Err(err) => {
                failures.push(format!("{pack_name}: the whole-pack run failed: {err}"));
                continue;
            }
        };
        let elapsed = started.elapsed();
        // A sheet that is not written must be one the run reported a warning for.
        let reported = report
            .issues
            .iter()
            .filter(|issue| issue.level == ReportLevel::Warning)
            .count();
        let missing = report.files_seen - report.files_processed;
        if report.files_seen == 0 || missing > reported {
            failures.push(format!(
                "{pack_name}: {} of {} sheets written, {reported} warnings",
                report.files_processed, report.files_seen
            ));
        }
        for issue in &report.issues {
            if issue.level == ReportLevel::Error {
                failures.push(format!("{pack_name}: {}", issue.message));
            }
        }
        let mut warnings: BTreeMap<String, usize> = BTreeMap::new();
        for issue in &report.issues {
            if issue.level == ReportLevel::Warning {
                let kind: String = issue.message.chars().take(70).collect();
                *warnings.entry(kind).or_default() += 1;
            }
        }
        for (kind, count) in &warnings {
            notes.push(format!("{pack_name}: {count} x warning \"{kind}\""));
        }
        let summary = report
            .issues
            .iter()
            .find(|issue| issue.message.starts_with("Mass FX styled"))
            .map(|issue| issue.message.clone())
            .unwrap_or_default();
        let number_before = |marker: &str| -> String {
            summary
                .split(marker)
                .next()
                .and_then(|head| head.split_whitespace().last())
                .unwrap_or("?")
                .to_string()
        };

        // Every sheet that was written can be read again and holds the frames it held.
        let styled_dir = styled_dir_of(&output);
        let step = (stems.len() / 24).max(1);
        for stem in stems.iter().step_by(step) {
            let (_, before) = read_sheet(&pack.join("icons"), stem);
            if !styled_dir.join(format!("{stem}.plist")).is_file() {
                // A sheet with no frames is reported and not written.
                continue;
            }
            let (_, after) = read_sheet(&styled_dir, stem);
            if before.keys().ne(after.keys()) {
                failures.push(format!(
                    "{pack_name}/{stem}: the frames of the styled sheet differ"
                ));
            }
            for (name, sprite) in &before {
                if options.sprite_types.includes(SpriteType::of(name)) {
                    continue;
                }
                // Packing clears stray single pixels, as every tool that packs a sheet does.
                let kept = trimmed(&clear_orthogonally_isolated_pixels(sprite));
                if let Some(difference) = picture_difference(&trimmed(&after[name]), &kept) {
                    failures.push(format!(
                        "{pack_name}/{stem}/{name}: the frame changed: {difference}"
                    ));
                }
            }
        }

        // Every effect on its own, on the first sheets of the pack.
        let sample: Vec<String> = stems.iter().take(EFFECT_SAMPLE_SHEETS).cloned().collect();
        let mut frames_checked = 0usize;
        for stem in &sample {
            let (_, sprites) = read_sheet(&pack.join("icons"), stem);
            for (label, style) in &styles {
                let only_on_icon = !matches!(*label, "stroke" | "outer-glow" | "drop-shadow");
                for (name, sprite) in &sprites {
                    if occupied_bounds(sprite).is_none() {
                        continue;
                    }
                    let styled = render_sprite(sprite, style, 1.0, PixelArt::SMOOTH);
                    frames_checked += 1;
                    if let Err(message) = check_frame(name, sprite, &styled, only_on_icon) {
                        failures.push(format!("{pack_name}/{stem} {label}: {message}"));
                    }
                    if styled.image == *sprite {
                        // Fully flat or tiny frames can come out the same; anything else is a miss.
                        let (_, _, w, h) = occupied_bounds(sprite).unwrap_or((0, 0, 0, 0));
                        if w > 8 && h > 8 && !matches!(*label, "satin" | "pattern-overlay") {
                            failures.push(format!("{pack_name}/{stem}/{name} {label}: no change"));
                        }
                    }
                }
            }
        }

        // Pictures for the eye: the original and every effect, then the combination.
        if let Some(dir) = &report_dir {
            let mut rows: Vec<Vec<RgbaImage>> = Vec::new();
            let columns: Vec<MassFxStyle> = styles
                .iter()
                .map(|(_, style)| style.clone())
                .chain([combined_style()])
                .collect();
            let mut originals_done = false;
            for style in &columns {
                let options = MassFxOptions {
                    style: style.clone(),
                    ..MassFxOptions::default()
                };
                let preview = mass_fx_preview(&pack, &options, false, &layout)
                    .expect("preview of a real pack");
                if !originals_done {
                    rows = preview
                        .icons
                        .iter()
                        .map(|icon| vec![decode_data_url(&icon.before)])
                        .collect();
                    originals_done = true;
                }
                for (row, icon) in rows.iter_mut().zip(&preview.icons) {
                    row.push(decode_data_url(&icon.after));
                }
            }
            contact_sheet(&rows)
                .save(dir.join(format!("contact-{pack_name}.png")))
                .expect("contact sheet");

            // The whole pack: icons from one end of the pack to the other, each as it was (left)
            // and as the run wrote it (right).
            let written: Vec<&String> = stems
                .iter()
                .filter(|stem| styled_dir.join(format!("{stem}.plist")).is_file())
                .collect();
            let step = written.len().div_ceil(WHOLE_PACK_ICONS).max(1);
            let pairs: Vec<Vec<RgbaImage>> = written
                .iter()
                .step_by(step)
                .filter_map(|stem| {
                    let (_, before) = read_sheet(&pack.join("icons"), stem);
                    let (_, after) = read_sheet(&styled_dir, stem);
                    let frame = main_frame(&before)?;
                    Some(vec![
                        thumbnail(&before[&frame]),
                        thumbnail(after.get(&frame)?),
                    ])
                })
                .collect();
            let rows: Vec<Vec<RgbaImage>> = pairs
                .chunks(WHOLE_PACK_COLUMNS)
                .map(|chunk| chunk.iter().flatten().cloned().collect())
                .collect();
            contact_sheet(&rows)
                .save(dir.join(format!("whole-pack-{pack_name}.png")))
                .expect("whole pack sheet");
        }

        lines.push(format!(
            "| {pack_name} | {} | {} | {} | {} | {:.1} s, {} of {} sheets written | {} effects x {} sheets, {} frames checked |",
            stems.len(),
            number_before(" frames in"),
            number_before(" frames of other"),
            number_before(" sheets drawn"),
            elapsed.as_secs_f32(),
            report.files_processed,
            report.files_seen,
            styles.len(),
            sample.len(),
            frames_checked,
        ));
    }

    let table = lines.join("\n");
    println!("{table}\n{}", notes.join("\n"));
    if let Some(dir) = &report_dir {
        let profile = if cfg!(debug_assertions) {
            "debug"
        } else {
            "release"
        };
        fs::write(
            dir.join(format!("real-pack-results-{profile}.md")),
            format!(
                "{table}\n\nNotes:\n{}\n\nFailures: {}\n{}\n",
                notes.join("\n"),
                failures.len(),
                failures.join("\n")
            ),
        )
        .expect("results");
    }
    assert!(
        tested > 0,
        "no pack of {REAL_PACKS:?} was found in {}",
        packs_dir.display()
    );
    assert!(
        failures.is_empty(),
        "{} failures:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

// ---------------------------------------------------------------------------------------------
// Loose pixels, placement and memory (tm2-019)

/// Effects that would each draw something around a loose pixel or on it.
fn effects_around_a_pixel() -> Vec<(&'static str, Effect)> {
    vec![
        ("stroke", stroke(3, [255, 0, 0])),
        (
            "outer glow",
            Effect::OuterGlow(GlowEffect {
                size: 6,
                ..GlowEffect::default()
            }),
        ),
        ("drop shadow", shadow(7, 4)),
        (
            "outer bevel",
            Effect::BevelEmboss(BevelEmbossEffect {
                style: BevelStyle::OuterBevel,
                ..BevelEmbossEffect::default()
            }),
        ),
        (
            "color overlay",
            Effect::ColorOverlay(ColorOverlayEffect::default()),
        ),
        ("inner shadow", Effect::InnerShadow(ShadowEffect::default())),
    ]
}

/// An icon in the middle of a frame with room around it.
pub(super) fn roomy_icon() -> RgbaImage {
    let mut frame = RgbaImage::new(80, 72);
    image::imageops::replace(&mut frame, &soft_disc(30, [240, 200, 90]), 24, 20);
    frame
}

/// The same icon with loose pixels: one far from it, and a diagonal pair.
pub(super) fn with_loose_pixels(icon: &RgbaImage) -> RgbaImage {
    let mut frame = icon.clone();
    for (x, y, alpha) in [(4, 5, 255), (70, 60, 90), (71, 61, 255)] {
        assert_eq!(frame.get_pixel(x, y)[3], 0);
        frame.put_pixel(x, y, Rgba([255, 255, 255, alpha]));
    }
    frame
}

fn plist_of(names: &[&str]) -> plist::Value {
    let frames = names.iter().map(|name| {
        (
            name.to_string(),
            plist::Value::Dictionary(plist::Dictionary::new()),
        )
    });
    let root = [(
        "frames".to_string(),
        plist::Value::Dictionary(frames.collect()),
    )];
    plist::Value::Dictionary(root.into_iter().collect())
}

/// The frames of a sheet as `style_sheet_sprites` leaves them.
fn styled_sheet(
    frames: &[(&str, RgbaImage)],
    effects: Vec<Effect>,
    mode: PixelArtMode,
) -> (BTreeMap<String, RgbaImage>, PixelArt) {
    let mut sprites: BTreeMap<String, RgbaImage> = frames
        .iter()
        .map(|(name, sprite)| (name.to_string(), sprite.clone()))
        .collect();
    let mut plist_root = plist_of(&frames.iter().map(|(name, _)| *name).collect::<Vec<_>>());
    let style = options_with(effects).style;
    let (pixel_art, _) =
        style_sheet_sprites(&mut sprites, &mut plist_root, &style, 1.0, mode, |name| {
            name.contains("_glow_")
        })
        .expect("a small sheet");
    (sprites, pixel_art)
}

#[test]
fn a_loose_pixel_gets_no_stroke_glow_or_shadow() {
    let clean = roomy_icon();
    let dirty = with_loose_pixels(&clean);
    for (label, effect) in effects_around_a_pixel() {
        let name = "player_01_001.png";
        let (from_clean, _) = styled_sheet(
            &[(name, clean.clone())],
            vec![effect.clone()],
            PixelArtMode::Off,
        );
        let (from_dirty, _) = styled_sheet(
            &[(name, dirty.clone())],
            vec![effect.clone()],
            PixelArtMode::Off,
        );
        assert_eq!(
            from_dirty[name], from_clean[name],
            "{label}: a loose pixel shows"
        );
        assert_ne!(from_clean[name], clean, "{label}: nothing was drawn");

        // Without the cleanup every one of these effects shows the loose pixels.
        let style = options_with(vec![effect]).style;
        let uncleaned = render_sprite(&dirty, &style, 1.0, PixelArt::SMOOTH);
        assert_ne!(
            uncleaned.image, from_clean[name],
            "{label}: the test proves nothing"
        );
    }
}

#[test]
fn loose_pixels_are_cleared_in_each_frame_on_its_own() {
    // The same place is loose in one frame and part of the icon in the other.
    let speck = with_loose_pixels(&roomy_icon());
    let solid = RgbaImage::from_pixel(80, 72, Rgba([20, 40, 60, 255]));
    let glow = speck.clone();
    let (sprites, _) = styled_sheet(
        &[
            ("robot_01_01_001.png", speck),
            ("robot_01_02_001.png", solid.clone()),
            ("robot_01_01_glow_001.png", glow.clone()),
        ],
        vec![stroke(3, [255, 0, 0])],
        PixelArtMode::Off,
    );
    let style = options_with(vec![stroke(3, [255, 0, 0])]).style;
    let expected = |sprite: &RgbaImage| render_sprite(sprite, &style, 1.0, PixelArt::SMOOTH).image;
    assert_eq!(sprites["robot_01_01_001.png"], expected(&roomy_icon()));
    assert_eq!(sprites["robot_01_02_001.png"], expected(&solid));
    assert_eq!(
        sprites["robot_01_01_glow_001.png"], glow,
        "a skipped frame is not touched"
    );
}

/// A checker of ten blocks a side, each `block` pixels wide, in the middle of its frame, with one
/// more block that touches it only at a corner.
fn blocks_with_a_corner_block(block: u32) -> RgbaImage {
    RgbaImage::from_fn(16 * block, 16 * block, |x, y| {
        let (cx, cy) = (x / block, y / block);
        match (cx, cy) {
            (3..=12, 3..=12) if (cx + cy) % 2 == 0 => Rgba([200, 40, 40, 255]),
            (3..=12, 3..=12) => Rgba([40, 40, 200, 255]),
            (13, 13) => Rgba([250, 220, 10, 255]),
            _ => Rgba([0; 4]),
        }
    })
}

#[test]
fn a_loose_pixel_does_not_hide_the_grid_of_pixel_art_and_a_single_block_stays() {
    let name = "player_01_001.png";
    let art = blocks_with_a_corner_block(4);
    let mut dirty = art.clone();
    dirty.put_pixel(1, 2, Rgba([255, 255, 255, 255]));
    let effects = vec![stroke(4, [255, 255, 255])];
    let (from_art, grid) =
        styled_sheet(&[(name, art.clone())], effects.clone(), PixelArtMode::Auto);
    let (from_dirty, dirty_grid) = styled_sheet(&[(name, dirty)], effects, PixelArtMode::Auto);
    assert_eq!((grid.block, dirty_grid.block), (4, 4));
    assert_eq!(from_dirty[name], from_art[name]);
    // One block is a loose pixel on the grid but a detail of the art.
    assert!(from_art[name]
        .pixels()
        .any(|pixel| pixel.0 == [250, 220, 10, 255]));
}

#[test]
fn neither_a_run_nor_the_preview_shows_a_loose_pixel() {
    let scratch = Scratch::new("loose");
    let clean = roomy_icon();
    let frames = |sprite: &RgbaImage| {
        [
            ("bird_01_001.png", sprite.clone()),
            ("bird_01_2_001.png", sprite.clone()),
            ("bird_01_3_001.png", sprite.clone()),
            ("bird_01_extra_001.png", sprite.clone()),
            ("bird_01_glow_001.png", sprite.clone()),
        ]
    };
    let options = MassFxOptions {
        sprite_types: ALL_SPRITE_TYPES,
        ..options_with(vec![stroke(3, [255, 0, 0]), shadow(9, 4)])
    };
    let layout = layout_without_geometry_dash(scratch.path());
    let results: Vec<_> = [
        ("clean", clean.clone()),
        ("dirty", with_loose_pixels(&clean)),
    ]
    .into_iter()
    .map(|(label, sprite)| {
        let pack = scratch.path().join(label);
        let output = scratch.path().join(format!("{label}-out"));
        write_icon_sheet(&pack.join("icons"), "bird_01-uhd", &frames(&sprite));
        run(scratch.path(), &pack, &output, options.clone()).expect("run");
        let styled = styled_dir_of(&output);
        let written = tree_bytes(&styled);
        let preview = mass_fx_preview(&pack, &options, true, &layout).expect("preview");
        (written, trimmed(&decode_data_url(&preview.icons[0].after)))
    })
    .collect();
    assert!(!results[0].0.is_empty());
    assert_eq!(results[1].0, results[0].0, "the run wrote something else");
    assert_eq!(
        results[1].1, results[0].1,
        "the preview shows something else"
    );
}

/// A frame as it was styled when every side grew by the furthest reach of the style.
fn evenly_styled(sprite: &RgbaImage, style: &MassFxStyle, block: u32) -> RgbaImage {
    let options = RenderOptions {
        pixel_scale: 1.0 / block as f32,
        hard_edges: block > 1,
    };
    let even = style_extent(style, options.pixel_scale);
    let (left, top, width, height) = occupied_bounds(sprite).expect("an icon");
    let small = if block > 1 {
        RgbaImage::from_fn(width / block, height / block, |x, y| {
            *sprite.get_pixel(left + x * block, top + y * block)
        })
    } else {
        sprite.clone()
    };
    let drawn = draw_padded(&small, style, options, Padding::even(even));
    if block == 1 {
        return drawn;
    }
    let grown = 2 * even * block;
    let mut out = RgbaImage::new(sprite.width() + grown, sprite.height() + grown);
    for (x, y, pixel) in out.enumerate_pixels_mut() {
        if x >= left && y >= top {
            let at = ((x - left) / block, (y - top) / block);
            if at.0 < drawn.width() && at.1 < drawn.height() {
                *pixel = *drawn.get_pixel(at.0, at.1);
            }
        }
    }
    out
}

#[test]
fn a_packed_sheet_is_the_one_even_padding_gave_offsets_included() {
    let scratch = Scratch::new("even");
    let art = blocks_with_a_corner_block(4);
    let smooth = [
        ("player_01_001.png", soft_disc(41, [240, 240, 240])),
        (
            "player_01_2_001.png",
            RgbaImage::from_pixel(24, 20, Rgba([90, 200, 255, 255])),
        ),
        ("player_01_extra_001.png", roomy_icon()),
    ];
    let blocky = [("ship_02_001.png", art)];
    for (label, frames, block) in [("smooth", &smooth[..], 1), ("blocky", &blocky[..], 4)] {
        let folder = scratch.path().join(label);
        write_icon_sheet(&folder, "sheet-uhd", frames);
        for (angle, distance, size) in [(90, 30, 5), (0, 17, 0), (-135, 44, 9), (20, 12, 3)] {
            let style = MassFxStyle {
                effects: vec![
                    stroke(4, [255, 0, 0]),
                    Effect::DropShadow(ShadowEffect {
                        angle,
                        distance,
                        size,
                        opacity: 80,
                        use_global_light: false,
                        ..ShadowEffect::default()
                    }),
                ],
                ..MassFxStyle::default()
            };
            let pack = |plist_root: &mut plist::Value,
                        sprites: &mut BTreeMap<String, RgbaImage>| {
                let merger = phase_defaults().merger;
                let (atlas, ..) =
                    merge_plist_from_memory(plist_root, sprites, "sheet-uhd", &merger, &mut |_| {})
                        .expect("pack");
                atlas
            };
            let (mut plist_root, mut sprites) = read_sheet(&folder, "sheet-uhd");
            let (mut even_plist, mut even_sprites) = (plist_root.clone(), sprites.clone());

            let (pixel_art, _) = style_sheet_sprites(
                &mut sprites,
                &mut plist_root,
                &style,
                1.0,
                PixelArtMode::Auto,
                |_| false,
            )
            .expect("a small sheet");
            assert_eq!(pixel_art.block, block, "{label}");
            for sprite in even_sprites.values_mut() {
                *sprite = evenly_styled(sprite, &style, block);
            }

            let atlas = pack(&mut plist_root, &mut sprites);
            let even_atlas = pack(&mut even_plist, &mut even_sprites);
            let case = format!("{label}, {distance} px at {angle} degrees");
            assert_eq!(plist_root, even_plist, "{case}");
            assert_same_picture(&case, &atlas, &even_atlas);
        }
    }
}

/// How far the picture of a preview has moved between before and after: where the icon's own
/// colour starts in each.
fn first_pixel_of(picture: &RgbaImage, color: [u8; 3]) -> (u32, u32) {
    let own = |pixel: &Rgba<u8>| pixel[3] == 255 && [pixel[0], pixel[1], pixel[2]] == color;
    let found = picture
        .enumerate_pixels()
        .filter(|(_, _, pixel)| own(pixel));
    let at: Vec<(u32, u32)> = found.map(|(x, y, _)| (x, y)).collect();
    let left = at.iter().map(|at| at.0).min().expect("the icon's colour");
    let top = at.iter().map(|at| at.1).min().expect("the icon's colour");
    (left, top)
}

#[test]
fn the_preview_keeps_the_icon_in_place_under_a_far_shadow() {
    let pack = synthetic_pack("preview-place");
    let layout = layout_without_geometry_dash(pack.scratch.path());
    for angle in [90, 0, -135] {
        let mut options = options_with(vec![shadow(60, 4)]);
        options.style.global_light.angle = angle;
        let preview = mass_fx_preview(&pack.pack, &options, true, &layout).expect("preview");
        // A stack of two layers, and an icon of one frame.
        for (icon, color) in preview.icons.iter().zip([[240, 240, 240], [255, 180, 40]]) {
            let (before, after) = (decode_data_url(&icon.before), decode_data_url(&icon.after));
            assert_eq!(before.dimensions(), after.dimensions());
            assert_eq!(
                first_pixel_of(&before, color),
                first_pixel_of(&after, color),
                "{} moved with the light at {angle}",
                icon.sheet
            );
        }
    }
}

/// Shadows as far as they go towards every side: more than the memory limit allows.
pub(super) fn far_shadows_all_around() -> Vec<Effect> {
    [45, 135, -45, -135]
        .into_iter()
        .map(|angle| {
            Effect::DropShadow(ShadowEffect {
                angle,
                use_global_light: false,
                distance: MAX_DISTANCE_PX,
                size: MAX_SIZE_PX,
                ..ShadowEffect::default()
            })
        })
        .collect()
}

#[test]
fn a_style_over_the_memory_limit_is_refused_before_anything_is_drawn() {
    let name = "player_01_001.png";
    let icon = soft_disc(100, [240, 240, 240]);
    let mut sprites = BTreeMap::from([(name.to_string(), icon.clone())]);
    let mut plist_root = plist_of(&[name]);
    let untouched = plist_root.clone();
    let style = options_with(far_shadows_all_around()).style;
    let outcome = style_sheet_sprites(
        &mut sprites,
        &mut plist_root,
        &style,
        1.0,
        PixelArtMode::Off,
        |_| false,
    );
    assert_eq!(outcome, Err(StyleTooLarge));
    assert_eq!(sprites[name], icon);
    assert_eq!(plist_root, untouched);
}

#[test]
fn a_style_no_sheet_has_room_for_fails_the_run_and_the_preview() {
    let pack = synthetic_pack("too-far");
    let output = pack.scratch.path().join("out");
    let options = MassFxOptions {
        // At half the pixel values the HD sheet would have room.
        scale_with_quality: false,
        ..options_with(far_shadows_all_around())
    };
    let expected = AppError::InvalidOperation(STYLE_TOO_LARGE_MESSAGE);
    let outcome = run(pack.scratch.path(), &pack.pack, &output, options.clone());
    assert_eq!(outcome.expect_err("refused"), expected);
    let layout = layout_without_geometry_dash(pack.scratch.path());
    let preview = mass_fx_preview(&pack.pack, &options, true, &layout);
    assert_eq!(preview.expect_err("refused"), expected);
}

#[test]
fn a_sheet_that_would_get_too_large_is_left_out_and_reported() {
    let scratch = Scratch::new("many");
    let icons = scratch.path().join("pack").join("icons");
    write_icon_sheet(
        &icons,
        "ship_02-uhd",
        &[("ship_02_001.png", soft_disc(30, [255, 180, 40]))],
    );
    // Each of these frames is cheap, at 246 x 846 pixels once it is styled. All of them together
    // are over the limit of a sheet.
    let names: Vec<String> = (0..400)
        .map(|index| format!("part_{index:03}_001.png"))
        .collect();
    let dot = RgbaImage::from_pixel(4, 4, Rgba([200, 10, 10, 255]));
    let frames: Vec<(&str, RgbaImage)> = names
        .iter()
        .map(|name| (name.as_str(), dot.clone()))
        .collect();
    write_icon_sheet(&icons, "backup-uhd", &frames);

    let output = scratch.path().join("out");
    let options = options_with(vec![shadow(600, 120)]);
    let report = run(
        scratch.path(),
        &scratch.path().join("pack"),
        &output,
        options,
    )
    .expect("run");
    assert_eq!((report.files_seen, report.files_processed), (2, 1));
    let warnings: Vec<_> = report
        .issues
        .iter()
        .filter(|issue| issue.level == ReportLevel::Warning)
        .collect();
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    assert_eq!(warnings[0].file.as_deref(), Some("backup-uhd.plist"));
    assert!(warnings[0].message.contains(STYLE_TOO_LARGE_MESSAGE));
    let styled = styled_dir_of(&output);
    assert!(styled.join("ship_02-uhd.png").is_file());
    assert!(!styled.join("backup-uhd.png").exists());
}
