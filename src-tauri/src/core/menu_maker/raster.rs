//! Pictures as layers: scaling, tinting and putting one over another.
//!
//! A layer has a place on the button's canvas and may reach past it: a template's shadow, a glow
//! around a symbol. Colors are kept with plain alpha, as everywhere in the app, and are multiplied
//! by their alpha only while they are scaled or mixed, so a clear pixel never darkens an edge.

use image::RgbaImage;
use resvg::tiny_skia;

use super::Rgb;
use crate::core::color::apply_hsv_delta;
use crate::core::mass_fx::blend::{blend, rgb_from_u8};
use crate::core::mass_fx::render::Padding;
use crate::core::mass_fx::style::BlendMode;

/// A picture and where its top left corner is on the canvas. The canvas's own corner is (0, 0).
#[derive(Debug, Clone)]
pub struct Layer {
    pub image: RgbaImage,
    pub x: i32,
    pub y: i32,
}

/// A box in pixels on the canvas, with fractions.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BoxF {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl BoxF {
    pub fn center(self) -> (f32, f32) {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }

    /// The same box, `factor` times as large around its middle.
    pub fn scaled(self, factor: f32) -> Self {
        let (cx, cy) = self.center();
        let (w, h) = (self.w * factor, self.h * factor);
        Self {
            x: cx - w / 2.0,
            y: cy - h / 2.0,
            w,
            h,
        }
    }

    /// The same box without `share` of its size on every side.
    pub fn inset(self, share: f32) -> Self {
        let share = share.clamp(0.0, 0.49);
        Self {
            x: self.x + self.w * share,
            y: self.y + self.h * share,
            w: self.w * (1.0 - 2.0 * share),
            h: self.h * (1.0 - 2.0 * share),
        }
    }

    pub fn moved(self, dx: f32, dy: f32) -> Self {
        Self {
            x: self.x + dx,
            y: self.y + dy,
            ..self
        }
    }
}

/// A part of a picture, in whole pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Part {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// How far the filter of [`resize`] looks to each side, in pixels of the picture that is scaled
/// up. One that is scaled down is looked at that much farther.
const FILTER_REACH: f32 = 3.0;

/// The weight of a pixel `distance` pixels away: Lanczos with three lobes.
fn filter_weight(distance: f32) -> f32 {
    let sinc = |t: f32| {
        let angle = t * std::f32::consts::PI;
        if t == 0.0 {
            1.0
        } else {
            angle.sin() / angle
        }
    };
    if distance.abs() < FILTER_REACH {
        sinc(distance) * sinc(distance / FILTER_REACH)
    } else {
        0.0
    }
}

/// What one row or column of a scaled picture is mixed from: the first one it uses, and the
/// share of each from there on.
struct Mix {
    first: usize,
    shares: Vec<f32>,
}

/// The mixes of `length` rows or columns from `from` on, of a picture that goes from `own` to
/// `scaled` of them.
fn mixes(own: u32, scaled: u32, from: u32, length: u32) -> Vec<Mix> {
    let ratio = own as f32 / scaled as f32;
    let spread = ratio.max(1.0);
    let reach = FILTER_REACH * spread;
    (from..from + length)
        .map(|index| {
            let middle = (index as f32 + 0.5) * ratio;
            let first = ((middle - reach).floor() as i64).clamp(0, i64::from(own) - 1);
            let end = ((middle + reach).ceil() as i64).clamp(first + 1, i64::from(own));
            let mut shares: Vec<f32> = (first..end)
                .map(|at| filter_weight((at as f32 - (middle - 0.5)) / spread))
                .collect();
            let sum: f32 = shares.iter().sum();
            shares.iter_mut().for_each(|share| *share /= sum);
            Mix {
                first: first as usize,
                shares,
            }
        })
        .collect()
}

/// `image` at another size. A picture that is already that size is returned as it is.
pub fn resize(image: &RgbaImage, width: u32, height: u32) -> RgbaImage {
    let (width, height) = (width.max(1), height.max(1));
    let whole = Part {
        x: 0,
        y: 0,
        width,
        height,
    };
    resize_part(image, (width, height), whole)
}

