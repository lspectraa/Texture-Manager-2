use image::{Rgba, RgbaImage};

use crate::core::contracts::GlowMakerOptions;
use crate::core::image_alpha::clear_orthogonally_isolated_pixels;
use crate::core::porter::{port_source_tier_from_stem, PortSourceGraphicsTier};

/// Preview / UHD-relative scale for a sheet tier (HD = 2×, low = 4× vs UHD footprint).
pub fn tier_content_scale(tier: PortSourceGraphicsTier) -> u32 {
    match tier {
        PortSourceGraphicsTier::Uhd => 1,
        PortSourceGraphicsTier::Hd => 2,
        PortSourceGraphicsTier::Low => 4,
    }
}

/// User-facing UHD-equivalent thickness → native glow radius for this sheet tier.
pub fn glow_thickness_for_tier(user_thickness: u32, tier: PortSourceGraphicsTier) -> u32 {
    let scale = tier_content_scale(tier);
    let adjusted = ((user_thickness as f64) / (scale as f64)).round() as u32;
    adjusted.clamp(1, 128)
}

pub fn glow_maker_options_for_tier(
    options: &GlowMakerOptions,
    tier: PortSourceGraphicsTier,
) -> GlowMakerOptions {
    let mut out = options.clone();
    out.thickness = glow_thickness_for_tier(options.thickness, tier);
    out
}

pub fn glow_maker_options_for_stem(options: &GlowMakerOptions, stem: &str) -> GlowMakerOptions {
    glow_maker_options_for_tier(options, port_source_tier_from_stem(stem))
}

fn idx(x: u32, y: u32, width: u32) -> usize {
    (y as usize)
        .saturating_mul(width as usize)
        .saturating_add(x as usize)
}

/// Resolve `*_glow_001.png` frame names back to a primary sprite frame.
pub fn glow_primary_name_for(glow_frame_name: &str) -> Option<String> {
    if let Some(prefix) = glow_frame_name.strip_suffix("_glow_001.png") {
        return Some(format!("{prefix}_001.png"));
    }
    glow_frame_name.find("_glow_").map(|pos| {
        format!(
            "{}{}",
            &glow_frame_name[..pos],
            &glow_frame_name[(pos + 5)..]
        )
    })
}

/// Box blur for alpha channels, `RADIUS` pixels to each side. The window is clipped at the image
/// border and the mean is rounded down.
///
/// Running column sums make the cost independent of the radius.
fn blur_alpha_box<const RADIUS: usize>(alpha: &[u8], width: u32, height: u32) -> Vec<u8> {
    let (width, height) = (width as usize, height as usize);
    let mut out = vec![0_u8; alpha.len()];
    if width == 0 || height == 0 {
        return out;
    }
    let mut column_sums = vec![0_u32; width];
    let mut rows = 0_u32;
    for y in 0..height + RADIUS {
        if y < height {
            for (sum, &a) in column_sums.iter_mut().zip(&alpha[y * width..][..width]) {
                *sum += u32::from(a);
            }
            rows += 1;
        }
        if y > 2 * RADIUS {
            let leaving = &alpha[(y - 2 * RADIUS - 1) * width..][..width];
            for (sum, &a) in column_sums.iter_mut().zip(leaving) {
                *sum -= u32::from(a);
            }
            rows -= 1;
        }
        // The sums now cover the rows around `y - RADIUS`.
        let Some(center) = y.checked_sub(RADIUS) else {
            continue;
        };
        let mut columns = RADIUS.min(width);
        let mut window: u32 = column_sums[..columns].iter().sum();
        for (x, value) in out[center * width..][..width].iter_mut().enumerate() {
            if x + RADIUS < width {
                window += column_sums[x + RADIUS];
                columns += 1;
            }
            if x > RADIUS {
                window -= column_sums[x - RADIUS - 1];
                columns -= 1;
            }
            *value = (window / (rows * columns as u32)) as u8;
        }
    }
    out
}

/// Alpha used when whitening the primary interior: any visible pixel qualifies.
fn primary_whitening_alpha([r, g, b, a]: [u8; 4]) -> u8 {
    if a > 0 {
        return a;
    }
    r.max(g).max(b)
}

