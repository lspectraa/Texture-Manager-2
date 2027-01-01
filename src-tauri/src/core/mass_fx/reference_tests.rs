//! Compares the engine with Photoshop's own renders.
//!
//! The reference cases are not part of the repository: each is a Photoshop document split into
//! its layers, their styles and the flattened image Photoshop stored in the file. Point
//! `TM_MASS_FX_REFERENCE_DIR` at a folder of exported cases to run the comparison; without it
//! the test passes without doing anything.
//!
//! A case folder holds `case.json` (canvas size, layers bottom to top, each with a Mass FX
//! style), one `layer_N.png` per layer on the full canvas, and `expected.png`.

use std::fs;
use std::path::{Path, PathBuf};

use image::RgbaImage;
use serde::Deserialize;

use super::blend::rgb_from_u8;
use super::raster::Plane;
use super::render::{composite_layer, Canvas, Layer, RenderOptions};
use super::style::{normalize_style, MassFxStyle};

const REFERENCE_DIR_ENV: &str = "TM_MASS_FX_REFERENCE_DIR";
/// Optional: a folder that receives the engine's render of every case.
const REFERENCE_OUT_ENV: &str = "TM_MASS_FX_REFERENCE_OUT";

#[derive(Deserialize)]
struct Index {
    cases: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    width: usize,
    height: usize,
    #[serde(default)]
    ignored: Vec<Ignored>,
    layers: Vec<CaseLayer>,
}

#[derive(Deserialize)]
struct Ignored {
    #[serde(rename = "box")]
    bounds: [i64; 4],
}

fn pixel_kind() -> String {
    "pixel".to_string()
}

#[derive(Deserialize)]
struct CaseLayer {
    /// `type` for a text layer. Photoshop blends the antialiased edge of text with a gamma of
    /// its own ("Blend Text Colors Using Gamma"), which no sprite has, so those edge pixels are
    /// left out of the comparison.
    #[serde(default = "pixel_kind")]
    kind: String,
    png: String,
    bounds: [f32; 4],
    style: MassFxStyle,
}

/// How far a render is from Photoshop's, in 8-bit levels.
#[derive(Debug, Clone, Copy)]
pub(super) struct Difference {
    pub mean: f64,
    pub max: u8,
    /// Share of the compared pixels that are more than 3 levels off in some channel.
    pub off_by_more_than_3: f64,
    /// Share that is more than 16 levels off.
    pub off_by_more_than_16: f64,
}

fn load_png(path: &Path) -> RgbaImage {
    image::open(path)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", path.display()))
        .to_rgba8()
}

/// The engine's render of a case, and the pixels that are left out of the comparison.
fn render_case(folder: &Path, case: &Case) -> (RgbaImage, Vec<bool>) {
    let (w, h) = (case.width, case.height);
    let mut canvas = Canvas::transparent(w, h);
    let mut left_out = vec![false; w * h];
    for ignored in &case.ignored {
        let [left, top, right, bottom] = ignored.bounds;
        for y in top.max(0)..bottom.min(h as i64) {
            for x in left.max(0)..right.min(w as i64) {
                left_out[y as usize * w + x as usize] = true;
            }
        }
    }
    for entry in &case.layers {
        let pixels = load_png(&folder.join(&entry.png));
        assert_eq!((pixels.width() as usize, pixels.height() as usize), (w, h));
        let mut alpha = Plane::filled(w, h, 0.0);
        let mut color = Vec::with_capacity(w * h);
        for (index, pixel) in pixels.pixels().enumerate() {
            alpha.data[index] = f32::from(pixel.0[3]) / 255.0;
            if entry.kind == "type" && pixel.0[3] > 0 && pixel.0[3] < 255 {
                left_out[index] = true;
            }
            color.push(rgb_from_u8([pixel.0[0], pixel.0[1], pixel.0[2]]));
        }
        let layer = Layer {
            color,
            alpha,
            bounds: (
                entry.bounds[0],
                entry.bounds[1],
                entry.bounds[2],
                entry.bounds[3],
            ),
            frame: (0.0, 0.0, w as f32, h as f32),
        };
        let mut style = entry.style.clone();
        normalize_style(&mut style);
        composite_layer(&mut canvas, &layer, &style, RenderOptions::default());
    }
    (canvas.to_image(), left_out)
}

