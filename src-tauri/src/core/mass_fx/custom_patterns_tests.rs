//! The patterns a user added: how they are kept, and that every picture is drawn with them.

use std::fs;
use std::path::{Path, PathBuf};

use image::{Rgba, RgbaImage};

use super::batch::styled_dir_of;
use super::custom_patterns::{
    add, list, remove, resolve, CustomPattern, MAX_PATTERNS, MAX_PATTERN_SIDE_PX,
    MISSING_PATTERN_MESSAGE,
};
use super::icon::{draw_icon_fx, IconFxSprite};
use super::pack_tests::{
    assert_same_picture, decode_data_url, layout_without_geometry_dash, options_with, read_sheet,
    run, soft_disc, stroke, trimmed, write_icon_sheet, Scratch,
};
use super::preview::mass_fx_preview;
use super::style::{
    BevelEmbossEffect, Effect, EffectKind, MassFxOptions, PatternFill, PatternKind,
    PatternOverlayEffect, StrokeEffect, StrokeFillType,
};
use crate::core::image_io::rgba_png_data_url;
use crate::core::report::ReportLevel;

/// Two columns of `left` and two of `right`: turned or shifted, it is another picture.
fn columns(left: [u8; 3], right: [u8; 3]) -> RgbaImage {
    RgbaImage::from_fn(4, 4, |x, _| {
        let [r, g, b] = if x < 2 { left } else { right };
        Rgba([r, g, b, 255])
    })
}

fn plain(side: u32, color: [u8; 3]) -> RgbaImage {
    RgbaImage::from_pixel(side, side, Rgba([color[0], color[1], color[2], 255]))
}

/// A file the user could pick, outside the app folder.
fn picked(scratch: &Scratch, name: &str, image: &RgbaImage) -> PathBuf {
    let folder = scratch.path().join("pictures");
    fs::create_dir_all(&folder).expect("folder");
    let path = folder.join(name);
    image.save(&path).expect("picture");
    path
}

fn app_folder(scratch: &Scratch) -> PathBuf {
    let root = scratch.path().join("app");
    fs::create_dir_all(&root).expect("app folder");
    root
}

fn pattern_file(root: &Path, id: &str) -> PathBuf {
    root.join("custom-patterns")
        .join(format!("pattern_{id}.png"))
}

fn custom_fill(id: &str) -> PatternFill {
    PatternFill {
        pattern: PatternKind::Custom,
        custom_id: id.to_string(),
        ..PatternFill::default()
    }
}

fn overlay(id: &str) -> Effect {
    Effect::PatternOverlay(PatternOverlayEffect {
        fill: custom_fill(id),
        ..PatternOverlayEffect::default()
    })
}

fn pattern_stroke(id: &str) -> Effect {
    Effect::Stroke(StrokeEffect {
        size: 4,
        fill_type: StrokeFillType::Pattern,
        pattern: custom_fill(id),
        ..StrokeEffect::default()
    })
}

fn textured_bevel(id: &str) -> Effect {
    Effect::BevelEmboss(BevelEmbossEffect {
        size: 6,
        texture_enabled: true,
        texture: custom_fill(id),
        texture_depth: 400,
        ..BevelEmbossEffect::default()
    })
}

/// The primary sprite of a one-icon pack the way a run, the preview and Icon FX draw it.
fn drawn_everywhere(scratch: &Scratch, root: &Path, options: &MassFxOptions) -> [RgbaImage; 3] {
    let icon = soft_disc(40, [90, 90, 90]);
    let pack = scratch.path().join("pack");
    write_icon_sheet(
        &pack.join("icons"),
        "ship_01-uhd",
        &[("ship_01_001.png", icon.clone())],
    );

    let output = scratch.path().join("out");
    run(root, &pack, &output, options.clone()).expect("run");
    let (_, written) = read_sheet(&styled_dir_of(&output), "ship_01-uhd");
    let _ = fs::remove_dir_all(&output);

    let layout = layout_without_geometry_dash(root);
    let preview = mass_fx_preview(&pack, options, false, &layout).expect("preview");
    let shown = decode_data_url(&preview.icons[0].after);

    let sprites = [IconFxSprite {
        name: "ship_01_001.png".to_string(),
        png_data_url: rgba_png_data_url(&icon).expect("png"),
    }];
    let answer = draw_icon_fx(Some(&sprites), None, options, root).expect("icon fx");
    let edited = decode_data_url(&answer.result.expect("a result").sprites[0].png_data_url);
    [&written["ship_01_001.png"], &shown, &edited].map(trimmed)
}