fn build_alpha_field(
    primary: &RgbaImage,
    out_w: u32,
    out_h: u32,
    offset_x: u32,
    offset_y: u32,
    min_alpha: u8,
) -> Vec<u8> {
    let mut alpha = vec![0_u8; (out_w as usize).saturating_mul(out_h as usize)];
    for y in 0..primary.height() {
        for x in 0..primary.width() {
            let a = primary_whitening_alpha(primary.get_pixel(x, y).0);
            if a == 0 {
                continue;
            }
            if min_alpha > 0 && a < min_alpha {
                continue;
            }
            let ox = x.saturating_add(offset_x);
            let oy = y.saturating_add(offset_y);
            if ox >= out_w || oy >= out_h {
                continue;
            }
            let i = idx(ox, oy, out_w);
            alpha[i] = alpha[i].max(a);
        }
    }
    alpha
}

/// Half-width of a disk's horizontal chord `dy` rows from its centre: the largest `dx` with
/// `dx² + dy² <= radius²`.
fn disk_chord_half_width(radius: usize, dy: usize) -> usize {
    (radius * radius - dy * dy).isqrt()
}

/// Grayscale morphological dilation: output = max(alpha in disk neighborhood).
/// Spreads partial edge alphas outward so the stroke connects to the sprite.
///
/// The disk is a stack of horizontal chords. For one source row, the maximum over any chord is
/// the maximum of two overlapping power-of-two windows, so `windows` keeps the running maxima
/// for 1, 2, 4, ... pixels. Each source row is then spread to the rows the disk reaches with
/// whole-row maxima. That is O(width · height · radius) with a very small constant, instead of
/// one lookup per disk pixel, and the result is identical.
fn dilate_alpha_grayscale(alpha: &[u8], width: u32, height: u32, radius: u32) -> Vec<u8> {
    let mut out = alpha.to_vec();
    if radius == 0 || width == 0 {
        return out;
    }
    let (width, height, radius) = (width as usize, height as usize, radius as usize);
    // Zero padding on both sides: a chord that leaves the image adds nothing to the maximum.
    let padded = width + 2 * radius;
    let levels = (2 * radius + 1).ilog2() as usize + 1;
    let mut windows = vec![0_u8; padded * levels];
    let chords: Vec<(usize, usize, usize)> = (0..=radius)
        .map(|dy| {
            let half = disk_chord_half_width(radius, dy);
            let length = 2 * half + 1;
            let level = length.ilog2() as usize;
            let left = level * padded + radius - half;
            (left, left + length - (1 << level), dy)
        })
        .collect();

    for (y, row) in alpha.chunks_exact(width).enumerate() {
        if row.iter().all(|&a| a == 0) {
            continue;
        }
        windows[radius..radius + width].copy_from_slice(row);
        for level in 1..levels {
            let (shorter, longer) = windows.split_at_mut(level * padded);
            let shorter = &shorter[(level - 1) * padded..];
            // Windows that would leave the padded row are never read, so the zip may stop early.
            let shifted = &shorter[1 << (level - 1)..];
            for ((longer, &a), &b) in longer.iter_mut().zip(shorter).zip(shifted) {
                *longer = a.max(b);
            }
        }
        for &(left, right, dy) in &chords {
            let left = &windows[left..left + width];
            let right = &windows[right..right + width];
            let mut spread = |target: usize| {
                let target = &mut out[target * width..][..width];
                for ((value, &a), &b) in target.iter_mut().zip(left).zip(right) {
                    *value = (*value).max(a.max(b));
                }
            };
            if dy <= y {
                spread(y - dy);
            }
            if dy > 0 && y + dy < height {
                spread(y + dy);
            }
        }
    }
    out
}

/// Pixel-wise maximum of two alpha fields of the same size.
fn raise_alpha(alpha: &mut [u8], other: &[u8]) {
    for (a, &b) in alpha.iter_mut().zip(other) {
        *a = (*a).max(b);
    }
}

/// Soften only the exterior boundary of the stroke without re-opening an inner gap.
fn soften_exterior_alpha(original: &[u8], composed: &mut [u8], width: u32, height: u32) {
    let blurred = blur_alpha_box::<2>(composed, width, height);
    let twice_blurred = blur_alpha_box::<1>(&blurred, width, height);
    for i in 0..composed.len() {
        if original[i] > 0 {
            continue;
        }
        let base = composed[i];
        if base == 0 {
            continue;
        }
        let soft =
            ((base as f32 * 0.55 + blurred[i] as f32 * 0.30 + twice_blurred[i] as f32 * 0.15)
                .round()
                .clamp(0.0, 255.0)) as u8;
        composed[i] = base.max(soft);
    }
}

