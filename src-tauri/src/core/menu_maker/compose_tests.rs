//! Drawing a button: where the template, the symbol and the label land, and what is reported.

use image::{Rgba, RgbaImage};
use serde_json::{json, Value};

use super::catalog::{catalog, ButtonState, Shape};
use super::compose::{NoteCode, NoteLevel, UsedSymbol};
use super::library::{AssetKind, AssetOrigin};
use super::raster::visible_bounds;
use super::template::{
    nine_slice, solid_bounds, suggest_manifest, FitMode, Insets, Rect, TemplateManifest,
    TemplateSlot, FACE_OF_CANVAS,
};
use super::test_support::*;
use super::text::system_fonts;
use super::Quality;
use crate::core::mass_fx::render::Padding;

const INFO: &str = "GJ_infoBtn_001.png"; // round.symbol, circle
const PLAIN: &str = "GJ_plainBtn_001.png"; // round.blank: base only, canvas 184 x 188 at UHD
const FRIENDS: &str = "accountBtn_friends_001.png"; // square.account
const DISCORD: &str = "gj_discordIcon_001.png"; // a brand
const LONG: &str = "GJ_longBtn01_001.png"; // long.blank
const FREE_LEVELS: &str = "GJ_freeLevelsBtn_001.png"; // text only, on a cross
const CATEGORY: &str = "GJ_bonusBtn_001.png"; // main.category: symbol and text, on a card

const RED: [u8; 3] = [255, 0, 0];
const GREEN: [u8; 3] = [0, 160, 80];

fn canvas_of(name: &str, quality: Quality) -> (u32, u32) {
    catalog().sprite(name).expect(name).sizes.at(quality)
}

/// Layers that put the disc template on every circle, with red symbols and no outline.
fn disc_project(studio: &Studio, more: Value) -> super::project::Project {
    let disc = studio.template(DISC_SVG.as_bytes(), "disc.svg", Shape::Circle);
    let square = studio.template(SQUARE_SVG.as_bytes(), "square.svg", Shape::RoundedSquare);
    let mut layers = json!({
        "global": {
            "template": { "shapes": { "circle": disc, "roundedSquare": square, "cross": square, "card": square } },
            "tint": "#FF0000"
        }
    });
    for (key, value) in more.as_object().expect("layers") {
        layers[key] = value.clone();
    }
    project_of(layers)
}

fn center_of(bounds: (u32, u32, u32, u32)) -> (f32, f32) {
    (
        bounds.0 as f32 + bounds.2 as f32 / 2.0,
        bounds.1 as f32 + bounds.3 as f32 / 2.0,
    )
}

fn close(a: f32, b: f32, within: f32) -> bool {
    (a - b).abs() <= within
}

#[test]
fn the_templates_face_is_centered_on_the_canvas_and_covers_what_the_games_buttons_cover() {
    let studio = Studio::new("compose-face");
    let project = disc_project(&studio, json!({}));
    let drawn = studio.draw(&project, PLAIN).expect("drawn");
    let (width, height) = canvas_of(PLAIN, Quality::Uhd);
    assert_eq!((width, height), (184, 188));
    assert_eq!(
        drawn.image.dimensions(),
        (width, height),
        "the canvas is the button's size"
    );
    assert_eq!(drawn.padding, Padding::default());
    let face = bounds_of_color(&drawn.image, GREEN).expect("the disc");
    // The disc keeps its proportions and fills 94% of the narrower side.
    let side = FACE_OF_CANVAS * width as f32;
    assert!(
        close(face.2 as f32, side, 1.5) && close(face.3 as f32, side, 1.5),
        "{face:?}"
    );
    let (cx, cy) = center_of(face);
    assert!(
        close(cx, width as f32 / 2.0, 0.75) && close(cy, height as f32 / 2.0, 0.75),
        "{cx},{cy}"
    );
    assert_eq!(
        drawn.used.template.as_deref(),
        project.global.template.shapes[&Shape::Circle]
            .stated()
            .flatten()
            .map(String::as_str)
    );
    assert_eq!(drawn.used.symbol, None, "a blank base has no symbol");
    assert!(drawn.notes.is_empty(), "{:?}", drawn.notes);
}

#[test]
fn a_shadow_reaches_past_the_canvas_and_the_face_stays_in_the_middle() {
    let studio = Studio::new("compose-shadow");
    // A disc with a shadow down and to the right: the suggested face is the disc alone.
    let art = round_button(400, [40, 160, 255]);
    let manifest = suggest_manifest(&art);
    assert_eq!(manifest.shape, Shape::Circle);
    assert!(
        manifest.face.w < 0.95,
        "the shadow is not part of the face: {:?}",
        manifest.face
    );
    let id = studio.suggested_template(&png_bytes(&art), "shadowed.png");
    let project = project_of(json!({ "global": { "template": { "shapes": { "circle": id } } } }));
    let drawn = studio.draw(&project, PLAIN).expect("drawn");
    let (width, height) = canvas_of(PLAIN, Quality::Uhd);

    // The picture is the canvas plus what the shadow needs, on the right and at the bottom only.
    assert!(
        drawn.padding.right > 0 && drawn.padding.bottom > 0,
        "{:?}",
        drawn.padding
    );
    assert_eq!((drawn.padding.left, drawn.padding.top), (0, 0));
    assert_eq!(
        drawn.image.dimensions(),
        (width + drawn.padding.right, height + drawn.padding.bottom)
    );
    // The solid disc is centered on the canvas, not on the picture.
    let face = solid_bounds(&drawn.image).expect("face");
    let (cx, cy) = center_of(face);
    assert!(
        close(cx, width as f32 / 2.0, 1.0) && close(cy, height as f32 / 2.0, 1.0),
        "{cx},{cy}"
    );
    assert!(
        close(face.2 as f32, FACE_OF_CANVAS * width as f32, 2.0),
        "{face:?}"
    );
}

#[test]
fn stretch_fills_the_face_area_and_contain_keeps_the_proportions() {
    let studio = Studio::new("compose-fit");
    let mut manifest = TemplateManifest::whole(Shape::Long);
    let (width, height) = canvas_of(LONG, Quality::Uhd);
    assert!(width > height * 2, "a long button: {width}x{height}");
    let area = (
        FACE_OF_CANVAS * width as f32,
        FACE_OF_CANVAS * height as f32,
    );

    for (fit, expected) in [
        (FitMode::Stretch, area),
        (FitMode::Contain, (area.1, area.1)),
        (FitMode::NineSlice, area),
    ] {
        manifest.fit = fit;
        let id = studio.template_with(
            SQUARE_SVG.as_bytes(),
            &format!("{fit:?}.svg"),
            manifest.clone(),
        );
        let project = project_of(json!({ "global": { "template": { "id": id } } }));
        let drawn = studio.draw(&project, LONG).expect("drawn");
        assert_eq!(drawn.image.dimensions(), (width, height), "{fit:?}");
        let face = visible_bounds(&drawn.image).expect("face");
        assert!(
            close(face.2 as f32, expected.0, 1.5) && close(face.3 as f32, expected.1, 1.5),
            "{fit:?}: {face:?} for {expected:?}"
        );
        let (cx, cy) = center_of(face);
        assert!(
            close(cx, width as f32 / 2.0, 1.0) && close(cy, height as f32 / 2.0, 1.0),
            "{fit:?}"
        );
    }
}

