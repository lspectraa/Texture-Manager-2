//! The pictures a user added: templates, symbols and finished art.
//!
//! Each is a file in `{game files}/menu-maker/library`, named after the SHA-256 of what it is
//! used as and its content, with a record beside it: what it is, who made it, and for a template
//! its manifest. The same picture added twice is one file. A project only holds the id.
//!
//! **Where the art comes from.** The app cannot know who drew a picture. It asks, and writes the
//! answer down: the user's own work, a free license (with author, license and link), permission
//! from the author, or "not sure". "Not sure" is allowed: the picture can be used, and every
//! pack made with it says so in its report, its credits and its provenance file.
//!
//! A PNG, JPEG or WebP is decoded and written again as a PNG by the app, so nothing but pixels
//! is kept. An SVG is kept as it is and is read within the limits of [`super::svg`].

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use image::{ImageReader, Limits, RgbaImage};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::project::{write_whole, MENU_MAKER_DIR};
use super::settings::is_asset_id;
use super::svg::{SvgImage, MAX_RENDER_SIDE, TEMPLATE_LIMITS};
use super::template::{suggest_manifest, TemplateManifest};
use super::{now_rfc3339, sha256_hex};
use crate::core::errors::AppError;
use crate::core::image_io::encode_rgba_png;
use crate::core::safe_fs::{
    ensure_canonical_under_root, ensure_readable_image_file, MAX_IMAGE_BYTES,
};

pub const LIBRARY_DIR: &str = "library";
pub const ASSET_SCHEMA: u32 = 1;
pub const MAX_ASSETS: usize = 2_000;
const MAX_NAME_CHARS: usize = 80;
const MAX_CREDIT_CHARS: usize = 300;
/// More than enough to decode a picture of the largest size, whatever its format.
const MAX_DECODING_BYTES: u64 = 256 * 1024 * 1024;
const MAX_RECORD_BYTES: u64 = 256 * 1024;

const NOT_A_PICTURE_MESSAGE: &str =
    "This file is not a PNG, JPEG, WebP or SVG picture the app can read.";
const TOO_LARGE_MESSAGE: &str = "A picture for a button can be at most 4096 x 4096 pixels.";
const EMPTY_MESSAGE: &str = "This picture is empty.";
const TOO_MANY_MESSAGE: &str =
    "The library is full. Remove a picture you no longer use before you add another.";
const UNKNOWN_ID_MESSAGE: &str = "This is not the id of a picture in the library.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssetKind {
    Template,
    /// Written as `icon` at first; that name is still read.
    #[serde(alias = "icon")]
    Symbol,
    /// A finished picture that is a button as it is.
    Art,
}

impl AssetKind {
    fn tag(self) -> &'static str {
        match self {
            AssetKind::Template => "template",
            // The tag is part of a picture's id, so it keeps the word symbols had at first:
            // the ids of pictures already in a library, and the projects naming them, stay good.
            AssetKind::Symbol => "icon",
            AssetKind::Art => "art",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssetFormat {
    Png,
    Svg,
}

impl AssetFormat {
    fn extension(self) -> &'static str {
        match self {
            AssetFormat::Png => "png",
            AssetFormat::Svg => "svg",
        }
    }
}

/// What the user said about where a picture comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssetOrigin {
    /// "I made it."
    OwnWork,
    /// "It has a free license." Needs the author, the license and a link.
    FreeLicense,
    /// "I have permission." Needs the author and a note.
    Permission,
    /// "I'm not sure." Allowed, and reported wherever the picture is used.
    #[default]
    Unknown,
}

/// Who made a picture and under what terms, as the user typed it. Never a file path or an
/// account name: packs are shared in public.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AssetCredit {
    pub origin: AssetOrigin,
    pub author: String,
    /// An SPDX id such as `CC-BY-4.0`, or the license's name.
    pub license: String,
    /// A link to where the picture is published.
    pub source: String,
    pub note: String,
}