/// `part` of what `image` is at the size `scaled`, without making the rest: the memory it needs
/// is that of the part, however large the whole picture would be.
///
/// The pixels are those of the Lanczos filter of the `image` crate on colors multiplied by their
/// alpha. That filter makes the whole picture, twice, with 16 bytes for each pixel.
pub fn resize_part(image: &RgbaImage, scaled: (u32, u32), part: Part) -> RgbaImage {
    if image.dimensions() == scaled {
        return image::imageops::crop_imm(image, part.x, part.y, part.width, part.height)
            .to_image();
    }
    let mut out = RgbaImage::new(part.width, part.height);
    let (own_width, own_height) = image.dimensions();
    let rows = mixes(own_height, scaled.1, part.y, part.height);
    let columns = mixes(own_width, scaled.0, part.x, part.width);
    let (Some(leftmost), Some(rightmost)) = (columns.first(), columns.last()) else {
        return out;
    };
    // The columns of the picture that are looked at, as one row mixed from several.
    let left = leftmost.first;
    let mut line = vec![[0f32; 4]; rightmost.first + rightmost.shares.len() - left];
    for (out_row, row) in out.chunks_exact_mut(part.width as usize * 4).zip(&rows) {
        line.fill([0.0; 4]);
        for (y, share) in (row.first..).zip(&row.shares) {
            let start = (y * own_width as usize + left) * 4;
            let (pixels, _) = image.as_raw()[start..start + line.len() * 4].as_chunks::<4>();
            for (sum, pixel) in line.iter_mut().zip(pixels) {
                let alpha = f32::from(pixel[3]) / 255.0;
                for channel in 0..3 {
                    sum[channel] += f32::from(pixel[channel]) / 255.0 * alpha * share;
                }
                sum[3] += alpha * share;
            }
        }
        for (to, column) in out_row.as_chunks_mut::<4>().0.iter_mut().zip(&columns) {
            let mut mixed = [0f32; 4];
            for (pixel, share) in line[column.first - left..].iter().zip(&column.shares) {
                for channel in 0..4 {
                    mixed[channel] += pixel[channel] * share;
                }
            }
            let alpha = mixed[3].clamp(0.0, 1.0);
            if alpha <= 0.0 {
                continue;
            }
            for channel in 0..3 {
                let value = mixed[channel].clamp(0.0, 1.0) / alpha;
                to[channel] = (value.clamp(0.0, 1.0) * 255.0).round() as u8;
            }
            to[3] = (alpha * 255.0).round() as u8;
        }
    }
    out
}

/// The part of `image` at the size `scaled` outside which every pixel is clear. `None` when the
/// whole picture is.
pub fn visible_part(image: &RgbaImage, scaled: (u32, u32)) -> Option<Part> {
    let (left, top, width, height) = visible_bounds(image)?;
    // Each edge is as far out as the filter spreads a pixel, and one more for rounding.
    let span = |own: u32, scaled: u32, from: u32, length: u32| {
        let ratio = own as f32 / scaled as f32;
        let reach = FILTER_REACH * ratio.max(1.0);
        let start = ((from as f32 - reach) / ratio).floor() - 1.0;
        let end = ((from + length) as f32 + reach) / ratio;
        let start = (start.max(0.0) as u32).min(scaled - 1);
        let end = ((end.ceil() + 1.0) as u32).clamp(start + 1, scaled);
        (start, end - start)
    };
    let (x, width) = span(image.width(), scaled.0, left, width);
    let (y, height) = span(image.height(), scaled.1, top, height);
    Some(Part {
        x,
        y,
        width,
        height,
    })
}

/// The box around every pixel that is not fully clear: left, top, width, height.
pub fn visible_bounds(image: &RgbaImage) -> Option<(u32, u32, u32, u32)> {
    let (mut left, mut top, mut right, mut bottom) = (u32::MAX, u32::MAX, 0u32, 0u32);
    for (x, y, pixel) in image.enumerate_pixels() {
        if pixel[3] == 0 {
            continue;
        }
        left = left.min(x);
        top = top.min(y);
        right = right.max(x);
        bottom = bottom.max(y);
    }
    (left != u32::MAX).then(|| (left, top, right - left + 1, bottom - top + 1))
}

