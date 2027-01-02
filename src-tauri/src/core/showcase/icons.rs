//! Putting a player icon together from its layers, in any two colors.
//!
//! The game multiplies an icon's first layer by the player's first color and the second layer by
//! the second one. An icon is kept as what each color is multiplied by, so a new color needs no
//! new look into the pack: one pass over the kept pixels gives the same picture.

use std::collections::BTreeMap;

use image::RgbaImage;

use super::art::shrink_factor;
use super::compare::TRACE_ALPHA;
use super::names::{IconFrame, IconId, IconKind, IconLayer};
use super::options::IconColors;

/// Longest side an icon is put together at. The game's own are below 400 pixels.
const MAX_CANVAS: f32 = 640.0;
/// An icon that reaches further than this from its middle is broken.
const MAX_REACH: f32 = 4096.0;

/// Values per pixel: the colors that stay as they are, those multiplied by the first and by the
/// second color, and the alpha.
const BODY: usize = 10;
/// The same and the glow behind it: its color and alpha.
const WITH_GLOW: usize = BODY + 4;
const ALPHA: usize = 9;

/// Where a part of a robot or spider is drawn: how the Icon Editor poses it, in pixels of the
/// high graphics setting from the middle of the icon.
struct Placement {
    part: u8,
    x: f32,
    y: f32,
    /// Degrees, clockwise.
    turn: f32,
    flipped: bool,
    /// Legs on the far side are darker.
    light: f32,
}

const fn near(part: u8, x: f32, y: f32, turn: f32) -> Placement {
    Placement {
        part,
        x,
        y,
        turn,
        flipped: false,
        light: 1.0,
    }
}

const fn far(part: u8, x: f32, y: f32, turn: f32, light: f32) -> Placement {
    Placement {
        part,
        x,
        y,
        turn,
        flipped: false,
        light,
    }
}

/// Back to front. 1 is the head, 2 the upper leg, 3 the lower leg and 4 the foot.
static ROBOT: [Placement; 7] = [
    far(3, -36.0, -15.0, -30.0, 0.67),
    far(4, -20.0, 0.0, 0.0, 0.67),
    near(3, -25.0, -15.0, -45.0),
    near(4, 0.0, 0.0, 0.0),
    far(2, -36.0, -38.0, 58.0, 0.67),
    near(1, -9.0, -64.0, -2.0),
    near(2, -31.0, -34.0, 43.0),
];

/// 1 is the head, 2 a front leg, 3 the back leg and 4 what joins them.
static SPIDER: [Placement; 6] = [
    near(4, -18.0, 0.0, 0.0),
    Placement {
        flipped: true,
        ..far(2, 53.0, 21.0, -3.0, 0.5)
    },
    far(2, 19.0, 21.0, 3.0, 0.5),
    near(1, 0.0, -18.0, 0.0),
    near(3, -53.0, 23.0, 39.0),
    near(2, -12.0, 21.0, 0.0),
];

static WHOLE: [Placement; 1] = [near(0, 0.0, 0.0, 0.0)];

fn pose(kind: IconKind) -> &'static [Placement] {
    match kind {
        IconKind::Robot => &ROBOT,
        IconKind::Spider => &SPIDER,
        _ => &WHOLE,
    }
}

/// An icon, ready to be drawn in any colors.
#[derive(Debug, Clone)]
pub struct IconArt {
    pub id: IconId,
    /// Only its glow differs from the game's, so it is no change while the glow is not shown.
    pub only_glow: bool,
    /// Its longer side in the game, in pixels of the high graphics setting.
    pub side: f32,
    width: u32,
    height: u32,
    channels: usize,
    planes: Vec<u8>,
}

/// The layers of one icon, each with its middle on the middle of the icon or of its part.
pub type Layers = BTreeMap<(u8, IconLayer), RgbaImage>;

