//! Generates a pack's menu sheets from a project.
//!
//! For every sheet of the source that has a button to generate: the sheet is split in memory,
//! each such button is drawn ([`super::compose`]) and takes the place of the source's sprite,
//! and the sheet is packed again and written. Every other sprite of the sheet goes back pixel
//! for pixel. A generated sprite keeps the canvas the game gives the button, so the button has
//! the same size in the game; what a style draws outside the canvas makes the sprite larger than
//! its canvas, which the game places correctly.
//!
//! **Nothing is ever written to the source.** The pack goes to a new folder: by default one
//! under `{game files}/menu-maker/output`, or a folder the user names, which must be empty, not
//! exist yet, or hold an earlier output of the same project. A folder that is, holds or is inside
//! the source, the game install or the library is refused.
//!
//! **A pack is written as a whole or not at all** ([`super::staging`]). It takes the place of the
//! project's earlier one in the folder, so no sheet of that is left over, and files the app did
//! not write stay. A run that is cancelled or fails leaves the folder as it was.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Instant;

use plist::Value;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::catalog::catalog;
use super::compose::{compose, ComposeContext, Composed, Note, NoteLevel, Used};
use super::credits::{
    credits_text, provenance, GeneratedSprite, PackFacts, CREDITS_FILE, PROVENANCE_FILE,
};
use super::geode::{discover_geode, geode_dirs, pack_folder, GeodeSheet};
use super::library::Library;
use super::project::{write_whole, Project, MENU_MAKER_DIR};
use super::resolver::{resolve, resolve_catalog, ResolvedButton};
use super::source::{discover_source, source_dir, vanilla_dir};
use super::staging::{file_hash, EarlierPack, Staging};
use super::text::Fonts;
use super::{now_rfc3339, Quality};
use crate::core::contracts::{MergerOptions, SplitterOptions};
use crate::core::discovery::SheetCandidate;
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::mass_fx::memory::{MAX_STYLED_SHEET_PIXELS, STYLE_TOO_LARGE_MESSAGE};
use crate::core::merger::{merge_plist_from_memory_keeping, shift_sprite_offset};
use crate::core::plist::{
    frame_canvas_size, normalize_plist_frames_to_format3, set_frame_canvas_size,
};
use crate::core::safe_fs::parse_user_absolute_path;
use crate::core::sheet_jobs::run_sheet_jobs;
use crate::core::sheet_output::save_sheet;
use crate::core::splitter::split_sheet_candidate_memory;

pub const OUTPUT_DIR: &str = "output";
/// Sheets worked on at once. An open UHD sheet is 64 MiB, and drawing uses every core anyway.
const SHEETS_AT_ONCE: u32 = 2;

const NOTHING_TO_GENERATE_MESSAGE: &str = "Nothing would be generated. \
     Choose a template for at least one button shape, or switch a kind of button on.";
