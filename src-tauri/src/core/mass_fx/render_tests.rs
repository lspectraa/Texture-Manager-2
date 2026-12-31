//! The renderer on small drawn shapes: where each effect lies, how effects stack, and what the
//! blending options do. `reference_tests` compares the same code with Photoshop's own renders.

use image::{Rgba, RgbaImage};

use super::blend::rgb_from_u8;
use super::memory::DRAWING_BUDGET_BYTES;
use super::raster::Plane;
use super::render::{
    apply_style, composite_layer, draw_padded, drawing_bytes, style_extent, style_is_identity,
    style_padding, Canvas, Layer, Padding, RenderOptions, Styled,
};
use super::style::{
    BevelDirection, BevelEmbossEffect, BevelStyle, BevelTechnique, BlendMode, BlendingOptions,
    Channels, ColorOverlayEffect, Contour, ContourPreset, Effect, GlobalLight, GlowEffect,
    Gradient, GradientFill, GradientOverlayEffect, MassFxStyle, OpacityStop, PatternOverlayEffect,
    SatinEffect, ShadowEffect, StrokeEffect, StrokeFillType, StrokePosition, MAX_DISTANCE_PX,
    MAX_SIZE_PX,
};

/// Side of the test sprites, and where the square on them starts and ends.
const SIDE: u32 = 40;
const NEAR: u32 = 10;
const FAR: u32 = 30;
const MIDDLE: u32 = 20;

const RED: [u8; 3] = [255, 0, 0];
const GREEN: [u8; 3] = [0, 255, 0];
const BLUE: [u8; 3] = [0, 0, 255];
const GREY: [u8; 3] = [128, 128, 128];

/// An opaque square from `NEAR` to `FAR` on a transparent sprite.
fn square(color: [u8; 3]) -> RgbaImage {
    RgbaImage::from_fn(SIDE, SIDE, |x, y| {
        if (NEAR..FAR).contains(&x) && (NEAR..FAR).contains(&y) {
            Rgba([color[0], color[1], color[2], 255])
        } else {
            Rgba([0, 0, 0, 0])
        }
    })
}

/// A disc with a soft edge that touches the box from `NEAR` to `FAR`.
fn disc(color: [u8; 3]) -> RgbaImage {
    let radius = (FAR - NEAR) as f32 / 2.0;
    RgbaImage::from_fn(SIDE, SIDE, |x, y| {
        let dx = x as f32 + 0.5 - MIDDLE as f32;
        let dy = y as f32 + 0.5 - MIDDLE as f32;
        let cover = (radius - (dx * dx + dy * dy).sqrt() + 0.5).clamp(0.0, 1.0);
        Rgba([color[0], color[1], color[2], (cover * 255.0).round() as u8])
    })
}

fn style(effects: Vec<Effect>) -> MassFxStyle {
    MassFxStyle {
        effects,
        ..MassFxStyle::default()
    }
}

/// The styled sprite with the sprite in the middle: what it grew by on the side it grew most on is
/// added on every side.
fn draw_with(sprite: &RgbaImage, style: &MassFxStyle, options: RenderOptions) -> RgbaImage {
    let Styled { image, padding } = apply_style(sprite, style, options);
    let Padding {
        left,
        top,
        right,
        bottom,
    } = padding;
    assert_eq!(image.width(), sprite.width() + left + right);
    assert_eq!(image.height(), sprite.height() + top + bottom);
    let even = left.max(top).max(right).max(bottom);
    let mut centred = RgbaImage::new(sprite.width() + 2 * even, sprite.height() + 2 * even);
    image::imageops::replace(
        &mut centred,
        &image,
        i64::from(even - left),
        i64::from(even - top),
    );
    centred
}

fn draw(sprite: &RgbaImage, style: &MassFxStyle) -> RgbaImage {
    draw_with(sprite, style, RenderOptions::default())
}

/// How far the drawn picture reaches past the sprite on every side.
fn pad(sprite: &RgbaImage, drawn: &RgbaImage) -> u32 {
    assert_eq!(
        drawn.width() - sprite.width(),
        drawn.height() - sprite.height()
    );
    assert_eq!(
        (drawn.width() - sprite.width()) % 2,
        0,
        "the sprite must stay in the middle"
    );
    (drawn.width() - sprite.width()) / 2
}

/// The pixel of `drawn` that lies over pixel `x`,`y` of the sprite; either may be outside it.
fn at(drawn: &RgbaImage, pad: u32, x: i32, y: i32) -> [u8; 4] {
    drawn
        .get_pixel((x + pad as i32) as u32, (y + pad as i32) as u32)
        .0
}

fn stroke(size: u16, position: StrokePosition, color: [u8; 3]) -> Effect {
    Effect::Stroke(StrokeEffect {
        size,
        position,
        color,
        ..StrokeEffect::default()
    })
}

fn overlay(color: [u8; 3]) -> Effect {
    Effect::ColorOverlay(ColorOverlayEffect {
        color,
        ..ColorOverlayEffect::default()
    })
}

/// A hard shadow at full strength with its own angle, so that its place can be told exactly.
fn hard_shadow(angle: i16, distance: u16) -> ShadowEffect {
    ShadowEffect {
        blend_mode: BlendMode::Normal,
        opacity: 100,
        angle,
        use_global_light: false,
        distance,
        size: 0,
        ..ShadowEffect::default()
    }
}

fn opaque(color: [u8; 3]) -> [u8; 4] {
    [color[0], color[1], color[2], 255]
}

#[test]
fn a_style_with_nothing_switched_on_returns_the_sprite() {
    let sprite = disc(BLUE);
    assert!(style_is_identity(&MassFxStyle::default()));
    assert_eq!(draw(&sprite, &MassFxStyle::default()), sprite);

    let off = style(vec![Effect::Stroke(StrokeEffect {
        enabled: false,
        ..StrokeEffect::default()
    })]);
    assert!(style_is_identity(&off));
    assert_eq!(style_extent(&off, 1.0), 0);
    assert_eq!(draw(&sprite, &off), sprite);

    assert!(!style_is_identity(&style(vec![overlay(RED)])));
    let faded = MassFxStyle {
        blending: BlendingOptions {
            opacity: 50,
            ..BlendingOptions::default()
        },
        ..MassFxStyle::default()
    };
    assert!(!style_is_identity(&faded));
}