#[test]
fn a_pattern_is_kept_under_its_name_until_it_is_removed() {
    let scratch = Scratch::new("patterns-kept");
    let root = app_folder(&scratch);
    assert!(list(&root).is_empty());

    let wide = RgbaImage::from_fn(96, 24, |x, _| Rgba([x as u8, 40, 200, 255]));
    let first = add(&root, &picked(&scratch, "Lava rock.png", &wide)).expect("added");
    assert_eq!(
        (first.name.as_str(), first.width, first.height),
        ("Lava rock", 96, 24)
    );
    assert_eq!(decode_data_url(&first.thumb).dimensions(), (48, 12));
    let small = columns([255, 0, 0], [0, 0, 255]);
    let second = add(&root, &picked(&scratch, "columns.bmp", &small)).expect("added");
    assert_eq!(
        decode_data_url(&second.thumb),
        small,
        "a small picture is its own thumbnail"
    );
    assert_eq!(
        list(&root),
        [first.clone(), second.clone()],
        "in the order they were added"
    );

    // The app has a copy of its own, and keeps it when the picture the user picked is gone.
    fs::remove_dir_all(scratch.path().join("pictures")).expect("the user's pictures");
    assert_eq!(list(&root), [first.clone(), second.clone()]);

    // The same picture is the same pattern, whatever its file is called.
    let same = add(&root, &picked(&scratch, "again.png", &small)).expect("added");
    assert_eq!(same, second);
    assert_eq!(list(&root).len(), 2);

    remove(&root, &first.id).expect("removed");
    assert_eq!(list(&root), std::slice::from_ref(&second));
    assert!(!pattern_file(&root, &first.id).exists());
    remove(&root, &first.id).expect("a pattern that is gone already is no error");

    // Added again it has the id it had, so a style that names it works again.
    let back = add(&root, &picked(&scratch, "lava.png", &wide)).expect("added");
    assert_eq!(
        (back.id.as_str(), back.name.as_str()),
        (first.id.as_str(), "lava")
    );
    assert_eq!(list(&root), [second, back]);
}

#[test]
fn patterns_survive_a_damaged_list_of_names() {
    let scratch = Scratch::new("patterns-names");
    let root = app_folder(&scratch);
    let red = add(&root, &picked(&scratch, "red.png", &plain(3, [255, 0, 0]))).expect("added");
    let blue = add(&root, &picked(&scratch, "blue.png", &plain(3, [0, 0, 255]))).expect("added");
    fs::write(
        root.join("custom-patterns").join("names.json"),
        "{ not json",
    )
    .expect("damage");

    let mut ids: Vec<String> = list(&root).into_iter().map(|pattern| pattern.id).collect();
    let mut expected = vec![red.id, blue.id.clone()];
    ids.sort();
    expected.sort();
    assert_eq!(ids, expected);
    assert!(list(&root).iter().all(|pattern| pattern.name.is_empty()));

    // And adding one again gives it back its name.
    add(&root, &picked(&scratch, "blue.png", &plain(3, [0, 0, 255]))).expect("added");
    let named: Vec<CustomPattern> = list(&root)
        .into_iter()
        .filter(|pattern| !pattern.name.is_empty())
        .collect();
    assert_eq!(named, [blue]);
}

#[test]
fn a_file_that_is_no_pattern_is_refused_and_leaves_nothing_behind() {
    let scratch = Scratch::new("patterns-refused");
    let root = app_folder(&scratch);
    let refused = |source: &Path| add(&root, source).expect_err("refused").to_string();

    let text = scratch.path().join("notes.png");
    fs::write(&text, "this is not a picture").expect("text");
    assert!(
        refused(&text).contains("not a picture"),
        "{}",
        refused(&text)
    );

    // The start of a real picture: its size can be read, its pixels cannot.
    let whole = picked(&scratch, "whole.png", &soft_disc(64, [10, 200, 30]));
    let bytes = fs::read(&whole).expect("bytes");
    let cut = scratch.path().join("cut.png");
    fs::write(&cut, &bytes[..bytes.len() / 2]).expect("cut");
    assert!(refused(&cut).contains("not a picture"));

    let too_wide = RgbaImage::from_pixel(MAX_PATTERN_SIDE_PX + 1, 2, Rgba([1, 2, 3, 255]));
    let wide = picked(&scratch, "wide.png", &too_wide);
    assert!(refused(&wide).contains("1024 x 1024"));
    let empty = picked(&scratch, "empty.png", &RgbaImage::new(8, 8));
    assert!(refused(&empty).contains("empty"));
    refused(&scratch.path().join("missing.png"));
    refused(scratch.path());

    assert!(list(&root).is_empty());
    assert!(!root.join("custom-patterns").exists());

    // The largest size is taken.
    let largest = RgbaImage::from_pixel(MAX_PATTERN_SIDE_PX, 1, Rgba([1, 2, 3, 255]));
    add(&root, &picked(&scratch, "largest.png", &largest)).expect("the largest size");
}