const NO_SHEETS_MESSAGE: &str =
    "The source has none of the game's menu sheets at the chosen quality.";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateRequest {
    pub project: Project,
    /// The qualities to generate. Empty: every quality the source has.
    #[serde(default)]
    pub qualities: Vec<Quality>,
    /// Where the pack goes. Left out: a new folder under `{game files}/menu-maker/output`.
    #[serde(default)]
    pub output_dir: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SheetReport {
    /// The path of the sheet in the pack, without extension: `GJ_GameSheet03-uhd`,
    /// `geode.loader/BlankSheet-uhd`.
    pub sheet: String,
    pub quality: Quality,
    pub generated: usize,
    /// Sprites of the sheet that went back as they were.
    pub kept: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateReport {
    pub output_dir: String,
    pub sheets: Vec<SheetReport>,
    /// Buttons that were generated, counted once whatever the number of qualities.
    pub generated: usize,
    /// Sprites of the written sheets that were kept, at the highest quality written.
    pub kept: usize,
    /// One note per button and cause, whatever the number of qualities.
    pub notes: Vec<Note>,
    pub credits_file: String,
    pub provenance_file: String,
    pub elapsed_ms: u128,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateProgress {
    pub sheets_done: usize,
    pub sheets_total: usize,
    /// The sheet that was just finished.
    pub sheet: String,
}

/// What a run needs from the app around it.
pub struct GenerateEnv<'a> {
    /// The game files folder: the library, the default output folder and the effects' custom patterns.
    pub game_files_root: &'a Path,
    /// The game install the app found, if any.
    pub layout: Option<&'a GameFilesLayout>,
    pub fonts: &'a Fonts,
    pub cancel: &'a AtomicBool,
}

/// One sheet to work on.
struct Job {
    candidate: SheetCandidate,
    /// The stem without a quality suffix.
    base: String,
    quality: Quality,
    /// The folder of the sheet in the pack, relative to its root.
    folder: PathBuf,
    /// The buttons of the sheet that are generated, by frame name.
    buttons: HashMap<String, ResolvedButton>,
}

impl Job {
    /// The files the sheet becomes, relative to the pack's root.
    fn files(&self) -> [PathBuf; 2] {
        ["plist", "png"].map(|ending| {
            self.folder
                .join(format!("{}.{ending}", self.candidate.stem))
        })
    }
}

struct Drawn {
    name: String,
    kind: String,
    mode: String,
    used: Used,
    hash: String,
}

/// A button of a sheet after drawing: its frame name, its settings, its canvas and the picture,
/// or the note that says why it is kept.
type DrawnButton<'a> = (
    &'a String,
    &'a ResolvedButton,
    (u32, u32),
    Result<Composed, Box<Note>>,
);

/// What a run will do.
struct Plan {
    /// Each sheet with a button to generate, with its size in pixels for scheduling.
    jobs: Vec<(u64, Job)>,
    /// Folders the pack must not be written into.
    protected: Vec<PathBuf>,
    /// Whether the source has any sheet at all at the qualities asked for.
    found_sheets: bool,
}

struct SheetOutcome {
    sheet: String,
    files: [PathBuf; 2],
    base: String,
    quality: Quality,
    drawn: Vec<Drawn>,
    kept: usize,
}

/// `path` with every part that exists resolved, so two spellings of one folder compare equal.
fn real_path(path: &Path) -> PathBuf {
    let mut existing = path.to_path_buf();
    let mut rest: Vec<std::ffi::OsString> = Vec::new();
    loop {
        if let Ok(real) = existing.canonicalize() {
            return rest.iter().rev().fold(real, |path, part| path.join(part));
        }
        match (existing.parent(), existing.file_name()) {
            (Some(parent), Some(name)) => {
                rest.push(name.to_os_string());
                existing = parent.to_path_buf();
            }
            _ => return path.to_path_buf(),
        }
    }
}

fn overlaps(a: &Path, b: &Path) -> bool {
    a.starts_with(b) || b.starts_with(a)
}

/// A path in the pack as it is written in a file, on every system.
fn with_slashes(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// A folder name from a date: `20261231-190400`.
fn stamp(rfc3339: &str) -> String {
    rfc3339
        .chars()
        .filter(char::is_ascii_digit)
        .enumerate()
        .flat_map(|(index, digit)| (index == 8).then_some('-').into_iter().chain([digit]))
        .collect()
}

/// Decides where the pack goes, and refuses a folder where it could damage something. Gives the
/// folder and the project's earlier pack in it.
fn output_folder(
    env: &GenerateEnv,
    request: &GenerateRequest,
    protected: &[PathBuf],
    created_at: &str,
) -> Result<(PathBuf, EarlierPack), AppError> {
    let dir = match &request.output_dir {
        Some(dir) => parse_user_absolute_path(dir)?,
        None => {
            let parent = env.game_files_root.join(MENU_MAKER_DIR).join(OUTPUT_DIR);
            let name = format!("{}-{}", request.project.id, stamp(created_at));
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
    // The folders of the app's own data are never a pack, and the default output folder's
    // parent may hold packs but is not one.
    let own = env.game_files_root.join(MENU_MAKER_DIR);
    let mut guarded: Vec<PathBuf> = protected.iter().map(|path| real_path(path)).collect();
    for inner in ["library", "projects", "presets", super::styles::STYLES_DIR] {
        guarded.push(real_path(&own.join(inner)));
    }
    if guarded.iter().any(|path| overlaps(&real, path)) {
        return Err(AppError::InvalidPath(
            "the pack cannot be written into the source, the game, or the app's own folders; choose another folder",
        ));
    }
    let earlier = EarlierPack::in_folder(&dir, &request.project.id)?;
    Ok((dir, earlier))
}

fn frame_dict_mut<'a>(plist_root: &'a mut Value, name: &str) -> Option<&'a mut plist::Dictionary> {
    plist_root
        .as_dictionary_mut()?
        .get_mut("frames")?
        .as_dictionary_mut()?
        .get_mut(name)?
        .as_dictionary_mut()
}

fn frame_dict<'a>(plist_root: &'a Value, name: &str) -> Option<&'a plist::Dictionary> {
    plist_root
        .as_dictionary()?
        .get("frames")?
        .as_dictionary()?
        .get(name)?
        .as_dictionary()
}

