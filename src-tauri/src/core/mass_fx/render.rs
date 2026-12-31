//! Draws a layer style: every effect of the Layer Style dialog, composited as Photoshop does.
//!
//! A pixel the icon covers only partly is treated as two parts. The part beside the icon shows
//! the effects that lie behind it (drop shadow, outer glow, the outside of a stroke or bevel).
//! The part under the icon shows the icon with the effects that lie on it. That is what lets a
//! shadow stop exactly at an antialiased edge instead of shining through it.
//!
//! From the bottom up the order is fixed: Drop Shadow, Outer Glow, the outside of Bevel & Emboss,
//! the icon, Pattern Overlay, Gradient Overlay, Color Overlay, Satin, Inner Glow, Inner Shadow,
//! Bevel & Emboss, Stroke. Several effects of one kind stack with the first of the list on top.

use std::borrow::Cow;
use std::cell::OnceCell;
use std::rc::Rc;

use image::RgbaImage;

use super::blend::{composite_at, hash01, lerp_premul, rgb_from_u8, Color, Premul};
use super::contour::ContourCurve;
use super::gradient::{dithered, GradientLayout, GradientRamp, PixelBox};
use super::memory::DRAWING_MEMORY;
use super::pattern::Pattern;
use super::raster::{
    band, blur_width, choked, grown, inside_distance, outside_distance, signed_distance, tent_blur,
    tent_blurred, Plane,
};
use super::style::{
    BevelDirection, BevelEmbossEffect, BevelStyle, BevelTechnique, BlendMode, Effect, GlowEffect,
    GlowFill, GlowSource, GlowTechnique, GradientFill, GradientStyle, MassFxStyle, PatternFill,
    SatinEffect, ShadowEffect, StrokeEffect, StrokeFillType, StrokePosition,
};
use crate::core::image_alpha::occupied_bounds;

/// How a style is drawn on one sprite.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RenderOptions {
    /// The sheet quality's share of full size: 1 for UHD, 0.5 for HD, 0.25 for low. Every pixel
    /// value of the style is multiplied by it.
    pub pixel_scale: f32,
    /// Pixel art: strokes are drawn without antialiasing.
    pub hard_edges: bool,
}

impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            pixel_scale: 1.0,
            hard_edges: false,
        }
    }
}

impl RenderOptions {
    /// A pixel value of the style, in pixels of the sheet.
    fn px(self, value: u16) -> f32 {
        let scaled = f32::from(value) * self.pixel_scale;
        if self.hard_edges && value > 0 {
            // Pixel art has no part pixels: a size is a whole number of them, and at least one.
            scaled.round().max(1.0)
        } else {
            scaled
        }
    }
}

/// How many pixels a frame grows by on each side.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Padding {
    pub left: u32,
    pub top: u32,
    pub right: u32,
    pub bottom: u32,
}

impl Padding {
    pub fn even(by: u32) -> Self {
        Self {
            left: by,
            top: by,
            right: by,
            bottom: by,
        }
    }

    /// The larger of the two on every side.
    fn max(self, other: Self) -> Self {
        Self {
            left: self.left.max(other.left),
            top: self.top.max(other.top),
            right: self.right.max(other.right),
            bottom: self.bottom.max(other.bottom),
        }
    }

    pub fn times(self, factor: u32) -> Self {
        Self {
            left: self.left * factor,
            top: self.top * factor,
            right: self.right * factor,
            bottom: self.bottom * factor,
        }
    }

    /// Pixels of a frame of `width` by `height` once it has grown.
    pub fn grown_pixels(self, width: u32, height: u32) -> u64 {
        let across = u64::from(width) + u64::from(self.left) + u64::from(self.right);
        let down = u64::from(height) + u64::from(self.top) + u64::from(self.bottom);
        across * down
    }
}

/// A sprite with a style on it, and how much larger than the sprite it is. The growth differs from
/// side to side, so whoever places the picture has to take it into account.
#[derive(Debug, Clone, PartialEq)]
pub struct Styled {
    pub image: RgbaImage,
    pub padding: Padding,
}

impl Styled {
    fn unchanged(sprite: &RgbaImage) -> Self {
        Self {
            image: sprite.clone(),
            padding: Padding::default(),
        }
    }
}

/// A slope of the texture's full grey range over one pixel, at a Depth of 100 percent.
const TEXTURE_SLOPE: f32 = 4.0;
/// How close to a stroke's limit a pixel centre counts as on it when edges are hard: distances
/// are sums of square roots, and a centre that lies exactly on the limit must not flicker.
const HARD_EDGE_SLACK: f32 = 1e-3;
/// A gradient glow fades out below this strength instead of ending on a hard rim.
const GRADIENT_GLOW_FADE: f32 = 24.0 / 255.0;

/// The picture a layer is composited onto: premultiplied colour and alpha.
#[derive(Debug, Clone)]
pub struct Canvas {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<Premul>,
    /// Where the top left pixel lies on the grid the grain of Noise, Jitter, Dither and Dissolve
    /// is read from. It keeps the grain in its place on the icon however far the canvas reaches.
    pub grain_origin: (u32, u32),
}

impl Canvas {
    pub fn transparent(width: usize, height: usize) -> Self {
        Self {
            width,
            height,
            pixels: vec![[0.0; 4]; width * height],
            grain_origin: (0, 0),
        }
    }

    /// An opaque backdrop of one colour, to draw a layer over.
    #[cfg(test)]
    pub fn filled(width: usize, height: usize, color: Color) -> Self {
        Self {
            width,
            height,
            pixels: vec![[color[0], color[1], color[2], 1.0]; width * height],
            grain_origin: (0, 0),
        }
    }

    pub fn to_image(&self) -> RgbaImage {
        // Every byte starts at zero, which is what a pixel without alpha is.
        let mut image = RgbaImage::new(self.width as u32, self.height as u32);
        let bytes: &mut [u8] = &mut image;
        for (pixel, out) in self.pixels.iter().zip(bytes.as_chunks_mut::<4>().0) {
            let alpha = pixel[3].clamp(0.0, 1.0);
            let byte = nearest_byte(alpha * 255.0);
            if byte == 0 {
                continue;
            }
            // An opaque pixel divides by one, which changes nothing: it is not divided at all.
            let inverse = if alpha == 1.0 { 1.0 } else { 1.0 / alpha };
            let channel = |value: f32| nearest_byte((value * inverse).clamp(0.0, 1.0) * 255.0);
            *out = [
                channel(pixel[0]),
                channel(pixel[1]),
                channel(pixel[2]),
                byte,
            ];
        }
        image
    }
}

/// `value` (255 at most) as the nearest byte, a half rounded up: `value.round() as u8`, which
/// calls into the maths library and then converts with care, for every channel of every pixel.
///
/// Adding [`WHOLE_FROM`] leaves a whole number, the nearest one, and its low bits are that
/// number. A half goes to the even number there, so one that went down is put up again.
#[inline]
fn nearest_byte(value: f32) -> u8 {
    /// From here on an `f32` has no fraction.
    const WHOLE_FROM: f32 = 8_388_608.0;
    debug_assert!(value.is_nan() || value <= 255.0);
    let shifted = value + WHOLE_FROM;
    let nearest = shifted.to_bits() & 0x1FF;
    // Exact: the two are at most a half apart.
    let rest = value - (shifted - WHOLE_FROM);
    let byte = (nearest + u32::from(rest == 0.5)) as u8;
    // Nothing, less than nothing and not a number are all 0.
    if value > 0.0 {
        byte
    } else {
        0
    }
}

/// `byte / 255` for every byte, so that reading a sprite does not divide four times per pixel.
static UNIT_OF_BYTE: [f32; 256] = {
    let mut table = [0.0f32; 256];
    let mut byte = 0;
    while byte < 256 {
        table[byte] = byte as f32 / 255.0;
        byte += 1;
    }
    table
};

/// A layer on the grid of the canvas it is composited onto.
#[derive(Debug, Clone)]
pub struct Layer {
    pub color: Vec<Color>,
    pub alpha: Plane,
    /// The box around the layer's own pixels.
    pub bounds: PixelBox,
    /// The box of the document; for a sprite, its frame.
    pub frame: PixelBox,
}

/// The colour of a pass. Two passes can share one plane of colours: a stroke has one pass on the
/// icon and one beside it.
#[derive(Clone)]
enum Paint {
    Solid(Color),
    PerPixel(Rc<Vec<Color>>),
}

/// How much of each pixel a pass covers. Two passes can share one plane.
#[derive(Clone)]
enum Coverage {
    /// All of every pixel.
    Whole,
    PerPixel(Rc<Vec<f32>>),
}

impl Coverage {
    fn plane(values: Vec<f32>) -> Self {
        Coverage::PerPixel(Rc::new(values))
    }
}

/// One thing to composite: a colour, how much of each pixel it covers, and how it blends.
#[derive(Clone)]
struct Pass {
    paint: Paint,
    coverage: Coverage,
    mode: BlendMode,
    opacity: f32,
    seed: u32,
}

/// A pass as the loop over the pixels reads it: the planes themselves, not what shares them.
struct Drawn<'a> {
    solid: Color,
    colors: Option<&'a [Color]>,
    coverage: Option<&'a [f32]>,
    mode: BlendMode,
    opacity: f32,
    seed: u32,
}

impl<'a> Drawn<'a> {
    fn of(pass: &'a Pass) -> Self {
        let (solid, colors) = match &pass.paint {
            Paint::Solid(color) => (*color, None),
            Paint::PerPixel(colors) => ([0.0; 3], Some(colors.as_slice())),
        };
        Self {
            solid,
            colors,
            coverage: match &pass.coverage {
                Coverage::Whole => None,
                Coverage::PerPixel(plane) => Some(plane.as_slice()),
            },
            mode: pass.mode,
            opacity: pass.opacity,
            seed: pass.seed,
        }
    }

