//! Menu Recolor: discover sprites, tag them, apply a hue-band recipe, write changed PNGs.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Instant, UNIX_EPOCH};

use image::{imageops::FilterType, RgbaImage};
use plist::Value;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::core::color::{apply_color_recipe, ColorRecipe};
use crate::core::contracts::{
    phase_defaults, MenuRecolorOptions, MenuRecolorRuleSet, SpriteOverride,
};
use crate::core::dir_entry::is_dir;
use crate::core::discovery::{has_extension, FileListing, SheetCandidate};
use crate::core::errors::AppError;
use crate::core::game_files::{
    ensure_sheet_split_cached, locate_current_sheet_pair, GameFilesLayout,
};
use crate::core::image_io::{rgba_png_data_url, save_rgba_png_fast};
use crate::core::plist::normalize_plist_frames_to_format3;
use crate::core::report::{OperationProgress, OperationReport, ReportIssue, ReportLevel};
use crate::core::safe_fs::path_from_slashes;
use crate::core::sheet_jobs::run_sheet_jobs;
use crate::core::splitter::{write_creating_folder, OpenSheet};
use crate::core::sprite_index::try_index_sheet_pairs;
use crate::core::work_windows::{atlas_pixels, weighted_windows, SHEET_BATCH_MAX_PIXELS};

const THUMB_MAX_EDGE: u32 = 72;
pub(crate) const THUMB_BATCH_LIMIT: usize = 160;

/// Menu chrome gamesheets. High (`-uhd`) is preferred, then medium (`-hd`), then low.
const MENU_SHEET_BASES: &[&str] = &[
    "GJ_GameSheet03",
    "GJ_GameSheet04",
    "GJ_LaunchSheet",
    "GauntletSheet",
    "GJ_ShopSheet",
    "GJ_ShopSheet01",
    "GJ_ShopSheet02",
    "GJ_ShopSheet03",
];

const GEODE_LOADER_SHEET_BASES: &[&str] = &["BlankSheet", "APISheet", "LogoSheet"];

/// Loose vanilla PNGs menu packs recolor outside a gamesheet.
const MENU_LOOSE_PNG_BASES: &[&str] = &[
    "GJ_button_01",
    "GJ_button_02",
    "GJ_button_03",
    "GJ_button_04",
    "GJ_button_05",
    "GJ_button_06",
    "GJ_square01",
    "GJ_square02",
    "GJ_square03",
    "GJ_square04",
    "GJ_square05",
    "GJ_square06",
    "GJ_squareB_01",
    "GJ_gradientBG",
    "GJ_moveBtn",
    "GJ_moveSBtn",
    "GJ_progressBar_001",
    "bigFont",
    "chatFont",
    "goldFont",
    "edit_barBG_001",
    "square01_001",
    "sliderBar",
    "sliderBar2",
    "slidergroove",
    "slidergroove_02",
    "slidergroove2",
    "sliderthumb",
    "sliderthumbsel",
    "loadingCircle",
    "smallDot",
    "GE_button_01",
    "GE_button_02",
    "GE_button_03",
    "GE_button_04",
    "dragIcon",
    "tab-gradient-mask",
];

const DEFAULT_INPUT_DIR_NAME: &str = "menu-recolor-default";
const STAGE_MANIFEST_NAME: &str = "manifest.json";
const STAGE_MANIFEST_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MenuRecolorDefaultInput {
    pub input_dir: String,
    pub sheet_stem: String,
}

/// Most decoded sheets the thumbnail session keeps (PERF-12). A 4096x4096 sheet is about
/// 64 MB of RGBA; the least recently used sheet is dropped and decoded again when needed.
pub(crate) const THUMB_DECODED_SHEETS_MAX: usize = 4;

struct ThumbSession {
    input_dir: PathBuf,
    sources_by_id: HashMap<String, SpriteSource>,
    sheets: Vec<SheetCandidate>,
    decoded: BTreeMap<usize, OpenSheet>,
    /// Candidate indices in `decoded`, least recently used first.
    decoded_order: VecDeque<usize>,
}

/// Marks the sheet as just used and drops the least recently used sheets beyond
/// [`THUMB_DECODED_SHEETS_MAX`] (`decoded` and `order` are a [`ThumbSession`]'s fields).
fn touch_decoded<T>(
    decoded: &mut BTreeMap<usize, T>,
    order: &mut VecDeque<usize>,
    candidate_index: usize,
) {
    order.retain(|&index| index != candidate_index);
    order.push_back(candidate_index);
    while order.len() > THUMB_DECODED_SHEETS_MAX {
        if let Some(oldest) = order.pop_front() {
            decoded.remove(&oldest);
        }
    }
}