#[test]
fn nine_slice_keeps_the_corners_and_stretches_the_middle() {
    // A bar with a 4 pixel border in another color.
    let mut bar = RgbaImage::from_pixel(40, 20, Rgba([200, 200, 200, 255]));
    for (x, y, pixel) in bar.enumerate_pixels_mut() {
        if x < 4 || y < 4 || x >= 36 || y >= 16 {
            *pixel = Rgba([20, 20, 20, 255]);
        }
    }
    let wide = nine_slice(&bar, [8, 8, 8, 8], 100, 20);
    assert_eq!(wide.dimensions(), (100, 20));
    // The corners are the same pixels.
    for (x, y) in [(0, 0), (7, 7), (3, 19), (5, 12)] {
        assert_eq!(wide.get_pixel(x, y), bar.get_pixel(x, y), "left at {x},{y}");
        assert_eq!(
            wide.get_pixel(99 - x, y),
            bar.get_pixel(39 - x, y),
            "right at {x},{y}"
        );
    }
    // The border is still 4 pixels at both ends and along the whole top.
    assert_eq!(wide.get_pixel(3, 10).0, [20, 20, 20, 255]);
    assert_eq!(wide.get_pixel(4, 10).0, [200, 200, 200, 255]);
    assert_eq!(wide.get_pixel(96, 10).0, [20, 20, 20, 255]);
    assert_eq!(wide.get_pixel(95, 10).0, [200, 200, 200, 255]);
    for x in 0..100 {
        assert_eq!(
            wide.get_pixel(x, 3).0,
            [20, 20, 20, 255],
            "top border at {x}"
        );
        assert_eq!(
            wide.get_pixel(x, 4).0[0],
            if (4..96).contains(&x) { 200 } else { 20 },
            "row 4 at {x}"
        );
    }
    // Both ways at once, and never smaller than the picture.
    assert_eq!(
        nine_slice(&bar, [8, 8, 8, 8], 60, 50).dimensions(),
        (60, 50)
    );
    assert_eq!(nine_slice(&bar, [8, 8, 8, 8], 10, 5), bar);
    // Borders larger than the picture still leave a middle.
    assert_eq!(
        nine_slice(&bar, [100, 100, 100, 100], 80, 40).dimensions(),
        (80, 40)
    );

    // In a template: a long PNG keeps its rounded ends on a wider button.
    let studio = Studio::new("compose-nine-slice");
    let art = long_button(300, 100, [230, 120, 20]);
    let mut manifest = TemplateManifest::whole(Shape::Long);
    manifest.nine_slice = Some(Insets {
        left: 0.12,
        top: 0.3,
        right: 0.12,
        bottom: 0.3,
    });
    let id = studio.template_with(&png_bytes(&art), "long.png", manifest);
    let project = project_of(json!({ "global": { "template": { "shapes": { "long": id } } } }));
    let drawn = studio.draw(&project, LONG).expect("drawn");
    let (width, height) = canvas_of(LONG, Quality::Uhd);
    let face = visible_bounds(&drawn.image).expect("face");
    assert!(
        close(face.2 as f32, FACE_OF_CANVAS * width as f32, 1.5),
        "{face:?}"
    );
    assert!(
        close(face.3 as f32, FACE_OF_CANVAS * height as f32, 1.5),
        "{face:?}"
    );
    // The corner is as round as it is high: clear at the very corner of the face.
    assert_eq!(drawn.image.get_pixel(face.0, face.1)[3], 0);
    assert_eq!(
        drawn
            .image
            .get_pixel(face.0 + face.2 / 2, face.1 + face.3 / 2)[3],
        255
    );
}

#[test]
fn a_button_is_drawn_for_each_quality_at_that_qualitys_canvas() {
    let studio = Studio::new("compose-quality");
    let project = disc_project(&studio, json!({}));
    let mut shares = Vec::new();
    for quality in Quality::ALL {
        let drawn = studio.draw_at(&project, INFO, quality).expect("drawn");
        let canvas = canvas_of(INFO, quality);
        assert_eq!(drawn.image.dimensions(), canvas, "{quality:?}");
        let face = bounds_of_color(&drawn.image, GREEN).expect("face");
        let symbol = bounds_of_color(&drawn.image, RED).expect("symbol");
        shares.push((
            face.2 as f32 / canvas.0 as f32,
            symbol.2.max(symbol.3) as f32 / face.2 as f32,
        ));
        let (cx, cy) = center_of(symbol);
        assert!(
            close(cx, canvas.0 as f32 / 2.0, 1.0) && close(cy, canvas.1 as f32 / 2.0, 1.0),
            "{quality:?}"
        );
    }
    let (sd, hd, uhd) = (
        canvas_of(INFO, Quality::Sd),
        canvas_of(INFO, Quality::Hd),
        canvas_of(INFO, Quality::Uhd),
    );
    assert!(sd.0 < hd.0 && hd.0 < uhd.0);
    // The same share of the canvas and of the face at every quality, to within a pixel.
    for (face_share, symbol_share) in &shares {
        assert!(close(*face_share, FACE_OF_CANVAS, 0.04), "{shares:?}");
        assert!(close(*symbol_share, 0.6, 0.05), "{shares:?}");
    }

    // A PNG template made for UHD is scaled down, and is not reported; one that is too small
    // for the button is enlarged, and is.
    let large = studio.template(
        &png_bytes(&round_button(400, [10, 10, 200])),
        "large.png",
        Shape::Circle,
    );
    let small = studio.template(
        &png_bytes(&round_button(44, [10, 10, 200])),
        "small.png",
        Shape::Circle,
    );
    for (id, upscaled_at) in [(large, vec![]), (small, vec![Quality::Hd, Quality::Uhd])] {
        let project = project_of(json!({ "global": { "template": { "id": id } } }));
        for quality in Quality::ALL {
            let drawn = studio.draw_at(&project, PLAIN, quality).expect("drawn");
            let reported = drawn
                .notes
                .iter()
                .any(|note| note.code == NoteCode::TemplateUpscaled);
            assert_eq!(reported, upscaled_at.contains(&quality), "{quality:?}");
        }
    }
}

#[test]
fn a_template_far_larger_than_its_face_is_drawn_or_says_why_not() {
    let studio = Studio::new("compose-tiny-face");
    let button = RgbaImage::from_pixel(20, 20, Rgba([200, 40, 40, 255]));
    let drawn_with = |around: Rgba<u8>| {
        let mut art = RgbaImage::from_pixel(1000, 1000, around);
        image::imageops::replace(&mut art, &button, 700, 200);
        let id = studio.suggested_template(&png_bytes(&art), "small.png");
        let project = project_of(json!({
            "global": { "template": { "id": id }, "symbol": { "ref": { "none": true } } }
        }));
        (studio.draw(&project, PLAIN), id)
    };
    // Clear all around, as a drawing program saves it.
    let (drawn, _) = drawn_with(Rgba([0, 0, 0, 0]));
    let drawn = drawn.expect("drawn");
    let face = bounds_of_color(&drawn.image, [200, 40, 40]).expect("the button");
    let side = FACE_OF_CANVAS * canvas_of(PLAIN, Quality::Uhd).0 as f32;
    // Its edge is soft: one pixel of the picture is nine on the canvas.
    assert!(
        close(face.2 as f32, side, 8.0) && close(face.3 as f32, side, 8.0),
        "{face:?} for {side}"
    );
    // A color all around it that reaches thousands of pixels out.
    let (refused, id) = drawn_with(Rgba([0, 0, 0, 9]));
    let note = refused.err().expect("refused");
    assert_eq!(note.code, NoteCode::TemplateTooLarge);
    assert_eq!(note.subject, Some(id));
    assert!(note.message.contains("Make the face larger"), "{note:?}");
}

