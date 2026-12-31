//! Photoshop's 27 blend modes and the compositing step that uses them.
//!
//! Colours are straight (not premultiplied) RGB in 0..1. The separable modes follow the formulas
//! Adobe publishes in the PDF reference; Hard Mix and Soft Light follow what Photoshop renders
//! where the two differ.

use super::style::BlendMode;

pub type Color = [f32; 3];

/// Premultiplied colour and alpha.
pub type Premul = [f32; 4];

fn lum(c: Color) -> f32 {
    0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]
}

fn clip_color(c: Color) -> Color {
    let l = lum(c);
    let n = c[0].min(c[1]).min(c[2]);
    let x = c[0].max(c[1]).max(c[2]);
    let mut out = c;
    if n < 0.0 {
        let scale = l / (l - n);
        for channel in &mut out {
            *channel = l + (*channel - l) * scale;
        }
    }
    if x > 1.0 {
        let scale = (1.0 - l) / (x - l);
        for channel in &mut out {
            *channel = l + (*channel - l) * scale;
        }
    }
    out
}

fn set_lum(c: Color, l: f32) -> Color {
    let d = l - lum(c);
    clip_color([c[0] + d, c[1] + d, c[2] + d])
}

fn sat(c: Color) -> f32 {
    c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2])
}

fn set_sat(c: Color, s: f32) -> Color {
    let max = c[0].max(c[1]).max(c[2]);
    let min = c[0].min(c[1]).min(c[2]);
    if max <= min {
        return [0.0; 3];
    }
    let scale = s / (max - min);
    [
        (c[0] - min) * scale,
        (c[1] - min) * scale,
        (c[2] - min) * scale,
    ]
}

fn color_dodge(b: f32, s: f32) -> f32 {
    if b <= 0.0 {
        0.0
    } else if s >= 1.0 {
        1.0
    } else {
        (b / (1.0 - s)).min(1.0)
    }
}

fn color_burn(b: f32, s: f32) -> f32 {
    if b >= 1.0 {
        1.0
    } else if s <= 0.0 {
        0.0
    } else {
        1.0 - ((1.0 - b) / s).min(1.0)
    }
}

fn hard_light(b: f32, s: f32) -> f32 {
    if s <= 0.5 {
        2.0 * b * s
    } else {
        let t = 2.0 * s - 1.0;
        b + t - b * t
    }
}

fn soft_light(b: f32, s: f32) -> f32 {
    if s <= 0.5 {
        b - (1.0 - 2.0 * s) * b * (1.0 - b)
    } else {
        let d = if b <= 0.25 {
            ((16.0 * b - 12.0) * b + 4.0) * b
        } else {
            b.sqrt()
        };
        b + (2.0 * s - 1.0) * (d - b)
    }
}

fn separable(mode: BlendMode, b: f32, s: f32) -> f32 {
    match mode {
        BlendMode::Darken => b.min(s),
        BlendMode::Multiply => b * s,
        BlendMode::ColorBurn => color_burn(b, s),
        BlendMode::LinearBurn => (b + s - 1.0).max(0.0),
        BlendMode::Lighten => b.max(s),
        BlendMode::Screen => b + s - b * s,
        BlendMode::ColorDodge => color_dodge(b, s),
        BlendMode::LinearDodge => (b + s).min(1.0),
        BlendMode::Overlay => hard_light(s, b),
        BlendMode::SoftLight => soft_light(b, s),
        BlendMode::HardLight => hard_light(b, s),
        BlendMode::VividLight => {
            if s <= 0.5 {
                color_burn(b, 2.0 * s)
            } else {
                color_dodge(b, 2.0 * s - 1.0)
            }
        }
        BlendMode::LinearLight => (b + 2.0 * s - 1.0).clamp(0.0, 1.0),
        BlendMode::PinLight => {
            if s > 0.5 {
                b.max(2.0 * s - 1.0)
            } else {
                b.min(2.0 * s)
            }
        }
        BlendMode::HardMix => {
            let total = b + s;
            // On an exact tie Photoshop answers white only where the backdrop is above half.
            if total > 1.0 || (total == 1.0 && b > 0.5) {
                1.0
            } else {
                0.0
            }
        }
        BlendMode::Difference => (b - s).abs(),
        BlendMode::Exclusion => b + s - 2.0 * b * s,
        BlendMode::Subtract => (b - s).max(0.0),
        BlendMode::Divide => {
            if s <= 0.0 {
                1.0
            } else {
                (b / s).min(1.0)
            }
        }
        // The remaining modes are not separable; `blend` handles them before this is reached.
        _ => s,
    }
}