/// Both pictures over white, which is how a flattened document shows transparency.
fn over_white(pixel: [u8; 4]) -> [f64; 3] {
    let alpha = f64::from(pixel[3]) / 255.0;
    [
        f64::from(pixel[0]) * alpha + 255.0 * (1.0 - alpha),
        f64::from(pixel[1]) * alpha + 255.0 * (1.0 - alpha),
        f64::from(pixel[2]) * alpha + 255.0 * (1.0 - alpha),
    ]
}

fn compare(left_out: &[bool], rendered: &RgbaImage, expected: &RgbaImage) -> Difference {
    let mut total = 0.0f64;
    let mut count = 0u64;
    let mut max = 0.0f64;
    let (mut over_3, mut over_16) = (0u64, 0u64);
    for (x, y, pixel) in rendered.enumerate_pixels() {
        if left_out[(y * rendered.width() + x) as usize] {
            continue;
        }
        let got = over_white(pixel.0);
        let want = over_white(expected.get_pixel(x, y).0);
        let mut worst = 0.0f64;
        for channel in 0..3 {
            let difference = (got[channel] - want[channel]).abs();
            total += difference;
            worst = worst.max(difference);
        }
        count += 1;
        max = max.max(worst);
        if worst > 3.0 {
            over_3 += 1;
        }
        if worst > 16.0 {
            over_16 += 1;
        }
    }
    let count = count.max(1);
    Difference {
        mean: total / (count as f64 * 3.0),
        max: max.round() as u8,
        off_by_more_than_3: over_3 as f64 / count as f64,
        off_by_more_than_16: over_16 as f64 / count as f64,
    }
}

fn reference_dir() -> Option<PathBuf> {
    let dir = PathBuf::from(std::env::var_os(REFERENCE_DIR_ENV)?);
    dir.join("index.json").is_file().then_some(dir)
}

/// Runs every case under the reference folder and returns its name and difference.
pub(super) fn run_reference_cases() -> Option<Vec<(String, Difference)>> {
    let dir = reference_dir()?;
    let index: Index =
        serde_json::from_slice(&fs::read(dir.join("index.json")).unwrap()).expect("index.json");
    let out_dir = std::env::var_os(REFERENCE_OUT_ENV).map(PathBuf::from);
    if let Some(out_dir) = &out_dir {
        fs::create_dir_all(out_dir).unwrap();
    }
    let mut results = Vec::new();
    for name in index.cases {
        let folder = dir.join(&name);
        let case: Case = serde_json::from_slice(&fs::read(folder.join("case.json")).unwrap())
            .unwrap_or_else(|error| panic!("{name}/case.json: {error}"));
        let (rendered, left_out) = render_case(&folder, &case);
        let expected = load_png(&folder.join("expected.png"));
        if let Some(out_dir) = &out_dir {
            rendered.save(out_dir.join(format!("{name}.png"))).unwrap();
        }
        results.push((name, compare(&left_out, &rendered, &expected)));
    }
    Some(results)
}

/// The largest mean difference, in 8-bit levels, a case may have from Photoshop's render, and
/// the largest share of its pixels that may be more than 16 levels off.
fn limits(case: &str) -> (f64, f64) {
    match case {
        // Three bevels lie on one spot here (Chisel Soft Outer Bevel, Chisel Hard Pillow Emboss,
        // Stroke Emboss) and cannot be told apart, so the chisel techniques have no measured
        // model: the ring around the square is up to 42 levels off.
        "effects__effect-enums" => (1.0, 0.03),
        _ => (1.0, 0.01),
    }
}

#[test]
fn engine_matches_photoshop_reference_renders() {
    let Some(results) = run_reference_cases() else {
        eprintln!("{REFERENCE_DIR_ENV} is not set; skipping the Photoshop reference comparison");
        return;
    };
    assert!(!results.is_empty(), "the reference folder holds no cases");
    let mut failures = Vec::new();
    println!(
        "{:<64} {:>7} {:>4} {:>8} {:>8}",
        "case", "mean", "max", ">3", ">16"
    );
    for (name, difference) in &results {
        println!(
            "{:<64} {:>7.3} {:>4} {:>7.2}% {:>7.2}%",
            name,
            difference.mean,
            difference.max,
            difference.off_by_more_than_3 * 100.0,
            difference.off_by_more_than_16 * 100.0
        );
        let (mean_limit, far_limit) = limits(name);
        if difference.mean > mean_limit || difference.off_by_more_than_16 > far_limit {
            failures.push(name.clone());
        }
    }
    assert!(
        failures.is_empty(),
        "{} of {} cases are too far from Photoshop: {failures:?}",
        failures.len(),
        results.len()
    );
}
