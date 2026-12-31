//! A repack keeps every sprite's canvas and its place on it (tm2-026, phase 0).
//!
//! In the game a menu button is as large as its sprite's canvas (`spriteSourceSize`), and the
//! sprite is drawn `spriteOffset` away from the middle of that canvas. Before tm2-026 the splitter
//! and the merger both wrote the size of the sprite over the canvas, so a repacked button with a
//! transparent border came out smaller and its neighbors in a menu moved.
//!
//! The tests build their own sheets. They compare where each visible pixel lands on its canvas
//! before and after a repack: [`placed_pixels`].
//!
//! The last test reads the game's own sheets, which are not part of the repository:
//! `TM2_VANILLA_RESOURCES_DIR` names the game's `Resources` folder, and without it the test
//! returns at once. The folder is only read.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use image::imageops::rotate90;
use image::{Rgba, RgbaImage};
use plist::{Dictionary, Value};

use crate::core::contracts::{MergerOptions, SplitterOptions};
use crate::core::discovery::SheetCandidate;
use crate::core::mass_fx::pixel_art::style_sheet_sprites;
use crate::core::mass_fx::style::{Effect, MassFxStyle, PixelArtMode, ShadowEffect, StrokeEffect};
use crate::core::merger::{
    merge_one_plist_file, merge_plist_from_memory, merge_plist_from_memory_keeping,
};
use crate::core::plist::{frame_canvas_size, scale_canvas_side, set_frame_canvas_size};
use crate::core::porter::{downscale_sprites, scale_plist_geometry};
use crate::core::splitter::{
    extract_frame_image, split_sheet_candidate, split_sheet_candidate_memory,
};

struct Scratch(PathBuf);