#[test]
fn a_template_can_have_art_for_a_state_and_a_picture_for_a_quality() {
    let studio = Studio::new("compose-variants");
    let off = studio.template(
        &png_bytes(&RgbaImage::from_pixel(200, 200, Rgba([128, 128, 128, 255]))),
        "off.png",
        Shape::Circle,
    );
    let hd = studio.template(
        &png_bytes(&RgbaImage::from_pixel(100, 100, Rgba([255, 255, 0, 255]))),
        "hd.png",
        Shape::Circle,
    );
    let mut manifest = TemplateManifest::whole(Shape::Circle);
    manifest.variants.insert(ButtonState::Off, off);
    manifest.qualities.insert(Quality::Hd, hd);
    let id = studio.template_with(DISC_SVG.as_bytes(), "disc.svg", manifest);
    let project = project_of(json!({
        "global": { "template": { "shapes": { "circle": id } }, "symbol": { "ref": { "none": true } } }
    }));
    const GRAY: [u8; 3] = [128, 128, 128];
    const YELLOW: [u8; 3] = [255, 255, 0];
    let has = |name: &str, quality: Quality, color: [u8; 3]| {
        let drawn = studio.draw_at(&project, name, quality).expect("drawn");
        bounds_of_color(&drawn.image, color).is_some()
    };
    // An `off` button gets the off art, at every quality.
    assert!(has("GJ_audioOffBtn_001.png", Quality::Uhd, GRAY));
    assert!(has("GJ_audioOffBtn_001.png", Quality::Hd, GRAY));
    // An `on` button has no art of its own: the template's picture, or the HD one at HD.
    assert!(has("GJ_audioOnBtn_001.png", Quality::Uhd, GREEN));
    assert!(has("GJ_audioOnBtn_001.png", Quality::Hd, YELLOW));
    assert!(has("GJ_audioOnBtn_001.png", Quality::Sd, GREEN));

    // The variant setting picks a state's art for a button in another state.
    let forced = project_of(json!({
        "global": { "template": { "shapes": { "circle": id }, "variant": "off" }, "symbol": { "ref": { "none": true } } }
    }));
    let drawn = studio
        .draw(&forced, "GJ_audioOnBtn_001.png")
        .expect("drawn");
    assert!(bounds_of_color(&drawn.image, GRAY).is_some());
}

#[test]
fn symbols_of_every_set_are_drawn_the_same_size_in_the_middle_of_the_symbol_box() {
    let studio = Studio::new("compose-symbol-fit");
    let (width, height) = canvas_of(INFO, Quality::Uhd);
    let face = FACE_OF_CANVAS * width.min(height) as f32;
    let box_side = 0.6 * face;
    // The same meaning in five sets: files with five different margins around the drawing.
    for set in ["phosphor", "lucide", "tabler", "fontawesome", "game-icons"] {
        let project = disc_project(
            &studio,
            json!({ "buttons": { INFO: { "symbol": { "set": set } } } }),
        );
        let button = resolved(&project, INFO);
        let drawn = studio.draw(&project, INFO).expect("drawn");
        let Some(UsedSymbol::Bundled {
            id,
            from_preset: true,
        }) = &drawn.used.symbol
        else {
            panic!("{set}: {:?}", drawn.used.symbol);
        };
        assert!(
            id.starts_with(&format!("{set}:")),
            "{set} gives {id} ({:?})",
            button.symbol_pick
        );
        let symbol =
            bounds_of_color(&drawn.image, RED).unwrap_or_else(|| panic!("{set}: no symbol"));
        // The larger side of what the symbol draws fills the box.
        assert!(
            close(symbol.2.max(symbol.3) as f32, box_side, 2.5),
            "{set}: {symbol:?} in a box of {box_side}"
        );
        let (cx, cy) = center_of(symbol);
        assert!(
            close(cx, width as f32 / 2.0, 1.5) && close(cy, height as f32 / 2.0, 1.5),
            "{set}: {cx},{cy}"
        );
        // Around it is the template, not a background square of the set.
        let corner = drawn
            .image
            .get_pixel(width / 2 - (box_side / 2.0) as u32 - 6, height / 2)
            .0;
        assert!(corner[1] > 120 && corner[0] < 60, "{set}: {corner:?}");
    }
}

#[test]
fn the_tint_colors_a_bundled_symbol_and_leaves_a_users_picture_alone_unless_asked() {
    let studio = Studio::new("compose-tint");
    // A two-color picture of the user's.
    let mut picture = RgbaImage::from_pixel(40, 40, Rgba([0, 0, 255, 255]));
    for y in 0..40 {
        for x in 20..40 {
            picture.put_pixel(x, y, Rgba([255, 255, 0, 255]));
        }
    }
    let own = studio.asset(
        &png_bytes(&picture),
        "own.png",
        AssetKind::Symbol,
        AssetOrigin::OwnWork,
    );
    let user_symbol = json!({ "symbol": { "ref": format!("user:{own}") } });
    const BLUE: [u8; 3] = [0, 0, 255];
    const YELLOW: [u8; 3] = [255, 255, 0];
    let colors = |project: &super::project::Project| {
        let drawn = studio.draw(project, INFO).expect("drawn");
        [RED, BLUE, YELLOW, [0, 0, 0], [255, 255, 255]]
            .map(|color| bounds_of_color(&drawn.image, color).is_some())
    };
    let disc = studio.template(DISC_SVG.as_bytes(), "disc.svg", Shape::Circle);
    let base = |more: Value| {
        let mut layers = json!({ "global": { "template": { "id": disc } } });
        for (key, value) in more.as_object().expect("layers") {
            layers[key] = value.clone();
        }
        project_of(layers)
    };

    // No tint set anywhere: a bundled symbol is white, the user's picture keeps both colors.
    assert_eq!(colors(&base(json!({}))), [false, false, false, false, true]);
    assert_eq!(
        colors(&base(json!({ "buttons": { INFO: user_symbol } }))),
        [false, true, true, false, false]
    );
    // A tint from any layer colors both.
    let tinted = json!({ "families": { "round": { "tint": "#FF0000" } } });
    assert_eq!(
        colors(&base(tinted.clone())),
        [true, false, false, false, false]
    );
    let mut both = tinted;
    both["buttons"] = json!({ INFO: user_symbol });
    assert_eq!(colors(&base(both)), [true, false, false, false, false]);
    // "None" for the tint: the symbol's own color, which for a bundled symbol is black.
    let cleared = json!({ "global": { "template": { "id": disc }, "tint": "#FF0000" }, "buttons": { INFO: { "tint": { "none": true } } } });
    assert_eq!(
        colors(&project_of(cleared)),
        [false, false, false, true, false]
    );
}

