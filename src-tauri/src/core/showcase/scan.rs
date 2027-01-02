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
use super::game::{Found, Game};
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
use crate::core::menu_recolor::{frame_names_in_plist, open_loose_png};
use crate::core::pack_installer::read_pack_metadata;
use crate::core::pack_tree::{is_link, slash_path};
use crate::core::splitter::OpenSheet;
use crate::core::work_windows::{atlas_pixels, weighted_windows, SHEET_BATCH_MAX_PIXELS};

/// A folder with more entries is not a pack.
const MAX_ENTRIES: usize = 60_000;
const MAX_DEPTH: usize = 24;
/// The game's largest sheet is 4096 x 4096. One four times that still opens.
const MAX_SHEET_PIXELS: u64 = 8192 * 8192;
const MAX_PLIST_BYTES: u64 = 32 * 1024 * 1024;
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
const PACK_IMAGE_SIDE: u32 = 512;
/// Names of files that could not be read, for the UI.
const MAX_UNREADABLE: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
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
    let (plan, game) = plan(pack, files, layout)?;
    let total = plan.jobs.len();
    on_progress(ScanProgress { done: 0, total });

    let weights: Vec<u64> = plan.jobs.iter().map(Job::weight).collect();
    let done = AtomicUsize::new(0);
    let mut parts = Vec::with_capacity(total);
    for window in weighted_windows(&weights, SHEET_BATCH_MAX_PIXELS) {
        let read: Vec<Result<Part, AppError>> = plan.jobs[window]
            .par_iter()
            .map(|job| {
                if cancelled() {
                    return Err(AppError::Cancelled);
                }
                let part = job.read(game.as_ref(), &plan.limits);
                let done = done.fetch_add(1, Ordering::Relaxed) + 1;
                on_progress(ScanProgress { done, total });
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

/// Every regular file below `root`, sorted. Links are not followed.
fn list_files(
    root: &Path,
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<Vec<PathBuf>, AppError> {
    let mut files = Vec::new();
    let mut folders = vec![(root.to_path_buf(), 0)];
    let mut entries = 0;
    while let Some((folder, depth)) = folders.pop() {
        if cancelled() {
            return Err(AppError::Cancelled);
        }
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
    scene: u32,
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
    let named: Vec<NamedSheet> = sheets
        .into_values()
        .collect::<Vec<_>>()
        .into_par_iter()
        .map(|(quality, (sheet, of_mod))| {
            let small =
                fs::metadata(&sheet.plist_path).is_ok_and(|meta| meta.len() <= MAX_PLIST_BYTES);
            let names = if small {
                // A plist without frames is not a sheet.
                frame_names_in_plist(&sheet.plist_path)
                    .ok()
                    .map(Option::unwrap_or_default)
            } else {
                None
            };
            (sheet, quality, of_mod, names)
        })
        .collect();

    // Most frames are in the game's sheet of the same name. Those are read at once, and any
    // other when a frame asks for it.
    if let Some(game) = &game {
        let same: Vec<usize> = named
            .iter()
            .filter_map(|(sheet, _, of_mod, _)| game.sheet_named(&sheet.stem, of_mod.as_deref()))
            .collect();
        game.read_names(&same);
    }

    let mut jobs = Vec::new();
    let mut seen_icons: HashSet<IconId> = HashSet::new();
    let mut seen_menu: HashSet<String> = HashSet::new();
    for (sheet, quality, of_mod, names) in named {
        let name = slash_path(&relative(&sheet.png_path));
        let Some(names) = names else {
            unreadable.push(slash_path(&relative(&sheet.plist_path)));
            continue;
        };
        let locate = |frame: &str| match &game {
            Some(game) => game.find_sprite(frame, &sheet.stem, of_mod.as_deref()),
            None => Found::Unknown,
        };
        let mut icons: BTreeMap<IconId, Vec<FrameJob<IconFrame>>> = BTreeMap::new();
        let mut menu = Vec::new();
        for frame in names {
            if let Some(icon) = icon_frame(&frame).filter(|icon| is_drawn(icon) && of_mod.is_none())
            {
                icons.entry(icon.icon).or_default().push(FrameJob {
                    game: locate(&frame),
                    name: frame,
                    what: icon,
                });
            } else if let Some(place) = menu_place(&frame, Some(&sheet.stem), of_mod.is_some()) {
                let key = match &of_mod {
                    Some(id) if !frame.contains('/') => format!("{id}/{frame}"),
                    _ => frame.clone(),
                };
                let game = locate(&frame);
                if game == Found::Missing
                    || seen_menu.len() >= MAX_MENU
                    || !seen_menu.insert(key.to_lowercase())
                {
                    continue;
                }
                menu.push(FrameJob {
                    name: frame,
                    what: place,
                    game,
                });
            }
        }
        let icons: Vec<_> = icons
            .into_iter()
            .filter(|(id, _)| seen_icons.len() < MAX_ICONS && seen_icons.insert(*id))
            .collect();
        if icons.is_empty() && menu.is_empty() {
            continue;
        }
        if atlas_pixels(&sheet.png_path) > MAX_SHEET_PIXELS {
            unreadable.push(name);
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
        (Some(game), Some(name)) => game.find_file(&name.to_string_lossy(), of_mod),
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
    let mut loose_menu = 0;
    for ((of_mod, base), (quality, (path, place, _))) in menu_images {
        let game = locate_file(&path, of_mod.as_deref());
        if game == Found::Missing || loose_menu >= MAX_MENU {
            continue;
        }
        loose_menu += 1;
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
    let mut scenes: BTreeMap<SceneName, Vec<ImageFile>> = BTreeMap::new();
    for (scene, (quality, path)) in best_of(scene_images) {
        let game = locate_file(&path, None);
        if game == Found::Missing {
            continue;
        }
        // Both layers of a ground are one piece. They come in order: the first is the lower one.
        let piece = match scene {
            SceneName::Ground(number, _) => SceneName::Ground(number, false),
            background => background,
        };
        scenes.entry(piece).or_default().push(ImageFile {
            path,
            quality,
            game,
        });
    }
    let scene_count = scenes.len().min(MAX_SCENES);
    for (scene, files) in scenes.into_iter().take(MAX_SCENES) {
        jobs.push(Job::Scene {
            name: files
                .first()
                .map(|file| slash_path(&relative(&file.path)))
                .unwrap_or_default(),
            scene,
            files,
        });
    }
    jobs.extend(font_jobs(&listing, game.as_ref(), &relative));

    let share = |kept: u32, count: usize, least: u32, most: u32| {
        (kept / count.max(1) as u32).clamp(least * least, most * most)
    };
    let limits = Limits {
        icon: share(KEPT_ICON_PIXELS, seen_icons.len(), 48, 256),
        menu: share(KEPT_MENU_PIXELS, seen_menu.len() + loose_menu, 64, 320),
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

/// The pack's three fonts. One that comes as a picture alone is read with the game's `.fnt`.
fn font_jobs(
    listing: &FileListing,
    game: Option<&Game>,
    relative: &dyn Fn(&Path) -> PathBuf,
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
                    let page = FntFile::read(fnt).ok()?.page_beside(fnt)?;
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
                if same_file(&image, &file.game) {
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

fn same_file(image: &RgbaImage, game: &Found<PathBuf>) -> bool {
    match game {
        Found::At(path) => open_image(path).is_ok_and(|game| same_picture(image, &game)),
        _ => false,
    }
}

fn menu_picture(
    image: &RgbaImage,
    quality: Quality,
    place: &MenuPlace,
    limits: &Limits,
) -> Option<Picture> {
    let area = if place.rank < WELL_KNOWN_RANK {
        limits.menu.max(320 * 320)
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
        let image = open_image(&file.path)?;
        changed = changed || !same_file(&image, &file.game);
        let scale = 1.0 / file.quality.scale();
        match &mut whole {
            None => whole = Some((image, scale)),
            Some((lower, _)) => {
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
