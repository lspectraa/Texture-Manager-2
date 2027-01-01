//! Icon FX as the Icon Editor uses it: the sprites of an open sheet go in, the styled ones are
//! saved with the editor's own save. The last test reads real packs; see `pack_tests` for the
//! folder it needs.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use image::{Rgba, RgbaImage};
use serde_json::json;

use super::batch::styled_dir_of;
use super::icon::{
    draw_icon_fx, render_icon_fx, IconFxEdges, IconFxResult, IconFxSprite, KEPT_ICONS_MAX,
};
use super::memory::STYLE_TOO_LARGE_MESSAGE;
use super::pack_tests::{
    assert_same_picture, combined_style, copy_sheets, decode_data_url,
    every_choice_of_sprite_types, far_shadows_all_around, options_with, read_sheet, roomy_icon,
    run, shadow, sheet_stems, soft_disc, sprite_offset, stroke, trimmed, ufo_layers,
    with_loose_pixels, write_icon_sheet, Scratch, ALL_SPRITE_TYPES, PACKS_DIR_ENV, REAL_PACKS,
};
use super::pixel_art::{render_sprite, PixelArt};
use super::sprite_types::{SpriteType, StyledSpriteTypes};
use super::style::{
    normalize_icon_fx_options, normalize_options, MassFxOptions, ICON_FX_MAX_PX, MAX_DISTANCE_PX,
    MAX_SIZE_PX,
};
use crate::core::errors::AppError;
use crate::core::icon_editor::{
    icon_editor_extract_frames, icon_editor_load_sheet_sprites, icon_editor_save_plist,
    icon_editor_sheet_info, IconEditorFrameTextureUpdate, IconEditorPoint,
};
use crate::core::image_alpha::occupied_bounds;
use crate::core::image_io::rgba_png_data_url;
use crate::core::pack_test_support::tree_bytes;

fn sprite(name: &str, image: &RgbaImage) -> IconFxSprite {
    IconFxSprite {
        name: name.to_string(),
        png_data_url: rgba_png_data_url(image).expect("png"),
    }
}

fn pictures(result: &IconFxResult) -> BTreeMap<String, RgbaImage> {
    let decoded = |url: &str| decode_data_url(url);
    result
        .sprites
        .iter()
        .map(|sprite| (sprite.name.clone(), decoded(&sprite.png_data_url)))
        .collect()
}

/// Opens a sheet, applies `options` to every sprite and saves, the way the editor does.
fn apply_and_save(icons: &Path, stem: &str, options: &MassFxOptions) -> Result<(), AppError> {
    let plist = icons.join(format!("{stem}.plist"));
    let info = icon_editor_sheet_info(&plist)?;
    let sprites: Vec<IconFxSprite> = icon_editor_extract_frames(&plist)?
        .into_iter()
        .map(|frame| IconFxSprite {
            name: frame.name,
            png_data_url: frame.png_data_url,
        })
        .collect();
    let updates: Vec<IconEditorFrameTextureUpdate> = render_icon_fx(&sprites, options)?
        .sprites
        .into_iter()
        .map(|styled| {
            let frame = info.frames.iter().find(|frame| frame.name == styled.name);
            let offset = &frame.expect("a frame of the sheet").sprite_offset;
            IconEditorFrameTextureUpdate {
                name: styled.name,
                png_data_url: styled.png_data_url,
                sprite_size: styled.size,
                sprite_source_size: styled.size,
                sprite_offset: IconEditorPoint {
                    x: offset.x + styled.offset_shift.x,
                    y: offset.y + styled.offset_shift.y,
                },
                texture_rotated: false,
                is_new_frame: false,
            }
        })
        .collect();
    icon_editor_save_plist(&plist, &[], &[], &updates)
}