fn mode_word(button: &ResolvedButton) -> String {
    serde_json::to_value(button.mode())
        .ok()
        .and_then(|value| value.as_str().map(str::to_string))
        .unwrap_or_default()
}

/// Generates one sheet into the folder of the new pack. `Ok(None)` when none of its buttons could
/// be drawn: the sheet is not written, and the notes say why. `max_pixels` is the most its drawn
/// buttons may have together.
fn generate_sheet(
    context: &ComposeContext,
    job: &Job,
    staging: &Staging,
    cancel: &AtomicBool,
    max_pixels: u64,
) -> Result<(Option<SheetOutcome>, Vec<Note>), AppError> {
    let split = split_sheet_candidate_memory(
        &job.candidate,
        &SplitterOptions {
            sheet_concurrency: 1,
            skip_icons: false,
        },
        || {},
    )?;
    let mut plist_root = split.plist_root;
    let mut sprites = split.sprites;
    let catalog = catalog();

    // The canvas of each button: the game's own for a sprite of the catalog, whatever the
    // source's plist says (packs made with older tools have trimmed canvases), and the sheet's
    // for a sprite of a mod.
    let targets: Vec<(&String, &ResolvedButton, (u32, u32))> = job
        .buttons
        .iter()
        .filter_map(|(name, button)| {
            let sprite = sprites.get(name)?;
            let canvas = match catalog.sprite(name) {
                Some(known) => known.sizes.at(job.quality),
                None => frame_dict(&plist_root, name)
                    .and_then(frame_canvas_size)
                    .unwrap_or_else(|| sprite.dimensions()),
            };
            Some((name, button, canvas))
        })
        .collect();

    // The drawn buttons are all kept until the sheet is packed, so they are counted while they are
    // drawn: nothing more is drawn once they are more than a sheet may have.
    let pixels = AtomicU64::new(0);
    let too_many = || pixels.load(Ordering::Relaxed) > max_pixels;
    let drawn: Vec<DrawnButton> = targets
        .into_par_iter()
        .map(|(name, button, canvas)| {
            let result = if cancel.load(Ordering::Relaxed) || too_many() {
                Err(Box::new(Note {
                    code: super::compose::NoteCode::NotDrawn,
                    level: NoteLevel::Warning,
                    sprite: name.clone(),
                    message: "Cancelled.".to_string(),
                    subject: None,
                }))
            } else {
                compose(context, button, canvas, job.quality)
            };
            if let Ok(composed) = &result {
                let (width, height) = composed.image.dimensions();
                pixels.fetch_add(u64::from(width) * u64::from(height), Ordering::Relaxed);
            }
            (name, button, canvas, result)
        })
        .collect();
    if cancel.load(Ordering::Relaxed) {
        return Err(AppError::Cancelled);
    }
    if too_many() {
        return Err(AppError::InvalidOperation(STYLE_TOO_LARGE_MESSAGE));
    }

    let mut notes = Vec::new();
    let mut made: Vec<Drawn> = Vec::new();
    let mut generated: HashSet<String> = HashSet::new();
    for (name, button, canvas, result) in drawn {
        let composed = match result {
            Ok(composed) => composed,
            Err(note) => {
                notes.push(*note);
                continue;
            }
        };
        notes.extend(composed.notes);
        let Some(frame) = frame_dict_mut(&mut plist_root, name) else {
            continue;
        };
        // The sprite is the canvas plus the padding: its middle is off the canvas's middle by
        // half the difference of the paddings.
        set_frame_canvas_size(frame, canvas);
        frame.insert(
            "spriteOffset".to_string(),
            Value::String("{0,0}".to_string()),
        );
        let padding = composed.padding;
        shift_sprite_offset(
            frame,
            -(padding.left as f32),
            -(padding.top as f32),
            -(padding.right as f32),
            -(padding.bottom as f32),
        );
        let (width, height) = composed.image.dimensions();
        let mut hasher = Sha256::new();
        hasher.update(width.to_le_bytes());
        hasher.update(height.to_le_bytes());
        hasher.update(composed.image.as_raw());
        let hash: String = hasher
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        made.push(Drawn {
            name: name.clone(),
            kind: button.button.kind.clone(),
            mode: mode_word(button),
            used: composed.used,
            hash: format!("sha256:{hash}"),
        });
        generated.insert(name.clone());
        sprites.insert(name.clone(), composed.image);
    }
    if made.is_empty() {
        return Ok((None, notes));
    }

    let total = sprites.len();
    let (atlas, _, _, _, merge_issues) = merge_plist_from_memory_keeping(
        &mut plist_root,
        &mut sprites,
        &job.candidate.stem,
        &MergerOptions {
            include_outside_plist_files: false,
            dimensions: None,
            sheet_concurrency: 1,
        },
        &|name| !generated.contains(name),
        &mut |_| {},
    )?;
    drop(merge_issues);
    if cancel.load(Ordering::Relaxed) {
        return Err(AppError::Cancelled);
    }
    save_sheet(
        &staging.pack_dir_for(&job.files())?.join(&job.folder),
        &job.candidate.stem,
        &plist_root,
        &atlas,
    )?;

    made.sort_by(|a, b| a.name.cmp(&b.name));
    Ok((
        Some(SheetOutcome {
            sheet: with_slashes(&job.folder.join(&job.candidate.stem)),
            files: job.files(),
            base: job.base.clone(),
            quality: job.quality,
            kept: total - made.len(),
            drawn: made,
        }),
        notes,
    ))
}