/// Generate a white glow from a primary icon sprite.
///
/// Alpha-aware outside stroke (Photoshop-style):
/// - build a soft alpha field from the primary (not binarized)
/// - grayscale max-filter dilation spreads edge coverage outward
/// - outside stroke = dilated − original; composite = original + stroke = dilated (no seam)
/// - exterior-only multi-pass blur for smoother outer AA
/// - outline seed uses `tolerance` as minimum alpha (ignores faint edge debris)
/// - interior fully whitened; rainbow mode recolors RGB only
///
/// The original glow texture is never read; output is generated entirely from primary.
pub fn render_icon_glow_from_primary(primary: &RgbaImage, options: &GlowMakerOptions) -> RgbaImage {
    let cleaned = clear_orthogonally_isolated_pixels(primary);
    let primary = &cleaned;
    let radius = options.thickness.max(1);
    let outline_min_alpha = options.tolerance;
    let pad = radius;
    let out_w = primary.width().saturating_add(pad.saturating_mul(2)).max(1);
    let out_h = primary
        .height()
        .saturating_add(pad.saturating_mul(2))
        .max(1);

    // A dilation never lowers a value, so a dilated field already contains its source.
    let interior = build_alpha_field(primary, out_w, out_h, pad, pad, 0);
    let mut glow_alpha = dilate_alpha_grayscale(&interior, out_w, out_h, 1);

    let outline_seed = build_alpha_field(primary, out_w, out_h, pad, pad, outline_min_alpha);
    let outline_source = dilate_alpha_grayscale(&outline_seed, out_w, out_h, 1);
    let mut outline_glow = dilate_alpha_grayscale(&outline_source, out_w, out_h, radius);
    soften_exterior_alpha(&outline_source, &mut outline_glow, out_w, out_h);
    raise_alpha(&mut glow_alpha, &outline_glow);

    let mut out = RgbaImage::new(out_w, out_h);
    for (pixel, &a) in out.pixels_mut().zip(&glow_alpha) {
        if a > 0 {
            *pixel = Rgba([255, 255, 255, a]);
        }
    }

    if options.rainbow_glow {
        apply_rainbow_gradient(&mut out);
    }

    out
}

/// Extended rainbow with strong cyan, purple, and reddish-violet at the right end.
const RAINBOW_STOPS: [[u8; 3]; 10] = [
    [255, 0, 0],   // Red
    [255, 127, 0], // Orange
    [255, 255, 0], // Yellow
    [0, 255, 0],   // Green
    [0, 255, 255], // Strong cyan
    [0, 200, 255], // Azure
    [0, 0, 255],   // Blue
    [160, 0, 255], // Strong purple
    [255, 0, 180], // Reddish magenta
    [220, 0, 90],  // Deep reddish-violet (right end)
];

fn lerp_u8(a: u8, b: u8, t: f32) -> u8 {
    (a as f32 + (b as f32 - a as f32) * t)
        .round()
        .clamp(0.0, 255.0) as u8
}

fn rainbow_rgb_at(x: u32, width: u32) -> [u8; 3] {
    if width <= 1 {
        return RAINBOW_STOPS[0];
    }
    let segment_count = RAINBOW_STOPS.len().saturating_sub(1) as f32;
    let t = (x as f32) / ((width - 1) as f32);
    let scaled = t * segment_count;
    let segment = (scaled.floor() as usize).min(RAINBOW_STOPS.len().saturating_sub(2));
    let frac = scaled - segment as f32;
    let c0 = RAINBOW_STOPS[segment];
    let c1 = RAINBOW_STOPS[segment + 1];
    [
        lerp_u8(c0[0], c1[0], frac),
        lerp_u8(c0[1], c1[1], frac),
        lerp_u8(c0[2], c1[2], frac),
    ]
}

/// Recolor a white glow image with a solid RGB, preserving alpha.
pub fn tint_glow_rgb(image: &mut RgbaImage, rgb: [u8; 3]) {
    if rgb == [255, 255, 255] {
        return;
    }
    for pixel in image.pixels_mut() {
        if pixel.0[3] == 0 {
            continue;
        }
        pixel.0[0] = rgb[0];
        pixel.0[1] = rgb[1];
        pixel.0[2] = rgb[2];
    }
}