/// Gives every pixel the color `tint` and leaves its alpha: the picture becomes a shape in one
/// color. This is how a one-color symbol is colored, whatever color its file draws it in.
pub fn tint(image: &mut RgbaImage, tint: Rgb) {
    for pixel in image.pixels_mut() {
        if pixel[3] != 0 {
            pixel.0 = [tint.0[0], tint.0[1], tint.0[2], pixel[3]];
        }
    }
}

/// The most a hue is turned, in degrees each way: half the color wheel.
pub const MAX_HUE_TURN: f32 = 180.0;
/// Below this a turn, or a share of saturation or brightness, changes no pixel.
const NO_COLOR_CHANGE: f32 = 1e-6;

/// What is done to the colors of a template: a tint, then a turn of the hue, then more or less
/// saturation and brightness. The tint comes first so that the three numbers also work on a
/// white template, which has no color of its own until it is tinted.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BaseColor {
    /// Multiplied into the picture's colors. `None`: no tint.
    pub tint: Option<Rgb>,
    /// Degrees around the color wheel, -180 to 180.
    pub hue: f32,
    /// -1 to 1.
    pub saturation: f32,
    /// -1 to 1.
    pub brightness: f32,
}

impl BaseColor {
    /// True when the picture stays exactly as it is. White as a tint multiplies by one.
    pub fn is_identity(&self) -> bool {
        self.tint.is_none_or(|tint| tint == Rgb::WHITE)
            && self.hue.abs() < NO_COLOR_CHANGE
            && self.saturation.abs() < NO_COLOR_CHANGE
            && self.brightness.abs() < NO_COLOR_CHANGE
    }
}

/// Changes the colors of a picture and leaves its alpha.
///
/// The tint is the Multiply mode of Menu FX, which is also how the game tints a sprite. Hue,
/// saturation and brightness are the whole-picture change of Create Geode Buttons
/// ([`apply_hsv_delta`]): gray stays gray, and brightness goes toward white or toward black.
pub fn recolor(image: &mut RgbaImage, color: &BaseColor) {
    if color.is_identity() {
        return;
    }
    if let Some(tint) = color.tint.filter(|tint| *tint != Rgb::WHITE) {
        let tint = rgb_from_u8(tint.0);
        for pixel in image.pixels_mut() {
            if pixel[3] == 0 {
                continue;
            }
            let own = rgb_from_u8([pixel[0], pixel[1], pixel[2]]);
            let mixed = blend(BlendMode::Multiply, own, tint);
            for (channel, value) in pixel.0.iter_mut().zip(mixed) {
                *channel = (value.clamp(0.0, 1.0) * 255.0).round() as u8;
            }
        }
    }
    apply_hsv_delta(image, color.hue, color.saturation, color.brightness);
}

/// Multiplies the alpha of every pixel by `opacity`.
pub fn fade(image: &mut RgbaImage, opacity: f32) {
    let opacity = opacity.clamp(0.0, 1.0);
    for pixel in image.pixels_mut() {
        pixel[3] = (f32::from(pixel[3]) * opacity).round() as u8;
    }
}

/// Puts `top` over `base` with its corner at (`x`, `y`). What falls outside `base` is left out.
pub fn draw_over(base: &mut RgbaImage, top: &RgbaImage, x: i64, y: i64) {
    let (base_w, base_h) = (i64::from(base.width()), i64::from(base.height()));
    for (top_x, top_y, pixel) in top.enumerate_pixels() {
        let alpha = u32::from(pixel[3]);
        if alpha == 0 {
            continue;
        }
        let (at_x, at_y) = (x + i64::from(top_x), y + i64::from(top_y));
        if at_x < 0 || at_y < 0 || at_x >= base_w || at_y >= base_h {
            continue;
        }
        let under = base.get_pixel_mut(at_x as u32, at_y as u32);
        if alpha == 255 || under[3] == 0 {
            *under = *pixel;
            continue;
        }
        // "Over", on colors multiplied by their alpha.
        let under_alpha = u32::from(under[3]);
        let kept = under_alpha * (255 - alpha);
        let out_alpha = alpha * 255 + kept;
        for channel in 0..3 {
            let mixed = u32::from(pixel[channel]) * alpha * 255 + u32::from(under[channel]) * kept;
            under[channel] = ((mixed + out_alpha / 2) / out_alpha) as u8;
        }
        under[3] = ((out_alpha + 127) / 255) as u8;
    }
}

