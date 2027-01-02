//! Reading a pack: which of its art can be shown, what of that differs from the game's, and a
//! small copy of each piece.
//!
//! First only names are read, to choose one sheet for each piece and to know how much there is.
//! Then each chosen sheet is decoded once, next to the game's, and let go again. Sheets are read
//! in windows with a limit on their pixels, so a big pack takes longer and not more memory.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use image::{Rgba, RgbaImage};
use rayon::prelude::*;
use serde::Serialize;

use super::art::{Art, MenuArt, Picture, SceneArt};
use super::compare::same_picture;
use super::fonts::{FntFile, FontSlot, PackFont};
use super::game::{sheet_names, Found, Game};
use super::icons::{is_drawn, IconArt, Layers};
use super::names::{
    icon_frame, menu_place, scene_name, IconFrame, IconId, IconKind, IconLayer, MenuGroup,
    MenuPlace, SceneName,
};
use super::options::clean_line;
use crate::core::discovery::{has_extension, FileListing, SheetCandidate};
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::menu_maker::raster::{draw_over, resize};
use crate::core::menu_maker::Quality;
use crate::core::menu_recolor::open_loose_png;
use crate::core::pack_installer::read_pack_metadata;
use crate::core::pack_tree::{is_link, slash_path};
use crate::core::splitter::OpenSheet;
use crate::core::work_windows::{atlas_pixels, weighted_windows, SHEET_BATCH_MAX_PIXELS};

/// A folder with more entries is not a pack.
const MAX_ENTRIES: usize = 60_000;
const MAX_DEPTH: usize = 24;
/// The game's largest sheet is 4096 x 4096. One four times that still opens.
const MAX_SHEET_PIXELS: u64 = 8192 * 8192;
const MAX_PACK_JSON_BYTES: u64 = 1024 * 1024;
const MAX_SPRITE_SIDE: u32 = 4096;
/// Pieces of each sort that are looked at. All icons of the game are about 1,200, and all its
/// menu sprites about 1,000.
const MAX_ICONS: usize = 4_000;
const MAX_MENU: usize = 6_000;
const MAX_SCENES: usize = 200;
/// Pixels that are kept of all pieces together. Each gets its share of them.
const KEPT_ICON_PIXELS: u32 = 11_000_000;
const KEPT_MENU_PIXELS: u32 = 32_000_000;
const KEPT_SCENE_PIXELS: u32 = 20_000_000;
/// The best known menu sprites are drawn large when there are few, so they are kept larger.
const WELL_KNOWN_RANK: u16 = 100;
/// The least and the most pixels that are kept of one menu piece.
const LEAST_MENU_AREA: u32 = 64 * 64;
const MOST_MENU_AREA: u32 = 320 * 320;
const _: () = assert!(MAX_MENU as u32 * LEAST_MENU_AREA <= KEPT_MENU_PIXELS);
const PACK_IMAGE_SIDE: u32 = 512;
/// Names of files that could not be read, for the UI.
const MAX_UNREADABLE: usize = 50;

/// Each stage counts from 0 to a total of its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ScanStage {
    /// Reads the names in the sheets, of the pack and of the game.
    Planning,
    /// Reads the pictures that were chosen.
    Reading,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub stage: ScanStage,
    pub done: usize,
    pub total: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconCount {
    pub kind: IconKind,
    pub count: usize,
}

/// What a scan found, for the UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummary {
    pub pack_dir: String,
    /// From `pack.json`, else the folder's name.
    pub name: String,
    /// From `pack.json`, else empty.
    pub author: String,
    pub has_pack_image: bool,
    /// False: no install was found, so unchanged art is shown too.
    pub compared: bool,
    pub icons: Vec<IconCount>,
    pub buttons: usize,
    pub sprites: usize,
    /// File names without a quality, such as `bigFont`.
    pub fonts: Vec<String>,
    pub backgrounds: usize,
    pub grounds: usize,
    /// Pieces left out because they look like the game's.
    pub unchanged: usize,
    /// Files that could not be read, below the pack folder.
    pub unreadable: Vec<String>,
}

#[derive(Debug)]
pub struct Scan {
    pub pack: PathBuf,
    pub summary: ScanSummary,
    pub art: Art,
}