/// Why two sheets do not show the same icon: other sprites, or one at another place.
fn sheet_difference(left: &Path, right: &Path, stem: &str) -> Option<String> {
    let file = |dir: &Path| {
        plist::Value::from_file(dir.join(format!("{stem}.plist"))).expect("a saved plist")
    };
    let (left_plist, right_plist) = (file(left), file(right));
    let (left, right) = (read_sheet(left, stem).1, read_sheet(right, stem).1);
    if !left.keys().eq(right.keys()) {
        return Some(format!(
            "{stem}: {:?} against {:?}",
            left.keys(),
            right.keys()
        ));
    }
    left.iter().find_map(|(name, picture)| {
        let (a, b) = (
            sprite_offset(&left_plist, name),
            sprite_offset(&right_plist, name),
        );
        if (a.0 - b.0).abs() > 0.01 || (a.1 - b.1).abs() > 0.01 {
            return Some(format!("{stem}/{name}: at {a:?} against {b:?}"));
        }
        super::pack_tests::picture_difference(&trimmed(picture), &trimmed(&right[name]))
            .map(|difference| format!("{stem}/{name}: {difference}"))
    })
}

#[test]
fn what_the_editor_saves_is_what_a_run_writes_and_other_icons_stay_as_they_are() {
    let scratch = Scratch::new("icon-fx");
    let pack = scratch.path().join("pack");
    let icons = pack.join("icons");
    let layers: Vec<(&str, RgbaImage)> = ufo_layers().into();
    let hd_layers = [
        ("bird_01_001.png", with_loose_pixels(&roomy_icon())),
        ("bird_01_glow_001.png", soft_disc(27, [255, 255, 0])),
    ];
    write_icon_sheet(&icons, "bird_01-uhd", &layers);
    write_icon_sheet(&icons, "bird_01-hd", &hd_layers);
    write_icon_sheet(
        &icons,
        "ship_02-uhd",
        &[("ship_02_001.png", soft_disc(30, [9, 9, 9]))],
    );

    for (index, sprite_types) in every_choice_of_sprite_types().enumerate() {
        if sprite_types.is_empty() {
            continue;
        }
        let options = MassFxOptions {
            sprite_types,
            // The editor draws at the icon's own size; a run does when it is told not to scale.
            scale_with_quality: false,
            // The shadow makes a sprite grow by more below than above, so its offset changes.
            ..options_with(vec![stroke(4, [255, 0, 0]), shadow(11, 4)])
        };
        let output = scratch.path().join(format!("run-{index}"));
        run(scratch.path(), &pack, &output, options.clone()).expect("run");
        let edited = scratch.path().join(format!("edited-{index}"));
        for stem in ["bird_01-uhd", "bird_01-hd"] {
            copy_sheets(&icons, &sheet_stems(&icons), &edited);
            let edited_icons = edited.join("icons");
            let before = tree_bytes(&edited_icons);
            let touched = sprite_types.primary || sprite_types.glow || stem == "bird_01-uhd";
            if !touched {
                continue;
            }
            apply_and_save(&edited_icons, stem, &options).expect("save");
            let difference = sheet_difference(&edited_icons, &styled_dir_of(&output), stem);
            assert_eq!(difference, None, "{sprite_types:?}");
            let after = tree_bytes(&edited_icons);
            assert!(
                before.keys().eq(after.keys()),
                "files were added or removed"
            );
            let changed: Vec<_> = before
                .iter()
                .filter(|(path, bytes)| after[*path] != **bytes)
                .map(|(path, _)| path.to_string_lossy().into_owned())
                .collect();
            assert_eq!(changed, [format!("{stem}.plist"), format!("{stem}.png")]);
        }
    }
}

#[test]
fn only_the_primary_sprites_get_the_style_by_default() {
    let sprites: Vec<_> = ufo_layers()
        .iter()
        .map(|(name, image)| sprite(name, image))
        .collect();
    let names = |options: &MassFxOptions| -> Vec<String> {
        let result = render_icon_fx(&sprites, options).expect("styled");
        result
            .sprites
            .into_iter()
            .map(|sprite| sprite.name)
            .collect()
    };
    let options = options_with(vec![stroke(3, [0, 0, 0])]);
    assert_eq!(names(&options), ["bird_01_001.png"]);
    for sprite_types in every_choice_of_sprite_types().filter(|types| !types.is_empty()) {
        let expected: Vec<String> = sprites
            .iter()
            .map(|sprite| sprite.name.clone())
            .filter(|name| sprite_types.includes(SpriteType::of(name)))
            .collect();
        let mut got = names(&MassFxOptions {
            sprite_types,
            ..options.clone()
        });
        got.sort_by_key(|name| sprites.iter().position(|sprite| sprite.name == *name));
        assert_eq!(got, expected, "{sprite_types:?}");
    }
}