#[test]
fn a_sprite_grows_evenly_and_only_for_effects_that_reach_outside() {
    let sprite = square(BLUE);
    let outside = style(vec![stroke(4, StrokePosition::Outside, RED)]);
    let drawn = draw(&sprite, &outside);
    assert_eq!(pad(&sprite, &drawn), style_extent(&outside, 1.0));
    assert!((4..=6).contains(&style_extent(&outside, 1.0)));

    let shadow = style(vec![Effect::DropShadow(hard_shadow(90, 9))]);
    assert!(style_extent(&shadow, 1.0) >= 9);

    let on_the_icon = style(vec![
        Effect::BevelEmboss(BevelEmbossEffect::default()),
        stroke(4, StrokePosition::Inside, RED),
        Effect::InnerShadow(ShadowEffect::default()),
        Effect::InnerGlow(GlowEffect::default()),
        Effect::Satin(SatinEffect::default()),
        overlay(RED),
        Effect::GradientOverlay(GradientOverlayEffect::default()),
        Effect::PatternOverlay(PatternOverlayEffect::default()),
    ]);
    assert_eq!(style_extent(&on_the_icon, 1.0), 0);
    assert_eq!(
        draw(&sprite, &on_the_icon).dimensions(),
        sprite.dimensions()
    );
}

#[test]
fn effects_that_lie_on_the_icon_never_change_its_transparency() {
    for sprite in [disc(BLUE), square(GREY)] {
        let everything = style(vec![
            Effect::BevelEmboss(BevelEmbossEffect::default()),
            Effect::InnerShadow(ShadowEffect {
                distance: 5,
                opacity: 80,
                ..ShadowEffect::default()
            }),
            Effect::InnerGlow(GlowEffect {
                size: 6,
                opacity: 80,
                ..GlowEffect::default()
            }),
            Effect::Satin(SatinEffect::default()),
            Effect::ColorOverlay(ColorOverlayEffect {
                opacity: 50,
                ..ColorOverlayEffect::default()
            }),
            Effect::GradientOverlay(GradientOverlayEffect {
                opacity: 50,
                ..GradientOverlayEffect::default()
            }),
            Effect::PatternOverlay(PatternOverlayEffect {
                opacity: 50,
                ..PatternOverlayEffect::default()
            }),
        ]);
        let drawn = draw(&sprite, &everything);
        assert_eq!(drawn.dimensions(), sprite.dimensions());
        assert_ne!(drawn, sprite);
        for (before, after) in sprite.pixels().zip(drawn.pixels()) {
            assert_eq!(before[3], after[3]);
        }
    }
}

#[test]
fn a_color_overlay_recolours_the_icon_up_to_its_soft_edge() {
    let sprite = disc(BLUE);
    let drawn = draw(&sprite, &style(vec![overlay(RED)]));
    for (before, after) in sprite.pixels().zip(drawn.pixels()) {
        assert_eq!(before[3], after[3]);
        if after[3] > 0 {
            assert_eq!([after[0], after[1], after[2]], RED);
        }
    }
}

#[test]
fn the_overlays_stack_color_over_gradient_over_pattern_whatever_the_list_order() {
    let sprite = square(BLUE);
    let color = overlay(RED);
    let gradient = Effect::GradientOverlay(GradientOverlayEffect::default());
    let pattern = Effect::PatternOverlay(PatternOverlayEffect::default());

    let one_order = draw(
        &sprite,
        &style(vec![color.clone(), gradient.clone(), pattern.clone()]),
    );
    let other_order = draw(
        &sprite,
        &style(vec![pattern.clone(), gradient.clone(), color]),
    );
    assert_eq!(one_order, other_order);
    assert_eq!(at(&one_order, 0, MIDDLE as i32, MIDDLE as i32), opaque(RED));

    // Without the colour the gradient is on top: black at the bottom to white at the top, and
    // nothing of the pattern below it shows.
    let drawn = draw(&sprite, &style(vec![pattern, gradient]));
    let top = at(&drawn, 0, MIDDLE as i32, NEAR as i32 + 1);
    let bottom = at(&drawn, 0, MIDDLE as i32, FAR as i32 - 2);
    assert!(top[0] > 200 && bottom[0] < 55, "{top:?} {bottom:?}");
    for y in NEAR..FAR {
        let row: Vec<[u8; 4]> = (NEAR..FAR)
            .map(|x| at(&drawn, 0, x as i32, y as i32))
            .collect();
        assert!(row
            .iter()
            .all(|pixel| pixel == &row[0] && pixel[0] == pixel[1] && pixel[1] == pixel[2]));
    }
}

#[test]
fn rows_of_one_kind_stack_with_the_first_of_the_list_on_top() {
    let sprite = square(GREY);
    let centre = (MIDDLE as i32, MIDDLE as i32);
    let red_first = draw(&sprite, &style(vec![overlay(RED), overlay(BLUE)]));
    let blue_first = draw(&sprite, &style(vec![overlay(BLUE), overlay(RED)]));
    assert_eq!(at(&red_first, 0, centre.0, centre.1), opaque(RED));
    assert_eq!(at(&blue_first, 0, centre.0, centre.1), opaque(BLUE));

    // A thin stroke listed above a wide one makes a double outline; the other way round the wide
    // one covers the thin one.
    let thin = stroke(3, StrokePosition::Outside, RED);
    let wide = stroke(6, StrokePosition::Outside, BLUE);
    let double = draw(&sprite, &style(vec![thin.clone(), wide.clone()]));
    let p = pad(&sprite, &double);
    let y = MIDDLE as i32;
    assert_eq!(at(&double, p, NEAR as i32 - 1, y), opaque(RED));
    assert_eq!(at(&double, p, NEAR as i32 - 3, y), opaque(RED));
    assert_eq!(at(&double, p, NEAR as i32 - 4, y), opaque(BLUE));
    assert_eq!(at(&double, p, NEAR as i32 - 6, y), opaque(BLUE));
    assert_eq!(at(&double, p, NEAR as i32, y), opaque(GREY));
    assert_eq!(double.get_pixel(0, 0)[3], 0);

    let covered = draw(&sprite, &style(vec![wide, thin]));
    for distance in 1..=6 {
        assert_eq!(at(&covered, p, NEAR as i32 - distance, y), opaque(BLUE));
    }
}

#[test]
fn a_stroke_lies_outside_inside_or_across_the_edge() {
    let sprite = square(GREY);
    let y = MIDDLE as i32;
    let near = NEAR as i32;

    let outside = draw(
        &sprite,
        &style(vec![stroke(4, StrokePosition::Outside, RED)]),
    );
    let p = pad(&sprite, &outside);
    for x in near - 4..near {
        assert_eq!(at(&outside, p, x, y), opaque(RED), "x {x}");
    }
    assert_eq!(at(&outside, p, near, y), opaque(GREY));
    assert_eq!(at(&outside, p, near - 5, y)[3], 0);

    let inside = draw(
        &sprite,
        &style(vec![stroke(4, StrokePosition::Inside, RED)]),
    );
    assert_eq!(inside.dimensions(), sprite.dimensions());
    for x in near..near + 4 {
        assert_eq!(at(&inside, 0, x, y), opaque(RED), "x {x}");
    }
    assert_eq!(at(&inside, 0, near + 4, y), opaque(GREY));
    assert_eq!(at(&inside, 0, near - 1, y)[3], 0);

    let center = draw(
        &sprite,
        &style(vec![stroke(4, StrokePosition::Center, RED)]),
    );
    let p = pad(&sprite, &center);
    for x in near - 2..near + 2 {
        assert_eq!(at(&center, p, x, y), opaque(RED), "x {x}");
    }
    assert_eq!(at(&center, p, near + 2, y), opaque(GREY));
    assert_eq!(at(&center, p, near - 3, y)[3], 0);
}

