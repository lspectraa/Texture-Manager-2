//! The patterns of Pattern Overlay, a pattern stroke and a bevel's Texture.
//!
//! Photoshop's own pattern libraries belong to Adobe, so each tile here is generated. All of
//! them are grey: a blend mode or a colour overlay tints them, and a bevel reads them as height.
//!
//! An image the user added is a tile too ([`PatternImage`]). It keeps its colours, and its
//! see-through parts let the icon show.

use std::fmt;
use std::sync::{Arc, Mutex, OnceLock};

use image::RgbaImage;

use super::blend::{hash01, Color};
use super::raster::floor_exact;
use super::style::{PatternFill, PatternKind};

/// A square tile of grey values in 0..1.
#[derive(Debug, Clone)]
pub struct PatternTile {
    pub size: usize,
    pub data: Vec<f32>,
}

const LIGHT: f32 = 0.82;
const DARK: f32 = 0.36;

fn tile(size: usize, value: impl Fn(usize, usize) -> f32) -> PatternTile {
    let mut data = Vec::with_capacity(size * size);
    for y in 0..size {
        for x in 0..size {
            data.push(value(x, y).clamp(0.0, 1.0));
        }
    }
    PatternTile { size, data }
}

fn build(kind: PatternKind) -> PatternTile {
    match kind {
        PatternKind::Checker => tile(16, |x, y| {
            if (x / 8 + y / 8) % 2 == 0 {
                LIGHT
            } else {
                DARK
            }
        }),
        PatternKind::Dots => tile(12, |x, y| {
            let (dx, dy) = (x as f32 - 5.5, y as f32 - 5.5);
            let distance = (dx * dx + dy * dy).sqrt();
            // A dot three pixels in radius with a soft rim.
            LIGHT - (LIGHT - DARK) * (3.5 - distance).clamp(0.0, 1.0)
        }),
        PatternKind::DiagonalStripes => tile(8, |x, y| if (x + y) % 8 < 4 { LIGHT } else { DARK }),
        PatternKind::HorizontalLines => tile(6, |_, y| if y < 2 { DARK } else { LIGHT }),
        PatternKind::VerticalLines => tile(6, |x, _| if x < 2 { DARK } else { LIGHT }),
        PatternKind::Grid => tile(16, |x, y| if x == 0 || y == 0 { DARK } else { LIGHT }),
        PatternKind::Bricks => tile(32, |x, y| {
            let row = y / 8;
            let mortar_row = y % 8 == 0;
            let shifted = if row % 2 == 0 { x } else { (x + 8) % 32 };
            if mortar_row || shifted % 16 == 0 {
                DARK
            } else {
                LIGHT
            }
        }),
        PatternKind::Weave => tile(16, |x, y| {
            // Strips that pass over and under each other, lit along their length.
            let over = (x / 8 + y / 8) % 2 == 0;
            let along = if over { x % 8 } else { y % 8 } as f32;
            let lift = 1.0 - (along - 3.5).abs() / 3.5;
            DARK + (LIGHT - DARK) * (0.1 + 0.9 * lift)
        }),
        PatternKind::Noise => tile(64, |x, y| hash01(x as u32, y as u32, 0x51ED_270B)),
        PatternKind::Custom => unreachable!("a custom pattern is an image, not a tile"),
    }
}

/// The tile of `kind`, built once. A custom pattern has none.
pub fn pattern_tile(kind: PatternKind) -> Option<&'static PatternTile> {
    static TILES: OnceLock<Vec<PatternTile>> = OnceLock::new();
    let tiles = TILES.get_or_init(|| PatternKind::ALL.iter().map(|&kind| build(kind)).collect());
    let index = PatternKind::ALL
        .iter()
        .position(|&candidate| candidate == kind)?;
    Some(&tiles[index])
}

/// How many smaller copies of one image are kept: a run draws at most three sheet qualities, and a
/// scale slider that is dragged asks for another one at every step.
const SMALLER_COPIES_KEPT: usize = 4;

/// The pixels of one tile of an image, row by row.
struct ImageTile {
    width: usize,
    height: usize,
    pixels: Vec<[u8; 4]>,
}