#[test]
fn loose_pixels_are_cleared_before_the_effects_on_every_layer_that_gets_them() {
    let clean = roomy_icon();
    let dirty = with_loose_pixels(&clean);
    let names = [
        "bird_01_001.png",
        "bird_01_2_001.png",
        "bird_01_3_001.png",
        "bird_01_extra_001.png",
        "bird_01_glow_001.png",
    ];
    let options = MassFxOptions {
        sprite_types: ALL_SPRITE_TYPES,
        ..options_with(vec![stroke(3, [255, 0, 0]), shadow(9, 4)])
    };
    let styled = |image: &RgbaImage| {
        let sprites: Vec<_> = names.iter().map(|name| sprite(name, image)).collect();
        pictures(&render_icon_fx(&sprites, &options).expect("styled"))
    };
    let (from_clean, from_dirty) = (styled(&clean), styled(&dirty));
    assert_eq!(from_clean.len(), names.len());
    assert_eq!(
        from_dirty, from_clean,
        "a loose pixel got effects of its own"
    );
    let expected = render_sprite(&clean, &options.style, 1.0, PixelArt::SMOOTH).image;
    for (name, picture) in &from_clean {
        assert_same_picture(name, picture, &expected);
    }
}

#[test]
fn the_shift_is_what_the_sprite_grows_by_and_sizes_are_pixels_of_the_icon() {
    let icon = roomy_icon();
    let sprites = [sprite("ship_02_001.png", &icon)];
    // tm2-023: the style is drawn at the icon's own size. A style saved by an earlier version may
    // still ask for sizes that follow the quality of the sheet, which now changes nothing.
    for (saved, scale_with_quality) in [("saved before", true), ("saved since", false)] {
        let options = MassFxOptions {
            scale_with_quality,
            ..options_with(vec![shadow(12, 0)])
        };
        let result = render_icon_fx(&sprites, &options).expect("styled");
        let drawn = render_sprite(&icon, &options.style, 1.0, PixelArt::SMOOTH);
        let padding = drawn.padding;
        let styled = &result.sprites[0];
        assert_eq!(
            (styled.size.width, styled.size.height),
            drawn.image.dimensions()
        );
        assert!(padding.bottom > padding.top, "{saved}: {padding:?}");
        let shift = (
            padding.right as f32 - padding.left as f32,
            padding.top as f32 - padding.bottom as f32,
        );
        assert_eq!(
            (styled.offset_shift.x, styled.offset_shift.y),
            (shift.0 / 2.0, shift.1 / 2.0)
        );
        assert_same_picture(saved, &pictures(&result)["ship_02_001.png"], &drawn.image);
    }
}

/// A style with every pixel value at 9999 and every other value far past the end of its range.
fn wild_options() -> MassFxOptions {
    let pattern = json!({ "scale": 9999, "angle": 170, "offsetX": 9999, "offsetY": -9999 });
    let shadow = json!({ "size": 9999, "distance": 9999, "spread": 99, "opacity": 98,
                         "noise": 97, "angle": 135 });
    let glow = json!({ "size": 9999, "spread": 99, "range": 96, "jitter": 95, "opacity": 98 });
    let with_type = |name: &str, value: &serde_json::Value| {
        let mut value = value.clone();
        value["type"] = name.into();
        value
    };
    serde_json::from_value(json!({ "style": { "effects": [
        with_type("dropShadow", &shadow),
        with_type("innerShadow", &shadow),
        with_type("outerGlow", &glow),
        with_type("innerGlow", &glow),
        { "type": "bevelEmboss", "size": 9999, "soften": 99, "depth": 900, "altitude": 80,
          "texture": pattern, "textureDepth": 800 },
        { "type": "satin", "size": 9999, "distance": 9999, "angle": 135 },
        { "type": "gradientOverlay", "fill": { "offsetX": 90, "offsetY": -90, "scale": 140 } },
        { "type": "patternOverlay", "fill": pattern },
        { "type": "stroke", "size": 9999, "pattern": pattern },
    ] } }))
    .expect("options")
}

