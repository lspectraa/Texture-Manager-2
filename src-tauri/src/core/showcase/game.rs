//! The game's own art on this computer, to tell what a pack changes.
//!
//! TM2 ships none of it. What is compared is the user's own install, where the rest of the app
//! finds it. Without one nothing can be compared, and the UI says that everything is shown.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use rayon::prelude::*;

use super::names::icon_frame;
use crate::core::discovery::{has_extension, SheetCandidate};
use crate::core::game_files::GameFilesLayout;
use crate::core::menu_maker::Quality;
use crate::core::menu_recolor::frame_names_in_plist;
use crate::core::safe_fs::is_safe_path_segment;

/// Plists come from packs, and the game's own folder is one that anybody can write to.
const MAX_PLIST_BYTES: u64 = 32 * 1024 * 1024;

/// The names of the frames in a sheet's plist, none for a plist of something else. `None` when it
/// cannot be read or is too large.
pub fn sheet_names(plist: &Path) -> Option<Vec<String>> {
    if fs::metadata(plist).ok()?.len() > MAX_PLIST_BYTES {
        return None;
    }
    frame_names_in_plist(plist)
        .ok()
        .map(Option::unwrap_or_default)
}

/// Where the game has a sprite or a file of the pack.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Found<T> {
    At(T),
    /// The game has no such thing, so it never draws it.
    Missing,
    /// There is nothing to compare with: no install, or not this mod or quality.
    Unknown,
}

/// The files of one folder, by their lowercase name.
#[derive(Default)]
struct Folder {
    /// Places in [`Game::sheets`], by stem.
    sheets: BTreeMap<String, usize>,
    files: HashMap<String, PathBuf>,
}

struct GameSheet {
    candidate: SheetCandidate,
    quality: Quality,
    names: OnceLock<HashSet<String>>,
}

pub struct Game {
    sheets: Vec<GameSheet>,
    /// `Resources`.
    root: Folder,
    /// `Resources/icons`.
    icons: Folder,
    mods: HashMap<String, Folder>,
    /// The sheets of the root by frame name, for each quality.
    by_name: [OnceLock<HashMap<String, usize>>; 3],
}

impl Game {
    /// Lists the install, and the art of the mods the pack changes. `None` when there is no
    /// install with textures in it.
    pub fn open(layout: &GameFilesLayout, mods: &BTreeSet<String>) -> Option<Self> {
        if !layout.geometry_dash_found() {
            return None;
        }
        let mut sheets = Vec::new();
        let root = list(std::slice::from_ref(&layout.resources), &mut sheets);
        if root.sheets.is_empty() {
            return None;
        }
        let icons = list(&[layout.resources.join("icons")], &mut sheets);
        let mods = mods
            .iter()
            .filter(|id| is_safe_path_segment(id))
            .map(|id| {
                let folders = [
                    layout.geode_resources.join(id),
                    layout.geode_unzipped.join(id).join("resources").join(id),
                ];
                (id.clone(), list(&folders, &mut sheets))
            })
            .collect();
        Some(Self {
            sheets,
            root,
            icons,
            mods,
            by_name: Default::default(),
        })
    }

    pub fn sheet(&self, at: usize) -> &SheetCandidate {
        &self.sheets[at].candidate
    }

    /// The sheet of this name, whatever folder the game keeps it in. Its plist describes a pack's
    /// image that comes without one.
    pub fn sheet_named(&self, stem: &str, of_mod: Option<&str>) -> Option<usize> {
        let stem = stem.to_lowercase();
        match of_mod {
            Some(id) => self.mods.get(id)?.sheets.get(&stem),
            None => self
                .root
                .sheets
                .get(&stem)
                .or_else(|| self.icons.sheets.get(&stem)),
        }
        .copied()
    }

    /// Reads the names in several sheets at once. They are read when needed otherwise. `after` is
    /// called for each sheet, from several threads. Ends with the error of `running`, which is
    /// asked before each plist that is read.
    pub fn read_names<E: Send>(
        &self,
        sheets: &[usize],
        running: &(impl Fn() -> Result<(), E> + Sync),
        after: impl Fn() + Sync,
    ) -> Result<(), E> {
        sheets.par_iter().try_for_each(|at| {
            self.names(*at, running)?;
            after();
            Ok(())
        })
    }