#[test]
fn there_is_a_limit_to_how_many_patterns_are_kept() {
    let scratch = Scratch::new("patterns-many");
    let root = app_folder(&scratch);
    let numbered = |number: usize| plain(1, [number as u8, 7, 7]);
    for number in 0..MAX_PATTERNS {
        add(&root, &picked(&scratch, "one.png", &numbered(number))).expect("added");
    }
    let one_more = picked(&scratch, "more.png", &numbered(MAX_PATTERNS));
    assert!(add(&root, &one_more)
        .expect_err("refused")
        .to_string()
        .contains("100"));
    // One that is there already is no new one, and there is room again once one is removed.
    let first = add(&root, &picked(&scratch, "one.png", &numbered(0))).expect("known");
    remove(&root, &first.id).expect("removed");
    add(&root, &one_more).expect("room for one");
    assert_eq!(list(&root).len(), MAX_PATTERNS);
}

#[test]
fn only_the_apps_own_pattern_files_are_read_or_removed() {
    let scratch = Scratch::new("patterns-paths");
    let root = app_folder(&scratch);
    let outside = picked(&scratch, "outside.png", &plain(4, [255, 0, 0]));
    add(&root, &picked(&scratch, "own.png", &plain(4, [0, 255, 0]))).expect("added");

    // Ids that would lead out of the folder, or are none.
    for id in [
        "../../pictures/outside",
        "..",
        "",
        "/etc/hostname",
        "0123456789ABCDEF0123456789ABCDEF",
        "0123456789abcdef0123456789abcde",
    ] {
        remove(&root, id).expect_err("not an id");
        let resolved = resolve(&options_with(vec![overlay(id)]), &root);
        assert_eq!(resolved.left_out, [EffectKind::PatternOverlay], "{id}");
    }

    // A link among the patterns is not one of them.
    #[cfg(unix)]
    {
        let id = "0123456789abcdef0123456789abcdef";
        std::os::unix::fs::symlink(&outside, pattern_file(&root, id)).expect("link");
        assert!(list(&root).iter().all(|pattern| pattern.id != id));
        let resolved = resolve(&options_with(vec![overlay(id)]), &root);
        assert_eq!(resolved.left_out, [EffectKind::PatternOverlay]);
        remove(&root, id).expect("nothing to remove");
    }
    assert_eq!(
        image::open(&outside).expect("untouched").into_rgba8(),
        plain(4, [255, 0, 0])
    );

    // Neither is anything in a folder that is itself a link to somewhere else.
    #[cfg(unix)]
    {
        let other = scratch.path().join("other-app");
        fs::create_dir_all(&other).expect("folder");
        let elsewhere = scratch.path().join("elsewhere");
        fs::create_dir_all(&elsewhere).expect("folder");
        std::os::unix::fs::symlink(&elsewhere, other.join("custom-patterns")).expect("link");
        add(&other, &outside).expect_err("the folder leads out of the app's");
        assert_eq!(fs::read_dir(&elsewhere).expect("folder").count(), 0);
    }
}

#[test]
fn a_run_the_preview_and_icon_fx_draw_the_same_custom_pattern() {
    let scratch = Scratch::new("patterns-drawn");
    let root = app_folder(&scratch);
    let (red, blue) = ([220, 30, 30], [20, 60, 240]);
    let tile = columns(red, blue);
    let pattern = add(&root, &picked(&scratch, "tile.png", &tile)).expect("added");

    let [written, shown, edited] =
        drawn_everywhere(&scratch, &root, &options_with(vec![overlay(&pattern.id)]));
    assert_same_picture("preview", &written, &shown);
    assert_same_picture("icon fx", &written, &edited);
    // The icon is a grey disc: every full pixel now has the colour of the tile, columns and all.
    let mut seen = [0usize; 2];
    let row = written.height() / 2;
    for x in 2..written.width() - 2 {
        let [r, g, b, a] = written.get_pixel(x, row).0;
        assert_eq!(a, 255);
        let near = |color: [u8; 3]| {
            [r, g, b]
                .iter()
                .zip(color)
                .all(|(&got, wanted)| got.abs_diff(wanted) <= 1)
        };
        assert!(near(red) || near(blue), "{:?} at {x}", [r, g, b]);
        seen[usize::from(near(blue))] += 1;
    }
    assert!(seen[0].abs_diff(seen[1]) <= 2, "{seen:?}");

    // The other two effects that take a pattern use it too, and agree as well.
    let grey = plain(4, [90, 90, 90]);
    let other = add(&root, &picked(&scratch, "grey.png", &grey)).expect("added");
    for (name, effect) in [
        ("stroke", pattern_stroke as fn(&str) -> Effect),
        ("bevel", textured_bevel),
    ] {
        let [written, shown, edited] =
            drawn_everywhere(&scratch, &root, &options_with(vec![effect(&pattern.id)]));
        assert_same_picture(name, &written, &shown);
        assert_same_picture(name, &written, &edited);
        let [with_other, ..] =
            drawn_everywhere(&scratch, &root, &options_with(vec![effect(&other.id)]));
        assert_ne!(written, with_other, "{name} does not depend on its pattern");
    }
}