/// Reads the pack at `pack`. `cancelled` is asked before each file, and `on_progress` is told
/// after each, from several threads.
pub fn scan(
    pack: &Path,
    layout: Option<&GameFilesLayout>,
    cancelled: &(dyn Fn() -> bool + Sync),
    on_progress: &(dyn Fn(ScanProgress) + Sync),
) -> Result<Scan, AppError> {
    let files = list_files(pack, cancelled)?;
    let (plan, game) = plan(pack, files, layout, cancelled, on_progress)?;
    let total = plan.jobs.len();
    let steps = Steps::new(ScanStage::Reading, total, on_progress);

    let mut weights = Vec::with_capacity(total);
    for job in &plan.jobs {
        ensure_running(cancelled)?;
        weights.push(job.weight());
    }
    let mut parts = Vec::with_capacity(total);
    for window in weighted_windows(&weights, SHEET_BATCH_MAX_PIXELS) {
        let read: Vec<Result<Part, AppError>> = plan.jobs[window]
            .par_iter()
            .map(|job| {
                ensure_running(cancelled)?;
                let part = job.read(game.as_ref(), &plan.limits);
                steps.one_done();
                Ok(part.unwrap_or_else(|_| Part::unreadable(job.name())))
            })
            .collect();
        for part in read {
            parts.push(part?);
        }
    }

    let mut art = Art::default();
    let mut unreadable = plan.unreadable;
    let mut unchanged = 0;
    for part in parts {
        art.icons.extend(part.icons);
        for menu in part.menu {
            match menu.place.group {
                MenuGroup::Button => art.buttons.push(menu),
                MenuGroup::Sprite => art.sprites.push(menu),
            }
        }
        art.fonts.extend(part.font);
        match part.scene {
            Some((SceneName::Background(_), scene)) => art.backgrounds.push(scene),
            Some((SceneName::Ground(..), scene)) => art.grounds.push(scene),
            None => {}
        }
        unchanged += part.unchanged;
        unreadable.extend(part.unreadable);
    }
    art.icons.sort_by_key(|icon| icon.id);
    for menu in [&mut art.buttons, &mut art.sprites] {
        menu.sort_by_cached_key(|art| (art.place.rank, art.name.to_lowercase()));
    }
    art.fonts.sort_by_key(|font| font.slot);
    for scenes in [&mut art.backgrounds, &mut art.grounds] {
        scenes.sort_by_key(|scene| scene.number);
    }
    unreadable.sort();
    unreadable.truncate(MAX_UNREADABLE);

    let about = about(pack);
    art.pack_image = about.image;
    let summary = ScanSummary {
        pack_dir: pack.to_string_lossy().into_owned(),
        name: about.name,
        author: about.author,
        has_pack_image: art.pack_image.is_some(),
        compared: game.is_some(),
        icons: IconKind::ALL
            .into_iter()
            .map(|kind| IconCount {
                kind,
                count: art.icons.iter().filter(|icon| icon.id.kind == kind).count(),
            })
            .filter(|found| found.count > 0)
            .collect(),
        buttons: art.buttons.len(),
        sprites: art.sprites.len(),
        fonts: art
            .fonts
            .iter()
            .map(|font| font.slot.file_name().to_string())
            .collect(),
        backgrounds: art.backgrounds.len(),
        grounds: art.grounds.len(),
        unchanged,
        unreadable,
    };
    Ok(Scan {
        pack: pack.to_path_buf(),
        summary,
        art,
    })
}

fn ensure_running(cancelled: &(dyn Fn() -> bool + Sync)) -> Result<(), AppError> {
    if cancelled() {
        Err(AppError::Cancelled)
    } else {
        Ok(())
    }
}

/// Counts what is done of one stage, from several threads, and tells it.
struct Steps<'a> {
    stage: ScanStage,
    done: AtomicUsize,
    total: usize,
    on_progress: &'a (dyn Fn(ScanProgress) + Sync),
}

impl<'a> Steps<'a> {
    fn new(stage: ScanStage, total: usize, on_progress: &'a (dyn Fn(ScanProgress) + Sync)) -> Self {
        on_progress(ScanProgress {
            stage,
            done: 0,
            total,
        });
        Self {
            stage,
            done: AtomicUsize::new(0),
            total,
            on_progress,
        }
    }

    fn one_done(&self) {
        (self.on_progress)(ScanProgress {
            stage: self.stage,
            done: self.done.fetch_add(1, Ordering::Relaxed) + 1,
            total: self.total,
        });
    }
}