fn thumb_session_lock() -> &'static Mutex<Option<ThumbSession>> {
    static LOCK: OnceLock<Mutex<Option<ThumbSession>>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(None))
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredSprite {
    pub id: String,
    pub name: String,
    pub relative_path: String,
    pub tags: Vec<String>,
    pub sheet_stem: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MenuRecolorThumb {
    pub id: String,
    pub data_url: String,
}

#[derive(Debug, Clone)]
struct SpriteSource {
    sprite: DiscoveredSprite,
    kind: SpriteKind,
}

impl SpriteSource {
    /// The sheet the sprite is cut from. `None` for a loose PNG.
    fn sheet_index(&self) -> Option<usize> {
        match &self.kind {
            SpriteKind::SheetFrame {
                candidate_index, ..
            } => Some(*candidate_index),
            SpriteKind::LoosePng { .. } => None,
        }
    }
}

#[derive(Debug, Clone)]
enum SpriteKind {
    SheetFrame {
        candidate_index: usize,
        frame_name: String,
    },
    LoosePng {
        path: PathBuf,
    },
}

pub fn tag_sprite(relative_path: &str, file_name: &str, sheet_stem: Option<&str>) -> Vec<String> {
    let mut tags = Vec::new();
    let raw_stem = file_stem(file_name);
    let stem = raw_stem.to_ascii_lowercase();
    let flat = squashed(&stem);
    let sheet = sheet_base(sheet_stem);
    if sheet == "blanksheet" {
        tags.push("chrome".to_string());
        if let Some(stem) = sheet_stem.map(str::trim).filter(|stem| !stem.is_empty()) {
            tags.push(format!("sheet:{stem}"));
        }
        return tags;
    }
    if path_has_icons_segment(relative_path) || is_player_icon_name(&stem, &flat) {
        tags.push("icons".to_string());
    }
    if is_face_name(file_name) {
        tags.push("faces".to_string());
    }
    if is_font_name(file_name) {
        tags.push("font".to_string());
    }
    if is_effect_name(&flat) && !is_button_name(&stem) {
        tags.push("fx".to_string());
    }
    if is_symbol_name(raw_stem, &stem, &flat) {
        tags.push("symbols".to_string());
    }
    if is_editor_name(&stem, &flat) && !is_pause_menu_editor_button(&stem) {
        tags.push("editor".to_string());
    }
    if is_shop_name(&flat) || sheet.starts_with("gj_shopsheet") {
        tags.push("shop".to_string());
    }
    if (is_gauntlet_name(&flat) || sheet == "gauntletsheet") && !flat.contains("lostgauntletslabel")
    {
        tags.push("gauntlet".to_string());
    }
    if is_chrome_name(&stem, &flat) {
        tags.push("chrome".to_string());
    }
    if is_geode_source(&stem, &flat, &sheet) && !is_api_menu_chrome(&flat) {
        tags.push("geode".to_string());
    }
    if is_logo_name(&flat, &sheet) {
        tags.push("logos".to_string());
    }
    let tagged_elsewhere = tags.iter().any(|tag| {
        matches!(
            tag.as_str(),
            "chrome" | "symbols" | "faces" | "font" | "fx" | "editor" | "icons"
        )
    });
    if is_gameplay_sheet(&sheet) && !tagged_elsewhere {
        tags.push("objects".to_string());
    }
    if let Some(stem) = sheet_stem.map(str::trim).filter(|stem| !stem.is_empty()) {
        tags.push(format!("sheet:{stem}"));
    }
    tags
}

pub fn rule_set_includes(tags: &[String], rule: MenuRecolorRuleSet) -> bool {
    let has = |name: &str| tags.iter().any(|tag| tag == name);
    match rule {
        MenuRecolorRuleSet::MenuChrome => {
            has("chrome")
                && !has("symbols")
                && !has("faces")
                && !has("font")
                && !has("fx")
                && !has("editor")
                && !has("icons")
                && !has("objects")
                && !has("geode")
                && !has("shop")
                && !has("gauntlet")
                && !has("logos")
        }
        MenuRecolorRuleSet::Symbols => has("symbols") && !has("faces"),
        MenuRecolorRuleSet::FacesOnly => has("faces"),
        MenuRecolorRuleSet::Fonts => has("font"),
        MenuRecolorRuleSet::Editor => has("editor"),
        MenuRecolorRuleSet::Shop => has("shop"),
        MenuRecolorRuleSet::Gauntlets => has("gauntlet"),
        MenuRecolorRuleSet::Objects => has("objects"),
        MenuRecolorRuleSet::Effects => has("fx"),
        MenuRecolorRuleSet::Icons => has("icons"),
        MenuRecolorRuleSet::Geode => has("geode"),
        MenuRecolorRuleSet::Logos => has("logos"),
        MenuRecolorRuleSet::ExceptIcons => !has("icons"),
    }
}

pub fn effective_recolor(
    included: bool,
    global: &ColorRecipe,
    ov: &SpriteOverride,
) -> Option<(ColorRecipe, f32)> {
    if !included {
        return None;
    }
    match ov {
        SpriteOverride::Off => None,
        SpriteOverride::Inherit => Some((global.clone(), 1.0)),
        SpriteOverride::Strength { amount } => Some((global.clone(), amount.clamp(0.0, 1.0))),
        SpriteOverride::Custom { recipe } => Some((recipe.clone().normalized(), 1.0)),
    }
}

fn sprite_included(sprite: &DiscoveredSprite, options: &MenuRecolorOptions) -> bool {
    if let Some(bit) = options.includes.get(&sprite.id) {
        return *bit;
    }
    rule_set_includes(&sprite.tags, options.rule_set)
}

pub fn discover_menu_sprites(input_dir: &Path) -> Result<Vec<DiscoveredSprite>, AppError> {
    let sources = discover_sources(input_dir)?.sources;
    Ok(sources.into_iter().map(|source| source.sprite).collect())
}

fn preferred_tier_stems(base: &str) -> [String; 3] {
    [
        format!("{base}-uhd"),
        format!("{base}-hd"),
        base.to_string(),
    ]
}

fn resolve_first_sheet(
    layout: &GameFilesLayout,
    relative_dir: &Path,
    base: &str,
) -> Result<Option<SheetCandidate>, AppError> {
    for stem in preferred_tier_stems(base) {
        if let Some(pair) = locate_current_sheet_pair(layout, relative_dir, &stem)? {
            return Ok(Some(pair));
        }
    }
    Ok(None)
}

fn resolve_menu_sheets(layout: &GameFilesLayout) -> Result<Vec<SheetCandidate>, AppError> {
    let mut pairs = Vec::new();
    for base in MENU_SHEET_BASES {
        if let Some(pair) = resolve_first_sheet(layout, Path::new(""), base)? {
            pairs.push(pair);
        }
    }
    for base in GEODE_LOADER_SHEET_BASES {
        if let Some(pair) = resolve_first_sheet(layout, Path::new("geode.loader"), base)? {
            pairs.push(pair);
        }
    }
    // Best effort, in one batch: every sheet is decoded for its sprite hashes on first use.
    let to_index: Vec<_> = pairs
        .iter()
        .map(|pair| {
            (
                pair.relative_dir.clone(),
                pair.stem.clone(),
                pair.plist_path.clone(),
                pair.png_path.clone(),
            )
        })
        .collect();
    try_index_sheet_pairs(layout, &to_index);
    Ok(pairs)
}

fn resolve_loose_png(layout: &GameFilesLayout, base: &str) -> Option<PathBuf> {
    for relative in [Path::new(""), Path::new("geode.loader")] {
        let dir = crate::core::game_files::resolve_current_source_dir(layout, relative);
        for stem in preferred_tier_stems(base) {
            let path = dir.join(format!("{stem}.png"));
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

fn link_or_copy(src: &Path, dest: &Path) -> Result<(), AppError> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    if fs::hard_link(src, dest).is_err() {
        fs::copy(src, dest)?;
    }
    Ok(())
}

fn mirror_dir_hardlink(src: &Path, dest: &Path) -> Result<(), AppError> {
    fs::create_dir_all(dest)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        let target = dest.join(entry.file_name());
        if is_dir(&entry) {
            mirror_dir_hardlink(&path, &target)?;
        } else {
            link_or_copy(&path, &target)?;
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct DefaultStageManifest {
    version: u32,
    sheets: Vec<DefaultStageSheet>,
    loose: Vec<DefaultStageFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct DefaultStageSheet {
    stem: String,
    plist_len: u64,
    plist_modified_secs: u64,
    png_len: u64,
    png_modified_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct DefaultStageFile {
    name: String,
    len: u64,
    modified_secs: u64,
}

fn file_stamp(path: &Path) -> Result<(u64, u64), AppError> {
    let meta = fs::metadata(path)?;
    let modified = meta.modified().unwrap_or(UNIX_EPOCH);
    let secs = modified
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Ok((meta.len(), secs))
}

fn sheet_record(pair: &SheetCandidate) -> Result<DefaultStageSheet, AppError> {
    let (plist_len, plist_modified_secs) = file_stamp(&pair.plist_path)?;
    let (png_len, png_modified_secs) = file_stamp(&pair.png_path)?;
    Ok(DefaultStageSheet {
        stem: pair.stem.clone(),
        plist_len,
        plist_modified_secs,
        png_len,
        png_modified_secs,
    })
}

fn loose_record(path: &Path) -> Result<Option<DefaultStageFile>, AppError> {
    let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
        return Ok(None);
    };
    let (len, modified_secs) = file_stamp(path)?;
    Ok(Some(DefaultStageFile {
        name: name.to_string(),
        len,
        modified_secs,
    }))
}

fn read_stage_manifest(stage: &Path) -> Option<DefaultStageManifest> {
    let text = fs::read_to_string(stage.join(STAGE_MANIFEST_NAME)).ok()?;
    serde_json::from_str(&text).ok()
}

fn stage_matches(
    stage: &Path,
    manifest: &DefaultStageManifest,
    sheets: &[DefaultStageSheet],
    loose: &[DefaultStageFile],
) -> bool {
    if manifest.version != STAGE_MANIFEST_VERSION
        || manifest.sheets != sheets
        || manifest.loose != loose
    {
        return false;
    }
    sheets.iter().all(|sheet| {
        stage
            .join(&sheet.stem)
            .join(format!("{}.plist", sheet.stem))
            .is_file()
    }) && loose.iter().all(|file| stage.join(&file.name).is_file())
}

fn write_stage_manifest(
    stage: &Path,
    sheets: Vec<DefaultStageSheet>,
    loose: Vec<DefaultStageFile>,
) -> Result<(), AppError> {
    let manifest = DefaultStageManifest {
        version: STAGE_MANIFEST_VERSION,
        sheets,
        loose,
    };
    let text = serde_json::to_string_pretty(&manifest)
        .map_err(|err| AppError::ParseError(format!("menu recolor cache: {err}")))?;
    fs::write(stage.join(STAGE_MANIFEST_NAME), text)?;
    Ok(())
}

fn clear_stale_stage_entries(
    stage: &Path,
    sheets: &[DefaultStageSheet],
    loose: &[DefaultStageFile],
) -> Result<(), AppError> {
    if !stage.is_dir() {
        return Ok(());
    }
    let keep_dirs: HashSet<&str> = sheets.iter().map(|sheet| sheet.stem.as_str()).collect();
    let keep_files: HashSet<&str> = loose.iter().map(|file| file.name.as_str()).collect();
    for entry in fs::read_dir(stage)? {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name == STAGE_MANIFEST_NAME {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            if !keep_dirs.contains(name.as_ref()) {
                fs::remove_dir_all(path)?;
            }
        } else if !keep_files.contains(name.as_ref()) {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

fn ready_cached_stage(stage: &Path) -> Option<MenuRecolorDefaultInput> {
    let manifest = read_stage_manifest(stage)?;
    if manifest.version != STAGE_MANIFEST_VERSION {
        return None;
    }
    let sheets_ready = manifest.sheets.iter().all(|sheet| {
        stage
            .join(&sheet.stem)
            .join(format!("{}.plist", sheet.stem))
            .is_file()
    });
    let loose_ready = manifest
        .loose
        .iter()
        .all(|file| stage.join(&file.name).is_file());
    if !sheets_ready || !loose_ready {
        return None;
    }
    let sheet_stem = manifest
        .sheets
        .iter()
        .map(|sheet| sheet.stem.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    Some(MenuRecolorDefaultInput {
        input_dir: stage.to_string_lossy().to_string(),
        sheet_stem,
    })
}

/// Split-cache the default menu gamesheets and standalone PNGs into one folder.
/// A later open reuses that folder when the vanilla files have not changed.
/// Custom input folders are not copied into this cache.
pub fn ensure_menu_recolor_default_input(
    layout: &GameFilesLayout,
) -> Result<Option<MenuRecolorDefaultInput>, AppError> {
    let stage = layout.current_split.join(DEFAULT_INPUT_DIR_NAME);
    if !layout.geometry_dash_found() {
        return Ok(ready_cached_stage(&stage));
    }
    let pairs = resolve_menu_sheets(layout)?;
    let loose_paths: Vec<PathBuf> = MENU_LOOSE_PNG_BASES
        .iter()
        .filter_map(|base| resolve_loose_png(layout, base))
        .collect();
    if pairs.is_empty() && loose_paths.is_empty() {
        return Ok(ready_cached_stage(&stage));
    }

    let mut sheets = Vec::with_capacity(pairs.len());
    for pair in &pairs {
        sheets.push(sheet_record(pair)?);
    }
    let mut loose = Vec::with_capacity(loose_paths.len());
    for png in &loose_paths {
        if let Some(record) = loose_record(png)? {
            loose.push(record);
        }
    }

    let sheet_stem = sheets
        .iter()
        .map(|sheet| sheet.stem.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    if let Some(existing) = read_stage_manifest(&stage) {
        if stage_matches(&stage, &existing, &sheets, &loose) {
            return Ok(Some(MenuRecolorDefaultInput {
                input_dir: stage.to_string_lossy().to_string(),
                sheet_stem,
            }));
        }
    }

    fs::create_dir_all(&stage)?;
    let previous = read_stage_manifest(&stage);
    let mut outdated = Vec::new();
    for pair in &pairs {
        let Some(record) = sheets.iter().find(|sheet| sheet.stem == pair.stem) else {
            continue;
        };
        let dest = stage.join(&pair.stem);
        let unchanged = previous.as_ref().is_some_and(|manifest| {
            manifest.sheets.iter().any(|sheet| sheet == record)
                && dest.join(format!("{}.plist", pair.stem)).is_file()
        });
        if !unchanged {
            outdated.push((pair, dest));
        }
    }
    let splitter_opts = phase_defaults().splitter;
    let pixels: Vec<u64> = outdated
        .iter()
        .map(|(pair, _)| atlas_pixels(&pair.png_path))
        .collect();
    for window in weighted_windows(&pixels, SHEET_BATCH_MAX_PIXELS) {
        let staged: Vec<Result<(), AppError>> = outdated[window]
            .par_iter()
            .map(|(pair, dest)| {
                let split_dir = ensure_sheet_split_cached(layout, pair, &splitter_opts)?;
                if dest.exists() {
                    fs::remove_dir_all(dest)?;
                }
                mirror_dir_hardlink(&split_dir, dest)
            })
            .collect();
        staged.into_iter().collect::<Result<(), AppError>>()?;
    }
    for png in &loose_paths {
        let Some(name) = png.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        let Some(record) = loose.iter().find(|file| file.name == name) else {
            continue;
        };
        let dest = stage.join(name);
        let unchanged = previous.as_ref().is_some_and(|manifest| {
            manifest.loose.iter().any(|file| file == record) && dest.is_file()
        });
        if unchanged {
            continue;
        }
        if dest.exists() {
            fs::remove_file(&dest)?;
        }
        link_or_copy(png, &dest)?;
    }
    clear_stale_stage_entries(&stage, &sheets, &loose)?;
    write_stage_manifest(&stage, sheets, loose)?;

    Ok(Some(MenuRecolorDefaultInput {
        input_dir: stage.to_string_lossy().to_string(),
        sheet_stem,
    }))
}

/// Everything recolorable below an input folder.
struct DiscoveredSources {
    sources: Vec<SpriteSource>,
    /// `SpriteKind::SheetFrame::candidate_index` points into this list.
    sheets: Vec<SheetCandidate>,
    /// Plists without a `frames` section.
    skipped: Vec<ReportIssue>,
}

fn discover_sources(input_dir: &Path) -> Result<DiscoveredSources, AppError> {
    let listing = FileListing::walk(input_dir)?;
    let sheets = listing.sheet_pairs()?;
    let mut paired_pngs = HashSet::new();
    for sheet in &sheets {
        paired_pngs.insert(sheet.png_path.clone());
    }
    let orphan_stems = orphan_plist_stems_by_dir(&listing, &sheets);
    let sheet_sources: Vec<Result<Option<Vec<SpriteSource>>, AppError>> = sheets
        .par_iter()
        .enumerate()
        // Large sheets have similar names, so they are neighbours: hand them out one by one.
        .with_max_len(1)
        .map(|(index, sheet)| sheet_sources(index, sheet))
        .collect();
    let mut sources = Vec::new();
    let mut skipped = Vec::new();
    for (sheet, found) in sheets.iter().zip(sheet_sources) {
        match found? {
            Some(found) => sources.extend(found),
            None => skipped.push(ReportIssue {
                level: ReportLevel::Warning,
                message: "Skipped plist with no frames section.".to_string(),
                file: Some(sheet.plist_path.display().to_string()),
            }),
        }
    }
    let loose_sources: Vec<Result<Option<SpriteSource>, AppError>> = listing
        .unpaired_png_keys(&paired_pngs)?
        .into_par_iter()
        .with_min_len(LOOSE_PNGS_PER_JOB)
        .map(|png| {
            let folder = png.png_path.parent().unwrap_or(Path::new(""));
            let sheet_stem = orphan_stems.get(folder).cloned();
            loose_source(input_dir, png.png_path, &png.stem, sheet_stem)
        })
        .collect();
    for source in loose_sources {
        sources.extend(source?);
    }
    sources.par_sort_by(|left, right| left.sprite.id.cmp(&right.sprite.id));
    Ok(DiscoveredSources {
        sources,
        sheets,
        skipped,
    })
}

/// Naming and tagging a loose PNG takes a few microseconds, so workers take many at a time.
const LOOSE_PNGS_PER_JOB: usize = 64;

/// The sprites of one sheet. `None` when its plist has no `frames` section.
fn sheet_sources(
    index: usize,
    sheet: &SheetCandidate,
) -> Result<Option<Vec<SpriteSource>>, AppError> {
    if is_exempt_gamesheet_stem(&sheet.stem) {
        return Ok(Some(Vec::new()));
    }
    let Some(frame_names) = frame_names_in_plist(&sheet.plist_path)? else {
        return Ok(None);
    };
    let sources = frame_names.into_iter().map(|frame_name| {
        let name = file_name_only(&frame_name);
        let relative_path = sheet_frame_relative(sheet, &name);
        let id = format!("sheet:{relative_path}");
        let tags = tag_sprite(
            &sheet_relative_for_tags(sheet, &name),
            &name,
            Some(&sheet.stem),
        );
        SpriteSource {
            sprite: DiscoveredSprite {
                id,
                name,
                relative_path,
                tags,
                sheet_stem: Some(sheet.stem.clone()),
            },
            kind: SpriteKind::SheetFrame {
                candidate_index: index,
                frame_name,
            },
        }
    });
    Ok(Some(sources.collect()))
}

/// A PNG without a plist. `None` when it belongs to a sheet that is never recolored.
fn loose_source(
    input_dir: &Path,
    path: PathBuf,
    stem: &str,
    sheet_stem: Option<String>,
) -> Result<Option<SpriteSource>, AppError> {
    let relative = loose_relative(input_dir, &path)?;
    let name = format!("{stem}.png");
    if is_exempt_gamesheet_reference(sheet_stem.as_deref(), &relative, &name) {
        return Ok(None);
    }
    Ok(Some(SpriteSource {
        sprite: DiscoveredSprite {
            id: format!("png:{relative}"),
            tags: tag_sprite(&relative, &name, sheet_stem.as_deref()),
            name,
            relative_path: relative,
            sheet_stem,
        },
        kind: SpriteKind::LoosePng { path },
    }))
}

/// Split-cache folders keep a plist without the atlas PNG. Attach that stem to loose frames.
fn orphan_plist_stems_by_dir(
    listing: &FileListing,
    sheets: &[SheetCandidate],
) -> HashMap<PathBuf, String> {
    let paired_plist: HashSet<&Path> = sheets
        .iter()
        .map(|sheet| sheet.plist_path.as_path())
        .collect();
    let mut stems = HashMap::new();
    for path in listing.paths() {
        if !has_extension(path, "plist") || paired_plist.contains(path) {
            continue;
        }
        let (Some(stem), Some(parent)) = (
            path.file_stem().and_then(|value| value.to_str()),
            path.parent(),
        ) else {
            continue;
        };
        // The first plist in directory order names the folder.
        stems
            .entry(parent.to_path_buf())
            .or_insert_with(|| stem.to_string());
    }
    stems
}

pub fn menu_recolor_thumbs(
    input_dir: &Path,
    sprite_ids: &[String],
) -> Result<Vec<MenuRecolorThumb>, AppError> {
    let ids: Vec<String> = sprite_ids.iter().take(THUMB_BATCH_LIMIT).cloned().collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }

    let mut guard = thumb_session_lock()
        .lock()
        .map_err(|_| AppError::InvalidOperation("menu recolor thumb cache lock poisoned"))?;
    if guard
        .as_ref()
        .map(|session| session.input_dir != input_dir)
        .unwrap_or(true)
    {
        let DiscoveredSources {
            sources, sheets, ..
        } = discover_sources(input_dir)?;
        let mut sources_by_id = HashMap::with_capacity(sources.len());
        for source in sources {
            sources_by_id.insert(source.sprite.id.clone(), source);
        }
        *guard = Some(ThumbSession {
            input_dir: input_dir.to_path_buf(),
            sources_by_id,
            sheets,
            decoded: BTreeMap::new(),
            decoded_order: VecDeque::new(),
        });
    }
    let session = guard
        .as_mut()
        .ok_or_else(|| AppError::InvalidOperation("menu recolor thumb session missing"))?;

    let mut thumbs = Vec::with_capacity(ids.len());
    let requested = ids.iter().filter_map(|id| session.sources_by_id.get(id));
    for run in thumb_runs(requested) {
        let mut failed = open_sheets(
            &run.sheets,
            &session.sheets,
            &mut session.decoded,
            &mut session.decoded_order,
        );
        let rendered: Vec<Result<Option<MenuRecolorThumb>, AppError>> = run
            .sources
            .par_iter()
            .map(|source| render_thumb(source, &session.decoded))
            .collect();
        // The first error in the order of the ids, whichever worker met it.
        for (source, thumb) in run.sources.iter().zip(rendered) {
            if let Some(err) = source.sheet_index().and_then(|index| failed.remove(&index)) {
                return Err(err);
            }
            thumbs.extend(thumb?);
        }
    }
    Ok(thumbs)
}

/// Consecutive sprites that need at most [`THUMB_DECODED_SHEETS_MAX`] sheets together.
#[derive(Default)]
struct ThumbRun<'a> {
    sources: Vec<&'a SpriteSource>,
    sheets: Vec<usize>,
}

fn thumb_runs<'a>(sources: impl Iterator<Item = &'a SpriteSource>) -> Vec<ThumbRun<'a>> {
    let mut runs = Vec::new();
    let mut run = ThumbRun::default();
    for source in sources {
        if let Some(sheet) = source.sheet_index() {
            if !run.sheets.contains(&sheet) {
                if run.sheets.len() == THUMB_DECODED_SHEETS_MAX {
                    runs.push(std::mem::take(&mut run));
                }
                run.sheets.push(sheet);
            }
        }
        run.sources.push(source);
    }
    runs.push(run);
    runs
}

/// Decodes the `wanted` sheets that are not in `decoded` yet and marks all of them as just used.
/// Returns the sheets that could not be read.
pub(crate) fn open_sheets(
    wanted: &[usize],
    sheets: &[SheetCandidate],
    decoded: &mut BTreeMap<usize, OpenSheet>,
    order: &mut VecDeque<usize>,
) -> BTreeMap<usize, AppError> {
    // Sheets that are no longer needed go first, so they do not add to the peak memory.
    for &index in wanted {
        touch_decoded(decoded, order, index);
    }
    let missing: Vec<usize> = wanted
        .iter()
        .copied()
        .filter(|index| !decoded.contains_key(index))
        .collect();
    let weights: Vec<u64> = missing
        .iter()
        .map(|&index| atlas_pixels(&sheets[index].png_path))
        .collect();
    let mut failed = BTreeMap::new();
    for window in weighted_windows(&weights, SHEET_BATCH_MAX_PIXELS) {
        let opened: Vec<(usize, Result<OpenSheet, AppError>)> = missing[window]
            .par_iter()
            .map(|&index| (index, OpenSheet::open(&sheets[index])))
            .collect();
        for (index, sheet) in opened {
            match sheet {
                Ok(sheet) => {
                    decoded.insert(index, sheet);
                }
                Err(err) => {
                    order.retain(|&other| other != index);
                    failed.insert(index, err);
                }
            }
        }
    }
    failed
}

/// `None` when the sheet of the sprite is not open or has no such frame.
fn render_thumb(
    source: &SpriteSource,
    decoded: &BTreeMap<usize, OpenSheet>,
) -> Result<Option<MenuRecolorThumb>, AppError> {
    let image = match &source.kind {
        SpriteKind::LoosePng { path } => Some(open_loose_png(path)?),
        SpriteKind::SheetFrame {
            candidate_index,
            frame_name,
        } => decoded
            .get(candidate_index)
            .and_then(|sheet| sheet.sprite(frame_name)),
    };
    let Some(image) = image else {
        return Ok(None);
    };
    Ok(Some(MenuRecolorThumb {
        id: source.sprite.id.clone(),
        data_url: rgba_png_data_url(&downscale_thumb(image))?,
    }))
}

pub(crate) fn open_loose_png(path: &Path) -> Result<RgbaImage, AppError> {
    image::open(path)
        .map(|image| image.into_rgba8())
        .map_err(|err| AppError::ParseError(format!("failed to open png: {err}")))
}

pub fn normalize_menu_recolor_options(mut options: MenuRecolorOptions) -> MenuRecolorOptions {
    options.recipe = options.recipe.normalized();
    options.sheet_concurrency = options.sheet_concurrency.clamp(1, 64);
    for ov in options.overrides.values_mut() {
        normalize_override(ov);
    }
    options
}

fn normalize_override(ov: &mut SpriteOverride) {
    match ov {
        SpriteOverride::Strength { amount } => {
            *amount = if amount.is_finite() {
                amount.clamp(0.0, 1.0)
            } else {
                0.0
            };
        }
        SpriteOverride::Custom { recipe } => {
            *recipe = recipe.clone().normalized();
        }
        SpriteOverride::Inherit | SpriteOverride::Off => {}
    }
}

pub fn run_menu_recolor<F>(
    input_dir: &Path,
    output_dir: &Path,
    options: &MenuRecolorOptions,
    started_at: Instant,
    mut on_progress: F,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress),
{
    let options = normalize_menu_recolor_options(options.clone());
    let DiscoveredSources {
        sources,
        sheets,
        skipped: mut issues,
    } = discover_sources(input_dir)?;
    let files_seen = sources.len();
    let total = files_seen as u32;
    let mut completed = 0u32;
    let run = RecolorRun {
        recipes: sources
            .iter()
            .map(|source| source_recipe(source, &options))
            .collect(),
        sources: &sources,
        sheets: &sheets,
        output_dir,
        cancel: cancel.as_ref(),
    };

    // sheet_concurrency limits how many sheets are open at once; the sprites of a sheet run on
    // the shared pool. Progress comes back over a channel, so `on_progress` stays on this thread.
    let (events, received) = mpsc::channel::<RecolorEvent>();
    let group_results = thread::scope(|scope| {
        let (run, sheet_concurrency) = (&run, options.sheet_concurrency);
        let worker = scope.spawn(move || {
            let jobs = recolor_groups(run.sources)
                .into_par_iter()
                .map(|group| (run.open_pixels(&group), group))
                .collect();
            run_sheet_jobs(jobs, sheet_concurrency, run.cancel, |group| {
                run.recolor_group(&group, &events)
            })
        });
        for event in received {
            match event {
                RecolorEvent::Started { label } => on_progress(OperationProgress {
                    gamesheet_name: label,
                    sprites_completed: completed,
                    sprites_total: total,
                    plists_completed: 0,
                    plists_total: 0,
                }),
                RecolorEvent::Finished => completed = completed.saturating_add(1),
            }
        }
        worker
            .join()
            .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
    })?;

    let mut outcomes = Vec::with_capacity(files_seen);
    for group in group_results {
        outcomes.extend(group?);
    }
    // Source order, as the sequential loop produced them.
    outcomes.sort_unstable_by_key(|(source_index, _)| *source_index);
    let mut files_processed = 0usize;
    for (_, outcome) in outcomes {
        match outcome {
            SourceOutcome::Written => files_processed += 1,
            SourceOutcome::Issue(issue) => issues.push(issue),
            SourceOutcome::NotWritten => {}
        }
    }

    on_progress(OperationProgress {
        gamesheet_name: String::new(),
        sprites_completed: completed,
        sprites_total: total,
        plists_completed: 0,
        plists_total: 0,
    });

    Ok(OperationReport {
        operation: "menuRecolor".to_string(),
        files_seen,
        files_processed,
        output_dir: output_dir.to_string_lossy().to_string(),
        elapsed_ms: started_at.elapsed().as_millis(),
        issues,
        ..Default::default()
    })
}

/// Progress from a recolor worker to the thread that owns the progress callback.
enum RecolorEvent {
    Started { label: String },
    Finished,
}

enum SourceOutcome {
    NotWritten,
    Written,
    Issue(ReportIssue),
}

/// Splits the sources (indices, in source order) into groups that can run in parallel: one
/// group per sheet and one per loose PNG. Groups whose sources write the same output file
/// (compared ignoring case, as on Windows and macOS) are merged, so those writes keep their
/// source order and the last write still wins.
fn recolor_groups(sources: &[SpriteSource]) -> Vec<RecolorGroup> {
    fn root(parent: &mut [usize], mut unit: usize) -> usize {
        while parent[unit] != unit {
            parent[unit] = parent[parent[unit]];
            unit = parent[unit];
        }
        unit
    }

    // Union-find over units: a sheet (by candidate index) or a single loose PNG (by source).
    let mut unit_ids: HashMap<(bool, usize), usize> = HashMap::new();
    let mut parent: Vec<usize> = Vec::new();
    let mut first_writer: HashMap<String, usize> = HashMap::new();
    let mut shared_output_units: Vec<usize> = Vec::new();
    let mut source_units = Vec::with_capacity(sources.len());
    for (index, source) in sources.iter().enumerate() {
        let key = match source.sheet_index() {
            Some(sheet) => (true, sheet),
            None => (false, index),
        };
        let unit = *unit_ids.entry(key).or_insert_with(|| {
            parent.push(parent.len());
            parent.len() - 1
        });
        source_units.push(unit);
        let path_key = source.sprite.relative_path.to_lowercase();
        if let Some(&other) = first_writer.get(&path_key) {
            let (a, b) = (root(&mut parent, unit), root(&mut parent, other));
            parent[a.max(b)] = a.min(b);
            shared_output_units.push(unit);
        } else {
            first_writer.insert(path_key, unit);
        }
    }

    let mut group_of_root: HashMap<usize, usize> = HashMap::new();
    let mut groups: Vec<RecolorGroup> = Vec::new();
    for (index, unit) in source_units.into_iter().enumerate() {
        let unit_root = root(&mut parent, unit);
        let group = *group_of_root.entry(unit_root).or_insert_with(|| {
            groups.push(RecolorGroup::default());
            groups.len() - 1
        });
        groups[group].sources.push(index);
    }
    for unit in shared_output_units {
        groups[group_of_root[&root(&mut parent, unit)]].in_order = true;
    }
    groups
}

/// Sources (indices, in source order) that share a sheet or an output file.
#[derive(Default)]
struct RecolorGroup {
    sources: Vec<usize>,
    /// Two of the sources write the same file, so they run one after the other.
    in_order: bool,
}

/// Recipe and strength for a sprite. `None` when the sprite stays as it is.
fn source_recipe(
    source: &SpriteSource,
    options: &MenuRecolorOptions,
) -> Option<(ColorRecipe, f32)> {
    let included = sprite_included(&source.sprite, options);
    let sprite_override = options
        .overrides
        .get(&source.sprite.id)
        .unwrap_or(&SpriteOverride::Inherit);
    effective_recolor(included, &options.recipe, sprite_override)
}

/// What every recolor worker reads.
struct RecolorRun<'a> {
    /// One per source.
    recipes: Vec<Option<(ColorRecipe, f32)>>,
    sources: &'a [SpriteSource],
    sheets: &'a [SheetCandidate],
    output_dir: &'a Path,
    cancel: &'a AtomicBool,
}

impl RecolorRun<'_> {
    /// Sheets of the group with a sprite to recolor. The others are never decoded.
    fn sheets_to_open(&self, group: &RecolorGroup) -> BTreeSet<usize> {
        group
            .sources
            .iter()
            .filter(|&&index| self.recipes[index].is_some())
            .filter_map(|&index| self.sources[index].sheet_index())
            .collect()
    }

    /// Pixels of the images the group holds in memory.
    fn open_pixels(&self, group: &RecolorGroup) -> u64 {
        let sheets = self.sheets_to_open(group);
        if !sheets.is_empty() {
            return sheets
                .iter()
                .map(|&index| atlas_pixels(&self.sheets[index].png_path))
                .sum();
        }
        group
            .sources
            .iter()
            .filter(|&&index| self.recipes[index].is_some())
            .map(|&index| match &self.sources[index].kind {
                SpriteKind::LoosePng { path } => atlas_pixels(path),
                SpriteKind::SheetFrame { .. } => 0,
            })
            .max()
            .unwrap_or(0)
    }

    /// Recolors the sources of one group. Its sheets are decoded once and dropped when the group
    /// is done; each sprite is cut out, recolored, written and dropped by one worker.
    /// Only cancellation is an error; every other failure is an issue, as before.
    fn recolor_group(
        &self,
        group: &RecolorGroup,
        events: &mpsc::Sender<RecolorEvent>,
    ) -> Result<Vec<(usize, SourceOutcome)>, AppError> {
        // The receiver lives until every worker is done, so a send cannot fail.
        let start = |index: usize| {
            let sprite = &self.sources[index].sprite;
            let label = sprite.sheet_stem.as_ref().unwrap_or(&sprite.name).clone();
            let _ = events.send(RecolorEvent::Started { label });
        };
        // Decoding a large sheet takes a moment, so the group is announced before it.
        let first = group.sources.first().copied();
        if let Some(first) = first {
            start(first);
        }
        let open: BTreeMap<usize, Result<OpenSheet, String>> = self
            .sheets_to_open(group)
            .into_iter()
            .map(|index| {
                let sheet = OpenSheet::open(&self.sheets[index]);
                (index, sheet.map_err(|err| err.to_string()))
            })
            .collect();
        let recolor = |&index: &usize| {
            if self.cancel.load(Ordering::Relaxed) {
                return Err(AppError::Cancelled);
            }
            if Some(index) != first {
                start(index);
            }
            let outcome = self.recolor_source(index, &open);
            let _ = events.send(RecolorEvent::Finished);
            Ok((index, outcome))
        };
        if group.in_order {
            group.sources.iter().map(recolor).collect()
        } else {
            group.sources.par_iter().map(recolor).collect()
        }
    }

    fn recolor_source(
        &self,
        index: usize,
        open: &BTreeMap<usize, Result<OpenSheet, String>>,
    ) -> SourceOutcome {
        let source = &self.sources[index];
        let Some((recipe, strength)) = &self.recipes[index] else {
            return SourceOutcome::NotWritten;
        };
        let issue = |message: String, file: &str| {
            SourceOutcome::Issue(ReportIssue {
                level: ReportLevel::Warning,
                message,
                file: Some(file.to_string()),
            })
        };
        let image = match &source.kind {
            SpriteKind::LoosePng { path } => open_loose_png(path).map_err(|err| err.to_string()),
            SpriteKind::SheetFrame {
                candidate_index,
                frame_name,
            } => match &open[candidate_index] {
                Ok(sheet) => sheet.sprite(frame_name).ok_or_else(|| {
                    AppError::ParseError(format!("missing frame `{frame_name}`")).to_string()
                }),
                Err(message) => Err(message.clone()),
            },
        };
        let mut image = match image {
            Ok(image) => image,
            Err(message) => return issue(message, &source.sprite.name),
        };
        if !apply_color_recipe(&mut image, recipe, *strength) {
            return SourceOutcome::NotWritten;
        }
        match write_sprite(self.output_dir, &source.sprite, &image) {
            Ok(()) => SourceOutcome::Written,
            Err(err) => issue(err.to_string(), &source.sprite.relative_path),
        }
    }
}

fn write_sprite(
    output_dir: &Path,
    sprite: &DiscoveredSprite,
    image: &RgbaImage,
) -> Result<(), AppError> {
    let relative = path_from_slashes(&sprite.relative_path)?;
    let path = output_dir.join(relative);
    write_creating_folder(&path, || save_rgba_png_fast(&path, image))
}

/// `Ok(None)` when the plist has no `frames` key (a particle plist). A non-dictionary
/// `frames` value is still an error.
pub(crate) fn frame_names_in_plist(path: &Path) -> Result<Option<Vec<String>>, AppError> {
    let mut root = Value::from_file(path)
        .map_err(|err| AppError::ParseError(format!("failed to parse plist: {err}")))?;
    normalize_plist_frames_to_format3(&mut root);
    let root_dict = root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let Some(frames_value) = root_dict.get("frames") else {
        return Ok(None);
    };
    let frames = frames_value.as_dictionary().ok_or_else(|| {
        AppError::ParseError("plist missing top-level `frames` dictionary".to_string())
    })?;
    let mut names: Vec<String> = frames.keys().cloned().collect();
    names.sort();
    Ok(Some(names))
}

fn sheet_frame_relative(sheet: &SheetCandidate, file_name: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    for component in sheet.relative_dir.components() {
        if let std::path::Component::Normal(name) = component {
            parts.push(name.to_string_lossy().into_owned());
        }
    }
    parts.push(sheet.stem.clone());
    parts.push(file_name.to_string());
    parts.join("/")
}

fn sheet_relative_for_tags(sheet: &SheetCandidate, file_name: &str) -> String {
    sheet_frame_relative(sheet, file_name)
}

fn loose_relative(input_dir: &Path, path: &Path) -> Result<String, AppError> {
    let relative = path
        .strip_prefix(input_dir)
        .map_err(|_| AppError::InvalidOperation("failed to compute relative file path"))?;
    Ok(relative
        .components()
        .filter_map(|component| match component {
            std::path::Component::Normal(name) => Some(name.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/"))
}

fn file_name_only(frame_name: &str) -> String {
    frame_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(frame_name)
        .to_string()
}

fn file_stem(file_name: &str) -> &str {
    let base = file_name.rsplit(['/', '\\']).next().unwrap_or(file_name);
    base.rsplit_once('.').map(|(stem, _)| stem).unwrap_or(base)
}

fn path_has_icons_segment(relative_path: &str) -> bool {
    relative_path
        .replace('\\', "/")
        .split('/')
        .any(|segment| segment.eq_ignore_ascii_case("icons"))
}

fn is_face_name(file_name: &str) -> bool {
    let stem = file_stem(file_name).to_ascii_lowercase();
    let squashed = stem.replace(['_', '-'], "");
    const PREFIXES: &[&str] = &[
        "difficon",
        "difficulty",
        "demon",
        "easydemon",
        "mediumdemon",
        "harddemon",
        "insanedemon",
        "extremedemon",
        "autodemon",
    ];
    if PREFIXES.iter().any(|prefix| squashed.starts_with(prefix)) {
        return true;
    }
    // Nearby auto-difficulty stems (`auto.png`, `auto_01.png`).
    stem == "auto" || stem.starts_with("auto_") || stem.starts_with("auto-")
}

fn is_font_name(file_name: &str) -> bool {
    let flat = squashed(&file_stem(file_name).to_ascii_lowercase());
    flat.contains("goldfont") || flat.contains("bigfont") || flat.contains("chatfont")
}

fn squashed(stem: &str) -> String {
    stem.replace(['_', '-'], "")
}

fn sheet_base(sheet_stem: Option<&str>) -> String {
    let stem = sheet_stem.unwrap_or("").trim().to_ascii_lowercase();
    if let Some(base) = stem.strip_suffix("-uhd") {
        return base.to_string();
    }
    if let Some(base) = stem.strip_suffix("-hd") {
        return base.to_string();
    }
    stem
}

fn is_gameplay_sheet(base: &str) -> bool {
    base == "gj_gamesheet" || base == "gj_gamesheet02"
}

/// Unnumbered `GJ_GameSheet` and `GJ_GameSheet02`, any graphics tier.
fn is_exempt_gamesheet_stem(stem: &str) -> bool {
    matches!(
        sheet_base(Some(file_stem(stem))).as_str(),
        "gj_gamesheet" | "gj_gamesheet02"
    )
}

fn is_exempt_gamesheet_reference(
    sheet_stem: Option<&str>,
    relative: &str,
    file_name: &str,
) -> bool {
    if sheet_stem.is_some_and(is_exempt_gamesheet_stem) || is_exempt_gamesheet_stem(file_name) {
        return true;
    }
    relative.split(['/', '\\']).any(is_exempt_gamesheet_stem)
}

fn is_button_name(stem: &str) -> bool {
    stem.contains("btn") || stem.contains("button")
}

fn is_effect_name(flat: &str) -> bool {
    flat.contains("portalshine")
        || flat.contains("explosion")
        || flat.contains("fireball")
        || flat.contains("watersplash")
        || flat.contains("playerdash")
        || flat.contains("spiderdash")
        || flat.contains("shineburst")
        || flat.contains("staranim")
        || flat.contains("waterfallanim")
        || (flat.contains("shine") && !flat.contains("star"))
}

fn name_tokens(stem: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut previous_lower = false;
    for ch in stem.chars() {
        let is_letter = ch.is_ascii_alphabetic();
        if is_letter && previous_lower && ch.is_ascii_uppercase() && !current.is_empty() {
            tokens.push(current.to_ascii_lowercase());
            current.clear();
        }
        if is_letter {
            current.push(ch);
            previous_lower = ch.is_ascii_lowercase();
        } else if !current.is_empty() {
            tokens.push(current.to_ascii_lowercase());
            current.clear();
            previous_lower = false;
        }
    }
    if !current.is_empty() {
        tokens.push(current.to_ascii_lowercase());
    }
    tokens
}

fn is_symbol_token(token: &str) -> bool {
    matches!(
        token,
        "star"
            | "stars"
            | "coin"
            | "coins"
            | "diamond"
            | "diamonds"
            | "moon"
            | "moons"
            | "key"
            | "lock"
            | "arrow"
            | "crown"
            | "badge"
            | "currency"
            | "skull"
            | "shard"
            | "heart"
            | "icon"
            | "icons"
            | "check"
    )
}

fn is_symbol_name(raw_stem: &str, stem: &str, flat: &str) -> bool {
    if is_button_name(stem)
        || is_face_name(stem)
        || is_effect_name(flat)
        || flat.contains("label")
        || is_menu_arrow(flat)
        || flat.starts_with("gjinfoicon")
        || is_api_menu_chrome(flat)
    {
        return false;
    }
    if name_tokens(raw_stem)
        .iter()
        .any(|token| is_symbol_token(token))
    {
        return true;
    }
    flat.contains("discord")
        || flat.contains("facebook")
        || flat.contains("fbicon")
        || flat.contains("twitter")
        || flat.contains("twitch")
        || flat.contains("youtube")
        || flat.contains("yticon")
        || flat.contains("insta")
        || flat.contains("tiktok")
        || flat.starts_with("exmark")
        || flat == "uidot"
}

fn is_editor_name(stem: &str, flat: &str) -> bool {
    stem.starts_with("edit_")
        || flat.starts_with("lightsquare")
        || flat.starts_with("gridline")
        || flat.starts_with("baseeditor")
}

fn is_shop_name(flat: &str) -> bool {
    flat.contains("chest")
        || flat.contains("shopkeeper")
        || flat.contains("shopsign")
        || flat.contains("storedesk")
        || flat.contains("plush")
}

fn is_gauntlet_name(flat: &str) -> bool {
    flat.starts_with("island")
        || flat.contains("gauntletcorner")
        || flat.contains("gauntletlock")
        || flat.contains("lostgauntlet")
}

fn is_player_icon_name(stem: &str, flat: &str) -> bool {
    if is_button_name(stem) || is_effect_name(flat) {
        return false;
    }
    flat.starts_with("playerspecial")
        || flat.starts_with("playersquare")
        || stem.starts_with("player_")
        || stem.starts_with("ship_")
        || stem.starts_with("ball_")
        || stem.starts_with("bird_")
        || stem.starts_with("robot_")
        || stem.starts_with("spider_")
        || stem.starts_with("swing_")
        || stem.starts_with("jetpack_")
        || stem.starts_with("dart_")
}

fn is_api_menu_chrome(flat: &str) -> bool {
    flat.contains("modslist") || flat.starts_with("updates")
}

fn is_controller_button(stem: &str) -> bool {
    stem.starts_with("controllerbtn")
}

fn is_shard_title(flat: &str) -> bool {
    flat.contains("shard") && flat.contains("label")
}

fn is_menu_chrome_excluded(stem: &str, flat: &str) -> bool {
    is_controller_button(stem)
        || is_shard_title(flat)
        || flat.contains("advideobtn")
        || flat.contains("ncslibrarybtn")
        || flat.contains("paintbtn")
        || flat.contains("pausebtnclean")
        || flat.contains("folderbtn")
        || flat.contains("foldericon")
        || flat.contains("levelleaderboard")
        || flat.contains("checkpointbtn")
        || flat.contains("removecheckbtn")
        || flat.contains("adrope")
        || flat.contains("achievementglow")
        || flat.contains("nametxt")
}

fn is_menu_arrow(flat: &str) -> bool {
    flat.starts_with("gjarrow01") || flat.starts_with("gjarrow02") || flat.starts_with("gjarrow03")
}

fn is_pause_menu_editor_button(stem: &str) -> bool {
    stem.starts_with("edit_buildbtn")
        || stem.starts_with("edit_buildsbtn")
        || stem.starts_with("edit_deletebtn")
        || stem.starts_with("edit_deletesbtn")
        || stem.starts_with("edit_editbtn")
        || stem.starts_with("edit_editsbtn")
}

fn is_chrome_name(stem: &str, flat: &str) -> bool {
    if is_menu_chrome_excluded(stem, flat) {
        return false;
    }
    if is_api_menu_chrome(flat) {
        return true;
    }
    if is_button_name(stem)
        || is_menu_arrow(flat)
        || flat.starts_with("gjinfoicon")
        || flat.contains("gjlogo")
    {
        return true;
    }
    stem.contains("square")
        || stem.contains("slider")
        || stem.contains("gradient")
        || stem.contains("progress")
        || stem.contains("groove")
        || flat.contains("topbar")
        || flat.contains("sideart")
        || flat.contains("comment")
        || stem.contains("table_")
        || flat.contains("tabon")
        || flat.contains("taboff")
        || flat.starts_with("tabgradient")
        || flat.starts_with("basecircle")
        || flat.starts_with("basetab")
        || flat.starts_with("baseaccount")
        || flat.starts_with("basecross")
        || flat.starts_with("basecategory")
        || flat.starts_with("baseleaderboard")
        || flat.starts_with("baseiconselect")
        || flat.contains("label")
        || flat.contains("rope")
        || flat.contains("corner")
        || flat.contains("levelcomplete")
        || flat.contains("practicecomplete")
        || flat.contains("newbest")
        || flat.starts_with("gjselect")
        || flat.contains("loadingcircle")
        || flat.contains("smalldot")
}

fn is_geode_source(stem: &str, flat: &str, sheet: &str) -> bool {
    sheet == "apisheet"
        || sheet == "logosheet"
        || stem.starts_with("ge_")
        || stem.starts_with("geode.")
        || flat.starts_with("geode")
        || flat.starts_with("dragicon")
}

fn is_logo_name(flat: &str, sheet: &str) -> bool {
    if flat.contains("gjlogo") {
        return false;
    }
    sheet == "logosheet"
        || flat.contains("robtoplogo")
        || flat.contains("fmod")
        || flat.contains("cocos")
        || flat.contains("subzerologo")
        || flat.contains("worldlogo")
}

pub(crate) fn downscale_thumb(image: RgbaImage) -> RgbaImage {
    let (w, h) = image.dimensions();
    let edge = w.max(h).max(1);
    if edge <= THUMB_MAX_EDGE {
        return image;
    }
    let scale = THUMB_MAX_EDGE as f32 / edge as f32;
    let nw = ((w as f32) * scale).round().max(1.0) as u32;
    let nh = ((h as f32) * scale).round().max(1.0) as u32;
    image::imageops::resize(&image, nw, nh, FilterType::Triangle)
}

/// Progress callback stored behind a mutex at the executor boundary.
pub fn run_menu_recolor_shared<F>(
    input_dir: &Path,
    output_dir: &Path,
    options: &MenuRecolorOptions,
    started_at: Instant,
    on_progress: &Arc<Mutex<F>>,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress),
{
    run_menu_recolor(
        input_dir,
        output_dir,
        options,
        started_at,
        |progress| {
            if let Ok(mut callback) = on_progress.lock() {
                callback(progress);
            }
        },
        cancel,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::color::{BandDelta, BandId, ColorRecipe};
    use crate::core::contracts::SpriteOverride;
    use crate::core::discovery::SheetCandidate;
    use crate::core::image_io::save_rgba_png_fast;
    use image::{Rgba, RgbaImage};
    use plist::{Dictionary, Value};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn tags_for(path: &str) -> Vec<String> {
        let name = path.rsplit(['/', '\\']).next().unwrap_or(path);
        tag_sprite(path, name, None)
    }

    #[test]
    fn default_menu_sheets_prefer_high_and_include_launch_and_gauntlet() {
        assert!(!MENU_SHEET_BASES.contains(&"GJ_GameSheet"));
        assert!(!MENU_SHEET_BASES.contains(&"GJ_GameSheet02"));
        assert!(MENU_SHEET_BASES.contains(&"GJ_GameSheet04"));
        assert!(MENU_SHEET_BASES.contains(&"GJ_LaunchSheet"));
        assert!(MENU_SHEET_BASES.contains(&"GauntletSheet"));
        assert!(MENU_LOOSE_PNG_BASES.contains(&"GJ_button_01"));
        assert!(MENU_LOOSE_PNG_BASES.contains(&"edit_barBG_001"));
        assert!(MENU_LOOSE_PNG_BASES.contains(&"GJ_squareB_01"));
        assert!(MENU_LOOSE_PNG_BASES.contains(&"loadingCircle"));
        assert!(MENU_LOOSE_PNG_BASES.contains(&"smallDot"));
        let stems = preferred_tier_stems("GJ_GameSheet03");
        assert_eq!(stems[0], "GJ_GameSheet03-uhd");
        assert_eq!(stems[1], "GJ_GameSheet03-hd");
        assert_eq!(stems[2], "GJ_GameSheet03");
        assert!(is_exempt_gamesheet_stem("GJ_GameSheet-uhd"));
        assert!(is_exempt_gamesheet_stem("GJ_GameSheet-hd"));
        assert!(is_exempt_gamesheet_stem("GJ_GameSheet"));
        assert!(is_exempt_gamesheet_stem("GJ_GameSheet02-uhd"));
        assert!(is_exempt_gamesheet_stem("GJ_GameSheet02"));
        assert!(!is_exempt_gamesheet_stem("GJ_GameSheet03"));
    }

    #[test]
    fn plain_gamesheet_frames_are_not_discovered() {
        let dir = temp_dir("plain_gamesheet");
        write_split_frame(
            &dir.join("GJ_GameSheet-uhd"),
            "GJ_GameSheet-uhd",
            "block001_01_001.png",
        );
        write_split_frame(
            &dir.join("GJ_GameSheet03-uhd"),
            "GJ_GameSheet03-uhd",
            "GJ_button_01.png",
        );
        let discovered = discover_menu_sprites(&dir).expect("discover");
        assert!(
            discovered
                .iter()
                .all(|sprite| sprite.sheet_stem.as_deref() != Some("GJ_GameSheet-uhd")),
            "{:?}",
            discovered
                .iter()
                .map(|sprite| sprite.name.clone())
                .collect::<Vec<_>>()
        );
        assert!(discovered
            .iter()
            .any(|sprite| sprite.name == "GJ_button_01.png"));
        let _ = fs::remove_dir_all(&dir);
    }

    fn write_split_frame(dir: &Path, stem: &str, frame_name: &str) {
        fs::create_dir_all(dir).expect("sheet dir");
        let mut frame = Dictionary::new();
        frame.insert(
            "textureRect".to_string(),
            Value::String("{{0,0},{2,2}}".to_string()),
        );
        frame.insert("spriteSize".to_string(), Value::String("{2,2}".to_string()));
        frame.insert(
            "spriteOffset".to_string(),
            Value::String("{0,0}".to_string()),
        );
        frame.insert("textureRotated".to_string(), Value::Boolean(false));
        let mut frames = Dictionary::new();
        frames.insert(frame_name.to_string(), Value::Dictionary(frame));
        let mut metadata = Dictionary::new();
        metadata.insert("format".to_string(), Value::Integer(3.into()));
        let mut root = Dictionary::new();
        root.insert("frames".to_string(), Value::Dictionary(frames));
        root.insert("metadata".to_string(), Value::Dictionary(metadata));
        Value::Dictionary(root)
            .to_file_xml(dir.join(format!("{stem}.plist")))
            .expect("plist");
        save_png(&dir.join(frame_name), Rgba([255, 0, 0, 255]));
    }

    #[test]
    fn gj_button_01_png_included() {
        let tags = tags_for("GJ_button_01.png");
        assert!(rule_set_includes(&tags, MenuRecolorRuleSet::MenuChrome));
        assert!(!tags
            .iter()
            .any(|tag| tag == "faces" || tag == "icons" || tag == "font"));
    }

    #[test]
    #[allow(non_snake_case)]
    fn diffIcon_05_btn_001_uhd_png_faces() {
        let tags = tags_for("diffIcon_05_btn_001-uhd.png");
        assert!(tags.iter().any(|tag| tag == "faces"), "{tags:?}");
        assert!(!rule_set_includes(&tags, MenuRecolorRuleSet::MenuChrome));
        assert!(rule_set_includes(&tags, MenuRecolorRuleSet::FacesOnly));
    }

    #[test]
    fn icons_player_01_png_icons() {
        let tags = tags_for("icons/player_01.png");
        assert!(tags.iter().any(|tag| tag == "icons"), "{tags:?}");
        assert!(!rule_set_includes(&tags, MenuRecolorRuleSet::MenuChrome));
        assert!(!rule_set_includes(&tags, MenuRecolorRuleSet::ExceptIcons));
        assert!(rule_set_includes(
            &tags_for("GJ_button_01.png"),
            MenuRecolorRuleSet::ExceptIcons
        ));
    }

    #[test]
    fn fonts_and_symbols_leave_menu_chrome() {
        let font = tags_for("goldFont_01.png");
        assert!(font.iter().any(|tag| tag == "font"));
        assert!(!rule_set_includes(&font, MenuRecolorRuleSet::MenuChrome));
        assert!(rule_set_includes(&font, MenuRecolorRuleSet::Fonts));

        let star = tags_for("GJ_starsIcon_001.png");
        assert!(star.iter().any(|tag| tag == "symbols"), "{star:?}");
        assert!(!rule_set_includes(&star, MenuRecolorRuleSet::MenuChrome));
        assert!(rule_set_includes(&star, MenuRecolorRuleSet::Symbols));

        let button = tags_for("GJ_playBtn_001.png");
        assert!(
            rule_set_includes(&button, MenuRecolorRuleSet::MenuChrome),
            "{button:?}"
        );

        for name in [
            "dailyLevelLabel_001.png",
            "shopRope_001.png",
            "garageRope_001.png",
            "dailyLevelCorner_001.png",
            "GJ_levelComplete_001.png",
            "GJ_newBest_001.png",
            "GJ_select_001.png",
            "loadingCircle-uhd.png",
            "smallDot-hd.png",
            "GJ_squareB_01-uhd.png",
            "gj_explosionBtn_off_001.png",
            "GJ_pauseBtn_001.png",
        ] {
            let tags = tags_for(name);
            assert!(
                rule_set_includes(&tags, MenuRecolorRuleSet::MenuChrome),
                "{name} {tags:?}"
            );
        }
        for name in [
            "bonusShardLabel_001.png",
            "fireShardLabel_001.png",
            "shard0201ShardLabel_001.png",
            "label_shards_001.png",
            "GJ_nameTxt_001.png",
            "achievementGlow_001.png",
            "GJ_adVideoBtn_001.png",
            "GJ_ncsLibraryBtn_001.png",
            "GJ_paintBtn_001.png",
            "GJ_pauseBtn_clean_001.png",
            "gj_folderBtn_001.png",
            "folderIcon_001.png",
            "levelLeaderboard_friendsBtn_001.png",
            "levelLeaderboard_globalBtn_001.png",
            "levelLeaderboard_globalWeeklyBtn_001.png",
            "levelLeaderboard_localBtn_001.png",
            "GJ_checkpointBtn_001.png",
            "GJ_removeCheckBtn_001.png",
            "adRope_001.png",
        ] {
            let tags = tags_for(name);
            assert!(
                !rule_set_includes(&tags, MenuRecolorRuleSet::MenuChrome),
                "{name} {tags:?}"
            );
        }
        let rope = tags_for("shopRope_001.png");
        assert!(!rope.iter().any(|tag| tag == "shop"), "{rope:?}");
        let shard_label = tags_for("bonusShardLabel_001.png");
        assert!(
            !shard_label.iter().any(|tag| tag == "symbols"),
            "{shard_label:?}"
        );
        assert!(
            !shard_label.iter().any(|tag| tag == "chrome"),
            "{shard_label:?}"
        );
        let gauntlet_corner = tags_for("gauntletCorner_001.png");
        assert!(!rule_set_includes(
            &gauntlet_corner,
            MenuRecolorRuleSet::MenuChrome
        ));
        assert!(rule_set_includes(
            &gauntlet_corner,
            MenuRecolorRuleSet::Gauntlets
        ));

        for name in [
            "GJ_arrow_01_001.png",
            "GJ_arrow_03_001.png",
            "GJ_infoIcon_001.png",
            "edit_buildBtn_001.png",
            "edit_editSBtn_001.png",
        ] {
            let tags = tags_for(name);
            assert!(
                rule_set_includes(&tags, MenuRecolorRuleSet::MenuChrome),
                "{name} {tags:?}"
            );
        }
        let achievement_button = tag_sprite(
            "GJ_GameSheet03-uhd/GJ_achBtn_001.png",
            "GJ_achBtn_001.png",
            Some("GJ_GameSheet03-uhd"),
        );
        assert!(
            rule_set_includes(&achievement_button, MenuRecolorRuleSet::MenuChrome),
            "{achievement_button:?}"
        );
        let editor_tool = tags_for("edit_delBtn_001.png");
        assert!(!rule_set_includes(
            &editor_tool,
            MenuRecolorRuleSet::MenuChrome
        ));
        assert!(rule_set_includes(&editor_tool, MenuRecolorRuleSet::Editor));
        let controller = tags_for("controllerBtn_A_001.png");
        assert!(
            !rule_set_includes(&controller, MenuRecolorRuleSet::MenuChrome),
            "{controller:?}"
        );
        let wordmark = tag_sprite(
            "GJ_logo_001.png",
            "GJ_logo_001.png",
            Some("GJ_LaunchSheet-uhd"),
        );
        assert!(
            rule_set_includes(&wordmark, MenuRecolorRuleSet::MenuChrome),
            "{wordmark:?}"
        );
        assert!(!wordmark.iter().any(|tag| tag == "logos"));
        let robtop = tag_sprite(
            "RobTopLogoBig_001.png",
            "RobTopLogoBig_001.png",
            Some("GJ_LaunchSheet-uhd"),
        );
        assert!(rule_set_includes(&robtop, MenuRecolorRuleSet::Logos));
        assert!(!rule_set_includes(&robtop, MenuRecolorRuleSet::MenuChrome));
        let lost = tag_sprite(
            "theLostGauntletsLabel_001.png",
            "theLostGauntletsLabel_001.png",
            Some("GauntletSheet-uhd"),
        );
        assert!(
            rule_set_includes(&lost, MenuRecolorRuleSet::MenuChrome),
            "{lost:?}"
        );
        assert!(!lost.iter().any(|tag| tag == "gauntlet"));
        let blank = tag_sprite(
            "baseCircle_Big_Blue.png",
            "baseCircle_Big_Blue.png",
            Some("BlankSheet-uhd"),
        );
        assert!(
            rule_set_includes(&blank, MenuRecolorRuleSet::MenuChrome),
            "{blank:?}"
        );
        assert!(!blank.iter().any(|tag| tag == "geode"));
        for name in [
            "mods-list-top.png",
            "mods-list-side-gd.png",
            "mods-list-bottom-sapphire.png",
            "updates-available.png",
            "updates-deprecated.png",
            "updates-installed.png",
        ] {
            let tags = tag_sprite(name, name, Some("APISheet-uhd"));
            assert!(
                rule_set_includes(&tags, MenuRecolorRuleSet::MenuChrome),
                "{name} {tags:?}"
            );
            assert!(!tags.iter().any(|tag| tag == "geode"), "{name} {tags:?}");
        }
        let api_icon = tag_sprite("github.png", "github.png", Some("APISheet-uhd"));
        assert!(
            !rule_set_includes(&api_icon, MenuRecolorRuleSet::MenuChrome),
            "{api_icon:?}"
        );
        assert!(api_icon.iter().any(|tag| tag == "geode"), "{api_icon:?}");

        let block = tag_sprite(
            "block001_01_001.png",
            "block001_01_001.png",
            Some("GJ_GameSheet-uhd"),
        );
        assert!(block.iter().any(|tag| tag == "objects"), "{block:?}");
        assert!(!rule_set_includes(&block, MenuRecolorRuleSet::MenuChrome));
        assert!(rule_set_includes(&block, MenuRecolorRuleSet::Objects));
    }

    #[test]
    fn inherit_skips_rule_excluded_and_off_always_skips() {
        let global = ColorRecipe::identity();
        assert!(effective_recolor(false, &global, &SpriteOverride::Inherit).is_none());
        assert!(effective_recolor(true, &global, &SpriteOverride::Off).is_none());
        assert!(effective_recolor(true, &global, &SpriteOverride::Inherit).is_some());
        let custom = ColorRecipe::identity();
        assert!(
            effective_recolor(false, &global, &SpriteOverride::Custom { recipe: custom }).is_none()
        );
        assert!(
            effective_recolor(false, &global, &SpriteOverride::Strength { amount: 1.0 }).is_none()
        );
    }

    #[test]
    fn strength_scales_global_recipe() {
        let global = ColorRecipe::identity();
        let (_recipe, strength) =
            effective_recolor(true, &global, &SpriteOverride::Strength { amount: 0.25 })
                .expect("strength");
        assert!((strength - 0.25).abs() < 1e-6);
    }

    #[test]
    fn cached_default_stage_matches_until_the_source_changes() {
        let dir = temp_dir("stage_cache");
        let source = dir.join("source");
        fs::create_dir_all(&source).expect("source");
        let plist = source.join("GJ_GameSheet03-uhd.plist");
        let png = source.join("GJ_GameSheet03-uhd.png");
        fs::write(&plist, b"plist").expect("plist");
        fs::write(&png, b"png").expect("png");
        let pair = SheetCandidate {
            stem: "GJ_GameSheet03-uhd".to_string(),
            relative_dir: PathBuf::new(),
            plist_path: plist,
            png_path: png.clone(),
        };
        let sheet = sheet_record(&pair).expect("sheet");
        let loose_path = source.join("GJ_button_01-uhd.png");
        fs::write(&loose_path, b"btn").expect("loose");
        let loose = loose_record(&loose_path)
            .expect("loose record")
            .expect("name");
        let stage = dir.join("stage");
        fs::create_dir_all(stage.join(&sheet.stem)).expect("sheet dir");
        fs::write(
            stage
                .join(&sheet.stem)
                .join(format!("{}.plist", sheet.stem)),
            b"cached",
        )
        .expect("cached plist");
        fs::write(stage.join(&loose.name), b"btn").expect("cached loose");
        write_stage_manifest(&stage, vec![sheet.clone()], vec![loose.clone()]).expect("manifest");
        let manifest = read_stage_manifest(&stage).expect("read manifest");
        assert!(stage_matches(
            &stage,
            &manifest,
            &[sheet.clone()],
            &[loose.clone()]
        ));
        fs::write(&png, b"png-changed").expect("change");
        let changed = sheet_record(&pair).expect("changed");
        assert!(!stage_matches(&stage, &manifest, &[changed], &[loose]));
        let _ = fs::remove_dir_all(&dir);
    }

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("tm_menu_recolor_{label}_{nanos}"));
        fs::create_dir_all(&dir).expect("temp");
        dir
    }

    fn save_png(path: &Path, rgba: Rgba<u8>) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).expect("parent");
        }
        save_rgba_png_fast(path, &RgbaImage::from_pixel(2, 2, rgba)).expect("png");
    }

    fn write_button_sheet(dir: &Path) {
        save_png(&dir.join("GJ_GameSheet03.png"), Rgba([255, 0, 0, 255]));
        let mut frame = Dictionary::new();
        frame.insert(
            "textureRect".to_string(),
            Value::String("{{0,0},{2,2}}".to_string()),
        );
        frame.insert("spriteSize".to_string(), Value::String("{2,2}".to_string()));
        frame.insert(
            "spriteOffset".to_string(),
            Value::String("{0,0}".to_string()),
        );
        frame.insert("textureRotated".to_string(), Value::Boolean(false));
        let mut frames = Dictionary::new();
        frames.insert("GJ_button_01.png".to_string(), Value::Dictionary(frame));
        let mut metadata = Dictionary::new();
        metadata.insert("format".to_string(), Value::Integer(3.into()));
        let mut root = Dictionary::new();
        root.insert("frames".to_string(), Value::Dictionary(frames));
        root.insert("metadata".to_string(), Value::Dictionary(metadata));
        Value::Dictionary(root)
            .to_file_xml(dir.join("GJ_GameSheet03.plist"))
            .expect("plist");
    }

    #[test]
    fn orphan_plist_tags_split_cache_frames_with_sheet_stem() {
        let dir = temp_dir("split");
        let mut frame = Dictionary::new();
        frame.insert(
            "textureRect".to_string(),
            Value::String("{{0,0},{2,2}}".to_string()),
        );
        frame.insert("spriteSize".to_string(), Value::String("{2,2}".to_string()));
        frame.insert(
            "spriteOffset".to_string(),
            Value::String("{0,0}".to_string()),
        );
        frame.insert("textureRotated".to_string(), Value::Boolean(false));
        let mut frames = Dictionary::new();
        frames.insert("GJ_button_01.png".to_string(), Value::Dictionary(frame));
        let mut metadata = Dictionary::new();
        metadata.insert("format".to_string(), Value::Integer(3.into()));
        let mut root = Dictionary::new();
        root.insert("frames".to_string(), Value::Dictionary(frames));
        root.insert("metadata".to_string(), Value::Dictionary(metadata));
        Value::Dictionary(root)
            .to_file_xml(dir.join("GJ_GameSheet03-uhd.plist"))
            .expect("plist");
        save_png(&dir.join("GJ_button_01.png"), Rgba([255, 0, 0, 255]));

        let discovered = discover_menu_sprites(&dir).expect("discover");
        let button = discovered
            .iter()
            .find(|sprite| sprite.name == "GJ_button_01.png")
            .expect("button");
        assert_eq!(button.sheet_stem.as_deref(), Some("GJ_GameSheet03-uhd"));
        assert!(button
            .tags
            .iter()
            .any(|tag| tag == "sheet:GJ_GameSheet03-uhd"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn batch_writes_only_included_sprites_that_change() {
        let input = temp_dir("in");
        let output = temp_dir("out");
        write_button_sheet(&input);
        save_png(
            &input.join("icons").join("player_01.png"),
            Rgba([255, 0, 0, 255]),
        );
        save_png(
            &input.join("diffIcon_05_btn_001-uhd.png"),
            Rgba([255, 0, 0, 255]),
        );
        save_png(&input.join("chatFont_01.png"), Rgba([0, 0, 255, 255]));
        save_png(&input.join("whiteShine.png"), Rgba([240, 240, 240, 255]));

        let discovered = discover_menu_sprites(&input).expect("discover");
        assert!(discovered
            .iter()
            .any(|sprite| sprite.name == "GJ_button_01.png"));
        assert!(discovered
            .iter()
            .any(|sprite| sprite.name == "diffIcon_05_btn_001-uhd.png"
                && sprite.tags.iter().any(|t| t == "faces")));
        assert!(discovered.iter().any(|sprite| sprite
            .relative_path
            .ends_with("icons/player_01.png")
            && sprite.tags.iter().any(|t| t == "icons")));

        let mut recipe = ColorRecipe::identity();
        for band in [
            BandId::Red,
            BandId::Orange,
            BandId::Yellow,
            BandId::Green,
            BandId::Aqua,
            BandId::Blue,
            BandId::Purple,
            BandId::Magenta,
        ] {
            recipe.bands.insert(
                band,
                BandDelta {
                    hue_deg: 90.0,
                    sat_delta: 0.0,
                    val_delta: 0.0,
                    radius_deg: 0.0,
                    radius_low_deg: 0.0,
                    radius_high_deg: 0.0,
                },
            );
        }
        let options = MenuRecolorOptions {
            rule_set: MenuRecolorRuleSet::MenuChrome,
            recipe,
            overrides: BTreeMap::new(),
            includes: BTreeMap::new(),
            sheet_concurrency: 1,
        };
        let report = run_menu_recolor(
            &input,
            &output,
            &options,
            Instant::now(),
            |_| {},
            Arc::new(AtomicBool::new(false)),
        )
        .expect("run");
        assert_eq!(
            report.files_processed, 1,
            "processed {}",
            report.files_processed
        );
        assert!(output
            .join("GJ_GameSheet03")
            .join("GJ_button_01.png")
            .is_file());
        assert!(!output.join("chatFont_01.png").exists());
        assert!(!output.join("diffIcon_05_btn_001-uhd.png").exists());
        assert!(!output.join("icons").join("player_01.png").exists());
        assert!(!output.join("whiteShine.png").exists());
        let _ = fs::remove_dir_all(&input);
        let _ = fs::remove_dir_all(&output);
    }

    #[test]
    fn cached_stage_loads_when_geometry_dash_is_not_detected() {
        let dir = temp_dir("cached_without_gd");
        let stage = dir.join("split-cache").join(DEFAULT_INPUT_DIR_NAME);
        let sheet_dir = stage.join("GJ_GameSheet-uhd");
        fs::create_dir_all(&sheet_dir).expect("sheet dir");
        fs::write(sheet_dir.join("GJ_GameSheet-uhd.plist"), b"plist").expect("plist");
        fs::write(stage.join("GJ_button_01-uhd.png"), b"png").expect("loose");
        let sheet = DefaultStageSheet {
            stem: "GJ_GameSheet-uhd".to_string(),
            plist_len: 1,
            plist_modified_secs: 1,
            png_len: 1,
            png_modified_secs: 1,
        };
        let loose = DefaultStageFile {
            name: "GJ_button_01-uhd.png".to_string(),
            len: 1,
            modified_secs: 1,
        };
        write_stage_manifest(&stage, vec![sheet], vec![loose]).expect("manifest");
        let layout = GameFilesLayout {
            root: dir.clone(),
            geometry_dash_dir: dir.join("missing-gd"),
            resources: dir.join("Resources"),
            geode_resources: dir.join("geode").join("resources"),
            geode_unzipped: dir.join("geode").join("unzipped"),
            current_split: dir.join("split-cache"),
            legacy: dir.join("legacy"),
        };
        let resolved = ensure_menu_recolor_default_input(&layout)
            .expect("resolve")
            .expect("cached stage");
        assert_eq!(resolved.input_dir, stage.to_string_lossy());
        assert!(resolved.sheet_stem.contains("GJ_GameSheet-uhd"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sheet_concurrency_defaults_to_five_and_clamps() {
        let options = MenuRecolorOptions {
            rule_set: MenuRecolorRuleSet::MenuChrome,
            recipe: ColorRecipe::identity(),
            overrides: BTreeMap::new(),
            includes: BTreeMap::new(),
            sheet_concurrency: 5,
        };
        let json = serde_json::to_string(&options).expect("serialize");
        let mut value: serde_json::Value = serde_json::from_str(&json).expect("json");
        value
            .as_object_mut()
            .expect("object")
            .remove("sheetConcurrency");
        let parsed: MenuRecolorOptions = serde_json::from_value(value).expect("default field");
        assert_eq!(parsed.sheet_concurrency, 5);
        assert_eq!(
            normalize_menu_recolor_options(MenuRecolorOptions {
                sheet_concurrency: 0,
                ..options.clone()
            })
            .sheet_concurrency,
            1
        );
        assert_eq!(
            normalize_menu_recolor_options(MenuRecolorOptions {
                sheet_concurrency: 99,
                ..options
            })
            .sheet_concurrency,
            64
        );
    }

    #[test]
    fn frames_less_plist_is_skipped_and_the_button_still_recolors() {
        let input = temp_dir("frames-less-in");
        let output = temp_dir("frames-less-out");
        write_button_sheet(&input);
        let mut particle = Dictionary::new();
        particle.insert("maxParticles".to_string(), Value::Integer(40.into()));
        particle.insert(
            "textureFileName".to_string(),
            Value::String("particle.png".to_string()),
        );
        Value::Dictionary(particle)
            .to_file_xml(input.join("particle.plist"))
            .expect("particle plist");
        save_png(&input.join("particle.png"), Rgba([10, 20, 30, 255]));

        let mut recipe = ColorRecipe::identity();
        recipe.bands.insert(
            BandId::Red,
            BandDelta {
                hue_deg: 90.0,
                sat_delta: 0.0,
                val_delta: 0.0,
                radius_deg: 0.0,
                radius_low_deg: 0.0,
                radius_high_deg: 0.0,
            },
        );
        let report = run_menu_recolor(
            &input,
            &output,
            &MenuRecolorOptions {
                rule_set: MenuRecolorRuleSet::MenuChrome,
                recipe,
                overrides: BTreeMap::new(),
                includes: BTreeMap::new(),
                sheet_concurrency: 2,
            },
            Instant::now(),
            |_| {},
            Arc::new(AtomicBool::new(false)),
        )
        .expect("run");
        assert!(
            output
                .join("GJ_GameSheet03")
                .join("GJ_button_01.png")
                .is_file(),
            "button should still be written, report {report:?}"
        );
        assert!(report.files_processed >= 1, "{report:?}");
        assert!(
            report.issues.iter().any(|issue| {
                issue.level == ReportLevel::Warning
                    && issue.message.contains("no frames section")
                    && issue
                        .file
                        .as_deref()
                        .is_some_and(|file| file.contains("particle.plist"))
            }),
            "skip should be reported, issues {:?}",
            report.issues
        );
        let _ = fs::remove_dir_all(&input);
        let _ = fs::remove_dir_all(&output);
    }
}

/// PERF-12: the parallel runner gives the same files, report and progress as the sequential
/// runner it replaced.
#[cfg(test)]
mod perf12_tests {
    use super::*;
    use crate::core::color::{BandDelta, BandId};
    use plist::Dictionary;

    /// Verbatim copy of the sequential runner before PERF-12 (base 242ee7d).
    mod pre_perf12 {
        use super::super::*;
        use crate::core::splitter::split_sheet_candidate_memory;

        pub(super) fn run_menu_recolor<F>(
            input_dir: &Path,
            output_dir: &Path,
            options: &MenuRecolorOptions,
            started_at: Instant,
            mut on_progress: F,
            cancel: Arc<AtomicBool>,
        ) -> Result<OperationReport, AppError>
        where
            F: FnMut(OperationProgress),
        {
            let options = normalize_menu_recolor_options(options.clone());
            let DiscoveredSources {
                sources,
                sheets,
                skipped: mut issues,
            } = discover_sources(input_dir)?;
            let files_seen = sources.len();
            let mut files_processed = 0usize;
            let total = files_seen as u32;
            let mut completed = 0u32;
            let mut decoded: BTreeMap<usize, BTreeMap<String, RgbaImage>> = BTreeMap::new();

            for source in &sources {
                if cancel.load(Ordering::Relaxed) {
                    return Err(AppError::Cancelled);
                }
                let label = source
                    .sprite
                    .sheet_stem
                    .clone()
                    .unwrap_or_else(|| source.sprite.name.clone());
                on_progress(OperationProgress {
                    gamesheet_name: label,
                    sprites_completed: completed,
                    sprites_total: total,
                    plists_completed: 0,
                    plists_total: 0,
                });
                let included = sprite_included(&source.sprite, &options);
                let ov = options
                    .overrides
                    .get(&source.sprite.id)
                    .cloned()
                    .unwrap_or(SpriteOverride::Inherit);
                if let Some((recipe, strength)) = effective_recolor(included, &options.recipe, &ov)
                {
                    match load_sprite_image(source, &sheets, &mut decoded) {
                        Ok(mut image) => {
                            let before = image.clone();
                            apply_color_recipe(&mut image, &recipe, strength);
                            if image.as_raw() != before.as_raw() {
                                match write_sprite(output_dir, &source.sprite, &image) {
                                    Ok(()) => files_processed += 1,
                                    Err(err) => issues.push(ReportIssue {
                                        level: ReportLevel::Warning,
                                        message: err.to_string(),
                                        file: Some(source.sprite.relative_path.clone()),
                                    }),
                                }
                            }
                        }
                        Err(err) => issues.push(ReportIssue {
                            level: ReportLevel::Warning,
                            message: err.to_string(),
                            file: Some(source.sprite.name.clone()),
                        }),
                    }
                }
                completed = completed.saturating_add(1);
            }

            on_progress(OperationProgress {
                gamesheet_name: String::new(),
                sprites_completed: completed,
                sprites_total: total,
                plists_completed: 0,
                plists_total: 0,
            });

            Ok(OperationReport {
                operation: "menuRecolor".to_string(),
                files_seen,
                files_processed,
                output_dir: output_dir.to_string_lossy().to_string(),
                elapsed_ms: started_at.elapsed().as_millis(),
                issues,
                ..Default::default()
            })
        }

        fn load_sprite_image(
            source: &SpriteSource,
            sheets: &[SheetCandidate],
            decoded: &mut BTreeMap<usize, BTreeMap<String, RgbaImage>>,
        ) -> Result<RgbaImage, AppError> {
            match &source.kind {
                SpriteKind::LoosePng { path } => image::open(path)
                    .map(|img| img.to_rgba8())
                    .map_err(|err| AppError::ParseError(format!("failed to open png: {err}"))),
                SpriteKind::SheetFrame {
                    candidate_index,
                    frame_name,
                } => {
                    if !decoded.contains_key(candidate_index) {
                        let sheet = &sheets[*candidate_index];
                        let options = phase_defaults().splitter;
                        let sprites = split_sheet_candidate_memory(sheet, &options, || {})?.sprites;
                        decoded.insert(*candidate_index, sprites);
                    }
                    decoded
                        .get(candidate_index)
                        .and_then(|map| map.get(frame_name))
                        .cloned()
                        .ok_or_else(|| {
                            AppError::ParseError(format!("missing frame `{frame_name}`"))
                        })
                }
            }
        }
    }

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir =
            std::env::temp_dir().join(format!("tm_perf12_{label}_{}_{nanos}", std::process::id()));
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    /// Solid 3x3 frames side by side, with a 1 px transparent border so frames keep their size.
    fn write_sheet(dir: &Path, stem: &str, frames: &[(&str, [u8; 4])]) {
        fs::create_dir_all(dir).expect("sheet dir");
        let width = 5 * frames.len().max(1) as u32;
        let mut atlas = RgbaImage::from_pixel(width, 5, image::Rgba([0, 0, 0, 0]));
        let mut dict = Dictionary::new();
        for (index, (name, rgba)) in frames.iter().enumerate() {
            let x0 = 5 * index as u32 + 1;
            for y in 1..4 {
                for x in x0..x0 + 3 {
                    atlas.put_pixel(x, y, image::Rgba(*rgba));
                }
            }
            let mut frame = Dictionary::new();
            frame.insert(
                "textureRect".to_string(),
                Value::String(format!("{{{{{x0},1}},{{3,3}}}}")),
            );
            frame.insert("spriteSize".to_string(), Value::String("{3,3}".to_string()));
            frame.insert(
                "spriteOffset".to_string(),
                Value::String("{0,0}".to_string()),
            );
            frame.insert(
                "spriteSourceSize".to_string(),
                Value::String("{3,3}".to_string()),
            );
            frame.insert("textureRotated".to_string(), Value::Boolean(false));
            dict.insert(name.to_string(), Value::Dictionary(frame));
        }
        let mut metadata = Dictionary::new();
        metadata.insert("format".to_string(), Value::Integer(3.into()));
        let mut root = Dictionary::new();
        root.insert("frames".to_string(), Value::Dictionary(dict));
        root.insert("metadata".to_string(), Value::Dictionary(metadata));
        Value::Dictionary(root)
            .to_file_xml(dir.join(format!("{stem}.plist")))
            .expect("plist");
        save_rgba_png_fast(&dir.join(format!("{stem}.png")), &atlas).expect("atlas");
    }

    fn write_png(path: &Path, rgba: [u8; 4]) {
        fs::create_dir_all(path.parent().expect("parent")).expect("parent dir");
        save_rgba_png_fast(path, &RgbaImage::from_pixel(3, 3, image::Rgba(rgba))).expect("png");
    }

    const RED: [u8; 4] = [230, 30, 30, 255];
    const GREEN: [u8; 4] = [40, 200, 70, 255];
    const BLUE: [u8; 4] = [40, 70, 230, 255];
    const GOLD: [u8; 4] = [235, 190, 40, 255];
    const GREY: [u8; 4] = [128, 128, 128, 255];

    /// Three sheets (one with a corrupt atlas), loose PNGs (one corrupt, one in the icons
    /// folder), a loose PNG at the same output path as a sheet frame, and a frame name with a
    /// folder.
    fn write_golden_input(input: &Path) {
        write_sheet(
            input,
            "GJ_GameSheet03",
            &[
                ("GJ_button_01.png", RED),
                ("GJ_button_02.png", GREY),
                ("GJ_arrow_01_001.png", BLUE),
                ("chatFont_01.png", GREEN),
                ("sub/GJ_button_03.png", GOLD),
            ],
        );
        write_sheet(
            &input.join("menu"),
            "GJ_LaunchSheet",
            &[
                ("GJ_button_04.png", GOLD),
                ("GJ_button_05.png", RED),
                ("GJ_button_06.png", BLUE),
            ],
        );
        write_sheet(
            input,
            "GJ_ShopSheet",
            &[("shopButton_01.png", RED), ("shopButton_02.png", BLUE)],
        );
        fs::write(input.join("GJ_ShopSheet.png"), b"not a png").expect("corrupt atlas");
        write_png(&input.join("icons").join("player_01.png"), RED);
        write_png(&input.join("GJ_button_10.png"), RED);
        write_png(&input.join("menu").join("GJ_button_11.png"), BLUE);
        write_png(&input.join("GJ_button_13.png"), GREEN);
        write_png(
            &input.join("GJ_GameSheet03").join("GJ_button_01.png"),
            GREEN,
        );
        fs::write(input.join("GJ_button_12.png"), b"not a png").expect("corrupt png");
    }

    fn golden_options(input: &Path) -> MenuRecolorOptions {
        let mut recipe = ColorRecipe::identity();
        for band in [BandId::Red, BandId::Green, BandId::Blue, BandId::Yellow] {
            recipe.bands.insert(
                band,
                BandDelta {
                    hue_deg: 90.0,
                    sat_delta: -0.1,
                    val_delta: 0.0,
                    radius_deg: 0.0,
                    radius_low_deg: 0.0,
                    radius_high_deg: 0.0,
                },
            );
        }
        let mut custom = ColorRecipe::identity();
        custom.bands.insert(
            BandId::Red,
            BandDelta {
                hue_deg: -40.0,
                sat_delta: 0.0,
                val_delta: 0.2,
                radius_deg: 0.0,
                radius_low_deg: 0.0,
                radius_high_deg: 0.0,
            },
        );
        let sprites = discover_menu_sprites(input).expect("discover");
        let id = |name: &str| {
            sprites
                .iter()
                .find(|sprite| sprite.name == name && sprite.id.starts_with("sheet:"))
                .or_else(|| sprites.iter().find(|sprite| sprite.name == name))
                .unwrap_or_else(|| panic!("no sprite {name}"))
                .id
                .clone()
        };
        MenuRecolorOptions {
            rule_set: MenuRecolorRuleSet::ExceptIcons,
            recipe,
            overrides: BTreeMap::from([
                (id("GJ_arrow_01_001.png"), SpriteOverride::Off),
                (
                    id("GJ_button_10.png"),
                    SpriteOverride::Strength { amount: 0.5 },
                ),
                (
                    id("GJ_button_05.png"),
                    SpriteOverride::Custom { recipe: custom },
                ),
            ]),
            includes: BTreeMap::from([(id("GJ_button_04.png"), false)]),
            sheet_concurrency: 4,
        }
    }

    fn files_under(root: &Path) -> BTreeMap<String, Vec<u8>> {
        let mut files = BTreeMap::new();
        let mut stack = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            for entry in fs::read_dir(&dir).expect("read dir").flatten() {
                let path = entry.path();
                if path.is_dir() {
                    stack.push(path);
                } else {
                    let relative = path.strip_prefix(root).expect("under root");
                    files.insert(
                        relative.to_string_lossy().replace('\\', "/"),
                        fs::read(&path).expect("read"),
                    );
                }
            }
        }
        files
    }

    fn comparable(mut report: OperationReport) -> OperationReport {
        report.elapsed_ms = 0;
        report.output_dir = String::new();
        report
    }

    #[test]
    fn parallel_run_matches_the_sequential_runner() {
        let input = temp_dir("golden_in");
        write_golden_input(&input);
        let options = golden_options(&input);
        for round in 0..4 {
            let out_old = temp_dir("golden_old");
            let out_new = temp_dir("golden_new");
            // A directory where a file must go: the write fails and is reported.
            for out in [&out_old, &out_new] {
                fs::create_dir_all(out.join("GJ_button_13.png")).expect("blocker");
            }
            let mut old_events = Vec::new();
            let old = pre_perf12::run_menu_recolor(
                &input,
                &out_old,
                &options,
                Instant::now(),
                |progress| old_events.push(progress),
                Arc::new(AtomicBool::new(false)),
            )
            .expect("old run");
            let mut new_events = Vec::new();
            let new = run_menu_recolor(
                &input,
                &out_new,
                &options,
                Instant::now(),
                |progress| new_events.push(progress),
                Arc::new(AtomicBool::new(false)),
            )
            .expect("new run");

            assert_eq!(
                files_under(&out_new),
                files_under(&out_old),
                "round {round}"
            );
            assert_eq!(
                comparable(new.clone()),
                comparable(old.clone()),
                "round {round}"
            );
            assert!(old.files_processed >= 5, "{old:?}");
            assert!(old.issues.len() >= 4, "{old:?}");

            // Same events: one per source plus the final one; counts only go up.
            assert_eq!(new_events.len(), old_events.len());
            assert_eq!(new_events.last(), old_events.last());
            let labels = |events: &[OperationProgress]| {
                let mut labels: Vec<String> = events
                    .iter()
                    .map(|event| event.gamesheet_name.clone())
                    .collect();
                labels.sort();
                labels
            };
            assert_eq!(labels(&new_events), labels(&old_events));
            assert!(new_events
                .windows(2)
                .all(|pair| pair[0].sprites_completed <= pair[1].sprites_completed));
            let _ = fs::remove_dir_all(&out_old);
            let _ = fs::remove_dir_all(&out_new);
        }
        let _ = fs::remove_dir_all(&input);
    }

    #[test]
    fn cancelled_run_stops_with_cancelled() {
        let input = temp_dir("cancel_in");
        let output = temp_dir("cancel_out");
        write_golden_input(&input);
        let result = run_menu_recolor(
            &input,
            &output,
            &golden_options(&input),
            Instant::now(),
            |_| {},
            Arc::new(AtomicBool::new(true)),
        );
        assert!(matches!(result, Err(AppError::Cancelled)));
        assert!(files_under(&output).is_empty());
        let _ = fs::remove_dir_all(&input);
        let _ = fs::remove_dir_all(&output);
    }

    fn loose(id: &str, relative_path: &str) -> SpriteSource {
        SpriteSource {
            sprite: DiscoveredSprite {
                id: id.to_string(),
                name: relative_path
                    .rsplit('/')
                    .next()
                    .unwrap_or_default()
                    .to_string(),
                relative_path: relative_path.to_string(),
                tags: Vec::new(),
                sheet_stem: None,
            },
            kind: SpriteKind::LoosePng {
                path: PathBuf::from(relative_path),
            },
        }
    }

    fn frame(candidate_index: usize, relative_path: &str) -> SpriteSource {
        let mut source = loose(&format!("sheet:{relative_path}"), relative_path);
        source.kind = SpriteKind::SheetFrame {
            candidate_index,
            frame_name: source.sprite.name.clone(),
        };
        source
    }

    #[test]
    fn groups_follow_sheets_and_merge_on_shared_output_paths() {
        let sources = vec![
            frame(0, "A/a.png"),       // 0
            loose("png:x", "x.png"),   // 1
            frame(1, "B/b.png"),       // 2
            frame(0, "A/c.png"),       // 3
            loose("png:y", "B/B.PNG"), // 4: same file as 2 when case is ignored
            frame(2, "C/c.png"),       // 5
            loose("png:z", "z.png"),   // 6
            frame(2, "C/x.png"),       // 7
            loose("png:x2", "X.png"),  // 8: same file as 1 when case is ignored
        ];
        let groups_of = |sources: &[SpriteSource]| -> Vec<(Vec<usize>, bool)> {
            let mut groups: Vec<_> = recolor_groups(sources)
                .into_iter()
                .map(|group| (group.sources, group.in_order))
                .collect();
            groups.sort();
            groups
        };
        assert_eq!(
            groups_of(&sources),
            vec![
                (vec![0, 3], false),
                (vec![1, 8], true),
                (vec![2, 4], true),
                (vec![5, 7], false),
                (vec![6], false),
            ]
        );
        // A unit linked to two groups joins them all (sheet 2 writes `x.png` too).
        let mut linked = sources.clone();
        linked[7] = frame(2, "x.png");
        assert_eq!(
            groups_of(&linked),
            vec![
                (vec![0, 3], false),
                (vec![1, 5, 7, 8], true),
                (vec![2, 4], true),
                (vec![6], false),
            ]
        );
        // Two frames of one sheet that write the same file run in order as well.
        let twice = [frame(0, "A/a.png"), frame(0, "A/A.png")];
        assert_eq!(groups_of(&twice), vec![(vec![0, 1], true)]);
    }

    /// The app has one thumbnail session, so tests that use it run one at a time.
    fn use_thumb_session() -> std::sync::MutexGuard<'static, ()> {
        static LOCK: Mutex<()> = Mutex::new(());
        LOCK.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    #[test]
    fn thumbnails_come_in_the_order_of_the_ids_and_report_the_first_error() {
        let _session = use_thumb_session();
        let input = temp_dir("thumb_order");
        for number in 0..6 {
            write_sheet(
                &input,
                &format!("GJ_LaunchSheet{number}"),
                &[("GJ_button_01.png", RED), ("GJ_button_02.png", BLUE)],
            );
        }
        write_png(&input.join("GJ_button_03.png"), GOLD);
        let mut ids: Vec<String> = discover_menu_sprites(&input)
            .expect("discover")
            .into_iter()
            .map(|sprite| sprite.id)
            .collect();
        assert_eq!(ids.len(), 13);
        // Jump between sheets, ask for one sprite twice and for one that does not exist.
        ids.reverse();
        ids.sort_by_key(|id| id.len() % 2 + usize::from(id.contains("02")));
        ids.push(ids[0].clone());
        ids.insert(3, "sheet:missing".to_string());
        let thumbs = menu_recolor_thumbs(&input, &ids).expect("thumbs");
        let expected: Vec<&String> = ids.iter().filter(|id| *id != "sheet:missing").collect();
        assert_eq!(
            thumbs.iter().map(|thumb| &thumb.id).collect::<Vec<_>>(),
            expected
        );

        // The listing of a session is kept, so files that break later fail when they are read.
        fs::write(input.join("GJ_button_03.png"), b"broken").expect("break");
        let loose = ids
            .iter()
            .find(|id| id.contains("button_03"))
            .expect("loose")
            .clone();
        assert!(menu_recolor_thumbs(&input, &[ids[0].clone(), loose]).is_err());
        let _ = fs::remove_dir_all(&input);
    }

    /// Regression: the sheets were listed twice, in a random order when several sub-packs have a
    /// sheet of the same name, so sprites were cut from the sheet of another sub-pack.
    #[test]
    fn sheets_of_the_same_name_keep_their_own_sprites() {
        let _session = use_thumb_session();
        let input = temp_dir("same_name_in");
        let output = temp_dir("same_name_out");
        for pack in 0..12u8 {
            let colour = [250 - pack * 10, 20, 20, 255];
            let folder = input.join(format!("Pack {pack:02}"));
            write_sheet(
                &folder,
                "GJ_GameSheet03-hd",
                &[("GJ_button_01.png", colour)],
            );
        }
        let ids: Vec<String> = discover_menu_sprites(&input)
            .expect("discover")
            .into_iter()
            .map(|sprite| sprite.id)
            .collect();
        let thumbs = menu_recolor_thumbs(&input, &ids).expect("thumbs");
        let mut different: Vec<&str> = thumbs.iter().map(|thumb| thumb.data_url.as_str()).collect();
        different.sort();
        different.dedup();
        assert_eq!(different.len(), 12);

        let options = MenuRecolorOptions {
            rule_set: MenuRecolorRuleSet::ExceptIcons,
            recipe: ColorRecipe {
                bands: BTreeMap::from([(
                    BandId::Red,
                    BandDelta {
                        hue_deg: 120.0,
                        sat_delta: 0.0,
                        val_delta: 0.0,
                        radius_deg: 0.0,
                        radius_low_deg: 0.0,
                        radius_high_deg: 0.0,
                    },
                )]),
                ..Default::default()
            },
            overrides: BTreeMap::new(),
            includes: BTreeMap::new(),
            sheet_concurrency: 4,
        };
        run_menu_recolor(
            &input,
            &output,
            &options,
            Instant::now(),
            |_| {},
            Arc::new(AtomicBool::new(false)),
        )
        .expect("recolor");
        let mut last_green = u8::MAX;
        for pack in 0..12 {
            let path = output.join(format!("Pack {pack:02}/GJ_GameSheet03-hd/GJ_button_01.png"));
            let green = image::open(&path)
                .expect("sprite")
                .to_rgba8()
                .get_pixel(1, 1)
                .0[1];
            assert!(green < last_green, "{}", path.display());
            last_green = green;
        }
        let _ = fs::remove_dir_all(&input);
        let _ = fs::remove_dir_all(&output);
    }

    #[test]
    fn thumbnail_session_keeps_at_most_four_sheets() {
        let _session = use_thumb_session();
        let input = temp_dir("thumbs_in");
        let colours = [RED, GREEN, BLUE, GOLD, GREY, RED];
        for (number, colour) in colours.into_iter().enumerate() {
            write_sheet(
                &input,
                &format!("GJ_LaunchSheet{number}"),
                &[("GJ_button_01.png", colour), ("GJ_button_02.png", GREY)],
            );
        }
        let ids: Vec<String> = discover_menu_sprites(&input)
            .expect("discover")
            .into_iter()
            .map(|sprite| sprite.id)
            .collect();
        assert_eq!(ids.len(), 12);
        let first = menu_recolor_thumbs(&input, &ids).expect("thumbs");
        let decoded_after_first = {
            let guard = thumb_session_lock().lock().expect("lock");
            let session = guard.as_ref().expect("session");
            (session.decoded.len(), session.decoded_order.len())
        };
        assert_eq!(
            decoded_after_first,
            (THUMB_DECODED_SHEETS_MAX, THUMB_DECODED_SHEETS_MAX)
        );
        // Evicted sheets are decoded again: same thumbnails.
        let again = menu_recolor_thumbs(&input, &ids).expect("thumbs again");
        assert_eq!(again, first);
        assert_eq!(first.len(), 12);
        let _ = fs::remove_dir_all(&input);
    }
}
