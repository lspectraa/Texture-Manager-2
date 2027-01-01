//! The patterns a user added, for Pattern Overlay, a pattern stroke and a bevel's Texture.
//!
//! Each is one PNG in `{game files}/custom-patterns`, written by the app from the picture the user
//! picked. Its id is made from its pixels: the same picture is the same pattern however often it is
//! added, and a style that names a pattern that was removed finds it again once it is added back.
//! A style only holds the id, so [`resolve`] gives it the image before anything is drawn.

use std::fs::{self, Metadata, OpenOptions};
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::SystemTime;

use image::{ImageReader, Limits, RgbaImage};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::batch::ensure_changes_something;
use super::pattern::PatternImage;
use super::render::style_is_identity;
use super::style::{Effect, EffectKind, MassFxOptions, PatternFill, PatternKind, StrokeFillType};
use crate::core::errors::AppError;
use crate::core::image_io::{encode_rgba_png, rgba_png_data_url};
use crate::core::safe_fs::{
    ensure_canonical_under_root, ensure_readable_image_file, MAX_IMAGE_BYTES,
};

const PATTERNS_DIR: &str = "custom-patterns";
const NAMES_FILE: &str = "names.json";
const FILE_PREFIX: &str = "pattern_";
const FILE_SUFFIX: &str = ".png";
/// Hex digits of an id.
const ID_LENGTH: usize = 32;
/// Longest side of a pattern. A tile is held in memory whole while a style is drawn, and an icon is
/// a few hundred pixels wide.
pub const MAX_PATTERN_SIDE_PX: u32 = 1024;
pub const MAX_PATTERNS: usize = 100;
const MAX_NAME_CHARS: usize = 60;
const THUMB_SIDE_PX: u32 = 48;
/// More than enough to decode a picture of the largest size, whatever its format.
const MAX_DECODING_BYTES: u64 = 64 * 1024 * 1024;
/// Bytes of decoded patterns that are kept between two pictures of a preview: eight of the
/// largest size.
const KEPT_IMAGE_BYTES: usize = 32 * 1024 * 1024;

const NOT_AN_IMAGE_MESSAGE: &str = "This file is not a picture the app can read.";
const TOO_LARGE_MESSAGE: &str = "A pattern can be at most 1024 x 1024 pixels.";
const EMPTY_MESSAGE: &str = "This picture is empty.";
const TOO_MANY_MESSAGE: &str =
    "There are already 100 custom patterns. Remove one before you add another.";
const UNKNOWN_ID_MESSAGE: &str = "This is not the id of a custom pattern.";
/// Said when nothing is left to draw because the patterns of a style are gone.
pub const MISSING_PATTERN_MESSAGE: &str =
    "The custom pattern of this effect was removed. Choose another pattern or add the picture again.";

/// A pattern of the user, as the picker lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPattern {
    pub id: String,
    /// The name of the file it was added from. Empty when that is not known.
    pub name: String,
    pub width: u32,
    pub height: u32,
    /// A small copy, as a PNG data URL.
    pub thumb: String,
}

/// One entry of [`NAMES_FILE`], which also keeps the order the patterns were added in.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct NamedPattern {
    id: String,
    name: String,
}

/// Held while the folder is changed, so that two changes do not lose a name.
static LIBRARY: Mutex<()> = Mutex::new(());

