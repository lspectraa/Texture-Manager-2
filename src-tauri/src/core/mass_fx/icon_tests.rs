//! Icon FX as the Icon Editor uses it: the sprites of an open sheet go in, the styled ones are
//! saved with the editor's own save. The last test reads real packs; see `pack_tests` for the
//! folder it needs.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use image::{Rgba, RgbaImage};

use super::batch::styled_dir_of;
use super::icon::{render_icon_fx, IconFxResult, IconFxSprite};
use super::memory::STYLE_TOO_LARGE_MESSAGE;
use super::pack_tests::{
    assert_same_picture, combined_style, copy_sheets, decode_data_url,
    every_choice_of_sprite_types, far_shadows_all_around, options_with, read_sheet, roomy_icon,
    run, shadow, sheet_stems, soft_disc, sprite_offset, stroke, trimmed, ufo_layers,
    with_loose_pixels, write_icon_sheet, Scratch, ALL_SPRITE_TYPES, PACKS_DIR_ENV, REAL_PACKS,
};
use super::pixel_art::{render_sprite, PixelArt};
use super::sprite_types::{SpriteType, StyledSpriteTypes};
use super::style::MassFxOptions;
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
    let updates: Vec<IconEditorFrameTextureUpdate> = render_icon_fx(stem, &sprites, options)?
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
        let result = render_icon_fx("bird_01-uhd", &sprites, options).expect("styled");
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
        pictures(&render_icon_fx("bird_01-uhd", &sprites, &options).expect("styled"))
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
fn the_shift_is_what_the_sprite_grows_by_and_sizes_follow_the_quality() {
    let icon = roomy_icon();
    let sprites = [sprite("ship_02_001.png", &icon)];
    let options = options_with(vec![shadow(12, 0)]);
    for (stem, pixel_scale) in [("ship_02-uhd", 1.0), ("ship_02-hd", 0.5), ("ship_02", 0.25)] {
        let result = render_icon_fx(stem, &sprites, &options).expect("styled");
        let drawn = render_sprite(&icon, &options.style, pixel_scale, PixelArt::SMOOTH);
        let padding = drawn.padding;
        let styled = &result.sprites[0];
        assert_eq!(
            (styled.size.width, styled.size.height),
            drawn.image.dimensions()
        );
        assert!(padding.bottom > padding.top, "{stem}: {padding:?}");
        let shift = (
            padding.right as f32 - padding.left as f32,
            padding.top as f32 - padding.bottom as f32,
        );
        assert_eq!(
            (styled.offset_shift.x, styled.offset_shift.y),
            (shift.0 / 2.0, shift.1 / 2.0)
        );
        assert_same_picture(stem, &pictures(&result)["ship_02_001.png"], &drawn.image);
    }
}

#[test]
fn an_icon_on_a_pixel_grid_is_drawn_as_pixel_art() {
    let blocks = RgbaImage::from_fn(40, 40, |x, y| match (x / 4 + y / 4) % 2 {
        0 => Rgba([200, 40, 40, 255]),
        _ => Rgba([40, 40, 200, 255]),
    });
    let options = options_with(vec![stroke(3, [255, 255, 255])]);
    let result = render_icon_fx(
        "player_01-uhd",
        &[sprite("player_01_001.png", &blocks)],
        &options,
    )
    .expect("styled");
    assert_eq!((result.pixel_art, result.block), (true, 4));
}

#[test]
fn what_cannot_be_applied_is_refused() {
    let icon = sprite("player_01_001.png", &soft_disc(60, [240, 240, 240]));
    let refused = |sprites: &[IconFxSprite], options: &MassFxOptions| {
        render_icon_fx("player_01-uhd", sprites, options)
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