impl AssetCredit {
    /// Why the credit is not enough for its origin.
    pub fn check(&self) -> Result<(), &'static str> {
        let fields = [&self.author, &self.license, &self.source, &self.note];
        if fields.iter().any(|text| {
            text.chars().count() > MAX_CREDIT_CHARS || text.chars().any(char::is_control)
        }) {
            return Err("a credit line has up to 300 characters and no line breaks");
        }
        let has = |text: &String| !text.trim().is_empty();
        match self.origin {
            AssetOrigin::FreeLicense
                if !(has(&self.author) && has(&self.license) && has(&self.source)) =>
            {
                Err("art under a free license needs its author, its license and a link to it")
            }
            AssetOrigin::Permission if !(has(&self.author) && has(&self.note)) => {
                Err("art used with permission needs its author and a note about the permission")
            }
            _ => Ok(()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRecord {
    pub schema: u32,
    pub id: String,
    pub kind: AssetKind,
    pub format: AssetFormat,
    pub name: String,
    /// Pixels of a PNG, or the size an SVG gives itself.
    pub width: u32,
    pub height: u32,
    /// The SHA-256 of the stored file.
    pub sha256: String,
    #[serde(default)]
    pub credit: AssetCredit,
    #[serde(default)]
    pub added_at: String,
    /// For a template.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub template: Option<TemplateManifest>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

/// What is asked when a picture is added.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRequest {
    pub kind: AssetKind,
    /// Left out: the name of the file.
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub credit: AssetCredit,
    /// For a template. Left out: suggested from the picture.
    #[serde(default)]
    pub template: Option<TemplateManifest>,
}

/// What can be changed about a picture later. A field left out stays.
#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AssetUpdate {
    pub name: Option<String>,
    pub credit: Option<AssetCredit>,
    pub template: Option<TemplateManifest>,
}

/// A picture of the library, ready to be drawn.
pub enum AssetArt {
    Raster(RgbaImage),
    Vector(Box<SvgImage>),
}

impl AssetArt {
    /// Pixels of a PNG, or the units of an SVG.
    pub fn size(&self) -> (f32, f32) {
        match self {
            AssetArt::Raster(image) => (image.width() as f32, image.height() as f32),
            AssetArt::Vector(svg) => svg.size(),
        }
    }
}

pub struct LoadedAsset {
    pub record: AssetRecord,
    pub art: AssetArt,
}

/// The user's library in one game files folder.
pub struct Library {
    root: PathBuf,
    loaded: Mutex<HashMap<String, Arc<LoadedAsset>>>,
}

fn clean_name(name: &str) -> String {
    let plain: String = name
        .chars()
        .filter(|character| !character.is_control())
        .take(MAX_NAME_CHARS)
        .collect();
    let plain = plain.trim();
    if plain.is_empty() {
        "Untitled".to_string()
    } else {
        plain.to_string()
    }
}

fn looks_like_svg(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(4096)];
    let text = String::from_utf8_lossy(head);
    let text = text.trim_start_matches('\u{feff}').trim_start();
    text.starts_with("<svg")
        || (text.starts_with("<?xml") || text.starts_with("<!")) && text.contains("<svg")
}

/// Reads a picture by what is in it, whatever its file is called. Its size is checked before any
/// pixel is decoded.
fn decode_raster(bytes: &[u8]) -> Result<RgbaImage, AppError> {
    let not_a_picture = |_| AppError::InvalidOperation(NOT_A_PICTURE_MESSAGE);
    let reader = || ImageReader::new(Cursor::new(bytes)).with_guessed_format();
    let (width, height) = reader()?.into_dimensions().map_err(not_a_picture)?;
    if width > MAX_RENDER_SIDE || height > MAX_RENDER_SIDE {
        return Err(AppError::InvalidOperation(TOO_LARGE_MESSAGE));
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_RENDER_SIDE);
    limits.max_image_height = Some(MAX_RENDER_SIDE);
    limits.max_alloc = Some(MAX_DECODING_BYTES);
    let mut reader = reader()?;
    reader.limits(limits);
    let image = reader.decode().map_err(not_a_picture)?.into_rgba8();
    if image.pixels().all(|pixel| pixel[3] == 0) {
        return Err(AppError::InvalidOperation(EMPTY_MESSAGE));
    }
    Ok(image)
}

impl Library {
    /// The library under `root`, the game files folder.
    pub fn open(root: &Path) -> Self {
        Self {
            root: root.to_path_buf(),
            loaded: Mutex::new(HashMap::new()),
        }
    }