impl ImageTile {
    /// The pixel at `(x, y)` of the endless tiling, with its colour multiplied by its alpha.
    #[inline]
    fn texel(&self, x: i64, y: i64) -> [f32; 4] {
        let column = x.rem_euclid(self.width as i64) as usize;
        let row = y.rem_euclid(self.height as i64) as usize;
        let [r, g, b, a] = self.pixels[row * self.width + column];
        let alpha = f32::from(a) / 255.0;
        let premultiplied = |value: u8| f32::from(value) / 255.0 * alpha;
        [premultiplied(r), premultiplied(g), premultiplied(b), alpha]
    }

    /// This tile at `width` by `height`, which are not larger than its own: every new pixel is
    /// the mean of the area it stands for, so the detail of a tile that is drawn small does not
    /// flicker from one pixel to the next.
    fn reduced(&self, width: usize, height: usize) -> Self {
        let across = shares(self.width, width);
        let down = shares(self.height, height);
        let mut pixels = Vec::with_capacity(width * height);
        for rows in &down {
            for columns in &across {
                let mut sum = [0.0f32; 4];
                for &(row, tall) in rows {
                    for &(column, wide) in columns {
                        let texel = self.texel(column as i64, row as i64);
                        for (sum, value) in sum.iter_mut().zip(texel) {
                            *sum += value * wide * tall;
                        }
                    }
                }
                pixels.push(straight_bytes(sum));
            }
        }
        Self {
            width,
            height,
            pixels,
        }
    }
}

/// Which of `from` pixels each of `to` pixels covers, and how much each counts. The shares of one
/// pixel add up to 1.
fn shares(from: usize, to: usize) -> Vec<Vec<(usize, f32)>> {
    let step = from as f64 / to as f64;
    (0..to)
        .map(|index| {
            let start = index as f64 * step;
            let end = (start + step).min(from as f64);
            let covered = start as usize..(end.ceil() as usize).min(from);
            covered
                .map(|at| {
                    let overlap = end.min(at as f64 + 1.0) - start.max(at as f64);
                    (at, (overlap / step) as f32)
                })
                .collect()
        })
        .collect()
}

/// A premultiplied colour as the bytes of a picture.
fn straight_bytes(value: [f32; 4]) -> [u8; 4] {
    let alpha = value[3];
    let byte = |value: f32| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
    if alpha <= 0.0 {
        return [0; 4];
    }
    [
        byte(value[0] / alpha),
        byte(value[1] / alpha),
        byte(value[2] / alpha),
        byte(alpha),
    ]
}

struct PatternPixels {
    full: Arc<ImageTile>,
    /// The copies last drawn from, the latest first. They are made from `full` alone.
    smaller: Mutex<Vec<Arc<ImageTile>>>,
    opaque: bool,
}

/// An image the user added, as a tile to draw with. Cheap to clone: clones share the pixels.
#[derive(Clone)]
pub struct PatternImage(Arc<PatternPixels>);

impl PatternImage {
    /// `None` for an image without pixels.
    pub fn new(image: &RgbaImage) -> Option<Self> {
        let (width, height) = image.dimensions();
        if width == 0 || height == 0 {
            return None;
        }
        let pixels = image.as_raw().as_chunks::<4>().0.to_vec();
        let opaque = pixels.iter().all(|pixel| pixel[3] == 255);
        let full = ImageTile {
            width: width as usize,
            height: height as usize,
            pixels,
        };
        Some(Self(Arc::new(PatternPixels {
            full: Arc::new(full),
            smaller: Mutex::new(Vec::new()),
            opaque,
        })))
    }

    /// Bytes the pixels take in memory.
    pub fn bytes(&self) -> usize {
        std::mem::size_of_val(self.0.full.pixels.as_slice())
    }

    /// The tile to read when the pattern is drawn at `scale`: the image, or a copy as large as it
    /// is drawn when that is smaller.
    fn tile_for(&self, scale: f32) -> Arc<ImageTile> {
        let full = &self.0.full;
        if scale >= 1.0 {
            return Arc::clone(full);
        }
        let side = |length: usize| ((length as f32 * scale).round() as usize).clamp(1, length);
        let (width, height) = (side(full.width), side(full.height));
        if (width, height) == (full.width, full.height) {
            return Arc::clone(full);
        }
        // Made under the lock: every sprite of a run asks for the same copy at the same time.
        let mut smaller = self
            .0
            .smaller
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let known = smaller
            .iter()
            .position(|tile| (tile.width, tile.height) == (width, height));
        let at = known.unwrap_or_else(|| {
            smaller.truncate(SMALLER_COPIES_KEPT - 1);
            smaller.push(Arc::new(full.reduced(width, height)));
            smaller.len() - 1
        });
        smaller[..=at].rotate_right(1);
        Arc::clone(&smaller[0])
    }
}