#[test]
fn a_drop_shadow_falls_away_from_the_light() {
    let sprite = square(GREY);
    let (near, far, middle) = (NEAR as i32, FAR as i32, MIDDLE as i32);
    let shadow_at = |style: &MassFxStyle, x: i32, y: i32| {
        let drawn = draw(&sprite, style);
        at(&drawn, pad(&sprite, &drawn), x, y)
    };
    let black = [0, 0, 0, 255];

    // Light from straight above (90 degrees): the shadow is below the icon.
    let from_above = style(vec![Effect::DropShadow(hard_shadow(90, 6))]);
    assert_eq!(shadow_at(&from_above, middle, far + 2), black);
    assert_eq!(shadow_at(&from_above, middle, near - 3)[3], 0);
    assert_eq!(shadow_at(&from_above, near - 3, middle)[3], 0);

    // Light from the right (0 degrees): the shadow is on the left.
    let from_right = style(vec![Effect::DropShadow(hard_shadow(0, 6))]);
    assert_eq!(shadow_at(&from_right, near - 3, middle), black);
    assert_eq!(shadow_at(&from_right, far + 2, middle)[3], 0);

    // Use Global Light: the style's light decides, whatever angle the effect holds.
    let mut global = style(vec![Effect::DropShadow(ShadowEffect {
        use_global_light: true,
        ..hard_shadow(90, 6)
    })]);
    global.global_light = GlobalLight {
        angle: 180,
        altitude: 30,
    };
    assert_eq!(shadow_at(&global, far + 2, middle), black);
    assert_eq!(shadow_at(&global, middle, far + 2)[3], 0);
}

#[test]
fn the_icon_knocks_out_its_drop_shadow_unless_told_not_to() {
    let sprite = square(GREY);
    let centre = (MIDDLE as i32, MIDDLE as i32);
    let hidden_icon = BlendingOptions {
        fill_opacity: 0,
        ..BlendingOptions::default()
    };
    let with = |layer_knocks_out: bool| MassFxStyle {
        blending: hidden_icon.clone(),
        effects: vec![Effect::DropShadow(ShadowEffect {
            layer_knocks_out,
            ..hard_shadow(90, 6)
        })],
        ..MassFxStyle::default()
    };

    let knocked_out = draw(&sprite, &with(true));
    let p = pad(&sprite, &knocked_out);
    assert_eq!(at(&knocked_out, p, centre.0, centre.1)[3], 0);
    assert_eq!(
        at(&knocked_out, p, centre.0, FAR as i32 + 2),
        [0, 0, 0, 255]
    );

    let showing = draw(&sprite, &with(false));
    assert_eq!(at(&showing, p, centre.0, centre.1), [0, 0, 0, 255]);
}

#[test]
fn fill_opacity_hides_the_icon_and_keeps_its_effects() {
    let sprite = square(GREY);
    let centre = (MIDDLE as i32, MIDDLE as i32);
    let hidden_icon = |effects: Vec<Effect>, group: bool| MassFxStyle {
        blending: BlendingOptions {
            fill_opacity: 0,
            blend_interior_effects_as_group: group,
            ..BlendingOptions::default()
        },
        effects,
        ..MassFxStyle::default()
    };

    let outline = draw(
        &sprite,
        &hidden_icon(vec![stroke(3, StrokePosition::Outside, RED)], false),
    );
    let p = pad(&sprite, &outline);
    assert_eq!(at(&outline, p, centre.0, centre.1)[3], 0);
    assert_eq!(at(&outline, p, NEAR as i32 - 1, centre.1), opaque(RED));

    let recoloured = draw(&sprite, &hidden_icon(vec![overlay(GREEN)], false));
    assert_eq!(at(&recoloured, 0, centre.0, centre.1), opaque(GREEN));

    // Blend Interior Effects as Group: the overlay belongs to the icon, and goes with it.
    let grouped = draw(&sprite, &hidden_icon(vec![overlay(GREEN)], true));
    assert_eq!(at(&grouped, 0, centre.0, centre.1)[3], 0);
}

#[test]
fn opacity_fades_the_icon_and_its_effects_together() {
    let sprite = square(GREY);
    let faded = MassFxStyle {
        blending: BlendingOptions {
            opacity: 50,
            ..BlendingOptions::default()
        },
        effects: vec![stroke(3, StrokePosition::Outside, RED)],
        ..MassFxStyle::default()
    };
    let drawn = draw(&sprite, &faded);
    let p = pad(&sprite, &drawn);
    let icon = at(&drawn, p, MIDDLE as i32, MIDDLE as i32);
    let outline = at(&drawn, p, NEAR as i32 - 2, MIDDLE as i32);
    assert!((127..=128).contains(&icon[3]), "{icon:?}");
    assert!((127..=128).contains(&outline[3]), "{outline:?}");
    assert_eq!([outline[0], outline[1], outline[2]], RED);
    assert_eq!([icon[0], icon[1], icon[2]], GREY);
}

#[test]
fn a_channel_that_is_switched_off_keeps_what_was_behind_the_icon() {
    let (w, h) = (8usize, 8usize);
    let mut alpha = Plane::filled(w, h, 0.0);
    for y in 2..6 {
        for x in 2..6 {
            alpha.data[y * w + x] = 1.0;
        }
    }
    let layer = Layer {
        color: vec![rgb_from_u8([255, 255, 255]); w * h],
        alpha,
        bounds: (2.0, 2.0, 6.0, 6.0),
        frame: (0.0, 0.0, w as f32, h as f32),
    };
    let no_red = MassFxStyle {
        blending: BlendingOptions {
            channels: Channels {
                r: false,
                g: true,
                b: true,
            },
            ..BlendingOptions::default()
        },
        ..MassFxStyle::default()
    };
    let mut canvas = Canvas::filled(w, h, rgb_from_u8([0, 0, 0]));
    composite_layer(&mut canvas, &layer, &no_red, RenderOptions::default());
    let picture = canvas.to_image();
    assert_eq!(picture.get_pixel(4, 4).0, [0, 255, 255, 255]);
    assert_eq!(picture.get_pixel(0, 0).0, [0, 0, 0, 255]);
}