/// Every regular file below `root`, sorted. Links are not followed.
fn list_files(
    root: &Path,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<Vec<PathBuf>, AppError> {
    let mut files = Vec::new();
    let mut folders = vec![(root.to_path_buf(), 0)];
    let mut entries = 0;
    while let Some((folder, depth)) = folders.pop() {
        ensure_running(cancelled)?;
        let listed = match fs::read_dir(&folder) {
            Ok(listed) => listed,
            Err(err) if depth == 0 => return Err(err.into()),
            Err(_) => continue,
        };
        for entry in listed.flatten() {
            entries += 1;
            if entries > MAX_ENTRIES {
                return Err(AppError::InvalidOperation(
                    "this folder has too many files. Choose the folder of one texture pack",
                ));
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() && depth < MAX_DEPTH {
                folders.push((entry.path(), depth + 1));
            } else if kind.is_file() {
                files.push(entry.path());
            }
        }
    }
    files.sort();
    Ok(files)
}

struct Plan {
    jobs: Vec<Job>,
    limits: Limits,
    unreadable: Vec<String>,
}

/// How many pixels are kept of one piece.
struct Limits {
    icon: u32,
    menu: u32,
    well_known_menu: u32,
    scene: u32,
}

/// How many pixels are kept of a menu piece: of a well known one, and of any other. All together
/// they never have more than [`KEPT_MENU_PIXELS`], for up to [`MAX_MENU`] pieces.
fn menu_shares(well_known: usize, others: usize) -> (u32, u32) {
    let (well_known, others) = (well_known as u32, others as u32);
    let share =
        |pixels: u32, count: u32| (pixels / count.max(1)).clamp(LEAST_MENU_AREA, MOST_MENU_AREA);
    let large = share(KEPT_MENU_PIXELS - others * LEAST_MENU_AREA, well_known);
    (large, share(KEPT_MENU_PIXELS - well_known * large, others))
}

/// A frame of the pack, and the game's sheet with the same one.
struct FrameJob<T> {
    name: String,
    what: T,
    game: Found<usize>,
}

struct SheetJob {
    /// The path below the pack, for messages.
    name: String,
    sheet: SheetCandidate,
    quality: Quality,
    icons: Vec<(IconId, Vec<FrameJob<IconFrame>>)>,
    menu: Vec<FrameJob<MenuPlace>>,
}

struct ImageFile {
    path: PathBuf,
    quality: Quality,
    game: Found<PathBuf>,
}

impl ImageFile {
    /// The game's own file, to put the pack's layer on or under it.
    fn of_the_game(path: PathBuf) -> Self {
        Self {
            quality: quality_of(&path),
            game: Found::At(path.clone()),
            path,
        }
    }

    fn is_of_the_game(&self) -> bool {
        matches!(&self.game, Found::At(path) if *path == self.path)
    }

    /// True when `image`, which is this file, looks as in the game. In two qualities, the larger
    /// one is compared at the size of the smaller one.
    fn looks_the_same(&self, image: &RgbaImage) -> bool {
        let Found::At(path) = &self.game else {
            return false;
        };
        let Ok(game) = open_image(path) else {
            return false;
        };
        if quality_of(path) == self.quality {
            return same_picture(image, &game);
        }
        let (width, height) = (
            image.width().min(game.width()),
            image.height().min(game.height()),
        );
        same_picture(&resize(image, width, height), &resize(&game, width, height))
    }
}

fn quality_of(path: &Path) -> Quality {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    Quality::of_stem(&stem.to_lowercase()).1
}

enum Job {
    Sheet(SheetJob),
    /// A menu sprite that is a file of its own.
    Menu {
        name: String,
        file: ImageFile,
        place: MenuPlace,
    },
    /// A background, or the layers of a ground from back to front.
    Scene {
        name: String,
        scene: SceneName,
        files: Vec<ImageFile>,
    },
    Font {
        name: String,
        slot: FontSlot,
        fnt: PathBuf,
        page: PathBuf,
        game: Option<(PathBuf, PathBuf)>,
    },
}

/// What one job found.
#[derive(Default)]
struct Part {
    icons: Vec<IconArt>,
    menu: Vec<MenuArt>,
    font: Option<PackFont>,
    scene: Option<(SceneName, SceneArt)>,
    unchanged: usize,
    unreadable: Option<String>,
}

impl Part {
    fn unreadable(name: &str) -> Self {
        Self {
            unreadable: Some(name.to_string()),
            ..Self::default()
        }
    }

    fn unchanged() -> Self {
        Self {
            unchanged: 1,
            ..Self::default()
        }
    }
}

/// The folder of a Geode mod that a file is in: `geode.loader` for `geode.loader/a.png`. A mod's
/// id has words with dots between them.
fn mod_folder(relative_dir: &Path) -> Option<String> {
    relative_dir
        .components()
        .rev()
        .filter_map(|part| part.as_os_str().to_str())
        .find(|name| {
            let words: Vec<&str> = name.split('.').collect();
            words.len() >= 2
                && words.iter().all(|word| {
                    word.bytes().any(|byte| byte.is_ascii_alphabetic())
                        && word
                            .bytes()
                            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
                })
        })
        .map(str::to_string)
}

/// A sheet, its quality, the mod it is of, and the names of its frames unless it cannot be read.
type NamedSheet = (SheetCandidate, Quality, Option<String>, Option<Vec<String>>);

/// How good a file is for its key: the least is the best.
type Place = (std::cmp::Reverse<Quality>, usize, PathBuf);

/// Of several files with the same key, the one the game would show at its best: the highest
/// quality, then the one nearest to the pack's folder, then the first by path.
fn best_of<K: Ord, T>(
    found: impl IntoIterator<Item = (K, Quality, PathBuf, T)>,
) -> BTreeMap<K, (Quality, T)> {
    let mut best: BTreeMap<K, (Place, T)> = BTreeMap::new();
    for (key, quality, path, item) in found {
        let place = (std::cmp::Reverse(quality), path.components().count(), path);
        match best.entry(key) {
            std::collections::btree_map::Entry::Vacant(free) => {
                free.insert((place, item));
            }
            std::collections::btree_map::Entry::Occupied(mut taken) => {
                if place < taken.get().0 {
                    taken.insert((place, item));
                }
            }
        }
    }
    best.into_iter()
        .map(|(key, ((quality, _, _), item))| (key, (quality.0, item)))
        .collect()
}

fn plan(
    pack: &Path,
    files: Vec<PathBuf>,
    layout: Option<&GameFilesLayout>,
    cancelled: &(dyn Fn() -> bool + Sync),
    on_progress: &(dyn Fn(ScanProgress) + Sync),
) -> Result<(Plan, Option<Game>), AppError> {
    let relative = |path: &Path| path.strip_prefix(pack).unwrap_or(path).to_path_buf();
    let listing = FileListing::from_files(pack, files);
    let pairs = listing.sheet_pairs()?;
    let paired: HashSet<PathBuf> = pairs.iter().map(|sheet| sheet.png_path.clone()).collect();
    let loose = listing.unpaired_png_keys(&paired)?;
    let mods: BTreeSet<String> = pairs
        .iter()
        .map(|sheet| &sheet.relative_dir)
        .chain(loose.iter().map(|image| &image.relative_dir))
        .filter_map(|dir| mod_folder(dir))
        .collect();
    let game = layout.and_then(|layout| Game::open(layout, &mods));
    let mut unreadable = Vec::new();

    // An image of a sheet that comes without its plist is cut as the game's, which is right only
    // when it is as large as the game's.
    let mut sheets = pairs;
    let mut images = Vec::new();
    for image in loose {
        ensure_running(cancelled)?;
        let of_mod = mod_folder(&image.relative_dir);
        let own = game.as_ref().and_then(|game| {
            let at = game.sheet_named(&image.stem, of_mod.as_deref())?;
            Some(game.sheet(at))
        });
        match own {
            None => images.push((image, of_mod)),
            Some(own) => {
                let size = |path: &Path| image::image_dimensions(path).ok();
                if size(&image.png_path)
                    .is_some_and(|own_size| Some(own_size) == size(&own.png_path))
                {
                    sheets.push(SheetCandidate {
                        plist_path: own.plist_path.clone(),
                        stem: image.stem,
                        relative_dir: image.relative_dir,
                        png_path: image.png_path,
                    });
                } else {
                    unreadable.push(slash_path(&relative(&image.png_path)));
                }
            }
        }
    }

    let sheets = best_of(sheets.into_iter().map(|sheet| {
        let of_mod = mod_folder(&sheet.relative_dir);
        let stem = sheet.stem.to_lowercase();
        let (base, quality) = Quality::of_stem(&stem);
        let own_icon = icon_frame(&format!("{base}_001.png")).is_some()
            || icon_frame(&format!("{base}_01_001.png")).is_some();
        // An icon's own sheet comes first: that is where the game looks for it.
        let key = (!own_icon, of_mod.clone(), base.to_string());
        (key, quality, relative(&sheet.png_path), (sheet, of_mod))
    }));
    let sheets: Vec<_> = sheets.into_values().collect();
    // Most frames are in the game's sheet of the same name. Those are read at once, and any
    // other when a frame asks for it.
    let same: Vec<usize> = game.as_ref().map_or_else(Vec::new, |game| {
        sheets
            .iter()
            .filter_map(|(_, (sheet, of_mod))| game.sheet_named(&sheet.stem, of_mod.as_deref()))
            .collect()
    });
    let steps = Steps::new(ScanStage::Planning, sheets.len() + same.len(), on_progress);
    let named: Vec<NamedSheet> = sheets
        .into_par_iter()
        .map(|(quality, (sheet, of_mod))| {
            ensure_running(cancelled)?;
            let names = sheet_names(&sheet.plist_path);
            steps.one_done();
            Ok((sheet, quality, of_mod, names))
        })
        .collect::<Result<_, AppError>>()?;
    let running = || ensure_running(cancelled);
    if let Some(game) = &game {
        game.read_names(&same, &running, || steps.one_done())?;
    }

    let mut jobs = Vec::new();
    let mut seen_icons: HashSet<IconId> = HashSet::new();
    let mut seen_menu: HashSet<String> = HashSet::new();
    let mut well_known = 0;
    for (sheet, quality, of_mod, names) in named {
        ensure_running(cancelled)?;
        let name = slash_path(&relative(&sheet.png_path));
        let Some(names) = names else {
            unreadable.push(slash_path(&relative(&sheet.plist_path)));
            continue;
        };
        let locate = |frame: &str| match &game {
            Some(game) => game.find_sprite(frame, &sheet.stem, of_mod.as_deref(), &running),
            None => Ok(Found::Unknown),
        };
        let mut icons: BTreeMap<IconId, Vec<FrameJob<IconFrame>>> = BTreeMap::new();
        let mut menu = Vec::new();
        for frame in names {
            if let Some(icon) = icon_frame(&frame).filter(|icon| is_drawn(icon) && of_mod.is_none())
            {
                icons.entry(icon.icon).or_default().push(FrameJob {
                    game: locate(&frame)?,
                    name: frame,
                    what: icon,
                });
            } else if let Some(place) = menu_place(&frame, Some(&sheet.stem), of_mod.is_some()) {
                let key = match &of_mod {
                    Some(id) if !frame.contains('/') => format!("{id}/{frame}"),
                    _ => frame.clone(),
                };
                let game = locate(&frame)?;
                if game != Found::Missing {
                    let job = FrameJob {
                        name: frame,
                        what: place,
                        game,
                    };
                    menu.push((key.to_lowercase(), job));
                }
            }
        }
        if icons.is_empty() && menu.is_empty() {
            continue;
        }
        // Before its pieces are counted: another sheet can have the same ones.
        if atlas_pixels(&sheet.png_path) > MAX_SHEET_PIXELS {
            unreadable.push(name);
            continue;
        }
        let menu: Vec<_> = menu
            .into_iter()
            .filter(|(key, _)| seen_menu.len() < MAX_MENU && seen_menu.insert(key.clone()))
            .map(|(_, job)| job)
            .collect();
        well_known += menu
            .iter()
            .filter(|job| job.what.rank < WELL_KNOWN_RANK)
            .count();
        let icons: Vec<_> = icons
            .into_iter()
            .filter(|(id, _)| seen_icons.len() < MAX_ICONS && seen_icons.insert(*id))
            .collect();
        if icons.is_empty() && menu.is_empty() {
            continue;
        }
        jobs.push(Job::Sheet(SheetJob {
            name,
            sheet,
            quality,
            icons,
            menu,
        }));
    }

    let locate_file = |path: &Path, of_mod: Option<&str>| match (&game, path.file_name()) {
        (Some(game), Some(name)) => game.find_image(&name.to_string_lossy(), of_mod),
        _ => Found::Unknown,
    };
    let mut menu_images = Vec::new();
    let mut scene_images = Vec::new();
    for (image, of_mod) in images {
        let (base, quality) = Quality::of_stem(&image.stem);
        let path = relative(&image.png_path);
        if let Some(scene) = scene_name(base).filter(|_| of_mod.is_none()) {
            scene_images.push((scene, quality, path, image.png_path));
        } else if let Some(place) = menu_place(&image.stem, None, of_mod.is_some()) {
            let key = (of_mod.clone(), base.to_lowercase());
            menu_images.push((key, quality, path, (image.png_path, place, of_mod)));
        }
    }
    let menu_images = best_of(menu_images);
    for ((of_mod, base), (quality, (path, place, _))) in menu_images {
        let game = locate_file(&path, of_mod.as_deref());
        // By the same key as a sprite of a sheet, which comes first.
        let key = match &of_mod {
            Some(id) => format!("{}/{base}.png", id.to_lowercase()),
            None => format!("{base}.png"),
        };
        if game == Found::Missing || seen_menu.len() >= MAX_MENU || !seen_menu.insert(key) {
            continue;
        }
        well_known += usize::from(place.rank < WELL_KNOWN_RANK);
        jobs.push(Job::Menu {
            name: base,
            place,
            file: ImageFile {
                path,
                quality,
                game,
            },
        });
    }
    // Both layers of a ground are one piece. They come in order: the first is the lower one.
    let mut scenes: BTreeMap<SceneName, BTreeMap<bool, ImageFile>> = BTreeMap::new();
    for (scene, (quality, path)) in best_of(scene_images) {
        let game = locate_file(&path, None);
        if game == Found::Missing {
            continue;
        }
        let (piece, second) = match scene {
            SceneName::Ground(number, second) => (SceneName::Ground(number, false), second),
            background => (background, false),
        };
        let file = ImageFile {
            path,
            quality,
            game,
        };
        scenes.entry(piece).or_default().insert(second, file);
    }
    // A layer that the pack leaves out is the game's own, as it is when the pack is used.
    for (scene, layers) in &mut scenes {
        let (Some(game), SceneName::Ground(number, _)) = (&game, scene) else {
            continue;
        };
        for (second, layer) in [(false, ""), (true, "_2")] {
            let name = format!("groundSquare_{number:02}{layer}_001-uhd.png");
            if let (false, Found::At(path)) =
                (layers.contains_key(&second), game.find_image(&name, None))
            {
                layers.insert(second, ImageFile::of_the_game(path));
            }
        }
    }
    let scene_count = scenes.len().min(MAX_SCENES);
    for (scene, layers) in scenes.into_iter().take(MAX_SCENES) {
        let files: Vec<ImageFile> = layers.into_values().collect();
        jobs.push(Job::Scene {
            name: files
                .iter()
                .find(|file| !file.is_of_the_game())
                .map(|file| slash_path(&relative(&file.path)))
                .unwrap_or_default(),
            scene,
            files,
        });
    }
    jobs.extend(font_jobs(
        &listing,
        game.as_ref(),
        &relative,
        &mut unreadable,
    ));

    let share = |kept: u32, count: usize, least: u32, most: u32| {
        (kept / count.max(1) as u32).clamp(least * least, most * most)
    };
    let (well_known_menu, menu) = menu_shares(well_known, seen_menu.len() - well_known);
    let limits = Limits {
        icon: share(KEPT_ICON_PIXELS, seen_icons.len(), 48, 256),
        menu,
        well_known_menu,
        scene: share(KEPT_SCENE_PIXELS, scene_count, 256, 800),
    };
    Ok((
        Plan {
            jobs,
            limits,
            unreadable,
        },
        game,
    ))
}

/// The pack's three fonts. One that comes as a picture alone is read with the game's `.fnt`. A
/// `.fnt` of the pack that makes no sense, or whose picture is not there, is added to
/// `unreadable`.
fn font_jobs(
    listing: &FileListing,
    game: Option<&Game>,
    relative: &dyn Fn(&Path) -> PathBuf,
    unreadable: &mut Vec<String>,
) -> Vec<Job> {
    let slot_of = |path: &Path| {
        let stem = path.file_stem()?.to_str()?;
        let (base, quality) = Quality::of_stem(stem);
        let slot = FontSlot::ALL
            .into_iter()
            .find(|slot| slot.file_name().eq_ignore_ascii_case(base))?;
        Some((slot, quality))
    };
    let of_kind = |wanted: &str| {
        best_of(
            listing
                .paths()
                .filter(|path| has_extension(path, wanted))
                .filter_map(|path| {
                    let (slot, quality) = slot_of(path)?;
                    Some((slot, quality, relative(path), path.to_path_buf()))
                }),
        )
    };
    let (fnts, pages) = (of_kind("fnt"), of_kind("png"));
    let game_file = |path: &Path| match game?.find_file(&path.file_name()?.to_string_lossy(), None)
    {
        Found::At(path) => Some(path),
        _ => None,
    };
    FontSlot::ALL
        .into_iter()
        .filter_map(|slot| {
            let (fnt, page) = match (fnts.get(&slot), pages.get(&slot)) {
                (Some((_, fnt)), _) => {
                    let font = FntFile::read(fnt).ok();
                    let Some(page) = font.and_then(|font| font.page_beside(fnt)) else {
                        unreadable.push(slash_path(&relative(fnt)));
                        return None;
                    };
                    (fnt.clone(), page)
                }
                (None, Some((_, page))) => (game_file(&page.with_extension("fnt"))?, page.clone()),
                (None, None) => return None,
            };
            let own_game = game_file(&fnt).and_then(|own| {
                let page = FntFile::read(&own).ok()?.page_beside(&own)?;
                Some((own, page))
            });
            Some(Job::Font {
                name: slash_path(&relative(&page)),
                slot,
                fnt,
                page,
                game: own_game,
            })
        })
        .collect()
}

impl Job {
    fn name(&self) -> &str {
        match self {
            Job::Sheet(job) => &job.name,
            Job::Menu { name, .. } | Job::Scene { name, .. } | Job::Font { name, .. } => name,
        }
    }

    /// The pixels that are decoded at the same time, the game's included.
    fn weight(&self) -> u64 {
        match self {
            Job::Sheet(job) => atlas_pixels(&job.sheet.png_path) * 2,
            Job::Menu { file, .. } => atlas_pixels(&file.path) * 2,
            Job::Scene { files, .. } => {
                files
                    .iter()
                    .map(|file| atlas_pixels(&file.path))
                    .sum::<u64>()
                    * 2
            }
            Job::Font { page, .. } => atlas_pixels(page) * 2,
        }
    }

    fn read(&self, game: Option<&Game>, limits: &Limits) -> Result<Part, AppError> {
        match self {
            Job::Sheet(job) => read_sheet(job, game, limits),
            Job::Menu { name, file, place } => {
                let image = open_image(&file.path)?;
                if file.looks_the_same(&image) {
                    return Ok(Part::unchanged());
                }
                let picture = menu_picture(&image, file.quality, place, limits);
                Ok(Part {
                    menu: picture
                        .map(|picture| MenuArt {
                            name: name.clone(),
                            place: *place,
                            picture,
                        })
                        .into_iter()
                        .collect(),
                    ..Part::default()
                })
            }
            Job::Scene { scene, files, .. } => read_scene(*scene, files, limits),
            Job::Font {
                slot,
                fnt,
                page,
                game,
                ..
            } => {
                let read = |fnt: &Path, page: &Path| -> Result<PackFont, AppError> {
                    Ok(FntFile::read(fnt)?.with_page(*slot, &open_image(page)?))
                };
                let own = read(fnt, page)?;
                let unchanged = game
                    .as_ref()
                    .and_then(|(fnt, page)| read(fnt, page).ok())
                    .is_some_and(|game| !own.differs_from(&game));
                if unchanged {
                    return Ok(Part::unchanged());
                }
                Ok(Part {
                    font: Some(own),
                    ..Part::default()
                })
            }
        }
    }
}

fn open_image(path: &Path) -> Result<RgbaImage, AppError> {
    if atlas_pixels(path) > MAX_SHEET_PIXELS {
        return Err(AppError::ParseError("the picture is too large".into()));
    }
    open_loose_png(path)
}

fn menu_picture(
    image: &RgbaImage,
    quality: Quality,
    place: &MenuPlace,
    limits: &Limits,
) -> Option<Picture> {
    let area = if place.rank < WELL_KNOWN_RANK {
        limits.well_known_menu
    } else {
        limits.menu
    };
    Picture::new(image, 1.0 / quality.scale(), 512, area)
}

fn read_sheet(job: &SheetJob, game: Option<&Game>, limits: &Limits) -> Result<Part, AppError> {
    let sheet = OpenSheet::open(&job.sheet)?;
    let sprite = |name: &str| -> Option<RgbaImage> {
        let (width, height) = sheet.sprite_size(name)?;
        (width <= MAX_SPRITE_SIDE && height <= MAX_SPRITE_SIDE)
            .then(|| sheet.sprite(name))
            .flatten()
    };

    // The frames by the game's sheet they are in, so that one of those is open at a time.
    let mut by_sheet: BTreeMap<usize, Vec<&str>> = BTreeMap::new();
    let icon_frames = job.icons.iter().flat_map(|(_, frames)| frames);
    for (name, found) in icon_frames
        .map(|frame| (&frame.name, &frame.game))
        .chain(job.menu.iter().map(|frame| (&frame.name, &frame.game)))
    {
        if let Found::At(at) = found {
            by_sheet.entry(*at).or_default().push(name);
        }
    }
    let mut same: HashSet<&str> = HashSet::new();
    for (at, names) in by_sheet {
        let Some(candidate) = game.map(|game| game.sheet(at)) else {
            continue;
        };
        if atlas_pixels(&candidate.png_path) > MAX_SHEET_PIXELS {
            continue;
        }
        let Ok(other) = OpenSheet::open(candidate) else {
            continue;
        };
        let equal: Vec<&str> = names
            .into_par_iter()
            .filter(|name| {
                // Compared only when the pack's can be read. The game's own are never too large.
                match (sprite(name), other.sprite(name)) {
                    (Some(own), Some(other)) => same_picture(&own, &other),
                    _ => false,
                }
            })
            .collect();
        same.extend(equal);
    }

    let mut out = Part::default();
    let scale = job.quality.scale();
    let icons: Vec<Option<IconArt>> = job
        .icons
        .par_iter()
        .map(|(id, frames)| {
            let changed = |glow: bool| {
                frames.iter().any(|frame| {
                    (frame.what.layer == IconLayer::Glow) == glow
                        && !same.contains(frame.name.as_str())
                })
            };
            let (body, glow) = (changed(false), changed(true));
            if !body && !glow {
                return None;
            }
            let layers: Layers = frames
                .iter()
                .filter_map(|frame| {
                    Some(((frame.what.part, frame.what.layer), sprite(&frame.name)?))
                })
                .collect();
            IconArt::new(*id, &layers, scale, 400, limits.icon, !body)
        })
        .collect();
    let whole = |frames: &[FrameJob<IconFrame>]| {
        frames
            .iter()
            .all(|frame| same.contains(frame.name.as_str()))
    };
    out.unchanged += job.icons.iter().filter(|(_, frames)| whole(frames)).count();
    out.icons = icons.into_iter().flatten().collect();

    let (kept, left): (Vec<_>, Vec<_>) = job
        .menu
        .iter()
        .partition(|frame| !same.contains(frame.name.as_str()));
    out.unchanged += left.len();
    out.menu = kept
        .into_par_iter()
        .filter_map(|frame| {
            let picture = menu_picture(&sprite(&frame.name)?, job.quality, &frame.what, limits)?;
            Some(MenuArt {
                name: frame.name.clone(),
                place: frame.what,
                picture,
            })
        })
        .collect();
    Ok(out)
}

/// The blues a level starts with. The game colors its backgrounds and grounds, so their files are
/// gray.
const BACKGROUND_BLUE: [u8; 3] = [40, 125, 255];
const GROUND_BLUE: [u8; 3] = [0, 102, 255];

fn read_scene(scene: SceneName, files: &[ImageFile], limits: &Limits) -> Result<Part, AppError> {
    let mut whole: Option<(RgbaImage, f32)> = None;
    let mut changed = false;
    for file in files {
        let image = match open_image(&file.path) {
            Ok(image) => image,
            // The pack's own layer can still be shown.
            Err(_) if file.is_of_the_game() => continue,
            Err(err) => return Err(err),
        };
        changed = changed || !(file.is_of_the_game() || file.looks_the_same(&image));
        let scale = 1.0 / file.quality.scale();
        match &mut whole {
            None => whole = Some((image, scale)),
            Some((lower, lower_scale)) => {
                // In two qualities, the better one says how large the picture is.
                if image.width() > lower.width() {
                    *lower = resize(lower, image.width(), image.height());
                    *lower_scale = scale;
                }
                let (width, height) = lower.dimensions();
                draw_over(lower, &resize(&image, width, height), 0, 0);
            }
        }
    }
    if !changed {
        return Ok(Part::unchanged());
    }
    let (number, blue) = match scene {
        SceneName::Background(number) => (number, BACKGROUND_BLUE),
        SceneName::Ground(number, _) => (number, GROUND_BLUE),
    };
    let picture = whole.and_then(|(image, scale)| Picture::new(&image, scale, 800, limits.scene));
    Ok(Part {
        scene: picture.map(|mut picture| {
            if is_gray(&picture.image) {
                color(&mut picture.image, blue);
            }
            (scene, SceneArt { number, picture })
        }),
        ..Part::default()
    })
}

/// True when hardly a pixel has a color of its own.
fn is_gray(image: &RgbaImage) -> bool {
    let colored = image
        .pixels()
        .filter(|pixel| {
            let [red, green, blue, alpha] = pixel.0;
            let (least, most) = (red.min(green).min(blue), red.max(green).max(blue));
            alpha > 32 && most - least > 24
        })
        .count();
    colored * 50 < image.pixels().len().max(1)
}

fn color(image: &mut RgbaImage, color: [u8; 3]) {
    for Rgba(pixel) in image.pixels_mut() {
        for (own, color) in pixel.iter_mut().zip(color) {
            *own = (u16::from(*own) * u16::from(color) / 255) as u8;
        }
    }
}

struct About {
    name: String,
    author: String,
    image: Option<RgbaImage>,
}

/// What the pack says about itself. A pack without a readable `pack.json` is named by its folder.
fn about(pack: &Path) -> About {
    let json = pack.join("pack.json");
    let too_large = fs::metadata(&json).is_ok_and(|meta| meta.len() > MAX_PACK_JSON_BYTES);
    let found = if too_large || (json.exists() && is_link(&json)) {
        None
    } else {
        read_pack_metadata(&pack.to_string_lossy()).ok()
    };
    let (metadata, image) = match found {
        Some(found) => (found.metadata, found.pack_png_path.map(PathBuf::from)),
        None => (None, None),
    };
    let (name, author) = metadata
        .map(|metadata| (clean_line(&metadata.name), clean_line(&metadata.author)))
        .unwrap_or_default();
    let folder = || {
        pack.file_name()
            .map(|name| clean_line(&name.to_string_lossy()))
            .unwrap_or_default()
    };
    About {
        name: if name.is_empty() { folder() } else { name },
        author,
        image: image
            .filter(|path| !is_link(path))
            .and_then(|path| open_image(&path).ok())
            .and_then(|image| Picture::new(&image, 1.0, PACK_IMAGE_SIDE, u32::MAX))
            .map(|picture| picture.image),
    }
}

#[cfg(test)]
mod unit {
    use super::*;

    #[test]
    fn a_mods_folder_is_told_by_its_name() {
        let of = |dir: &str| mod_folder(Path::new(dir));
        assert_eq!(of("geode.loader").as_deref(), Some("geode.loader"));
        assert_eq!(
            of("mods/cvolton.better-info/extra").as_deref(),
            Some("cvolton.better-info")
        );
        for other in ["", "icons", "v1.2", "pack 1.2b", "a b.c", "."] {
            assert_eq!(of(other), None, "{other}");
        }
    }

    #[test]
    fn the_best_file_is_the_sharpest_then_the_nearest() {
        let file = |quality, path: &str| ("a", quality, PathBuf::from(path), path.to_string());
        let pick = |files: Vec<(&'static str, Quality, PathBuf, String)>| {
            best_of(files).remove("a").map(|(_, path)| path)
        };
        let (sd, hd, uhd) = (Quality::Sd, Quality::Hd, Quality::Uhd);
        assert_eq!(
            pick(vec![
                file(hd, "a-hd.png"),
                file(uhd, "x/y/a-uhd.png"),
                file(sd, "a.png")
            ])
            .as_deref(),
            Some("x/y/a-uhd.png")
        );
        assert_eq!(
            pick(vec![
                file(uhd, "other/a-uhd.png"),
                file(uhd, "a-uhd.png"),
                file(uhd, "another/a-uhd.png")
            ])
            .as_deref(),
            Some("a-uhd.png")
        );
        assert_eq!(
            pick(vec![file(hd, "b/a-hd.png"), file(hd, "a/a-hd.png")]).as_deref(),
            Some("a/a-hd.png")
        );
    }

    #[test]
    fn all_menu_pieces_together_stay_in_their_share_of_the_memory() {
        for well_known in [0, 1, 99, 312, 3_000, MAX_MENU] {
            for others in [0, 1, 1_000, 5_999] {
                if well_known + others > MAX_MENU {
                    continue;
                }
                let (large, small) = menu_shares(well_known, others);
                let kept = well_known as u64 * u64::from(large) + others as u64 * u64::from(small);
                assert!(
                    kept <= u64::from(KEPT_MENU_PIXELS),
                    "{well_known} and {others}: {kept}"
                );
                assert!(large >= small && small >= LEAST_MENU_AREA);
            }
        }
        // A pack of a usual size loses nothing.
        assert_eq!(menu_shares(60, 200), (MOST_MENU_AREA, MOST_MENU_AREA));
    }

    #[test]
    fn a_gray_texture_gets_the_games_blue() {
        let mut gray = RgbaImage::from_fn(40, 40, |x, _| {
            let value = (x * 6) as u8;
            Rgba([value, value, value, 255])
        });
        assert!(is_gray(&gray));
        color(&mut gray, BACKGROUND_BLUE);
        assert!(!is_gray(&gray));
        assert_eq!(gray.get_pixel(30, 0).0, [28, 88, 180, 255]);
    }
}