impl Scratch {
    fn new(label: &str) -> Self {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "tm2-canvas-{label}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("scratch folder");
        Self(dir)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// One frame of a test sheet, as the game's sheets store it.
struct Frame {
    name: &'static str,
    /// The drawing, upright and without a transparent border.
    art: RgbaImage,
    canvas: (u32, u32),
    /// `spriteOffset`: from the middle of the canvas to the middle of the drawing, y up.
    offset: (f32, f32),
    /// Stored a quarter turn clockwise in the atlas.
    rotated: bool,
}

/// An opaque drawing in which every pixel has its own color, so a moved or turned drawing never
/// compares equal.
fn opaque_art(width: u32, height: u32, seed: u8) -> RgbaImage {
    RgbaImage::from_fn(width, height, |x, y| {
        Rgba([seed, (x * 7 + 3) as u8, (y * 11 + 5) as u8, 255])
    })
}

/// The frames every round trip is checked on: a drawing that fills its canvas, a trimmed one, one
/// whose offset ends in a half, one stored turned, one with a canvas of odd sides, and one that
/// is larger than its canvas (the game has two of those).
fn frames() -> Vec<Frame> {
    vec![
        Frame {
            name: "full_001.png",
            art: opaque_art(20, 12, 10),
            canvas: (20, 12),
            offset: (0.0, 0.0),
            rotated: false,
        },
        Frame {
            name: "trimmed_001.png",
            art: opaque_art(10, 8, 20),
            canvas: (40, 30),
            offset: (5.0, -3.0),
            rotated: false,
        },
        Frame {
            name: "half_001.png",
            art: opaque_art(10, 9, 30),
            canvas: (41, 30),
            offset: (2.5, 1.5),
            rotated: false,
        },
        Frame {
            name: "turned_001.png",
            art: opaque_art(6, 14, 40),
            canvas: (24, 36),
            offset: (-4.0, 6.0),
            rotated: true,
        },
        Frame {
            name: "odd_001.png",
            art: opaque_art(7, 5, 50),
            canvas: (369, 125),
            offset: (-100.0, 40.0),
            rotated: false,
        },
        Frame {
            name: "larger_001.png",
            art: opaque_art(12, 10, 60),
            canvas: (8, 8),
            offset: (0.0, 0.0),
            rotated: false,
        },
    ]
}

fn pair(a: impl std::fmt::Display, b: impl std::fmt::Display) -> Value {
    Value::String(format!("{{{a},{b}}}"))
}

/// Writes `{stem}.png` and `{stem}.plist` with the frames one below the other. `format` is the
/// plist's `metadata.format`: 3 as the game writes it, 2 with the older key names.
fn write_sheet(folder: &Path, stem: &str, frames: &[Frame], format: u8) -> SheetCandidate {
    fs::create_dir_all(folder).expect("sheet folder");
    let stored: Vec<RgbaImage> = frames
        .iter()
        .map(|frame| {
            if frame.rotated {
                rotate90(&frame.art)
            } else {
                frame.art.clone()
            }
        })
        .collect();
    let width = stored.iter().map(RgbaImage::width).max().unwrap_or(1);
    let height: u32 = stored.iter().map(|image| image.height() + 1).sum();
    let mut atlas = RgbaImage::new(width, height.max(1));
    let mut dict = Dictionary::new();
    let mut y = 0;
    for (frame, image) in frames.iter().zip(&stored) {
        image::imageops::replace(&mut atlas, image, 0, i64::from(y));
        let (art_w, art_h) = frame.art.dimensions();
        let mut entry = Dictionary::new();
        if format == 2 {
            entry.insert(
                "frame".to_string(),
                Value::String(format!("{{{{0,{y}}},{{{art_w},{art_h}}}}}")),
            );
            entry.insert("offset".to_string(), pair(frame.offset.0, frame.offset.1));
            entry.insert("rotated".to_string(), Value::Boolean(frame.rotated));
            entry.insert(
                "sourceColorRect".to_string(),
                Value::String(format!("{{{{0,0}},{{{art_w},{art_h}}}}}")),
            );
            entry.insert(
                "sourceSize".to_string(),
                pair(frame.canvas.0, frame.canvas.1),
            );
        } else {
            entry.insert("aliases".to_string(), Value::Array(Vec::new()));
            entry.insert(
                "spriteOffset".to_string(),
                pair(frame.offset.0, frame.offset.1),
            );
            entry.insert("spriteSize".to_string(), pair(art_w, art_h));
            entry.insert(
                "spriteSourceSize".to_string(),
                pair(frame.canvas.0, frame.canvas.1),
            );
            entry.insert(
                "textureRect".to_string(),
                Value::String(format!("{{{{0,{y}}},{{{art_w},{art_h}}}}}")),
            );
            entry.insert("textureRotated".to_string(), Value::Boolean(frame.rotated));
        }
        dict.insert(frame.name.to_string(), Value::Dictionary(entry));
        y += image.height() + 1;
    }
    let mut metadata = Dictionary::new();
    metadata.insert(
        "format".to_string(),
        Value::Integer(i64::from(format).into()),
    );
    metadata.insert(
        "textureFileName".to_string(),
        Value::String(format!("{stem}.png")),
    );
    metadata.insert("size".to_string(), pair(atlas.width(), atlas.height()));
    let mut root = Dictionary::new();
    root.insert("frames".to_string(), Value::Dictionary(dict));
    root.insert("metadata".to_string(), Value::Dictionary(metadata));

    let png_path = folder.join(format!("{stem}.png"));
    let plist_path = folder.join(format!("{stem}.plist"));
    atlas.save(&png_path).expect("sheet png");
    Value::Dictionary(root)
        .to_file_xml(&plist_path)
        .expect("sheet plist");
    SheetCandidate {
        stem: stem.to_string(),
        relative_dir: PathBuf::new(),
        plist_path,
        png_path,
    }
}

fn merger_options() -> MergerOptions {
    MergerOptions {
        include_outside_plist_files: false,
        dimensions: None,
        sheet_concurrency: 1,
    }
}

fn splitter_options() -> SplitterOptions {
    SplitterOptions {
        sheet_concurrency: 1,
        skip_icons: false,
    }
}

fn frame_of<'a>(plist_root: &'a Value, name: &str) -> &'a Dictionary {
    plist_root
        .as_dictionary()
        .and_then(|root| root.get("frames"))
        .and_then(Value::as_dictionary)
        .and_then(|frames| frames.get(name))
        .and_then(Value::as_dictionary)
        .unwrap_or_else(|| panic!("frame {name}"))
}