impl fmt::Debug for PatternImage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "PatternImage({}x{})",
            self.0.full.width, self.0.full.height
        )
    }
}

impl PartialEq for PatternImage {
    fn eq(&self, other: &Self) -> bool {
        let (a, b) = (&self.0.full, &other.0.full);
        Arc::ptr_eq(&self.0, &other.0)
            || (a.width == b.width && a.height == b.height && a.pixels == b.pixels)
    }
}

impl Eq for PatternImage {}

/// An image laid over the canvas as a pattern.
pub struct ImageSampler {
    tile: Arc<ImageTile>,
    layout: Tiling,
    /// Pixels of `tile` for each pixel of the image, on either side.
    shrunk: (f32, f32),
    opaque: bool,
}

impl ImageSampler {
    fn new(image: &PatternImage, fill: &PatternFill, anchor: (f32, f32), pixel_scale: f32) -> Self {
        let layout = Tiling::new(fill, anchor, pixel_scale);
        let tile = image.tile_for(1.0 / layout.inverse_scale);
        let full = &image.0.full;
        Self {
            shrunk: (
                tile.width as f32 / full.width as f32,
                tile.height as f32 / full.height as f32,
            ),
            tile,
            layout,
            opaque: image.0.opaque,
        }
    }

    /// True when no pixel of the image lets the icon show.
    pub fn is_opaque(&self) -> bool {
        self.opaque
    }

    fn premultiplied(&self, px: f32, py: f32) -> [f32; 4] {
        let (x, y) = (px - self.layout.anchor.0, py - self.layout.anchor.1);
        if self.layout.exact {
            return self
                .tile
                .texel(floor_exact(x) as i64, floor_exact(y) as i64);
        }
        // From the middle of the pixel, so that a tile drawn at half its size is its smaller copy
        // as it is. Texel centres sit on the half; the four around the point are mixed.
        let (u, v) = self.layout.turned(x + 0.5, y + 0.5);
        let (fu, fv) = (u * self.shrunk.0 - 0.5, v * self.shrunk.1 - 0.5);
        let (x0, y0) = (floor_exact(fu), floor_exact(fv));
        let (ax, ay) = (fu - x0, fv - y0);
        let (x0, y0) = (x0 as i64, y0 as i64);
        let corners = [
            (self.tile.texel(x0, y0), (1.0 - ax) * (1.0 - ay)),
            (self.tile.texel(x0 + 1, y0), ax * (1.0 - ay)),
            (self.tile.texel(x0, y0 + 1), (1.0 - ax) * ay),
            (self.tile.texel(x0 + 1, y0 + 1), ax * ay),
        ];
        let mut sum = [0.0f32; 4];
        for (texel, share) in corners {
            for (sum, value) in sum.iter_mut().zip(texel) {
                *sum += value * share;
            }
        }
        sum
    }

    /// The colour of the image at pixel `(px, py)` and how much of the pixel it covers.
    #[inline]
    pub fn at(&self, px: f32, py: f32) -> (Color, f32) {
        let [r, g, b, alpha] = self.premultiplied(px, py);
        if alpha <= 0.0 {
            return ([0.0; 3], 0.0);
        }
        ([r / alpha, g / alpha, b / alpha], alpha)
    }

    /// The image read as a height, 0..1: how light it is there. Where it is see-through it has no
    /// say, so it counts as neither high nor low.
    pub fn height(&self, px: f32, py: f32) -> f32 {
        let [r, g, b, alpha] = self.premultiplied(px, py);
        0.3 * r + 0.59 * g + 0.11 * b + 0.5 * (1.0 - alpha)
    }
}

/// A pattern as it is read pixel by pixel.
pub enum Pattern {
    Drawn(PatternSampler),
    Image(ImageSampler),
    /// A custom pattern whose image was not found. It shows nothing.
    Missing,
}

impl Pattern {
    /// `anchor` is the pixel the tiling starts at. `pixel_scale` is the sheet quality's share of
    /// the full size, so a pattern covers the same part of an icon at every quality.
    pub fn new(fill: &PatternFill, anchor: (f32, f32), pixel_scale: f32) -> Self {
        match (pattern_tile(fill.pattern), &fill.image) {
            (Some(tile), _) => Pattern::Drawn(PatternSampler::new(
                tile,
                Tiling::new(fill, anchor, pixel_scale),
            )),
            (None, Some(image)) => {
                Pattern::Image(ImageSampler::new(image, fill, anchor, pixel_scale))
            }
            (None, None) => Pattern::Missing,
        }
    }

