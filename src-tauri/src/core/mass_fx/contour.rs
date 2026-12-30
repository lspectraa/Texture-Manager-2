//! Contour curves: the map from an effect's strength to the strength that is drawn.
//!
//! A curve is a list of points as in Photoshop's Contour Editor. Corner points join straight
//! segments; the points between two corners lie on a smooth curve through all of them.

use std::sync::Arc;

use super::raster::round_half_up;
use super::recent::Recent;
use super::style::{Contour, ContourPoint, ContourPreset};

/// Entries of a curve's lookup table, one more than its steps.
const TABLE_STEPS: usize = 1024;

/// A contour ready to be applied.
#[derive(Debug, Clone)]
pub struct ContourCurve {
    /// `None` for the Linear contour, which changes nothing.
    table: Option<Arc<Vec<f32>>>,
}

/// The tables of the contours last drawn: every sprite of a run draws the same few.
static CURVES: Recent<Contour, Vec<f32>> = Recent::new();

const fn corner(x: u8, y: u8) -> ContourPoint {
    ContourPoint { x, y, corner: true }
}

const fn smooth(x: u8, y: u8) -> ContourPoint {
    ContourPoint {
        x,
        y,
        corner: false,
    }
}

/// The points of a preset. Drawn after the shape each name describes; not Adobe's curve data.
pub fn preset_points(preset: ContourPreset) -> Vec<ContourPoint> {
    match preset {
        ContourPreset::Linear | ContourPreset::Custom => vec![corner(0, 0), corner(255, 255)],
        ContourPreset::Cone => vec![corner(0, 0), corner(128, 255), corner(255, 0)],
        ContourPreset::ConeInverted => vec![corner(0, 255), corner(128, 0), corner(255, 255)],
        ContourPreset::CoveDeep => vec![
            corner(0, 0),
            smooth(96, 16),
            smooth(192, 96),
            corner(255, 255),
        ],
        ContourPreset::CoveShallow => vec![corner(0, 0), smooth(128, 72), corner(255, 255)],
        ContourPreset::Gaussian => vec![
            corner(0, 0),
            smooth(64, 20),
            smooth(128, 128),
            smooth(192, 235),
            corner(255, 255),
        ],
        ContourPreset::HalfRound => vec![
            corner(0, 0),
            smooth(32, 120),
            smooth(96, 208),
            smooth(176, 246),
            corner(255, 255),
        ],
        ContourPreset::Ring => vec![
            corner(0, 0),
            smooth(85, 255),
            smooth(170, 0),
            corner(255, 255),
        ],
        ContourPreset::RingDouble => vec![
            corner(0, 0),
            smooth(51, 255),
            smooth(102, 0),
            smooth(153, 255),
            smooth(204, 0),
            corner(255, 255),
        ],
        ContourPreset::RollingSlopeDescending => vec![
            corner(0, 64),
            smooth(64, 255),
            smooth(160, 128),
            corner(255, 0),
        ],
        ContourPreset::RoundedSteps => vec![
            corner(0, 0),
            smooth(40, 16),
            smooth(64, 80),
            smooth(104, 96),
            smooth(128, 160),
            smooth(168, 176),
            smooth(192, 240),
            corner(255, 255),
        ],
        ContourPreset::Sawtooth1 => vec![
            corner(0, 0),
            corner(84, 255),
            corner(85, 0),
            corner(169, 255),
            corner(170, 0),
            corner(255, 255),
        ],
    }
}

/// Second derivatives of the natural cubic spline through `points` (x strictly increasing).
fn spline_curvatures(points: &[(f32, f32)]) -> Vec<f32> {
    let n = points.len();
    let mut curvature = vec![0.0f32; n];
    if n < 3 {
        return curvature;
    }
    let mut upper = vec![0.0f32; n];
    for i in 1..n - 1 {
        let before = points[i].0 - points[i - 1].0;
        let after = points[i + 1].0 - points[i].0;
        let share = before / (before + after);
        let pivot = share * curvature[i - 1] + 2.0;
        curvature[i] = (share - 1.0) / pivot;
        let slope_change =
            (points[i + 1].1 - points[i].1) / after - (points[i].1 - points[i - 1].1) / before;
        upper[i] = (6.0 * slope_change / (before + after) - share * upper[i - 1]) / pivot;
    }
    let mut result = vec![0.0f32; n];
    for i in (1..n - 1).rev() {
        result[i] = curvature[i] * result[i + 1] + upper[i];
    }
    result
}