/// The layers one over another, the first at the bottom, as one picture: the canvas, and as much
/// more on each side as the layers draw outside it.
pub fn flatten(canvas: (u32, u32), layers: &[Layer]) -> (RgbaImage, Padding) {
    let (mut left, mut top) = (0i64, 0i64);
    let (mut right, mut bottom) = (i64::from(canvas.0), i64::from(canvas.1));
    for layer in layers {
        let Some((x, y, w, h)) = visible_bounds(&layer.image) else {
            continue;
        };
        let (x, y) = (
            i64::from(layer.x) + i64::from(x),
            i64::from(layer.y) + i64::from(y),
        );
        left = left.min(x);
        top = top.min(y);
        right = right.max(x + i64::from(w));
        bottom = bottom.max(y + i64::from(h));
    }
    let mut out = RgbaImage::new((right - left) as u32, (bottom - top) as u32);
    for layer in layers {
        draw_over(
            &mut out,
            &layer.image,
            i64::from(layer.x) - left,
            i64::from(layer.y) - top,
        );
    }
    let padding = Padding {
        left: (-left) as u32,
        top: (-top) as u32,
        right: (right - i64::from(canvas.0)) as u32,
        bottom: (bottom - i64::from(canvas.1)) as u32,
    };
    (out, padding)
}

/// The layers one over another as one layer that is just as large as what they draw. `None`
/// when nothing of them can be seen.
pub fn merged(layers: &[Layer]) -> Option<Layer> {
    let mut bounds: Option<(i64, i64, i64, i64)> = None;
    for layer in layers {
        let Some((x, y, w, h)) = visible_bounds(&layer.image) else {
            continue;
        };
        let left = i64::from(layer.x) + i64::from(x);
        let top = i64::from(layer.y) + i64::from(y);
        let (right, bottom) = (left + i64::from(w), top + i64::from(h));
        bounds = Some(match bounds {
            Some((l, t, r, b)) => (l.min(left), t.min(top), r.max(right), b.max(bottom)),
            None => (left, top, right, bottom),
        });
    }
    let (left, top, right, bottom) = bounds?;
    let mut image = RgbaImage::new((right - left) as u32, (bottom - top) as u32);
    for layer in layers {
        draw_over(
            &mut image,
            &layer.image,
            i64::from(layer.x) - left,
            i64::from(layer.y) - top,
        );
    }
    Some(Layer {
        image,
        x: left as i32,
        y: top as i32,
    })
}

/// `image` turned by `degrees` clockwise around its middle and mirrored, on a picture large
/// enough to hold it. The second and third value are how far the new picture's corner is left of
/// and above the old one's.
pub fn turned(
    image: &RgbaImage,
    degrees: f32,
    flip_x: bool,
    flip_y: bool,
) -> (RgbaImage, i32, i32) {
    if degrees == 0.0 && !flip_x && !flip_y {
        return (image.clone(), 0, 0);
    }
    let (width, height) = (image.width() as f32, image.height() as f32);
    let radians = degrees.to_radians();
    let (sin, cos) = (radians.sin().abs(), radians.cos().abs());
    let out_w = (width * cos + height * sin).ceil() as u32 + 2;
    let out_h = (width * sin + height * cos).ceil() as u32 + 2;
    let Some(mut out) = tiny_skia::Pixmap::new(out_w, out_h) else {
        return (image.clone(), 0, 0);
    };
    let Some(source) = pixmap_of(image) else {
        return (image.clone(), 0, 0);
    };
    let transform = tiny_skia::Transform::from_translate(-width / 2.0, -height / 2.0)
        .post_scale(
            if flip_x { -1.0 } else { 1.0 },
            if flip_y { -1.0 } else { 1.0 },
        )
        .post_rotate(degrees)
        .post_translate(out_w as f32 / 2.0, out_h as f32 / 2.0);
    let paint = tiny_skia::PixmapPaint {
        quality: tiny_skia::FilterQuality::Bicubic,
        ..tiny_skia::PixmapPaint::default()
    };
    out.draw_pixmap(0, 0, source.as_ref(), &paint, transform, None);
    let dx = ((out_w as f32 - width) / 2.0).round() as i32;
    let dy = ((out_h as f32 - height) / 2.0).round() as i32;
    (rgba_of(&out), dx, dy)
}

