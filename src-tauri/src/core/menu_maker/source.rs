//! The sheets a menu starts from.
//!
//! A new project starts from the game's own art: the sheets in the `Resources` folder of the
//! Geometry Dash install the app found, or in a resources folder the user points at. A project
//! can instead start from a pack folder of the user's. Either way the sheets are only read: what
//! is generated goes to a new folder ([`super::generate`]).

use std::path::{Path, PathBuf};

use serde::Serialize;

use super::catalog::catalog;
use super::project::ProjectSource;
use super::Quality;
use crate::core::discovery::SheetCandidate;
use crate::core::errors::AppError;
use crate::core::game_files::{geometry_dash_required_error, GameFilesLayout};
use crate::core::safe_fs::parse_user_absolute_path;

/// One sheet of the source, at one quality.
#[derive(Debug, Clone)]
pub struct SourceSheet {
    pub candidate: SheetCandidate,
    /// The stem without a quality suffix, such as `GJ_GameSheet03`.
    pub base: String,
    pub quality: Quality,
    /// Pixels of the sheet, for scheduling. 0 when the PNG's header cannot be read.
    pub pixels: u64,
}

/// The folder the project's source sheets are in.
pub fn source_dir(
    source: &ProjectSource,
    layout: Option<&GameFilesLayout>,
) -> Result<PathBuf, AppError> {
    let dir = match source {
        ProjectSource::GameInstall {
            resources_dir: Some(dir),
        } => parse_user_absolute_path(dir)?,
        ProjectSource::GameInstall {
            resources_dir: None,
        } => match layout {
            Some(layout) if layout.geometry_dash_found() => layout.resources.clone(),
            _ => return Err(geometry_dash_required_error()),
        },
        ProjectSource::Folder { path } => parse_user_absolute_path(path)?,
    };
    if !dir.is_dir() {
        return Err(AppError::InvalidPath(
            "the folder with the menu's sheets does not exist",
        ));
    }
    Ok(dir)
}

/// The game's own resources folder, when the app knows one. A pack that ships a sheet's PNG
/// without its plist is read with the game's plist.
pub fn vanilla_dir(layout: Option<&GameFilesLayout>) -> Option<PathBuf> {
    layout
        .filter(|layout| layout.geometry_dash_found())
        .map(|layout| layout.resources.clone())
}

fn png_pixels(path: &Path) -> u64 {
    image::image_dimensions(path).map_or(0, |(width, height)| u64::from(width) * u64::from(height))
}

/// The catalog's sheets that `dir` has, at the qualities asked for. An empty `qualities` is every
/// quality.
pub fn discover_source(
    dir: &Path,
    vanilla: Option<&Path>,
    qualities: &[Quality],
) -> Vec<SourceSheet> {
    let wanted = |quality: Quality| qualities.is_empty() || qualities.contains(&quality);
    let mut sheets = Vec::new();
    for base in catalog().sheets() {
        for quality in Quality::ALL.into_iter().filter(|quality| wanted(*quality)) {
            let stem = format!("{base}{}", quality.suffix());
            let png_path = dir.join(format!("{stem}.png"));
            if !png_path.is_file() {
                continue;
            }
            let plist_name = format!("{stem}.plist");
            let own = dir.join(&plist_name);
            let plist_path = if own.is_file() {
                own
            } else {
                match vanilla.map(|vanilla| vanilla.join(&plist_name)) {
                    Some(game) if game.is_file() => game,
                    _ => continue,
                }
            };
            sheets.push(SourceSheet {
                pixels: png_pixels(&png_path),
                candidate: SheetCandidate {
                    stem,
                    relative_dir: PathBuf::new(),
                    plist_path,
                    png_path,
                },
                base: base.to_string(),
                quality,
            });
        }
    }
    sheets
}

/// What the screen is told about a source.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    pub dir: String,
    pub sheets: Vec<SourceSheetInfo>,
    /// The qualities that have at least one sheet.
    pub qualities: Vec<Quality>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSheetInfo {
    pub base: String,
    pub quality: Quality,
    pub stem: String,
    /// How many sprites of the catalog the sheet is expected to hold.
    pub catalog_sprites: usize,
}