#[test]
fn scale_padding_offset_rotation_and_flip_move_the_symbol_as_they_say() {
    let studio = Studio::new("compose-symbol-settings");
    let symbol = |settings: Value| {
        let project = disc_project(
            &studio,
            json!({ "buttons": { INFO: { "symbol": settings } } }),
        );
        let drawn = studio.draw(&project, INFO).expect("drawn");
        (
            bounds_of_color(&drawn.image, RED).expect("symbol"),
            drawn.image,
        )
    };
    let (width, height) = canvas_of(INFO, Quality::Uhd);
    let face = FACE_OF_CANVAS * width.min(height) as f32;
    // An arrow: wider than high, and not the same mirrored.
    let arrow = "phosphor:arrow-left";
    let (plain, plain_image) = symbol(json!({ "ref": arrow }));
    let plain_side = plain.2.max(plain.3) as f32;
    assert!(close(plain_side, 0.6 * face, 2.5), "{plain:?}");

    let (half, _) = symbol(json!({ "ref": arrow, "scale": 0.5 }));
    assert!(
        close(half.2.max(half.3) as f32, plain_side / 2.0, 2.0),
        "{half:?}"
    );
    assert!(close(center_of(half).0, center_of(plain).0, 1.0));

    let (padded, _) = symbol(json!({ "ref": arrow, "padding": 0.25 }));
    assert!(
        close(padded.2.max(padded.3) as f32, plain_side / 2.0, 2.0),
        "{padded:?}"
    );

    // A tenth of the face to the right and a twentieth up.
    let (moved, _) = symbol(json!({ "ref": arrow, "offset": [0.1, -0.05] }));
    assert!(close(
        center_of(moved).0 - center_of(plain).0,
        0.1 * face,
        1.5
    ));
    assert!(close(
        center_of(moved).1 - center_of(plain).1,
        -0.05 * face,
        1.5
    ));
    assert!(
        moved.2.abs_diff(plain.2) <= 1 && moved.3.abs_diff(plain.3) <= 1,
        "{moved:?} from {plain:?}"
    );

    // A quarter turn swaps width and height around the same middle.
    let (turned, _) = symbol(json!({ "ref": arrow, "rotation": 90 }));
    assert!(
        close(turned.2 as f32, plain.3 as f32, 2.0) && close(turned.3 as f32, plain.2 as f32, 2.0),
        "{turned:?} from {plain:?}"
    );
    assert!(
        close(center_of(turned).0, center_of(plain).0, 1.5)
            && close(center_of(turned).1, center_of(plain).1, 1.5)
    );

    // Mirrored left to right: the same box, and the picture is the mirror image inside it.
    let (flipped, flipped_image) = symbol(json!({ "ref": arrow, "flip": "horizontal" }));
    assert!(
        close(flipped.0 as f32, plain.0 as f32, 1.5) && flipped.2.abs_diff(plain.2) <= 2,
        "{flipped:?} from {plain:?}"
    );
    let red_in = |image: &RgbaImage, x_from: u32, x_to: u32| {
        (x_from..x_to)
            .flat_map(|x| (plain.1..plain.1 + plain.3).map(move |y| (x, y)))
            .filter(|(x, y)| {
                let pixel = image.get_pixel(*x, *y);
                pixel[0] > 200 && pixel[1] < 60
            })
            .count()
    };
    let middle = plain.0 + plain.2 / 2;
    let (left, right) = (
        red_in(&plain_image, plain.0, middle),
        red_in(&plain_image, middle, plain.0 + plain.2),
    );
    let (flipped_left, flipped_right) = (
        red_in(&flipped_image, plain.0, middle),
        red_in(&flipped_image, middle, plain.0 + plain.2),
    );
    assert_ne!(left, right, "an arrow is not the same on both sides");
    assert!(
        close(left as f32, flipped_right as f32, left as f32 * 0.08 + 8.0),
        "{left} and {flipped_right}"
    );
    assert!(
        close(right as f32, flipped_left as f32, right as f32 * 0.08 + 8.0),
        "{right} and {flipped_left}"
    );
}

#[test]
fn a_label_and_a_symbol_share_the_face_and_a_text_button_has_its_words() {
    if system_fonts().default_family().is_none() {
        eprintln!("no font is installed: nothing to check");
        return;
    }
    let studio = Studio::new("compose-label");
    const YELLOW: [u8; 3] = [255, 230, 0];
    let project = disc_project(
        &studio,
        json!({ "global": {
        "template": { "id": studio.template(SQUARE_SVG.as_bytes(), "square.svg", Shape::RoundedSquare) },
        "tint": "#FF0000",
        "label": { "color": "#FFE600" }
    } }),
    );

    // Symbol and words: the symbol above, the words below, neither over the other.
    let both = studio.draw(&project, CATEGORY).expect("drawn");
    let symbol = bounds_of_color(&both.image, RED).expect("symbol");
    let label = bounds_of_color(&both.image, YELLOW).expect("label");
    assert!(
        symbol.1 + symbol.3 <= label.1 + 1,
        "symbol {symbol:?} above label {label:?}"
    );
    assert_eq!(
        both.used.label.as_deref(),
        resolved(&project, CATEGORY).label_text.value.as_deref()
    );
    assert!(both.used.font.is_some() && both.used.symbol.is_some());
    let (width, height) = canvas_of(CATEGORY, Quality::Uhd);
    assert!(close(center_of(label).0, width as f32 / 2.0, 2.0));
    assert!(label.0 + label.2 <= width && label.1 + label.3 <= height);

    // Words only: in the middle, larger than they are under a symbol.
    let words = studio.draw(&project, FREE_LEVELS).expect("drawn");
    assert_eq!(words.used.symbol, None);
    assert!(bounds_of_color(&words.image, RED).is_none());
    let text = bounds_of_color(&words.image, YELLOW).expect("label");
    let (width, height) = canvas_of(FREE_LEVELS, Quality::Uhd);
    assert!(
        close(center_of(text).0, width as f32 / 2.0, 2.0)
            && close(center_of(text).1, height as f32 / 2.0, 3.0),
        "{text:?}"
    );
    assert_eq!(words.used.label.as_deref(), Some("Free\nLevels"));

    // The label scale makes the words smaller around the same middle.
    let mut smaller = project.clone();
    smaller.buttons.insert(
        FREE_LEVELS.to_string(),
        serde_json::from_value(json!({ "label": { "scale": 0.5 } })).expect("layer"),
    );
    let small = bounds_of_color(
        &studio.draw(&smaller, FREE_LEVELS).expect("drawn").image,
        YELLOW,
    )
    .expect("label");
    assert!(
        close(small.2 as f32, text.2 as f32 / 2.0, 3.0),
        "{small:?} from {text:?}"
    );

    // A font that is not installed is replaced, and the pack says so.
    let mut other_font = project.clone();
    other_font.global.label.font = super::settings::Setting::Set("No Such Font 12345".to_string());
    let drawn = studio.draw(&other_font, FREE_LEVELS).expect("drawn");
    let note = drawn
        .notes
        .iter()
        .find(|note| note.code == NoteCode::FontNotInstalled)
        .expect("note");
    assert_eq!(note.level, NoteLevel::Warning);
    assert!(note.message.contains("No Such Font 12345"));
    assert_eq!(drawn.used.font.as_deref(), system_fonts().default_family());
}