impl IconArt {
    /// `scale`: pixels of the layers per pixel of the high graphics setting, at most 1.
    /// `None` when there is nothing to see, or the layers are far too large.
    pub fn new(
        id: IconId,
        layers: &Layers,
        scale: f32,
        max_side: u32,
        max_area: u32,
        only_glow: bool,
    ) -> Option<Self> {
        let placements = pose(id.kind);
        let sheets = || {
            placements.iter().flat_map(|place| {
                layers
                    .range((place.part, IconLayer::Glow)..=(place.part, IconLayer::Extra))
                    .map(move |((_, layer), image)| (place, *layer, image))
            })
        };
        // Everything is drawn around the middle, so half a canvas is how far the furthest reaches.
        let reach = sheets()
            .map(|(place, _, image)| {
                let (x, y) = (place.x.abs() * scale, place.y.abs() * scale);
                let (w, h) = (image.width() as f32 / 2.0, image.height() as f32 / 2.0);
                if place.turn == 0.0 {
                    (x + w).max(y + h)
                } else {
                    x.max(y) + w.hypot(h)
                }
            })
            .fold(0.0f32, f32::max);
        if reach < 0.5 || reach > MAX_REACH {
            return None;
        }
        let shrink = (MAX_CANVAS / (reach * 2.0)).min(1.0);
        let side = (reach * shrink).ceil() as u32 * 2 + 2;
        let has_glow = layers.keys().any(|(_, layer)| *layer == IconLayer::Glow);
        let channels = if has_glow { WITH_GLOW } else { BODY };
        let mut canvas = Canvas {
            side,
            channels,
            values: vec![0.0; (side * side) as usize * channels],
        };
        for (place, layer, image) in sheets() {
            canvas.draw(place, layer, image, scale, shrink);
        }
        let (planes, width, height, factor) = canvas.finish(max_side, max_area)?;
        Some(Self {
            id,
            only_glow,
            side: width.max(height) as f32 / (factor * shrink * scale),
            width,
            height,
            channels,
            planes,
        })
    }

    /// The icon in the player's colors.
    pub fn drawn(&self, colors: &IconColors) -> RgbaImage {
        let first = colors.primary.0.map(u32::from);
        let second = colors.secondary.0.map(u32::from);
        let glow = colors.glow && self.channels == WITH_GLOW;
        let mut out = RgbaImage::new(self.width, self.height);
        for (pixel, values) in out
            .pixels_mut()
            .zip(self.planes.chunks_exact(self.channels))
        {
            let alpha = u32::from(values[ALPHA]);
            let clear = 255 - alpha;
            let glow_alpha = if glow { u32::from(values[13]) } else { 0 };
            // Alpha times 255, to lose nothing before the last division.
            let out_alpha = alpha * 255 + glow_alpha * clear;
            if out_alpha == 0 {
                continue;
            }
            for channel in 0..3 {
                let mut color = u32::from(values[channel]) * 255
                    + u32::from(values[3 + channel]) * first[channel]
                    + u32::from(values[6 + channel]) * second[channel];
                if glow {
                    color += u32::from(values[10 + channel]) * second[channel] * clear / 255;
                }
                pixel[channel] = ((color * 255 + out_alpha / 2) / out_alpha).min(255) as u8;
            }
            pixel[3] = ((out_alpha + 127) / 255).min(255) as u8;
        }
        out
    }

    #[cfg(test)]
    pub fn dimensions(&self) -> (u32, u32) {
        (self.width, self.height)
    }
}

/// An icon while it is put together, with colors multiplied by their alpha.
struct Canvas {
    side: u32,
    channels: usize,
    values: Vec<f32>,
}

