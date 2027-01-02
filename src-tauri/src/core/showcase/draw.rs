//! Drawing on an opaque picture: gradients, rounded boxes, a blurred backdrop, and art put over
//! it.

use image::{Rgba, RgbaImage};
use rayon::prelude::*;

use crate::core::menu_maker::raster::resize;
use crate::core::menu_maker::Rgb;

/// A box in pixels, with fractions.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

/// From `top` at the left top corner to `bottom` at the right bottom one.
pub fn gradient(width: u32, height: u32, top: Rgb, bottom: Rgb) -> RgbaImage {
    let mut image = RgbaImage::new(width, height);
    if top == bottom {
        let [r, g, b] = top.0;
        image.par_chunks_exact_mut(4).for_each(|pixel| {
            pixel.copy_from_slice(&[r, g, b, 255]);
        });
        return image;
    }
    let (w, h) = (width as f32, height as f32);
    let length = w * w + h * h;
    image
        .par_chunks_exact_mut((width as usize * 4).max(1))
        .enumerate()
        .for_each(|(y, row)| {
            for (x, pixel) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                let share = ((x as f32 + 0.5) * w + (y as f32 + 0.5) * h) / length;
                for channel in 0..3 {
                    let (from, to) = (f32::from(top.0[channel]), f32::from(bottom.0[channel]));
                    pixel[channel] = (from + (to - from) * share).round() as u8;
                }
                pixel[3] = 255;
            }
        });
    image
}

/// How much of the pixel at (`x`, `y`) is inside a box with round corners.
fn coverage(area: &Area, radius: f32, x: u32, y: u32) -> f32 {
    let (half_w, half_h) = (area.w / 2.0, area.h / 2.0);
    let radius = radius.min(half_w).min(half_h);
    // The distance to the edge, from a point in the middle of the pixel.
    let dx = (x as f32 + 0.5 - area.x - half_w).abs() - (half_w - radius);
    let dy = (y as f32 + 0.5 - area.y - half_h).abs() - (half_h - radius);
    let outside = dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - radius;
    (0.5 - outside).clamp(0.0, 1.0)
}

/// Fills a box with round corners with a color of this strength.
pub fn rounded(image: &mut RgbaImage, area: &Area, radius: f32, color: [u8; 3], strength: f32) {
    paint(
        image,
        area,
        |x, y| coverage(area, radius, x, y) * strength,
        color,
    );
}

/// Draws a line of this width along the inside of the box's edge.
pub fn outline(
    image: &mut RgbaImage,
    area: &Area,
    radius: f32,
    width: f32,
    color: [u8; 3],
    strength: f32,
) {
    let inner = Area {
        x: area.x + width,
        y: area.y + width,
        w: area.w - 2.0 * width,
        h: area.h - 2.0 * width,
    };
    let inner_radius = (radius - width).max(0.0);
    paint(
        image,
        area,
        |x, y| {
            (coverage(area, radius, x, y) - coverage(&inner, inner_radius, x, y)).max(0.0)
                * strength
        },
        color,
    );
}

fn paint(
    image: &mut RgbaImage,
    area: &Area,
    strength: impl Fn(u32, u32) -> f32 + Sync,
    color: [u8; 3],
) {
    let (width, height) = image.dimensions();
    let span = |from: f32, length: f32, most: u32| {
        let start = from.floor().clamp(0.0, most as f32) as u32;
        let end = (from + length).ceil().clamp(0.0, most as f32) as u32;
        start..end
    };
    let (columns, rows) = (span(area.x, area.w, width), span(area.y, area.h, height));
    if columns.is_empty() || rows.is_empty() {
        return;
    }
    let line = width as usize * 4;
    image.as_flat_samples_mut().samples[rows.start as usize * line..rows.end as usize * line]
        .par_chunks_exact_mut(line)
        .zip(rows.into_par_iter())
        .for_each(|(pixels, y)| {
            for x in columns.clone() {
                let share = strength(x, y);
                if share > 0.0 {
                    let at = x as usize * 4;
                    mix(&mut pixels[at..at + 4], color, share);
                }
            }
        });
}

/// Mixes a color into an opaque pixel.
fn mix(pixel: &mut [u8], color: [u8; 3], share: f32) {
    for (own, color) in pixel.iter_mut().zip(color) {
        let from = f32::from(*own);
        *own = (from + (f32::from(color) - from) * share).round() as u8;
    }
}