fn pixmap_of(image: &RgbaImage) -> Option<tiny_skia::Pixmap> {
    let mut pixmap = tiny_skia::Pixmap::new(image.width(), image.height())?;
    for (to, from) in pixmap.pixels_mut().iter_mut().zip(image.pixels()) {
        *to = tiny_skia::ColorU8::from_rgba(from[0], from[1], from[2], from[3]).premultiply();
    }
    Some(pixmap)
}

/// The picture of a pixmap with plain alpha.
pub fn rgba_of(pixmap: &tiny_skia::Pixmap) -> RgbaImage {
    let mut image = RgbaImage::new(pixmap.width(), pixmap.height());
    for (to, from) in image.pixels_mut().zip(pixmap.pixels()) {
        let color = from.demultiply();
        to.0 = [color.red(), color.green(), color.blue(), color.alpha()];
    }
    image
}

#[cfg(test)]
mod tests {
    use image::imageops::FilterType;
    use image::{Rgba, Rgba32FImage};

    use super::*;

    fn solid(width: u32, height: u32, color: [u8; 4]) -> RgbaImage {
        RgbaImage::from_pixel(width, height, Rgba(color))
    }

    #[test]
    fn scaling_does_not_darken_the_edge_of_a_shape() {
        // White on clear black: mixing the colors without their alpha would give gray edges.
        let mut image = solid(40, 40, [0, 0, 0, 0]);
        for y in 4..36 {
            for x in 4..36 {
                image.put_pixel(x, y, Rgba([255, 255, 255, 255]));
            }
        }
        let small = resize(&image, 10, 10);
        assert_eq!(small.dimensions(), (10, 10));
        let mut soft = 0;
        for pixel in small.pixels().filter(|pixel| pixel[3] > 8) {
            assert!(pixel[0] >= 250, "{pixel:?}");
            soft += usize::from(pixel[3] < 250);
        }
        assert!(
            soft > 0,
            "the edge is soft, so the check above saw half clear pixels"
        );
        assert_eq!(small.get_pixel(5, 5).0, [255, 255, 255, 255]);
        // The same size is the same picture.
        assert_eq!(resize(&image, 40, 40), image);
    }

    /// The whole picture through the filter of the `image` crate.
    fn scaled_whole(image: &RgbaImage, width: u32, height: u32) -> RgbaImage {
        let premultiplied = Rgba32FImage::from_fn(image.width(), image.height(), |x, y| {
            let pixel = image.get_pixel(x, y);
            let alpha = f32::from(pixel[3]) / 255.0;
            let channel = |value: u8| f32::from(value) / 255.0 * alpha;
            Rgba([
                channel(pixel[0]),
                channel(pixel[1]),
                channel(pixel[2]),
                alpha,
            ])
        });
        let scaled = image::imageops::resize(&premultiplied, width, height, FilterType::Lanczos3);
        RgbaImage::from_fn(width, height, |x, y| {
            let pixel = scaled.get_pixel(x, y);
            let alpha = pixel[3].clamp(0.0, 1.0);
            if alpha <= 0.0 {
                return Rgba([0; 4]);
            }
            let channel = |value: f32| ((value / alpha).clamp(0.0, 1.0) * 255.0).round() as u8;
            Rgba([
                channel(pixel[0]),
                channel(pixel[1]),
                channel(pixel[2]),
                (alpha * 255.0).round() as u8,
            ])
        })
    }