#[test]
fn menu_fx_on_the_symbol_stays_on_the_canvas_and_on_the_template_grows_past_it() {
    let studio = Studio::new("compose-menu-fx");
    let stroke = json!({ "effects": { "stroke": { "size": 8, "color": [0, 0, 0] } } });
    let (width, height) = canvas_of(INFO, Quality::Uhd);

    let plain = studio
        .draw(&disc_project(&studio, json!({})), INFO)
        .expect("drawn");
    let plain_symbol = bounds_of_color(&plain.image, RED).expect("symbol");
    assert!(bounds_of_color(&plain.image, [0, 0, 0]).is_none());
    assert!(!plain.used.menu_fx_symbol && !plain.used.menu_fx_template);

    // On the symbol: a black line around the red symbol, inside the button.
    let on_symbol = disc_project(
        &studio,
        json!({ "kinds": { "round.symbol": { "menuFx": { "symbol": stroke } } } }),
    );
    let drawn = studio.draw(&on_symbol, INFO).expect("drawn");
    assert_eq!(
        (drawn.image.dimensions(), drawn.padding),
        ((width, height), Padding::default())
    );
    let line = bounds_of_color(&drawn.image, [0, 0, 0]).expect("stroke");
    assert_eq!(
        bounds_of_color(&drawn.image, RED),
        Some(plain_symbol),
        "the symbol itself does not move"
    );
    assert!(
        line.0 + 6 <= plain_symbol.0 && line.0 + line.2 >= plain_symbol.0 + plain_symbol.2 + 6,
        "{line:?} around {plain_symbol:?}"
    );
    assert!(drawn.used.menu_fx_symbol && !drawn.used.menu_fx_template);

    // On the template: the line is around the disc, outside the canvas, which keeps its size.
    // The canvas is higher than wide, so the disc has room above and below and none beside it:
    // the picture grows by what the line needs past the canvas, and no more.
    let on_template = disc_project(
        &studio,
        json!({ "kinds": { "round.symbol": { "menuFx": { "template": stroke } } } }),
    );
    let drawn = studio.draw(&on_template, INFO).expect("drawn");
    assert!(
        (2..=8).contains(&drawn.padding.left) && (2..=8).contains(&drawn.padding.right),
        "{:?}",
        drawn.padding
    );
    assert_eq!((drawn.padding.top, drawn.padding.bottom), (0, 0));
    let line = bounds_of_color(&drawn.image, [0, 0, 0]).expect("stroke");
    assert_eq!((line.0, line.2), (0, drawn.image.width()), "{line:?}");
    assert_eq!(
        drawn.image.dimensions(),
        (
            width + drawn.padding.left + drawn.padding.right,
            height + drawn.padding.top + drawn.padding.bottom
        )
    );
    // Without the padding the button is where it was: the same symbol at the same place.
    let symbol = bounds_of_color(&drawn.image, RED).expect("symbol");
    assert_eq!(
        (
            symbol.0 - drawn.padding.left,
            symbol.1 - drawn.padding.top,
            symbol.2,
            symbol.3
        ),
        plain_symbol
    );
    assert!(drawn.used.menu_fx_template && !drawn.used.menu_fx_symbol);
    // The template's line is around the template only: right beside the symbol is the disc.
    let beside = drawn
        .image
        .get_pixel(symbol.0 - 3, symbol.1 + symbol.3 / 2 - symbol.3 / 4);
    let around_symbol = (symbol.0.saturating_sub(4)..symbol.0 + symbol.2 + 4)
        .flat_map(|x| (symbol.1.saturating_sub(4)..symbol.1 + symbol.3 + 4).map(move |y| (x, y)))
        .filter(|(x, y)| {
            let pixel = drawn.image.get_pixel(*x, *y);
            pixel[3] > 200 && pixel[0] < 30 && pixel[1] < 30 && pixel[2] < 30
        })
        .count();
    assert_eq!(
        around_symbol, 0,
        "a line around the symbol; beside it: {beside:?}"
    );

    // The same effect is half as thick at HD: a pixel value of an effect is for UHD.
    let hd = studio
        .draw_at(&on_template, INFO, Quality::Hd)
        .expect("drawn");
    assert!(
        hd.padding.left < drawn.padding.left && hd.padding.left >= 1,
        "{:?} and {:?}",
        hd.padding,
        drawn.padding
    );

    // Effects that need too much memory are left off, and the button is still drawn.
    let huge = json!({ "effects": {
        "dropShadow": { "distance": 30000, "size": 250 },
        "dropShadow#2": { "distance": 30000, "size": 250, "angle": 0 }
    } });
    let too_large = disc_project(
        &studio,
        json!({ "buttons": { INFO: { "menuFx": { "template": huge } } } }),
    );
    let drawn = studio.draw(&too_large, INFO).expect("drawn");
    if !drawn.used.menu_fx_template {
        assert!(drawn
            .notes
            .iter()
            .any(|note| note.code == NoteCode::StyleTooLarge));
        assert_eq!(drawn.image.dimensions(), (width, height));
    }
}

#[test]
fn the_two_stacks_draw_on_their_own_part_and_the_symbols_covers_the_label() {
    if system_fonts().default_family().is_none() {
        eprintln!("no font is installed: nothing to check");
        return;
    }
    let studio = Studio::new("compose-menu-fx-parts");
    const BLUE: [u8; 3] = [0, 0, 255];
    const YELLOW: [u8; 3] = [255, 230, 0];
    const WHITE: [u8; 3] = [255, 255, 255];
    let overlay = |color: [u8; 3]| json!({ "effects": { "colorOverlay": { "color": color } } });
    let project = |menu_fx: Value| {
        disc_project(
            &studio,
            json!({
                "global": {
                    "template": { "id": studio.template(SQUARE_SVG.as_bytes(), "square.svg", Shape::RoundedSquare) },
                    "tint": "#FF0000",
                    "label": { "color": "#FFE600" },
                    "menuFx": menu_fx
                }
            }),
        )
    };
    let has = |image: &RgbaImage, color: [u8; 3]| bounds_of_color(image, color).is_some();
    let template_blue = [0x20, 0x40, 0xc0];

    // An overlay on the template recolors the template and leaves the symbol and the label.
    let drawn = studio
        .draw(&project(json!({ "template": overlay(WHITE) })), CATEGORY)
        .expect("drawn");
    assert!(has(&drawn.image, WHITE) && !has(&drawn.image, template_blue));
    assert!(has(&drawn.image, RED) && has(&drawn.image, YELLOW));

    // An overlay on the symbol recolors the symbol and the label, and leaves the template.
    let drawn = studio
        .draw(&project(json!({ "symbol": overlay(BLUE) })), CATEGORY)
        .expect("drawn");
    assert!(has(&drawn.image, template_blue));
    assert!(has(&drawn.image, BLUE) && !has(&drawn.image, RED) && !has(&drawn.image, YELLOW));
    assert!(drawn.used.menu_fx_symbol && !drawn.used.menu_fx_template);

    // A button with words only: the symbol's effects are on the words.
    let words = studio
        .draw(&project(json!({ "symbol": overlay(BLUE) })), FREE_LEVELS)
        .expect("drawn");
    assert!(has(&words.image, BLUE) && !has(&words.image, YELLOW));
    assert!(words.used.menu_fx_symbol);

    // Both at once, each with its own color.
    let drawn = studio
        .draw(
            &project(json!({ "template": overlay(WHITE), "symbol": overlay(BLUE) })),
            CATEGORY,
        )
        .expect("drawn");
    assert!(has(&drawn.image, WHITE) && has(&drawn.image, BLUE));
    assert!(!has(&drawn.image, RED) && !has(&drawn.image, template_blue));
    assert!(drawn.used.menu_fx_symbol && drawn.used.menu_fx_template);

    // A template alone has nothing for the symbol's effects to be on.
    let base = studio
        .draw(&project(json!({ "symbol": overlay(BLUE) })), PLAIN)
        .expect("drawn");
    assert!(!has(&base.image, BLUE) && !base.used.menu_fx_symbol);

    // Custom art takes the template's place, and the template's effects with it.
    let art = studio.asset(
        &png_bytes(&RgbaImage::from_pixel(60, 30, Rgba([255, 0, 255, 255]))),
        "art.png",
        AssetKind::Art,
        AssetOrigin::OwnWork,
    );
    let mut with_art = project(json!({ "template": overlay(WHITE), "symbol": overlay(BLUE) }));
    with_art.buttons.insert(
        DISCORD.to_string(),
        serde_json::from_value(json!({ "mode": "customArt", "art": art })).expect("layer"),
    );
    let custom = studio.draw(&with_art, DISCORD).expect("drawn");
    assert!(has(&custom.image, WHITE) && !has(&custom.image, [255, 0, 255]));
    assert!(custom.used.menu_fx_template && !custom.used.menu_fx_symbol);
}

/// The pixel in the middle of a drawn button that has nothing on its template: the template's
/// own color there.
fn middle_of(drawn: &super::compose::Composed) -> [u8; 4] {
    let (width, height) = drawn.image.dimensions();
    drawn.image.get_pixel(width / 2, height / 2).0
}