fn frame_of_mut<'a>(plist_root: &'a mut Value, name: &str) -> &'a mut Dictionary {
    plist_root
        .as_dictionary_mut()
        .and_then(|root| root.get_mut("frames"))
        .and_then(Value::as_dictionary_mut)
        .and_then(|frames| frames.get_mut(name))
        .and_then(Value::as_dictionary_mut)
        .unwrap_or_else(|| panic!("frame {name}"))
}

fn numbers(frame: &Dictionary, key: &str) -> Vec<f32> {
    frame
        .get(key)
        .and_then(Value::as_string)
        .unwrap_or_else(|| panic!("frame has no {key}"))
        .split(|ch: char| matches!(ch, '{' | '}' | ','))
        .filter(|part| !part.trim().is_empty())
        .map(|part| part.trim().parse().expect("number"))
        .collect()
}

/// Where each visible pixel of a drawing is on its canvas: twice its distance from the middle of
/// the canvas (so a half pixel is a whole number), x to the right and y down, and its color.
type Placed = BTreeMap<(i32, i32), [u8; 4]>;

fn placed(art: &RgbaImage, offset: (f32, f32)) -> Placed {
    let left = (offset.0 * 2.0).round() as i32 - art.width() as i32;
    let top = -(offset.1 * 2.0).round() as i32 - art.height() as i32;
    art.enumerate_pixels()
        .filter(|(_, _, pixel)| pixel[3] > 0)
        .map(|(x, y, pixel)| ((left + 2 * x as i32, top + 2 * y as i32), pixel.0))
        .collect()
}

/// [`placed`] for a frame of a merged sheet, which the merger never stores turned.
fn placed_pixels(atlas: &RgbaImage, plist_root: &Value, name: &str) -> Placed {
    let frame = frame_of(plist_root, name);
    assert_eq!(
        frame.get("textureRotated").and_then(Value::as_boolean),
        Some(false),
        "{name}: the merger stores frames upright"
    );
    let rect = numbers(frame, "textureRect");
    let size = numbers(frame, "spriteSize");
    assert_eq!(&rect[2..], &size[..], "{name}: rect and sprite size");
    let art = image::imageops::crop_imm(
        atlas,
        rect[0] as u32,
        rect[1] as u32,
        rect[2] as u32,
        rect[3] as u32,
    )
    .to_image();
    let offset = numbers(frame, "spriteOffset");
    placed(&art, (offset[0], offset[1]))
}

fn canvas_of(plist_root: &Value, name: &str) -> (u32, u32) {
    frame_canvas_size(frame_of(plist_root, name)).unwrap_or_else(|| panic!("{name}: canvas"))
}

fn split(candidate: &SheetCandidate) -> (Value, BTreeMap<String, RgbaImage>) {
    let split = split_sheet_candidate_memory(candidate, &splitter_options(), || {}).expect("split");
    assert!(split.issues.is_empty(), "split issues: {:?}", split.issues);
    (split.plist_root, split.sprites)
}

fn merge(plist_root: &mut Value, sprites: &mut BTreeMap<String, RgbaImage>) -> RgbaImage {
    let (atlas, _, _, placed, issues) =
        merge_plist_from_memory(plist_root, sprites, "sheet", &merger_options(), &mut |_| {})
            .expect("merge");
    assert!(issues.is_empty(), "merge issues: {issues:?}");
    assert!(placed > 0);
    atlas
}

#[test]
fn a_canvas_is_read_only_when_it_can_be_one() {
    let with = |value: Option<Value>| {
        let mut frame = Dictionary::new();
        if let Some(value) = value {
            frame.insert("spriteSourceSize".to_string(), value);
        }
        frame_canvas_size(&frame)
    };
    let text = |raw: &str| Some(Value::String(raw.to_string()));

    assert_eq!(with(text("{369,125}")), Some((369, 125)));
    assert_eq!(with(text("{ 40 , 30 }")), Some((40, 30)));
    // Some tools write whole sizes with a fraction.
    assert_eq!(with(text("{40.0,30.4}")), Some((40, 30)));
    for unusable in [
        None,
        text(""),
        text("{0,0}"),
        text("{0,12}"),
        text("{-3,4}"),
        text("{12}"),
        text("{1,2,3}"),
        text("{nan,4}"),
        text("{inf,4}"),
        text("wide"),
        Some(Value::Integer(12.into())),
    ] {
        assert_eq!(with(unusable.clone()), None, "{unusable:?}");
    }
}

