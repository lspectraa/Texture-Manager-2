//! Gradients: the colour ramp of the Gradient Editor and where Photoshop lays it on a layer.
//!
//! The layout rules (which pixels the ramp starts and ends on) and the Classic, Perceptual,
//! Linear and Smooth interpolation methods follow what Photoshop renders, as the psd-tools
//! project measured it on Photoshop's own output.

use std::sync::Arc;

use super::blend::{hash01, Color};
use super::recent::Recent;
use super::style::{Gradient, GradientFill, GradientMethod, GradientStyle};

/// Entries of a ramp's lookup table, one more than its steps.
const RAMP_STEPS: usize = 2048;
/// Samples per piece of the Smooth method's spline.
const SMOOTH_SAMPLES: usize = 96;
/// End tangents of the Smooth spline, as shares of the end chord: position and colour.
const SMOOTH_END_POSITION: f32 = 0.75;
const SMOOTH_END_COLOR: f32 = 0.45;

/// A box in pixels: left, top, right, bottom. Right and bottom are exclusive.
pub type PixelBox = (f32, f32, f32, f32);

fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

fn linear_to_srgb(c: f32) -> f32 {
    let c = c.clamp(0.0, 1.0);
    if c <= 0.003_130_8 {
        12.92 * c
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

fn srgb_to_oklab(c: Color) -> Color {
    let r = srgb_to_linear(c[0]);
    let g = srgb_to_linear(c[1]);
    let b = srgb_to_linear(c[2]);
    let l = (0.412_221_47 * r + 0.536_332_55 * g + 0.051_445_995 * b).cbrt();
    let m = (0.211_903_5 * r + 0.680_699_5 * g + 0.107_396_96 * b).cbrt();
    let s = (0.088_302_46 * r + 0.281_718_85 * g + 0.629_978_7 * b).cbrt();
    [
        0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s,
        1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s,
        0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s,
    ]
}

fn oklab_to_srgb(c: Color) -> Color {
    let l = c[0] + 0.396_337_78 * c[1] + 0.215_803_76 * c[2];
    let m = c[0] - 0.105_561_346 * c[1] - 0.063_854_17 * c[2];
    let s = c[0] - 0.089_484_18 * c[1] - 1.291_485_5 * c[2];
    let (l, m, s) = (l * l * l, m * m * m, s * s * s);
    [
        linear_to_srgb(4.076_741_7 * l - 3.307_711_6 * m + 0.230_969_94 * s),
        linear_to_srgb(-1.268_438 * l + 2.609_757_4 * m - 0.341_319_38 * s),
        linear_to_srgb(-0.004_196_086_3 * l - 0.703_418_6 * m + 1.707_614_7 * s),
    ]
}

#[derive(Clone, Copy, PartialEq)]
enum Space {
    Srgb,
    LinearRgb,
    Oklab,
}

fn into_space(space: Space, c: Color) -> Color {
    match space {
        Space::Srgb => c,
        Space::LinearRgb => [
            srgb_to_linear(c[0]),
            srgb_to_linear(c[1]),
            srgb_to_linear(c[2]),
        ],
        Space::Oklab => srgb_to_oklab(c),
    }
}

fn out_of_space(space: Space, c: Color) -> Color {
    let out = match space {
        Space::Srgb => c,
        Space::LinearRgb => [
            linear_to_srgb(c[0]),
            linear_to_srgb(c[1]),
            linear_to_srgb(c[2]),
        ],
        Space::Oklab => oklab_to_srgb(c),
    };
    [
        out[0].clamp(0.0, 1.0),
        out[1].clamp(0.0, 1.0),
        out[2].clamp(0.0, 1.0),
    ]
}

/// Where a midpoint puts `u` (0..1 between two stops): the two stops mix half and half at the
/// midpoint, and evenly on either side of it. Measured on Photoshop; 50 percent leaves `u` as it
/// is.
fn through_midpoint(u: f32, midpoint_percent: u8) -> f32 {
    let midpoint = f32::from(midpoint_percent.clamp(5, 95)) / 100.0;
    if u <= 0.0 || u >= 1.0 {
        return u;
    }
    if u < midpoint {
        0.5 * u / midpoint
    } else {
        0.5 + 0.5 * (u - midpoint) / (1.0 - midpoint)
    }
}

/// One value between two stops. Measured on Photoshop: a ramp is a Catmull-Rom spline through
/// its stops, each tangent half the step between the stops on either side, with the end stops
/// standing in for the neighbours they lack. The spline never leaves the range of its two stops,
/// and Smoothness is how much of the spline is mixed into a straight line. For two stops that is
/// a straight mix leaning half the Smoothness toward smoothstep.
#[inline]
fn spline(before: f32, from: f32, to: f32, after: f32, u: f32, smoothness: f32) -> f32 {
    let straight = from + (to - from) * u;
    if smoothness <= 0.0 {
        return straight;
    }
    let (u2, u3) = (u * u, u * u * u);
    let curved = (2.0 * u3 - 3.0 * u2 + 1.0) * from
        + (u3 - 2.0 * u2 + u) * (to - before) / 2.0
        + (3.0 * u2 - 2.0 * u3) * to
        + (u3 - u2) * (after - from) / 2.0;
    let curved = curved.clamp(from.min(to), from.max(to));
    straight + (curved - straight) * smoothness
}

/// Index of the stop that `z` lies after, and how far it is toward the next one.
fn locate(locations: &[f32], z: f32) -> (usize, f32) {
    let last = locations.len() - 1;
    if last == 0 || z <= locations[0] {
        return (0, 0.0);
    }
    if z >= locations[last] {
        return (last, 0.0);
    }
    // The last stop at or before `z`: two stops at one location are a hard edge.
    let mut index = 0;
    while index + 1 < last && locations[index + 1] <= z {
        index += 1;
    }
    let span = locations[index + 1] - locations[index];
    if span <= 0.0 {
        return (index + 1, 0.0);
    }
    (index, ((z - locations[index]) / span).clamp(0.0, 1.0))
}

fn smooth_table(locations: &[f32], colors: &[Color]) -> Option<Vec<(f32, Color)>> {
    // The spline runs through every stop and through the middle of every segment.
    let mut knots: Vec<[f32; 4]> = Vec::new();
    for (index, (&x, color)) in locations.iter().zip(colors).enumerate() {
        let lab = srgb_to_oklab(*color);
        let knot = [x, lab[0], lab[1], lab[2]];
        if index > 0 {
            let before = *knots.last().unwrap();
            if x > before[0] {
                knots.push([
                    (before[0] + knot[0]) / 2.0,
                    (before[1] + knot[1]) / 2.0,
                    (before[2] + knot[2]) / 2.0,
                    (before[3] + knot[3]) / 2.0,
                ]);
            }
        }
        knots.push(knot);
    }
    if knots.len() < 2 {
        return None;
    }
    let chords: Vec<[f32; 4]> = knots
        .windows(2)
        .map(|pair| {
            [
                pair[1][0] - pair[0][0],
                pair[1][1] - pair[0][1],
                pair[1][2] - pair[0][2],
                pair[1][3] - pair[0][3],
            ]
        })
        .collect();
    let flat = |chord: &[f32; 4]| chord[1..].iter().all(|value| value.abs() < 1e-9);
    let ends = [
        SMOOTH_END_POSITION,
        SMOOTH_END_COLOR,
        SMOOTH_END_COLOR,
        SMOOTH_END_COLOR,
    ];
    let scaled = |chord: &[f32; 4]| {
        [
            chord[0] * ends[0],
            chord[1] * ends[1],
            chord[2] * ends[2],
            chord[3] * ends[3],
        ]
    };
    let mut tangents: Vec<[f32; 4]> = Vec::with_capacity(knots.len());
    tangents.push(scaled(&chords[0]));
    for pair in chords.windows(2) {
        let (mut before, mut after) = (pair[0], pair[1]);
        // Each side of a knot weighs by the square root of the other side's length.
        let root_before = before[0].max(0.0).sqrt();
        let root_after = after[0].max(0.0).sqrt();
        let total = root_before + root_after;
        let share = if total > 0.0 { root_after / total } else { 0.5 };
        let (flat_before, flat_after) = (flat(&before), flat(&after));
        if flat_before {
            before = [0.0; 4];
        }
        if flat_after {
            after = [0.0; 4];
        }
        let mut tangent = [0.0f32; 4];
        for channel in 0..4 {
            tangent[channel] = share * before[channel] + (1.0 - share) * after[channel];
        }
        if flat_before || flat_after {
            // A run of one colour keeps its neighbours level.
            tangent[1] = 0.0;
            tangent[2] = 0.0;
            tangent[3] = 0.0;
        }
        tangents.push(tangent);
    }
    tangents.push(scaled(chords.last().unwrap()));

    let mut table: Vec<(f32, Color)> = Vec::with_capacity(chords.len() * SMOOTH_SAMPLES);
    let mut furthest = f32::MIN;
    for piece in 0..chords.len() {
        let (p0, p1) = (knots[piece], knots[piece + 1]);
        let (t0, t1) = (tangents[piece], tangents[piece + 1]);
        for sample in 0..SMOOTH_SAMPLES {
            let t = sample as f32 / (SMOOTH_SAMPLES - 1) as f32;
            let (t2, t3) = (t * t, t * t * t);
            let h00 = 2.0 * t3 - 3.0 * t2 + 1.0;
            let h10 = t3 - 2.0 * t2 + t;
            let h01 = -2.0 * t3 + 3.0 * t2;
            let h11 = t3 - t2;
            let mut point = [0.0f32; 4];
            for channel in 0..4 {
                point[channel] =
                    h00 * p0[channel] + h10 * t0[channel] + h01 * p1[channel] + h11 * t1[channel];
            }
            // Uneven stops can bend the position past its knots or back on itself.
            let position = point[0].clamp(p0[0], p1[0]).max(furthest);
            furthest = position;
            table.push((position, oklab_to_srgb([point[1], point[2], point[3]])));
        }
    }
    Some(table)
}

fn lookup_smooth(table: &[(f32, Color)], z: f32) -> Color {
    let first = table[0];
    let last = table[table.len() - 1];
    if z <= first.0 {
        return first.1;
    }
    if z >= last.0 {
        return last.1;
    }
    let after = table
        .partition_point(|entry| entry.0 <= z)
        .min(table.len() - 1);
    let (x0, c0) = table[after - 1];
    let (x1, c1) = table[after];
    let span = x1 - x0;
    let u = if span > 0.0 { (z - x0) / span } else { 1.0 };
    [
        c0[0] + (c1[0] - c0[0]) * u,
        c0[1] + (c1[1] - c0[1]) * u,
        c0[2] + (c1[2] - c0[2]) * u,
    ]
}

/// A gradient's colours and opacity, ready to be read at any position.
#[derive(Debug, Clone)]
pub struct GradientRamp {
    /// Straight RGB and opacity at `RAMP_STEPS + 1` positions from 0 to 1.
    table: Arc<Vec<[f32; 4]>>,
}

/// The ramps of the gradients last drawn. Every sprite of a run draws the same few gradients,
/// and a ramp takes as long to build as a small sprite takes to draw.
static RAMPS: Recent<(Gradient, GradientMethod), Vec<[f32; 4]>> = Recent::new();

impl GradientRamp {
    pub fn new(gradient: &Gradient, method: GradientMethod) -> Self {
        let key = (gradient.clone(), method);
        Self {
            table: RAMPS.get_or_build(&key, || Self::build(gradient, method)),
        }
    }

    /// The table of a gradient, from its settings alone.
    fn build(gradient: &Gradient, method: GradientMethod) -> Vec<[f32; 4]> {
        let mut color_stops = gradient.color_stops.clone();
        color_stops.sort_by_key(|stop| stop.location);
        let mut opacity_stops = gradient.opacity_stops.clone();
        opacity_stops.sort_by_key(|stop| stop.location);
        if color_stops.is_empty() {
            color_stops = Gradient::default().color_stops;
        }
        if opacity_stops.is_empty() {
            opacity_stops = Gradient::default().opacity_stops;
        }
        let locations: Vec<f32> = color_stops
            .iter()
            .map(|stop| f32::from(stop.location.min(100)) / 100.0)
            .collect();
        let colors: Vec<Color> = color_stops
            .iter()
            .map(|stop| super::blend::rgb_from_u8(stop.color))
            .collect();
        let opacity_locations: Vec<f32> = opacity_stops
            .iter()
            .map(|stop| f32::from(stop.location.min(100)) / 100.0)
            .collect();
        let smoothness = f32::from(gradient.smoothness.min(100)) / 100.0;

        let space = match method {
            GradientMethod::Classic | GradientMethod::Stripes | GradientMethod::Smooth => {
                Space::Srgb
            }
            GradientMethod::Linear => Space::LinearRgb,
            GradientMethod::Perceptual => Space::Oklab,
        };
        let in_space: Vec<Color> = colors.iter().map(|&c| into_space(space, c)).collect();
        let smooth = if method == GradientMethod::Smooth && colors.len() >= 2 {
            smooth_table(&locations, &colors)
        } else {
            None
        };
        let stop_before = |index: usize| index.saturating_sub(1);
        let color_after = |index: usize| (index + 2).min(in_space.len() - 1);
        let opacity_of = |index: usize| f32::from(opacity_stops[index].opacity.min(100)) / 100.0;
        let opacity_after = |index: usize| (index + 2).min(opacity_stops.len() - 1);

        let table: Vec<[f32; 4]> = (0..=RAMP_STEPS)
            .map(|step| {
                let z = step as f32 / RAMP_STEPS as f32;
                let color = if let Some(table) = &smooth {
                    lookup_smooth(table, z)
                } else {
                    let (index, u) = locate(&locations, z);
                    if index + 1 >= in_space.len() || u <= 0.0 {
                        out_of_space(space, in_space[index])
                    } else if method == GradientMethod::Stripes {
                        // No mixing: each colour holds up to the midpoint, then the next begins.
                        let midpoint =
                            f32::from(color_stops[index + 1].midpoint.clamp(5, 95)) / 100.0;
                        colors[if u < midpoint { index } else { index + 1 }]
                    } else {
                        // A stop's midpoint is the one between it and the stop before it.
                        let u = through_midpoint(u, color_stops[index + 1].midpoint);
                        let (before, after) =
                            (in_space[stop_before(index)], in_space[color_after(index)]);
                        let (a, b) = (in_space[index], in_space[index + 1]);
                        out_of_space(
                            space,
                            [
                                spline(before[0], a[0], b[0], after[0], u, smoothness),
                                spline(before[1], a[1], b[1], after[1], u, smoothness),
                                spline(before[2], a[2], b[2], after[2], u, smoothness),
                            ],
                        )
                    }
                };
                let (index, u) = locate(&opacity_locations, z);
                let from = opacity_of(index);
                let opacity = if index + 1 >= opacity_stops.len() || u <= 0.0 {
                    from
                } else {
                    let to = opacity_of(index + 1);
                    let u = through_midpoint(u, opacity_stops[index + 1].midpoint);
                    // Classic curves opacity like the colour; the other methods mix it straight.
                    if method == GradientMethod::Classic {
                        spline(
                            opacity_of(stop_before(index)),
                            from,
                            to,
                            opacity_of(opacity_after(index)),
                            u,
                            smoothness,
                        )
                    } else {
                        from + (to - from) * u
                    }
                };
                [color[0], color[1], color[2], opacity]
            })
            .collect();
        table
    }

    /// Straight RGB and opacity at `z` (0..1).
    #[inline]
    pub fn at(&self, z: f32) -> [f32; 4] {
        let position = z.clamp(0.0, 1.0) * RAMP_STEPS as f32;
        // Never negative, so cutting the fraction off rounds down.
        let index = (position as usize).min(RAMP_STEPS - 1);
        let fraction = position - index as f32;
        let (a, b) = (self.table[index], self.table[index + 1]);
        [
            a[0] + (b[0] - a[0]) * fraction,
            a[1] + (b[1] - a[1]) * fraction,
            a[2] + (b[2] - a[2]) * fraction,
            a[3] + (b[3] - a[3]) * fraction,
        ]
    }
}

fn whole_pixel(x: f32, y: f32) -> (f32, f32) {
    // Rounded down, but not off a pixel that a rounding error misses.
    ((x + 1e-3).floor(), (y + 1e-3).floor())
}

/// Where a gradient's ramp lies on the canvas, and the ramp position of each pixel.
#[derive(Debug, Clone)]
pub struct GradientLayout {
    style: GradientStyle,
    reverse: bool,
    origin: (f32, f32),
    /// The line from the origin to the end of the ramp.
    line: (f32, f32),
    /// The side of a diamond, over its own length squared.
    diamond: (f32, f32),
}

impl GradientLayout {
    /// `bounds` is the box the ramp is laid out on: the icon's own box with Align with Layer,
    /// its frame without.
    pub fn new(fill: &GradientFill, bounds: PixelBox) -> Self {
        let width = (bounds.2 - bounds.0).max(1.0);
        let height = (bounds.3 - bounds.1).max(1.0);
        let scale = f32::from(fill.scale) / 100.0;
        let x = bounds.0 + width * (0.5 + f32::from(fill.offset_x) / 100.0);
        let y = bounds.1 + height * (0.5 + f32::from(fill.offset_y) / 100.0);
        let radians = f32::from(fill.angle).to_radians();
        // Rows run down, so a ramp at 90 degrees ends at the top.
        let (mut dx, mut dy) = (radians.cos(), -radians.sin());
        // The line ends where the box does.
        let half = 0.5 / (dx.abs() / width).max(dy.abs() / height);
        dx *= half;
        dy *= half;

        let centered =
            fill.style != GradientStyle::Linear && fill.style != GradientStyle::ShapeBurst;
        let middle = whole_pixel(x, y);
        let (mut start, mut end) = (whole_pixel(x - dx, y - dy), whole_pixel(x + dx, y + dy));
        if (scale - 1.0).abs() > 1e-6 {
            let across = (dx * scale + 1e-3f32.copysign(dx)).trunc();
            let along = (dy * scale + 1e-3f32.copysign(dy)).trunc();
            start = (middle.0 - across, middle.1 - along);
            end = (middle.0 + across, middle.1 + along);
        }
        let mut origin = if centered { middle } else { start };
        if origin == end {
            // Rounding left no line: fall back to the exact one.
            let (sx, sy) = (dx * scale, dy * scale);
            origin = if centered { (x, y) } else { (x - sx, y - sy) };
            end = (x + sx, y + sy);
        }
        let mut line = (end.0 - origin.0, end.1 - origin.1);
        if line.0 == 0.0 && line.1 == 0.0 {
            line = (1.0, 0.0);
        }

        // The sides of a diamond are nearest to the middle at 45 degrees to the line, at points
        // Photoshop rounds up to whole pixels.
        let (mut side_x, mut side_y) = ((line.0 + line.1) / 2.0, (line.1 - line.0) / 2.0);
        let (whole_x, whole_y) = (side_x.ceil(), side_y.ceil());
        if whole_x != 0.0 || whole_y != 0.0 {
            side_x = whole_x;
            side_y = whole_y;
        }
        let unit = 1.0 / (side_x * side_x + side_y * side_y).max(1e-12);

        Self {
            style: fill.style,
            reverse: fill.reverse,
            origin,
            line,
            diamond: (side_x * unit, side_y * unit),
        }
    }

    /// Position on the ramp (0..1) of the pixel at `(px, py)`. A pixel takes the ramp's value at
    /// its top left corner.
    #[inline]
    pub fn position(&self, px: f32, py: f32) -> f32 {
        let x = px - self.origin.0;
        let y = py - self.origin.1;
        let (dx, dy) = self.line;
        let unit = 1.0 / (dx * dx + dy * dy);
        let along = (x * dx + y * dy) * unit;
        let beside = (y * dx - x * dy) * unit;
        let z = match self.style {
            GradientStyle::Linear | GradientStyle::ShapeBurst => along,
            GradientStyle::Radial => along.hypot(beside),
            GradientStyle::Angle => {
                let turn = if x == 0.0 && y == 0.0 {
                    -dy.atan2(dx)
                } else {
                    (y * dx - x * dy).atan2(x * dx + y * dy)
                };
                (turn / std::f32::consts::TAU).rem_euclid(1.0)
            }
            GradientStyle::Reflected => along.abs(),
            GradientStyle::Diamond => {
                let (side_x, side_y) = self.diamond;
                (x * side_x + y * side_y)
                    .abs()
                    .max((y * side_x - x * side_y).abs())
            }
        };
        let z = z.clamp(0.0, 1.0);
        if self.reverse {
            1.0 - z
        } else {
            z
        }
    }
}

/// The colour of a ramp entry with Dither: a grain of under one 8-bit level that breaks bands.
#[inline]
pub fn dithered(color: Color, x: u32, y: u32) -> Color {
    let grain = (hash01(x, y, 0x0D17_4E55) - 0.5) / 255.0;
    [
        (color[0] + grain).clamp(0.0, 1.0),
        (color[1] + grain).clamp(0.0, 1.0),
        (color[2] + grain).clamp(0.0, 1.0),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::mass_fx::style::{ColorStop, OpacityStop};

    fn black_white() -> Gradient {
        Gradient::two_colors([0, 0, 0], [255, 255, 255])
    }

    fn fill(style: GradientStyle, angle: i16) -> GradientFill {
        GradientFill {
            style,
            angle,
            ..GradientFill::default()
        }
    }

    #[test]
    fn oklab_round_trips() {
        for color in [
            [0.0, 0.0, 0.0],
            [1.0, 1.0, 1.0],
            [0.2, 0.7, 0.4],
            [0.9, 0.1, 0.5],
        ] {
            let back = oklab_to_srgb(srgb_to_oklab(color));
            for channel in 0..3 {
                assert!(
                    (back[channel] - color[channel]).abs() < 2e-3,
                    "{color:?} -> {back:?}"
                );
            }
        }
    }

    #[test]
    fn every_method_starts_and_ends_on_the_stops() {
        for method in [
            GradientMethod::Classic,
            GradientMethod::Perceptual,
            GradientMethod::Linear,
            GradientMethod::Smooth,
            GradientMethod::Stripes,
        ] {
            let ramp = GradientRamp::new(&black_white(), method);
            assert!(ramp.at(0.0)[0] < 0.01, "{method:?}");
            assert!(ramp.at(1.0)[0] > 0.99, "{method:?}");
            assert_eq!(ramp.at(0.5)[3], 1.0);
        }
    }

    #[test]
    fn classic_mixes_srgb_values_and_eases_by_half_the_smoothness() {
        let mut gradient = black_white();
        gradient.smoothness = 0;
        let straight = GradientRamp::new(&gradient, GradientMethod::Classic);
        assert!((straight.at(0.25)[0] - 0.25).abs() < 1e-3);
        gradient.smoothness = 100;
        let eased = GradientRamp::new(&gradient, GradientMethod::Classic);
        // Half way toward smoothstep(0.25) = 0.15625.
        assert!((eased.at(0.25)[0] - 0.203_125).abs() < 1e-3);
        assert!((eased.at(0.5)[0] - 0.5).abs() < 1e-3);
    }

    #[test]
    fn linear_and_perceptual_differ_from_classic_in_the_middle() {
        let mut gradient = black_white();
        gradient.smoothness = 0;
        let classic = GradientRamp::new(&gradient, GradientMethod::Classic).at(0.5)[0];
        let linear = GradientRamp::new(&gradient, GradientMethod::Linear).at(0.5)[0];
        let perceptual = GradientRamp::new(&gradient, GradientMethod::Perceptual).at(0.5)[0];
        assert!((classic - 0.5).abs() < 1e-3);
        // Half the light of white is a much lighter grey than half its sRGB value.
        assert!((linear - 0.735).abs() < 0.01, "{linear}");
        assert!(perceptual < classic, "{perceptual}");
    }

    #[test]
    fn stripes_do_not_mix() {
        let ramp = GradientRamp::new(&black_white(), GradientMethod::Stripes);
        assert_eq!(ramp.at(0.3)[0], 0.0);
        assert_eq!(ramp.at(0.7)[0], 1.0);
    }

    #[test]
    fn a_midpoint_moves_the_half_way_mix() {
        let mut gradient = black_white();
        gradient.smoothness = 0;
        // The midpoint between two stops is stored on the later one.
        gradient.color_stops[1].midpoint = 25;
        let ramp = GradientRamp::new(&gradient, GradientMethod::Classic);
        assert!((ramp.at(0.25)[0] - 0.5).abs() < 2e-3);
        // Past the midpoint the rest of the mix is spread evenly: 0.5 + 0.5 * (0.25 / 0.75).
        assert!((ramp.at(0.5)[0] - 0.666_7).abs() < 2e-3);
    }

    #[test]
    fn several_stops_curve_as_measured_on_photoshop() {
        let stop = |location: u8, midpoint: u8, color: [u8; 3]| ColorStop {
            location,
            midpoint,
            color,
        };
        let gradient = Gradient {
            color_stops: vec![
                stop(12, 50, [255, 0, 0]),
                stop(28, 50, [255, 252, 0]),
                stop(45, 50, [1, 180, 57]),
                stop(60, 60, [0, 234, 255]),
                stop(75, 35, [0, 3, 144]),
                stop(88, 60, [255, 0, 198]),
            ],
            ..black_white()
        };
        let ramp = GradientRamp::new(&gradient, GradientMethod::Classic);
        // Rows of a Photoshop render of this ramp: position, then the colour it shows there.
        let measured: [(f32, [f32; 3]); 6] = [
            (0.375, [109.0, 221.0, 19.0]),
            (0.4, [65.0, 202.0, 28.0]),
            (0.5, [0.0, 194.0, 111.0]),
            (0.65, [0.0, 130.0, 213.0]),
            (0.7, [0.0, 54.0, 168.0]),
            (0.825, [122.0, 0.0, 163.0]),
        ];
        for (position, expected) in measured {
            let got = ramp.at(position);
            for channel in 0..3 {
                assert!(
                    (got[channel] * 255.0 - expected[channel]).abs() <= 1.5,
                    "{position}: {got:?} against {expected:?}"
                );
            }
        }
        // The curve stays between the two stops it joins: green never passes the yellow's 252.
        for step in 280..=450 {
            assert!(ramp.at(step as f32 / 1000.0)[1] <= 252.0 / 255.0 + 1e-4);
        }
    }

    #[test]
    fn two_stops_at_one_location_are_a_hard_edge() {
        let gradient = Gradient {
            color_stops: vec![
                ColorStop {
                    location: 0,
                    midpoint: 50,
                    color: [255, 0, 0],
                },
                ColorStop {
                    location: 50,
                    midpoint: 50,
                    color: [255, 0, 0],
                },
                ColorStop {
                    location: 50,
                    midpoint: 50,
                    color: [0, 0, 255],
                },
                ColorStop {
                    location: 100,
                    midpoint: 50,
                    color: [0, 0, 255],
                },
            ],
            ..black_white()
        };
        let ramp = GradientRamp::new(&gradient, GradientMethod::Classic);
        assert!(ramp.at(0.45)[0] > 0.99 && ramp.at(0.45)[2] < 0.01);
        assert!(ramp.at(0.55)[2] > 0.99 && ramp.at(0.55)[0] < 0.01);
    }

    #[test]
    fn opacity_stops_fade_the_ramp() {
        let gradient = Gradient {
            opacity_stops: vec![
                OpacityStop {
                    location: 0,
                    midpoint: 50,
                    opacity: 100,
                },
                OpacityStop {
                    location: 100,
                    midpoint: 50,
                    opacity: 0,
                },
            ],
            ..black_white()
        };
        let ramp = GradientRamp::new(&gradient, GradientMethod::Perceptual);
        assert_eq!(ramp.at(0.0)[3], 1.0);
        assert!((ramp.at(0.5)[3] - 0.5).abs() < 1e-3);
        assert_eq!(ramp.at(1.0)[3], 0.0);
    }

    #[test]
    fn a_linear_ramp_at_90_degrees_runs_from_the_bottom_row_to_the_top_row() {
        let layout = GradientLayout::new(&fill(GradientStyle::Linear, 90), (0.0, 0.0, 40.0, 20.0));
        assert_eq!(layout.position(5.0, 20.0), 0.0);
        assert_eq!(layout.position(30.0, 0.0), 1.0);
        assert!((layout.position(0.0, 10.0) - 0.5).abs() < 1e-5);
    }

    #[test]
    fn a_linear_ramp_at_0_degrees_runs_left_to_right() {
        let layout = GradientLayout::new(&fill(GradientStyle::Linear, 0), (10.0, 0.0, 50.0, 20.0));
        assert_eq!(layout.position(10.0, 3.0), 0.0);
        assert_eq!(layout.position(50.0, 3.0), 1.0);
        assert!((layout.position(20.0, 3.0) - 0.25).abs() < 1e-5);
    }

    #[test]
    fn reverse_flips_the_ramp_and_scale_shortens_it() {
        let mut reversed = fill(GradientStyle::Linear, 0);
        reversed.reverse = true;
        let layout = GradientLayout::new(&reversed, (0.0, 0.0, 40.0, 20.0));
        assert_eq!(layout.position(0.0, 0.0), 1.0);
        let mut half = fill(GradientStyle::Linear, 0);
        half.scale = 50;
        let layout = GradientLayout::new(&half, (0.0, 0.0, 40.0, 20.0));
        assert_eq!(layout.position(10.0, 0.0), 0.0);
        assert_eq!(layout.position(30.0, 0.0), 1.0);
        assert_eq!(layout.position(0.0, 0.0), 0.0);
    }

    #[test]
    fn radial_reflected_angle_and_diamond_are_centred() {
        let bounds = (0.0, 0.0, 40.0, 40.0);
        let radial = GradientLayout::new(&fill(GradientStyle::Radial, 0), bounds);
        assert_eq!(radial.position(20.0, 20.0), 0.0);
        assert!((radial.position(30.0, 20.0) - 0.5).abs() < 1e-5);
        assert!((radial.position(20.0, 30.0) - 0.5).abs() < 1e-5);
        let reflected = GradientLayout::new(&fill(GradientStyle::Reflected, 0), bounds);
        assert!((reflected.position(10.0, 5.0) - reflected.position(30.0, 5.0)).abs() < 1e-5);
        let angle = GradientLayout::new(&fill(GradientStyle::Angle, 0), bounds);
        assert!(angle.position(30.0, 20.0) < 0.01);
        assert!((angle.position(20.0, 30.0) - 0.25).abs() < 0.01);
        let diamond = GradientLayout::new(&fill(GradientStyle::Diamond, 0), bounds);
        assert_eq!(diamond.position(20.0, 20.0), 0.0);
        assert!((diamond.position(30.0, 20.0) - 0.5).abs() < 0.05);
        assert!((diamond.position(25.0, 25.0) - 0.5).abs() < 0.05);
    }

    #[test]
    fn dither_moves_a_colour_by_less_than_one_level() {
        let color = [0.5, 0.5, 0.5];
        let mut changed = false;
        for x in 0..32 {
            let out = dithered(color, x, 3);
            assert!((out[0] - 0.5).abs() <= 0.5 / 255.0 + 1e-6);
            changed |= out[0] != 0.5;
        }
        assert!(changed);
    }
}