/// Draws the shape of `mask` in one color: its alpha times `strength`.
pub fn stencil(
    image: &mut RgbaImage,
    mask: &RgbaImage,
    (left, top): (i64, i64),
    color: [u8; 3],
    strength: f32,
) {
    let (width, height) = (i64::from(image.width()), i64::from(image.height()));
    for (x, y, pixel) in mask.enumerate_pixels() {
        if pixel[3] == 0 {
            continue;
        }
        let (at_x, at_y) = (left + i64::from(x), top + i64::from(y));
        if at_x >= 0 && at_y >= 0 && at_x < width && at_y < height {
            let share = f32::from(pixel[3]) / 255.0 * strength;
            mix(
                &mut image.get_pixel_mut(at_x as u32, at_y as u32).0,
                color,
                share,
            );
        }
    }
}

/// `image` cut to the proportions of `width` x `height` around its middle, at that size.
pub fn cover(image: &RgbaImage, width: u32, height: u32) -> RgbaImage {
    let (width, height) = (width.max(1), height.max(1));
    let (own_w, own_h) = (image.width() as f32, image.height() as f32);
    let scale = (width as f32 / own_w).max(height as f32 / own_h);
    let part = |own: u32, wanted: u32| ((wanted as f32 / scale).round() as u32).clamp(1, own);
    let (cut_w, cut_h) = (part(image.width(), width), part(image.height(), height));
    let (x, y) = ((image.width() - cut_w) / 2, (image.height() - cut_h) / 2);
    if (cut_w, cut_h) == image.dimensions() {
        return resize(image, width, height);
    }
    let cut = image::imageops::crop_imm(image, x, y, cut_w, cut_h).to_image();
    resize(&cut, width, height)
}

/// Makes the corners of a picture round.
pub fn round_corners(image: &mut RgbaImage, radius: f32) {
    let area = Area {
        x: 0.0,
        y: 0.0,
        w: image.width() as f32,
        h: image.height() as f32,
    };
    let reach = radius.ceil() as u32 + 1;
    let (width, height) = image.dimensions();
    for (x, y, pixel) in image.enumerate_pixels_mut() {
        let near = (x < reach || x + reach >= width) && (y < reach || y + reach >= height);
        if near {
            let share = coverage(&area, radius, x, y);
            pixel[3] = (f32::from(pixel[3]) * share).round() as u8;
        }
    }
}

/// How dark a backdrop is made, so that white words on it can be read.
const BACKDROP_LIGHT: f32 = 0.5;

/// `image` blurred and darkened over the whole of `width` x `height`. It is blurred while it is
/// small, which looks the same and takes no time.
pub fn backdrop(image: &RgbaImage, width: u32, height: u32) -> RgbaImage {
    const SIDE: f32 = 160.0;
    let scale = SIDE / width.max(height) as f32;
    let side = |length: u32| ((length as f32 * scale).round() as u32).max(8);
    let mut small = cover(image, side(width), side(height));
    for pixel in small.pixels_mut() {
        // What is clear shows black, as in the game.
        let light = f32::from(pixel[3]) / 255.0 * BACKDROP_LIGHT;
        for channel in 0..3 {
            pixel[channel] = (f32::from(pixel[channel]) * light).round() as u8;
        }
        pixel[3] = 255;
    }
    let small = image::imageops::blur(&small, 5.0);
    let mut out = enlarge(&small, width, height);
    for pixel in out.pixels_mut() {
        pixel[3] = 255;
    }
    out
}

/// A smooth enlargement of a small opaque picture, mixed from the nearest four pixels with soft
/// steps between them. The sharper filter of [`resize`] would show the small pixels again.
fn enlarge(small: &RgbaImage, width: u32, height: u32) -> RgbaImage {
    let places = |own: u32, wanted: u32| -> Vec<(u32, u32, f32)> {
        (0..wanted)
            .map(|at| {
                let from = ((at as f32 + 0.5) * own as f32 / wanted as f32 - 0.5)
                    .clamp(0.0, (own - 1) as f32);
                let first = from.floor() as u32;
                (first, (first + 1).min(own - 1), from - first as f32)
            })
            .collect()
    };
    let (columns, rows) = (places(small.width(), width), places(small.height(), height));
    let mut out = RgbaImage::new(width, height);
    out.par_chunks_exact_mut((width as usize * 4).max(1))
        .zip(rows.par_iter())
        .for_each(|(line, (upper, lower, down))| {
            for (pixel, (left, right, along)) in
                line.as_chunks_mut::<4>().0.iter_mut().zip(&columns)
            {
                let corner = |x: u32, y: u32| small.get_pixel(x, y);
                let (a, b) = (corner(*left, *upper), corner(*right, *upper));
                let (c, d) = (corner(*left, *lower), corner(*right, *lower));
                for channel in 0..4 {
                    let across = |one: &Rgba<u8>, other: &Rgba<u8>| {
                        f32::from(one[channel]) * (1.0 - along) + f32::from(other[channel]) * along
                    };
                    let value = across(a, b) * (1.0 - down) + across(c, d) * down;
                    pixel[channel] = value.round() as u8;
                }
            }
        });
    out
}