#[test]
fn a_canvas_side_at_another_quality_is_rounded_half_up_as_the_games_sheets_are() {
    // GJ_playBtn_001.png is 418x418 in UHD, 209x209 in HD and 105x105 in low; the long
    // GJ_longBtn sprites are 369x125 and 185x63.
    assert_eq!(scale_canvas_side(418, 0.5), 209);
    assert_eq!(scale_canvas_side(418, 0.25), 105);
    assert_eq!(scale_canvas_side(369, 0.5), 185);
    assert_eq!(scale_canvas_side(125, 0.5), 63);
    assert_eq!(scale_canvas_side(369, 0.25), 92);
    assert_eq!(scale_canvas_side(125, 0.25), 31);
    assert_eq!(scale_canvas_side(105, 2.0), 210);
    assert_eq!(scale_canvas_side(105, 4.0), 420);
    // A side never becomes zero.
    assert_eq!(scale_canvas_side(1, 0.25), 1);
    assert_eq!(scale_canvas_side(0, 0.5), 1);
}

#[test]
fn the_splitter_keeps_the_canvas_of_a_frame() {
    let scratch = Scratch::new("split-keeps");
    let frames = frames();
    let candidate = write_sheet(&scratch.0, "GJ_TestSheet-uhd", &frames, 3);
    let (plist_root, sprites) = split(&candidate);

    for frame in &frames {
        assert_eq!(
            canvas_of(&plist_root, frame.name),
            frame.canvas,
            "{}",
            frame.name
        );
        // The loose sprite has the middle of the canvas at its own middle, so it needs no
        // offset to show where its drawing is.
        let entry = frame_of(&plist_root, frame.name);
        assert_eq!(numbers(entry, "spriteOffset"), [0.0, 0.0], "{}", frame.name);
        assert_eq!(
            placed(&sprites[frame.name], (0.0, 0.0)),
            placed(&frame.art, frame.offset),
            "{}",
            frame.name
        );
    }
}

#[test]
fn the_splitter_gives_a_frame_without_a_usable_canvas_the_size_of_its_sprite() {
    let atlas = opaque_art(16, 16, 70);
    for canvas in [None, Some(""), Some("{0,0}"), Some("{-4,8}"), Some("big")] {
        let mut frame = Dictionary::new();
        frame.insert(
            "textureRect".to_string(),
            Value::String("{{2,3},{6,4}}".to_string()),
        );
        frame.insert("spriteSize".to_string(), pair(6, 4));
        frame.insert("spriteOffset".to_string(), pair(1, -2));
        if let Some(canvas) = canvas {
            frame.insert(
                "spriteSourceSize".to_string(),
                Value::String(canvas.to_string()),
            );
        }
        let sprite = extract_frame_image(&atlas, &mut frame).expect("extract");
        assert_eq!(sprite.dimensions(), (8, 8), "{canvas:?}");
        assert_eq!(frame_canvas_size(&frame), Some((8, 8)), "{canvas:?}");
    }
}

#[test]
fn a_sheet_split_and_merged_again_keeps_every_canvas_and_every_drawing_in_its_place() {
    let scratch = Scratch::new("round-trip");
    let frames = frames();
    let candidate = write_sheet(&scratch.0, "GJ_TestSheet-uhd", &frames, 3);
    let (mut plist_root, mut sprites) = split(&candidate);
    let atlas = merge(&mut plist_root, &mut sprites);

    for frame in &frames {
        assert_eq!(
            canvas_of(&plist_root, frame.name),
            frame.canvas,
            "{}: canvas",
            frame.name
        );
        let entry = frame_of(&plist_root, frame.name);
        assert_eq!(
            numbers(entry, "spriteSize"),
            [frame.art.width() as f32, frame.art.height() as f32],
            "{}: sprite size",
            frame.name
        );
        assert_eq!(
            numbers(entry, "spriteOffset"),
            [frame.offset.0, frame.offset.1],
            "{}: offset",
            frame.name
        );
        assert_eq!(
            placed_pixels(&atlas, &plist_root, frame.name),
            placed(&frame.art, frame.offset),
            "{}: place on the canvas",
            frame.name
        );
    }
}