    fn names<E>(
        &self,
        at: usize,
        running: &impl Fn() -> Result<(), E>,
    ) -> Result<&HashSet<String>, E> {
        let sheet = &self.sheets[at];
        if let Some(names) = sheet.names.get() {
            return Ok(names);
        }
        running()?;
        Ok(sheet.names.get_or_init(|| {
            sheet_names(&sheet.candidate.plist_path)
                .unwrap_or_default()
                .into_iter()
                .collect()
        }))
    }

    fn by_name<E: Send>(
        &self,
        quality: Quality,
        running: &(impl Fn() -> Result<(), E> + Sync),
    ) -> Result<&HashMap<String, usize>, E> {
        let cell = &self.by_name[quality as usize];
        if let Some(index) = cell.get() {
            return Ok(index);
        }
        let of_quality: Vec<usize> = self
            .root
            .sheets
            .values()
            .copied()
            .filter(|at| self.sheets[*at].quality == quality)
            .collect();
        self.read_names(&of_quality, running, || ())?;
        let mut index = HashMap::new();
        for at in of_quality {
            for name in self.names(at, running)? {
                index.entry(name.clone()).or_insert(at);
            }
        }
        Ok(cell.get_or_init(|| index))
    }

    /// The sheet the game has the sprite `name` in, for a pack's sheet `stem`: the one of the same
    /// name, else the icon's own, else any. A pack made for an older version of the game has
    /// sprites in sheets they have since left. This can read many plists, so `running` can end it.
    pub fn find_sprite<E: Send>(
        &self,
        name: &str,
        stem: &str,
        of_mod: Option<&str>,
        running: &(impl Fn() -> Result<(), E> + Sync),
    ) -> Result<Found<usize>, E> {
        let quality = Quality::of_stem(&stem.to_lowercase()).1;
        let has = |at: usize| Ok(self.names(at, running)?.contains(name));
        if let Some(at) = self.sheet_named(stem, of_mod) {
            if has(at)? {
                return Ok(Found::At(at));
            }
        }
        if let Some(id) = of_mod {
            let Some(folder) = self.mods.get(id) else {
                return Ok(Found::Unknown);
            };
            let mut found = Found::Unknown;
            for at in folder.sheets.values().copied() {
                if self.sheets[at].quality == quality {
                    if has(at)? {
                        return Ok(Found::At(at));
                    }
                    found = Found::Missing;
                }
            }
            return Ok(found);
        }
        if let Some(frame) = icon_frame(name) {
            let own = format!("{}{}", frame.icon.sheet_base(), quality.suffix());
            if let Some(at) = self.sheet_named(&own, None) {
                if has(at)? {
                    return Ok(Found::At(at));
                }
            }
        }
        let index = self.by_name(quality, running)?;
        Ok(match index.get(name) {
            Some(at) => Found::At(*at),
            None if index.is_empty() => Found::Unknown,
            None => Found::Missing,
        })
    }

    /// The game's file of the same name.
    pub fn find_file(&self, file_name: &str, of_mod: Option<&str>) -> Found<PathBuf> {
        let folder = match of_mod {
            None => &self.root,
            Some(id) => match self.mods.get(id) {
                Some(folder) if !folder.files.is_empty() => folder,
                _ => return Found::Unknown,
            },
        };
        match folder.files.get(&file_name.to_lowercase()) {
            Some(path) => Found::At(path.clone()),
            None => Found::Missing,
        }
    }

    /// The game's image of the same name, else the same image in its best other quality. A pack
    /// can have an image in a quality that this install does not.
    pub fn find_image(&self, file_name: &str, of_mod: Option<&str>) -> Found<PathBuf> {
        let name = file_name.to_lowercase();
        let base = Quality::of_stem(name.trim_end_matches(".png")).0;
        let others = Quality::ALL.into_iter().rev().map(Quality::suffix);
        std::iter::once(name.clone())
            .chain(others.map(|suffix| format!("{base}{suffix}.png")))
            .map(|name| self.find_file(&name, of_mod))
            .find(|found| *found != Found::Missing)
            .unwrap_or(Found::Missing)
    }
}