fn library() -> MutexGuard<'static, ()> {
    // It guards files, which are whole after every step.
    LIBRARY
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn is_pattern_id(id: &str) -> bool {
    id.len() == ID_LENGTH
        && id
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn file_name(id: &str) -> String {
    format!("{FILE_PREFIX}{id}{FILE_SUFFIX}")
}

fn id_of_file(name: &str) -> Option<&str> {
    let id = name.strip_prefix(FILE_PREFIX)?.strip_suffix(FILE_SUFFIX)?;
    is_pattern_id(id).then_some(id)
}

/// The id of a picture: the same for the same size and pixels.
fn id_of(image: &RgbaImage) -> String {
    let mut hasher = Sha256::new();
    hasher.update(image.width().to_le_bytes());
    hasher.update(image.height().to_le_bytes());
    hasher.update(image.as_raw());
    let digest = hasher.finalize();
    digest[..ID_LENGTH / 2]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// The file of a pattern, when the app has one. Only a plain file inside `root` counts: a link in
/// its place, or a folder that leads elsewhere, is not followed.
fn stored_file(root: &Path, id: &str) -> Option<(PathBuf, Metadata)> {
    if !is_pattern_id(id) {
        return None;
    }
    let path = root.join(PATTERNS_DIR).join(file_name(id));
    let metadata = fs::symlink_metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_IMAGE_BYTES {
        return None;
    }
    let path = ensure_canonical_under_root(&path, root).ok()?;
    Some((path, metadata))
}

/// The folder of the patterns, made when it is missing.
fn writable_dir(root: &Path) -> Result<PathBuf, AppError> {
    let dir = root.join(PATTERNS_DIR);
    fs::create_dir_all(&dir)?;
    ensure_canonical_under_root(&dir, root)
}

/// The ids of the patterns in the folder, sorted.
fn stored_ids(root: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(root.join(PATTERNS_DIR)) else {
        return Vec::new();
    };
    let mut ids: Vec<String> = entries
        .flatten()
        .filter_map(|entry| id_of_file(entry.file_name().to_str()?).map(str::to_string))
        .filter(|id| stored_file(root, id).is_some())
        .collect();
    ids.sort();
    ids
}

/// The names of the patterns in the order they were added. A file that is missing or damaged only
/// loses those: the patterns themselves are the pictures.
fn read_names(root: &Path) -> Vec<NamedPattern> {
    let read = || {
        let path = root.join(PATTERNS_DIR).join(NAMES_FILE);
        if !fs::symlink_metadata(&path).ok()?.is_file() {
            return None;
        }
        let text = fs::read_to_string(ensure_canonical_under_root(&path, root).ok()?).ok()?;
        serde_json::from_str(&text).ok()
    };
    read().unwrap_or_default()
}

fn write_names(dir: &Path, names: &[NamedPattern]) -> Result<(), AppError> {
    let json = serde_json::to_vec_pretty(names)
        .map_err(|err| AppError::ParseError(format!("failed to write {NAMES_FILE}: {err}")))?;
    write_whole(dir, NAMES_FILE, &json)
}

/// Writes a file of the folder so that it is either the old one or the whole new one.
fn write_whole(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), AppError> {
    let partial = dir.join(format!("{name}.partial"));
    // Left by an app that was closed while it wrote. `create_new` follows no link either.
    let _ = fs::remove_file(&partial);
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&partial)?;
    let written = file.write_all(bytes).and_then(|()| {
        drop(file);
        fs::rename(&partial, dir.join(name))
    });
    if written.is_err() {
        let _ = fs::remove_file(&partial);
    }
    Ok(written?)
}

/// Reads a picture by what is in it, whatever its file is called. Its size is checked before any
/// pixel is decoded.
fn decode(bytes: &[u8]) -> Result<RgbaImage, AppError> {
    let not_an_image = |_| AppError::InvalidOperation(NOT_AN_IMAGE_MESSAGE);
    let reader = || ImageReader::new(Cursor::new(bytes)).with_guessed_format();
    let (width, height) = reader()?.into_dimensions().map_err(not_an_image)?;
    if width > MAX_PATTERN_SIDE_PX || height > MAX_PATTERN_SIDE_PX {
        return Err(AppError::InvalidOperation(TOO_LARGE_MESSAGE));
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_PATTERN_SIDE_PX);
    limits.max_image_height = Some(MAX_PATTERN_SIDE_PX);
    limits.max_alloc = Some(MAX_DECODING_BYTES);
    let mut reader = reader()?;
    reader.limits(limits);
    let image = reader.decode().map_err(not_an_image)?.into_rgba8();
    if image.pixels().all(|pixel| pixel[3] == 0) {
        return Err(AppError::InvalidOperation(EMPTY_MESSAGE));
    }
    Ok(image)
}

fn described(id: &str, name: String, image: &RgbaImage) -> Result<CustomPattern, AppError> {
    let (width, height) = image.dimensions();
    let shrink = (THUMB_SIDE_PX as f32 / width.max(height) as f32).min(1.0);
    let side = |length: u32| ((length as f32 * shrink).round() as u32).max(1);
    let thumb = image::imageops::thumbnail(image, side(width), side(height));
    Ok(CustomPattern {
        id: id.to_string(),
        name,
        width,
        height,
        thumb: rgba_png_data_url(&thumb)?,
    })
}

/// A name from the file the user picked.
fn name_from(source: &Path) -> String {
    let stem = source.file_stem().unwrap_or_default().to_string_lossy();
    let plain: String = stem
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_NAME_CHARS)
        .collect();
    plain.trim().to_string()
}