    #[test]
    fn a_part_of_a_scaled_picture_has_the_pixels_of_the_whole_one() {
        // Colors and alphas all over the range, in a box with clear pixels around it.
        let mut image = RgbaImage::new(61, 47);
        for y in 9..30 {
            for x in 14..50 {
                let value = (x * 37 + y * 101) % 256;
                let pixel = [value, (value * 7) % 256, 255 - value, (x * y * 13) % 256];
                image.put_pixel(x, y, Rgba(pixel.map(|channel| channel as u8)));
            }
        }
        for scaled in [
            (61, 47),
            (20, 15),
            (61, 90),
            (300, 47),
            (233, 181),
            (7, 400),
            (1, 1),
        ] {
            // At its own size a picture is left as it is.
            let whole = if scaled == image.dimensions() {
                image.clone()
            } else {
                scaled_whole(&image, scaled.0, scaled.1)
            };
            assert_eq!(resize(&image, scaled.0, scaled.1), whole, "{scaled:?}");
            let part = visible_part(&image, scaled).expect("something to see");
            let cut = image::imageops::crop_imm(&whole, part.x, part.y, part.width, part.height);
            assert_eq!(
                resize_part(&image, scaled, part),
                cut.to_image(),
                "{scaled:?} {part:?}"
            );
            // Nothing that can be seen is left out, and not much is made that cannot.
            let (x, y, width, height) = visible_bounds(&whole).expect("something to see");
            assert!(
                x >= part.x
                    && y >= part.y
                    && x + width <= part.x + part.width
                    && y + height <= part.y + part.height,
                "{scaled:?} {part:?}"
            );
        }
        let large = visible_part(&image, (6100, 4700)).expect("something to see");
        assert!(large.width <= 4300 && large.height <= 2800, "{large:?}");
        assert_eq!(visible_part(&RgbaImage::new(5, 5), (50, 50)), None);
    }

    #[test]
    fn a_half_clear_color_over_another_mixes_by_alpha() {
        let mut base = solid(2, 1, [0, 0, 255, 255]);
        draw_over(&mut base, &solid(1, 1, [255, 0, 0, 128]), 0, 0);
        assert_eq!(base.get_pixel(0, 0).0, [128, 0, 127, 255]);
        assert_eq!(base.get_pixel(1, 0).0, [0, 0, 255, 255]);

        // Over a clear pixel the top is kept as it is; over a half clear one both count.
        let mut clear = solid(1, 1, [9, 9, 9, 0]);
        draw_over(&mut clear, &solid(1, 1, [255, 0, 0, 128]), 0, 0);
        assert_eq!(clear.get_pixel(0, 0).0, [255, 0, 0, 128]);
        let mut half = solid(1, 1, [0, 0, 255, 128]);
        draw_over(&mut half, &solid(1, 1, [255, 0, 0, 128]), 0, 0);
        let mixed = half.get_pixel(0, 0).0;
        assert_eq!(mixed[3], 192);
        assert!(
            mixed[0] > mixed[2],
            "the top color counts for more: {mixed:?}"
        );

        // Outside the base nothing is drawn and nothing fails.
        let mut small = solid(2, 2, [0, 0, 0, 0]);
        draw_over(&mut small, &solid(4, 4, [1, 2, 3, 255]), -3, -3);
        assert_eq!(small.get_pixel(0, 0).0, [1, 2, 3, 255]);
        assert_eq!(small.get_pixel(1, 1).0, [0, 0, 0, 0]);
        draw_over(&mut small, &solid(4, 4, [1, 2, 3, 255]), 50, -50);
    }

    #[test]
    fn layers_are_flattened_onto_the_canvas_and_what_reaches_past_it_is_counted() {
        let inside = Layer {
            image: solid(4, 4, [255, 0, 0, 255]),
            x: 3,
            y: 3,
        };
        let (image, padding) = flatten((10, 10), std::slice::from_ref(&inside));
        assert_eq!(image.dimensions(), (10, 10));
        assert_eq!(padding, Padding::default());
        assert_eq!(image.get_pixel(3, 3).0, [255, 0, 0, 255]);
        assert_eq!(image.get_pixel(2, 2)[3], 0);

        // A shadow that reaches 3 pixels right and 5 down, and 2 to the left.
        let shadow = Layer {
            image: solid(15, 12, [0, 0, 0, 100]),
            x: -2,
            y: 3,
        };
        let (image, padding) = flatten((10, 10), &[shadow, inside]);
        assert_eq!(
            padding,
            Padding {
                left: 2,
                top: 0,
                right: 3,
                bottom: 5
            }
        );
        assert_eq!(image.dimensions(), (15, 15));
        assert_eq!(
            image.get_pixel(5, 3).0,
            [255, 0, 0, 255],
            "the later layer is on top"
        );
        assert_eq!(image.get_pixel(0, 3).0, [0, 0, 0, 100]);

        // Clear parts of a layer outside the canvas do not grow the picture.
        let mut mostly_clear = solid(30, 30, [0, 0, 0, 0]);
        mostly_clear.put_pixel(12, 12, Rgba([0, 255, 0, 255]));
        let (image, padding) = flatten(
            (10, 10),
            &[Layer {
                image: mostly_clear,
                x: -10,
                y: -10,
            }],
        );
        assert_eq!(
            (image.dimensions(), padding),
            ((10, 10), Padding::default())
        );
        assert_eq!(image.get_pixel(2, 2).0, [0, 255, 0, 255]);
        // No layers: an empty canvas.
        assert_eq!(flatten((3, 2), &[]).0.dimensions(), (3, 2));
    }