#[test]
fn without_transparency_shapes_layer_the_effects_follow_the_box_of_the_icon() {
    let sprite = disc(GREY);
    let corner = (NEAR as i32, NEAR as i32);
    let inside_stroke = |transparency_shapes_layer: bool| MassFxStyle {
        blending: BlendingOptions {
            transparency_shapes_layer,
            ..BlendingOptions::default()
        },
        effects: vec![stroke(2, StrokePosition::Inside, RED)],
        ..MassFxStyle::default()
    };
    // The corner of the box is empty: the disc does not reach it.
    assert_eq!(sprite.get_pixel(NEAR, NEAR)[3], 0);
    let shaped = draw(&sprite, &inside_stroke(true));
    assert_eq!(at(&shaped, 0, corner.0, corner.1)[3], 0);
    let boxed = draw(&sprite, &inside_stroke(false));
    assert_eq!(at(&boxed, 0, corner.0, corner.1), opaque(RED));
}

#[test]
fn an_inner_shadow_lies_inside_the_edge_that_faces_the_light() {
    let sprite = square([200, 200, 200]);
    let shadow = style(vec![Effect::InnerShadow(hard_shadow(90, 4))]);
    let drawn = draw(&sprite, &shadow);
    assert_eq!(drawn.dimensions(), sprite.dimensions());
    let x = MIDDLE as i32;
    for y in NEAR as i32..NEAR as i32 + 4 {
        assert_eq!(at(&drawn, 0, x, y), [0, 0, 0, 255], "y {y}");
    }
    assert_eq!(at(&drawn, 0, x, NEAR as i32 + 4), [200, 200, 200, 255]);
    assert_eq!(at(&drawn, 0, x, FAR as i32 - 1), [200, 200, 200, 255]);
}

#[test]
fn a_bevel_lights_the_side_that_faces_the_light() {
    let sprite = square(GREY);
    let bevel = |direction: BevelDirection| {
        style(vec![Effect::BevelEmboss(BevelEmbossEffect {
            direction,
            ..BevelEmbossEffect::default()
        })])
    };
    let up = draw(&sprite, &bevel(BevelDirection::Up));
    assert_eq!(up.dimensions(), sprite.dimensions());
    let (x, y) = (MIDDLE as i32, MIDDLE as i32);
    let top = at(&up, 0, x, NEAR as i32 + 1);
    let bottom = at(&up, 0, x, FAR as i32 - 2);
    let left = at(&up, 0, NEAR as i32 + 1, y);
    let right = at(&up, 0, FAR as i32 - 2, y);
    assert!(top[0] > 128 + 20, "{top:?}");
    assert!(bottom[0] < 128 - 20, "{bottom:?}");
    // The global light is straight above, so the two sides are lit the same.
    assert_eq!(left, right);
    for (before, after) in sprite.pixels().zip(up.pixels()) {
        assert_eq!(before[3], after[3]);
    }

    let down = draw(&sprite, &bevel(BevelDirection::Down));
    assert!(at(&down, 0, x, NEAR as i32 + 1)[0] < 128 - 20);
    assert!(at(&down, 0, x, FAR as i32 - 2)[0] > 128 + 20);
}

#[test]
fn an_outer_glow_is_the_same_on_every_side_and_fades_with_distance() {
    let sprite = square(GREY);
    let glow = style(vec![Effect::OuterGlow(GlowEffect {
        blend_mode: BlendMode::Normal,
        opacity: 100,
        size: 8,
        ..GlowEffect::default()
    })]);
    let drawn = draw(&sprite, &glow);
    let p = pad(&sprite, &drawn);
    let (near, far, middle) = (NEAR as i32, FAR as i32, MIDDLE as i32);
    let mut last = 255;
    for distance in 1..=6 {
        let left = at(&drawn, p, near - distance, middle);
        let right = at(&drawn, p, far - 1 + distance, middle);
        let above = at(&drawn, p, middle, near - distance);
        let below = at(&drawn, p, middle, far - 1 + distance);
        assert_eq!(left, right, "distance {distance}");
        assert_eq!(left, above, "distance {distance}");
        assert_eq!(left, below, "distance {distance}");
        assert!(
            left[3] > 0 && left[3] <= last,
            "distance {distance}: {left:?}"
        );
        assert_eq!([left[0], left[1], left[2]], [255, 255, 255]);
        last = left[3];
    }
    assert!(last < 255);
    assert_eq!(at(&drawn, p, middle, middle), opaque(GREY));
}

#[test]
fn pixel_values_follow_the_quality_of_the_sheet() {
    let sprite = square(GREY);
    let at_full = draw_with(
        &sprite,
        &style(vec![stroke(4, StrokePosition::Outside, RED)]),
        RenderOptions::default(),
    );
    let at_half = draw_with(
        &sprite,
        &style(vec![stroke(8, StrokePosition::Outside, RED)]),
        RenderOptions {
            pixel_scale: 0.5,
            hard_edges: false,
        },
    );
    assert_eq!(at_full, at_half);
}

#[test]
fn hard_edges_leave_no_half_covered_pixels_around_a_stroke() {
    let sprite = disc(GREY);
    let outlined = style(vec![stroke(3, StrokePosition::Outside, RED)]);
    let soft = draw_with(&sprite, &outlined, RenderOptions::default());
    assert!(soft.pixels().any(|pixel| pixel[3] > 0 && pixel[3] < 255));
    let hard = draw_with(
        &sprite,
        &outlined,
        RenderOptions {
            pixel_scale: 1.0,
            hard_edges: true,
        },
    );
    assert!(hard.pixels().all(|pixel| pixel[3] == 0 || pixel[3] == 255));
}

#[test]
fn a_style_draws_the_same_picture_every_time() {
    let sprite = disc(BLUE);
    let noisy = style(vec![
        Effect::DropShadow(ShadowEffect {
            noise: 60,
            ..ShadowEffect::default()
        }),
        Effect::OuterGlow(GlowEffect {
            blend_mode: BlendMode::Dissolve,
            noise: 40,
            jitter: 50,
            ..GlowEffect::default()
        }),
        Effect::GradientOverlay(GradientOverlayEffect {
            opacity: 60,
            ..GradientOverlayEffect::default()
        }),
    ]);
    assert_eq!(draw(&sprite, &noisy), draw(&sprite, &noisy));
}

#[test]
fn empty_and_tiny_sprites_are_drawn_without_trouble() {
    let everything = style(vec![
        Effect::BevelEmboss(BevelEmbossEffect::default()),
        stroke(3, StrokePosition::Outside, RED),
        Effect::InnerShadow(ShadowEffect::default()),
        Effect::InnerGlow(GlowEffect::default()),
        Effect::Satin(SatinEffect::default()),
        Effect::GradientOverlay(GradientOverlayEffect::default()),
        Effect::PatternOverlay(PatternOverlayEffect::default()),
        Effect::OuterGlow(GlowEffect::default()),
        Effect::DropShadow(ShadowEffect::default()),
    ]);
    let empty = RgbaImage::new(6, 4);
    assert_eq!(draw(&empty, &everything), empty);

    let dot = RgbaImage::from_pixel(1, 1, Rgba([10, 200, 30, 255]));
    let drawn = draw(&dot, &everything);
    let p = pad(&dot, &drawn);
    assert_eq!(p, style_extent(&everything, 1.0));
    assert_eq!(at(&drawn, p, 0, 0)[3], 255);
    assert_eq!(at(&drawn, p, -1, 0), opaque(RED));
}