impl Canvas {
    fn draw(
        &mut self,
        place: &Placement,
        layer: IconLayer,
        image: &RgbaImage,
        scale: f32,
        shrink: f32,
    ) {
        let side = self.side as f32;
        let (width, height) = (image.width() as f32, image.height() as f32);
        let mut middle = (
            side / 2.0 + place.x * scale * shrink,
            side / 2.0 + place.y * scale * shrink,
        );
        let upright = place.turn == 0.0 && shrink == 1.0;
        if upright {
            // On whole pixels, so the layer is copied and not smoothed.
            let whole = |at: f32, length: f32| (at - length / 2.0).round() + length / 2.0;
            middle = (whole(middle.0, width), whole(middle.1, height));
        }
        let (sin, cos) = place.turn.to_radians().sin_cos();
        let (half_w, half_h) = (width / 2.0 * shrink, height / 2.0 * shrink);
        let reach_x = half_w * cos.abs() + half_h * sin.abs() + 1.0;
        let reach_y = half_w * sin.abs() + half_h * cos.abs() + 1.0;
        let range = |at: f32, reach: f32| {
            let from = (at - reach).floor().clamp(0.0, side) as u32;
            let to = (at + reach).ceil().clamp(0.0, side) as u32;
            from..to
        };
        for y in range(middle.1, reach_y) {
            for x in range(middle.0, reach_x) {
                let (dx, dy) = (x as f32 + 0.5 - middle.0, y as f32 + 0.5 - middle.1);
                let mut from_x = (dx * cos + dy * sin) / shrink;
                let from_y = (dy * cos - dx * sin) / shrink;
                if place.flipped {
                    from_x = -from_x;
                }
                let color = sample(image, from_x + width / 2.0, from_y + height / 2.0);
                if color[3] > 0.0 {
                    let at = (y * self.side + x) as usize * self.channels;
                    cover(
                        &mut self.values[at..at + self.channels],
                        layer,
                        color,
                        place.light,
                    );
                }
            }
        }
    }

    /// The part that can be seen, made smaller where it has to be: the planes, their size and how
    /// much smaller they are.
    fn finish(self, max_side: u32, max_area: u32) -> Option<(Vec<u8>, u32, u32, f32)> {
        const SEEN: f32 = 3.5 / 255.0;
        const TRACE: f32 = TRACE_ALPHA as f32 / 255.0;
        let side = self.side as usize;
        let (mut left, mut top, mut right, mut bottom) = (side, side, 0, 0);
        let mut strongest = 0.0f32;
        for (at, values) in self.values.chunks_exact(self.channels).enumerate() {
            let seen = values[ALPHA].max(values.get(13).copied().unwrap_or(0.0));
            strongest = strongest.max(seen);
            if seen > SEEN {
                let (x, y) = (at % side, at / side);
                left = left.min(x);
                right = right.max(x + 1);
                top = top.min(y);
                bottom = bottom.max(y + 1);
            }
        }
        if left >= right || strongest <= TRACE {
            return None;
        }
        let (width, height) = (right - left, bottom - top);
        let factor = shrink_factor(width as u32, height as u32, max_side, max_area);
        let length = |own: usize| ((own as f32 * factor).round() as usize).max(1);
        let (out_width, out_height) = (length(width), length(height));
        let rows = shares(height, out_height);
        let columns = shares(width, out_width);
        let mut planes = Vec::with_capacity(out_width * out_height * self.channels);
        let mut mixed = vec![0.0f32; self.channels];
        for row in &rows {
            for column in &columns {
                mixed.fill(0.0);
                for (y, share_y) in row {
                    for (x, share_x) in column {
                        let at = ((top + y) * side + left + x) * self.channels;
                        let share = share_x * share_y;
                        for (sum, value) in mixed.iter_mut().zip(&self.values[at..]) {
                            *sum += value * share;
                        }
                    }
                }
                planes.extend(
                    mixed
                        .iter()
                        .map(|value| (value.clamp(0.0, 1.0) * 255.0).round() as u8),
                );
            }
        }
        Some((planes, out_width as u32, out_height as u32, factor))
    }
}

/// For each of `to` pixels, the ones of `from` it covers and how much each counts.
fn shares(from: usize, to: usize) -> Vec<Vec<(usize, f32)>> {
    let step = from as f32 / to as f32;
    (0..to)
        .map(|index| {
            let (start, end) = (index as f32 * step, (index + 1) as f32 * step);
            let first = (start.floor() as usize).min(from - 1);
            let last = (end.ceil() as usize).clamp(first + 1, from);
            (first..last)
                .map(|at| {
                    let covered = (end.min((at + 1) as f32) - start.max(at as f32)).max(0.0);
                    (at, covered / step)
                })
                .collect()
        })
        .collect()
}