#[test]
fn an_effect_whose_pattern_was_removed_is_left_out_and_a_run_says_so() {
    let scratch = Scratch::new("patterns-missing");
    let root = app_folder(&scratch);
    let tile = picked(&scratch, "tile.png", &columns([220, 30, 30], [20, 60, 240]));
    let id = add(&root, &tile).expect("added").id;
    let black = || stroke(3, [0, 0, 0]);
    let options = options_with(vec![
        black(),
        overlay(&id),
        pattern_stroke(&id),
        textured_bevel(&id),
    ]);
    assert!(resolve(&options, &root).left_out.is_empty());
    let with_pattern = drawn_everywhere(&scratch, &root, &options);

    remove(&root, &id).expect("removed");
    let resolved = resolve(&options, &root);
    let gone = [
        EffectKind::PatternOverlay,
        EffectKind::Stroke,
        EffectKind::BevelEmboss,
    ];
    assert_eq!(resolved.left_out, gone);
    // The other effects are drawn, and of the bevel everything but its texture.
    let without_texture = Effect::BevelEmboss(BevelEmbossEffect {
        size: 6,
        ..BevelEmbossEffect::default()
    });
    let expected = drawn_everywhere(
        &scratch,
        &root,
        &options_with(vec![black(), without_texture]),
    );
    let now = drawn_everywhere(&scratch, &root, &options);
    assert_eq!(now, expected);
    assert_ne!(now[0], with_pattern[0]);

    let pack = scratch.path().join("pack");
    let output = scratch.path().join("reported");
    let report = run(&root, &pack, &output, options.clone()).expect("run");
    let warnings: Vec<&str> = report
        .issues
        .iter()
        .filter(|issue| matches!(issue.level, ReportLevel::Warning))
        .map(|issue| issue.message.as_str())
        .collect();
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    for effect in ["Pattern Overlay", "Stroke", "the texture of Bevel & Emboss"] {
        assert!(warnings[0].contains(effect), "{}", warnings[0]);
    }

    // With nothing else to draw, a run and Icon FX say why instead of doing nothing.
    let alone = options_with(vec![overlay(&id)]);
    let refused = run(&root, &pack, &output, alone.clone()).expect_err("refused");
    assert!(
        refused.to_string().contains(MISSING_PATTERN_MESSAGE),
        "{refused}"
    );
    let refused = draw_icon_fx(Some(&[]), None, &alone, &root).expect_err("refused");
    assert!(
        refused.to_string().contains(MISSING_PATTERN_MESSAGE),
        "{refused}"
    );

    // The picture added again is the pattern the style names.
    assert_eq!(add(&root, &tile).expect("added").id, id);
    assert_eq!(drawn_everywhere(&scratch, &root, &options), with_pattern);

    // An effect that is off needs no pattern, and one that is not of the user is none of this.
    let mut off = overlay("no such pattern");
    if let Effect::PatternOverlay(effect) = &mut off {
        effect.enabled = false;
    }
    let built_in = Effect::PatternOverlay(PatternOverlayEffect::default());
    assert!(resolve(&options_with(vec![off, built_in]), &root)
        .left_out
        .is_empty());
}

#[test]
fn a_request_names_a_custom_pattern_and_never_carries_its_image() {
    let id = "0123456789abcdef0123456789abcdef";
    let sent = serde_json::json!({ "style": { "effects": [
        { "type": "patternOverlay",
          "fill": { "pattern": "custom", "customId": id, "image": "/etc/hostname" } },
    ] } });
    let options: MassFxOptions = serde_json::from_value(sent).expect("options");
    let Effect::PatternOverlay(effect) = &options.style.effects[0] else {
        panic!("not a pattern overlay");
    };
    assert_eq!(effect.fill, custom_fill(id));
    let back = serde_json::to_value(&options).expect("json");
    let fill = &back["style"]["effects"][0]["fill"];
    assert_eq!(
        (&fill["pattern"], &fill["customId"]),
        (&"custom".into(), &id.into())
    );
    assert!(fill.get("image").is_none());
}