// ---------------------------------------------------------------------------------------------
// Review follow-up: a bevel around the icon is not cut off, a gradient stroke that fades out
// leaves the shadow alone, and Overprint decides what a stroke is blended with.

/// `sprite` with `room` transparent pixels added on every side.
fn with_room(sprite: &RgbaImage, room: u32) -> RgbaImage {
    let mut roomy = RgbaImage::new(sprite.width() + 2 * room, sprite.height() + 2 * room);
    image::imageops::replace(&mut roomy, sprite, i64::from(room), i64::from(room));
    roomy
}

#[test]
fn a_bevel_around_the_icon_is_never_cut_off_at_the_frame() {
    // An icon that fills its frame, and the same icon with room to spare around it. When a frame
    // grows by all a style needs, the roomy picture shows nothing the tight one does not.
    const ROOM: u32 = 56;
    let tight = RgbaImage::from_pixel(14, 12, Rgba([200, 200, 200, 255]));
    let roomy = with_room(&tight, ROOM);
    let check = |case: &str, bevel: BevelEmbossEffect, options: RenderOptions| {
        let bevel = style(vec![Effect::BevelEmboss(bevel)]);
        let small = draw_with(&tight, &bevel, options);
        let large = draw_with(&roomy, &bevel, options);
        let p = pad(&tight, &small);
        assert_eq!(p, pad(&roomy, &large), "{case}");
        assert!(p < ROOM, "{case}: the test needs more room than {p}");
        // Where the tight picture lies inside the roomy one.
        let (left, top) = (ROOM, ROOM);
        let mut shaded = false;
        for (x, y, pixel) in large.enumerate_pixels() {
            let within =
                x >= left && y >= top && x < left + small.width() && y < top + small.height();
            if !within {
                assert_eq!(
                    pixel[3], 0,
                    "{case}: the bevel reaches {x},{y}, past the {p} pixels the frame grew by"
                );
                continue;
            }
            let tight_pixel = small.get_pixel(x - left, y - top);
            for channel in 0..4 {
                assert!(
                    pixel[channel].abs_diff(tight_pixel[channel]) <= 1,
                    "{case}: {x},{y} is {pixel:?} with room and {tight_pixel:?} without"
                );
            }
            let on_icon = x >= left + p && y >= top + p && x < left + p + 14 && y < top + p + 12;
            shaded |= !on_icon && pixel[3] > 0;
        }
        assert!(shaded, "{case}: nothing was drawn around the icon");
    };
    let smooth = RenderOptions::default();

    for bevel_style in [
        BevelStyle::OuterBevel,
        BevelStyle::Emboss,
        BevelStyle::PillowEmboss,
    ] {
        for technique in [
            BevelTechnique::Smooth,
            BevelTechnique::ChiselHard,
            BevelTechnique::ChiselSoft,
        ] {
            let bevel = |size: u16, soften: u8| BevelEmbossEffect {
                style: bevel_style,
                technique,
                size,
                soften,
                highlight_opacity: 100,
                shadow_opacity: 100,
                ..BevelEmbossEffect::default()
            };
            let name = format!("{bevel_style:?} {technique:?}");

            // Size, Soften and the quality of the sheet, down to the smallest of each.
            for (size, soften) in [(0, 0), (1, 16), (2, 1), (5, 0), (9, 3), (24, 16)] {
                for pixel_scale in [1.0, 0.5, 0.25] {
                    let options = RenderOptions {
                        pixel_scale,
                        hard_edges: false,
                    };
                    let case = format!("{name} size {size} soften {soften} scale {pixel_scale}");
                    check(&case, bevel(size, soften), options);
                }
            }
            // Pixel art, where a size is a whole number of blocks.
            for (size, soften, pixel_scale) in [(3, 0, 0.25), (9, 2, 0.5), (5, 16, 1.0)] {
                let options = RenderOptions {
                    pixel_scale,
                    hard_edges: true,
                };
                let case =
                    format!("{name} size {size} soften {soften} scale {pixel_scale}, pixel art");
                check(&case, bevel(size, soften), options);
            }

            // A gloss contour, a contour or a texture shades the bevel and nothing past it: they
            // have something to say about flat ground too, and the ground has no end.
            for soften in [0, 2] {
                for preset in [
                    ContourPreset::Ring,
                    ContourPreset::ConeInverted,
                    ContourPreset::Gaussian,
                ] {
                    let glossy = BevelEmbossEffect {
                        gloss_contour: Contour::preset(preset),
                        ..bevel(9, soften)
                    };
                    check(
                        &format!("{name} soften {soften} gloss {preset:?}"),
                        glossy,
                        smooth,
                    );
                }
                for preset in [
                    ContourPreset::Ring,
                    ContourPreset::ConeInverted,
                    ContourPreset::RollingSlopeDescending,
                ] {
                    for contour_range in [100, 30] {
                        let shaped = BevelEmbossEffect {
                            contour_enabled: true,
                            contour: Contour::preset(preset),
                            contour_range,
                            ..bevel(9, soften)
                        };
                        let case = format!(
                            "{name} soften {soften} contour {preset:?} range {contour_range}"
                        );
                        check(&case, shaped, smooth);
                    }
                }
                let textured = BevelEmbossEffect {
                    texture_enabled: true,
                    ..bevel(9, soften)
                };
                check(&format!("{name} soften {soften} texture"), textured, smooth);
            }
        }
    }
}

/// An outside stroke of one colour whose gradient, running from left to right, has these
/// opacities at these places along it.
fn fading_stroke(size: u16, color: [u8; 3], opacity: u8, stops: &[(u8, u8)]) -> Effect {
    let mut gradient = Gradient::two_colors(color, color);
    gradient.opacity_stops = stops
        .iter()
        .map(|&(location, opacity)| OpacityStop {
            location,
            opacity,
            ..OpacityStop::default()
        })
        .collect();
    Effect::Stroke(StrokeEffect {
        size,
        position: StrokePosition::Outside,
        opacity,
        fill_type: StrokeFillType::Gradient,
        gradient: GradientFill {
            gradient,
            angle: 0,
            ..GradientFill::default()
        },
        ..StrokeEffect::default()
    })
}

