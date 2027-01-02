//! Whether two sprites are the same picture.
//!
//! A pack's sheet is packed and saved again by other programs than the game's, so the files
//! never match. Many packs are saved with 16 bits for each pixel, which moves every color by up
//! to 16 of 255 steps, and with sprites cut a pixel or two tighter. Nobody sees that, and a sprite
//! the creator never touched must not be shown as their work. So what counts is what is seen: the
//! part that is not clear, color by color, with room for that much rounding.
//!
//! The limits are measured on packs of several years next to the game's own sheets. In a sprite
//! that was left alone, hardly any pixel is off by more than 18 steps. In one that was changed,
//! every fifth is, or more.

use image::RgbaImage;

/// An alpha up to this is as good as clear. Some tools trim such pixels off and others keep them.
const CLEAR_ALPHA: u8 = 3;
/// The strongest alpha of a sprite that only left a trace. Creators hide a sprite by emptying it,
/// and the faint rest of a shadow is often still there. On a picture it is a hole in a row.
pub const TRACE_ALPHA: u8 = 48;
/// The most a color, multiplied by its alpha, may differ in a pixel that counts as the same.
const ROUNDING: i32 = 18;
/// The pixels that may differ by more, one in this many.
const STRAY_SHARE: u64 = 400;
/// The most that all pixels may differ on average. A whole sprite that is a little darker is a
/// change, though no single pixel differs by much.
const MEAN_DIFFERENCE: u64 = 9;
/// How much larger one of the sprites may be cut.
const LOOSER_CUT: u32 = 3;

/// The box around what can be seen: left, top, width, height.
pub fn seen_bounds(image: &RgbaImage) -> Option<(u32, u32, u32, u32)> {
    let width = image.width() as usize;
    let (mut left, mut right) = (usize::MAX, 0);
    let (mut top, mut bottom) = (usize::MAX, 0);
    for (y, row) in image.as_raw().chunks_exact((width * 4).max(1)).enumerate() {
        let seen = |x: &usize| row[x * 4 + 3] > CLEAR_ALPHA;
        let Some(first) = (0..width).find(seen) else {
            continue;
        };
        let last = (first..width).rev().find(seen).unwrap_or(first);
        left = left.min(first);
        right = right.max(last);
        top = top.min(y);
        bottom = y;
    }
    (top != usize::MAX).then(|| {
        (
            left as u32,
            top as u32,
            (right - left + 1) as u32,
            (bottom - top + 1) as u32,
        )
    })
}

/// `image` without its clear edges. `None` when nothing of it can be seen.
pub fn trimmed(image: &RgbaImage) -> Option<RgbaImage> {
    let (x, y, width, height) = seen_bounds(image)?;
    if (width, height) == image.dimensions() {
        return Some(image.clone());
    }
    Some(image::imageops::crop_imm(image, x, y, width, height).to_image())
}

/// True when there is nothing in `image` that anyone would see on a picture.
pub fn is_only_a_trace(image: &RgbaImage) -> bool {
    image.pixels().all(|pixel| pixel[3] <= TRACE_ALPHA)
}

fn multiplied(pixel: &[u8]) -> [i32; 4] {
    let alpha = i32::from(pixel[3]);
    if pixel[3] <= CLEAR_ALPHA {
        return [0; 4];
    }
    let by_alpha = |channel: u8| (i32::from(channel) * alpha + 127) / 255;
    [
        by_alpha(pixel[0]),
        by_alpha(pixel[1]),
        by_alpha(pixel[2]),
        alpha,
    ]
}

/// The part of a picture that can be seen, read by its own coordinates.
struct Seen<'a> {
    image: &'a RgbaImage,
    left: u32,
    top: u32,
    width: u32,
    height: u32,
}

impl<'a> Seen<'a> {
    fn of(image: &'a RgbaImage) -> Option<Self> {
        let (left, top, width, height) = seen_bounds(image)?;
        Some(Self {
            image,
            left,
            top,
            width,
            height,
        })
    }

    /// The pixel at (`x`, `y`) of the part, or nothing outside of it.
    fn pixel(&self, x: i64, y: i64) -> &[u8] {
        if x < 0 || y < 0 || x >= i64::from(self.width) || y >= i64::from(self.height) {
            return &[0; 4];
        }
        let (x, y) = (
            self.left as usize + x as usize,
            self.top as usize + y as usize,
        );
        let at = (y * self.image.width() as usize + x) * 4;
        &self.image.as_raw()[at..at + 4]
    }
}

/// True when both show the same. Where they are on their canvas does not matter, nor does the
/// color of a clear pixel.
pub fn same_picture(a: &RgbaImage, b: &RgbaImage) -> bool {
    let (a, b) = match (Seen::of(a), Seen::of(b)) {
        (None, None) => return true,
        (Some(a), Some(b)) => (a, b),
        _ => return false,
    };
    let (wider, higher) = (a.width.abs_diff(b.width), a.height.abs_diff(b.height));
    if wider > LOOSER_CUT || higher > LOOSER_CUT {
        return false;
    }
    // One that is cut tighter is tried in every place of the other.
    let moves = |larger: bool, by: u32| {
        (0..=i64::from(by)).map(move |step| if larger { step } else { -step })
    };
    moves(a.width >= b.width, wider)
        .any(|x| moves(a.height >= b.height, higher).any(|y| same_with(&a, &b, x, y)))
}