/// The values under `key` anywhere in `value`.
fn values_of(value: &serde_json::Value, key: &str) -> Vec<i64> {
    match value {
        serde_json::Value::Object(entries) => entries
            .iter()
            .flat_map(|(name, inner)| match inner.as_i64() {
                Some(number) if name == key => vec![number],
                _ => values_of(inner, key),
            })
            .collect(),
        serde_json::Value::Array(entries) => entries
            .iter()
            .flat_map(|inner| values_of(inner, key))
            .collect(),
        _ => Vec::new(),
    }
}

#[test]
fn icon_fx_takes_no_pixel_value_above_its_limit_and_leaves_the_other_units_alone() {
    let values = |options: &MassFxOptions, key: &str| {
        values_of(
            &serde_json::to_value(&options.style.effects).expect("json"),
            key,
        )
    };
    let icon_fx = normalize_icon_fx_options(wild_options()).expect("options");
    let limit = i64::from(ICON_FX_MAX_PX);
    assert_eq!(limit, 50);
    assert_eq!(values(&icon_fx, "size"), [limit; 7]);
    assert_eq!(values(&icon_fx, "distance"), [limit; 3]);
    // The offsets of a gradient are percent; those of a pattern are pixels.
    assert_eq!(values(&icon_fx, "offsetX"), [limit, 90, limit, 0, limit]);
    assert_eq!(
        values(&icon_fx, "offsetY"),
        [-limit, -90, -limit, 0, -limit]
    );

    // Mass FX keeps Photoshop's ranges, and what is not a pixel value is the same in both.
    let mass_fx = normalize_options(wild_options()).expect("options");
    assert_eq!(values(&mass_fx, "size"), [i64::from(MAX_SIZE_PX); 7]);
    let distances = [MAX_DISTANCE_PX, MAX_DISTANCE_PX, MAX_SIZE_PX].map(i64::from);
    assert_eq!(values(&mass_fx, "distance"), distances);
    assert_eq!(values(&mass_fx, "offsetX"), [9999, 90, 9999, 0, 9999]);
    for (key, highest) in [
        ("opacity", 98),
        ("spread", 99),
        ("noise", 97),
        ("range", 96),
        ("jitter", 95),
        ("angle", 170),
        ("altitude", 80),
        ("depth", 900),
        ("textureDepth", 800),
        ("scale", 1000),
        ("soften", 16),
    ] {
        assert_eq!(values(&icon_fx, key), values(&mass_fx, key), "{key}");
        assert!(values(&icon_fx, key).contains(&highest), "{key}");
    }
}

/// The empty edges as the editor finds them: every pixel of the canvas is looked at.
fn edges_by_looking_at_every_pixel(image: &RgbaImage) -> IconFxEdges {
    let (width, height) = image.dimensions();
    let shown: Vec<(u32, u32)> = image
        .enumerate_pixels()
        .filter(|(_, _, pixel)| pixel[3] != 0)
        .map(|(x, y, _)| (x, y))
        .collect();
    if shown.is_empty() {
        return IconFxEdges {
            left: 0,
            top: 0,
            right: width.saturating_sub(1),
            bottom: height.saturating_sub(1),
        };
    }
    let column = |pick: fn(u32, u32) -> u32| shown.iter().map(|at| at.0).reduce(pick).unwrap();
    let row = |pick: fn(u32, u32) -> u32| shown.iter().map(|at| at.1).reduce(pick).unwrap();
    IconFxEdges {
        left: column(u32::min),
        top: row(u32::min),
        right: width - (column(u32::max) + 1),
        bottom: height - (row(u32::max) + 1),
    }
}