/// The colour `source` gives over `backdrop` where both are fully opaque.
pub fn blend(mode: BlendMode, backdrop: Color, source: Color) -> Color {
    match mode {
        BlendMode::Normal | BlendMode::Dissolve => source,
        BlendMode::Hue => set_lum(set_sat(source, sat(backdrop)), lum(backdrop)),
        BlendMode::Saturation => set_lum(set_sat(backdrop, sat(source)), lum(backdrop)),
        BlendMode::Color => set_lum(source, lum(backdrop)),
        BlendMode::Luminosity => set_lum(backdrop, lum(source)),
        BlendMode::DarkerColor => {
            if lum(source) < lum(backdrop) {
                source
            } else {
                backdrop
            }
        }
        BlendMode::LighterColor => {
            if lum(source) > lum(backdrop) {
                source
            } else {
                backdrop
            }
        }
        _ => [
            separable(mode, backdrop[0], source[0]),
            separable(mode, backdrop[1], source[1]),
            separable(mode, backdrop[2], source[2]),
        ],
    }
}

/// A value in 0..1 that depends only on the pixel and the seed: the grain of Dissolve, Noise and
/// Jitter. The same sprite and style always give the same output.
pub fn hash01(x: u32, y: u32, seed: u32) -> f32 {
    let mut h = x
        .wrapping_mul(0x9E37_79B1)
        .wrapping_add(y.wrapping_mul(0x85EB_CA77))
        .wrapping_add(seed.wrapping_mul(0xC2B2_AE3D));
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h = h.wrapping_mul(0x297A_2D39);
    h ^= h >> 15;
    (h >> 8) as f32 / 16_777_216.0
}

/// The value of a source that leaves the backdrop as it is, for the blend modes in which
/// Photoshop applies transparency to the colour instead of to the coverage.
fn neutral_source(mode: BlendMode) -> Option<f32> {
    match mode {
        BlendMode::ColorBurn | BlendMode::LinearBurn => Some(1.0),
        BlendMode::ColorDodge | BlendMode::LinearDodge | BlendMode::Difference => Some(0.0),
        BlendMode::VividLight | BlendMode::LinearLight => Some(0.5),
        _ => None,
    }
}