/// The jobs of a project: every source sheet that has a button to generate.
fn plan_jobs(env: &GenerateEnv, request: &GenerateRequest) -> Result<Plan, AppError> {
    let project = &request.project;
    let source = source_dir(&project.source, env.layout)?;
    let vanilla = vanilla_dir(env.layout);
    let sheets = discover_source(&source, vanilla.as_deref(), &request.qualities);
    let found_any = !sheets.is_empty();

    let mut protected = vec![source.clone()];
    if let Some(layout) = env.layout.filter(|layout| layout.geometry_dash_found()) {
        protected.push(layout.geometry_dash_dir.clone());
        protected.push(layout.resources.clone());
    }

    let catalog = catalog();
    let resolved: HashMap<String, ResolvedButton> = resolve_catalog(project)
        .into_iter()
        .filter(ResolvedButton::generates)
        .map(|button| (button.button.name.clone(), button))
        .collect();
    let mut jobs = Vec::new();
    for sheet in sheets {
        let buttons: HashMap<String, ResolvedButton> = catalog
            .sprites
            .iter()
            .filter(|sprite| sprite.sheet == sheet.base)
            .filter_map(|sprite| Some((sprite.name.clone(), resolved.get(&sprite.name)?.clone())))
            .collect();
        if buttons.is_empty() {
            continue;
        }
        jobs.push((
            sheet.pixels,
            Job {
                candidate: sheet.candidate,
                base: sheet.base,
                quality: sheet.quality,
                folder: PathBuf::new(),
                buttons,
            },
        ));
    }

    let mut found_geode = false;
    if project.geode.enabled {
        let dirs = geode_dirs(project.geode.dir.as_deref(), env.layout)?;
        protected.extend(dirs.iter().cloned());
        let sheets: Vec<GeodeSheet> = discover_geode(&dirs, &request.qualities)?;
        found_geode = !sheets.is_empty();
        for sheet in sheets {
            let buttons: HashMap<String, ResolvedButton> = sheet
                .frames
                .iter()
                .map(|frame| resolve(project, &frame.button))
                .filter(ResolvedButton::generates)
                .map(|button| (button.button.name.clone(), button))
                .collect();
            if buttons.is_empty() {
                continue;
            }
            let pixels = image::image_dimensions(&sheet.candidate.png_path)
                .map_or(0, |(width, height)| u64::from(width) * u64::from(height));
            jobs.push((
                pixels,
                Job {
                    folder: pack_folder(&sheet).to_path_buf(),
                    base: format!("{}/{}", sheet.mod_id, sheet.base),
                    quality: sheet.quality,
                    candidate: sheet.candidate,
                    buttons,
                },
            ));
        }
    }
    Ok(Plan {
        jobs,
        protected,
        found_sheets: found_any || found_geode,
    })
}