#[test]
fn the_empty_edges_sent_with_a_sprite_are_the_ones_the_editor_would_find() {
    let faint = Rgba([9, 9, 9, 1]);
    let dot = |width: u32, height: u32, at: &[(u32, u32)]| {
        let mut image = RgbaImage::new(width, height);
        for &(x, y) in at {
            image.put_pixel(x, y, faint);
        }
        image
    };
    let cases = [
        ("nothing", dot(7, 5, &[])),
        ("one pixel wide and high", dot(1, 1, &[])),
        ("a corner", dot(7, 5, &[(0, 0)])),
        ("the other corner", dot(7, 5, &[(6, 4)])),
        ("a pixel inside", dot(7, 5, &[(3, 2)])),
        (
            "two that share no row or column",
            dot(9, 8, &[(7, 1), (2, 6)]),
        ),
        (
            "a column left of the top row's pixel",
            dot(9, 8, &[(5, 2), (1, 4), (8, 4)]),
        ),
        ("full", RgbaImage::from_pixel(4, 3, faint)),
    ];
    for (name, image) in &cases {
        assert_eq!(
            IconFxEdges::of(image),
            edges_by_looking_at_every_pixel(image),
            "{name}"
        );
    }
    assert_eq!(
        IconFxEdges::of(&cases[0].1),
        IconFxEdges {
            left: 0,
            top: 0,
            right: 6,
            bottom: 4
        },
        "a sprite with nothing on it keeps its first pixel"
    );
    assert_eq!(
        IconFxEdges::of(&cases[5].1),
        IconFxEdges {
            left: 2,
            top: 1,
            right: 1,
            bottom: 1
        }
    );

    // And a styled sprite says its own: a shadow that falls down leaves empty rows above it.
    let options = options_with(vec![shadow(12, 0)]);
    let result =
        render_icon_fx(&[sprite("ship_02_001.png", &roomy_icon())], &options).expect("styled");
    let picture = &pictures(&result)["ship_02_001.png"];
    assert_eq!(
        result.sprites[0].trim,
        edges_by_looking_at_every_pixel(picture)
    );
    assert_eq!(
        sent(&result)["sprites"][0]["trim"]["left"],
        result.sprites[0].trim.left
    );
}

#[test]
fn an_icon_on_a_pixel_grid_is_drawn_as_pixel_art() {
    let blocks = RgbaImage::from_fn(40, 40, |x, y| match (x / 4 + y / 4) % 2 {
        0 => Rgba([200, 40, 40, 255]),
        _ => Rgba([40, 40, 200, 255]),
    });
    let options = options_with(vec![stroke(3, [255, 255, 255])]);
    let result = render_icon_fx(&[sprite("player_01_001.png", &blocks)], &options).expect("styled");
    assert_eq!((result.pixel_art, result.block), (true, 4));
}

#[test]
fn what_cannot_be_applied_is_refused() {
    let icon = sprite("player_01_001.png", &soft_disc(60, [240, 240, 240]));
    let refused = |sprites: &[IconFxSprite], options: &MassFxOptions| {
        render_icon_fx(sprites, options)
            .expect_err("refused")
            .to_string()
    };
    let on = options_with(vec![stroke(3, [0, 0, 0])]);
    let none = StyledSpriteTypes {
        primary: false,
        ..StyledSpriteTypes::default()
    };
    let icons = std::slice::from_ref(&icon);
    assert!(refused(icons, &options_with(Vec::new())).contains("no effect"));
    assert!(refused(
        icons,
        &MassFxOptions {
            sprite_types: none,
            ..on.clone()
        }
    )
    .contains("no sprite type"));
    let huge = options_with(far_shadows_all_around());
    assert!(refused(icons, &huge).contains(STYLE_TOO_LARGE_MESSAGE));
    let not_a_png = IconFxSprite {
        png_data_url: "/etc/hostname".to_string(),
        ..icon.clone()
    };
    assert!(refused(&[not_a_png], &on).contains("PNG data URL"));
}

/// Everything of a result: the pictures as they are sent, their sizes and what they moved by.
fn sent(result: &IconFxResult) -> serde_json::Value {
    serde_json::to_value(result).expect("json")
}