/// The patterns the user added, in the order they were added. One that cannot be read is left out.
pub fn list(root: &Path) -> Vec<CustomPattern> {
    use rayon::prelude::*;

    let (ids, names) = {
        let _library = library();
        (stored_ids(root), read_names(root))
    };
    let mut known: Vec<NamedPattern> = names
        .into_iter()
        .filter(|entry| ids.contains(&entry.id))
        .collect();
    for id in ids {
        if !known.iter().any(|entry| entry.id == id) {
            known.push(NamedPattern {
                id,
                name: String::new(),
            });
        }
    }
    known
        .into_par_iter()
        .filter_map(|NamedPattern { id, name }| {
            let (path, _) = stored_file(root, &id)?;
            let image = decode(&fs::read(path).ok()?).ok()?;
            described(&id, name, &image).ok()
        })
        .collect()
}

/// Adds the picture at `source`, which the user picked. The app keeps a copy of its own.
pub fn add(root: &Path, source: &Path) -> Result<CustomPattern, AppError> {
    ensure_readable_image_file(source)?;
    let image = decode(&fs::read(source)?)?;
    let id = id_of(&image);

    let _library = library();
    let stored = stored_ids(root);
    let is_new = !stored.contains(&id);
    if is_new && stored.len() >= MAX_PATTERNS {
        return Err(AppError::InvalidOperation(TOO_MANY_MESSAGE));
    }
    let dir = writable_dir(root)?;
    let mut names = read_names(root);
    names.retain(|entry| entry.id == id || stored.contains(&entry.id));
    let name = match names.iter().find(|entry| entry.id == id && !is_new) {
        Some(known) => known.name.clone(),
        None => {
            let name = name_from(source);
            names.retain(|entry| entry.id != id);
            names.push(NamedPattern {
                id: id.clone(),
                name: name.clone(),
            });
            write_names(&dir, &names)?;
            name
        }
    };
    if is_new {
        write_whole(&dir, &file_name(&id), &encode_rgba_png(&image)?)?;
    }
    described(&id, name, &image)
}

/// Removes a pattern. One that is gone already is no error. Styles that name it keep the name, so
/// that it works again when the same picture is added.
pub fn remove(root: &Path, id: &str) -> Result<(), AppError> {
    if !is_pattern_id(id) {
        return Err(AppError::InvalidOperation(UNKNOWN_ID_MESSAGE));
    }
    let _library = library();
    if let Some((path, _)) = stored_file(root, id) {
        fs::remove_file(&path)?;
        kept_images().retain(|(kept, _)| kept.path != path);
    }
    let mut names = read_names(root);
    if names.iter().any(|entry| entry.id == id) {
        names.retain(|entry| entry.id != id);
        write_names(&writable_dir(root)?, &names)?;
    }
    Ok(())
}

/// The file a decoded pattern was read from. A file that is replaced is read again.
#[derive(PartialEq, Eq)]
struct ReadFrom {
    path: PathBuf,
    length: u64,
    modified: Option<SystemTime>,
}

