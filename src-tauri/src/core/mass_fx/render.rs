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

use std::cell::OnceCell;

use image::RgbaImage;

use super::blend::{composite_at, hash01, lerp_premul, rgb_from_u8, Color, Premul};
use super::contour::ContourCurve;
use super::gradient::{dithered, GradientLayout, GradientRamp, PixelBox};
use super::memory::DRAWING_MEMORY;
use super::pattern::PatternSampler;
use super::raster::{
    band, blur_width, choked, grown, inside_distance, outside_distance, signed_distance,
    tent_blur, Plane,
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
        let mut image = RgbaImage::new(self.width as u32, self.height as u32);
        for (pixel, out) in self.pixels.iter().zip(image.pixels_mut()) {
            let alpha = pixel[3].clamp(0.0, 1.0);
            let byte = (alpha * 255.0).round() as u8;
            if byte == 0 {
                out.0 = [0, 0, 0, 0];
                continue;
            }
            let inverse = 1.0 / alpha;
            let channel = |value: f32| ((value * inverse).clamp(0.0, 1.0) * 255.0).round() as u8;
            out.0 = [channel(pixel[0]), channel(pixel[1]), channel(pixel[2]), byte];
        }
        image
    }
}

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

enum Paint {
    Solid(Color),
    PerPixel(Vec<Color>),
}

impl Paint {
    #[inline]
    fn at(&self, index: usize) -> Color {
        match self {
            Paint::Solid(color) => *color,
            Paint::PerPixel(colors) => colors[index],
        }
    }
}

/// One thing to composite: a colour, how much of each pixel it covers, and how it blends.
struct Pass {
    paint: Paint,
    coverage: Vec<f32>,
    mode: BlendMode,
    opacity: f32,
    seed: u32,
}

/// The shape every effect is measured from, with the measurements made at most once.
struct Geometry {
    shape: Plane,
    outside: OnceCell<Plane>,
    inside: OnceCell<Plane>,
    signed: OnceCell<Plane>,
}

impl Geometry {
    fn new(shape: Plane) -> Self {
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
    #[inline]
    fn at(self, index: usize) -> (u32, u32) {
        (
            self.origin.0 + (index % self.width) as u32,
            self.origin.1 + (index / self.width) as u32,
        )
    }
}

struct Context<'a> {
    layer: &'a Layer,
    style: &'a MassFxStyle,
    options: RenderOptions,
    geometry: Geometry,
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

    fn pattern_sampler(&self, fill: &PatternFill) -> PatternSampler {
        let bounds = if fill.link_with_layer {
            self.layer.bounds
        } else {
            self.layer.frame
        };
        PatternSampler::new(fill, (bounds.0, bounds.1), self.options.pixel_scale)
    }

    fn pattern_paint(&self, fill: &PatternFill) -> Paint {
        let sampler = self.pattern_sampler(fill);
        let (w, h) = (self.geometry.shape.width, self.geometry.shape.height);
        let mut colors = Vec::with_capacity(w * h);
        for y in 0..h {
            for x in 0..w {
                let grey = sampler.at(x as f32, y as f32);
                colors.push([grey; 3]);
            }
        }
        Paint::PerPixel(colors)
    }