#[cfg(test)]
mod unit {
    use super::*;

    const BLACK: Rgb = Rgb([0, 0, 0]);

    #[test]
    fn a_gradient_goes_from_corner_to_corner() {
        let image = gradient(50, 30, Rgb([0, 100, 200]), Rgb([200, 0, 200]));
        let first = image.get_pixel(0, 0).0;
        let last = image.get_pixel(49, 29).0;
        assert!(
            first[0] <= 3 && first[1] >= 97 && first[2] == 200,
            "{first:?}"
        );
        assert!(last[0] >= 197 && last[1] <= 3 && last[3] == 255, "{last:?}");
        let plain = gradient(4, 4, Rgb([1, 2, 3]), Rgb([1, 2, 3]));
        assert!(plain.pixels().all(|pixel| pixel.0 == [1, 2, 3, 255]));
    }

    #[test]
    fn a_box_has_round_corners_and_stays_inside_the_picture() {
        let mut image = gradient(40, 40, BLACK, BLACK);
        let area = Area {
            x: 5.0,
            y: 5.0,
            w: 30.0,
            h: 30.0,
        };
        rounded(&mut image, &area, 10.0, [255; 3], 1.0);
        assert_eq!(image.get_pixel(20, 20)[0], 255);
        assert_eq!(image.get_pixel(20, 5)[0], 255);
        assert_eq!(image.get_pixel(5, 5)[0], 0);
        assert_eq!(image.get_pixel(4, 20)[0], 0);
        let mut lined = gradient(40, 40, BLACK, BLACK);
        outline(&mut lined, &area, 10.0, 2.0, [255; 3], 1.0);
        assert_eq!(lined.get_pixel(20, 6)[0], 255);
        assert_eq!(lined.get_pixel(20, 20)[0], 0);
        // Partly and wholly outside.
        for x in [-20.0, 30.0, 500.0, -500.0] {
            rounded(&mut image, &Area { x, ..area }, 10.0, [9; 3], 0.5);
        }
    }

    #[test]
    fn a_backdrop_is_smooth_dark_and_opaque() {
        let image = RgbaImage::from_fn(300, 300, |x, _| {
            if x < 150 {
                Rgba([200, 0, 0, 255])
            } else {
                Rgba([0, 0, 200, 0])
            }
        });
        let out = backdrop(&image, 320, 180);
        assert_eq!(out.dimensions(), (320, 180));
        assert!(out.pixels().all(|pixel| pixel[3] == 255));
        assert_eq!(out.get_pixel(5, 90)[0], 100);
        assert_eq!(out.get_pixel(315, 90).0, [0, 0, 0, 255]);
        let steps = (1..320)
            .map(|x| i32::from(out.get_pixel(x - 1, 90)[0]) - i32::from(out.get_pixel(x, 90)[0]));
        assert!(steps.max().is_some_and(|step| step <= 4));
        // A thin picture on a wide one.
        assert_eq!(
            backdrop(&RgbaImage::new(1, 900), 900, 2).dimensions(),
            (900, 2)
        );
    }

    #[test]
    fn a_picture_covers_its_box_and_gets_round_corners() {
        let image = RgbaImage::from_fn(100, 50, |x, _| Rgba([x as u8, 0, 0, 255]));
        let mut out = cover(&image, 20, 20);
        assert_eq!(out.dimensions(), (20, 20));
        assert!((26..=30).contains(&out.get_pixel(0, 10)[0]));
        round_corners(&mut out, 6.0);
        assert_eq!(out.get_pixel(0, 0)[3], 0);
        assert_eq!(out.get_pixel(10, 0)[3], 255);
        assert_eq!(out.get_pixel(0, 10)[3], 255);
    }

    #[test]
    fn a_stencil_takes_only_the_shape() {
        let mut image = gradient(10, 10, BLACK, BLACK);
        let mut mask = RgbaImage::new(4, 1);
        mask.put_pixel(0, 0, Rgba([7, 7, 7, 255]));
        mask.put_pixel(1, 0, Rgba([7, 7, 7, 128]));
        stencil(&mut image, &mask, (3, 3), [200, 100, 0], 0.5);
        assert_eq!(image.get_pixel(3, 3).0, [100, 50, 0, 255]);
        assert_eq!(image.get_pixel(4, 3).0, [50, 25, 0, 255]);
        assert_eq!(image.get_pixel(5, 3).0, [0, 0, 0, 255]);
        stencil(&mut image, &mask, (-2, 50), [200, 100, 0], 1.0);
    }
}
