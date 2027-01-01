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

use plist::Dictionary;

use crate::core::contracts::SplitterOptions;
use crate::core::discovery::SheetCandidate;
use crate::core::splitter::{split_sheet_candidate_memory, SplitMemoryResult};

/// One frame of a sheet a test writes.
pub struct SheetFrame {
    pub name: String,
    /// The drawing, without a transparent border.
    pub art: RgbaImage,
    pub canvas: (u32, u32),
    /// `spriteOffset`: from the middle of the canvas to the middle of the drawing, y up.
    pub offset: (f32, f32),
}

impl SheetFrame {
    /// A frame whose drawing leaves `border` clear pixels on every side of its canvas. Every
    /// pixel has a color of its own, so a drawing that moved or changed never compares equal.
    pub fn new(name: &str, canvas: (u32, u32), border: u32, seed: u8) -> Self {
        let art = RgbaImage::from_fn(
            canvas.0.saturating_sub(border * 2).max(1),
            canvas.1.saturating_sub(border * 2).max(1),
            |x, y| Rgba([seed, (x * 7 + 3) as u8, (y * 11 + 5) as u8, 255]),
        );
        Self {
            name: name.to_string(),
            art,
            canvas,
            offset: (0.0, 0.0),
        }
    }

    /// A frame for a sprite of the catalog, on the canvas the game gives it at `quality`.
    pub fn of_catalog(name: &str, quality: Quality, seed: u8) -> Self {
        let sprite = catalog().sprite(name).unwrap_or_else(|| panic!("{name}"));
        Self::new(name, sprite.sizes.at(quality), 2, seed)
    }
}

/// Writes `{stem}.png` and `{stem}.plist` as the game stores a sheet, the frames one below the
/// other.
pub fn write_sheet(folder: &Path, stem: &str, frames: &[SheetFrame]) -> SheetCandidate {
    fs::create_dir_all(folder).expect("sheet folder");
    let pair = |a: String, b: String| plist::Value::String(format!("{{{a},{b}}}"));
    let width = frames
        .iter()
        .map(|frame| frame.art.width())
        .max()
        .unwrap_or(1);
    let height: u32 = frames.iter().map(|frame| frame.art.height() + 1).sum();
    let mut atlas = RgbaImage::new(width, height.max(1));
    let mut dict = Dictionary::new();
    let mut y = 0;
    for frame in frames {
        image::imageops::replace(&mut atlas, &frame.art, 0, i64::from(y));
        let (art_w, art_h) = frame.art.dimensions();
        let mut entry = Dictionary::new();
        entry.insert("aliases".to_string(), plist::Value::Array(Vec::new()));
        entry.insert(
            "spriteOffset".to_string(),
            pair(frame.offset.0.to_string(), frame.offset.1.to_string()),
        );
        entry.insert(
            "spriteSize".to_string(),
            pair(art_w.to_string(), art_h.to_string()),
        );
        entry.insert(
            "spriteSourceSize".to_string(),
            pair(frame.canvas.0.to_string(), frame.canvas.1.to_string()),
        );
        entry.insert(
            "textureRect".to_string(),
            plist::Value::String(format!("{{{{0,{y}}},{{{art_w},{art_h}}}}}")),
        );
        entry.insert("textureRotated".to_string(), plist::Value::Boolean(false));
        dict.insert(frame.name.clone(), plist::Value::Dictionary(entry));
        y += art_h + 1;
    }
    let mut metadata = Dictionary::new();
    metadata.insert("format".to_string(), plist::Value::Integer(3.into()));
    metadata.insert(
        "textureFileName".to_string(),
        plist::Value::String(format!("{stem}.png")),
    );
    metadata.insert(
        "size".to_string(),
        pair(atlas.width().to_string(), atlas.height().to_string()),
    );
    let mut root = Dictionary::new();
    root.insert("frames".to_string(), plist::Value::Dictionary(dict));
    root.insert("metadata".to_string(), plist::Value::Dictionary(metadata));

    let png_path = folder.join(format!("{stem}.png"));
    let plist_path = folder.join(format!("{stem}.plist"));
    atlas.save(&png_path).expect("sheet png");
    plist::Value::Dictionary(root)
        .to_file_xml(&plist_path)
        .expect("sheet plist");
    SheetCandidate {
        stem: stem.to_string(),
        relative_dir: PathBuf::new(),
        plist_path,
        png_path,
    }
}

/// Reads a sheet back: its plist and every sprite, each with the middle of its canvas in the
/// middle of the picture.
pub fn open_sheet(folder: &Path, stem: &str) -> SplitMemoryResult {
    let candidate = SheetCandidate {
        stem: stem.to_string(),
        relative_dir: PathBuf::new(),
        plist_path: folder.join(format!("{stem}.plist")),
        png_path: folder.join(format!("{stem}.png")),
    };
    split_sheet_candidate_memory(
        &candidate,
        &SplitterOptions {
            sheet_concurrency: 1,
            skip_icons: false,
        },
        || {},
    )
    .unwrap_or_else(|err| panic!("{stem}: {err}"))
}

/// The canvas a sheet's plist gives a frame.
pub fn canvas_in(sheet: &SplitMemoryResult, name: &str) -> (u32, u32) {
    sheet
        .plist_root
        .as_dictionary()
        .and_then(|root| root.get("frames"))
        .and_then(plist::Value::as_dictionary)
        .and_then(|frames| frames.get(name))
        .and_then(plist::Value::as_dictionary)
        .and_then(crate::core::plist::frame_canvas_size)
        .unwrap_or_else(|| panic!("frame {name}"))
}

/// Every file below `dir` with its bytes, to tell whether a folder was touched.
pub fn snapshot(dir: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
    let mut files = std::collections::BTreeMap::new();
    let mut pending = vec![dir.to_path_buf()];
    while let Some(folder) = pending.pop() {
        for entry in fs::read_dir(&folder).expect("folder").flatten() {
            let path = entry.path();
            if path.is_dir() {
                pending.push(path);
            } else {
                files.insert(path.clone(), fs::read(&path).expect("file"));
            }
        }
    }
    files
}

/// Whether two split sprites look the same in the game: every visible pixel is the same and as
/// far from the middle of the picture, which is the middle of the sprite's canvas. A repack
/// drops clear pixels at a sprite's edges, so a sprite that is larger than its canvas can come
/// back in a smaller picture.
pub fn same_picture(a: &RgbaImage, b: &RgbaImage) -> bool {
    let placed = |image: &RgbaImage| -> std::collections::BTreeMap<(i64, i64), [u8; 4]> {
        let (width, height) = (i64::from(image.width()), i64::from(image.height()));
        image
            .enumerate_pixels()
            .filter(|(_, _, pixel)| pixel[3] > 0)
            // Twice the distance from the middle, so a picture of odd sides has whole numbers.
            .map(|(x, y, pixel)| {
                (
                    (2 * i64::from(x) - width, 2 * i64::from(y) - height),
                    pixel.0,
                )
            })
            .collect()
    };
    placed(a) == placed(b)
}