/// The color at a point between pixels, multiplied by its alpha.
fn sample(image: &RgbaImage, x: f32, y: f32) -> [f32; 4] {
    let (x, y) = (x - 0.5, y - 0.5);
    let (left, top) = (x.floor(), y.floor());
    let (part_x, part_y) = (x - left, y - top);
    let mut out = [0.0; 4];
    for (dx, dy, share) in [
        (0, 0, (1.0 - part_x) * (1.0 - part_y)),
        (1, 0, part_x * (1.0 - part_y)),
        (0, 1, (1.0 - part_x) * part_y),
        (1, 1, part_x * part_y),
    ] {
        let (at_x, at_y) = (left as i64 + dx, top as i64 + dy);
        if share <= 0.0
            || at_x < 0
            || at_y < 0
            || at_x >= i64::from(image.width())
            || at_y >= i64::from(image.height())
        {
            continue;
        }
        let pixel = image.get_pixel(at_x as u32, at_y as u32);
        let alpha = f32::from(pixel[3]) / 255.0 * share;
        for channel in 0..3 {
            out[channel] += f32::from(pixel[channel]) / 255.0 * alpha;
        }
        out[3] += alpha;
    }
    out
}

/// Puts a color of `layer` over what a pixel has.
fn cover(values: &mut [f32], layer: IconLayer, color: [f32; 4], light: f32) {
    let kept = 1.0 - color[3];
    let (own, at) = match layer {
        // The glow of every part is behind all of the icon.
        IconLayer::Glow => (&mut values[BODY..], 0),
        IconLayer::Primary => (&mut values[..BODY], 3),
        IconLayer::Secondary => (&mut values[..BODY], 6),
        IconLayer::Capsule | IconLayer::Extra => (&mut values[..BODY], 0),
    };
    for value in own.iter_mut() {
        *value *= kept;
    }
    for channel in 0..3 {
        own[at + channel] += color[channel] * light;
    }
    if let Some(alpha) = own.last_mut() {
        *alpha += color[3];
    }
}

/// The layers of an icon that are drawn: a frame of a part its type does not have is not.
pub fn is_drawn(frame: &IconFrame) -> bool {
    pose(frame.icon.kind)
        .iter()
        .any(|place| place.part == frame.part)
}

#[cfg(test)]
mod unit {
    use image::Rgba;

    use super::*;
    use crate::core::menu_maker::Rgb;

    const WHITE: [u8; 4] = [255; 4];

    fn block(width: u32, height: u32, color: [u8; 4]) -> RgbaImage {
        RgbaImage::from_pixel(width, height, Rgba(color))
    }

    fn colors(glow: bool) -> IconColors {
        IconColors {
            primary: Rgb([200, 100, 0]),
            secondary: Rgb([0, 50, 250]),
            glow,
        }
    }

    fn cube(layers: &Layers) -> IconArt {
        let id = IconId {
            kind: IconKind::Cube,
            number: 1,
        };
        IconArt::new(id, layers, 1.0, 512, u32::MAX, false).expect("icon")
    }

    #[test]
    fn each_layer_gets_its_color_and_its_place() {
        let layers = Layers::from([
            ((0, IconLayer::Glow), block(50, 50, WHITE)),
            ((0, IconLayer::Secondary), block(40, 40, WHITE)),
            ((0, IconLayer::Primary), block(20, 20, [128, 128, 128, 255])),
            ((0, IconLayer::Extra), block(4, 4, [9, 99, 199, 255])),
        ]);
        let icon = cube(&layers);
        assert_eq!(icon.dimensions(), (50, 50));
        let image = icon.drawn(&colors(true));
        assert_eq!(image.get_pixel(25, 25).0, [9, 99, 199, 255]);
        assert_eq!(image.get_pixel(17, 25).0, [100, 50, 0, 255]);
        assert_eq!(image.get_pixel(7, 25).0, [0, 50, 250, 255]);
        // The glow is behind, in the second color.
        assert_eq!(image.get_pixel(1, 25).0, [0, 50, 250, 255]);
        let image = icon.drawn(&colors(false));
        assert_eq!(image.get_pixel(1, 25)[3], 0);
        assert_eq!(image.get_pixel(7, 25).0, [0, 50, 250, 255]);
    }