pub fn describe_source(dir: &Path, vanilla: Option<&Path>) -> SourceInfo {
    let catalog = catalog();
    let sheets: Vec<SourceSheetInfo> = discover_source(dir, vanilla, &[])
        .into_iter()
        .map(|sheet| SourceSheetInfo {
            catalog_sprites: catalog
                .sprites
                .iter()
                .filter(|sprite| sprite.sheet == sheet.base)
                .count(),
            stem: sheet.candidate.stem,
            base: sheet.base,
            quality: sheet.quality,
        })
        .collect();
    let qualities = Quality::ALL
        .into_iter()
        .filter(|quality| sheets.iter().any(|sheet| sheet.quality == *quality))
        .collect();
    SourceInfo {
        dir: dir.to_string_lossy().to_string(),
        sheets,
        qualities,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::menu_maker::test_support::{write_sheet, SheetFrame, TempDir};

    #[test]
    fn the_catalogs_sheets_are_found_at_the_qualities_asked_for() {
        let dir = TempDir::new("source-discover");
        let frame = || [SheetFrame::new("GJ_infoBtn_001.png", (46, 48), 2, 9)];
        write_sheet(dir.path(), "GJ_GameSheet03", &frame());
        write_sheet(dir.path(), "GJ_GameSheet03-hd", &frame());
        write_sheet(dir.path(), "GJ_GameSheet04-uhd", &frame());
        // Not a sheet with menu buttons.
        write_sheet(dir.path(), "FireSheet_01-uhd", &frame());

        let stems = |qualities: &[Quality]| -> Vec<String> {
            discover_source(dir.path(), None, qualities)
                .into_iter()
                .map(|sheet| sheet.candidate.stem)
                .collect()
        };
        let mut all = stems(&[]);
        all.sort();
        assert_eq!(
            all,
            ["GJ_GameSheet03", "GJ_GameSheet03-hd", "GJ_GameSheet04-uhd"]
        );
        assert_eq!(stems(&[Quality::Hd]), ["GJ_GameSheet03-hd"]);
        let found = discover_source(dir.path(), None, &[Quality::Sd]);
        assert_eq!(
            (found[0].base.as_str(), found[0].quality),
            ("GJ_GameSheet03", Quality::Sd)
        );
        assert!(found[0].pixels > 0);

        let info = describe_source(dir.path(), None);
        assert_eq!(info.qualities, Quality::ALL);
        assert_eq!(info.sheets.len(), 3);
        let sheet03 = info
            .sheets
            .iter()
            .find(|sheet| sheet.stem == "GJ_GameSheet03-hd")
            .expect("sheet");
        assert!(sheet03.catalog_sprites > 300, "{}", sheet03.catalog_sprites);
    }

    #[test]
    fn a_pack_with_a_sheets_picture_alone_is_read_with_the_games_plist() {
        let pack = TempDir::new("source-pack");
        let game = TempDir::new("source-game");
        let frame = || [SheetFrame::new("GJ_infoBtn_001.png", (184, 190), 2, 9)];
        write_sheet(pack.path(), "GJ_GameSheet03-uhd", &frame());
        std::fs::remove_file(pack.path().join("GJ_GameSheet03-uhd.plist")).unwrap();
        // Without the game's plist the sheet cannot be read.
        assert!(discover_source(pack.path(), None, &[]).is_empty());
        write_sheet(game.path(), "GJ_GameSheet03-uhd", &frame());
        let found = discover_source(pack.path(), Some(game.path()), &[]);
        assert_eq!(found.len(), 1);
        assert_eq!(
            found[0].candidate.png_path,
            pack.path().join("GJ_GameSheet03-uhd.png")
        );
        assert_eq!(
            found[0].candidate.plist_path,
            game.path().join("GJ_GameSheet03-uhd.plist")
        );
    }

    #[test]
    fn the_source_folder_is_the_one_the_project_names_or_the_game_install() {
        let dir = TempDir::new("source-dir");
        let path = dir.path().to_string_lossy().to_string();
        let named = ProjectSource::GameInstall {
            resources_dir: Some(path.clone()),
        };
        assert_eq!(source_dir(&named, None).expect("dir"), dir.path());
        let folder = ProjectSource::Folder { path: path.clone() };
        assert_eq!(source_dir(&folder, None).expect("dir"), dir.path());
        // No folder named and no game found.
        assert!(source_dir(&ProjectSource::default(), None).is_err());
        // A folder that is not there, and a path that is not absolute.
        let gone = ProjectSource::Folder {
            path: format!("{path}/gone"),
        };
        assert!(source_dir(&gone, None).is_err());
        let relative = ProjectSource::Folder {
            path: "packs/mine".to_string(),
        };
        assert!(source_dir(&relative, None).is_err());
        assert_eq!(vanilla_dir(None), None);
    }
}