    /// The passes of one place that can show at all. One without opacity never does.
    fn all(passes: &'a [Pass]) -> Vec<Self> {
        let shows = passes.iter().filter(|pass| pass.opacity > 0.0);
        shows.map(Self::of).collect()
    }

    #[inline]
    fn covered(&self, index: usize) -> f32 {
        match self.coverage {
            Some(plane) => plane[index],
            None => 1.0,
        }
    }

    #[inline]
    fn color(&self, index: usize) -> Color {
        match self.colors {
            Some(colors) => colors[index],
            None => self.solid,
        }
    }

    /// Whether the pass draws anything on the pixel `index`.
    #[inline]
    fn shows(&self, index: usize) -> bool {
        self.covered(index) * self.opacity > 0.0
    }

    /// `under` with this pass on it at the pixel `index`, which lies at `(x, y)` of the grain.
    #[inline]
    fn over(&self, under: Premul, index: usize, x: u32, y: u32) -> Premul {
        let alpha = self.covered(index) * self.opacity;
        if alpha > 0.0 {
            composite_at(under, self.color(index), alpha, self.mode, x, y, self.seed)
        } else {
            under
        }
    }
}

/// The pixels a pass is read at. Nothing else of it has to be worked out.
#[derive(Clone, Copy, PartialEq)]
enum Reach {
    /// Where the icon covers at least a part of the pixel.
    OnIcon,
    /// Where the icon leaves at least a part of the pixel free.
    BesideIcon,
    Everywhere,
}

impl Reach {
    /// Whether a pixel the icon's shape covers `region` of is read.
    #[inline]
    fn reads(self, region: f32) -> bool {
        match self {
            Reach::OnIcon => region > 0.0,
            Reach::BesideIcon => region < 1.0,
            Reach::Everywhere => true,
        }
    }
}

/// The shape every effect is measured from, with the measurements made at most once.
struct Geometry<'a> {
    shape: Cow<'a, Plane>,
    outside: OnceCell<Plane>,
    inside: OnceCell<Plane>,
    signed: OnceCell<Plane>,
}

impl<'a> Geometry<'a> {
    fn new(shape: Cow<'a, Plane>) -> Self {
        Self {
            shape,
            outside: OnceCell::new(),
            inside: OnceCell::new(),
            signed: OnceCell::new(),
        }
    }

    fn outside(&self) -> &Plane {
        self.outside.get_or_init(|| outside_distance(&self.shape))
    }

    fn inside(&self) -> &Plane {
        self.inside.get_or_init(|| inside_distance(&self.shape))
    }

    fn signed(&self) -> &Plane {
        self.signed
            .get_or_init(|| signed_distance(&self.shape, self.outside(), self.inside()))
    }
}

/// Finds the pixels of a canvas on the grid the grain is read from.
#[derive(Clone, Copy)]
struct Grain {
    width: usize,
    origin: (u32, u32),
}

impl Grain {
    /// The grain's column of the canvas column `x`.
    #[inline]
    fn column(self, x: usize) -> u32 {
        self.origin.0 + x as u32
    }

    /// The grain's row of the canvas row `y`.
    #[inline]
    fn row(self, y: usize) -> u32 {
        self.origin.1 + y as u32
    }

    /// The rows of a plane of the canvas, each with the row of the grain it lies on. Walking the
    /// rows saves the division that finding a pixel from its index takes.
    fn rows<T>(self, plane: &mut [T]) -> impl Iterator<Item = (u32, &mut [T])> {
        plane
            .chunks_mut(self.width.max(1))
            .enumerate()
            .map(move |(y, row)| (self.row(y), row))
    }
}

struct Context<'a> {
    layer: &'a Layer,
    style: &'a MassFxStyle,
    options: RenderOptions,
    geometry: Geometry<'a>,
    grain: Grain,
}

impl Context<'_> {
    fn px(&self, value: u16) -> f32 {
        self.options.px(value)
    }

    fn gradient_bounds(&self, fill: &GradientFill) -> PixelBox {
        if fill.align_with_layer {
            self.layer.bounds
        } else {
            self.layer.frame
        }
    }

    fn pattern(&self, fill: &PatternFill) -> Pattern {
        let bounds = if fill.link_with_layer {
            self.layer.bounds
        } else {
            self.layer.frame
        };
        Pattern::new(fill, (bounds.0, bounds.1), self.options.pixel_scale)
    }

    /// The colours of a pattern fill at the pixels `reads` names, and its opacity there when it is
    /// see-through anywhere. The others are never looked at: they stay black and without opacity.
    fn pattern_paint(
        &self,
        fill: &PatternFill,
        reads: impl Fn(usize) -> bool,
    ) -> (Paint, Option<Vec<f32>>) {
        let nothing = || vec![0.0f32; self.geometry.shape.data.len()];
        let (colors, opacity) = match self.pattern(fill) {
            Pattern::Drawn(sampler) => (self.painted(reads, |_, x, y| [sampler.at(x, y); 3]), None),
            Pattern::Image(sampler) if sampler.is_opaque() => {
                (self.painted(reads, |_, x, y| sampler.at(x, y).0), None)
            }
            Pattern::Image(sampler) => {
                let mut opacity = nothing();
                let colors = self.painted(reads, |index, x, y| {
                    let (color, alpha) = sampler.at(x, y);
                    opacity[index] = alpha;
                    color
                });
                (colors, Some(opacity))
            }
            Pattern::Missing => (self.painted(|_| false, |_, _, _| [0.0; 3]), Some(nothing())),
        };
        (Paint::PerPixel(Rc::new(colors)), opacity)
    }

    /// The colour `draw` gives every pixel `reads` names, from its index and its place. The
    /// others stay black.
    fn painted(
        &self,
        reads: impl Fn(usize) -> bool,
        mut draw: impl FnMut(usize, f32, f32) -> Color,
    ) -> Vec<Color> {
        let (w, h) = (self.geometry.shape.width, self.geometry.shape.height);
        let mut colors = vec![[0.0f32; 3]; w * h];
        for y in 0..h {
            for x in 0..w {
                let index = y * w + x;
                if reads(index) {
                    colors[index] = draw(index, x as f32, y as f32);
                }
            }
        }
        colors
    }

    /// The colours of a gradient fill and the opacity its ramp has, at the pixels `reads` names.
    /// The others are never looked at: they stay black and without opacity.
    fn gradient_paint(
        &self,
        fill: &GradientFill,
        bounds: PixelBox,
        reads: impl Fn(usize) -> bool,
    ) -> (Paint, Vec<f32>) {
        let ramp = GradientRamp::new(&fill.gradient, fill.method);
        let layout = GradientLayout::new(fill, bounds);
        let (w, h) = (self.geometry.shape.width, self.geometry.shape.height);
        let mut colors = vec![[0.0f32; 3]; w * h];
        let mut opacity = vec![0.0f32; w * h];
        for y in 0..h {
            let grain_y = self.grain.row(y);
            for x in 0..w {
                let index = y * w + x;
                if !reads(index) {
                    continue;
                }
                let entry = ramp.at(layout.position(x as f32, y as f32));
                let color = [entry[0], entry[1], entry[2]];
                colors[index] = if fill.dither {
                    dithered(color, self.grain.column(x), grain_y)
                } else {
                    color
                };
                opacity[index] = entry[3];
            }
        }
        (Paint::PerPixel(Rc::new(colors)), opacity)
    }

    /// Whether `reach` reads the pixel `index`.
    #[inline]
    fn reads(&self, reach: Reach, index: usize) -> bool {
        reach.reads(self.geometry.shape.data[index])
    }
}

fn light_angle(style: &MassFxStyle, own: i16, use_global: bool) -> f32 {
    let degrees = if use_global {
        style.global_light.angle
    } else {
        own
    };
    f32::from(degrees).to_radians()
}

/// How far a shadow is cast: the light comes from its angle, the shadow falls the other way.
/// Photoshop moves a shadow by whole pixels.
fn cast_offset(
    style: &MassFxStyle,
    shadow: &ShadowEffect,
    options: RenderOptions,
) -> (isize, isize) {
    let angle = light_angle(style, shadow.angle, shadow.use_global_light);
    let distance = options.px(shadow.distance);
    (
        (-distance * angle.cos()).round() as isize,
        (distance * angle.sin()).round() as isize,
    )
}

fn percent(value: u8) -> f32 {
    f32::from(value.min(100)) / 100.0
}

/// Noise on the pixels of `coverage` that `reach` reads.
fn apply_noise(coverage: &mut [f32], context: &Context, reach: Reach, noise: u8, seed: u32) {
    if noise == 0 {
        return;
    }
    let amount = percent(noise);
    let grain = context.grain;
    let regions = context.geometry.shape.data.chunks(grain.width.max(1));
    for ((y, row), regions) in grain.rows(coverage).zip(regions) {
        for (x, (value, &region)) in row.iter_mut().zip(regions).enumerate() {
            if *value <= 0.0 || !reach.reads(region) {
                continue;
            }
            let grain = hash01(grain.column(x), y, seed);
            *value = (*value * (1.0 + amount * (2.0 * grain - 1.0))).clamp(0.0, 1.0);
        }
    }
}