/// The sheets and files right in `folders`. The first folder that has a name keeps it.
fn list(folders: &[PathBuf], sheets: &mut Vec<GameSheet>) -> Folder {
    let mut out = Folder::default();
    for folder in folders {
        let mut files: Vec<PathBuf> = fs::read_dir(folder)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| {
                ["png", "plist", "fnt"]
                    .iter()
                    .any(|wanted| has_extension(path, wanted))
            })
            .collect();
        files.sort();
        for path in files {
            if let Some(name) = lowercase_name(&path) {
                out.files.entry(name).or_insert(path);
            }
        }
    }
    let mut plists: Vec<(&String, &PathBuf)> = out
        .files
        .iter()
        .filter(|(name, _)| name.ends_with(".plist"))
        .collect();
    plists.sort();
    for (name, plist_path) in plists {
        let lower = name.trim_end_matches(".plist");
        let Some(png_path) = out.files.get(&format!("{lower}.png")) else {
            continue;
        };
        let stem = plist_path
            .file_stem()
            .map(|stem| stem.to_string_lossy().into_owned())
            .unwrap_or_default();
        out.sheets.insert(lower.to_string(), sheets.len());
        sheets.push(GameSheet {
            quality: Quality::of_stem(lower).1,
            candidate: SheetCandidate {
                stem,
                relative_dir: PathBuf::new(),
                plist_path: plist_path.clone(),
                png_path: png_path.clone(),
            },
            names: OnceLock::new(),
        });
    }
    out
}

fn lowercase_name(path: &Path) -> Option<String> {
    Some(path.file_name()?.to_str()?.to_lowercase())
}

#[cfg(test)]
mod unit {
    use std::convert::Infallible;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;
    use crate::core::pack_test_support::{write_sheet, TestLibrary};

    fn find(game: &Game, name: &str, stem: &str, of_mod: Option<&str>) -> Found<usize> {
        match game.find_sprite(name, stem, of_mod, &|| Ok::<_, Infallible>(())) {
            Ok(found) => found,
            Err(never) => match never {},
        }
    }

    fn stem_of(game: &Game, found: Found<usize>) -> String {
        match found {
            Found::At(at) => game.sheet(at).stem.clone(),
            other => format!("{other:?}"),
        }
    }

    #[test]
    fn a_sprite_is_looked_for_in_its_sheet_then_everywhere() {
        let library = TestLibrary::new("showcase-game");
        let resources = &library.layout.resources;
        write_sheet(resources, "GJ_GameSheet03-uhd", &["GJ_playBtn_001.png"]);
        write_sheet(resources, "GJ_GameSheet04-uhd", &["GJ_newBtn_001.png"]);
        write_sheet(resources, "GJ_GameSheet03-hd", &["GJ_playBtn_001.png"]);
        write_sheet(
            &resources.join("icons"),
            "player_01-uhd",
            &["player_01_001.png"],
        );
        let mods = BTreeSet::from(["geode.loader".to_string(), "some.mod".to_string()]);
        write_sheet(
            &library.layout.geode_resources.join("geode.loader"),
            "BlankSheet-uhd",
            &["geode.loader/blank.png"],
        );
        let game = Game::open(&library.layout, &mods).expect("game");
        let find_stem = |name: &str, stem: &str, of_mod: Option<&str>| {
            stem_of(&game, find(&game, name, stem, of_mod))
        };
        assert_eq!(
            find_stem("GJ_playBtn_001.png", "gj_gamesheet03-uhd", None),
            "GJ_GameSheet03-uhd"
        );
        // In another sheet of the game than in the pack.
        assert_eq!(
            find_stem("GJ_newBtn_001.png", "GJ_GameSheet03-uhd", None),
            "GJ_GameSheet04-uhd"
        );
        assert_eq!(
            find_stem("player_01_001.png", "GJ_GameSheet02-uhd", None),
            "player_01-uhd"
        );
        // Not in this quality, not in the game at all, and no sheet of the quality.
        assert_eq!(
            find_stem("GJ_newBtn_001.png", "GJ_GameSheet04-hd", None),
            "Missing"
        );
        assert_eq!(
            find_stem("GJ_old_001.png", "GJ_GameSheet03-uhd", None),
            "Missing"
        );
        assert_eq!(
            find_stem("GJ_newBtn_001.png", "GJ_GameSheet04", None),
            "Unknown"
        );
        // A mod that is installed, and one that is not.
        assert_eq!(
            find_stem(
                "geode.loader/blank.png",
                "BlankSheet-uhd",
                Some("geode.loader")
            ),
            "BlankSheet-uhd"
        );
        assert_eq!(
            find_stem(
                "geode.loader/gone.png",
                "BlankSheet-uhd",
                Some("geode.loader")
            ),
            "Missing"
        );
        assert_eq!(
            find_stem("some.mod/a.png", "Sheet-uhd", Some("some.mod")),
            "Unknown"
        );
        assert!(matches!(
            game.find_file("gj_gamesheet03-UHD.png", None),
            Found::At(_)
        ));
        assert_eq!(game.find_file("game_bg_01_001.png", None), Found::Missing);
        assert_eq!(game.find_file("a.png", Some("some.mod")), Found::Unknown);
    }