/// Composites `source` at `alpha` over `under` with `mode`.
///
/// Where the backdrop is transparent a blend mode has nothing to blend with and the source shows
/// as it is, which is how Photoshop treats an effect over an empty canvas.
///
/// Eight modes (the burns, the dodges, Vivid Light, Linear Light, Hard Mix and Difference) do
/// not fade with `alpha` like the others. Photoshop pulls the source toward the colour that
/// changes nothing (white for a burn, black for a dodge) and blends that at full strength; it is
/// the reason Fill and Opacity differ for those modes. Measured on Photoshop's renders of
/// shadows and of layers with a reduced Fill.
#[inline]
pub fn composite(under: Premul, source: Color, alpha: f32, mode: BlendMode) -> Premul {
    if alpha <= 0.0 {
        return under;
    }
    let alpha = alpha.min(1.0);
    let backdrop_alpha = under[3];
    if mode == BlendMode::Normal || mode == BlendMode::Dissolve || backdrop_alpha <= 0.0 {
        let keep = 1.0 - alpha;
        return [
            keep * under[0] + alpha * source[0],
            keep * under[1] + alpha * source[1],
            keep * under[2] + alpha * source[2],
            keep * backdrop_alpha + alpha,
        ];
    }
    let inverse = 1.0 / backdrop_alpha;
    let backdrop = [
        (under[0] * inverse).clamp(0.0, 1.0),
        (under[1] * inverse).clamp(0.0, 1.0),
        (under[2] * inverse).clamp(0.0, 1.0),
    ];
    // What the covered part of the pixel turns into, and how much of that change shows.
    let (blended, weight) = match neutral_source(mode) {
        Some(neutral) if alpha < 1.0 => {
            let pulled = [
                neutral + alpha * (source[0] - neutral),
                neutral + alpha * (source[1] - neutral),
                neutral + alpha * (source[2] - neutral),
            ];
            (blend(mode, backdrop, pulled), 1.0)
        }
        None if mode == BlendMode::HardMix && alpha < 1.0 => {
            // A linear burn and dodge pushed harder as alpha grows, hard at full alpha.
            let push = alpha / (1.0 - alpha);
            let pushed = |b: f32, s: f32| (b + push * (b + s - 1.0)).clamp(0.0, 1.0);
            (
                [
                    pushed(backdrop[0], source[0]),
                    pushed(backdrop[1], source[1]),
                    pushed(backdrop[2], source[2]),
                ],
                1.0,
            )
        }
        _ => (blend(mode, backdrop, source), alpha),
    };
    let bare = (1.0 - backdrop_alpha) * alpha;
    let covered = backdrop_alpha * weight;
    [
        under[0] + bare * source[0] + covered * (blended[0] - backdrop[0]),
        under[1] + bare * source[1] + covered * (blended[1] - backdrop[1]),
        under[2] + bare * source[2] + covered * (blended[2] - backdrop[2]),
        backdrop_alpha + bare,
    ]
}

/// [`composite`], with Dissolve drawn as Photoshop draws it: each pixel shows the source fully or
/// not at all, and `alpha` is the chance that it does.
#[inline]
pub fn composite_at(
    under: Premul,
    source: Color,
    alpha: f32,
    mode: BlendMode,
    x: u32,
    y: u32,
    seed: u32,
) -> Premul {
    if mode == BlendMode::Dissolve {
        if alpha > 0.0 && hash01(x, y, seed) < alpha {
            return composite(under, source, 1.0, BlendMode::Normal);
        }
        return under;
    }
    composite(under, source, alpha, mode)
}

#[inline]
pub fn lerp_premul(a: Premul, b: Premul, t: f32) -> Premul {
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
        a[3] + (b[3] - a[3]) * t,
    ]
}