#[test]
fn a_token_stands_for_the_sprites_until_the_engine_lets_go_of_them() {
    // One test for everything about tokens: the sprites the engine holds are the same for all
    // tests, and no other test may push these out while this one counts on them.
    let scratch = Scratch::new("icon-fx-token");
    let root = scratch.path();
    let icon = |tint: u8| {
        // A loose pixel in the corner, which is cleared before the style is drawn.
        let mut primary = soft_disc(40, [240, tint, 40]);
        assert_eq!(primary.get_pixel(1, 1)[3], 0);
        primary.put_pixel(1, 1, Rgba([255, 255, 255, 255]));
        [
            sprite("player_01_001.png", &primary),
            sprite("player_01_2_001.png", &soft_disc(26, [40, 90, tint])),
            sprite("player_01_glow_001.png", &soft_disc(46, [255, 255, 255])),
        ]
    };
    let sprites = icon(200);
    let thin = options_with(vec![stroke(3, [255, 0, 0])]);
    let mut wide = options_with(vec![stroke(6, [0, 0, 255]), shadow(5, 4)]);
    wide.sprite_types = ALL_SPRITE_TYPES;

    // With the sprites: what the question without a token gets, and a token.
    let first = draw_icon_fx(Some(&sprites), None, &thin, root).expect("drawn");
    let expected = render_icon_fx(&sprites, &thin).expect("drawn");
    assert_eq!(
        sent(first.result.as_ref().expect("a result")),
        sent(&expected)
    );
    assert_eq!(pictures(first.result.as_ref().expect("a result")).len(), 1);

    // With the token alone: the same sprites, whatever the style is now.
    for options in [&wide, &thin, &wide] {
        let answer = draw_icon_fx(None, Some(&first.token), options, root).expect("drawn");
        let expected = render_icon_fx(&sprites, options).expect("drawn");
        assert_eq!(answer.token, first.token);
        assert_eq!(
            sent(&answer.result.expect("the engine holds the sprites")),
            sent(&expected)
        );
    }

    // The same sprites sent again are the same token; other sprites are another.
    let again = draw_icon_fx(Some(&sprites), None, &wide, root).expect("drawn");
    assert_eq!(again.token, first.token);
    let edited = icon(90);
    let other = draw_icon_fx(Some(&edited), Some(&first.token), &wide, root).expect("drawn");
    assert_ne!(other.token, first.token);
    let expected = render_icon_fx(&edited, &wide).expect("drawn");
    assert_eq!(sent(&other.result.expect("a result")), sent(&expected));

    // A token nobody was given, and one whose sprites made room for those of later icons: no
    // result, so that the editor sends the sprites, which works as it did the first time.
    let unknown = draw_icon_fx(None, Some("no-such-token"), &thin, root).expect("answered");
    assert!(unknown.result.is_none());
    assert_eq!(unknown.token, "no-such-token");
    for tint in 0..KEPT_ICONS_MAX as u8 {
        draw_icon_fx(Some(&icon(tint)), None, &thin, root).expect("drawn");
    }
    let let_go = draw_icon_fx(None, Some(&first.token), &thin, root).expect("answered");
    assert!(let_go.result.is_none());
    let resent = draw_icon_fx(Some(&sprites), Some(&first.token), &thin, root).expect("drawn");
    assert_eq!(resent.token, first.token);
    assert!(resent.result.is_some());

    // What cannot be applied is refused before any sprite is looked at, and a question about
    // nothing is refused too.
    let nothing_on = options_with(vec![]);
    assert!(draw_icon_fx(None, Some(&first.token), &nothing_on, root).is_err());
    assert!(draw_icon_fx(None, None, &thin, root).is_err());
}

/// Where the middle of what a sprite shows sits: the offset a sheet has once its empty edges are cut.
fn shown_at(plist: &plist::Value, name: &str, sprite: &RgbaImage) -> (f32, f32) {
    let (x, y) = sprite_offset(plist, name);
    let (left, top, width, height) = occupied_bounds(sprite).unwrap_or((0, 0, 1, 1));
    let middle =
        |start: u32, length: u32, side: u32| start as f32 + (length as f32 - side as f32) / 2.0;
    (
        x + middle(left, width, sprite.width()),
        y - middle(top, height, sprite.height()),
    )
}