/// The contour on the pixels of `coverage` that `reach` reads.
fn apply_contour(
    coverage: &mut [f32],
    context: &Context,
    reach: Reach,
    contour: &ContourCurve,
    anti_aliased: bool,
) {
    if contour.is_linear() {
        return;
    }
    for (value, &region) in coverage.iter_mut().zip(&context.geometry.shape.data) {
        if reach.reads(region) {
            *value = contour.apply(*value, anti_aliased);
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Shadows and glows

/// Coverage of a drop shadow, before the icon knocks it out, at the pixels `reach` reads.
fn drop_shadow_coverage(
    context: &Context,
    effect: &ShadowEffect,
    reach: Reach,
    seed: u32,
) -> Vec<f32> {
    let size = context.px(effect.size);
    let grow = size * percent(effect.spread);
    let width = blur_width(size - grow);
    let blurred = if grow > 0.0 {
        tent_blurred(grown(context.geometry.outside(), grow), width, 0.0)
    } else {
        tent_blur(&context.geometry.shape, width, 0.0)
    };
    let (dx, dy) = cast_offset(context.style, effect, context.options);
    let mut coverage = blurred.moved(dx, dy, 0.0).data;
    let contour = ContourCurve::new(&effect.contour);
    apply_contour(&mut coverage, context, reach, &contour, effect.anti_aliased);
    apply_noise(&mut coverage, context, reach, effect.noise, seed);
    coverage
}

/// Coverage of an inner shadow, as a share of the icon's own pixels.
fn inner_shadow_coverage(context: &Context, effect: &ShadowEffect, seed: u32) -> Vec<f32> {
    let size = context.px(effect.size);
    let grow = size * percent(effect.spread);
    // The shadow is cast by everything that is not the icon, onto the icon.
    let matte = choked(context.geometry.inside(), grow);
    let blurred = tent_blurred(matte, blur_width(size - grow), 1.0);
    let (dx, dy) = cast_offset(context.style, effect, context.options);
    let mut coverage = blurred.moved(dx, dy, 1.0).data;
    let contour = ContourCurve::new(&effect.contour);
    apply_contour(
        &mut coverage,
        context,
        Reach::OnIcon,
        &contour,
        effect.anti_aliased,
    );
    apply_noise(&mut coverage, context, Reach::OnIcon, effect.noise, seed);
    coverage
}

/// Strength of a glow at every pixel. `inner` measures into the icon instead of away from it.
fn glow_strength(context: &Context, effect: &GlowEffect, inner: bool) -> Vec<f32> {
    let size = context.px(effect.size);
    let grow = size * percent(effect.spread);
    let gain = 100.0 / f32::from(effect.range.clamp(1, 100));
    let from_center = inner && effect.source == GlowSource::Center;
    let distance = if inner {
        context.geometry.inside()
    } else {
        context.geometry.outside()
    };
    let mut strength: Vec<f32> = match effect.technique {
        GlowTechnique::Softer => {
            let width = blur_width(size - grow);
            let blurred = if inner {
                tent_blurred(choked(distance, grow), width, 1.0)
            } else if grow > 0.0 {
                tent_blurred(grown(distance, grow), width, 0.0)
            } else {
                tent_blur(&context.geometry.shape, width, 0.0)
            };
            blurred.data
        }
        GlowTechnique::Precise => {
            // A straight ramp over the size, measured from the grown edge.
            let reach = (size - grow + 1.0).max(1.0);
            distance
                .data
                .iter()
                .map(|&d| 0.5 * (1.0 - (d + 0.5 - grow) / reach).clamp(0.0, 1.0))
                .collect()
        }
    };
    // Measured from the centre, the glow is strongest where the edge is furthest.
    let turned = match (from_center, effect.technique) {
        (false, _) => None,
        (true, GlowTechnique::Softer) => Some(1.0),
        (true, GlowTechnique::Precise) => Some(0.5),
    };
    for value in &mut strength {
        let from = match turned {
            Some(most) => most - *value,
            None => *value,
        };
        *value = (from * gain).clamp(0.0, 1.0);
    }
    strength
}

fn glow_pass(context: &Context, effect: &GlowEffect, inner: bool, seed: u32) -> Pass {
    // An inner glow lies on the icon and an outer glow beside it: the rest is never read.
    let reach = if inner {
        Reach::OnIcon
    } else {
        Reach::BesideIcon
    };
    let mut strength = glow_strength(context, effect, inner);
    let contour = ContourCurve::new(&effect.contour);
    apply_contour(&mut strength, context, reach, &contour, effect.anti_aliased);
    let paint = match effect.fill {
        GlowFill::Color => {
            apply_noise(&mut strength, context, reach, effect.noise, seed);
            Paint::Solid(rgb_from_u8(effect.color))
        }
        GlowFill::Gradient => {
            // The ramp runs from the strongest part of the glow to where it ends.
            let ramp = GradientRamp::new(&effect.gradient, effect.gradient_method);
            let jitter = percent(effect.jitter);
            let mut colors = vec![[0.0f32; 3]; strength.len()];
            let regions = context
                .geometry
                .shape
                .data
                .chunks(context.grain.width.max(1));
            let rows = context
                .grain
                .rows(&mut strength)
                .zip(colors.chunks_mut(context.grain.width.max(1)));
            for (((y, row), colors), regions) in rows.zip(regions) {
                for (x, ((value, color), &region)) in
                    row.iter_mut().zip(colors).zip(regions).enumerate()
                {
                    // Where the glow has no strength it stays without: nothing is drawn there
                    // and its colour is not looked at.
                    if *value <= 0.0 || !reach.reads(region) {
                        continue;
                    }
                    let mut position = 1.0 - *value;
                    if jitter > 0.0 {
                        let grain = hash01(context.grain.column(x), y, seed ^ 0x6A77);
                        position = (position + jitter * grain).rem_euclid(1.0);
                    }
                    let entry = ramp.at(position);
                    *color = [entry[0], entry[1], entry[2]];
                    *value = entry[3] * (*value / GRADIENT_GLOW_FADE).min(1.0);
                }
            }
            apply_noise(&mut strength, context, reach, effect.noise, seed);
            Paint::PerPixel(Rc::new(colors))
        }
    };
    Pass {
        paint,
        coverage: Coverage::plane(strength),
        mode: effect.blend_mode,
        opacity: percent(effect.opacity),
        seed,
    }
}

fn satin_pass(context: &Context, effect: &SatinEffect, seed: u32) -> Pass {
    let blurred = tent_blur(
        &context.geometry.shape,
        blur_width(context.px(effect.size)),
        0.0,
    );
    let angle = f32::from(effect.angle).to_radians();
    let distance = context.px(effect.distance);
    let dx = (distance * angle.cos()).round() as isize;
    let dy = (-distance * angle.sin()).round() as isize;
    let (w, h) = (blurred.width as isize, blurred.height as isize);
    let contour = ContourCurve::new(&effect.contour);
    // Satin lies on the icon: beside it nothing is read, and nothing is worked out.
    let mut coverage = vec![0.0f32; blurred.data.len()];
    for y in 0..h {
        for x in 0..w {
            let index = (y * w + x) as usize;
            if !context.reads(Reach::OnIcon, index) {
                continue;
            }
            // Two copies of the blurred shape, moved apart; satin is where they differ.
            let ahead = blurred.at_or(x + dx, y + dy, 0.0);
            let behind = blurred.at_or(x - dx, y - dy, 0.0);
            let difference = (ahead - behind).abs();
            let value = if effect.invert {
                1.0 - difference
            } else {
                difference
            };
            coverage[index] = contour.apply(value, effect.anti_aliased);
        }
    }
    Pass {
        paint: Paint::Solid(rgb_from_u8(effect.color)),
        coverage: Coverage::plane(coverage),
        mode: effect.blend_mode,
        opacity: percent(effect.opacity),
        seed,
    }
}

// ---------------------------------------------------------------------------------------------
// Stroke

struct StrokeDraw {
    /// Share of the icon's own pixels the stroke covers.
    inside: Rc<Vec<f32>>,
    /// Share of the rest of each pixel the stroke covers.
    beside: Rc<Vec<f32>>,
    /// How far the stroke reaches past the icon's edge, in pixels.
    reach: f32,
}

impl StrokeDraw {
    /// Whether the stroke covers any of the pixel `index`. Its colour is read nowhere else.
    #[inline]
    fn covers(&self, index: usize) -> bool {
        self.inside[index] > 0.0 || self.beside[index] > 0.0
    }
}

fn stroke_limits(effect: &StrokeEffect, size: f32) -> (f32, f32) {
    match effect.position {
        StrokePosition::Outside => (0.0, size),
        StrokePosition::Inside => (-size, 0.0),
        StrokePosition::Center => (-size / 2.0, size / 2.0),
    }
}

fn stroke_draw(context: &Context, effect: &StrokeEffect) -> StrokeDraw {
    let size = context.px(effect.size).max(0.0);
    let (lo, hi) = stroke_limits(effect, size);
    let signed = context.geometry.signed();
    let shape = &context.geometry.shape;
    let hard = context.options.hard_edges;
    // A stroke without a size covers nothing, and neither does it where its band is not.
    let mut inside = vec![0.0f32; signed.data.len()];
    let mut beside = vec![0.0f32; signed.data.len()];
    let pixels = signed.data.iter().zip(&shape.data);
    let drawn = inside.iter_mut().zip(&mut beside);
    if size <= 0.0 {
        return StrokeDraw {
            inside: Rc::new(inside),
            beside: Rc::new(beside),
            reach: hi.max(0.0),
        };
    }
    for ((&distance, &region), (inside, beside)) in pixels.zip(drawn) {
        if hard {
            // Whole pixels only: a pixel is in the stroke when its centre is. Where the icon's
            // own soft edge crosses a pixel the stroke takes all of its side of that pixel, so
            // that no gap opens between the two. A stroke of an odd width that lies across the
            // edge puts its extra pixel outside.
            let on_icon = lo < 0.0 && distance > lo + HARD_EDGE_SLACK;
            let off_icon = hi > 0.0 && distance <= hi + HARD_EDGE_SLACK;
            *inside = if region > 0.0 && on_icon { 1.0 } else { 0.0 };
            *beside = if region < 1.0 && off_icon { 1.0 } else { 0.0 };
            continue;
        }
        let coverage = band(distance, lo, hi);
        if coverage <= 0.0 {
            // Outside the band: every share below comes out as nothing.
            continue;
        }
        // The part of the band that lies inside the icon's edge.
        let within = if hi <= 0.0 {
            coverage
        } else if lo >= 0.0 {
            0.0
        } else {
            let inner = band(distance, lo, 0.0);
            let outer = band(distance, 0.0, hi);
            if inner + outer > 0.0 {
                coverage * inner / (inner + outer)
            } else {
                0.0
            }
        };
        let overlap = within.min(region);
        *inside = if region > 0.0 {
            (overlap / region).min(1.0)
        } else {
            0.0
        };
        let rest = 1.0 - region;
        let outside = (coverage - overlap).min(rest);
        *beside = if rest > 0.0 {
            (outside / rest).clamp(0.0, 1.0)
        } else {
            0.0
        };
    }
    StrokeDraw {
        inside: Rc::new(inside),
        beside: Rc::new(beside),
        reach: hi.max(0.0),
    }
}

/// The box around the pixels a shape covers at least half of.
fn half_covered_bounds(shape: &Plane) -> Option<PixelBox> {
    let (mut x0, mut y0, mut x1, mut y1) = (usize::MAX, usize::MAX, 0usize, 0usize);
    for y in 0..shape.height {
        let row = &shape.data[y * shape.width..(y + 1) * shape.width];
        let Some(first) = row.iter().position(|&value| value >= 0.5) else {
            continue;
        };
        let last = row.iter().rposition(|&value| value >= 0.5).unwrap_or(first);
        x0 = x0.min(first);
        x1 = x1.max(last + 1);
        y0 = y0.min(y);
        y1 = y + 1;
    }
    (x1 > 0).then_some((x0 as f32, y0 as f32, x1 as f32, y1 as f32))
}

/// The colours of a stroke and the opacity of its fill, at the pixels the stroke covers.
fn stroke_paint(
    context: &Context,
    effect: &StrokeEffect,
    size: f32,
    draw: &StrokeDraw,
) -> (Paint, Option<Vec<f32>>) {
    let covers = |index: usize| draw.covers(index);
    match effect.fill_type {
        StrokeFillType::Color => (Paint::Solid(rgb_from_u8(effect.color)), None),
        StrokeFillType::Pattern => context.pattern_paint(&effect.pattern, covers),
        StrokeFillType::Gradient => {
            let (lo, hi) = stroke_limits(effect, size);
            if effect.gradient.style == GradientStyle::ShapeBurst {
                // The ramp runs across the stroke, from its outer edge to its inner edge.
                let ramp = GradientRamp::new(&effect.gradient.gradient, effect.gradient.method);
                let signed = context.geometry.signed();
                let span = (hi - lo).max(1e-6);
                let mut colors = vec![[0.0f32; 3]; signed.data.len()];
                let mut opacity = vec![0.0f32; signed.data.len()];
                let width = context.grain.width.max(1);
                let rows = context
                    .grain
                    .rows(&mut colors)
                    .zip(opacity.chunks_mut(width));
                for (row, ((y, colors), opacity)) in rows.enumerate() {
                    for (x, (color, opacity)) in colors.iter_mut().zip(opacity).enumerate() {
                        let index = row * width + x;
                        if !covers(index) {
                            continue;
                        }
                        let mut position = ((hi - signed.data[index]) / span).clamp(0.0, 1.0);
                        if effect.gradient.reverse {
                            position = 1.0 - position;
                        }
                        let entry = ramp.at(position);
                        let plain = [entry[0], entry[1], entry[2]];
                        *color = if effect.gradient.dither {
                            dithered(plain, context.grain.column(x), y)
                        } else {
                            plain
                        };
                        *opacity = entry[3];
                    }
                }
                return (Paint::PerPixel(Rc::new(colors)), Some(opacity));
            }
            // The ramp spans the stroke's own box: the pixels the icon at least half covers,
            // and as far past them as the stroke reaches. Measured on Photoshop.
            let reach = hi.max(0.0).ceil();
            let bounds = if effect.gradient.align_with_layer {
                half_covered_bounds(&context.geometry.shape).unwrap_or(context.layer.bounds)
            } else {
                context.layer.frame
            };
            let grown = (
                bounds.0 - reach,
                bounds.1 - reach,
                bounds.2 + reach,
                bounds.3 + reach,
            );
            let (paint, opacity) = context.gradient_paint(&effect.gradient, grown, covers);
            (paint, Some(opacity))
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Bevel & Emboss

struct BevelShading {
    highlight: Vec<f32>,
    shadow: Vec<f32>,
}

/// The width a chiselled bevel of `size` pixels rises over: never less than one pixel.
fn chisel_size(size: f32) -> f32 {
    size.max(1.0)
}

/// Width of the blur that rounds off a Chisel Soft bevel of `size` pixels.
fn chisel_soft_width(size: f32) -> usize {
    (chisel_size(size) / 4.0).round().max(2.0) as usize
}

/// Width of the blur a bevel's Soften spreads its highlights and shadows with; 0 without Soften.
fn soften_width(soften: u8, pixel_scale: f32) -> usize {
    if soften == 0 {
        0
    } else {
        blur_width(f32::from(soften) * pixel_scale) + 1
    }
}

/// How far from the icon's edge the surface of a bevel of `size` pixels comes down to the ground,
/// for a bevel that lies around the icon; `None` for one that lies on it.
fn bevel_band(effect: &BevelEmbossEffect, style: BevelStyle, size: f32) -> Option<f32> {
    let size = if effect.technique == BevelTechnique::Smooth {
        size
    } else {
        chisel_size(size)
    };
    let rise = match style {
        BevelStyle::OuterBevel => size,
        BevelStyle::Emboss | BevelStyle::PillowEmboss => size / 2.0,
        BevelStyle::InnerBevel | BevelStyle::StrokeEmboss => return None,
    };
    let rounding = if effect.technique == BevelTechnique::ChiselSoft {
        chisel_soft_width(size).saturating_sub(1)
    } else {
        0
    };
    Some(rise + rounding as f32)
}

/// How far past the icon's edge a bevel that lies around the icon can reach, in pixels.
///
/// The slope of the surface is measured one pixel to either side of where it comes down, and
/// Soften then carries the shading on by one pixel less than the width of its blur.
fn bevel_reach(effect: &BevelEmbossEffect, pixel_scale: f32) -> u32 {
    let size = f32::from(effect.size) * pixel_scale;
    let Some(band) = bevel_band(effect, effect.style, size) else {
        return 0;
    };
    // An Emboss is given one pixel more than it needs, as it always was.
    let slope = match effect.style {
        BevelStyle::Emboss | BevelStyle::PillowEmboss => 2,
        _ => 1,
    };
    let softening = soften_width(effect.soften, pixel_scale).saturating_sub(1);
    ceil_px(band) + slope + softening as u32
}

/// Height of the bevel (0..1) and the slope a full rise over one pixel stands for. `signed`
/// measures the shape when it is first asked to, and only then.
fn bevel_height<'a>(
    effect: &BevelEmbossEffect,
    style: BevelStyle,
    shape: &Plane,
    signed: &dyn Fn() -> &'a Plane,
    size: f32,
) -> (Plane, f32) {
    let halved = matches!(style, BevelStyle::Emboss | BevelStyle::PillowEmboss);
    match effect.technique {
        BevelTechnique::Smooth => {
            // Measured on Photoshop: the blurred shape is the height, and an Inner or Outer Bevel
            // blurs with the whole size where an Emboss blurs with half of it.
            let width = if halved {
                (size / 2.0).ceil().max(1.0) as usize
            } else {
                blur_width(size).max(1)
            };
            (tent_blur(shape, width, 0.0), width as f32)
        }
        BevelTechnique::ChiselHard | BevelTechnique::ChiselSoft => {
            let size = chisel_size(size);
            let distance = signed();
            let height = distance.map(|d| match style {
                BevelStyle::InnerBevel | BevelStyle::StrokeEmboss => (-d / size).clamp(0.0, 1.0),
                BevelStyle::OuterBevel => (1.0 - d / size).clamp(0.0, 1.0),
                BevelStyle::Emboss | BevelStyle::PillowEmboss => (0.5 - d / size).clamp(0.0, 1.0),
            });
            let height = if effect.technique == BevelTechnique::ChiselSoft {
                tent_blurred(height, chisel_soft_width(size), 0.0)
            } else {
                height
            };
            (height, size)
        }
    }
}

/// The slope of `plane` at `(x, y)`, measured one pixel to either side; past the rim the plane
/// reads `edge`.
#[inline]
fn slope_at(plane: &Plane, x: usize, y: usize, edge: f32) -> (f32, f32) {
    let (w, h) = (plane.width, plane.height);
    let at = y * w + x;
    let left = if x > 0 { plane.data[at - 1] } else { edge };
    let right = if x + 1 < w { plane.data[at + 1] } else { edge };
    let above = if y > 0 { plane.data[at - w] } else { edge };
    let below = if y + 1 < h { plane.data[at + w] } else { edge };
    ((right - left) / 2.0, (below - above) / 2.0)
}

/// Highlights and shadows of a bevel on `shape`. `flip` turns the slope over, as the outside
/// half of a Pillow Emboss needs. `read` names the pixels the shading is read at.
fn bevel_shading<'a>(
    context: &Context,
    effect: &BevelEmbossEffect,
    style: BevelStyle,
    shape: &Plane,
    signed: &dyn Fn() -> &'a Plane,
    flip: bool,
    read: &dyn Fn(usize) -> bool,
) -> BevelShading {
    let size = context.px(effect.size);
    let (mut height, mut rise) = bevel_height(effect, style, shape, signed, size);
    let (w, h) = (height.width, height.height);

    let around = bevel_band(effect, style, size).is_some();
    // The height of the ground. Around the icon this is also what lies past the frame.
    let mut ground = 0.0;
    if effect.contour_enabled {
        // The contour reshapes the bevel's profile over the Range nearest to the edge.
        let curve = ContourCurve::new(&effect.contour);
        let range = 100.0 / f32::from(effect.contour_range.clamp(1, 100));
        let smooth = effect.technique == BevelTechnique::Smooth;
        let (scale, shift) = match style {
            BevelStyle::InnerBevel | BevelStyle::StrokeEmboss if smooth => (2.0, -1.0),
            BevelStyle::OuterBevel if smooth => (2.0, 0.0),
            _ => (1.0, 0.0),
        };
        let reshaped = |value: f32| {
            let position = ((value * scale + shift) * range).clamp(0.0, 1.0);
            curve.apply(position, effect.contour_anti_aliased)
        };
        if around {
            ground = reshaped(0.0);
        }
        for value in &mut height.data {
            *value = reshaped(*value);
        }
        rise /= scale * range;
    }

    let depth = f32::from(effect.depth.max(1)) / 100.0;
    let mut slope = rise * depth;
    if (effect.direction == BevelDirection::Down) != flip {
        slope = -slope;
    }
    let texture = effect.texture_enabled.then(|| {
        let pattern = context.pattern(&effect.texture);
        let mut amount = f32::from(effect.texture_depth) / 100.0 * TEXTURE_SLOPE;
        if effect.texture_invert {
            amount = -amount;
        }
        // One pixel more on every side: the pattern goes on past the frame, and the slope of a
        // pixel at the rim is measured from there.
        let mut plane = Plane::filled(w + 2, h + 2, 0.0);
        for y in 0..h + 2 {
            for x in 0..w + 2 {
                plane.data[y * (w + 2) + x] = pattern.height(x as f32 - 1.0, y as f32 - 1.0);
            }
        }
        (plane, amount)
    });

    let angle = light_angle(context.style, effect.angle, effect.use_global_light);
    let altitude = f32::from(if effect.use_global_light {
        context.style.global_light.altitude
    } else {
        effect.altitude
    })
    .to_radians();
    // Rows run down, so a light at 90 degrees shines from the top.
    let light = (
        altitude.cos() * angle.cos(),
        -altitude.cos() * angle.sin(),
        altitude.sin(),
    );
    let gloss = ContourCurve::new(&effect.gloss_contour);

    let mut highlight = vec![0.0f32; w * h];
    let mut shadow = vec![0.0f32; w * h];
    // Flat ground is neither lit nor in shadow, unless a gloss contour or a texture shades it.
    let flat_is_bare = texture.is_none() && gloss.is_linear();
    // A gloss contour and a texture shade flat ground as well, and the ground around an icon has
    // no end. They are kept to the band the bevel lies in: this far from the icon's edge.
    let band_end = bevel_band(effect, style, size).filter(|_| !flat_is_bare);
    let in_band: Option<Vec<f32>> = band_end.map(|end| {
        signed()
            .data
            .iter()
            .map(|&distance| (end + 0.5 - distance).clamp(0.0, 1.0))
            .collect()
    });
    let width = soften_width(effect.soften, context.options.pixel_scale);
    // Soften spreads the shading from pixel to pixel, so it needs the shading of all of them.
    let read_everywhere = width > 0;

    for y in 0..h {
        for x in 0..w {
            let index = y * w + x;
            let share = in_band.as_ref().map_or(1.0, |band| band[index]);
            if share <= 0.0 || !(read_everywhere || read(index)) {
                continue;
            }
            let (hx, hy) = slope_at(&height, x, y, ground);
            if flat_is_bare && hx == 0.0 && hy == 0.0 {
                // Lit exactly as flat ground is: no highlight and no shadow, as the planes say.
                continue;
            }
            let (mut gx, mut gy) = (hx * slope, hy * slope);
            if let Some((plane, amount)) = &texture {
                let (tx, ty) = slope_at(plane, x + 1, y + 1, 0.0);
                gx += tx * amount;
                gy += ty * amount;
            }
            // Lambert shading of the surface whose normal is (-gx, -gy, 1).
            let lit = (-gx * light.0 - gy * light.1 + light.2) / (gx * gx + gy * gy + 1.0).sqrt();
            let flat = light.2;
            let signed_light = if lit >= flat {
                if flat < 1.0 {
                    (lit - flat) / (1.0 - flat)
                } else {
                    0.0
                }
            } else if flat > 0.0 {
                (lit - flat) / flat
            } else {
                0.0
            };
            let mut value = 0.5 + 0.5 * signed_light.clamp(-1.0, 1.0);
            if !gloss.is_linear() {
                value = gloss.apply(value, effect.gloss_anti_aliased);
            }
            highlight[index] = (2.0 * value - 1.0).max(0.0) * share;
            shadow[index] = (1.0 - 2.0 * value).max(0.0) * share;
        }
    }

    if width > 0 {
        let soften = |data: Vec<f32>| {
            tent_blur(
                &Plane {
                    width: w,
                    height: h,
                    data,
                },
                width,
                0.0,
            )
            .data
        };
        highlight = soften(highlight);
        shadow = soften(shadow);
    }
    BevelShading { highlight, shadow }
}

/// The two passes of a bevel: its highlights and its shadows.
fn bevel_passes(shading: BevelShading, effect: &BevelEmbossEffect, seed: u32) -> [Pass; 2] {
    [
        Pass {
            paint: Paint::Solid(rgb_from_u8(effect.highlight_color)),
            coverage: Coverage::plane(shading.highlight),
            mode: effect.highlight_mode,
            opacity: percent(effect.highlight_opacity),
            seed,
        },
        Pass {
            paint: Paint::Solid(rgb_from_u8(effect.shadow_color)),
            coverage: Coverage::plane(shading.shadow),
            mode: effect.shadow_mode,
            opacity: percent(effect.shadow_opacity),
            seed: seed ^ 0x5AD0,
        },
    ]
}

impl BevelShading {
    /// The shading where `mask` lets it show: each value times the mask's share of its pixel.
    fn masked(&self, mask: &[f32]) -> BevelShading {
        let by = |plane: &[f32]| {
            plane
                .iter()
                .zip(mask)
                .map(|(&value, &share)| value * share)
                .collect()
        };
        BevelShading {
            highlight: by(&self.highlight),
            shadow: by(&self.shadow),
        }
    }
}

// ---------------------------------------------------------------------------------------------
// The style

/// Every pass of a style, sorted into the four places a pass can be composited.
#[derive(Default)]
struct Passes {
    /// Behind the icon, on the part of each pixel beside it. Bottom first.
    outer: Vec<Pass>,
    /// Behind the icon and under it: a drop shadow the icon does not knock out.
    under: Vec<Pass>,
    /// On the icon, and blended with it first when Blend Interior Effects as Group is on.
    interior: Vec<Pass>,
    /// On the icon, above the interior effects.
    inner: Vec<Pass>,
    /// The strokes' share of the icon's own pixels, above everything in `inner`. Bottom first.
    strokes: Vec<StrokePass>,
    /// On the icon, above its strokes: the bevel of a Stroke Emboss.
    top: Vec<Pass>,
}

/// The part of a stroke that lies on the icon's own pixels.
struct StrokePass {
    pass: Pass,
    /// Without Overprint a stroke takes the place of the icon's pixels it covers, and is blended
    /// with what lies behind the icon. With Overprint it is blended with the icon.
    replaces: bool,
}

/// A stroke, measured and painted.
struct StrokeLayer<'a> {
    index: usize,
    effect: &'a StrokeEffect,
    draw: StrokeDraw,
    paint: Paint,
    /// What the stroke's fill covers of the icon's own pixels: its band, less whatever the
    /// opacity stops of a gradient let through.
    inside: Rc<Vec<f32>>,
    /// The same for the rest of each pixel.
    beside: Rc<Vec<f32>>,
}

fn build_passes(context: &Context) -> Passes {
    let mut passes = Passes::default();
    let effects: Vec<(usize, &Effect)> = context
        .style
        .effects
        .iter()
        .enumerate()
        .filter(|(_, effect)| effect.enabled())
        .collect();
    // The first row of a kind is on top, so every kind is drawn from its last row up.
    let bottom_up = || effects.iter().rev();
    let seed_of = |index: usize| 0x7F4A_7C15u32.wrapping_mul(index as u32 + 1);
    let on_icon = |index: usize| context.reads(Reach::OnIcon, index);
    let beside_icon = |index: usize| context.reads(Reach::BesideIcon, index);

    let strokes: Vec<StrokeLayer> = bottom_up()
        .filter_map(|(index, effect)| match effect {
            Effect::Stroke(stroke) => {
                let draw = stroke_draw(context, stroke);
                let (paint, fill_opacity) =
                    stroke_paint(context, stroke, context.px(stroke.size), &draw);
                // A fill that is opaque everywhere covers what the band does: the same plane.
                let filled = |band: &Rc<Vec<f32>>| -> Rc<Vec<f32>> {
                    match &fill_opacity {
                        Some(opacity) => {
                            Rc::new(band.iter().zip(opacity).map(|(&c, &o)| c * o).collect())
                        }
                        None => Rc::clone(band),
                    }
                };
                Some(StrokeLayer {
                    index: *index,
                    effect: stroke,
                    inside: filled(&draw.inside),
                    beside: filled(&draw.beside),
                    draw,
                    paint,
                })
            }
            _ => None,
        })
        .collect();
    // What a stroke's fill covers beside the icon also knocks a shadow out, and a gradient that
    // fades out covers less there. The stroke is composited over the shadow afterwards and hides
    // its own share of it, so the shadow only gives up what would still show through a stroke
    // that is not opaque. Worked out when the first shadow asks for it: many styles have a stroke
    // and no shadow the icon knocks out.
    let cut: OnceCell<Option<Vec<f32>>> = OnceCell::new();
    let stroke_cut = || {
        let cut = cut.get_or_init(|| {
            (!strokes.is_empty()).then(|| {
                let mut kept = vec![1.0f32; context.geometry.shape.data.len()];
                for stroke in &strokes {
                    let opacity = percent(stroke.effect.opacity);
                    for (value, &covered) in kept.iter_mut().zip(stroke.beside.iter()) {
                        let shown = 1.0 - covered * opacity;
                        *value *= if shown > 1e-6 {
                            ((1.0 - covered) / shown).min(1.0)
                        } else {
                            0.0
                        };
                    }
                }
                kept
            })
        });
        cut.as_deref()
    };

    for (index, effect) in bottom_up() {
        if let Effect::DropShadow(shadow) = effect {
            let seed = seed_of(*index);
            let pass = |coverage: Vec<f32>| Pass {
                paint: Paint::Solid(rgb_from_u8(shadow.color)),
                coverage: Coverage::plane(coverage),
                mode: shadow.blend_mode,
                opacity: percent(shadow.opacity),
                seed,
            };
            if shadow.layer_knocks_out {
                // Only the part of each pixel beside the icon shows the shadow.
                let mut coverage = drop_shadow_coverage(context, shadow, Reach::BesideIcon, seed);
                if let Some(kept) = stroke_cut() {
                    for (value, &kept) in coverage.iter_mut().zip(kept) {
                        *value *= kept;
                    }
                }
                passes.outer.push(pass(coverage));
            } else {
                // The same shadow lies under the icon and beside it.
                let under = pass(drop_shadow_coverage(
                    context,
                    shadow,
                    Reach::Everywhere,
                    seed,
                ));
                passes.under.push(under.clone());
                passes.outer.push(under);
            }
        }
    }
    for (index, effect) in bottom_up() {
        if let Effect::OuterGlow(glow) = effect {
            passes
                .outer
                .push(glow_pass(context, glow, false, seed_of(*index)));
        }
    }

    for (index, effect) in bottom_up() {
        if let Effect::PatternOverlay(overlay) = effect {
            let (paint, opacity) = context.pattern_paint(&overlay.fill, on_icon);
            passes.interior.push(Pass {
                paint,
                coverage: opacity.map_or(Coverage::Whole, Coverage::plane),
                mode: overlay.blend_mode,
                opacity: percent(overlay.opacity),
                seed: seed_of(*index),
            });
        }
    }
    for (index, effect) in bottom_up() {
        if let Effect::GradientOverlay(overlay) = effect {
            let bounds = context.gradient_bounds(&overlay.fill);
            let (paint, coverage) = context.gradient_paint(&overlay.fill, bounds, on_icon);
            passes.interior.push(Pass {
                paint,
                coverage: Coverage::plane(coverage),
                mode: overlay.blend_mode,
                opacity: percent(overlay.opacity),
                seed: seed_of(*index),
            });
        }
    }
    for (index, effect) in bottom_up() {
        if let Effect::ColorOverlay(overlay) = effect {
            passes.interior.push(Pass {
                paint: Paint::Solid(rgb_from_u8(overlay.color)),
                coverage: Coverage::Whole,
                mode: overlay.blend_mode,
                opacity: percent(overlay.opacity),
                seed: seed_of(*index),
            });
        }
    }
    for (index, effect) in bottom_up() {
        if let Effect::Satin(satin) = effect {
            passes
                .interior
                .push(satin_pass(context, satin, seed_of(*index)));
        }
    }
    for (index, effect) in bottom_up() {
        if let Effect::InnerGlow(glow) = effect {
            passes
                .interior
                .push(glow_pass(context, glow, true, seed_of(*index)));
        }
    }

    for (index, effect) in bottom_up() {
        if let Effect::InnerShadow(shadow) = effect {
            passes.inner.push(Pass {
                paint: Paint::Solid(rgb_from_u8(shadow.color)),
                coverage: Coverage::plane(inner_shadow_coverage(context, shadow, seed_of(*index))),
                mode: shadow.blend_mode,
                opacity: percent(shadow.opacity),
                seed: seed_of(*index),
            });
        }
    }

    let bevel = bottom_up().find_map(|(index, effect)| match effect {
        Effect::BevelEmboss(bevel) => Some((*index, bevel)),
        _ => None,
    });
    let mut stroke_emboss: Option<(usize, &BevelEmbossEffect)> = None;
    if let Some((index, bevel)) = bevel {
        let seed = seed_of(index);
        let shape: &Plane = &context.geometry.shape;
        let signed = || context.geometry.signed();
        let everywhere = |_: usize| true;
        match bevel.style {
            BevelStyle::InnerBevel => {
                let shading =
                    bevel_shading(context, bevel, bevel.style, shape, &signed, false, &on_icon);
                passes.inner.extend(bevel_passes(shading, bevel, seed));
            }
            BevelStyle::OuterBevel => {
                let shading = bevel_shading(
                    context,
                    bevel,
                    bevel.style,
                    shape,
                    &signed,
                    false,
                    &beside_icon,
                );
                passes.outer.extend(bevel_passes(shading, bevel, seed));
            }
            BevelStyle::Emboss => {
                // One shading, on the icon and around it.
                let shading = bevel_shading(
                    context,
                    bevel,
                    bevel.style,
                    shape,
                    &signed,
                    false,
                    &everywhere,
                );
                let drawn = bevel_passes(shading, bevel, seed);
                passes.inner.extend(drawn.clone());
                passes.outer.extend(drawn);
            }
            BevelStyle::PillowEmboss => {
                // The icon rises from its edge and so does everything around it.
                let inside =
                    bevel_shading(context, bevel, bevel.style, shape, &signed, false, &on_icon);
                let around = bevel_shading(
                    context,
                    bevel,
                    bevel.style,
                    shape,
                    &signed,
                    true,
                    &beside_icon,
                );
                passes.inner.extend(bevel_passes(inside, bevel, seed));
                passes.outer.extend(bevel_passes(around, bevel, seed));
            }
            BevelStyle::StrokeEmboss => stroke_emboss = Some((index, bevel)),
        }
    }

    // The bevel of a Stroke Emboss is kept to the pixels of the topmost stroke.
    let embossed = strokes.last().map(|stroke| {
        let draw = &stroke.draw;
        (draw.reach, Rc::clone(&draw.inside), Rc::clone(&draw.beside))
    });

    for stroke in strokes {
        let effect = stroke.effect;
        passes.strokes.push(StrokePass {
            pass: Pass {
                paint: stroke.paint.clone(),
                coverage: Coverage::PerPixel(stroke.inside),
                mode: effect.blend_mode,
                opacity: percent(effect.opacity),
                seed: seed_of(stroke.index),
            },
            replaces: !effect.overprint,
        });
        passes.outer.push(Pass {
            paint: stroke.paint,
            coverage: Coverage::PerPixel(stroke.beside),
            mode: effect.blend_mode,
            opacity: percent(effect.opacity),
            seed: seed_of(stroke.index),
        });
    }

    if let (Some((index, bevel)), Some((reach, inside, beside))) = (stroke_emboss, embossed) {
        let outline = if reach > 0.0 {
            Cow::Owned(grown(context.geometry.outside(), reach))
        } else {
            Cow::Borrowed(&*context.geometry.shape)
        };
        // Measured once, however often the bevel asks.
        let measured: OnceCell<Plane> = OnceCell::new();
        let signed = || {
            measured.get_or_init(|| {
                let outside = outside_distance(&outline);
                let inside = inside_distance(&outline);
                signed_distance(&outline, &outside, &inside)
            })
        };
        let seed = seed_of(index);
        // Nothing of the bevel shows where the stroke is not.
        let on_stroke = |index: usize| inside[index] > 0.0 || beside[index] > 0.0;
        let style = BevelStyle::StrokeEmboss;
        let shading = bevel_shading(context, bevel, style, &outline, &signed, false, &on_stroke);
        passes
            .top
            .extend(bevel_passes(shading.masked(&inside), bevel, seed));
        passes
            .outer
            .extend(bevel_passes(shading.masked(&beside), bevel, seed));
    }
    passes
}

/// Composites `layer` with `style` onto `canvas`.
pub fn composite_layer(
    canvas: &mut Canvas,
    layer: &Layer,
    style: &MassFxStyle,
    options: RenderOptions,
) {
    let (w, h) = (canvas.width, canvas.height);
    debug_assert_eq!(layer.alpha.width, w);
    debug_assert_eq!(layer.alpha.height, h);
    let blending = &style.blending;
    let shape = if blending.transparency_shapes_layer {
        Cow::Borrowed(&layer.alpha)
    } else {
        // Without Transparency Shapes Layer the effects treat the icon's whole box as the shape.
        let mut plane = Plane::filled(w, h, 0.0);
        let (x0, y0, x1, y1) = layer.bounds;
        for y in (y0.max(0.0) as usize)..(y1.max(0.0) as usize).min(h) {
            for x in (x0.max(0.0) as usize)..(x1.max(0.0) as usize).min(w) {
                plane.data[y * w + x] = 1.0;
            }
        }
        Cow::Owned(plane)
    };
    let context = Context {
        layer,
        style,
        options,
        geometry: Geometry::new(shape),
        grain: Grain {
            width: w,
            origin: canvas.grain_origin,
        },
    };
    let passes = build_passes(&context);
    let shape = &context.geometry.shape;
    let opacity = percent(blending.opacity);
    let fill = percent(blending.fill_opacity);
    let layer_seed = 0x1B87_3593u32;

    let outer = Drawn::all(&passes.outer);
    let under_icon = Drawn::all(&passes.under);
    let interior = Drawn::all(&passes.interior);
    let inner = Drawn::all(&passes.inner);
    let top = Drawn::all(&passes.top);
    // A stroke with no opacity at all does nothing, not even replace the icon.
    let strokes: Vec<(Drawn, bool)> = passes
        .strokes
        .iter()
        .filter(|stroke| stroke.pass.opacity > 0.0)
        .map(|stroke| (Drawn::of(&stroke.pass), stroke.replaces))
        .collect();
    let channels = &blending.channels;
    let keeps_a_channel = !(channels.r && channels.g && channels.b);
    // At full Opacity a pixel nothing is drawn on is not blended with what it was either.
    let fades_nothing = opacity >= 1.0;

    for y in 0..h {
        let py = context.grain.row(y);
        for x in 0..w {
            let index = y * w + x;
            let region = shape.data[index];
            if region <= 0.0 && fades_nothing && !outer.iter().any(|pass| pass.shows(index)) {
                // Nothing of the icon or its effects is on this pixel: it stays as it is, and a
                // canvas that reaches far past the icon is not even looked at there.
                continue;
            }
            let base = canvas.pixels[index];
            let px = context.grain.column(x);

            // The layer's Opacity fades the icon and its effects as one picture, so everything is
            // composited at full strength first.
            let mut beside = base;
            if region < 1.0 {
                for pass in &outer {
                    beside = pass.over(beside, index, px, py);
                }
                if opacity < 1.0 {
                    beside = lerp_premul(base, beside, opacity);
                }
            }

            let result = if region > 0.0 {
                let mut under = base;
                for pass in &under_icon {
                    under = pass.over(under, index, px, py);
                }
                let own = (layer.alpha.data[index] / region).min(1.0);
                let color = layer.color[index];
                let mut on = under;
                if blending.blend_interior_effects_as_group {
                    // The interior effects blend with the icon, then the result blends as one.
                    let mut group: Premul = [color[0] * own, color[1] * own, color[2] * own, own];
                    for pass in &interior {
                        group = pass.over(group, index, px, py);
                    }
                    if group[3] > 0.0 {
                        let inverse = 1.0 / group[3];
                        let merged = [group[0] * inverse, group[1] * inverse, group[2] * inverse];
                        on = composite_at(
                            on,
                            merged,
                            group[3] * fill,
                            blending.blend_mode,
                            px,
                            py,
                            layer_seed,
                        );
                    }
                } else {
                    on = composite_at(
                        on,
                        color,
                        own * fill,
                        blending.blend_mode,
                        px,
                        py,
                        layer_seed,
                    );
                    for pass in &interior {
                        on = pass.over(on, index, px, py);
                    }
                }
                for pass in &inner {
                    on = pass.over(on, index, px, py);
                }
                // What the pixel would hold without the icon's own pixels and the effects on
                // them: this is what a stroke without Overprint is blended with.
                let mut bare = under;
                for (pass, replaces) in &strokes {
                    let covered = pass.covered(index).min(1.0);
                    if covered <= 0.0 {
                        continue;
                    }
                    let paint = pass.color(index);
                    let alpha = covered * pass.opacity;
                    if *replaces {
                        let replaced =
                            composite_at(bare, paint, pass.opacity, pass.mode, px, py, pass.seed);
                        on = lerp_premul(on, replaced, covered);
                    } else {
                        on = composite_at(on, paint, alpha, pass.mode, px, py, pass.seed);
                    }
                    bare = composite_at(bare, paint, alpha, pass.mode, px, py, pass.seed);
                }
                for pass in &top {
                    on = pass.over(on, index, px, py);
                }
                if opacity < 1.0 {
                    on = lerp_premul(base, on, opacity);
                }
                lerp_premul(beside, on, region.min(1.0))
            } else {
                beside
            };

            let mut out = result;
            // A channel that is switched off keeps what was on the canvas before the icon.
            if keeps_a_channel {
                if !channels.r {
                    out[0] = base[0];
                }
                if !channels.g {
                    out[1] = base[1];
                }
                if !channels.b {
                    out[2] = base[2];
                }
            }
            canvas.pixels[index] = out;
        }
    }
}

fn ceil_px(value: f32) -> u32 {
    if value.is_finite() && value > 0.0 {
        value.ceil() as u32
    } else {
        0
    }
}

/// How far past the icon's edge a stroke can reach, in pixels.
fn stroke_extent(stroke: &StrokeEffect, pixel_scale: f32) -> u32 {
    let size = f32::from(stroke.size) * pixel_scale;
    match stroke.position {
        StrokePosition::Outside => ceil_px(size) + 1,
        StrokePosition::Center => ceil_px(size / 2.0) + 1,
        StrokePosition::Inside => 0,
    }
}

/// How many pixels past a sprite's frame the effects of `style` can reach, on the side they reach
/// furthest on.
pub fn style_extent(style: &MassFxStyle, pixel_scale: f32) -> u32 {
    let px = |value: u16| f32::from(value) * pixel_scale;
    let reach = |effect: &Effect| match effect {
        Effect::DropShadow(shadow) if shadow.opacity > 0 => {
            ceil_px(px(shadow.distance)) + ceil_px(px(shadow.size)) + 1
        }
        Effect::OuterGlow(glow) if glow.opacity > 0 => ceil_px(px(glow.size)) + 1,
        Effect::Stroke(stroke) if stroke.opacity > 0 => stroke_extent(stroke, pixel_scale),
        Effect::BevelEmboss(bevel) => bevel_reach(bevel, pixel_scale),
        _ => 0,
    };
    let enabled = style.effects.iter().filter(|effect| effect.enabled());
    enabled.map(reach).max().unwrap_or(0)
}

/// How far past the icon's edge the blurs of a bevel read, in pixels. This can be further than
/// anything is drawn: what a blur finds beside the icon also shades the icon.
fn bevel_room(effect: &BevelEmbossEffect, stroke_extent: u32, pixel_scale: f32) -> u32 {
    let size = ceil_px(f32::from(effect.size) * pixel_scale).max(1);
    // A Stroke Emboss is measured from the outer edge of the stroke.
    let start = if effect.style == BevelStyle::StrokeEmboss {
        stroke_extent
    } else {
        0
    };
    let blurs = chisel_soft_width(size as f32) + soften_width(effect.soften, pixel_scale);
    // The slope is measured one pixel to either side.
    start + size + blurs as u32 + 2
}

/// How many pixels a frame grows by on each side when `style` is drawn on it.
///
/// A shadow only needs its distance on the side it falls on. Every side keeps the room the blurs
/// read, up to [`style_extent`], which every side used to grow by: that is what keeps the picture
/// the same.
pub fn style_padding(style: &MassFxStyle, options: RenderOptions) -> Padding {
    let blur = |size: u16| ceil_px(f32::from(size) * options.pixel_scale) + 1;
    let toward = |offset: isize| offset.max(0) as u32;
    let enabled = || style.effects.iter().filter(|effect| effect.enabled());
    let strokes = enabled()
        .filter_map(|effect| match effect {
            Effect::Stroke(stroke) => Some(stroke_extent(stroke, options.pixel_scale)),
            _ => None,
        })
        .max()
        .unwrap_or(0);

    let mut room = strokes;
    let mut shadows = Padding::default();
    for effect in enabled() {
        match effect {
            Effect::DropShadow(shadow) if shadow.opacity > 0 => {
                let blur = blur(shadow.size);
                let (dx, dy) = cast_offset(style, shadow, options);
                shadows = shadows.max(Padding {
                    left: blur + toward(-dx),
                    top: blur + toward(-dy),
                    right: blur + toward(dx),
                    bottom: blur + toward(dy),
                });
            }
            Effect::InnerShadow(shadow) => room = room.max(blur(shadow.size)),
            Effect::OuterGlow(glow) | Effect::InnerGlow(glow) => room = room.max(blur(glow.size)),
            Effect::Satin(satin) => room = room.max(blur(satin.size)),
            Effect::BevelEmboss(bevel) => {
                room = room.max(bevel_room(bevel, strokes, options.pixel_scale));
            }
            _ => {}
        }
    }
    shadows.max(Padding::even(
        room.min(style_extent(style, options.pixel_scale)),
    ))
}

/// About how many bytes one pixel of the canvas takes while `style` is drawn on it: what
/// [`draw_padded`], [`Geometry`] and [`build_passes`] hold at the same time, rounded up. An effect
/// that holds more planes than before has to say so here.
fn drawing_bytes_per_pixel(style: &MassFxStyle) -> u64 {
    /// The icon's colour and alpha, the canvas, the shape and its three distances, and the planes
    /// one effect at a time is measured with.
    const BASE: u64 = 84;
    const COVERAGE: u64 = std::mem::size_of::<f32>() as u64;
    const COLORS: u64 = std::mem::size_of::<Color>() as u64;
    let held = |effect: &Effect| match effect {
        Effect::Stroke(stroke) if stroke.fill_type == StrokeFillType::Color => 4 * COVERAGE,
        Effect::Stroke(_) => 4 * COVERAGE + 2 * COLORS,
        Effect::BevelEmboss(_) => 8 * COVERAGE,
        Effect::DropShadow(_) => 2 * COVERAGE,
        Effect::OuterGlow(_)
        | Effect::InnerGlow(_)
        | Effect::GradientOverlay(_)
        | Effect::PatternOverlay(_) => COVERAGE + COLORS,
        Effect::InnerShadow(_) | Effect::Satin(_) | Effect::ColorOverlay(_) => COVERAGE,
    };
    let effects = style.effects.iter().filter(|effect| effect.enabled());
    BASE + effects.map(held).sum::<u64>()
}

/// About how much memory it takes to draw `style` on a sprite of `width` by `height`.
pub fn drawing_bytes(style: &MassFxStyle, options: RenderOptions, width: u32, height: u32) -> u64 {
    style_padding(style, options).grown_pixels(width, height) * drawing_bytes_per_pixel(style)
}

/// True when applying `style` leaves every sprite as it is.
pub fn style_is_identity(style: &MassFxStyle) -> bool {
    style.blending.is_default() && !style.effects.iter().any(Effect::enabled)
}

/// `sprite` with `style` applied, on a transparent canvas that is larger by [`style_padding`].
///
/// It waits until there is memory to draw in. The caller makes sure that [`drawing_bytes`] is
/// within the budget.
pub fn apply_style(sprite: &RgbaImage, style: &MassFxStyle, options: RenderOptions) -> Styled {
    if style_is_identity(style) || occupied_bounds(sprite).is_none() {
        return Styled::unchanged(sprite);
    }
    let bytes = drawing_bytes(style, options, sprite.width(), sprite.height());
    let _memory = DRAWING_MEMORY.reserve(bytes);
    let padding = style_padding(style, options);
    Styled {
        image: draw_padded(sprite, style, options, padding),
        padding,
    }
}

/// `sprite` with `style` applied, on a canvas that is larger than the sprite by `padding`.
pub(super) fn draw_padded(
    sprite: &RgbaImage,
    style: &MassFxStyle,
    options: RenderOptions,
    padding: Padding,
) -> RgbaImage {
    let Some((left, top, box_width, box_height)) = occupied_bounds(sprite) else {
        return sprite.clone();
    };
    let (sw, sh) = (sprite.width() as usize, sprite.height() as usize);
    let (pad_x, pad_y) = (padding.left as usize, padding.top as usize);
    let w = pad_x + sw + padding.right as usize;
    let h = pad_y + sh + padding.bottom as usize;
    let mut alpha = Plane::filled(w, h, 0.0);
    let mut color = vec![[0.0f32; 3]; w * h];
    let unit = |byte: u8| UNIT_OF_BYTE[usize::from(byte)];
    for (y, row) in sprite.as_raw().chunks_exact(sw * 4).enumerate() {
        let start = (y + pad_y) * w + pad_x;
        let pixels = row.as_chunks::<4>().0.iter();
        let planes = alpha.data[start..start + sw]
            .iter_mut()
            .zip(&mut color[start..start + sw]);
        for (pixel, (alpha, color)) in pixels.zip(planes) {
            *alpha = unit(pixel[3]);
            *color = [unit(pixel[0]), unit(pixel[1]), unit(pixel[2])];
        }
    }
    let (pad_x, pad_y) = (pad_x as f32, pad_y as f32);
    let layer = Layer {
        color,
        alpha,
        bounds: (
            left as f32 + pad_x,
            top as f32 + pad_y,
            (left + box_width) as f32 + pad_x,
            (top + box_height) as f32 + pad_y,
        ),
        frame: (pad_x, pad_y, pad_x + sw as f32, pad_y + sh as f32),
    };
    let mut canvas = Canvas::transparent(w, h);
    // The grain is counted from the corner of a canvas that reaches equally far on every side.
    let extent = style_extent(style, options.pixel_scale);
    canvas.grain_origin = (
        extent.saturating_sub(padding.left),
        extent.saturating_sub(padding.top),
    );
    composite_layer(&mut canvas, &layer, style, options);
    canvas.to_image()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::mass_fx::style::BlendingOptions;

    /// A value in 0..1 that only depends on `turn`.
    fn dice(turn: u32) -> f32 {
        hash01(turn, turn >> 7, 0x51ED)
    }

    #[test]
    fn a_byte_is_rounded_as_the_maths_library_rounds_it() {
        let mut values = vec![
            0.0f32,
            -0.0,
            f32::NAN,
            -1.0,
            -0.4,
            1e-30,
            0.499_999_97,
            254.5,
            255.0,
        ];
        for whole in 0..=255u32 {
            let half = whole as f32 + 0.5;
            // A whole number, the half above it, and the values right beside the two: where
            // rounding turns, and where a half would go to the even number.
            for value in [whole as f32, half] {
                let bits = value.to_bits();
                values.extend([
                    value,
                    f32::from_bits(bits.saturating_sub(1)),
                    f32::from_bits(bits + 1),
                ]);
            }
            // What a channel holds once it is back from 0..1.
            values.push(whole as f32 / 255.0 * 255.0);
        }
        values.extend((0..200_000).map(|turn| dice(turn) * 255.0));
        for value in values
            .into_iter()
            .filter(|value| value.is_nan() || *value <= 255.0)
        {
            assert_eq!(nearest_byte(value), value.round() as u8, "{value:e}");
        }
    }

    #[test]
    fn the_table_of_bytes_holds_what_dividing_gives() {
        for byte in 0..=255u8 {
            let divided = f32::from(byte) / 255.0;
            assert_eq!(
                UNIT_OF_BYTE[usize::from(byte)].to_bits(),
                divided.to_bits(),
                "{byte}"
            );
        }
    }

    /// A square icon in the middle of a canvas that already holds a picture.
    fn icon_on_a_picture(side: usize) -> (Canvas, Layer) {
        let (from, to) = (side / 2 - 6, side / 2 + 6);
        let mut canvas = Canvas::transparent(side, side);
        for (index, pixel) in canvas.pixels.iter_mut().enumerate() {
            let alpha = 0.2 + 0.8 * dice(index as u32);
            *pixel = [dice(index as u32 + 9000) * alpha, 0.3 * alpha, 0.0, alpha];
        }
        let mut alpha = Plane::filled(side, side, 0.0);
        for y in from..to {
            for x in from..to {
                alpha.data[y * side + x] = 1.0;
            }
        }
        let bounds = (from as f32, from as f32, to as f32, to as f32);
        let layer = Layer {
            color: vec![[0.9, 0.2, 0.1]; side * side],
            alpha,
            bounds,
            frame: (0.0, 0.0, side as f32, side as f32),
        };
        (canvas, layer)
    }

    #[test]
    fn a_pixel_no_effect_reaches_keeps_what_the_canvas_held() {
        let side = 64usize;
        let effects: Vec<Effect> = serde_json::from_value(serde_json::json!([
            { "type": "dropShadow", "distance": 4, "size": 4, "opacity": 80 },
            { "type": "stroke", "size": 3, "color": [0, 0, 255] },
            { "type": "outerGlow", "size": 5, "opacity": 70 },
        ]))
        .expect("effects");
        // At full Opacity such a pixel is passed over; below it, it is blended with itself.
        for opacity in [100u8, 60] {
            let style = MassFxStyle {
                blending: BlendingOptions {
                    opacity,
                    ..BlendingOptions::default()
                },
                effects: effects.clone(),
                ..MassFxStyle::default()
            };
            let (mut canvas, layer) = icon_on_a_picture(side);
            let before = canvas.pixels.clone();
            composite_layer(&mut canvas, &layer, &style, RenderOptions::default());
            let bits = |pixel: Premul| pixel.map(f32::to_bits);
            let same = |x: usize, y: usize| {
                bits(canvas.pixels[y * side + x]) == bits(before[y * side + x])
            };
            for (x, y) in [
                (0, 0),
                (side - 1, 0),
                (3, side - 2),
                (side - 1, side - 1),
                (side / 2, 2),
            ] {
                assert!(same(x, y), "({x}, {y}) at Opacity {opacity}");
            }
            // Beside the icon the stroke is drawn, and on it the icon.
            assert!(
                !same(side / 2 - 8, side / 2),
                "the stroke at Opacity {opacity}"
            );
            assert!(!same(side / 2, side / 2), "the icon at Opacity {opacity}");
        }
    }

    #[test]
    fn a_pass_without_opacity_is_left_out_and_changes_nothing() {
        let side = 48usize;
        let with = |opacity: u32| -> Vec<Effect> {
            serde_json::from_value(serde_json::json!([
                { "type": "stroke", "size": 2, "color": [0, 255, 0] },
                { "type": "innerShadow", "size": 3, "distance": 2, "opacity": opacity },
                { "type": "outerGlow", "size": 6, "opacity": opacity },
                { "type": "colorOverlay", "opacity": opacity, "color": [0, 0, 255] },
            ]))
            .expect("effects")
        };
        let draw = |effects: Vec<Effect>| {
            let style = MassFxStyle {
                effects,
                ..MassFxStyle::default()
            };
            let (mut canvas, layer) = icon_on_a_picture(side);
            composite_layer(&mut canvas, &layer, &style, RenderOptions::default());
            canvas
                .pixels
                .iter()
                .map(|pixel| pixel.map(f32::to_bits))
                .collect::<Vec<_>>()
        };
        let stroke_only: Vec<Effect> = with(0).into_iter().take(1).collect();
        assert_eq!(draw(with(0)), draw(stroke_only));
        assert_ne!(draw(with(0)), draw(with(50)));
    }
}