#[test]
fn the_colors_of_the_template_are_changed_and_nothing_else() {
    let studio = Studio::new("compose-template-color");
    // The disc is #00A050. Every round button gets the colors in `template`.
    let with = |template: Value| {
        disc_project(
            &studio,
            json!({ "families": { "round": { "template": template } } }),
        )
    };
    let plain = studio.draw(&with(json!({})), PLAIN).expect("drawn");
    assert_eq!(middle_of(&plain), [0, 160, 80, 255]);
    assert!(!plain.used.template_recolored);

    for (template, color) in [
        // A third of the color wheel.
        (json!({ "hue": 120 }), [80, 0, 160]),
        // Multiplied by orange: no red in the disc to keep, half of its green, none of its blue.
        (json!({ "tint": "#FF8000" }), [0, 80, 0]),
        (json!({ "saturation": -1 }), [160, 160, 160]),
        // Halfway to black.
        (json!({ "brightness": -0.5 }), [0, 80, 40]),
        // The tint first, then the turn: orange times the disc is a dark green, turned to blue.
        (json!({ "tint": "#FF8000", "hue": 120 }), [0, 0, 80]),
    ] {
        let drawn = studio.draw(&with(template.clone()), PLAIN).expect("drawn");
        let [red, green, blue, alpha] = middle_of(&drawn);
        assert_eq!(([red, green, blue], alpha), (color, 255), "{template}");
        assert!(drawn.used.template_recolored, "{template}");
        // The template is where it was, and as large.
        assert_eq!(drawn.image.dimensions(), plain.image.dimensions());
        assert_eq!(
            visible_bounds(&drawn.image),
            visible_bounds(&plain.image),
            "{template}"
        );
    }

    // The symbol on the template keeps its own color, and its place.
    let before = studio.draw(&with(json!({})), INFO).expect("drawn");
    let after = studio
        .draw(&with(json!({ "hue": 120 })), INFO)
        .expect("drawn");
    assert!(bounds_of_color(&after.image, GREEN).is_none());
    assert!(bounds_of_color(&after.image, [80, 0, 160]).is_some());
    // Exactly red: the edge of the symbol is mixed with the template, whose color changed.
    let red_pixels = |image: &RgbaImage| -> Vec<(u32, u32)> {
        image
            .enumerate_pixels()
            .filter(|(_, _, pixel)| pixel.0 == [255, 0, 0, 255])
            .map(|(x, y, _)| (x, y))
            .collect()
    };
    assert!(!red_pixels(&before.image).is_empty());
    assert_eq!(red_pixels(&after.image), red_pixels(&before.image));

    // Colors that change nothing leave every pixel as it was, and nothing is reported.
    let same = studio
        .draw(
            &with(json!({ "tint": "#FFFFFF", "hue": 0, "saturation": 0, "brightness": 0 })),
            INFO,
        )
        .expect("drawn");
    assert_eq!(same.image, before.image);
    assert!(!same.used.template_recolored);

    // "None" at a button switches the family's tint off for it.
    let mut own = with(json!({ "tint": "#FF8000" }));
    own.buttons.insert(
        PLAIN.to_string(),
        serde_json::from_value(json!({ "template": { "tint": { "none": true } } })).expect("layer"),
    );
    let kept = studio.draw(&own, PLAIN).expect("drawn");
    assert_eq!(kept.image, plain.image);
    assert!(!kept.used.template_recolored);
}

#[test]
fn the_colors_of_the_template_come_before_its_menu_fx_and_reach_custom_art() {
    let studio = Studio::new("compose-template-color-fx");
    const BLUE: [u8; 3] = [0, 0, 255];
    let has = |image: &RgbaImage, color: [u8; 3]| bounds_of_color(image, color).is_some();

    // A blue line around the disc stays blue under an orange tint: the tint is on the template's
    // picture, and the line is drawn after it. Tinted, that blue would be black.
    let stroke = json!({ "effects": { "stroke": { "size": 8, "color": BLUE } } });
    let project = disc_project(
        &studio,
        json!({ "families": { "round": {
            "template": { "tint": "#FF8000" },
            "menuFx": { "template": stroke }
        } } }),
    );
    let drawn = studio.draw(&project, PLAIN).expect("drawn");
    let (width, height) = drawn.image.dimensions();
    assert_eq!(
        drawn.image.get_pixel(width / 2, height / 2).0,
        [0, 80, 0, 255]
    );
    assert!(has(&drawn.image, BLUE));
    assert!(drawn.used.template_recolored && drawn.used.menu_fx_template);

    // Custom art is in the template's place, so it takes the colors too: magenta, a third of the
    // wheel on, is yellow.
    let art = studio.asset(
        &png_bytes(&RgbaImage::from_pixel(60, 30, Rgba([255, 0, 255, 255]))),
        "art.png",
        AssetKind::Art,
        AssetOrigin::OwnWork,
    );
    let custom = |template: Value| {
        let mut project = disc_project(&studio, json!({ "global": { "template": template } }));
        project.buttons.insert(
            DISCORD.to_string(),
            serde_json::from_value(json!({ "mode": "customArt", "art": art })).expect("layer"),
        );
        studio.draw(&project, DISCORD).expect("drawn")
    };
    let own = custom(json!({}));
    assert!(has(&own.image, [255, 0, 255]) && !own.used.template_recolored);
    let turned = custom(json!({ "hue": 120 }));
    assert!(has(&turned.image, [255, 255, 0]) && !has(&turned.image, [255, 0, 255]));
    assert!(turned.used.template_recolored);
}

#[test]
fn the_mode_decides_what_is_drawn() {
    let studio = Studio::new("compose-modes");
    let art = studio.asset(
        &png_bytes(&RgbaImage::from_pixel(60, 30, Rgba([255, 0, 255, 255]))),
        "art.png",
        AssetKind::Art,
        AssetOrigin::OwnWork,
    );
    let draw = |settings: Value, name: &str| {
        let project = disc_project(&studio, json!({ "buttons": { name: settings } }));
        studio.draw(&project, name).expect("drawn")
    };
    let has = |image: &RgbaImage, color: [u8; 3]| bounds_of_color(image, color).is_some();

    let compose = draw(json!({}), INFO);
    assert!(has(&compose.image, GREEN) && has(&compose.image, RED));

    let base_only = draw(json!({ "mode": "baseOnly" }), INFO);
    assert!(has(&base_only.image, GREEN) && !has(&base_only.image, RED));
    assert_eq!(base_only.used.symbol, None);

    // Symbol only: no template, and the symbol fills nearly the whole canvas.
    let symbol_only = draw(json!({ "mode": "symbolOnly" }), INFO);
    assert!(!has(&symbol_only.image, GREEN) && has(&symbol_only.image, RED));
    assert_eq!(symbol_only.used.template, None);
    let (width, _) = canvas_of(INFO, Quality::Uhd);
    let symbol = bounds_of_color(&symbol_only.image, RED).expect("symbol");
    assert!(
        symbol.2.max(symbol.3) as f32 > 0.55 * width as f32,
        "{symbol:?}"
    );

    // "None" for the template in compose mode is the same bare symbol, in the shape's own box.
    let no_base = draw(json!({ "template": { "id": { "none": true } } }), INFO);
    assert!(!has(&no_base.image, GREEN) && has(&no_base.image, RED));

    // Custom art: the picture, as large as fits, in the middle; nothing else.
    let custom = draw(json!({ "mode": "customArt", "art": art }), DISCORD);
    let (width, height) = canvas_of(DISCORD, Quality::Uhd);
    assert_eq!(custom.image.dimensions(), (width, height));
    let picture = bounds_of_color(&custom.image, [255, 0, 255]).expect("art");
    assert!(
        close(picture.2 as f32, width as f32, 1.5)
            && close(picture.3 as f32, width as f32 / 2.0, 1.5),
        "{picture:?}"
    );
    assert!(close(center_of(picture).1, height as f32 / 2.0, 1.0));
    assert_eq!(custom.used.art.as_deref(), Some(art.as_str()));
    assert!(custom.used.template.is_none() && custom.used.symbol.is_none());
    assert!(!has(&custom.image, RED) && !has(&custom.image, [32, 64, 192]));
}