    /// The colours of a gradient fill and the opacity its ramp has at every pixel.
    fn gradient_paint(&self, fill: &GradientFill, bounds: PixelBox) -> (Paint, Vec<f32>) {
        let ramp = GradientRamp::new(&fill.gradient, fill.method);
        let layout = GradientLayout::new(fill, bounds);
        let (w, h) = (self.geometry.shape.width, self.geometry.shape.height);
        let mut colors = Vec::with_capacity(w * h);
        let mut opacity = Vec::with_capacity(w * h);
        for y in 0..h {
            for x in 0..w {
                let entry = ramp.at(layout.position(x as f32, y as f32));
                let color = [entry[0], entry[1], entry[2]];
                colors.push(if fill.dither {
                    let (grain_x, grain_y) = self.grain.at(y * w + x);
                    dithered(color, grain_x, grain_y)
                } else {
                    color
                });
                opacity.push(entry[3]);
            }
        }
        (Paint::PerPixel(colors), opacity)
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
fn cast_offset(style: &MassFxStyle, shadow: &ShadowEffect, options: RenderOptions) -> (isize, isize) {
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

fn apply_noise(coverage: &mut [f32], grain: Grain, noise: u8, seed: u32) {
    if noise == 0 {
        return;
    }
    let amount = percent(noise);
    for (index, value) in coverage.iter_mut().enumerate() {
        if *value <= 0.0 {
            continue;
        }
        let (x, y) = grain.at(index);
        *value = (*value * (1.0 + amount * (2.0 * hash01(x, y, seed) - 1.0))).clamp(0.0, 1.0);
    }
}

fn apply_contour(coverage: &mut [f32], contour: &ContourCurve, anti_aliased: bool) {
    if contour.is_linear() {
        return;
    }
    for value in coverage {
        *value = contour.apply(*value, anti_aliased);
    }
}

// ---------------------------------------------------------------------------------------------
// Shadows and glows

/// Coverage of a drop shadow on the whole canvas, before the icon knocks it out.
fn drop_shadow_coverage(context: &Context, effect: &ShadowEffect, seed: u32) -> Vec<f32> {
    let size = context.px(effect.size);
    let grow = size * percent(effect.spread);
    let matte = if grow > 0.0 {
        grown(context.geometry.outside(), grow)
    } else {
        context.geometry.shape.clone()
    };
    let blurred = tent_blur(&matte, blur_width(size - grow), 0.0);
    let (dx, dy) = cast_offset(context.style, effect, context.options);
    let mut coverage = blurred.shifted(dx, dy, 0.0).data;
    apply_contour(
        &mut coverage,
        &ContourCurve::new(&effect.contour),
        effect.anti_aliased,
    );
    apply_noise(&mut coverage, context.grain, effect.noise, seed);
    coverage
}

/// Coverage of an inner shadow, as a share of the icon's own pixels.
fn inner_shadow_coverage(context: &Context, effect: &ShadowEffect, seed: u32) -> Vec<f32> {
    let size = context.px(effect.size);
    let grow = size * percent(effect.spread);
    // The shadow is cast by everything that is not the icon, onto the icon.
    let matte = choked(context.geometry.inside(), grow);
    let blurred = tent_blur(&matte, blur_width(size - grow), 1.0);
    let (dx, dy) = cast_offset(context.style, effect, context.options);
    let mut coverage = blurred.shifted(dx, dy, 1.0).data;
    apply_contour(
        &mut coverage,
        &ContourCurve::new(&effect.contour),
        effect.anti_aliased,
    );
    apply_noise(&mut coverage, context.grain, effect.noise, seed);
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
    let raw: Vec<f32> = match effect.technique {
        GlowTechnique::Softer => {
            let matte = if inner {
                choked(distance, grow)
            } else if grow > 0.0 {
                grown(distance, grow)
            } else {
                context.geometry.shape.clone()
            };
            let edge = if inner { 1.0 } else { 0.0 };
            tent_blur(&matte, blur_width(size - grow), edge).data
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
    raw.into_iter()
        .map(|value| {
            let value = if from_center {
                match effect.technique {
                    GlowTechnique::Softer => 1.0 - value,
                    GlowTechnique::Precise => 0.5 - value,
                }
            } else {
                value
            };
            (value * gain).clamp(0.0, 1.0)
        })
        .collect()
}

fn glow_pass(context: &Context, effect: &GlowEffect, inner: bool, seed: u32) -> Pass {
    let mut strength = glow_strength(context, effect, inner);
    apply_contour(
        &mut strength,
        &ContourCurve::new(&effect.contour),
        effect.anti_aliased,
    );
    let paint = match effect.fill {
        GlowFill::Color => {
            apply_noise(&mut strength, context.grain, effect.noise, seed);
            Paint::Solid(rgb_from_u8(effect.color))
        }
        GlowFill::Gradient => {
            // The ramp runs from the strongest part of the glow to where it ends.
            let ramp = GradientRamp::new(&effect.gradient, effect.gradient_method);
            let jitter = percent(effect.jitter);
            let mut colors = Vec::with_capacity(strength.len());
            for (index, value) in strength.iter_mut().enumerate() {
                let mut position = 1.0 - *value;
                if jitter > 0.0 {
                    let (x, y) = context.grain.at(index);
                    position = (position + jitter * hash01(x, y, seed ^ 0x6A77)).rem_euclid(1.0);
                }
                let entry = ramp.at(position);
                colors.push([entry[0], entry[1], entry[2]]);
                *value = entry[3] * (*value / GRADIENT_GLOW_FADE).min(1.0);
            }
            apply_noise(&mut strength, context.grain, effect.noise, seed);
            Paint::PerPixel(colors)
        }
    };
    Pass {
        paint,
        coverage: strength,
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
    let mut coverage = Vec::with_capacity(blurred.data.len());
    for y in 0..h {
        for x in 0..w {
            // Two copies of the blurred shape, moved apart; satin is where they differ.
            let ahead = blurred.at_or(x + dx, y + dy, 0.0);
            let behind = blurred.at_or(x - dx, y - dy, 0.0);
            let difference = (ahead - behind).abs();
            let value = if effect.invert {
                1.0 - difference
            } else {
                difference
            };
            coverage.push(contour.apply(value, effect.anti_aliased));
        }
    }
    Pass {
        paint: Paint::Solid(rgb_from_u8(effect.color)),
        coverage,
        mode: effect.blend_mode,
        opacity: percent(effect.opacity),
        seed,
    }
}

// ---------------------------------------------------------------------------------------------
// Stroke

struct StrokeDraw {
    /// Share of the icon's own pixels the stroke covers.
    inside: Vec<f32>,
    /// Share of the rest of each pixel the stroke covers.
    beside: Vec<f32>,
    /// How far the stroke reaches past the icon's edge, in pixels.
    reach: f32,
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
    let mut inside = Vec::with_capacity(signed.data.len());
    let mut beside = Vec::with_capacity(signed.data.len());
    for (&distance, &region) in signed.data.iter().zip(&shape.data) {
        if size <= 0.0 {
            inside.push(0.0);
            beside.push(0.0);
            continue;
        }
        if hard {
            // Whole pixels only: a pixel is in the stroke when its centre is. Where the icon's
            // own soft edge crosses a pixel the stroke takes all of its side of that pixel, so
            // that no gap opens between the two. A stroke of an odd width that lies across the
            // edge puts its extra pixel outside.
            let on_icon = lo < 0.0 && distance > lo + HARD_EDGE_SLACK;
            let off_icon = hi > 0.0 && distance <= hi + HARD_EDGE_SLACK;
            inside.push(if region > 0.0 && on_icon { 1.0 } else { 0.0 });
            beside.push(if region < 1.0 && off_icon { 1.0 } else { 0.0 });
            continue;
        }
        let coverage = band(distance, lo, hi);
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
        inside.push(if region > 0.0 {
            (overlap / region).min(1.0)
        } else {
            0.0
        });
        let rest = 1.0 - region;
        let outside = (coverage - overlap).min(rest);
        beside.push(if rest > 0.0 {
            (outside / rest).clamp(0.0, 1.0)
        } else {
            0.0
        });
    }
    StrokeDraw {
        inside,
        beside,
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

/// The colours of a stroke and the opacity of its fill at every pixel.
fn stroke_paint(context: &Context, effect: &StrokeEffect, size: f32) -> (Paint, Option<Vec<f32>>) {
    match effect.fill_type {
        StrokeFillType::Color => (Paint::Solid(rgb_from_u8(effect.color)), None),
        StrokeFillType::Pattern => (context.pattern_paint(&effect.pattern), None),
        StrokeFillType::Gradient => {
            let (lo, hi) = stroke_limits(effect, size);
            if effect.gradient.style == GradientStyle::ShapeBurst {
                // The ramp runs across the stroke, from its outer edge to its inner edge.
                let ramp = GradientRamp::new(&effect.gradient.gradient, effect.gradient.method);
                let signed = context.geometry.signed();
                let span = (hi - lo).max(1e-6);
                let mut colors = Vec::with_capacity(signed.data.len());
                let mut opacity = Vec::with_capacity(signed.data.len());
                for (index, &distance) in signed.data.iter().enumerate() {
                    let mut position = ((hi - distance) / span).clamp(0.0, 1.0);
                    if effect.gradient.reverse {
                        position = 1.0 - position;
                    }
                    let entry = ramp.at(position);
                    let color = [entry[0], entry[1], entry[2]];
                    colors.push(if effect.gradient.dither {
                        let (x, y) = context.grain.at(index);
                        dithered(color, x, y)
                    } else {
                        color
                    });
                    opacity.push(entry[3]);
                }
                return (Paint::PerPixel(colors), Some(opacity));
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
            let (paint, opacity) = context.gradient_paint(&effect.gradient, grown);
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

/// Height of the bevel (0..1) and the slope a full rise over one pixel stands for.
fn bevel_height(
    effect: &BevelEmbossEffect,
    style: BevelStyle,
    shape: &Plane,
    signed: &dyn Fn() -> Plane,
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
                tent_blur(&height, chisel_soft_width(size), 0.0)
            } else {
                height
            };
            (height, size)
        }
    }
}

/// Highlights and shadows of a bevel on `shape`. `flip` turns the slope over, as the outside
/// half of a Pillow Emboss needs.
fn bevel_shading(
    context: &Context,
    effect: &BevelEmbossEffect,
    style: BevelStyle,
    shape: &Plane,
    signed: &dyn Fn() -> Plane,
    flip: bool,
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
        let sampler = context.pattern_sampler(&effect.texture);
        let mut amount = f32::from(effect.texture_depth) / 100.0 * TEXTURE_SLOPE;
        if effect.texture_invert {
            amount = -amount;
        }
        // One pixel more on every side: the pattern goes on past the frame, and the slope of a
        // pixel at the rim is measured from there.
        let mut plane = Plane::filled(w + 2, h + 2, 0.0);
        for y in 0..h + 2 {
            for x in 0..w + 2 {
                plane.data[y * (w + 2) + x] = sampler.at(x as f32 - 1.0, y as f32 - 1.0);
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
    let gradient = |plane: &Plane, x: usize, y: usize, edge: f32| -> (f32, f32) {
        let (xi, yi) = (x as isize, y as isize);
        (
            (plane.at_or(xi + 1, yi, edge) - plane.at_or(xi - 1, yi, edge)) / 2.0,
            (plane.at_or(xi, yi + 1, edge) - plane.at_or(xi, yi - 1, edge)) / 2.0,
        )
    };
    // A gloss contour and a texture shade flat ground as well, and the ground around an icon has
    // no end. They are kept to the band the bevel lies in: this far from the icon's edge.
    let band_end = bevel_band(effect, style, size).filter(|_| texture.is_some() || !gloss.is_linear());
    let in_band: Option<Vec<f32>> = band_end.map(|end| {
        signed()
            .data
            .iter()
            .map(|&distance| (end + 0.5 - distance).clamp(0.0, 1.0))
            .collect()
    });

    for y in 0..h {
        for x in 0..w {
            let share = in_band.as_ref().map_or(1.0, |band| band[y * w + x]);
            if share <= 0.0 {
                continue;
            }
            let (hx, hy) = gradient(&height, x, y, ground);
            let (mut gx, mut gy) = (hx * slope, hy * slope);
            if let Some((plane, amount)) = &texture {
                let (tx, ty) = gradient(plane, x + 1, y + 1, 0.0);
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
            let index = y * w + x;
            highlight[index] = (2.0 * value - 1.0).max(0.0) * share;
            shadow[index] = (1.0 - 2.0 * value).max(0.0) * share;
        }
    }

    let width = soften_width(effect.soften, context.options.pixel_scale);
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

fn bevel_passes(shading: BevelShading, effect: &BevelEmbossEffect, mask: Option<&[f32]>, seed: u32) -> [Pass; 2] {
    let masked = |mut coverage: Vec<f32>| {
        if let Some(mask) = mask {
            for (value, &share) in coverage.iter_mut().zip(mask) {
                *value *= share;
            }
        }
        coverage
    };
    [
        Pass {
            paint: Paint::Solid(rgb_from_u8(effect.highlight_color)),
            coverage: masked(shading.highlight),
            mode: effect.highlight_mode,
            opacity: percent(effect.highlight_opacity),
            seed,
        },
        Pass {
            paint: Paint::Solid(rgb_from_u8(effect.shadow_color)),
            coverage: masked(shading.shadow),
            mode: effect.shadow_mode,
            opacity: percent(effect.shadow_opacity),
            seed: seed ^ 0x5AD0,
        },
    ]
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
    inside: Vec<f32>,
    /// The same for the rest of each pixel.
    beside: Vec<f32>,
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

    let strokes: Vec<StrokeLayer> = bottom_up()
        .filter_map(|(index, effect)| match effect {
            Effect::Stroke(stroke) => {
                let draw = stroke_draw(context, stroke);
                let (paint, fill_opacity) = stroke_paint(context, stroke, context.px(stroke.size));
                let filled = |band: &[f32]| -> Vec<f32> {
                    match &fill_opacity {
                        Some(opacity) => band.iter().zip(opacity).map(|(&c, &o)| c * o).collect(),
                        None => band.to_vec(),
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
    // that is not opaque.
    let stroke_cut: Option<Vec<f32>> = (!strokes.is_empty()).then(|| {
        let mut kept = vec![1.0f32; context.geometry.shape.data.len()];
        for stroke in &strokes {
            let opacity = percent(stroke.effect.opacity);
            for (value, &covered) in kept.iter_mut().zip(&stroke.beside) {
                let shown = 1.0 - covered * opacity;
                *value *= if shown > 1e-6 {
                    ((1.0 - covered) / shown).min(1.0)
                } else {
                    0.0
                };
            }
        }
        kept
    });

    for (index, effect) in bottom_up() {
        if let Effect::DropShadow(shadow) = effect {
            let coverage = drop_shadow_coverage(context, shadow, seed_of(*index));
            let paint = || Paint::Solid(rgb_from_u8(shadow.color));
            if shadow.layer_knocks_out {
                let coverage = match &stroke_cut {
                    Some(kept) => coverage
                        .iter()
                        .zip(kept)
                        .map(|(&value, &kept)| value * kept)
                        .collect(),
                    None => coverage,
                };
                passes.outer.push(Pass {
                    paint: paint(),
                    coverage,
                    mode: shadow.blend_mode,
                    opacity: percent(shadow.opacity),
                    seed: seed_of(*index),
                });
            } else {
                passes.under.push(Pass {
                    paint: paint(),
                    coverage: coverage.clone(),
                    mode: shadow.blend_mode,
                    opacity: percent(shadow.opacity),
                    seed: seed_of(*index),
                });
                passes.outer.push(Pass {
                    paint: paint(),
                    coverage,
                    mode: shadow.blend_mode,
                    opacity: percent(shadow.opacity),
                    seed: seed_of(*index),
                });
            }
        }
    }
    for (index, effect) in bottom_up() {
        if let Effect::OuterGlow(glow) = effect {
            passes.outer.push(glow_pass(context, glow, false, seed_of(*index)));
        }
    }

    for (index, effect) in bottom_up() {
        if let Effect::PatternOverlay(overlay) = effect {
            let count = context.geometry.shape.data.len();
            passes.interior.push(Pass {
                paint: context.pattern_paint(&overlay.fill),
                coverage: vec![1.0; count],
                mode: overlay.blend_mode,
                opacity: percent(overlay.opacity),
                seed: seed_of(*index),
            });
        }
    }
    for (index, effect) in bottom_up() {
        if let Effect::GradientOverlay(overlay) = effect {
            let bounds = context.gradient_bounds(&overlay.fill);
            let (paint, coverage) = context.gradient_paint(&overlay.fill, bounds);
            passes.interior.push(Pass {
                paint,
                coverage,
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
                coverage: vec![1.0; context.geometry.shape.data.len()],
                mode: overlay.blend_mode,
                opacity: percent(overlay.opacity),
                seed: seed_of(*index),
            });
        }
    }
    for (index, effect) in bottom_up() {
        if let Effect::Satin(satin) = effect {
            passes.interior.push(satin_pass(context, satin, seed_of(*index)));
        }
    }
    for (index, effect) in bottom_up() {
        if let Effect::InnerGlow(glow) = effect {
            passes.interior.push(glow_pass(context, glow, true, seed_of(*index)));
        }
    }

    for (index, effect) in bottom_up() {
        if let Effect::InnerShadow(shadow) = effect {
            passes.inner.push(Pass {
                paint: Paint::Solid(rgb_from_u8(shadow.color)),
                coverage: inner_shadow_coverage(context, shadow, seed_of(*index)),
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
        let shape = &context.geometry.shape;
        let signed = || context.geometry.signed().clone();
        match bevel.style {
            BevelStyle::InnerBevel => {
                let shading = bevel_shading(context, bevel, bevel.style, shape, &signed, false);
                passes.inner.extend(bevel_passes(shading, bevel, None, seed));
            }
            BevelStyle::OuterBevel => {
                let shading = bevel_shading(context, bevel, bevel.style, shape, &signed, false);
                passes.outer.extend(bevel_passes(shading, bevel, None, seed));
            }
            BevelStyle::Emboss => {
                let shading = bevel_shading(context, bevel, bevel.style, shape, &signed, false);
                let again = BevelShading {
                    highlight: shading.highlight.clone(),
                    shadow: shading.shadow.clone(),
                };
                passes.inner.extend(bevel_passes(shading, bevel, None, seed));
                passes.outer.extend(bevel_passes(again, bevel, None, seed));
            }
            BevelStyle::PillowEmboss => {
                // The icon rises from its edge and so does everything around it.
                let inside = bevel_shading(context, bevel, bevel.style, shape, &signed, false);
                let around = bevel_shading(context, bevel, bevel.style, shape, &signed, true);
                passes.inner.extend(bevel_passes(inside, bevel, None, seed));
                passes.outer.extend(bevel_passes(around, bevel, None, seed));
            }
            BevelStyle::StrokeEmboss => stroke_emboss = Some((index, bevel)),
        }
    }

    // The bevel of a Stroke Emboss is kept to the pixels of the topmost stroke.
    let embossed = strokes
        .last()
        .map(|stroke| (stroke.draw.reach, stroke.draw.inside.clone(), stroke.draw.beside.clone()));

    for stroke in strokes {
        let effect = stroke.effect;
        let paint_beside = match &stroke.paint {
            Paint::Solid(color) => Paint::Solid(*color),
            Paint::PerPixel(colors) => Paint::PerPixel(colors.clone()),
        };
        passes.strokes.push(StrokePass {
            pass: Pass {
                paint: stroke.paint,
                coverage: stroke.inside,
                mode: effect.blend_mode,
                opacity: percent(effect.opacity),
                seed: seed_of(stroke.index),
            },
            replaces: !effect.overprint,
        });
        passes.outer.push(Pass {
            paint: paint_beside,
            coverage: stroke.beside,
            mode: effect.blend_mode,
            opacity: percent(effect.opacity),
            seed: seed_of(stroke.index),
        });
    }

    if let (Some((index, bevel)), Some((reach, inside, beside))) = (stroke_emboss, embossed) {
        let outline = if reach > 0.0 {
            grown(context.geometry.outside(), reach)
        } else {
            context.geometry.shape.clone()
        };
        let signed = || {
            let outside = outside_distance(&outline);
            let inside = inside_distance(&outline);
            signed_distance(&outline, &outside, &inside)
        };
        let seed = seed_of(index);
        let shading = bevel_shading(context, bevel, BevelStyle::StrokeEmboss, &outline, &signed, false);
        let again = BevelShading {
            highlight: shading.highlight.clone(),
            shadow: shading.shadow.clone(),
        };
        passes
            .top
            .extend(bevel_passes(shading, bevel, Some(&inside), seed));
        passes
            .outer
            .extend(bevel_passes(again, bevel, Some(&beside), seed));
    }
    passes
}

/// Composites `layer` with `style` onto `canvas`.
pub fn composite_layer(canvas: &mut Canvas, layer: &Layer, style: &MassFxStyle, options: RenderOptions) {
    let (w, h) = (canvas.width, canvas.height);
    debug_assert_eq!(layer.alpha.width, w);
    debug_assert_eq!(layer.alpha.height, h);
    let blending = &style.blending;
    let shape = if blending.transparency_shapes_layer {
        layer.alpha.clone()
    } else {
        // Without Transparency Shapes Layer the effects treat the icon's whole box as the shape.
        let mut plane = Plane::filled(w, h, 0.0);
        let (x0, y0, x1, y1) = layer.bounds;
        for y in (y0.max(0.0) as usize)..(y1.max(0.0) as usize).min(h) {
            for x in (x0.max(0.0) as usize)..(x1.max(0.0) as usize).min(w) {
                plane.data[y * w + x] = 1.0;
            }
        }
        plane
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

    for y in 0..h {
        for x in 0..w {
            let index = y * w + x;
            let region = shape.data[index];
            let base = canvas.pixels[index];
            let (px, py) = context.grain.at(index);

            // The layer's Opacity fades the icon and its effects as one picture, so everything is
            // composited at full strength first.
            let mut beside = base;
            if region < 1.0 {
                for pass in &passes.outer {
                    let alpha = pass.coverage[index] * pass.opacity;
                    if alpha > 0.0 {
                        beside =
                            composite_at(beside, pass.paint.at(index), alpha, pass.mode, px, py, pass.seed);
                    }
                }
                if opacity < 1.0 {
                    beside = lerp_premul(base, beside, opacity);
                }
            }

            let result = if region > 0.0 {
                let mut under = base;
                for pass in &passes.under {
                    let alpha = pass.coverage[index] * pass.opacity;
                    if alpha > 0.0 {
                        under =
                            composite_at(under, pass.paint.at(index), alpha, pass.mode, px, py, pass.seed);
                    }
                }
                let own = (layer.alpha.data[index] / region).min(1.0);
                let color = layer.color[index];
                let mut on = under;
                if blending.blend_interior_effects_as_group {
                    // The interior effects blend with the icon, then the result blends as one.
                    let mut group: Premul = [color[0] * own, color[1] * own, color[2] * own, own];
                    for pass in &passes.interior {
                        let alpha = pass.coverage[index] * pass.opacity;
                        if alpha > 0.0 {
                            group = composite_at(
                                group,
                                pass.paint.at(index),
                                alpha,
                                pass.mode,
                                px,
                                py,
                                pass.seed,
                            );
                        }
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
                    on = composite_at(on, color, own * fill, blending.blend_mode, px, py, layer_seed);
                    for pass in &passes.interior {
                        let alpha = pass.coverage[index] * pass.opacity;
                        if alpha > 0.0 {
                            on = composite_at(on, pass.paint.at(index), alpha, pass.mode, px, py, pass.seed);
                        }
                    }
                }
                for pass in &passes.inner {
                    let alpha = pass.coverage[index] * pass.opacity;
                    if alpha > 0.0 {
                        on = composite_at(on, pass.paint.at(index), alpha, pass.mode, px, py, pass.seed);
                    }
                }
                // What the pixel would hold without the icon's own pixels and the effects on
                // them: this is what a stroke without Overprint is blended with.
                let mut bare = under;
                for stroke in &passes.strokes {
                    let pass = &stroke.pass;
                    let covered = pass.coverage[index].min(1.0);
                    // A stroke with no opacity at all does nothing, not even replace the icon.
                    if covered <= 0.0 || pass.opacity <= 0.0 {
                        continue;
                    }
                    let paint = pass.paint.at(index);
                    let alpha = covered * pass.opacity;
                    if stroke.replaces {
                        let replaced =
                            composite_at(bare, paint, pass.opacity, pass.mode, px, py, pass.seed);
                        on = lerp_premul(on, replaced, covered);
                    } else {
                        on = composite_at(on, paint, alpha, pass.mode, px, py, pass.seed);
                    }
                    bare = composite_at(bare, paint, alpha, pass.mode, px, py, pass.seed);
                }
                for pass in &passes.top {
                    let alpha = pass.coverage[index] * pass.opacity;
                    if alpha > 0.0 {
                        on = composite_at(on, pass.paint.at(index), alpha, pass.mode, px, py, pass.seed);
                    }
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
            if !blending.channels.r {
                out[0] = base[0];
            }
            if !blending.channels.g {
                out[1] = base[1];
            }
            if !blending.channels.b {
                out[2] = base[2];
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
    shadows.max(Padding::even(room.min(style_extent(style, options.pixel_scale))))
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
    for (y, row) in sprite.as_raw().chunks_exact(sw * 4).enumerate() {
        let start = (y + pad_y) * w + pad_x;
        for (x, pixel) in row.as_chunks::<4>().0.iter().enumerate() {
            alpha.data[start + x] = f32::from(pixel[3]) / 255.0;
            color[start + x] = rgb_from_u8([pixel[0], pixel[1], pixel[2]]);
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
