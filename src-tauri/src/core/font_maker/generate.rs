//! Writes the fonts of a session into a folder: for each font its `.fnt` and its page at SD, HD
//! and UHD, under the names the game looks for.
//!
//! Only the fonts of the session are written. The folder is one the user chooses or a new one
//! in the app's own output folder, never the game: a folder that is the game's, or holds it,
//! or is inside it, is refused. The files go into place the way a Menu Maker pack does
//! ([`Staging`]): all of them or none, over nothing but the files an earlier run of the same
//! session wrote there, and those only while they are as it wrote them.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use serde::{Deserialize, Serialize};

use super::build::{prepare, PreparedFont};
use super::config::FontConfig;
use super::slots::file_names;
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::image_io::encode_rgba_png;
use crate::core::mass_fx::style::EffectKind;
use crate::core::menu_maker::generate::{overlaps, real_path, stamp};
use crate::core::menu_maker::project::{write_whole, MENU_MAKER_DIR};
use crate::core::menu_maker::staging::{file_hash, EarlierPack, PackRecord, Staging};
use crate::core::menu_maker::{now_rfc3339, Quality};
use crate::core::safe_fs::parse_user_absolute_path;

/// The app's folder for Font Maker, in the game files folder.
pub const FONT_MAKER_DIR: &str = "font-maker";
/// In it: where a run writes when the user chooses no folder.
pub const OUTPUT_DIR: &str = "output";
/// The file that lists what a run wrote, beside the fonts.
pub const RECORD_FILE: &str = "font-maker-provenance.json";
pub const RECORD_SCHEMA: u32 = 1;

const FONT_RECORD: PackRecord = PackRecord {
    file: RECORD_FILE,
    not_valid: "the list of files in font-maker-provenance.json in the output folder is not valid, so the generated fonts cannot be told from your files; choose an empty folder or a new one",
};

pub const PROTECTED_MESSAGE: &str =
    "the fonts cannot be written into the game or the app's own folders; choose another folder";
/// What the record says about the fonts the files were drawn from.
const LICENSE_NOTE: &str = "These files were drawn from fonts installed on the computer that generated them. Whoever shares them is responsible for the license of each font allowing its use in a texture pack.";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateRequest {
    pub config: FontConfig,
    /// Where the fonts go. Left out: a new folder under `{game files}/font-maker/output`.
    #[serde(default)]
    pub output_dir: Option<String>,
    /// What the session is called, for the name of a new folder: its config file's name.
    #[serde(default)]
    pub name: Option<String>,
}