#[test]
fn art_of_unknown_source_is_used_and_reported() {
    let studio = Studio::new("compose-unknown-source");
    let found_template = studio.asset(
        DISC_SVG.as_bytes(),
        "found disc.svg",
        AssetKind::Template,
        AssetOrigin::Unknown,
    );
    let found_symbol = studio.asset(
        &png_bytes(&round_button(48, [200, 0, 0])),
        "found symbol.png",
        AssetKind::Symbol,
        AssetOrigin::Unknown,
    );
    let own_symbol = studio.asset(
        &png_bytes(&round_button(48, [0, 0, 200])),
        "own symbol.png",
        AssetKind::Symbol,
        AssetOrigin::OwnWork,
    );
    let project = project_of(json!({
        "global": { "template": { "id": found_template } },
        "buttons": {
            INFO: { "symbol": { "ref": format!("user:{found_symbol}") } },
            FRIENDS: { "symbol": { "ref": format!("user:{own_symbol}") } }
        }
    }));
    // Not blocked: the button is drawn.
    let drawn = studio.draw(&project, INFO).expect("drawn, not blocked");
    let unknown: Vec<_> = drawn
        .notes
        .iter()
        .filter(|note| note.code == NoteCode::UnknownSource)
        .collect();
    assert_eq!(unknown.len(), 2, "{:?}", drawn.notes);
    assert!(unknown
        .iter()
        .all(|note| note.level == NoteLevel::Warning && note.sprite == INFO));
    let subjects: Vec<&str> = unknown
        .iter()
        .filter_map(|note| note.subject.as_deref())
        .collect();
    assert!(
        subjects.contains(&found_template.as_str()) && subjects.contains(&found_symbol.as_str())
    );
    assert!(unknown
        .iter()
        .any(|note| note.message.contains("found symbol")));
    assert_eq!(
        drawn.used.symbol,
        Some(UsedSymbol::User {
            asset: found_symbol
        })
    );

    // The user's own symbol on the same template: only the template is reported.
    let drawn = studio.draw(&project, FRIENDS).expect("drawn");
    let unknown: Vec<_> = drawn
        .notes
        .iter()
        .filter(|note| note.code == NoteCode::UnknownSource)
        .collect();
    assert_eq!(unknown.len(), 1);
    assert_eq!(unknown[0].subject.as_deref(), Some(found_template.as_str()));
}

#[test]
fn replacing_a_logo_or_using_a_logo_symbol_is_reported_with_a_trademark_notice() {
    let studio = Studio::new("compose-trademark");
    // By default a logo is kept, so there is nothing to draw and nothing to report.
    let default = disc_project(&studio, json!({}));
    assert!(!resolved(&default, DISCORD).generates());

    // Replaced with a button of the user's making: one notice, however it is replaced.
    for settings in [
        json!({ "mode": "compose" }),
        json!({ "mode": "compose", "symbol": { "ref": "lucide:message-circle" } }),
        json!({ "mode": "baseOnly" }),
    ] {
        let project = disc_project(&studio, json!({ "buttons": { DISCORD: settings.clone() } }));
        let drawn = studio.draw(&project, DISCORD).expect("drawn, not blocked");
        let notices: Vec<_> = drawn
            .notes
            .iter()
            .filter(|note| note.code == NoteCode::Trademark)
            .collect();
        assert_eq!(notices.len(), 1, "{settings}: {:?}", drawn.notes);
        assert_eq!(notices[0].level, NoteLevel::Warning);
        assert!(notices[0].message.contains("trademark"));
    }
    // A logo symbol on a button that is no logo is reported too, and an ordinary symbol is not.
    let logo = disc_project(
        &studio,
        json!({ "buttons": { INFO: { "symbol": { "ref": "phosphor:youtube-logo" } } } }),
    );
    let drawn = studio.draw(&logo, INFO).expect("drawn");
    let notice = drawn
        .notes
        .iter()
        .find(|note| note.code == NoteCode::Trademark)
        .expect("notice");
    assert_eq!(notice.subject.as_deref(), Some("phosphor:youtube-logo"));
    assert!(studio.draw(&default, INFO).expect("drawn").notes.is_empty());
}

#[test]
fn a_button_that_cannot_be_drawn_says_why_and_is_left_to_be_kept() {
    let studio = Studio::new("compose-missing");
    let gone = "ab".repeat(32);
    let cases = [
        (
            json!({ "template": { "id": gone } }),
            NoteCode::MissingAsset,
            "template",
        ),
        (
            json!({ "symbol": { "ref": format!("user:{gone}") } }),
            NoteCode::MissingAsset,
            "symbol",
        ),
        (
            json!({ "mode": "customArt", "art": gone }),
            NoteCode::MissingAsset,
            "custom art",
        ),
        (
            json!({ "symbol": { "ref": "phosphor:not-an-icon" } }),
            NoteCode::MissingSymbol,
            "not-an-icon",
        ),
    ];
    for (settings, code, word) in cases {
        let project = disc_project(&studio, json!({ "buttons": { INFO: settings.clone() } }));
        let note = studio
            .draw(&project, INFO)
            .err()
            .unwrap_or_else(|| panic!("{settings} was drawn"));
        assert_eq!(
            (note.code, note.level),
            (code, NoteLevel::Warning),
            "{settings}"
        );
        assert_eq!(note.sprite, INFO);
        assert!(note.message.contains(word), "{}", note.message);
        assert!(note.message.contains("kept as it is"), "{}", note.message);
    }
    // A template is not a symbol.
    let template = studio.template(DISC_SVG.as_bytes(), "disc.svg", Shape::Circle);
    let wrong_kind = disc_project(
        &studio,
        json!({ "buttons": { INFO: { "symbol": { "ref": format!("user:{template}") } } } }),
    );
    assert!(studio.draw(&wrong_kind, INFO).is_err());

    // A template made for another shape is used, and mentioned.
    let square_on_circle = disc_project(
        &studio,
        json!({ "buttons": { INFO: {
        "template": { "id": studio.template(SQUARE_SVG.as_bytes(), "square.svg", Shape::RoundedSquare) }
    } } }),
    );
    let drawn = studio.draw(&square_on_circle, INFO).expect("drawn");
    let note = drawn
        .notes
        .iter()
        .find(|note| note.code == NoteCode::ShapeMismatch)
        .expect("note");
    assert_eq!(note.level, NoteLevel::Info);

    // A set without the meaning: the preset's symbol, mentioned.
    let fallback = disc_project(
        &studio,
        json!({ "buttons": { DISCORD: { "mode": "compose", "symbol": { "set": "lucide" } } } }),
    );
    let drawn = studio.draw(&fallback, DISCORD).expect("drawn");
    assert!(drawn
        .notes
        .iter()
        .any(|note| note.code == NoteCode::SymbolSetFallback && note.level == NoteLevel::Info));
}