    /// The pattern read as a height, 0..1.
    pub fn height(&self, px: f32, py: f32) -> f32 {
        match self {
            Pattern::Drawn(sampler) => sampler.at(px, py),
            Pattern::Image(sampler) => sampler.height(px, py),
            Pattern::Missing => 0.0,
        }
    }
}

/// Where a tiling starts, how large it is and how it is turned.
#[derive(Debug, Clone)]
struct Tiling {
    anchor: (f32, f32),
    cos: f32,
    sin: f32,
    inverse_scale: f32,
    /// The pixels of the tile fall on those of the canvas: nothing has to be mixed.
    exact: bool,
}

impl Tiling {
    fn new(fill: &PatternFill, anchor: (f32, f32), pixel_scale: f32) -> Self {
        let scale = (f32::from(fill.scale) / 100.0 * pixel_scale).max(0.01);
        let radians = f32::from(fill.angle).to_radians();
        let anchor = (
            anchor.0 + f32::from(fill.offset_x) * pixel_scale,
            anchor.1 + f32::from(fill.offset_y) * pixel_scale,
        );
        let exact = fill.angle == 0 && (scale - 1.0).abs() < 1e-6;
        Self {
            anchor: if exact {
                ((anchor.0 + 0.5).floor(), (anchor.1 + 0.5).floor())
            } else {
                anchor
            },
            cos: radians.cos(),
            sin: radians.sin(),
            inverse_scale: 1.0 / scale,
            exact,
        }
    }

    /// The point `(x, y)` past the anchor, in pixels of the tile.
    #[inline]
    fn turned(&self, x: f32, y: f32) -> (f32, f32) {
        // A positive angle turns the tiling counterclockwise on screen, where rows run down.
        (
            (x * self.cos - y * self.sin) * self.inverse_scale,
            (x * self.sin + y * self.cos) * self.inverse_scale,
        )
    }
}

/// A grey tile laid over the canvas: scaled, turned and started at an anchor.
#[derive(Debug, Clone)]
pub struct PatternSampler {
    tile: &'static PatternTile,
    layout: Tiling,
}

impl PatternSampler {
    fn new(tile: &'static PatternTile, layout: Tiling) -> Self {
        Self { tile, layout }
    }

    fn texel(&self, x: i64, y: i64) -> f32 {
        let size = self.tile.size as i64;
        let (tx, ty) = (x.rem_euclid(size) as usize, y.rem_euclid(size) as usize);
        self.tile.data[ty * self.tile.size + tx]
    }