/// A black shadow at full strength that lies under all of a 6 pixel outside stroke.
fn wide_hard_shadow() -> Effect {
    Effect::DropShadow(ShadowEffect {
        spread: 100,
        size: 12,
        ..hard_shadow(90, 0)
    })
}

#[test]
fn a_gradient_stroke_knocks_the_shadow_out_only_where_its_gradient_is_opaque() {
    let sprite = square(GREY);
    let shadow_only = draw(&sprite, &style(vec![wide_hard_shadow()]));
    let p = pad(&sprite, &shadow_only);
    let (left, right, row) = (NEAR as i32 - 3, FAR as i32 + 2, MIDDLE as i32);
    assert_eq!(at(&shadow_only, p, left, row), [0, 0, 0, 255]);

    // A stroke whose gradient is clear from end to end takes nothing away: the picture is the
    // shadow's.
    for opacity in [100, 50] {
        let invisible = fading_stroke(6, RED, opacity, &[(0, 0), (100, 0)]);
        let drawn = draw(&sprite, &style(vec![invisible, wide_hard_shadow()]));
        assert!(drawn == shadow_only, "stroke opacity {opacity}");
    }

    // A gradient that is opaque from end to end knocks the shadow out as a plain colour does,
    // even when the stroke itself is half transparent: the stroke shows what is behind the icon.
    let half_red = |pixel: [u8; 4]| {
        assert_eq!([pixel[0], pixel[1], pixel[2]], RED, "{pixel:?}");
        assert!((127..=128).contains(&pixel[3]), "{pixel:?}");
    };
    let solid = fading_stroke(6, RED, 50, &[(0, 100), (100, 100)]);
    let drawn = draw(&sprite, &style(vec![solid, wide_hard_shadow()]));
    half_red(at(&drawn, p, left, row));
    half_red(at(&drawn, p, right, row));
    let plain = Effect::Stroke(StrokeEffect {
        opacity: 50,
        ..match stroke(6, StrokePosition::Outside, RED) {
            Effect::Stroke(stroke) => stroke,
            _ => unreachable!(),
        }
    });
    assert!(drawn == draw(&sprite, &style(vec![plain, wide_hard_shadow()])));

    // A gradient that is opaque on the left and clear on the right: the shadow is gone on the
    // left and whole on the right.
    let fading = fading_stroke(6, RED, 50, &[(0, 100), (40, 100), (60, 0), (100, 0)]);
    let drawn = draw(&sprite, &style(vec![fading, wide_hard_shadow()]));
    half_red(at(&drawn, p, left, row));
    assert_eq!(at(&drawn, p, right, row), [0, 0, 0, 255]);
    // Above and below the icon the stroke runs through the fade, and the shadow comes back with
    // it: more of it at every step to the right.
    let above = NEAR as i32 - 3;
    let shadow_at = |x: i32| at(&drawn, p, x, above)[3];
    assert!(shadow_at(14) < shadow_at(20) && shadow_at(20) < shadow_at(26));
    assert!((127..=128).contains(&shadow_at(14)) && shadow_at(26) == 255);
}

/// A 40 x 40 orange square in the middle of a grey backdrop, drawn with `style`.
fn orange_on_grey(style: &MassFxStyle) -> RgbaImage {
    const CANVAS: usize = 80;
    const START: usize = 20;
    const END: usize = 60;
    let mut alpha = Plane::filled(CANVAS, CANVAS, 0.0);
    for y in START..END {
        for x in START..END {
            alpha.data[y * CANVAS + x] = 1.0;
        }
    }
    let layer = Layer {
        color: vec![rgb_from_u8([255, 128, 0]); CANVAS * CANVAS],
        alpha,
        bounds: (START as f32, START as f32, END as f32, END as f32),
        frame: (0.0, 0.0, CANVAS as f32, CANVAS as f32),
    };
    let mut canvas = Canvas::filled(CANVAS, CANVAS, rgb_from_u8(GREY));
    composite_layer(&mut canvas, &layer, style, RenderOptions::default());
    canvas.to_image()
}

fn blue_stroke(
    position: StrokePosition,
    blend_mode: BlendMode,
    opacity: u8,
    overprint: bool,
) -> MassFxStyle {
    style(vec![Effect::Stroke(StrokeEffect {
        size: 10,
        position,
        blend_mode,
        opacity,
        overprint,
        color: BLUE,
        ..StrokeEffect::default()
    })])
}

fn assert_near(pixel: [u8; 4], expected: [u8; 3], what: &str) {
    for channel in 0..3 {
        assert!(
            pixel[channel].abs_diff(expected[channel]) <= 1,
            "{what}: {pixel:?}, expected {expected:?}"
        );
    }
    assert_eq!(pixel[3], 255, "{what}: {pixel:?}");
}

/// The values Photoshop gives for this picture, as published with photocraft's issue 15000:
/// an orange layer on grey with a blue stroke of 10 pixels.
#[test]
fn a_stroke_replaces_the_icon_under_it_unless_overprint_is_on() {
    const ORANGE: [u8; 3] = [255, 128, 0];
    // Rows of the picture: just outside the square, in the stroke on the square, and its middle.
    let (column, outside_row, band_row, middle_row) = (40u32, 17u32, 22u32, 40u32);
    let look = |style: &MassFxStyle, row: u32| orange_on_grey(style).get_pixel(column, row).0;

    // Inside, half transparent: the grey behind the layer shows, not the orange of the layer.
    let off = blue_stroke(StrokePosition::Inside, BlendMode::Normal, 50, false);
    let on = blue_stroke(StrokePosition::Inside, BlendMode::Normal, 50, true);
    assert_near(look(&off, band_row), [64, 64, 192], "inside 50%");
    assert_near(look(&on, band_row), [127, 64, 128], "inside 50% overprint");
    assert_near(look(&off, middle_row), ORANGE, "the middle");
    assert_near(look(&off, outside_row), GREY, "outside an inside stroke");

    // Inside, Multiply: with the grey behind the layer, or with the layer.
    let off = blue_stroke(StrokePosition::Inside, BlendMode::Multiply, 100, false);
    let on = blue_stroke(StrokePosition::Inside, BlendMode::Multiply, 100, true);
    assert_near(look(&off, band_row), [0, 0, 128], "inside multiply");
    assert_near(look(&on, band_row), [0, 0, 0], "inside multiply overprint");

    // Center: the half outside the layer is the same either way.
    let off = blue_stroke(StrokePosition::Center, BlendMode::Normal, 50, false);
    let on = blue_stroke(StrokePosition::Center, BlendMode::Normal, 50, true);
    assert_near(
        look(&off, outside_row),
        [64, 64, 192],
        "center 50%, outer half",
    );
    assert_near(
        look(&on, outside_row),
        [64, 64, 192],
        "center 50% overprint, outer half",
    );
    assert_near(
        look(&off, band_row),
        [64, 64, 192],
        "center 50%, inner half",
    );
    assert_near(
        look(&on, band_row),
        [127, 64, 128],
        "center 50% overprint, inner half",
    );

    // Outside: Overprint changes nothing.
    for (blend_mode, opacity, expected) in [
        (BlendMode::Normal, 50, [64, 64, 192]),
        (BlendMode::Multiply, 100, [0, 0, 128]),
    ] {
        let off = blue_stroke(StrokePosition::Outside, blend_mode, opacity, false);
        let on = blue_stroke(StrokePosition::Outside, blend_mode, opacity, true);
        assert_near(look(&off, outside_row), expected, "outside");
        assert_eq!(orange_on_grey(&off), orange_on_grey(&on));
        assert_near(
            look(&off, band_row),
            ORANGE,
            "the layer under an outside stroke",
        );
    }

    // An opaque Normal stroke hides what is under it, so Overprint cannot be told there.
    let off = blue_stroke(StrokePosition::Inside, BlendMode::Normal, 100, false);
    let on = blue_stroke(StrokePosition::Inside, BlendMode::Normal, 100, true);
    assert_eq!(orange_on_grey(&off), orange_on_grey(&on));
    assert_near(look(&off, band_row), BLUE, "inside 100%");

    // A stroke with no opacity at all does nothing: the layer stays whole.
    let nothing = blue_stroke(StrokePosition::Inside, BlendMode::Normal, 0, false);
    assert_near(look(&nothing, band_row), ORANGE, "inside 0%");
}