/// Compares with `b` moved by (`move_x`, `move_y`) on `a`.
fn same_with(a: &Seen, b: &Seen, move_x: i64, move_y: i64) -> bool {
    let (width, height) = (a.width.max(b.width), a.height.max(b.height));
    let area = u64::from(width) * u64::from(height);
    let (left, top) = (move_x.min(0), move_y.min(0));
    let (mut strays, mut total, mut seen) = (0u64, 0u64, 0u64);
    for y in top..top + i64::from(height) {
        for x in left..left + i64::from(width) {
            let (one, other) = (a.pixel(x, y), b.pixel(x - move_x, y - move_y));
            if one[3] <= CLEAR_ALPHA && other[3] <= CLEAR_ALPHA {
                continue;
            }
            seen += 1;
            if one == other {
                continue;
            }
            let (one, other) = (multiplied(one), multiplied(other));
            let most = one
                .iter()
                .zip(other)
                .map(|(one, other)| (one - other).abs())
                .max()
                .unwrap_or(0);
            total += most.unsigned_abs() as u64;
            if most > ROUNDING {
                strays += 1;
                // Too many even if every pixel could be seen.
                if strays > area / STRAY_SHARE {
                    return false;
                }
            }
        }
    }
    strays <= seen / STRAY_SHARE && total <= seen * MEAN_DIFFERENCE
}

#[cfg(test)]
mod unit {
    use image::Rgba;

    use super::*;

    fn disc(size: u32, color: [u8; 3]) -> RgbaImage {
        let middle = size as f32 / 2.0;
        RgbaImage::from_fn(size, size, |x, y| {
            let far = (x as f32 + 0.5 - middle).hypot(y as f32 + 0.5 - middle);
            let alpha = ((middle - far).clamp(0.0, 1.0) * 255.0) as u8;
            Rgba([color[0], color[1], color[2], alpha])
        })
    }

    #[test]
    fn saving_a_sprite_again_is_no_change() {
        let own = disc(60, [200, 120, 40]);
        // Multiplied by its alpha and back, as many programs save it.
        let mut resaved = own.clone();
        for pixel in resaved.pixels_mut() {
            let alpha = u32::from(pixel[3]);
            for channel in 0..3 {
                let value = u32::from(pixel[channel]) * alpha / 255;
                pixel[channel] = (value * 255).checked_div(alpha).unwrap_or(0) as u8;
            }
        }
        assert_ne!(own, resaved);
        assert!(same_picture(&own, &resaved));

        // On a larger canvas, and with color where nothing can be seen.
        let mut moved = RgbaImage::from_pixel(90, 80, Rgba([9, 99, 199, 0]));
        image::imageops::replace(&mut moved, &own, 21, 13);
        assert!(same_picture(&own, &moved));
    }

    #[test]
    fn saving_with_16_bits_and_a_tighter_cut_is_no_change() {
        // Shaded, so that every step of rounding is in it.
        let mut own = disc(60, [200, 120, 40]);
        for (x, y, pixel) in own.enumerate_pixels_mut() {
            pixel[0] = (x * 4) as u8;
            pixel[1] = (y * 4) as u8;
        }
        let quantize = super::super::synthetic::quantized;
        let small = quantize(&own);
        assert!(same_picture(&own, &small));
        assert!(same_picture(&small, &own));
        // A faint edge is rounded to nothing, so the sprite is cut tighter.
        let soft = RgbaImage::from_fn(60, 60, |x, y| {
            let edge = x.min(y).min(59 - x).min(59 - y) == 0;
            Rgba([200, 120, 40, if edge { 7 } else { 255 }])
        });
        let tight = quantize(&soft);
        assert_eq!(seen_bounds(&tight), Some((1, 1, 58, 58)));
        assert!(same_picture(&soft, &tight));
        assert!(same_picture(&tight, &soft));
    }

    #[test]
    fn another_color_size_or_detail_is_a_change() {
        let own = disc(60, [200, 120, 40]);
        assert!(!same_picture(&own, &disc(60, [200, 140, 40])));
        // Every pixel a little darker.
        assert!(!same_picture(&own, &disc(60, [188, 108, 30])));
        assert!(!same_picture(&own, &disc(66, [200, 120, 40])));
        let mut marked = own.clone();
        for x in 20..40 {
            marked.put_pixel(x, 30, Rgba([0, 0, 0, 255]));
        }
        assert!(!same_picture(&own, &marked));
        assert!(!same_picture(&own, &RgbaImage::new(60, 60)));
        assert!(same_picture(&RgbaImage::new(3, 3), &RgbaImage::new(60, 60)));
        assert!(same_picture(&RgbaImage::new(0, 0), &RgbaImage::new(1, 1)));
    }

    #[test]
    fn a_picture_is_cut_to_what_can_be_seen() {
        let mut image = RgbaImage::new(20, 10);
        image.put_pixel(4, 2, Rgba([255, 0, 0, 255]));
        image.put_pixel(9, 7, Rgba([255, 0, 0, 200]));
        image.put_pixel(19, 9, Rgba([255, 0, 0, CLEAR_ALPHA]));
        assert_eq!(seen_bounds(&image), Some((4, 2, 6, 6)));
        assert_eq!(trimmed(&image).unwrap().dimensions(), (6, 6));
        assert_eq!(trimmed(&RgbaImage::new(5, 5)), None);
    }

    #[test]
    fn a_sprite_that_was_emptied_is_only_a_trace() {
        let mut image = RgbaImage::from_pixel(20, 10, Rgba([0, 0, 0, TRACE_ALPHA]));
        assert!(is_only_a_trace(&image));
        image.put_pixel(3, 3, Rgba([0, 0, 0, TRACE_ALPHA + 1]));
        assert!(!is_only_a_trace(&image));
    }
}