/// Whether the template of `button` has a picture for `quality` alone.
fn differs_at(library: &Library, button: &ResolvedButton, quality: Quality) -> bool {
    button
        .drawn_template()
        .and_then(|id| library.record(id)?.template)
        .is_some_and(|manifest| manifest.differs_at(button.variant(), quality))
}

/// What a run would say, worked out without writing anything.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditsPreview {
    /// The text `CREDITS.txt` would have if the pack were generated now.
    pub text: String,
    /// Buttons that would be generated.
    pub generated: usize,
    /// Sprites of the same sheets that would go back as they are.
    pub kept: usize,
    /// What the run would report: one note per button and cause.
    pub notes: Vec<Note>,
}

/// The credits and the notes of the pack `project` would give, without writing a sheet.
///
/// Every button a run would generate is drawn at the best quality its sheet has in the source,
/// which is the quality the credits of a run are written from. It is drawn again at another
/// quality only when its template has a picture for that one, or when the better one could not
/// be drawn. The sheets' pictures are not read: the plists say which sprites a sheet holds. A
/// project that generates nothing yet still has credits: they say so.
pub fn credits_preview(env: &GenerateEnv, project: &Project) -> Result<CreditsPreview, AppError> {
    project.check()?;
    let request = GenerateRequest {
        project: project.clone(),
        qualities: Vec::new(),
        output_dir: None,
    };
    let Plan {
        jobs, found_sheets, ..
    } = plan_jobs(env, &request)?;
    if !found_sheets {
        return Err(AppError::InvalidOperation(NO_SHEETS_MESSAGE));
    }
    let mut jobs: Vec<Job> = jobs.into_iter().map(|(_, job)| job).collect();
    jobs.sort_by(|a, b| (&a.base, b.quality).cmp(&(&b.base, a.quality)));

    let library = Library::open(env.game_files_root);
    let context = ComposeContext {
        library: &library,
        fonts: env.fonts,
        game_files_root: env.game_files_root,
    };
    let catalog = catalog();
    let mut sprites: BTreeMap<String, GeneratedSprite> = BTreeMap::new();
    let mut seen: HashSet<(super::compose::NoteCode, String, Option<String>)> = HashSet::new();
    let mut notes: Vec<Note> = Vec::new();
    // Per sheet with a generated button: its quality and the sprites it keeps.
    let mut sheets: Vec<(Quality, usize)> = Vec::new();
    for job in &jobs {
        let mut plist_root = Value::from_file(&job.candidate.plist_path)
            .map_err(|err| AppError::ParseError(format!("failed to parse plist: {err}")))?;
        normalize_plist_frames_to_format3(&mut plist_root);
        let frames = plist_root
            .as_dictionary()
            .and_then(|root| root.get("frames"))
            .and_then(Value::as_dictionary);
        let total = frames.map_or(0, plist::Dictionary::len);
        let mut targets: Vec<(&String, &ResolvedButton, (u32, u32))> = job
            .buttons
            .iter()
            .filter_map(|(name, button)| {
                let frame = frames?.get(name)?.as_dictionary()?;
                let canvas = match catalog.sprite(name) {
                    Some(known) => known.sizes.at(job.quality),
                    None => frame_canvas_size(frame)?,
                };
                Some((name, button, canvas))
            })
            .collect();
        targets.sort_by(|a, b| a.0.cmp(b.0));
        // What a better quality of the sheet was drawn with holds for this one too, unless the
        // template has a picture of its own for it.
        let in_sheet = targets.len();
        targets.retain(|(name, button, _)| {
            !sprites.contains_key(*name) || differs_at(&library, button, job.quality)
        });
        let mut made = in_sheet - targets.len();
        let drawn: Vec<_> = targets
            .into_par_iter()
            .map(|(name, button, canvas)| {
                // Only what the picture is made of is kept, not the picture.
                let result = (!env.cancel.load(Ordering::Relaxed)).then(|| {
                    compose(&context, button, canvas, job.quality)
                        .map(|composed| (composed.used, composed.notes))
                });
                (name, button, result)
            })
            .collect();
        if env.cancel.load(Ordering::Relaxed) {
            return Err(AppError::Cancelled);
        }
        for (name, button, result) in drawn {
            let (used, sprite_notes): (Option<Used>, Vec<Note>) = match result {
                Some(Ok((used, notes))) => (Some(used), notes),
                Some(Err(note)) => (None, vec![*note]),
                None => (None, Vec::new()),
            };
            for note in sprite_notes {
                if seen.insert((note.code, note.sprite.clone(), note.subject.clone())) {
                    notes.push(note);
                }
            }
            let Some(used) = used else {
                continue;
            };
            made += 1;
            sprites
                .entry(name.clone())
                .or_insert_with(|| GeneratedSprite {
                    name: name.clone(),
                    sheet: job.base.clone(),
                    kind: button.button.kind.clone(),
                    mode: mode_word(button),
                    used: used.clone(),
                    output_hash: BTreeMap::new(),
                })
                .also_used(&used);
        }
        if made > 0 {
            sheets.push((job.quality, total.saturating_sub(made)));
        }
    }
    let sprites: Vec<GeneratedSprite> = sprites.into_values().collect();
    notes.sort_by(|a, b| {
        (b.level, a.code, &a.sprite, &a.subject).cmp(&(a.level, b.code, &b.sprite, &b.subject))
    });
    let mut qualities: Vec<Quality> = sheets.iter().map(|(quality, _)| *quality).collect();
    qualities.sort();
    qualities.dedup();
    // As a run counts them: the sprites kept at the best quality there is.
    let kept: usize = match qualities.last() {
        Some(top) => sheets
            .iter()
            .filter(|(quality, _)| quality == top)
            .map(|(_, kept)| kept)
            .sum(),
        None => 0,
    };

    let created_at = now_rfc3339();
    let facts = PackFacts {
        project,
        app_version: env!("CARGO_PKG_VERSION"),
        created_at: &created_at,
        qualities: &qualities,
        sprites: &sprites,
        kept,
        notes: &notes,
    };
    Ok(CreditsPreview {
        text: credits_text(&facts, &library),
        generated: sprites.len(),
        kept,
        notes,
    })
}