/// The page of a font at one quality.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageReport {
    pub quality: Quality,
    pub width: u32,
    pub height: u32,
    /// The font size in the file.
    pub size: i32,
    pub kerning_pairs: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontReport {
    pub slot: String,
    /// The font that was drawn.
    pub family: String,
    pub weight: u16,
    pub italic: bool,
    /// How many characters each font file has.
    pub characters: usize,
    /// The characters the font does not have.
    pub missing: Vec<String>,
    /// Lowest quality first.
    pub pages: Vec<PageReport>,
    pub left_out: Vec<EffectKind>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateReport {
    pub output_dir: String,
    /// The font files and pages, in the order of the session.
    pub files: Vec<String>,
    pub fonts: Vec<FontReport>,
    pub record_file: String,
    pub elapsed_ms: u128,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateProgress {
    pub done: usize,
    pub total: usize,
    /// The font file that was just written.
    pub file: String,
}

/// What a run needs from the app around it.
pub struct GenerateEnv<'a> {
    /// The game files folder: the default output folder and the effects' custom patterns.
    pub game_files_root: &'a Path,
    /// The game install the app found, if any.
    pub layout: Option<&'a GameFilesLayout>,
    pub cancel: &'a AtomicBool,
}

/// The files a session becomes, in its order: for each font SD, HD and UHD, the font file
/// before its page.
pub fn planned_files(config: &FontConfig) -> Vec<String> {
    config
        .fonts
        .iter()
        .flat_map(|font| Quality::ALL.map(|quality| file_names(&font.slot, quality)))
        .flatten()
        .collect()
}

/// A name as part of a folder name: its letters and digits in lowercase, `-` between them.
fn folder_word(name: &str) -> String {
    let mut word = String::new();
    for character in name.chars() {
        if character.is_ascii_alphanumeric() {
            word.push(character.to_ascii_lowercase());
        } else if !word.is_empty() && !word.ends_with('-') {
            word.push('-');
        }
        if word.len() >= 40 {
            break;
        }
    }
    let word = word.trim_matches('-');
    if word.is_empty() { "fonts" } else { word }.to_string()
}

/// Decides where the fonts go, and refuses a folder where they could damage something. Gives
/// the folder and what an earlier run of the session wrote there.
fn output_folder(
    env: &GenerateEnv,
    request: &GenerateRequest,
    created_at: &str,
) -> Result<(PathBuf, EarlierPack), AppError> {
    let own = env.game_files_root.join(FONT_MAKER_DIR);
    let dir = match &request.output_dir {
        Some(dir) => parse_user_absolute_path(dir)?,
        None => {
            let parent = own.join(OUTPUT_DIR);
            let word = folder_word(request.name.as_deref().unwrap_or_default());
            let name = format!("{word}-{}", stamp(created_at));
            // Two runs in one second get two folders.
            (1..1000)
                .map(|count| match count {
                    1 => parent.join(&name),
                    more => parent.join(format!("{name}-{more}")),
                })
                .find(|dir| !dir.exists())
                .ok_or(AppError::InvalidOperation(
                    "no free output folder was found",
                ))?
        }
    };
    let real = real_path(&dir);
    // Never the game, and nothing of it.
    let game: Vec<PathBuf> = env
        .layout
        .map(|layout| vec![layout.geometry_dash_dir.clone(), layout.resources.clone()])
        .unwrap_or_default();
    let in_game = game
        .iter()
        .filter(|path| !path.as_os_str().is_empty())
        .any(|path| overlaps(&real, &real_path(path)));
    // Nor the app's own folders: the game files folder or one that holds it, Font Maker's
    // own folder (its output folder and what is in that are for this), Menu Maker's.
    let root = real_path(env.game_files_root);
    let in_app = root.starts_with(&real)
        || real == real_path(&own)
        || real.starts_with(real_path(&env.game_files_root.join(MENU_MAKER_DIR)));
    if in_game || in_app {
        return Err(AppError::InvalidPath(PROTECTED_MESSAGE));
    }
    let earlier = EarlierPack::in_folder_of(&dir, &FONT_RECORD, &request.config.id)?;
    Ok((dir, earlier))
}

fn font_report(font: &PreparedFont, pages: Vec<PageReport>, characters: usize) -> FontReport {
    FontReport {
        slot: font.entry.slot.clone(),
        family: font.face.family.trim().to_string(),
        weight: font.face.weight,
        italic: font.face.italic,
        characters,
        missing: font
            .shapes
            .missing
            .iter()
            .map(|character| character.to_string())
            .collect(),
        pages,
        left_out: font.left_out.clone(),
    }
}

/// Writes every font of the session at every quality into the output folder.
pub fn generate(
    env: &GenerateEnv,
    request: &GenerateRequest,
    on_progress: &(dyn Fn(GenerateProgress) + Sync),
) -> Result<GenerateReport, AppError> {
    let started = Instant::now();
    let config = request.config.clone().tidied()?;
    let created_at = now_rfc3339();
    // Every font is read before anything is written: one that is not installed stops the run
    // here, with the folder as it was.
    let fonts: Vec<PreparedFont> = config
        .fonts
        .iter()
        .map(|entry| prepare(entry, env.game_files_root))
        .collect::<Result<_, AppError>>()?;

    let (out, earlier) = output_folder(env, request, &created_at)?;
    let names = planned_files(&config);
    let files: Vec<PathBuf> = names
        .iter()
        .map(PathBuf::from)
        .chain([PathBuf::from(RECORD_FILE)])
        .collect();
    // Said before the work and not after it.
    earlier.check_room(&files)?;
    // Dropped on every way out of here that is not the end: the folder is as it was then.
    let staging = Staging::begin(&out)?;

    let total = fonts.len() * Quality::ALL.len();
    let mut done = 0;
    let mut reports = Vec::with_capacity(fonts.len());
    for font in &fonts {
        let mut pages = Vec::new();
        let mut characters = 0;
        // The largest first: a font that is too large for one page says so before the smaller
        // qualities are drawn.
        for quality in Quality::ALL.into_iter().rev() {
            if env.cancel.load(Ordering::Relaxed) {
                return Err(AppError::Cancelled);
            }
            let built = font.build(quality, env.cancel).map_err(|err| match err {
                AppError::InvalidOperation(message) => {
                    AppError::ParseError(format!("{}: {message}", font.entry.slot))
                }
                other => other,
            })?;
            let [fnt_name, png_name] = file_names(&font.entry.slot, quality);
            let pack_dir =
                staging.pack_dir_for(&[PathBuf::from(&fnt_name), PathBuf::from(&png_name)])?;
            write_whole(&pack_dir.join(&png_name), &encode_rgba_png(&built.page)?)?;
            write_whole(&pack_dir.join(&fnt_name), built.fnt.to_text().as_bytes())?;
            characters = built.fnt.chars.len();
            pages.push(PageReport {
                quality,
                width: built.fnt.scale_w,
                height: built.fnt.scale_h,
                size: built.fnt.size,
                kerning_pairs: built.fnt.kernings.len(),
            });
            done += 1;
            on_progress(GenerateProgress {
                done,
                total,
                file: fnt_name,
            });
        }
        pages.reverse();
        reports.push(font_report(font, pages, characters));
    }

    // The record lists the others, and is the last to be moved in.
    let pack_dir = staging.pack_dir_for(&[PathBuf::from(RECORD_FILE)])?;
    let hashes: BTreeMap<String, String> = names
        .iter()
        .map(|name| Ok((name.clone(), file_hash(&pack_dir.join(name))?)))
        .collect::<Result<_, AppError>>()?;
    let record = serde_json::json!({
        "schema": RECORD_SCHEMA,
        "tool": "Font Maker",
        "app": "Texture Manager 2",
        "appVersion": env!("CARGO_PKG_VERSION"),
        "createdAt": created_at,
        "project": { "id": config.id },
        "fonts": reports,
        "note": LICENSE_NOTE,
        "files": hashes,
    });
    let mut text = serde_json::to_vec_pretty(&record)
        .map_err(|err| AppError::ParseError(format!("the record cannot be written: {err}")))?;
    text.push(b'\n');
    write_whole(&pack_dir.join(RECORD_FILE), &text)?;

    if env.cancel.load(Ordering::Relaxed) {
        return Err(AppError::Cancelled);
    }
    staging.publish_as(&FONT_RECORD, &config.id, &files)?;

    Ok(GenerateReport {
        output_dir: out.to_string_lossy().to_string(),
        files: names,
        fonts: reports,
        record_file: RECORD_FILE.to_string(),
        elapsed_ms: started.elapsed().as_millis(),
    })
}