    fn dir(&self) -> PathBuf {
        self.root.join(MENU_MAKER_DIR).join(LIBRARY_DIR)
    }

    fn loaded(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<LoadedAsset>>> {
        self.loaded
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A plain file of the library. A link in its place, or one that leads out of the game files
    /// folder, is not followed.
    fn stored(&self, name: &str, max_bytes: u64) -> Option<PathBuf> {
        let path = self.dir().join(name);
        let metadata = fs::symlink_metadata(&path).ok()?;
        if !metadata.is_file() || metadata.len() > max_bytes {
            return None;
        }
        ensure_canonical_under_root(&path, &self.root).ok()
    }

    pub fn record(&self, id: &str) -> Option<AssetRecord> {
        if !is_asset_id(id) {
            return None;
        }
        let path = self.stored(&format!("{id}.json"), MAX_RECORD_BYTES)?;
        let record: AssetRecord = serde_json::from_str(&fs::read_to_string(path).ok()?).ok()?;
        (record.schema == ASSET_SCHEMA && record.id == id).then_some(record)
    }

    /// Every picture of the library, newest first. One whose record or file is gone is left out.
    pub fn list(&self) -> Vec<AssetRecord> {
        let Ok(entries) = fs::read_dir(self.dir()) else {
            return Vec::new();
        };
        let mut records: Vec<AssetRecord> = entries
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name();
                let id = name.to_str()?.strip_suffix(".json")?;
                let record = self.record(id)?;
                let file = format!("{id}.{}", record.format.extension());
                self.stored(&file, MAX_IMAGE_BYTES).map(|_| record)
            })
            .collect();
        records.sort_by(|a, b| {
            b.added_at
                .cmp(&a.added_at)
                .then_with(|| a.name.cmp(&b.name))
                .then_with(|| a.id.cmp(&b.id))
        });
        records
    }