    #[test]
    fn a_tint_colors_the_shape_and_keeps_its_alpha() {
        let mut image = solid(2, 1, [10, 200, 30, 77]);
        image.put_pixel(1, 0, Rgba([5, 5, 5, 0]));
        tint(&mut image, Rgb([255, 77, 77]));
        assert_eq!(image.get_pixel(0, 0).0, [255, 77, 77, 77]);
        assert_eq!(image.get_pixel(1, 0)[3], 0);
        fade(&mut image, 0.5);
        assert_eq!(image.get_pixel(0, 0)[3], 39);
    }

    const NO_COLOR: BaseColor = BaseColor {
        tint: None,
        hue: 0.0,
        saturation: 0.0,
        brightness: 0.0,
    };

    #[test]
    fn a_picture_with_no_color_change_is_not_touched() {
        let mut image = solid(3, 1, [10, 200, 30, 77]);
        image.put_pixel(1, 0, Rgba([255, 255, 255, 255]));
        image.put_pixel(2, 0, Rgba([9, 8, 7, 0]));
        let before = image.clone();
        recolor(&mut image, &NO_COLOR);
        assert_eq!(image, before);
        // White multiplies by one.
        let white = BaseColor {
            tint: Some(Rgb::WHITE),
            ..NO_COLOR
        };
        assert!(white.is_identity());
        recolor(&mut image, &white);
        assert_eq!(image, before);
    }

    #[test]
    fn a_tint_multiplies_the_colors_of_a_picture() {
        // White, a gray, a green, black, and a clear pixel.
        let mut image = solid(5, 1, [255, 255, 255, 255]);
        image.put_pixel(1, 0, Rgba([128, 128, 128, 200]));
        image.put_pixel(2, 0, Rgba([0, 255, 0, 255]));
        image.put_pixel(3, 0, Rgba([0, 0, 0, 255]));
        image.put_pixel(4, 0, Rgba([50, 60, 70, 0]));
        let tinted = BaseColor {
            tint: Some(Rgb([255, 128, 0])),
            ..NO_COLOR
        };
        assert!(!tinted.is_identity());
        recolor(&mut image, &tinted);
        // White takes the color exactly; a gray is a darker shade of it, with its own alpha.
        assert_eq!(image.get_pixel(0, 0).0, [255, 128, 0, 255]);
        assert_eq!(image.get_pixel(1, 0).0, [128, 64, 0, 200]);
        // Green has no red and no blue to keep.
        assert_eq!(image.get_pixel(2, 0).0, [0, 128, 0, 255]);
        assert_eq!(image.get_pixel(3, 0).0, [0, 0, 0, 255]);
        // A clear pixel is left alone.
        assert_eq!(image.get_pixel(4, 0).0, [50, 60, 70, 0]);
    }