    #[test]
    fn a_half_clear_layer_mixes_with_the_one_below() {
        let layers = Layers::from([
            ((0, IconLayer::Secondary), block(10, 10, WHITE)),
            ((0, IconLayer::Primary), block(10, 10, [255, 255, 255, 128])),
        ]);
        let image = cube(&layers).drawn(&colors(false));
        let pixel = image.get_pixel(5, 5).0;
        for (own, expected) in pixel.iter().zip([100u8, 75, 124, 255]) {
            assert!(own.abs_diff(expected) <= 1, "{pixel:?}");
        }
        // Over nothing, its color is not darkened.
        let alone = Layers::from([((0, IconLayer::Primary), block(10, 10, [255, 255, 255, 128]))]);
        let pixel = cube(&alone).drawn(&colors(false)).get_pixel(5, 5).0;
        assert!(
            pixel[0].abs_diff(200) <= 1 && pixel[3].abs_diff(128) <= 1,
            "{pixel:?}"
        );
    }

    #[test]
    fn a_robot_is_posed_from_its_parts() {
        let id = IconId {
            kind: IconKind::Robot,
            number: 3,
        };
        let layers: Layers = (1..=4)
            .map(|part| ((part, IconLayer::Primary), block(40, 20, WHITE)))
            .collect();
        let icon = IconArt::new(id, &layers, 1.0, 512, u32::MAX, false).expect("robot");
        let (width, height) = icon.dimensions();
        // From the lower leg to the foot, and from the head down to it.
        assert!((60..90).contains(&width), "{width}");
        assert!((80..100).contains(&height), "{height}");
        // Half the pixels from a lower quality sheet: the same pose at half the size.
        let small: Layers = (1..=4)
            .map(|part| ((part, IconLayer::Primary), block(20, 10, WHITE)))
            .collect();
        let half = IconArt::new(id, &small, 0.5, 512, u32::MAX, false).expect("robot");
        let (half_width, half_height) = half.dimensions();
        assert!(half_width.abs_diff(width / 2) <= 2 && half_height.abs_diff(height / 2) <= 2);
    }

    #[test]
    fn an_icon_is_kept_within_its_limits() {
        let id = IconId {
            kind: IconKind::Ship,
            number: 1,
        };
        let big = Layers::from([((0, IconLayer::Primary), block(1500, 300, WHITE))]);
        let icon = IconArt::new(id, &big, 1.0, 200, u32::MAX, false).expect("icon");
        let (width, height) = icon.dimensions();
        assert_eq!(width, 200);
        assert!(height.abs_diff(40) <= 1, "{height}");
        let icon = IconArt::new(id, &big, 1.0, 512, 4000, false).expect("icon");
        let (width, height) = icon.dimensions();
        assert!(width * height <= 4300, "{width} x {height}");

        let far = Layers::from([((0, IconLayer::Primary), RgbaImage::new(9000, 1))]);
        assert!(IconArt::new(id, &far, 1.0, 200, 4000, false).is_none());
        let clear = Layers::from([((0, IconLayer::Primary), RgbaImage::new(30, 30))]);
        assert!(IconArt::new(id, &clear, 1.0, 200, 4000, false).is_none());
        assert!(IconArt::new(id, &Layers::new(), 1.0, 200, 4000, false).is_none());
    }

    #[test]
    fn only_parts_of_the_type_are_drawn() {
        let frame = |kind, part| IconFrame {
            icon: IconId { kind, number: 1 },
            part,
            layer: IconLayer::Primary,
        };
        assert!(is_drawn(&frame(IconKind::Cube, 0)));
        assert!(is_drawn(&frame(IconKind::Spider, 4)));
        assert!(!is_drawn(&frame(IconKind::Robot, 0)));
    }
}