    /// Adds the picture in `bytes`. `file_name` only gives it a name.
    pub fn import_bytes(
        &self,
        bytes: &[u8],
        file_name: &str,
        request: &ImportRequest,
    ) -> Result<AssetRecord, AppError> {
        request.credit.check().map_err(AppError::InvalidOperation)?;
        if request.template.is_some() && request.kind != AssetKind::Template {
            return Err(AppError::InvalidOperation("only a template has a manifest"));
        }
        if bytes.len() as u64 > MAX_IMAGE_BYTES {
            return Err(AppError::InvalidOperation(TOO_LARGE_MESSAGE));
        }

        // What is stored, its size, and a picture to suggest a template's face from.
        let (format, stored, width, height, look): (_, Vec<u8>, u32, u32, RgbaImage) =
            if looks_like_svg(bytes) {
                let text = std::str::from_utf8(bytes)
                    .map_err(|_| AppError::InvalidOperation(NOT_A_PICTURE_MESSAGE))?;
                let svg = SvgImage::parse(text, TEMPLATE_LIMITS)?;
                let (w, h) = svg.size();
                if svg.drawn_bounds().is_none() {
                    return Err(AppError::InvalidOperation(EMPTY_MESSAGE));
                }
                let shrink = (512.0 / w.max(h)).min(1.0);
                let look = svg.render_stretched(
                    ((w * shrink).round() as u32).max(1),
                    ((h * shrink).round() as u32).max(1),
                )?;
                (
                    AssetFormat::Svg,
                    bytes.to_vec(),
                    w.round().max(1.0) as u32,
                    h.round().max(1.0) as u32,
                    look,
                )
            } else {
                let image = decode_raster(bytes)?;
                let (w, h) = image.dimensions();
                (AssetFormat::Png, encode_rgba_png(&image)?, w, h, image)
            };

        let template = match (request.kind, &request.template) {
            (AssetKind::Template, Some(manifest)) => Some(manifest.clone()),
            (AssetKind::Template, None) => Some(suggest_manifest(&look)),
            _ => None,
        };
        if let Some(manifest) = &template {
            manifest
                .check()
                .map_err(|why| AppError::ParseError(format!("the template's manifest: {why}")))?;
        }

        let sha256 = sha256_hex(&stored);
        let id = sha256_hex(format!("{}:{sha256}", request.kind.tag()).as_bytes());
        let known = self.record(&id);
        if known.is_none() && self.list().len() >= MAX_ASSETS {
            return Err(AppError::InvalidOperation(TOO_MANY_MESSAGE));
        }
        let name = request.name.as_deref().map(clean_name).unwrap_or_else(|| {
            let stem = Path::new(file_name)
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy();
            clean_name(&stem)
        });
        let record = AssetRecord {
            schema: ASSET_SCHEMA,
            id: id.clone(),
            kind: request.kind,
            format,
            name,
            width,
            height,
            sha256,
            credit: request.credit.clone(),
            added_at: known
                .as_ref()
                .map_or_else(now_rfc3339, |known| known.added_at.clone()),
            template,
            extra: known.map(|known| known.extra).unwrap_or_default(),
        };

        let dir = self.dir();
        fs::create_dir_all(&dir)?;
        let dir = ensure_canonical_under_root(&dir, &self.root)?;
        write_whole(&dir.join(format!("{id}.{}", format.extension())), &stored)?;
        self.write_record(&dir, &record)?;
        self.loaded().remove(&id);
        Ok(record)
    }

    /// Adds the picture in the file the user picked.
    pub fn import_file(
        &self,
        path: &Path,
        request: &ImportRequest,
    ) -> Result<AssetRecord, AppError> {
        ensure_readable_image_file(path)?;
        let bytes = fs::read(path)?;
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        self.import_bytes(&bytes, &name, request)
    }

    fn write_record(&self, dir: &Path, record: &AssetRecord) -> Result<(), AppError> {
        let mut json = serde_json::to_vec_pretty(record)
            .map_err(|err| AppError::ParseError(format!("the record cannot be written: {err}")))?;
        json.push(b'\n');
        write_whole(&dir.join(format!("{}.json", record.id)), &json)
    }

    /// Changes the name, the credit or the manifest of a picture.
    pub fn update(&self, id: &str, update: &AssetUpdate) -> Result<AssetRecord, AppError> {
        let mut record = self
            .record(id)
            .ok_or(AppError::InvalidOperation(UNKNOWN_ID_MESSAGE))?;
        if let Some(name) = &update.name {
            record.name = clean_name(name);
        }
        if let Some(credit) = &update.credit {
            credit.check().map_err(AppError::InvalidOperation)?;
            record.credit = credit.clone();
        }
        if let Some(manifest) = &update.template {
            if record.kind != AssetKind::Template {
                return Err(AppError::InvalidOperation("only a template has a manifest"));
            }
            manifest
                .check()
                .map_err(|why| AppError::ParseError(format!("the template's manifest: {why}")))?;
            record.template = Some(manifest.clone());
        }
        let dir = ensure_canonical_under_root(&self.dir(), &self.root)?;
        self.write_record(&dir, &record)?;
        self.loaded().remove(id);
        Ok(record)
    }

