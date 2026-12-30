//! The renderer on small drawn shapes: where each effect lies, how effects stack, and what the
//! blending options do. `reference_tests` compares the same code with Photoshop's own renders.

use image::{Rgba, RgbaImage};

use super::blend::rgb_from_u8;
use super::raster::Plane;
use super::render::{
    apply_style, composite_layer, style_extent, style_is_identity, Canvas, Layer, RenderOptions,
};
use super::style::{
    BevelDirection, BevelEmbossEffect, BlendMode, BlendingOptions, Channels, ColorOverlayEffect,
    Effect, GlobalLight, GlowEffect, GradientOverlayEffect, MassFxStyle, PatternOverlayEffect,
    SatinEffect, ShadowEffect, StrokeEffect, StrokePosition,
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

fn draw(sprite: &RgbaImage, style: &MassFxStyle) -> RgbaImage {
    apply_style(sprite, style, RenderOptions::default())
}

/// How far the drawn picture reaches past the sprite on every side.
fn pad(sprite: &RgbaImage, drawn: &RgbaImage) -> u32 {
    assert_eq!(drawn.width() - sprite.width(), drawn.height() - sprite.height());
    assert_eq!((drawn.width() - sprite.width()) % 2, 0, "the sprite must stay in the middle");
    (drawn.width() - sprite.width()) / 2
}

/// The pixel of `drawn` that lies over pixel `x`,`y` of the sprite; either may be outside it.
fn at(drawn: &RgbaImage, pad: u32, x: i32, y: i32) -> [u8; 4] {
    drawn.get_pixel((x + pad as i32) as u32, (y + pad as i32) as u32).0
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
    assert_eq!(draw(&sprite, &on_the_icon).dimensions(), sprite.dimensions());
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

    let one_order = draw(&sprite, &style(vec![color.clone(), gradient.clone(), pattern.clone()]));
    let other_order = draw(&sprite, &style(vec![pattern.clone(), gradient.clone(), color]));
    assert_eq!(one_order, other_order);
    assert_eq!(at(&one_order, 0, MIDDLE as i32, MIDDLE as i32), opaque(RED));

    // Without the colour the gradient is on top: black at the bottom to white at the top, and
    // nothing of the pattern below it shows.
    let drawn = draw(&sprite, &style(vec![pattern, gradient]));
    let top = at(&drawn, 0, MIDDLE as i32, NEAR as i32 + 1);
    let bottom = at(&drawn, 0, MIDDLE as i32, FAR as i32 - 2);
    assert!(top[0] > 200 && bottom[0] < 55, "{top:?} {bottom:?}");
    for y in NEAR..FAR {
        let row: Vec<[u8; 4]> = (NEAR..FAR).map(|x| at(&drawn, 0, x as i32, y as i32)).collect();
        assert!(row.iter().all(|pixel| pixel == &row[0] && pixel[0] == pixel[1] && pixel[1] == pixel[2]));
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

    let outside = draw(&sprite, &style(vec![stroke(4, StrokePosition::Outside, RED)]));
    let p = pad(&sprite, &outside);
    for x in near - 4..near {
        assert_eq!(at(&outside, p, x, y), opaque(RED), "x {x}");
    }
    assert_eq!(at(&outside, p, near, y), opaque(GREY));
    assert_eq!(at(&outside, p, near - 5, y)[3], 0);

    let inside = draw(&sprite, &style(vec![stroke(4, StrokePosition::Inside, RED)]));
    assert_eq!(inside.dimensions(), sprite.dimensions());
    for x in near..near + 4 {
        assert_eq!(at(&inside, 0, x, y), opaque(RED), "x {x}");
    }
    assert_eq!(at(&inside, 0, near + 4, y), opaque(GREY));
    assert_eq!(at(&inside, 0, near - 1, y)[3], 0);

    let center = draw(&sprite, &style(vec![stroke(4, StrokePosition::Center, RED)]));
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
    assert_eq!(at(&knocked_out, p, centre.0, FAR as i32 + 2), [0, 0, 0, 255]);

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

    let outline = draw(&sprite, &hidden_icon(vec![stroke(3, StrokePosition::Outside, RED)], false));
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
        assert!(left[3] > 0 && left[3] <= last, "distance {distance}: {left:?}");
        assert_eq!([left[0], left[1], left[2]], [255, 255, 255]);
        last = left[3];
    }
    assert!(last < 255);
    assert_eq!(at(&drawn, p, middle, middle), opaque(GREY));
}

#[test]
fn pixel_values_follow_the_quality_of_the_sheet() {
    let sprite = square(GREY);
    let at_full = apply_style(
        &sprite,
        &style(vec![stroke(4, StrokePosition::Outside, RED)]),
        RenderOptions::default(),
    );
    let at_half = apply_style(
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
    let soft = apply_style(&sprite, &outlined, RenderOptions::default());
    assert!(soft.pixels().any(|pixel| pixel[3] > 0 && pixel[3] < 255));
    let hard = apply_style(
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