/// The patterns last drawn with, the latest first: a slider that is dragged asks for the same one
/// again and again.
static KEPT_IMAGES: Mutex<Vec<(ReadFrom, PatternImage)>> = Mutex::new(Vec::new());

fn kept_images() -> MutexGuard<'static, Vec<(ReadFrom, PatternImage)>> {
    // An entry is whole before it is put in.
    KEPT_IMAGES
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The image of a pattern. `None` when the user removed it, or when it cannot be read.
fn load(root: &Path, id: &str) -> Option<PatternImage> {
    let (path, metadata) = stored_file(root, id)?;
    let source = ReadFrom {
        length: metadata.len(),
        modified: metadata.modified().ok(),
        path,
    };
    {
        let mut kept = kept_images();
        if let Some(at) = kept.iter().position(|(from, _)| *from == source) {
            kept[..=at].rotate_right(1);
            return Some(kept[0].1.clone());
        }
    }
    let image = PatternImage::new(&decode(&fs::read(&source.path).ok()?).ok()?)?;
    let mut kept = kept_images();
    kept.retain(|(from, _)| from.path != source.path);
    kept.insert(0, (source, image.clone()));
    let mut bytes = 0;
    kept.retain(|(_, image)| {
        bytes += image.bytes();
        bytes <= KEPT_IMAGE_BYTES
    });
    Some(image)
}

/// The pattern an effect draws with, when it draws with one.
fn fill_in_use(effect: &mut Effect) -> Option<&mut PatternFill> {
    if !effect.enabled() {
        return None;
    }
    match effect {
        Effect::PatternOverlay(overlay) => Some(&mut overlay.fill),
        Effect::Stroke(stroke) if stroke.fill_type == StrokeFillType::Pattern => {
            Some(&mut stroke.pattern)
        }
        Effect::BevelEmboss(bevel) if bevel.texture_enabled => Some(&mut bevel.texture),
        _ => None,
    }
}

/// Options that can be drawn: every custom pattern they use has its image.
pub struct Resolved {
    pub options: MassFxOptions,
    /// What was switched off because its pattern is gone: an overlay or a stroke, and of a bevel
    /// only its texture.
    pub left_out: Vec<EffectKind>,
}

impl Resolved {
    /// Refuses options that would leave every sprite as it is, and says so when that is because
    /// of a pattern that is gone.
    pub fn ensure_changes_something(&self) -> Result<(), AppError> {
        if !self.left_out.is_empty() && style_is_identity(&self.options.style) {
            return Err(AppError::InvalidOperation(MISSING_PATTERN_MESSAGE));
        }
        ensure_changes_something(&self.options)
    }

    /// What a run says about the effects it left out.
    pub fn warning(&self) -> Option<String> {
        if self.left_out.is_empty() {
            return None;
        }
        let names: Vec<&str> = self
            .left_out
            .iter()
            .map(|kind| match kind {
                EffectKind::BevelEmboss => "the texture of Bevel & Emboss",
                EffectKind::Stroke => "Stroke",
                _ => "Pattern Overlay",
            })
            .collect();
        Some(format!(
            "Left out because the custom pattern was removed: {}.",
            names.join(", ")
        ))
    }
}

/// `options` with the images of the custom patterns they use. An effect whose pattern was removed is
/// left out, and the others are drawn: the preview and a run agree on that.
pub fn resolve(options: &MassFxOptions, root: &Path) -> Resolved {
    let mut options = options.clone();
    let mut left_out = Vec::new();
    for effect in &mut options.style.effects {
        let Some(fill) = fill_in_use(effect).filter(|fill| fill.pattern == PatternKind::Custom)
        else {
            continue;
        };
        fill.image = load(root, &fill.custom_id);
        if fill.image.is_some() {
            continue;
        }
        left_out.push(effect.kind());
        match effect {
            Effect::PatternOverlay(overlay) => overlay.enabled = false,
            Effect::Stroke(stroke) => stroke.enabled = false,
            Effect::BevelEmboss(bevel) => bevel.texture_enabled = false,
            _ => {}
        }
    }
    Resolved { options, left_out }
}