/// The regression the phase is for: the old merger wrote the trimmed size over the canvas.
#[test]
fn a_button_with_a_transparent_border_is_not_made_smaller_by_a_repack() {
    let scratch = Scratch::new("border");
    let button = Frame {
        name: "GJ_playBtn_001.png",
        art: opaque_art(30, 26, 80),
        canvas: (48, 48),
        offset: (0.0, 2.0),
        rotated: false,
    };
    let candidate = write_sheet(&scratch.0, "GJ_GameSheet03-uhd", &[button], 3);
    let (mut plist_root, mut sprites) = split(&candidate);
    merge(&mut plist_root, &mut sprites);

    let entry = frame_of(&plist_root, "GJ_playBtn_001.png");
    assert_eq!(numbers(entry, "spriteSize"), [30.0, 26.0]);
    assert_eq!(numbers(entry, "spriteSourceSize"), [48.0, 48.0]);
    assert_eq!(numbers(entry, "spriteOffset"), [0.0, 2.0]);
}

#[test]
fn a_repack_of_a_repack_changes_nothing() {
    let scratch = Scratch::new("twice");
    let frames = frames();
    let candidate = write_sheet(&scratch.0, "GJ_TestSheet-uhd", &frames, 3);
    let (mut plist_root, mut sprites) = split(&candidate);
    let atlas = merge(&mut plist_root, &mut sprites);

    let again_dir = scratch.0.join("again");
    fs::create_dir_all(&again_dir).expect("folder");
    let again = SheetCandidate {
        stem: candidate.stem.clone(),
        relative_dir: PathBuf::new(),
        plist_path: again_dir.join("GJ_TestSheet-uhd.plist"),
        png_path: again_dir.join("GJ_TestSheet-uhd.png"),
    };
    atlas.save(&again.png_path).expect("png");
    plist_root.to_file_xml(&again.plist_path).expect("plist");
    let (mut second_root, mut second_sprites) = split(&again);
    let second_atlas = merge(&mut second_root, &mut second_sprites);

    assert_eq!(second_root, plist_root);
    assert_eq!(second_atlas, atlas);
}

#[test]
fn the_splitter_and_merger_tools_keep_the_canvas_on_disk_in_both_plist_formats() {
    for format in [3_u8, 2] {
        let scratch = Scratch::new("on-disk");
        let frames = frames();
        let candidate = write_sheet(&scratch.0.join("pack"), "GJ_TestSheet-uhd", &frames, format);
        let split_dir = scratch.0.join("Split").join("GJ_TestSheet-uhd");
        let result = split_sheet_candidate(&candidate, &split_dir, &splitter_options(), || {})
            .expect("split");
        assert!(result.issues.is_empty(), "{:?}", result.issues);

        let merged_dir = scratch.0.join("Merged");
        let (count, issues) = merge_one_plist_file(
            &split_dir,
            &merged_dir,
            &split_dir.join("GJ_TestSheet-uhd.plist"),
            &merger_options(),
            &mut |_| {},
        )
        .expect("merge");
        assert_eq!(count, frames.len());
        assert!(issues.is_empty(), "{issues:?}");

        let merged = Value::from_file(merged_dir.join("GJ_TestSheet-uhd.plist")).expect("plist");
        let (canvas_key, size_key) = if format == 2 {
            ("sourceSize", "sourceColorRect")
        } else {
            ("spriteSourceSize", "spriteSize")
        };
        for frame in &frames {
            let entry = frame_of(&merged, frame.name);
            assert_eq!(
                numbers(entry, canvas_key),
                [frame.canvas.0 as f32, frame.canvas.1 as f32],
                "format {format}, {}: canvas",
                frame.name
            );
            let size = numbers(entry, size_key);
            assert_eq!(
                &size[size.len() - 2..],
                [frame.art.width() as f32, frame.art.height() as f32],
                "format {format}, {}: sprite size",
                frame.name
            );
        }
    }
}