    /// Removes a picture. A project that names it reports it as missing and keeps the original
    /// art of the buttons that used it.
    pub fn remove(&self, id: &str) -> Result<(), AppError> {
        let record = self
            .record(id)
            .ok_or(AppError::InvalidOperation(UNKNOWN_ID_MESSAGE))?;
        for name in [
            format!("{id}.{}", record.format.extension()),
            format!("{id}.json"),
        ] {
            if let Some(path) = self.stored(&name, u64::MAX) {
                fs::remove_file(path)?;
            }
        }
        self.loaded().remove(id);
        Ok(())
    }

    /// The picture, read once and kept while this library is open.
    pub fn load(&self, id: &str) -> Result<Arc<LoadedAsset>, AppError> {
        if let Some(found) = self.loaded().get(id) {
            return Ok(Arc::clone(found));
        }
        let missing = || AppError::InvalidOperation(UNKNOWN_ID_MESSAGE);
        let record = self.record(id).ok_or_else(missing)?;
        let file = format!("{id}.{}", record.format.extension());
        let path = self.stored(&file, MAX_IMAGE_BYTES).ok_or_else(missing)?;
        let bytes = fs::read(path)?;
        // The file is what was stored: a file changed behind the app's back is not drawn.
        if sha256_hex(&bytes) != record.sha256 {
            return Err(AppError::InvalidOperation(
                "a picture of the library was changed outside the app; add it again",
            ));
        }
        let art = match record.format {
            AssetFormat::Png => AssetArt::Raster(decode_raster(&bytes)?),
            AssetFormat::Svg => {
                let text = std::str::from_utf8(&bytes)
                    .map_err(|_| AppError::InvalidOperation(NOT_A_PICTURE_MESSAGE))?;
                AssetArt::Vector(Box::new(SvgImage::parse(text, TEMPLATE_LIMITS)?))
            }
        };
        let asset = Arc::new(LoadedAsset { record, art });
        self.loaded().insert(id.to_string(), Arc::clone(&asset));
        Ok(asset)
    }

    /// A small copy of a picture, at most `max_side` pixels on its longer side.
    pub fn preview(&self, id: &str, max_side: u32) -> Result<RgbaImage, AppError> {
        let asset = self.load(id)?;
        let (width, height) = asset.art.size();
        let shrink = (max_side.clamp(16, 1024) as f32 / width.max(height)).min(1.0);
        let side = |length: f32| ((length * shrink).round() as u32).max(1);
        match &asset.art {
            AssetArt::Raster(image) => Ok(super::raster::resize(image, side(width), side(height))),
            AssetArt::Vector(svg) => svg.render_stretched(side(width), side(height)),
        }
    }
}

#[cfg(test)]
mod tests {
    use image::Rgba;
    use serde_json::json;

    use super::*;
    use crate::core::menu_maker::catalog::Shape;
    use crate::core::menu_maker::test_support::{png_bytes, round_button, TempDir};

    fn request(kind: AssetKind) -> ImportRequest {
        ImportRequest {
            kind,
            name: None,
            credit: AssetCredit {
                origin: AssetOrigin::OwnWork,
                ..AssetCredit::default()
            },
            template: None,
        }
    }

    const SYMBOL_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 4h16v16H4z" fill="#f00"/></svg>"##;

