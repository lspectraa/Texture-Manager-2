//! Shared by the Menu Maker tests.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// A folder of its own for one test, removed when the test ends.
pub struct TempDir(PathBuf);

impl TempDir {
    pub fn new(label: &str) -> Self {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "tm2-menu-maker-{label}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        Self(dir)
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

use image::{Rgba, RgbaImage};

/// A PNG file of `image`.
pub fn png_bytes(image: &RgbaImage) -> Vec<u8> {
    crate::core::image_io::encode_rgba_png(image).expect("png")
}

/// A round button drawn in code, for tests and samples: a solid disc with a lighter rim, on a
/// soft shadow that reaches down and to the right. Nothing of the game's art is in it.
pub fn round_button(side: u32, color: [u8; 3]) -> RgbaImage {
    let mut image = RgbaImage::new(side, side);
    let radius = side as f32 * 0.44;
    let center = side as f32 * 0.47;
    for (x, y, pixel) in image.enumerate_pixels_mut() {
        let (dx, dy) = (x as f32 + 0.5 - center, y as f32 + 0.5 - center);
        let distance = (dx * dx + dy * dy).sqrt();
        let shadow = {
            let (sx, sy) = (dx - side as f32 * 0.04, dy - side as f32 * 0.04);
            (sx * sx + sy * sy).sqrt()
        };
        if distance <= radius {
            let rim = distance > radius * 0.88;
            let shade = |value: u8| if rim { value.saturating_add(60) } else { value };
            // One pixel of soft edge.
            let alpha = ((radius - distance).clamp(0.0, 1.0) * 255.0) as u8;
            *pixel = Rgba([
                shade(color[0]),
                shade(color[1]),
                shade(color[2]),
                alpha.max(160),
            ]);
        } else if shadow <= radius {
            *pixel = Rgba([0, 0, 0, 90]);
        }
    }
    image
}

/// A long button drawn in code: a rounded bar with a darker border.
pub fn long_button(width: u32, height: u32, color: [u8; 3]) -> RgbaImage {
    let mut image = RgbaImage::new(width, height);
    let radius = height as f32 * 0.3;
    for (x, y, pixel) in image.enumerate_pixels_mut() {
        let (fx, fy) = (x as f32 + 0.5, y as f32 + 0.5);
        let nearest_x = fx.clamp(radius, width as f32 - radius);
        let nearest_y = fy.clamp(radius, height as f32 - radius);
        let distance = ((fx - nearest_x).powi(2) + (fy - nearest_y).powi(2)).sqrt();
        if distance > radius {
            continue;
        }
        let border = distance > radius - height as f32 * 0.08
            || fx < height as f32 * 0.08
            || fy < height as f32 * 0.08
            || fx > width as f32 - height as f32 * 0.08
            || fy > height as f32 * 0.92;
        let shade = |value: u8| if border { value / 2 } else { value };
        *pixel = Rgba([shade(color[0]), shade(color[1]), shade(color[2]), 255]);
    }
    image
}

use serde_json::{json, Value};

use super::catalog::{catalog, Shape};
use super::compose::{compose, ComposeContext, Composed, Note};
use super::library::{AssetCredit, AssetKind, AssetOrigin, ImportRequest, Library};
use super::project::Project;
use super::resolver::{resolve_sprite, ResolvedButton};
use super::template::TemplateManifest;
use super::text::system_fonts;
use super::Quality;

/// A green disc that is its whole picture: a template whose face is easy to measure.
pub const DISC_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><circle cx="100" cy="100" r="100" fill="#00a050"/></svg>"##;
/// A blue rounded square that is its whole picture.
pub const SQUARE_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" rx="30" fill="#2040c0"/></svg>"##;

/// A game files folder with a library in it, for drawing buttons in tests.
pub struct Studio {
    pub dir: TempDir,
    pub library: Library,
}

impl Studio {
    pub fn new(label: &str) -> Self {
        let dir = TempDir::new(label);
        let library = Library::open(dir.path());
        Self { dir, library }
    }

    fn import(
        &self,
        bytes: &[u8],
        name: &str,
        kind: AssetKind,
        origin: AssetOrigin,
        template: Option<TemplateManifest>,
    ) -> String {
        let request = ImportRequest {
            kind,
            name: None,
            credit: AssetCredit {
                origin,
                ..AssetCredit::default()
            },
            template,
        };
        self.library
            .import_bytes(bytes, name, &request)
            .unwrap_or_else(|err| panic!("{name}: {err}"))
            .id
    }

    /// Adds a template whose face is its whole picture.
    pub fn template(&self, bytes: &[u8], name: &str, shape: Shape) -> String {
        self.import(
            bytes,
            name,
            AssetKind::Template,
            AssetOrigin::OwnWork,
            Some(TemplateManifest::whole(shape)),
        )
    }

    /// Adds a template with the manifest the app suggests for it.
    pub fn suggested_template(&self, bytes: &[u8], name: &str) -> String {
        self.import(bytes, name, AssetKind::Template, AssetOrigin::OwnWork, None)
    }

    pub fn template_with(&self, bytes: &[u8], name: &str, manifest: TemplateManifest) -> String {
        self.import(
            bytes,
            name,
            AssetKind::Template,
            AssetOrigin::OwnWork,
            Some(manifest),
        )
    }

    pub fn asset(&self, bytes: &[u8], name: &str, kind: AssetKind, origin: AssetOrigin) -> String {
        self.import(bytes, name, kind, origin, None)
    }

    pub fn context(&self) -> ComposeContext<'_> {
        ComposeContext {
            library: &self.library,
            fonts: system_fonts(),
            game_files_root: self.dir.path(),
        }
    }

    /// Draws a catalog sprite at UHD on its own canvas.
    pub fn draw(&self, project: &Project, name: &str) -> Result<Composed, Box<Note>> {
        self.draw_at(project, name, Quality::Uhd)
    }

    pub fn draw_at(
        &self,
        project: &Project,
        name: &str,
        quality: Quality,
    ) -> Result<Composed, Box<Note>> {
        let sprite = catalog().sprite(name).unwrap_or_else(|| panic!("{name}"));
        compose(
            &self.context(),
            &resolved(project, name),
            sprite.sizes.at(quality),
            quality,
        )
    }
}

/// A project from the layers in `layers`.
pub fn project_of(layers: Value) -> Project {
    let mut file = json!({ "schema": 1, "id": "t", "name": "T", "catalogVersion": "gd-2.2-1" });
    for (key, value) in layers.as_object().expect("layers") {
        file[key] = value.clone();
    }
    Project::from_json(&file.to_string()).expect("project")
}

pub fn resolved(project: &Project, name: &str) -> ResolvedButton {
    resolve_sprite(project, name).unwrap_or_else(|| panic!("{name} is not in the catalog"))
}

/// The box around the pixels of `image` that are close to `color` and mostly solid: left, top,
/// width, height.
pub fn bounds_of_color(image: &RgbaImage, color: [u8; 3]) -> Option<(u32, u32, u32, u32)> {
    let close = |pixel: &Rgba<u8>| {
        pixel[3] > 200 && (0..3).all(|channel| pixel[channel].abs_diff(color[channel]) <= 40)
    };
    let (mut left, mut top, mut right, mut bottom) = (u32::MAX, u32::MAX, 0u32, 0u32);
    for (x, y, pixel) in image.enumerate_pixels() {
        if close(pixel) {
            left = left.min(x);
            top = top.min(y);
            right = right.max(x);
            bottom = bottom.max(y);
        }
    }
    (left != u32::MAX).then(|| (left, top, right - left + 1, bottom - top + 1))
}