fn style(effects: Vec<Effect>) -> MassFxStyle {
    MassFxStyle {
        effects,
        ..MassFxStyle::default()
    }
}

/// A Mass FX effect draws outside the sprite. The sprite grows past its canvas; the canvas, and
/// with it the button's size in the game, stays.
#[test]
fn an_effect_that_reaches_past_the_canvas_grows_the_sprite_and_not_the_canvas() {
    let stroke = Effect::Stroke(StrokeEffect {
        size: 4,
        color: [255, 0, 255],
        ..StrokeEffect::default()
    });
    // A shadow to the lower right grows the sprite on two sides only, so its offset moves.
    let shadow = Effect::DropShadow(ShadowEffect {
        angle: 135,
        use_global_light: false,
        distance: 6,
        size: 0,
        opacity: 100,
        ..ShadowEffect::default()
    });

    for (label, effect) in [("stroke", stroke), ("shadow", shadow)] {
        let scratch = Scratch::new("effect");
        let frames = frames();
        let candidate = write_sheet(&scratch.0, "GJ_TestSheet-uhd", &frames, 3);
        let (mut plist_root, mut sprites) = split(&candidate);
        let (_, styled) = style_sheet_sprites(
            &mut sprites,
            &mut plist_root,
            &style(vec![effect]),
            1.0,
            PixelArtMode::Off,
            |_| false,
        )
        .expect("style");
        assert_eq!(styled, frames.len());
        let atlas = merge(&mut plist_root, &mut sprites);

        for frame in &frames {
            assert_eq!(
                canvas_of(&plist_root, frame.name),
                frame.canvas,
                "{label}, {}: canvas",
                frame.name
            );
            let after = placed_pixels(&atlas, &plist_root, frame.name);
            let before = placed(&frame.art, frame.offset);
            assert!(
                after.len() > before.len(),
                "{label}, {}: the effect drew nothing",
                frame.name
            );
            // The drawing itself is where it was; the effect is around or behind it.
            for (at, color) in &before {
                assert_eq!(
                    after.get(at),
                    Some(color),
                    "{label}, {}: pixel at {at:?}",
                    frame.name
                );
            }
        }

        // The frame that filled its canvas is now larger than it.
        let entry = frame_of(&plist_root, "full_001.png");
        let size = numbers(entry, "spriteSize");
        assert!(
            size[0] > 20.0 && size[1] > 12.0,
            "{label}: sprite size {size:?}"
        );
        assert_eq!(numbers(entry, "spriteSourceSize"), [20.0, 12.0], "{label}");
    }
}

#[test]
fn a_sheet_ported_to_a_lower_quality_gets_the_canvas_the_game_has_there() {
    let scratch = Scratch::new("port");
    let frames = frames();
    let candidate = write_sheet(&scratch.0, "GJ_TestSheet-uhd", &frames, 3);

    for (scale, expected_odd) in [(0.5_f32, (185, 63)), (0.25, (92, 31))] {
        let (mut plist_root, mut sprites) = split(&candidate);
        downscale_sprites(&mut sprites, scale);
        scale_plist_geometry(&mut plist_root, scale).expect("scale");
        merge(&mut plist_root, &mut sprites);

        assert_eq!(canvas_of(&plist_root, "odd_001.png"), expected_odd);
        for frame in &frames {
            let expected = (
                scale_canvas_side(frame.canvas.0, f64::from(scale)),
                scale_canvas_side(frame.canvas.1, f64::from(scale)),
            );
            assert_eq!(
                canvas_of(&plist_root, frame.name),
                expected,
                "x{scale}, {}",
                frame.name
            );
            // The drawing keeps its place within the rounding of a pixel.
            let offset = numbers(frame_of(&plist_root, frame.name), "spriteOffset");
            assert!(
                (offset[0] - frame.offset.0 * scale).abs() <= 1.0
                    && (offset[1] - frame.offset.1 * scale).abs() <= 1.0,
                "x{scale}, {}: offset {offset:?}",
                frame.name
            );
        }
    }
}