    /// Grey value (0..1) of the pattern at pixel `(px, py)`.
    #[inline]
    pub fn at(&self, px: f32, py: f32) -> f32 {
        let x = px - self.layout.anchor.0;
        let y = py - self.layout.anchor.1;
        if self.layout.exact {
            return self.texel(floor_exact(x) as i64, floor_exact(y) as i64);
        }
        let (u, v) = self.layout.turned(x, y);
        // Texel centres sit on the half; the four around the point are mixed.
        let (fu, fv) = (u - 0.5, v - 0.5);
        let (x0, y0) = (floor_exact(fu), floor_exact(fv));
        let (ax, ay) = (fu - x0, fv - y0);
        let (x0, y0) = (x0 as i64, y0 as i64);
        let top = self.texel(x0, y0) * (1.0 - ax) + self.texel(x0 + 1, y0) * ax;
        let bottom = self.texel(x0, y0 + 1) * (1.0 - ax) + self.texel(x0 + 1, y0 + 1) * ax;
        top * (1.0 - ay) + bottom * ay
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(pattern: PatternKind) -> PatternFill {
        PatternFill {
            pattern,
            ..PatternFill::default()
        }
    }

    fn sampler_of(fill: &PatternFill, anchor: (f32, f32), pixel_scale: f32) -> PatternSampler {
        match Pattern::new(fill, anchor, pixel_scale) {
            Pattern::Drawn(sampler) => sampler,
            _ => panic!("{:?} is not a tile", fill.pattern),
        }
    }

    /// `image` as the fill of a user's pattern.
    fn image_fill(image: &RgbaImage) -> PatternFill {
        PatternFill {
            image: PatternImage::new(image),
            ..fill(PatternKind::Custom)
        }
    }

    fn image_sampler(fill: &PatternFill, anchor: (f32, f32), pixel_scale: f32) -> ImageSampler {
        match Pattern::new(fill, anchor, pixel_scale) {
            Pattern::Image(sampler) => sampler,
            _ => panic!("not an image"),
        }
    }

    fn assert_near(found: (Color, f32), expected: ([u8; 3], u8), about: &str) {
        let (color, alpha) = found;
        assert!(
            (alpha - f32::from(expected.1) / 255.0).abs() < 0.01,
            "{about}: {found:?}"
        );
        for (value, wanted) in color.iter().zip(expected.0) {
            assert!(
                (value - f32::from(wanted) / 255.0).abs() < 0.01,
                "{about}: {found:?}"
            );
        }
    }

    #[test]
    fn an_image_repeats_in_its_own_colours_and_shape() {
        // Three by two, every pixel another colour, one see-through and one gone.
        let colors = [
            [255, 0, 0, 255],
            [0, 255, 0, 255],
            [0, 0, 255, 255],
            [255, 255, 0, 255],
            [0, 255, 255, 128],
            [90, 90, 90, 0],
        ];
        let image = RgbaImage::from_fn(3, 2, |x, y| image::Rgba(colors[(y * 3 + x) as usize]));
        let sampler = image_sampler(&image_fill(&image), (4.0, 1.0), 1.0);
        assert!(!sampler.is_opaque());
        for y in 0..7i32 {
            for x in 0..10i32 {
                let column = (x - 4).rem_euclid(3);
                let row = (y - 1).rem_euclid(2);
                let [r, g, b, a] = colors[(row * 3 + column) as usize];
                // What has no alpha has no colour either.
                let color = if a == 0 { [0, 0, 0] } else { [r, g, b] };
                let found = sampler.at(x as f32, y as f32);
                assert_near(found, (color, a), &format!("({x}, {y})"));
            }
        }
    }

    #[test]
    fn a_see_through_pixel_does_not_darken_the_colour_beside_it() {
        // Red beside nothing, drawn at double size: between the two there is less red, not a
        // darker one.
        let image = RgbaImage::from_fn(2, 1, |x, _| match x {
            0 => image::Rgba([255, 0, 0, 255]),
            _ => image::Rgba([0, 0, 0, 0]),
        });
        let mut doubled = image_fill(&image);
        doubled.scale = 200;
        let sampler = image_sampler(&doubled, (0.0, 0.0), 1.0);
        let (color, alpha) = sampler.at(1.0, 0.0);
        assert!(alpha > 0.5 && alpha < 0.9, "{alpha}");
        assert_eq!(color, [1.0, 0.0, 0.0]);
    }

    #[test]
    fn an_image_drawn_small_is_the_mean_of_what_it_covers() {
        // Stripes of one pixel: at a quarter of the size every pixel covers two black and two
        // white ones. Reading single pixels of the image would give black or white.
        let stripes = RgbaImage::from_fn(16, 8, |x, _| match x % 2 {
            0 => image::Rgba([0, 0, 0, 255]),
            _ => image::Rgba([255, 255, 255, 255]),
        });
        let mut small = image_fill(&stripes);
        small.scale = 25;
        let sampler = image_sampler(&small, (0.0, 0.0), 1.0);
        assert!(sampler.is_opaque());
        for x in 0..12 {
            assert_near(
                sampler.at(x as f32, 3.0),
                ([128; 3], 255),
                &format!("column {x}"),
            );
        }
        // The quality of the sheet makes it small in the same way.
        small.scale = 100;
        let low = image_sampler(&small, (0.0, 0.0), 0.25);
        assert_near(low.at(5.0, 1.0), ([128; 3], 255), "low quality");
    }

    #[test]
    fn a_smaller_copy_is_made_once_and_only_a_few_are_kept() {
        let image = RgbaImage::from_fn(64, 32, |x, y| image::Rgba([x as u8, y as u8, 9, 255]));
        let pattern = PatternImage::new(&image).expect("an image");
        let half = pattern.tile_for(0.5);
        assert_eq!((half.width, half.height), (32, 16));
        assert!(Arc::ptr_eq(&half, &pattern.tile_for(0.5)));
        for percent in 60..80 {
            pattern.tile_for(percent as f32 / 100.0);
        }
        assert_eq!(
            pattern.0.smaller.lock().expect("copies").len(),
            SMALLER_COPIES_KEPT
        );
        assert!(
            !Arc::ptr_eq(&half, &pattern.tile_for(0.5)),
            "the oldest made room"
        );
        // At full size and above there is nothing to copy.
        for scale in [1.0, 0.999, 4.0] {
            assert!(
                Arc::ptr_eq(&pattern.tile_for(scale), &pattern.0.full),
                "{scale}"
            );
        }
        // However small it is drawn, there is a pixel to read.
        let dot = pattern.tile_for(0.001);
        assert_eq!((dot.width, dot.height), (1, 1));
    }

    #[test]
    fn a_custom_pattern_without_its_image_is_no_other_pattern() {
        let gone = Pattern::new(&fill(PatternKind::Custom), (0.0, 0.0), 1.0);
        assert!(matches!(gone, Pattern::Missing));
        assert!(pattern_tile(PatternKind::Custom).is_none());
        assert!(PatternImage::new(&RgbaImage::new(0, 4)).is_none());
    }

    #[test]
    fn every_pattern_has_a_tile_with_light_and_dark_in_range() {
        for kind in PatternKind::ALL {
            let tile = pattern_tile(kind).expect("a tile");
            assert_eq!(tile.data.len(), tile.size * tile.size, "{kind:?}");
            let min = tile.data.iter().copied().fold(f32::MAX, f32::min);
            let max = tile.data.iter().copied().fold(f32::MIN, f32::max);
            assert!(min >= 0.0 && max <= 1.0, "{kind:?}");
            assert!(max - min > 0.3, "{kind:?} is flat");
        }
    }

    #[test]
    fn a_pattern_at_full_scale_repeats_exactly_from_its_anchor() {
        let sampler = sampler_of(&fill(PatternKind::Checker), (3.0, 5.0), 1.0);
        assert_eq!(sampler.at(3.0, 5.0), LIGHT);
        assert_eq!(sampler.at(10.0, 5.0), LIGHT);
        assert_eq!(sampler.at(11.0, 5.0), DARK);
        assert_eq!(sampler.at(11.0, 13.0), LIGHT);
        assert_eq!(sampler.at(3.0 + 16.0, 5.0 + 32.0), LIGHT);
        // Left of the anchor the tiling goes on.
        assert_eq!(sampler.at(2.0, 5.0), DARK);
    }

    #[test]
    fn scale_stretches_the_tile() {
        let mut doubled = fill(PatternKind::Checker);
        doubled.scale = 200;
        let sampler = sampler_of(&doubled, (0.0, 0.0), 1.0);
        assert!((sampler.at(8.0, 4.0) - LIGHT).abs() < 1e-5);
        assert!((sampler.at(24.0, 4.0) - DARK).abs() < 1e-5);
        // Half quality halves the pattern with the icon.
        let half_quality = sampler_of(&doubled, (0.0, 0.0), 0.5);
        assert_eq!(half_quality.at(4.0, 2.0), LIGHT);
        assert_eq!(half_quality.at(12.0, 2.0), DARK);
    }

    #[test]
    fn a_quarter_turn_swaps_the_lines() {
        let mut turned = fill(PatternKind::HorizontalLines);
        turned.angle = 90;
        let sampler = sampler_of(&turned, (0.0, 0.0), 1.0);
        // Horizontal lines turned by 90 degrees no longer change down a column.
        let column: Vec<f32> = (0..12).map(|y| sampler.at(20.5, y as f32 + 0.5)).collect();
        assert!(column
            .windows(2)
            .all(|pair| (pair[0] - pair[1]).abs() < 1e-4));
        let row: Vec<f32> = (0..12).map(|x| sampler.at(x as f32 + 0.5, 20.5)).collect();
        assert!(row.windows(2).any(|pair| (pair[0] - pair[1]).abs() > 0.2));
    }

    #[test]
    fn the_offset_moves_where_the_tiling_starts() {
        let mut moved = fill(PatternKind::Checker);
        moved.offset_x = 8;
        let sampler = sampler_of(&moved, (0.0, 0.0), 1.0);
        assert_eq!(sampler.at(8.0, 0.0), LIGHT);
        assert_eq!(sampler.at(0.0, 0.0), DARK);
    }
}