fn spline_at(points: &[(f32, f32)], curvatures: &[f32], x: f32) -> f32 {
    let mut segment = 0;
    while segment + 2 < points.len() && x > points[segment + 1].0 {
        segment += 1;
    }
    let (x0, y0) = points[segment];
    let (x1, y1) = points[segment + 1];
    let span = x1 - x0;
    if span <= 0.0 {
        return y1;
    }
    let a = (x1 - x) / span;
    let b = (x - x0) / span;
    a * y0
        + b * y1
        + ((a * a * a - a) * curvatures[segment] + (b * b * b - b) * curvatures[segment + 1])
            * span
            * span
            / 6.0
}

/// The points of one smooth stretch of a contour, with the curvature of the spline at each.
type Run = (Vec<(f32, f32)>, Vec<f32>);

fn build_table(points: &[ContourPoint]) -> Vec<f32> {
    let mut sorted: Vec<ContourPoint> = points.to_vec();
    sorted.sort_by_key(|point| point.x);
    sorted.dedup_by_key(|point| point.x);
    if sorted.len() < 2 {
        sorted = preset_points(ContourPreset::Linear);
    }
    // Runs of points between corners; each run is one smooth curve.
    let mut runs: Vec<Run> = Vec::new();
    let mut run: Vec<(f32, f32)> = Vec::new();
    let last = sorted.len() - 1;
    for (index, point) in sorted.iter().enumerate() {
        run.push((f32::from(point.x), f32::from(point.y)));
        let closes = index == last || (point.corner && index > 0);
        if closes && run.len() >= 2 {
            let curvatures = spline_curvatures(&run);
            let restart = *run.last().unwrap();
            runs.push((std::mem::take(&mut run), curvatures));
            run.push(restart);
        }
    }
    let first_x = f32::from(sorted[0].x);
    let last_x = f32::from(sorted[last].x);
    (0..=TABLE_STEPS)
        .map(|step| {
            let x = step as f32 * 255.0 / TABLE_STEPS as f32;
            let y = if x <= first_x {
                f32::from(sorted[0].y)
            } else if x >= last_x {
                f32::from(sorted[last].y)
            } else {
                let (points, curvatures) = runs
                    .iter()
                    .find(|(points, _)| x <= points.last().unwrap().0)
                    .unwrap_or_else(|| runs.last().unwrap());
                spline_at(points, curvatures, x)
            };
            (y / 255.0).clamp(0.0, 1.0)
        })
        .collect()
}

impl ContourCurve {
    pub fn new(contour: &Contour) -> Self {
        if contour.is_linear() {
            return Self { table: None };
        }
        let table = CURVES.get_or_build(contour, || {
            let points = match contour.preset {
                ContourPreset::Custom => contour.points.clone(),
                preset => preset_points(preset),
            };
            build_table(&points)
        });
        Self { table: Some(table) }
    }

    pub fn is_linear(&self) -> bool {
        self.table.is_none()
    }