#[test]
fn scaling_the_geometry_of_a_frame_without_a_canvas_does_not_invent_one() {
    let mut frame = Dictionary::new();
    frame.insert("spriteSize".to_string(), pair(9, 7));
    frame.insert(
        "textureRect".to_string(),
        Value::String("{{4,6},{9,7}}".to_string()),
    );
    let mut frames = Dictionary::new();
    frames.insert("plain.png".to_string(), Value::Dictionary(frame));
    let mut root = Dictionary::new();
    root.insert("frames".to_string(), Value::Dictionary(frames));
    let mut root = Value::Dictionary(root);

    scale_plist_geometry(&mut root, 0.5).expect("scale");
    let frame = frame_of(&root, "plain.png");
    assert!(!frame.contains_key("spriteSourceSize"));
    assert_eq!(numbers(frame, "spriteSize"), [4.0, 3.0]);
}

/// A drawing with every strength of transparency and four loose pixels: what the merger's usual
/// cleanup and blend change.
fn soft_art() -> RgbaImage {
    let mut art = RgbaImage::from_fn(36, 20, |x, y| {
        if !(2..34).contains(&x) || !(2..18).contains(&y) {
            return Rgba([0, 0, 0, 0]);
        }
        let alpha = 1 + ((x * 37 + y * 91) % 254) as u8;
        Rgba([(x * 7 + y * 13) as u8, (x * 29 + y * 3) as u8, 131, alpha])
    });
    // Each alone in the two transparent pixels around the drawing: no neighbor above, below or
    // beside it.
    art.put_pixel(0, 9, Rgba([250, 240, 230, 255]));
    art.put_pixel(35, 10, Rgba([9, 8, 7, 3]));
    art.put_pixel(17, 0, Rgba([1, 2, 3, 128]));
    art.put_pixel(18, 19, Rgba([4, 5, 6, 200]));
    art
}

/// Menu Maker changes some buttons of a sheet and has to write the rest back as it found them.
#[test]
fn a_sprite_the_caller_did_not_change_is_repacked_pixel_for_pixel() {
    let scratch = Scratch::new("exact");
    let frames = vec![
        Frame {
            name: "kept_001.png",
            art: soft_art(),
            canvas: (50, 30),
            offset: (3.0, -1.0),
            rotated: false,
        },
        Frame {
            name: "made_001.png",
            art: soft_art(),
            canvas: (50, 30),
            offset: (3.0, -1.0),
            rotated: false,
        },
    ];
    let candidate = write_sheet(&scratch.0, "GJ_TestSheet-uhd", &frames, 3);
    let (mut plist_root, mut sprites) = split(&candidate);
    let (atlas, _, _, placed_count, issues) = merge_plist_from_memory_keeping(
        &mut plist_root,
        &mut sprites,
        "sheet",
        &merger_options(),
        &|name| name == "kept_001.png",
        &mut |_| {},
    )
    .expect("merge");
    assert_eq!(placed_count, 2);
    assert!(issues.is_empty(), "{issues:?}");

    let original = placed(&frames[0].art, frames[0].offset);
    assert_eq!(placed_pixels(&atlas, &plist_root, "kept_001.png"), original);
    assert_eq!(canvas_of(&plist_root, "kept_001.png"), (50, 30));
    assert_eq!(canvas_of(&plist_root, "made_001.png"), (50, 30));

    // The other sprite went the usual way, which this fixture is made to show: its loose pixels
    // are gone and some of its soft colors moved. Without those differences the assertion above
    // would prove nothing.
    let made = placed_pixels(&atlas, &plist_root, "made_001.png");
    assert_eq!(made.len() + 4, original.len(), "loose pixels cleared");
    assert!(
        made.iter().any(|(at, color)| original[at] != *color),
        "the usual blend changed no color"
    );
}