    #[test]
    fn a_picture_is_stored_by_its_content_with_a_record_beside_it() {
        let dir = TempDir::new("library-store");
        let library = Library::open(dir.path());
        let png = png_bytes(&round_button(120, [40, 160, 255]));
        let record = library
            .import_bytes(&png, "Neon Circle.png", &request(AssetKind::Template))
            .expect("import");
        assert!(is_asset_id(&record.id));
        assert_eq!(
            (record.kind, record.format),
            (AssetKind::Template, AssetFormat::Png)
        );
        assert_eq!(
            (record.name.as_str(), record.width, record.height),
            ("Neon Circle", 120, 120)
        );
        assert_eq!(record.credit.origin, AssetOrigin::OwnWork);
        let folder = dir.path().join("menu-maker/library");
        let stored = fs::read(folder.join(format!("{}.png", record.id))).expect("file");
        assert_eq!(sha256_hex(&stored), record.sha256);
        assert!(folder.join(format!("{}.json", record.id)).is_file());
        assert_eq!(library.record(&record.id), Some(record.clone()));

        // The same picture again is the same entry, and keeps the day it was added.
        let again = library
            .import_bytes(&png, "other name.png", &request(AssetKind::Template))
            .expect("import");
        assert_eq!(
            (again.id.as_str(), again.added_at.as_str()),
            (record.id.as_str(), record.added_at.as_str())
        );
        assert_eq!(again.name, "other name");
        assert_eq!(library.list().len(), 1);
        // The same picture as a symbol is another entry.
        let symbol = library
            .import_bytes(&png, "a.png", &request(AssetKind::Symbol))
            .expect("import");
        assert_ne!(symbol.id, record.id);
        assert_eq!(symbol.template, None);
        assert_eq!(library.list().len(), 2);

        // A symbol's id is what it was when symbols were called icons, so a picture added then
        // and the projects that name it are still good. Its record from then is still read.
        assert_eq!(
            symbol.id,
            sha256_hex(format!("icon:{}", symbol.sha256).as_bytes())
        );
        let file = folder.join(format!("{}.json", symbol.id));
        let text = fs::read_to_string(&file).expect("record");
        assert!(text.contains("\"kind\": \"symbol\""), "{text}");
        fs::write(
            &file,
            text.replace("\"kind\": \"symbol\"", "\"kind\": \"icon\""),
        )
        .expect("old record");
        let reopened = Library::open(dir.path());
        assert_eq!(
            reopened.record(&symbol.id).map(|record| record.kind),
            Some(AssetKind::Symbol)
        );
    }

    #[test]
    fn an_svg_is_kept_as_it_is_and_a_raster_is_written_again_by_the_app() {
        let dir = TempDir::new("library-formats");
        let library = Library::open(dir.path());
        let svg = library
            .import_bytes(
                SYMBOL_SVG.as_bytes(),
                "square.svg",
                &request(AssetKind::Symbol),
            )
            .expect("svg");
        assert_eq!(
            (svg.format, svg.width, svg.height),
            (AssetFormat::Svg, 24, 24)
        );
        let folder = dir.path().join("menu-maker/library");
        assert_eq!(
            fs::read(folder.join(format!("{}.svg", svg.id))).expect("file"),
            SYMBOL_SVG.as_bytes()
        );
        assert!(matches!(
            library.load(&svg.id).expect("load").art,
            AssetArt::Vector(_)
        ));

        // A JPEG comes out as a PNG: only its pixels are kept.
        let mut jpeg = Vec::new();
        image::DynamicImage::ImageRgba8(RgbaImage::from_pixel(8, 6, Rgba([200, 30, 30, 255])))
            .to_rgb8()
            .write_to(&mut Cursor::new(&mut jpeg), image::ImageFormat::Jpeg)
            .expect("jpeg");
        let record = library
            .import_bytes(&jpeg, "photo.jpg", &request(AssetKind::Art))
            .expect("jpeg");
        assert_eq!(
            (record.format, record.width, record.height),
            (AssetFormat::Png, 8, 6)
        );
        let stored = fs::read(folder.join(format!("{}.png", record.id))).expect("file");
        assert!(stored.starts_with(&[0x89, b'P', b'N', b'G']));
        let loaded = library.load(&record.id).expect("load");
        assert!(matches!(&loaded.art, AssetArt::Raster(image) if image.dimensions() == (8, 6)));
        assert_eq!(
            library
                .preview(&record.id, 16)
                .expect("preview")
                .dimensions(),
            (8, 6)
        );
        assert_eq!(
            library.preview(&svg.id, 48).expect("preview").dimensions(),
            (24, 24)
        );
    }