#[inline]
pub fn rgb_from_u8(color: [u8; 3]) -> Color {
    [
        f32::from(color[0]) / 255.0,
        f32::from(color[1]) / 255.0,
        f32::from(color[2]) / 255.0,
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: Color, b: Color) -> bool {
        a.iter().zip(b).all(|(x, y)| (x - y).abs() < 1e-5)
    }

    #[test]
    fn separable_modes_match_their_published_values() {
        let b = [0.25, 0.5, 0.75];
        let s = [0.5, 0.25, 1.0];
        assert!(close(blend(BlendMode::Normal, b, s), s));
        assert!(close(
            blend(BlendMode::Multiply, b, s),
            [0.125, 0.125, 0.75]
        ));
        assert!(close(blend(BlendMode::Screen, b, s), [0.625, 0.625, 1.0]));
        assert!(close(blend(BlendMode::Darken, b, s), [0.25, 0.25, 0.75]));
        assert!(close(blend(BlendMode::Lighten, b, s), [0.5, 0.5, 1.0]));
        assert!(close(blend(BlendMode::LinearBurn, b, s), [0.0, 0.0, 0.75]));
        assert!(close(
            blend(BlendMode::LinearDodge, b, s),
            [0.75, 0.75, 1.0]
        ));
        assert!(close(
            blend(BlendMode::Difference, b, s),
            [0.25, 0.25, 0.25]
        ));
        assert!(close(blend(BlendMode::Exclusion, b, s), [0.5, 0.5, 0.25]));
        assert!(close(blend(BlendMode::Subtract, b, s), [0.0, 0.25, 0.0]));
        assert!(close(blend(BlendMode::Divide, b, s), [0.5, 1.0, 0.75]));
        assert!(close(
            blend(BlendMode::ColorDodge, b, s),
            [0.5, 2.0 / 3.0, 1.0]
        ));
        assert!(close(blend(BlendMode::ColorBurn, b, s), [0.0, 0.0, 0.75]));
        assert!(close(blend(BlendMode::HardLight, b, s), [0.25, 0.25, 1.0]));
        assert!(close(blend(BlendMode::Overlay, b, s), [0.25, 0.25, 1.0]));
        assert!(close(blend(BlendMode::LinearLight, b, s), [0.25, 0.0, 1.0]));
        assert!(close(blend(BlendMode::PinLight, b, s), [0.25, 0.5, 1.0]));
        assert!(close(blend(BlendMode::VividLight, b, s), [0.25, 0.0, 1.0]));
        assert!(close(blend(BlendMode::HardMix, b, s), [0.0, 0.0, 1.0]));
    }

    #[test]
    fn soft_light_keeps_the_backdrop_at_half_grey() {
        for b in [0.0, 0.1, 0.25, 0.6, 1.0] {
            let out = blend(BlendMode::SoftLight, [b; 3], [0.5; 3]);
            assert!(close(out, [b; 3]));
        }
        // Darkens below half, lightens above.
        assert!(blend(BlendMode::SoftLight, [0.5; 3], [0.2; 3])[0] < 0.5);
        assert!(blend(BlendMode::SoftLight, [0.5; 3], [0.8; 3])[0] > 0.5);
    }

    #[test]
    fn hard_mix_ties_go_white_only_above_half() {
        assert_eq!(blend(BlendMode::HardMix, [0.75; 3], [0.25; 3]), [1.0; 3]);
        assert_eq!(blend(BlendMode::HardMix, [0.25; 3], [0.75; 3]), [0.0; 3]);
    }

    #[test]
    fn component_modes_take_hue_saturation_and_luminosity_from_the_right_side() {
        let backdrop = [0.8, 0.4, 0.2];
        let source = [0.1, 0.3, 0.9];
        let luminosity = blend(BlendMode::Luminosity, backdrop, source);
        assert!((lum(luminosity) - lum(source)).abs() < 1e-4);
        let color = blend(BlendMode::Color, backdrop, source);
        assert!((lum(color) - lum(backdrop)).abs() < 1e-4);
        let hue = blend(BlendMode::Hue, backdrop, source);
        assert!((lum(hue) - lum(backdrop)).abs() < 1e-4);
        assert!((sat(hue) - sat(backdrop)).abs() < 1e-4);
        let saturation = blend(BlendMode::Saturation, backdrop, source);
        assert!((sat(saturation) - sat(source)).abs() < 1e-4);
        // A grey source has no hue to give.
        let grey = blend(BlendMode::Hue, backdrop, [0.5; 3]);
        assert!(sat(grey) < 1e-5);
    }

    #[test]
    fn darker_and_lighter_color_pick_a_whole_colour() {
        let dark = [0.1, 0.2, 0.1];
        let light = [0.9, 0.6, 0.7];
        assert_eq!(blend(BlendMode::DarkerColor, light, dark), dark);
        assert_eq!(blend(BlendMode::DarkerColor, dark, light), dark);
        assert_eq!(blend(BlendMode::LighterColor, light, dark), light);
        assert_eq!(blend(BlendMode::LighterColor, dark, light), light);
    }

    #[test]
    fn every_mode_stays_in_range() {
        let samples = [0.0, 0.2, 0.5, 0.8, 1.0];
        for mode in BlendMode::ALL {
            for &r in &samples {
                for &g in &samples {
                    for &s in &samples {
                        let out = blend(mode, [r, g, 1.0 - r], [s, 1.0 - s, g]);
                        for channel in out {
                            assert!(
                                (-1e-4..=1.0001).contains(&channel),
                                "{mode:?} left the range: {channel}"
                            );
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_blend_mode_over_nothing_shows_the_source() {
        let out = composite([0.0; 4], [0.2, 0.4, 0.6], 0.5, BlendMode::Multiply);
        assert!((out[3] - 0.5).abs() < 1e-6);
        assert!((out[0] - 0.1).abs() < 1e-6);
        assert!((out[2] - 0.3).abs() < 1e-6);
    }

    #[test]
    fn multiply_over_an_opaque_backdrop_darkens_by_the_source_share() {
        let out = composite([0.8, 0.8, 0.8, 1.0], [0.0; 3], 0.5, BlendMode::Multiply);
        assert!((out[0] - 0.4).abs() < 1e-6);
        assert!((out[3] - 1.0).abs() < 1e-6);
    }

    #[test]
    fn a_dodge_at_half_strength_is_pulled_toward_black_instead_of_faded() {
        // Measured on Photoshop: white in Color Dodge at 50% Fill doubles the backdrop.
        let under = [128.0 / 255.0, 240.0 / 255.0, 32.0 / 255.0, 1.0];
        let out = composite(under, [1.0; 3], 0.5, BlendMode::ColorDodge);
        assert!((out[0] - 1.0).abs() < 1e-5);
        assert!((out[1] - 1.0).abs() < 1e-5);
        assert!((out[2] - 64.0 / 255.0).abs() < 1e-5);
        // Normal fades.
        let normal = composite(under, [1.0; 3], 0.5, BlendMode::Normal);
        assert!((normal[2] - (32.0 / 255.0 + 1.0) / 2.0).abs() < 1e-5);
        // Over nothing there is nothing to dodge: the source shows at its alpha.
        let bare = composite([0.0; 4], [1.0; 3], 0.5, BlendMode::ColorDodge);
        assert!((bare[3] - 0.5).abs() < 1e-6 && (bare[0] - 0.5).abs() < 1e-6);
        // At full strength every mode is its plain formula.
        let full = composite(under, [0.5; 3], 1.0, BlendMode::ColorDodge);
        assert!((full[2] - 64.0 / 255.0).abs() < 1e-5);
    }

    #[test]
    fn a_burn_at_half_strength_is_pulled_toward_white() {
        let under = [0.5, 0.5, 0.5, 1.0];
        // Black in Linear Burn at half strength is a mid grey burn: 0.5 + 0.5 - 1.
        let out = composite(under, [0.0; 3], 0.5, BlendMode::LinearBurn);
        assert!(out[0].abs() < 1e-6);
        let quarter = composite(under, [0.0; 3], 0.25, BlendMode::LinearBurn);
        assert!((quarter[0] - 0.25).abs() < 1e-6);
    }

    #[test]
    fn hard_mix_hardens_as_alpha_grows() {
        let under = [0.6, 0.6, 0.6, 1.0];
        let soft = composite(under, [0.7; 3], 0.25, BlendMode::HardMix);
        assert!(soft[0] > 0.6 && soft[0] < 1.0);
        let hard = composite(under, [0.7; 3], 1.0, BlendMode::HardMix);
        assert_eq!(hard[0], 1.0);
    }

    #[test]
    fn dissolve_shows_whole_pixels_in_proportion_to_alpha() {
        let mut shown = 0;
        for y in 0..100 {
            for x in 0..100 {
                let out = composite_at([0.0; 4], [1.0; 3], 0.3, BlendMode::Dissolve, x, y, 7);
                assert!(out[3] == 0.0 || out[3] == 1.0);
                if out[3] == 1.0 {
                    shown += 1;
                }
            }
        }
        assert!(
            (2700..3300).contains(&shown),
            "{shown} of 10000 pixels shown"
        );
    }
}