    #[test]
    fn looking_through_every_sheet_can_be_stopped() {
        let library = TestLibrary::new("showcase-game-stop");
        let resources = &library.layout.resources;
        for number in 1..=6 {
            let frame = format!("GJ_{number}Btn_001.png");
            write_sheet(
                resources,
                &format!("GJ_GameSheet{number:02}-uhd"),
                &[frame.as_str()],
            );
        }
        let game = Game::open(&library.layout, &BTreeSet::new()).expect("game");
        let was_read = || {
            let sheets = game.sheets.iter();
            sheets.filter(|sheet| sheet.names.get().is_some()).count()
        };
        // One plist for the sheet of the same name, two of the search for any other, then a stop.
        for (allowed, read) in [(0, 0), (1, 1), (2, 3)] {
            let asked = AtomicUsize::new(0);
            let stopped = game.find_sprite("GJ_6Btn_001.png", "GJ_GameSheet01-uhd", None, &|| {
                if asked.fetch_add(1, Ordering::SeqCst) < allowed {
                    Ok(())
                } else {
                    Err("stopped")
                }
            });
            assert_eq!(stopped, Err("stopped"), "{allowed}");
            assert_eq!(was_read(), read, "{allowed}");
        }
        // What was read until then is no answer to anything.
        let found = find(&game, "GJ_6Btn_001.png", "GJ_GameSheet01-uhd", None);
        assert_eq!(stem_of(&game, found), "GJ_GameSheet06-uhd");
        assert_eq!(was_read(), 6);
    }

    #[test]
    fn an_image_is_found_in_another_quality() {
        let library = TestLibrary::new("showcase-qualities");
        let resources = &library.layout.resources;
        write_sheet(resources, "GJ_GameSheet03-uhd", &["a.png"]);
        for name in ["game_bg_01_001.png", "game_bg_01_001-hd.png"] {
            fs::write(resources.join(name), b"").expect("image");
        }
        let game = Game::open(&library.layout, &BTreeSet::new()).expect("game");
        for (asked, expected) in [
            ("game_bg_01_001.png", "game_bg_01_001.png"),
            ("game_bg_01_001-hd.png", "game_bg_01_001-hd.png"),
            ("Game_BG_01_001-uhd.png", "game_bg_01_001-hd.png"),
        ] {
            let found = game.find_image(asked, None);
            assert_eq!(found, Found::At(resources.join(expected)), "{asked}");
        }
        assert_eq!(game.find_image("game_bg_02_001.png", None), Found::Missing);
        assert_eq!(game.find_image("a.png", Some("some.mod")), Found::Unknown);
    }

    #[test]
    fn a_plist_of_the_game_that_is_too_large_is_not_read() {
        let library = TestLibrary::new("showcase-large-plist");
        let resources = &library.layout.resources;
        write_sheet(resources, "GJ_GameSheet03-uhd", &["a.png"]);
        let found = || {
            let game = Game::open(&library.layout, &BTreeSet::new()).expect("game");
            find(&game, "a.png", "GJ_GameSheet03-uhd", None)
        };
        assert!(matches!(found(), Found::At(_)));
        // Still a plist that can be read: there is only space after its end.
        let plist = resources.join("GJ_GameSheet03-uhd.plist");
        let mut text = fs::read(&plist).expect("plist");
        text.resize(MAX_PLIST_BYTES as usize, b' ');
        fs::write(&plist, &text).expect("plist");
        assert!(matches!(found(), Found::At(_)));
        text.push(b' ');
        fs::write(&plist, &text).expect("plist");
        assert_eq!(found(), Found::Unknown);
    }

    #[test]
    fn a_folder_without_sheets_is_not_an_install() {
        let library = TestLibrary::new("showcase-no-game");
        assert!(Game::open(&library.layout, &BTreeSet::new()).is_none());
        let mut layout = library.layout.clone();
        layout.geometry_dash_dir = library.base().join("nowhere");
        write_sheet(&layout.resources, "GJ_GameSheet03-uhd", &["a.png"]);
        assert!(Game::open(&layout, &BTreeSet::new()).is_none());
    }
}