#[test]
fn the_same_settings_always_give_the_same_pixels() {
    let studio = Studio::new("compose-same");
    let project = disc_project(
        &studio,
        json!({ "global": {
        "template": { "id": studio.template(DISC_SVG.as_bytes(), "disc.svg", Shape::Circle) },
        "tint": "#FF0000",
        "label": { "text": "Info" },
        "menuFx": { "symbol": { "effects": { "stroke": { "size": 6 } } }, "template": { "effects": { "dropShadow": {} } } }
    } }),
    );
    let first = studio.draw(&project, INFO).expect("drawn");
    let second = studio.draw(&project, INFO).expect("drawn");
    assert_eq!(first.image, second.image);
    assert_eq!((first.padding, &first.used), (second.padding, &second.used));
    // A second library on the same folder draws the same too: nothing depends on what is cached.
    let other = super::library::Library::open(studio.dir.path());
    let context = super::compose::ComposeContext {
        library: &other,
        fonts: system_fonts(),
        game_files_root: studio.dir.path(),
    };
    let third = super::compose::compose(
        &context,
        &resolved(&project, INFO),
        canvas_of(INFO, Quality::Uhd),
        Quality::Uhd,
    )
    .expect("drawn");
    assert_eq!(first.image, third.image);
}

#[test]
fn a_templates_own_slots_replace_the_catalogs() {
    let studio = Studio::new("compose-slots");
    let mut manifest = TemplateManifest::whole(Shape::Circle);
    // The symbol in the top left quarter of the face, a third of its size.
    manifest.slots.symbol = Some(TemplateSlot {
        cx: 0.3,
        cy: 0.3,
        w: 0.3,
        h: 0.3,
        padding: 0.0,
        align_x: Default::default(),
        align_y: Default::default(),
        square_from_height: false,
    });
    manifest.face = Rect {
        x: 0.0,
        y: 0.0,
        w: 1.0,
        h: 1.0,
    };
    let id = studio.template_with(DISC_SVG.as_bytes(), "slots.svg", manifest);
    let project = project_of(json!({ "global": { "template": { "id": id }, "tint": "#FF0000" } }));
    let drawn = studio.draw(&project, INFO).expect("drawn");
    let (width, height) = canvas_of(INFO, Quality::Uhd);
    let face = FACE_OF_CANVAS * width.min(height) as f32;
    let symbol = bounds_of_color(&drawn.image, RED).expect("symbol");
    assert!(
        close(symbol.2.max(symbol.3) as f32, 0.3 * face, 2.0),
        "{symbol:?}"
    );
    let face_left = (width as f32 - face) / 2.0;
    let face_top = (height as f32 - face) / 2.0;
    let (cx, cy) = center_of(symbol);
    assert!(
        close(cx, face_left + 0.3 * face, 1.5) && close(cy, face_top + 0.3 * face, 1.5),
        "{cx},{cy}"
    );

    // The template scale makes the face, and with it the slot, smaller around the canvas middle.
    let smaller = project_of(
        json!({ "global": { "template": { "id": id, "scale": 0.5 }, "tint": "#FF0000" } }),
    );
    let drawn = studio.draw(&smaller, INFO).expect("drawn");
    let disc = bounds_of_color(&drawn.image, GREEN).expect("disc");
    assert!(close(disc.2 as f32, face / 2.0, 2.0), "{disc:?}");
    assert!(close(center_of(disc).0, width as f32 / 2.0, 1.0));
    let symbol = bounds_of_color(&drawn.image, RED).expect("symbol");
    assert!(
        close(symbol.2.max(symbol.3) as f32, 0.15 * face, 2.0),
        "{symbol:?}"
    );
}

#[test]
fn a_manifest_is_suggested_from_the_picture_and_a_broken_one_is_refused() {
    // A disc, a rounded square and a bar are told apart.
    assert_eq!(
        suggest_manifest(&round_button(200, [1, 2, 3])).shape,
        Shape::Circle
    );
    let square = RgbaImage::from_pixel(120, 120, Rgba([1, 2, 3, 255]));
    let suggested = suggest_manifest(&square);
    assert_eq!(
        (suggested.shape, suggested.fit, suggested.face),
        (Shape::RoundedSquare, FitMode::Contain, Rect::WHOLE)
    );
    let bar = suggest_manifest(&long_button(300, 90, [1, 2, 3]));
    assert_eq!((bar.shape, bar.fit), (Shape::Long, FitMode::NineSlice));
    // A soft shadow is not part of the face.
    let mut shadowed = RgbaImage::from_pixel(200, 200, Rgba([0, 0, 0, 80]));
    for y in 20..120 {
        for x in 40..140 {
            shadowed.put_pixel(x, y, Rgba([9, 9, 9, 255]));
        }
    }
    assert_eq!(
        suggest_manifest(&shadowed).face,
        Rect {
            x: 0.2,
            y: 0.1,
            w: 0.5,
            h: 0.5
        }
    );
    // Nothing solid: the whole picture.
    assert_eq!(
        suggest_manifest(&RgbaImage::from_pixel(10, 10, Rgba([0, 0, 0, 80]))).face,
        Rect::WHOLE
    );

    let check = |change: fn(&mut TemplateManifest)| {
        let mut manifest = TemplateManifest::whole(Shape::Circle);
        change(&mut manifest);
        manifest.check()
    };
    assert!(check(|_| {}).is_ok());
    assert!(check(|m| m.shape = Shape::Art).is_err());
    assert!(check(|m| m.face = Rect {
        x: 0.5,
        y: 0.0,
        w: 0.8,
        h: 1.0
    })
    .is_err());
    assert!(check(|m| m.face.w = f32::NAN).is_err());
    assert!(check(|m| m.nine_slice = Some(Insets {
        left: 0.6,
        top: 0.0,
        right: 0.6,
        bottom: 0.0
    }))
    .is_err());
    assert!(check(|m| {
        m.variants.insert(ButtonState::Off, "nope".to_string());
    })
    .is_err());
    assert!(check(|m| {
        m.qualities.insert(Quality::Uhd, "ab".repeat(32));
    })
    .is_err());
    assert!(check(|m| m.slots.symbol = Some(TemplateSlot {
        cx: 0.5,
        cy: 0.5,
        w: 0.0,
        h: 0.5,
        padding: 0.0,
        align_x: Default::default(),
        align_y: Default::default(),
        square_from_height: false
    }))
    .is_err());

    // A manifest is written as the analysis sketches it.
    let manifest: TemplateManifest = serde_json::from_value(json!({
        "shape": "circle", "fit": "contain",
        "face": { "x": 0.03, "y": 0.02, "w": 0.94, "h": 0.94 },
        "slots": { "symbol": { "cx": 0.5, "cy": 0.5, "w": 0.6, "h": 0.6, "padding": 0.05, "alignX": "left" } },
        "later": true
    }))
    .expect("manifest");
    assert!(manifest.check().is_ok());
    assert_eq!(manifest.slots.symbol.expect("slot").padding, 0.05);
    assert_eq!(
        serde_json::to_value(&manifest).expect("json")["later"],
        json!(true)
    );

    // A manifest from when symbols were called icons is read, and written with the new names.
    let slot = json!({ "cx": 0.5, "cy": 0.4, "w": 0.6, "h": 0.6 });
    let old: TemplateManifest = serde_json::from_value(json!({
        "shape": "circle", "fit": "contain",
        "face": { "x": 0.03, "y": 0.02, "w": 0.94, "h": 0.94 },
        "slots": { "icon": slot, "iconWithLabel": slot }
    }))
    .expect("old names");
    assert_eq!(old.slots.symbol.expect("slot").cy, 0.4);
    assert_eq!(old.slots.symbol_with_label.expect("slot").cy, 0.4);
    let written = serde_json::to_value(&old).expect("json");
    let slots = written["slots"].as_object().expect("slots");
    assert!(slots.contains_key("symbol") && slots.contains_key("symbolWithLabel"));
    assert!(!slots.contains_key("icon") && !slots.contains_key("iconWithLabel"));
}