#[test]
fn a_see_through_inside_stroke_makes_a_sprite_see_through_unless_overprint_is_on() {
    // A sprite has nothing behind it, so a stroke that replaces the icon lets the game show
    // through; with Overprint the icon stays whole.
    let sprite = square(GREY);
    let inside = |overprint: bool| {
        style(vec![Effect::Stroke(StrokeEffect {
            size: 4,
            position: StrokePosition::Inside,
            opacity: 50,
            overprint,
            color: RED,
            ..StrokeEffect::default()
        })])
    };
    let (band, middle) = (NEAR as i32 + 1, MIDDLE as i32);
    let replaced = draw(&sprite, &inside(false));
    let pixel = at(&replaced, 0, band, middle);
    assert_eq!([pixel[0], pixel[1], pixel[2]], RED, "{pixel:?}");
    assert!((127..=128).contains(&pixel[3]), "{pixel:?}");
    assert_eq!(at(&replaced, 0, middle, middle), opaque(GREY));

    let blended = draw(&sprite, &inside(true));
    let pixel = at(&blended, 0, band, middle);
    assert_eq!(pixel[3], 255, "{pixel:?}");
    assert!(pixel[0] > 180 && (60..=68).contains(&pixel[1]), "{pixel:?}");
}

// ---------------------------------------------------------------------------------------------
// Padding (tm2-019): a frame grows by what a style needs on each side, and the picture is the one
// a frame that grows by the furthest reach on every side shows.

/// The picture as it was drawn when every side grew by [`style_extent`].
fn draw_evenly(sprite: &RgbaImage, style: &MassFxStyle, options: RenderOptions) -> RgbaImage {
    let even = Padding::even(style_extent(style, options.pixel_scale));
    draw_padded(sprite, style, options, even)
}

/// Checks that `style` draws the same on the padding it asks for as on even padding, and that the
/// even padding holds nothing the smaller one cuts off.
fn assert_draws_as_evenly(
    case: &str,
    sprite: &RgbaImage,
    style: &MassFxStyle,
    options: RenderOptions,
) {
    let Styled { image, padding } = apply_style(sprite, style, options);
    let reference = draw_evenly(sprite, style, options);
    let even = style_extent(style, options.pixel_scale);
    let (left, top) = (even - padding.left, even - padding.top);
    for (x, y, expected) in reference.enumerate_pixels() {
        let inside = x >= left && y >= top && x - left < image.width() && y - top < image.height();
        let drawn = if inside {
            *image.get_pixel(x - left, y - top)
        } else {
            Rgba([0; 4])
        };
        let same = (0..4).all(|channel| drawn[channel].abs_diff(expected[channel]) <= 1);
        assert!(
            same,
            "{case}: {drawn:?} instead of {expected:?} at {x},{y} with {padding:?} for {even}"
        );
    }
}

#[test]
fn a_shadow_needs_room_for_its_distance_only_where_it_falls() {
    const DISTANCE: u16 = 200;
    const SIZE: u16 = 6;
    let blur = u32::from(SIZE) + 1;
    let far = u32::from(DISTANCE) + blur;
    let padding = |angle: i16| {
        let shadow = style(vec![Effect::DropShadow(ShadowEffect {
            size: SIZE,
            ..hard_shadow(angle, DISTANCE)
        })]);
        style_padding(&shadow, RenderOptions::default())
    };
    let near = Padding::even(blur);
    // The light comes from the angle, the shadow falls the other way.
    assert_eq!(
        padding(90),
        Padding {
            bottom: far,
            ..near
        }
    );
    assert_eq!(padding(-90), Padding { top: far, ..near });
    assert_eq!(padding(0), Padding { left: far, ..near });
    assert_eq!(padding(180), Padding { right: far, ..near });
    // 200 pixels at 45 degrees are 141 across and 141 down.
    let slanted = padding(135);
    assert_eq!(
        slanted,
        Padding {
            right: 141 + blur,
            bottom: 141 + blur,
            ..near
        }
    );

    // The global light decides for a shadow that uses it.
    let mut global = style(vec![Effect::DropShadow(ShadowEffect {
        size: SIZE,
        use_global_light: true,
        ..hard_shadow(90, DISTANCE)
    })]);
    global.global_light = GlobalLight {
        angle: 0,
        altitude: 30,
    };
    assert_eq!(
        style_padding(&global, RenderOptions::default()),
        Padding { left: far, ..near }
    );

    // Two shadows that fall apart need their room on both sides, and only there.
    let both = style(vec![
        Effect::DropShadow(hard_shadow(0, 50)),
        Effect::DropShadow(hard_shadow(180, 80)),
    ]);
    assert_eq!(
        style_padding(&both, RenderOptions::default()),
        Padding {
            left: 51,
            top: 1,
            right: 81,
            bottom: 1
        }
    );
}

#[test]
fn an_effect_on_the_icon_asks_for_no_more_than_the_effects_beside_it() {
    let inner_glow = Effect::InnerGlow(GlowEffect {
        size: 90,
        ..GlowEffect::default()
    });
    let alone = style(vec![inner_glow.clone()]);
    assert_eq!(
        style_padding(&alone, RenderOptions::default()),
        Padding::default()
    );
    let outlined = style(vec![inner_glow, stroke(4, StrokePosition::Outside, RED)]);
    assert_eq!(
        style_padding(&outlined, RenderOptions::default()),
        Padding::even(5)
    );
}