#[test]
fn a_frame_whose_canvas_was_lost_keeps_working_as_before() {
    // A pack split by an older version has the size of the loose sprite as its canvas. A frame
    // with no canvas at all gets the size of the packed sprite, as every frame did before.
    let scratch = Scratch::new("lost");
    let frames = frames();
    let candidate = write_sheet(&scratch.0, "GJ_TestSheet-uhd", &frames, 3);
    let (mut plist_root, mut sprites) = split(&candidate);
    for frame in &frames {
        frame_of_mut(&mut plist_root, frame.name).remove("spriteSourceSize");
    }
    let lost = "trimmed_001.png";
    let loose = sprites[lost].dimensions();
    set_frame_canvas_size(frame_of_mut(&mut plist_root, lost), loose);
    let atlas = merge(&mut plist_root, &mut sprites);

    for frame in &frames {
        let expected = if frame.name == lost {
            loose
        } else {
            frame.art.dimensions()
        };
        assert_eq!(
            canvas_of(&plist_root, frame.name),
            expected,
            "{}",
            frame.name
        );
        // Whatever the canvas, the drawing is still the same distance from its middle.
        assert_eq!(
            placed_pixels(&atlas, &plist_root, frame.name),
            placed(&frame.art, frame.offset),
            "{}",
            frame.name
        );
    }
}

/// A frame of a sheet as the game stores it, cut out and turned upright without the splitter.
fn stored_drawing(atlas: &RgbaImage, frame: &Dictionary) -> RgbaImage {
    let rect = numbers(frame, "textureRect");
    let size = numbers(frame, "spriteSize");
    let rotated = frame.get("textureRotated").and_then(Value::as_boolean) == Some(true);
    let (width, height) = if rotated {
        (size[1], size[0])
    } else {
        (size[0], size[1])
    };
    let cut = image::imageops::crop_imm(
        atlas,
        rect[0] as u32,
        rect[1] as u32,
        width as u32,
        height as u32,
    )
    .to_image();
    if rotated {
        image::imageops::rotate270(&cut)
    } else {
        cut
    }
}

/// Every frame of the game's menu sheets keeps its canvas and its place through a repack.
#[test]
fn the_games_menu_sheets_keep_every_canvas_through_a_repack() {
    let Some(resources) = std::env::var_os("TM2_VANILLA_RESOURCES_DIR").map(PathBuf::from) else {
        return;
    };
    let mut checked = 0;
    for stem in [
        "GJ_GameSheet03-uhd",
        "GJ_GameSheet04-uhd",
        "GJ_GameSheetEditor-uhd",
    ] {
        let candidate = SheetCandidate {
            stem: stem.to_string(),
            relative_dir: PathBuf::new(),
            plist_path: resources.join(format!("{stem}.plist")),
            png_path: resources.join(format!("{stem}.png")),
        };
        if !candidate.png_path.is_file() {
            continue;
        }
        let original_atlas = image::open(&candidate.png_path).expect("png").to_rgba8();
        let original = Value::from_file(&candidate.plist_path).expect("plist");
        let (mut plist_root, mut sprites) = split(&candidate);
        let (atlas, _, _, _, issues) = merge_plist_from_memory_keeping(
            &mut plist_root,
            &mut sprites,
            stem,
            &merger_options(),
            &|_| true,
            &mut |_| {},
        )
        .expect("merge");
        assert!(issues.is_empty(), "{stem}: {issues:?}");

        let names: Vec<String> = original
            .as_dictionary()
            .and_then(|root| root.get("frames"))
            .and_then(Value::as_dictionary)
            .expect("frames")
            .keys()
            .cloned()
            .collect();
        for name in &names {
            let before = frame_of(&original, name);
            assert_eq!(
                Some(canvas_of(&plist_root, name)),
                frame_canvas_size(before),
                "{stem}, {name}: canvas"
            );
            let offset = numbers(before, "spriteOffset");
            assert_eq!(
                placed_pixels(&atlas, &plist_root, name),
                placed(
                    &stored_drawing(&original_atlas, before),
                    (offset[0], offset[1])
                ),
                "{stem}, {name}: place on the canvas"
            );
            checked += 1;
        }
    }
    assert!(checked > 0, "no sheet with its picture in the folder");
}