pub fn parse_hex_rgb(color: &str) -> Option<[u8; 3]> {
    let trimmed = color.trim().trim_start_matches('#');
    if trimmed.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&trimmed[0..2], 16).ok()?;
    let g = u8::from_str_radix(&trimmed[2..4], 16).ok()?;
    let b = u8::from_str_radix(&trimmed[4..6], 16).ok()?;
    Some([r, g, b])
}

/// Recolor a white glow image with a horizontal rainbow gradient, preserving alpha.
fn apply_rainbow_gradient(image: &mut RgbaImage) {
    let width = image.width();
    let height = image.height();
    for y in 0..height {
        for x in 0..width {
            let pixel = image.get_pixel(x, y);
            if pixel.0[3] == 0 {
                continue;
            }
            let rgb = rainbow_rgb_at(x, width);
            image.put_pixel(x, y, Rgba([rgb[0], rgb[1], rgb[2], pixel.0[3]]));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        blur_alpha_box, dilate_alpha_grayscale, glow_thickness_for_tier, parse_hex_rgb,
        render_icon_glow_from_primary, tier_content_scale, tint_glow_rgb,
    };
    use crate::core::contracts::GlowMakerOptions;
    use crate::core::porter::PortSourceGraphicsTier;
    use image::{Rgba, RgbaImage};

    /// The original per-pixel versions, kept as the reference for the faster ones.
    mod reference {
        use super::super::idx;

        pub fn dilate(alpha: &[u8], width: u32, height: u32, radius: u32) -> Vec<u8> {
            let r = radius as i32;
            let mut out = vec![0_u8; alpha.len()];
            for y in 0..height as i32 {
                for x in 0..width as i32 {
                    let mut max = alpha[idx(x as u32, y as u32, width)];
                    for dy in -r..=r {
                        for dx in -r..=r {
                            let (nx, ny) = (x + dx, y + dy);
                            if dx * dx + dy * dy <= r * r
                                && (0..width as i32).contains(&nx)
                                && (0..height as i32).contains(&ny)
                            {
                                max = max.max(alpha[idx(nx as u32, ny as u32, width)]);
                            }
                        }
                    }
                    out[idx(x as u32, y as u32, width)] = max;
                }
            }
            out
        }

        pub fn blur(alpha: &[u8], width: u32, height: u32, radius: u32) -> Vec<u8> {
            let mut out = vec![0_u8; alpha.len()];
            for y in 0..height {
                for x in 0..width {
                    let (mut sum, mut n) = (0_u32, 0_u32);
                    for ny in y.saturating_sub(radius)..=(y + radius).min(height - 1) {
                        for nx in x.saturating_sub(radius)..=(x + radius).min(width - 1) {
                            sum += u32::from(alpha[idx(nx, ny, width)]);
                            n += 1;
                        }
                    }
                    out[idx(x, y, width)] = (sum / n) as u8;
                }
            }
            out
        }

        pub fn outside_stroke(original: u8, dilated: u8) -> u8 {
            let original = original as f32 / 255.0;
            let stroke = (dilated as f32 / 255.0 - original).max(0.0);
            ((original + stroke).min(1.0) * 255.0)
                .round()
                .clamp(0.0, 255.0) as u8
        }
    }

    /// Sparse soft pixels, the kind of field an icon edge gives.
    fn alpha_field(width: u32, height: u32, seed: u32) -> Vec<u8> {
        let mut state = seed | 1;
        (0..width * height)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                if state % 11 < 3 {
                    (state >> 8) as u8
                } else {
                    0
                }
            })
            .collect()
    }

    const FIELD_SIZES: [(u32, u32); 7] = [
        (1, 1),
        (1, 17),
        (19, 1),
        (2, 3),
        (16, 16),
        (37, 23),
        (70, 41),
    ];

    #[test]
    fn dilation_matches_the_per_pixel_disk() {
        for (width, height) in FIELD_SIZES {
            for radius in [1, 2, 3, 4, 5, 7, 8, 12, 16, 31, 45] {
                let alpha = alpha_field(width, height, width * 31 + radius);
                assert_eq!(
                    dilate_alpha_grayscale(&alpha, width, height, radius),
                    reference::dilate(&alpha, width, height, radius),
                    "{width}x{height} radius {radius}"
                );
            }
        }
    }

    #[test]
    fn dilation_radius_zero_and_empty_fields_are_unchanged() {
        let alpha = alpha_field(9, 9, 3);
        assert_eq!(dilate_alpha_grayscale(&alpha, 9, 9, 0), alpha);
        assert!(dilate_alpha_grayscale(&[], 0, 0, 4).is_empty());
        assert_eq!(dilate_alpha_grayscale(&[0; 12], 4, 3, 6), [0; 12]);
    }

    #[test]
    fn box_blurs_match_the_per_pixel_window() {
        for (width, height) in FIELD_SIZES {
            let alpha = alpha_field(width, height, width * 7 + height);
            assert_eq!(
                blur_alpha_box::<1>(&alpha, width, height),
                reference::blur(&alpha, width, height, 1)
            );
            assert_eq!(
                blur_alpha_box::<2>(&alpha, width, height),
                reference::blur(&alpha, width, height, 2)
            );
        }
    }

    /// The renderer uses the dilated field directly; this is why that is the outside stroke.
    #[test]
    fn outside_stroke_equals_the_dilated_alpha() {
        for original in 0..=u8::MAX {
            for dilated in original..=u8::MAX {
                assert_eq!(reference::outside_stroke(original, dilated), dilated);
            }
        }
    }

    #[test]
    fn tier_content_scale_matches_icon_editor() {
        assert_eq!(tier_content_scale(PortSourceGraphicsTier::Uhd), 1);
        assert_eq!(tier_content_scale(PortSourceGraphicsTier::Hd), 2);
        assert_eq!(tier_content_scale(PortSourceGraphicsTier::Low), 4);
    }

    #[test]
    fn glow_thickness_for_tier_divides_uhd_equivalent_width() {
        assert_eq!(glow_thickness_for_tier(4, PortSourceGraphicsTier::Uhd), 4);
        assert_eq!(glow_thickness_for_tier(4, PortSourceGraphicsTier::Hd), 2);
        assert_eq!(glow_thickness_for_tier(4, PortSourceGraphicsTier::Low), 1);
        assert_eq!(glow_thickness_for_tier(5, PortSourceGraphicsTier::Hd), 3);
        assert_eq!(glow_thickness_for_tier(1, PortSourceGraphicsTier::Low), 1);
        assert_eq!(
            glow_thickness_for_tier(999, PortSourceGraphicsTier::Uhd),
            128
        );
    }

    fn glow_opts() -> GlowMakerOptions {
        GlowMakerOptions {
            thickness: 3,
            tolerance: 6,
            dimensions: None,
            rainbow_glow: false,
            composite_layers: false,
        }
    }

    #[test]
    fn isolated_specks_do_not_seed_glow() {
        let mut primary = RgbaImage::from_pixel(20, 16, Rgba([0, 0, 0, 0]));
        for y in 4..12 {
            for x in 4..12 {
                primary.put_pixel(x, y, Rgba([80, 160, 255, 255]));
            }
        }
        primary.put_pixel(18, 1, Rgba([255, 255, 255, 255]));
        let glow = render_icon_glow_from_primary(&primary, &glow_opts());
        let pad = 3u32;
        assert!(
            glow.get_pixel(4 + pad, 4 + pad).0[3] > 0,
            "body must still seed glow"
        );
        assert_eq!(
            glow.get_pixel(18 + pad, 1 + pad).0[3],
            0,
            "isolated speck must not bloom into glow"
        );
    }

    #[test]
    fn parse_hex_rgb_reads_hash_and_plain() {
        assert_eq!(parse_hex_rgb("#ff0044"), Some([255, 0, 68]));
        assert_eq!(parse_hex_rgb("00ff7d"), Some([0, 255, 125]));
        assert_eq!(parse_hex_rgb("zzz"), None);
    }

    #[test]
    fn tint_glow_rgb_recolors_visible_pixels_only() {
        let mut glow = RgbaImage::from_pixel(2, 1, Rgba([255, 255, 255, 180]));
        glow.put_pixel(1, 0, Rgba([255, 255, 255, 0]));
        tint_glow_rgb(&mut glow, [255, 0, 0]);
        assert_eq!(glow.get_pixel(0, 0).0, [255, 0, 0, 180]);
        assert_eq!(glow.get_pixel(1, 0).0, [255, 255, 255, 0]);
    }
}