#[test]
fn every_effect_beside_a_far_shadow_is_drawn_as_on_even_padding() {
    // Icons that touch their frame, where a blur reads what lies past it.
    let full = RgbaImage::from_pixel(17, 14, Rgba([200, 120, 40, 255]));
    let soft = {
        let disc = disc(BLUE);
        image::imageops::crop_imm(&disc, NEAR, NEAR, FAR - NEAR, FAR - NEAR).to_image()
    };
    let shadow = |angle: i16| {
        Effect::DropShadow(ShadowEffect {
            size: 3,
            noise: 30,
            ..hard_shadow(angle, 45)
        })
    };
    let mut effects = vec![
        // Much wider than the shadow beside it, so its blur needs room of its own.
        Effect::InnerShadow(ShadowEffect {
            opacity: 100,
            distance: 4,
            size: 20,
            ..ShadowEffect::default()
        }),
        Effect::InnerGlow(GlowEffect {
            size: 9,
            ..GlowEffect::default()
        }),
        Effect::OuterGlow(GlowEffect {
            size: 9,
            noise: 50,
            blend_mode: BlendMode::Dissolve,
            ..GlowEffect::default()
        }),
        Effect::Satin(SatinEffect::default()),
        Effect::GradientOverlay(GradientOverlayEffect {
            fill: GradientFill {
                dither: true,
                ..GradientFill::default()
            },
            ..GradientOverlayEffect::default()
        }),
        Effect::PatternOverlay(PatternOverlayEffect::default()),
        stroke(5, StrokePosition::Center, RED),
    ];
    for bevel_style in [
        BevelStyle::InnerBevel,
        BevelStyle::OuterBevel,
        BevelStyle::Emboss,
        BevelStyle::PillowEmboss,
    ] {
        for technique in [BevelTechnique::Smooth, BevelTechnique::ChiselSoft] {
            effects.push(Effect::BevelEmboss(BevelEmbossEffect {
                style: bevel_style,
                technique,
                size: 9,
                soften: 4,
                ..BevelEmbossEffect::default()
            }));
        }
    }
    for sprite in [&full, &soft] {
        for effect in &effects {
            for angle in [90, 0, -135] {
                let both = style(vec![effect.clone(), shadow(angle)]);
                let case = format!("{:?} with a shadow at {angle}", effect.kind());
                assert_draws_as_evenly(&case, sprite, &both, RenderOptions::default());
            }
        }
        // The bevel of a stroke is measured from the stroke's outer edge.
        let embossed = style(vec![
            Effect::BevelEmboss(BevelEmbossEffect {
                style: BevelStyle::StrokeEmboss,
                soften: 3,
                ..BevelEmbossEffect::default()
            }),
            stroke(16, StrokePosition::Outside, GREY),
            shadow(90),
        ]);
        assert_draws_as_evenly("Stroke Emboss", sprite, &embossed, RenderOptions::default());
    }
}

#[test]
fn mixed_styles_are_drawn_as_on_even_padding() {
    let mut state = 0x2F6E_2B1Du32;
    let mut below = |limit: u32| {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        state % limit
    };
    let sprites = [
        square(GREY),
        disc(BLUE),
        RgbaImage::from_pixel(9, 21, Rgba([30, 90, 220, 255])),
    ];
    for round in 0..120 {
        let mut effects = Vec::new();
        for _ in 0..1 + below(2) {
            effects.push(Effect::DropShadow(ShadowEffect {
                angle: below(361) as i16 - 180,
                use_global_light: below(3) == 0,
                distance: below(40) as u16,
                size: below(14) as u16,
                spread: below(101) as u8,
                noise: below(2) as u8 * 40,
                layer_knocks_out: below(4) != 0,
                ..hard_shadow(0, 0)
            }));
        }
        if below(2) == 0 {
            let positions = [
                StrokePosition::Outside,
                StrokePosition::Center,
                StrokePosition::Inside,
            ];
            effects.push(Effect::Stroke(StrokeEffect {
                size: 1 + below(9) as u16,
                position: positions[below(3) as usize],
                fill_type: [StrokeFillType::Color, StrokeFillType::Pattern][below(2) as usize],
                // A stroke that is not opaque still shapes the shadow and the bevel under it.
                opacity: [0, 60, 100][below(3) as usize],
                ..StrokeEffect::default()
            }));
        }
        if below(2) == 0 {
            effects.push(Effect::BevelEmboss(BevelEmbossEffect {
                style: [
                    BevelStyle::InnerBevel,
                    BevelStyle::Emboss,
                    BevelStyle::StrokeEmboss,
                ][below(3) as usize],
                technique: [BevelTechnique::Smooth, BevelTechnique::ChiselHard][below(2) as usize],
                size: below(16) as u16,
                soften: below(8) as u8,
                ..BevelEmbossEffect::default()
            }));
        }
        if below(2) == 0 {
            effects.push(Effect::Satin(SatinEffect {
                distance: 1 + below(20) as u16,
                size: below(16) as u16,
                ..SatinEffect::default()
            }));
        }
        if below(2) == 0 {
            effects.push(Effect::InnerShadow(ShadowEffect {
                distance: below(12) as u16,
                size: below(12) as u16,
                ..ShadowEffect::default()
            }));
        }
        let mixed = MassFxStyle {
            global_light: GlobalLight {
                angle: below(361) as i16 - 180,
                altitude: 30,
            },
            ..style(effects)
        };
        let options = RenderOptions {
            pixel_scale: [1.0, 0.5, 0.25, 1.0 / 3.0][below(4) as usize],
            hard_edges: below(3) == 0,
        };
        let sprite = &sprites[below(3) as usize];
        assert_draws_as_evenly(
            &format!("round {round}: {mixed:?} {options:?}"),
            sprite,
            &mixed,
            options,
        );
    }
}

#[test]
fn the_furthest_and_widest_shadow_fits_the_budget_and_did_not_before() {
    for angle in [90, 0, 45, -135, 120] {
        let shadow = style(vec![Effect::DropShadow(ShadowEffect {
            size: MAX_SIZE_PX,
            ..hard_shadow(angle, MAX_DISTANCE_PX)
        })]);
        let options = RenderOptions::default();
        let bytes = drawing_bytes(&shadow, options, 100, 100);
        assert!(bytes <= DRAWING_BUDGET_BYTES, "{bytes} at {angle} degrees");
        let pixels = style_padding(&shadow, options).grown_pixels(100, 100);
        let even = Padding::even(style_extent(&shadow, 1.0)).grown_pixels(100, 100);
        assert_eq!(even, 4602 * 4602);
        assert!(
            pixels * 5 < even,
            "{pixels} pixels at {angle} degrees instead of {even}"
        );
        assert!(even * (bytes / pixels) > DRAWING_BUDGET_BYTES);
    }
}