/// Why the editor and a run do not start from the same icon. The editor leaves out frames whose
/// metadata is not a gamesheet's, and the two read a few malformed frames differently.
fn reading_difference(icons: &Path, stem: &str) -> Option<String> {
    let (run_plist, run_sprites) = read_sheet(icons, stem);
    let (plist, sprites) =
        match icon_editor_load_sheet_sprites(&icons.join(format!("{stem}.plist"))) {
            Ok(read) => read,
            Err(err) => return Some(err.to_string()),
        };
    if !sprites.keys().eq(run_sprites.keys()) {
        return Some(format!(
            "{:?} against {:?}",
            sprites.keys(),
            run_sprites.keys()
        ));
    }
    sprites.iter().find_map(|(name, picture)| {
        let run_picture = &run_sprites[name];
        let (a, b) = (
            shown_at(&plist, name, picture),
            shown_at(&run_plist, name, run_picture),
        );
        if a != b {
            return Some(format!("{name}: at {a:?} against {b:?}"));
        }
        (trimmed(picture) != trimmed(run_picture)).then(|| format!("{name}: another picture"))
    })
}

/// Sheets of each real pack that are edited.
const EDITED_SHEETS: usize = 16;

#[test]
fn real_icons_are_saved_as_a_run_writes_them() {
    let Some(packs_dir) = std::env::var_os(PACKS_DIR_ENV)
        .map(PathBuf::from)
        .filter(|dir| dir.is_dir())
    else {
        eprintln!("{PACKS_DIR_ENV} is not set; skipping the real icons");
        return;
    };
    let scratch = Scratch::new("icon-fx-real");
    let options = MassFxOptions {
        style: combined_style(),
        sprite_types: ALL_SPRITE_TYPES,
        // The editor draws at the icon's own size; a run does when it is told not to scale.
        scale_with_quality: false,
        ..MassFxOptions::default()
    };
    let (mut compared, mut read_differently, mut differences) = (0usize, 0usize, Vec::new());
    for (pack_name, inner) in REAL_PACKS {
        let source = packs_dir.join(pack_name).join(inner).join("icons");
        if !source.is_dir() {
            continue;
        }
        let stems = sheet_stems(&source);
        let step = stems.len().div_ceil(EDITED_SHEETS).max(1);
        let sample: Vec<String> = stems.into_iter().step_by(step).collect();
        let pack = scratch.path().join(pack_name);
        let output = scratch.path().join(format!("{pack_name}-out"));
        copy_sheets(&source, &sample, &pack);
        // The packs are read-only, and so are plain copies of them.
        for entry in fs::read_dir(pack.join("icons")).expect("copied icons") {
            let path = entry.expect("copied file").path();
            let bytes = fs::read(&path).expect("copied file");
            fs::remove_file(&path).expect("read-only copy");
            fs::write(&path, bytes).expect("writable copy");
        }
        run(scratch.path(), &pack, &output, options.clone()).expect("run");
        let styled = styled_dir_of(&output);
        for stem in &sample {
            // A run leaves out what has no sprites, and so does the editor.
            if !styled.join(format!("{stem}.plist")).is_file() {
                continue;
            }
            if let Some(reason) = reading_difference(&source, stem) {
                eprintln!("{pack_name}/{stem} is read differently before any effect: {reason}");
                read_differently += 1;
                continue;
            }
            match apply_and_save(&pack.join("icons"), stem, &options) {
                Ok(()) => {
                    compared += 1;
                    let difference = sheet_difference(&pack.join("icons"), &styled, stem);
                    differences.extend(difference.map(|text| format!("{pack_name}/{text}")));
                }
                Err(err) => differences.push(format!("{pack_name}/{stem}: {err}")),
            }
        }
        fs::remove_dir_all(&output).expect("remove the run's copy");
    }
    eprintln!("compared {compared} real icons, {read_differently} are read differently");
    assert!(
        differences.is_empty(),
        "{} differ:\n{}",
        differences.len(),
        differences.join("\n")
    );
    assert!(
        compared > read_differently * 4,
        "too few real icons were compared"
    );
}