    #[test]
    fn what_is_not_a_usable_picture_is_refused() {
        let dir = TempDir::new("library-refuse");
        let library = Library::open(dir.path());
        let symbol = request(AssetKind::Symbol);
        for (bytes, why) in [
            (b"hello".to_vec(), "not a picture"),
            (Vec::new(), "empty file"),
            (png_bytes(&RgbaImage::new(8, 8)), "a clear picture"),
            (br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"/>"#.to_vec(), "an svg that draws nothing"),
            (br#"<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "b">]><svg xmlns="http://www.w3.org/2000/svg"/>"#.to_vec(), "entities"),
            (png_bytes(&RgbaImage::from_pixel(4097, 2, Rgba([1, 1, 1, 255]))), "too wide"),
        ] {
            assert!(library.import_bytes(&bytes, "x", &symbol).is_err(), "{why}");
        }
        assert!(library.list().is_empty());
        assert!(
            !dir.path().join("menu-maker/library").exists()
                || fs::read_dir(dir.path().join("menu-maker/library"))
                    .expect("dir")
                    .next()
                    .is_none()
        );
        // A manifest on something that is not a template.
        let mut wrong = request(AssetKind::Symbol);
        wrong.template = Some(TemplateManifest::whole(Shape::Circle));
        assert!(library
            .import_bytes(SYMBOL_SVG.as_bytes(), "x.svg", &wrong)
            .is_err());
    }

    #[test]
    fn the_credit_must_fit_where_the_art_comes_from_and_not_sure_is_allowed() {
        let credit = |value: Value| {
            serde_json::from_value::<AssetCredit>(value)
                .expect("credit")
                .check()
        };
        assert!(credit(json!({ "origin": "ownWork" })).is_ok());
        assert!(credit(json!({ "origin": "unknown" })).is_ok());
        assert!(credit(json!({})).is_ok(), "nothing said is not sure");
        assert_eq!(AssetCredit::default().origin, AssetOrigin::Unknown);
        assert!(
            credit(json!({ "origin": "freeLicense", "author": "A", "license": "CC-BY-4.0" }))
                .is_err()
        );
        assert!(credit(json!({ "origin": "freeLicense", "author": "A", "license": "CC-BY-4.0", "source": "https://example.org/a" })).is_ok());
        assert!(credit(json!({ "origin": "permission", "author": "A" })).is_err());
        assert!(credit(
            json!({ "origin": "permission", "author": "A", "note": "asked on Discord" })
        )
        .is_ok());
        assert!(credit(json!({ "origin": "ownWork", "author": "a\nb" })).is_err());
        assert!(credit(json!({ "origin": "ownWork", "note": "x".repeat(301) })).is_err());

        let dir = TempDir::new("library-credit");
        let library = Library::open(dir.path());
        let mut unsure = request(AssetKind::Symbol);
        unsure.credit = AssetCredit::default();
        let record = library
            .import_bytes(SYMBOL_SVG.as_bytes(), "found.svg", &unsure)
            .expect("not blocked");
        assert_eq!(record.credit.origin, AssetOrigin::Unknown);
        let mut incomplete = request(AssetKind::Symbol);
        incomplete.credit.origin = AssetOrigin::FreeLicense;
        assert!(library
            .import_bytes(SYMBOL_SVG.as_bytes(), "found.svg", &incomplete)
            .is_err());
    }

    #[test]
    fn a_template_gets_a_suggested_manifest_that_can_be_changed() {
        let dir = TempDir::new("library-template");
        let library = Library::open(dir.path());
        let png = png_bytes(&round_button(200, [40, 160, 255]));
        let record = library
            .import_bytes(&png, "circle.png", &request(AssetKind::Template))
            .expect("import");
        let manifest = record.template.expect("manifest");
        assert_eq!(manifest.shape, Shape::Circle);
        assert!(
            manifest.face.w > 0.8 && manifest.face.w <= 1.0,
            "{:?}",
            manifest.face
        );

        let mut changed = manifest.clone();
        changed.shape = Shape::Cross;
        let updated = library
            .update(
                &record.id,
                &AssetUpdate {
                    name: Some(" Big cross ".to_string()),
                    template: Some(changed.clone()),
                    ..AssetUpdate::default()
                },
            )
            .expect("update");
        assert_eq!(
            (updated.name.as_str(), updated.template.as_ref()),
            ("Big cross", Some(&changed))
        );
        assert_eq!(
            library.load(&record.id).expect("load").record.template,
            Some(changed.clone())
        );

        // A manifest that cannot be used is refused and the old one stays.
        let mut broken = changed.clone();
        broken.face.w = 3.0;
        assert!(library
            .update(
                &record.id,
                &AssetUpdate {
                    template: Some(broken),
                    ..AssetUpdate::default()
                }
            )
            .is_err());
        assert_eq!(
            library.record(&record.id).expect("record").template,
            Some(changed)
        );
        let symbol = library
            .import_bytes(SYMBOL_SVG.as_bytes(), "i.svg", &request(AssetKind::Symbol))
            .expect("symbol");
        assert!(library
            .update(
                &symbol.id,
                &AssetUpdate {
                    template: Some(manifest),
                    ..AssetUpdate::default()
                }
            )
            .is_err());
        assert!(library
            .update(&"0".repeat(64), &AssetUpdate::default())
            .is_err());
    }

    #[test]
    fn a_removed_or_changed_file_is_not_drawn() {
        let dir = TempDir::new("library-remove");
        let library = Library::open(dir.path());
        let record = library
            .import_bytes(SYMBOL_SVG.as_bytes(), "i.svg", &request(AssetKind::Symbol))
            .expect("symbol");
        let other = library
            .import_bytes(
                &png_bytes(&round_button(32, [1, 2, 3])),
                "p.png",
                &request(AssetKind::Symbol),
            )
            .expect("png");
        library.load(&record.id).expect("load");
        library.remove(&record.id).expect("remove");
        assert!(
            library.load(&record.id).is_err(),
            "not served from memory either"
        );
        assert!(library.remove(&record.id).is_err());
        assert_eq!(library.list().len(), 1);

        // A file edited behind the app's back no longer matches its record.
        let file = dir
            .path()
            .join("menu-maker/library")
            .join(format!("{}.png", other.id));
        fs::write(&file, png_bytes(&round_button(32, [9, 9, 9]))).expect("overwrite");
        let err = Library::open(dir.path())
            .load(&other.id)
            .err()
            .expect("changed");
        assert!(err.to_string().contains("changed outside the app"), "{err}");
        // Ids that are not ids never reach the disk.
        for id in ["", "../x", "abc", &"g".repeat(64)] {
            assert!(library.load(id).is_err(), "{id}");
            assert!(library.record(id).is_none(), "{id}");
            assert!(library.remove(id).is_err(), "{id}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_library_is_not_followed() {
        let dir = TempDir::new("library-link");
        let outside = TempDir::new("library-link-outside");
        let library = Library::open(dir.path());
        let record = library
            .import_bytes(SYMBOL_SVG.as_bytes(), "i.svg", &request(AssetKind::Symbol))
            .expect("symbol");
        let folder = dir.path().join("menu-maker/library");
        let file = folder.join(format!("{}.svg", record.id));
        let secret = outside.path().join("secret.svg");
        fs::write(&secret, SYMBOL_SVG).expect("secret");
        fs::remove_file(&file).expect("remove");
        std::os::unix::fs::symlink(&secret, &file).expect("link");
        assert!(Library::open(dir.path()).load(&record.id).is_err());
        assert!(Library::open(dir.path()).list().is_empty());
    }

    #[test]
    fn the_loaded_picture_can_be_shared_between_threads() {
        fn shared<T: Send + Sync>() {}
        shared::<Library>();
        shared::<LoadedAsset>();
    }
}