    /// The curve at `value` (0..1).
    ///
    /// Without Anti-aliased the curve is read at the 256 levels of an 8-bit matte, which is what
    /// puts hard steps on a steep contour; with it the curve is read between them.
    #[inline]
    pub fn apply(&self, value: f32, anti_aliased: bool) -> f32 {
        let Some(table) = &self.table else {
            return value;
        };
        let value = value.clamp(0.0, 1.0);
        let value = if anti_aliased {
            value
        } else {
            round_half_up(value * 255.0) / 255.0
        };
        let position = value * TABLE_STEPS as f32;
        // Never negative, so cutting the fraction off rounds down.
        let index = (position as usize).min(TABLE_STEPS - 1);
        let fraction = position - index as f32;
        table[index] + (table[index + 1] - table[index]) * fraction
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn curve(preset: ContourPreset) -> ContourCurve {
        ContourCurve::new(&Contour::preset(preset))
    }

    #[test]
    fn linear_changes_nothing() {
        let linear = curve(ContourPreset::Linear);
        assert!(linear.is_linear());
        for value in [0.0, 0.123, 0.5, 1.0] {
            assert_eq!(linear.apply(value, false), value);
        }
        let custom = ContourCurve::new(&Contour {
            preset: ContourPreset::Custom,
            points: vec![corner(0, 0), corner(255, 255)],
        });
        assert!(custom.is_linear());
    }

    #[test]
    fn cone_peaks_in_the_middle() {
        let cone = curve(ContourPreset::Cone);
        assert!(cone.apply(0.0, true) < 0.01);
        assert!(cone.apply(128.0 / 255.0, true) > 0.99);
        assert!(cone.apply(1.0, true) < 0.01);
        assert!((cone.apply(64.0 / 255.0, true) - 0.5).abs() < 0.01);
        let inverted = curve(ContourPreset::ConeInverted);
        assert!(inverted.apply(0.0, true) > 0.99);
        assert!(inverted.apply(128.0 / 255.0, true) < 0.01);
    }

    #[test]
    fn smooth_presets_pass_through_their_points_and_stay_in_range() {
        for preset in [
            ContourPreset::CoveDeep,
            ContourPreset::CoveShallow,
            ContourPreset::Gaussian,
            ContourPreset::HalfRound,
            ContourPreset::Ring,
            ContourPreset::RingDouble,
            ContourPreset::RollingSlopeDescending,
            ContourPreset::RoundedSteps,
        ] {
            let built = curve(preset);
            for point in preset_points(preset) {
                let got = built.apply(f32::from(point.x) / 255.0, true);
                assert!(
                    (got - f32::from(point.y) / 255.0).abs() < 0.02,
                    "{preset:?} misses ({}, {}): {got}",
                    point.x,
                    point.y
                );
            }
            for step in 0..=200 {
                let got = built.apply(step as f32 / 200.0, true);
                assert!((0.0..=1.0).contains(&got));
            }
        }
    }

    #[test]
    fn sawtooth_ramps_three_times() {
        let sawtooth = curve(ContourPreset::Sawtooth1);
        for (x, expected) in [(42.0, 0.5), (127.0, 0.5), (212.5, 0.5), (80.0, 0.952)] {
            let got = sawtooth.apply(x / 255.0, true);
            assert!((got - expected).abs() < 0.02, "at {x}: {got}");
        }
        assert!(sawtooth.apply(90.0 / 255.0, true) < 0.1);
    }

    #[test]
    fn gaussian_is_an_s_curve() {
        let gaussian = curve(ContourPreset::Gaussian);
        assert!(gaussian.apply(0.25, true) < 0.25);
        assert!((gaussian.apply(0.5, true) - 0.5).abs() < 0.02);
        assert!(gaussian.apply(0.75, true) > 0.75);
        let mut previous = 0.0;
        for step in 0..=100 {
            let value = gaussian.apply(step as f32 / 100.0, true);
            assert!(value + 1e-4 >= previous, "not rising at {step}");
            previous = value;
        }
    }

    #[test]
    fn without_anti_aliasing_the_curve_is_read_at_8_bit_levels() {
        let cone = curve(ContourPreset::Cone);
        let between = 100.4 / 255.0;
        assert_eq!(cone.apply(between, false), cone.apply(100.0 / 255.0, false));
        assert_ne!(cone.apply(between, true), cone.apply(100.0 / 255.0, true));
    }

    #[test]
    fn custom_points_are_sorted_and_extended_flat() {
        let custom = ContourCurve::new(&Contour {
            preset: ContourPreset::Custom,
            points: vec![corner(200, 255), corner(50, 0)],
        });
        assert_eq!(custom.apply(0.1, true), 0.0);
        assert_eq!(custom.apply(0.9, true), 1.0);
        assert!((custom.apply(125.0 / 255.0, true) - 0.5).abs() < 0.01);
    }
}