/// Generates the pack of `request.project` into a new folder.
pub fn generate(
    env: &GenerateEnv,
    request: &GenerateRequest,
    on_progress: &(dyn Fn(GenerateProgress) + Sync),
) -> Result<GenerateReport, AppError> {
    generate_within(env, request, on_progress, MAX_STYLED_SHEET_PIXELS)
}

/// [`generate`] with the most pixels the drawn buttons of a sheet may have together.
pub(super) fn generate_within(
    env: &GenerateEnv,
    request: &GenerateRequest,
    on_progress: &(dyn Fn(GenerateProgress) + Sync),
    max_sheet_pixels: u64,
) -> Result<GenerateReport, AppError> {
    let started = Instant::now();
    let project = &request.project;
    project.check()?;
    let created_at = now_rfc3339();

    let Plan {
        jobs,
        protected,
        found_sheets,
    } = plan_jobs(env, request)?;
    if !found_sheets {
        return Err(AppError::InvalidOperation(NO_SHEETS_MESSAGE));
    }
    if jobs.is_empty() {
        return Err(AppError::InvalidOperation(NOTHING_TO_GENERATE_MESSAGE));
    }
    let (out, earlier) = output_folder(env, request, &protected, &created_at)?;
    // Said before the work and not after it.
    let own_files = [CREDITS_FILE, PROVENANCE_FILE].map(PathBuf::from);
    let planned: Vec<PathBuf> = jobs
        .iter()
        .flat_map(|(_, job)| job.files())
        .chain(own_files.clone())
        .collect();
    earlier.check_room(&planned)?;
    // Dropped on every way out of here that is not the end: the folder is as it was then.
    let staging = Staging::begin(&out)?;

    let library = Library::open(env.game_files_root);
    let context = ComposeContext {
        library: &library,
        fonts: env.fonts,
        game_files_root: env.game_files_root,
    };
    let total = jobs.len();
    let done = std::sync::atomic::AtomicUsize::new(0);
    let results = run_sheet_jobs(jobs, SHEETS_AT_ONCE, env.cancel, |job| {
        let result = generate_sheet(&context, &job, &staging, env.cancel, max_sheet_pixels);
        on_progress(GenerateProgress {
            sheets_done: done.fetch_add(1, Ordering::Relaxed) + 1,
            sheets_total: total,
            sheet: job.candidate.stem.clone(),
        });
        result
    });
    let finished: Vec<_> = results?.into_iter().collect::<Result<_, AppError>>()?;

    let mut outcomes: Vec<SheetOutcome> = Vec::new();
    let mut seen: HashSet<(super::compose::NoteCode, String, Option<String>)> = HashSet::new();
    let mut notes: Vec<Note> = Vec::new();
    for (outcome, sheet_notes) in finished {
        for note in sheet_notes {
            if seen.insert((note.code, note.sprite.clone(), note.subject.clone())) {
                notes.push(note);
            }
        }
        outcomes.extend(outcome);
    }
    if outcomes.is_empty() {
        // Every button failed: the first reason is the most useful thing to say.
        return Err(match notes.first() {
            Some(note) => AppError::ParseError(format!("nothing was generated. {}", note.message)),
            None => AppError::InvalidOperation(NOTHING_TO_GENERATE_MESSAGE),
        });
    }
    outcomes.sort_by(|a, b| (&a.sheet, a.quality).cmp(&(&b.sheet, b.quality)));
    notes.sort_by(|a, b| {
        (b.level, a.code, &a.sprite, &a.subject).cmp(&(a.level, b.code, &b.sprite, &b.subject))
    });

    // One record per sprite over all qualities: what the highest quality was made of, and the
    // pictures a template has for the others.
    let mut by_name: BTreeMap<String, GeneratedSprite> = BTreeMap::new();
    let mut by_quality: Vec<&SheetOutcome> = outcomes.iter().collect();
    by_quality.sort_by_key(|outcome| std::cmp::Reverse(outcome.quality));
    for outcome in by_quality {
        for drawn in &outcome.drawn {
            let sprite = by_name
                .entry(drawn.name.clone())
                .or_insert_with(|| GeneratedSprite {
                    name: drawn.name.clone(),
                    sheet: outcome.base.clone(),
                    kind: drawn.kind.clone(),
                    mode: drawn.mode.clone(),
                    used: drawn.used.clone(),
                    output_hash: BTreeMap::new(),
                });
            sprite.also_used(&drawn.used);
            sprite
                .output_hash
                .insert(outcome.quality, drawn.hash.clone());
        }
    }
    let sprites: Vec<GeneratedSprite> = by_name.into_values().collect();
    let mut qualities: Vec<Quality> = outcomes.iter().map(|outcome| outcome.quality).collect();
    qualities.sort();
    qualities.dedup();
    let top = *qualities.last().expect("there is an outcome");
    let kept: usize = outcomes
        .iter()
        .filter(|outcome| outcome.quality == top)
        .map(|outcome| outcome.kept)
        .sum();

    let facts = PackFacts {
        project,
        app_version: env!("CARGO_PKG_VERSION"),
        created_at: &created_at,
        qualities: &qualities,
        sprites: &sprites,
        kept,
        notes: &notes,
    };
    let pack_dir = staging.pack_dir_for(&own_files)?;
    write_whole(
        &pack_dir.join(CREDITS_FILE),
        credits_text(&facts, &library).as_bytes(),
    )?;
    // The provenance file lists the others, and is the last to be moved in.
    let files: Vec<PathBuf> = outcomes
        .iter()
        .flat_map(|outcome| outcome.files.clone())
        .chain(own_files)
        .collect();
    let hashes: BTreeMap<String, String> = files[..files.len() - 1]
        .par_iter()
        .map(|file| Ok((with_slashes(file), file_hash(&pack_dir.join(file))?)))
        .collect::<Result<_, AppError>>()?;
    let mut record = serde_json::to_vec_pretty(&provenance(&facts, &library, &hashes))
        .map_err(|err| AppError::ParseError(format!("the provenance cannot be written: {err}")))?;
    record.push(b'\n');
    write_whole(&pack_dir.join(PROVENANCE_FILE), &record)?;

    if env.cancel.load(Ordering::Relaxed) {
        return Err(AppError::Cancelled);
    }
    staging.publish(&project.id, &files)?;

    Ok(GenerateReport {
        output_dir: out.to_string_lossy().to_string(),
        sheets: outcomes
            .iter()
            .map(|outcome| SheetReport {
                sheet: outcome.sheet.clone(),
                quality: outcome.quality,
                generated: outcome.drawn.len(),
                kept: outcome.kept,
            })
            .collect(),
        generated: sprites.len(),
        kept,
        notes,
        credits_file: CREDITS_FILE.to_string(),
        provenance_file: PROVENANCE_FILE.to_string(),
        elapsed_ms: started.elapsed().as_millis(),
    })
}