    #[test]
    fn hue_saturation_and_brightness_change_a_picture() {
        let red = || solid(1, 1, [255, 0, 0, 128]);
        let with = |change: BaseColor| {
            let mut image = red();
            recolor(&mut image, &change);
            image.get_pixel(0, 0).0
        };
        // A third of the wheel from red is green, and the other way is blue.
        assert_eq!(
            with(BaseColor {
                hue: 120.0,
                ..NO_COLOR
            }),
            [0, 255, 0, 128]
        );
        assert_eq!(
            with(BaseColor {
                hue: -120.0,
                ..NO_COLOR
            }),
            [0, 0, 255, 128]
        );
        assert_eq!(
            with(BaseColor {
                saturation: -1.0,
                ..NO_COLOR
            }),
            [255, 255, 255, 128]
        );
        assert_eq!(
            with(BaseColor {
                brightness: -1.0,
                ..NO_COLOR
            }),
            [0, 0, 0, 128]
        );
        assert_eq!(
            with(BaseColor {
                brightness: 1.0,
                ..NO_COLOR
            }),
            [255, 255, 255, 128]
        );

        // Gray has no hue to turn and takes on no color from more saturation.
        let mut gray = solid(1, 1, [128, 128, 128, 255]);
        recolor(
            &mut gray,
            &BaseColor {
                hue: 90.0,
                saturation: 1.0,
                ..NO_COLOR
            },
        );
        assert_eq!(gray.get_pixel(0, 0).0, [128, 128, 128, 255]);
    }

    #[test]
    fn the_tint_comes_before_the_hue() {
        // A white picture has no hue until it is tinted: red, then a third of the wheel.
        let mut image = solid(1, 1, [255, 255, 255, 255]);
        recolor(
            &mut image,
            &BaseColor {
                tint: Some(Rgb([255, 0, 0])),
                hue: 120.0,
                ..NO_COLOR
            },
        );
        assert_eq!(image.get_pixel(0, 0).0, [0, 255, 0, 255]);
    }

    #[test]
    fn a_picture_is_turned_and_mirrored_around_its_middle() {
        // Left half red, right half blue.
        let mut image = solid(20, 10, [255, 0, 0, 255]);
        for y in 0..10 {
            for x in 10..20 {
                image.put_pixel(x, y, Rgba([0, 0, 255, 255]));
            }
        }
        assert_eq!(turned(&image, 0.0, false, false).0, image);

        let (mirrored, dx, dy) = turned(&image, 0.0, true, false);
        let at = |picture: &RgbaImage, x: i32, y: i32, dx: i32, dy: i32| {
            picture.get_pixel((x + dx) as u32, (y + dy) as u32).0
        };
        assert_eq!(at(&mirrored, 3, 5, dx, dy), [0, 0, 255, 255]);
        assert_eq!(at(&mirrored, 16, 5, dx, dy), [255, 0, 0, 255]);

        // A quarter turn clockwise: the left end is now at the top.
        let (quarter, dx, dy) = turned(&image, 90.0, false, false);
        assert!(quarter.height() >= 20 && quarter.width() >= 10);
        // The old middle (10, 5) stays where it was; 7 pixels above it was the left end.
        assert_eq!(at(&quarter, 10, 5 - 7, dx, dy), [255, 0, 0, 255]);
        assert_eq!(at(&quarter, 10, 5 + 7, dx, dy), [0, 0, 255, 255]);
    }

    #[test]
    fn the_visible_bounds_leave_clear_edges_out() {
        let mut image = solid(10, 8, [0, 0, 0, 0]);
        assert_eq!(visible_bounds(&image), None);
        image.put_pixel(2, 3, Rgba([1, 1, 1, 1]));
        image.put_pixel(6, 5, Rgba([1, 1, 1, 255]));
        assert_eq!(visible_bounds(&image), Some((2, 3, 5, 3)));
    }

    #[test]
    fn a_box_is_scaled_inset_and_moved_around_its_middle() {
        let b = BoxF {
            x: 10.0,
            y: 20.0,
            w: 40.0,
            h: 20.0,
        };
        assert_eq!(b.center(), (30.0, 30.0));
        assert_eq!(
            b.scaled(0.5),
            BoxF {
                x: 20.0,
                y: 25.0,
                w: 20.0,
                h: 10.0
            }
        );
        assert_eq!(
            b.inset(0.25),
            BoxF {
                x: 20.0,
                y: 25.0,
                w: 20.0,
                h: 10.0
            }
        );
        assert_eq!(
            b.moved(1.0, -2.0),
            BoxF {
                x: 11.0,
                y: 18.0,
                w: 40.0,
                h: 20.0
            }
        );
    }
}
