//! The buttons of Geode and of Geode mods.
//!
//! Geode ships blank button bases in `geode.loader/BlankSheet` (circles, tabs, editor and account
//! squares, a cross, a category card), which is what Create Geode Buttons replaces, and its mods
//! ship sheets of their own. Menu Maker finds those sheets the same way and treats every frame
//! as a button: it goes through the same layers as a button of the game, with the family
//! `geode` and a kind per base type, so one template set can cover the menu and the mods.
//!
//! The blank bases are drawn as a template alone by default, as the game's own blank buttons
//! are. Every other frame of a mod is kept unless the user opts it in.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use plist::Value;
use serde::Serialize;

use super::catalog::{ButtonMode, ButtonState, Contents, Shape};
use super::resolver::ButtonInfo;
use super::Quality;
use crate::core::discovery::{discover_sheet_pairs, SheetCandidate};
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::geode_buttons::frame_base_type;
use crate::core::plist::frame_canvas_size;

pub const GEODE_FAMILY: &str = "geode";
pub const GEODE_OTHER_KIND: &str = "geode.other";
/// Sheets of mods a scan reads at most: a user can have hundreds of mods installed.
const MAX_GEODE_SHEETS: usize = 2_000;

/// A kind of Geode button, as the screen lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeodeKind {
    pub id: &'static str,
    pub name: &'static str,
    pub shape: Shape,
    pub default_mode: ButtonMode,
}

/// The kinds Geode's blank bases fall into, by the base types Create Geode Buttons knows.
pub const GEODE_KINDS: [(&str, GeodeKind); 9] = [
    (
        "circle",
        GeodeKind {
            id: "geode.circle",
            name: "Geode circle",
            shape: Shape::Circle,
            default_mode: ButtonMode::BaseOnly,
        },
    ),
    (
        "tabs",
        GeodeKind {
            id: "geode.tab",
            name: "Geode tab",
            shape: Shape::Tab,
            default_mode: ButtonMode::BaseOnly,
        },
    ),
    (
        "editorBase",
        GeodeKind {
            id: "geode.editor",
            name: "Geode editor button",
            shape: Shape::RoundedSquare,
            default_mode: ButtonMode::BaseOnly,
        },
    ),
    (
        "accountBase",
        GeodeKind {
            id: "geode.account",
            name: "Geode account button",
            shape: Shape::RoundedSquare,
            default_mode: ButtonMode::BaseOnly,
        },
    ),
    (
        "iconSelect",
        GeodeKind {
            id: "geode.iconSelect",
            name: "Geode icon select button",
            shape: Shape::RoundedSquare,
            default_mode: ButtonMode::BaseOnly,
        },
    ),
    (
        "leaderboard",
        GeodeKind {
            id: "geode.leaderboard",
            name: "Geode leaderboard button",
            shape: Shape::RoundedSquare,
            default_mode: ButtonMode::BaseOnly,
        },
    ),
    (
        "cross",
        GeodeKind {
            id: "geode.cross",
            name: "Geode cross",
            shape: Shape::Cross,
            default_mode: ButtonMode::BaseOnly,
        },
    ),
    (
        "category",
        GeodeKind {
            id: "geode.category",
            name: "Geode category card",
            shape: Shape::Card,
            default_mode: ButtonMode::BaseOnly,
        },
    ),
    (
        "",
        GeodeKind {
            id: GEODE_OTHER_KIND,
            name: "Other mod sprite",
            shape: Shape::None,
            default_mode: ButtonMode::KeepOriginal,
        },
    ),
];

fn kind_of(frame_name: &str) -> &'static GeodeKind {
    let base_type = frame_base_type(frame_name).unwrap_or("");
    GEODE_KINDS
        .iter()
        .find(|(known, _)| *known == base_type)
        .map_or(&GEODE_KINDS[GEODE_KINDS.len() - 1].1, |(_, kind)| kind)
}

/// The state a Geode base shows, from the last word of its name: tabs and icon select buttons come as
/// `Selected` and `Unselected`.
fn state_of(frame_name: &str) -> ButtonState {
    let last = frame_name
        .trim_end_matches(".png")
        .rsplit('_')
        .next()
        .unwrap_or_default();
    if last.starts_with("Unselected") {
        ButtonState::Off
    } else if last == "Selected" {
        ButtonState::On
    } else {
        ButtonState::Normal
    }
}

/// What the resolver needs to know about a frame of a mod's sheet.
pub fn geode_button(frame_name: &str) -> ButtonInfo {
    let kind = kind_of(frame_name);
    let is_base = kind.id != GEODE_OTHER_KIND;
    ButtonInfo {
        name: frame_name.to_string(),
        kind: kind.id.to_string(),
        family: GEODE_FAMILY.to_string(),
        shape: kind.shape,
        // A blank base has nothing on it; any other sprite is a drawing of the mod's.
        contents: if is_base {
            Contents::None
        } else {
            Contents::Art
        },
        state: state_of(frame_name),
        default_mode: kind.default_mode,
        enabled_in_v1: true,
        not_in_v1_reason: None,
        brand: false,
        label: None,
        no_symbol: false,
        cataloged: false,
    }
}

/// A frame of a mod's sheet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeodeFrame {
    pub button: ButtonInfo,
    /// The canvas in this sheet, in pixels.
    pub size: [u32; 2],
}

/// A sheet of Geode or of a mod.
#[derive(Debug, Clone)]
pub struct GeodeSheet {
    pub candidate: SheetCandidate,
    /// The mod the sheet belongs to, from its frame names: `geode.loader`.
    pub mod_id: String,
    pub base: String,
    pub quality: Quality,
    pub frames: Vec<GeodeFrame>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeodeSheetInfo {
    pub mod_id: String,
    pub stem: String,
    pub base: String,
    pub quality: Quality,
    pub frames: Vec<GeodeFrame>,
}

impl GeodeSheet {
    pub fn info(&self) -> GeodeSheetInfo {
        GeodeSheetInfo {
            mod_id: self.mod_id.clone(),
            stem: self.candidate.stem.clone(),
            base: self.base.clone(),
            quality: self.quality,
            frames: self.frames.clone(),
        }
    }
}

/// Where Geode keeps the sheets of its loader and of installed mods in a game install.
pub fn default_geode_dirs(layout: &GameFilesLayout) -> Vec<PathBuf> {
    if !layout.geometry_dash_found() {
        return Vec::new();
    }
    [&layout.geode_resources, &layout.geode_unzipped]
        .into_iter()
        .filter(|dir| dir.is_dir())
        .cloned()
        .collect()
}

/// A name that is safe as one folder of the output: a mod id such as `geode.loader`.
fn is_mod_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id != "."
        && id != ".."
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'))
}

/// Reads the frames of one sheet's plist. `None` when it is not a sheet of a mod: a mod's frames
/// are named `mod.id/name.png`.
fn read_sheet(candidate: SheetCandidate) -> Option<GeodeSheet> {
    let root = Value::from_file(&candidate.plist_path).ok()?;
    let frames = root.as_dictionary()?.get("frames")?.as_dictionary()?;
    let mut by_mod: BTreeMap<&str, usize> = BTreeMap::new();
    let mut found = Vec::new();
    for (name, frame) in frames {
        let Some((mod_id, _)) = name.split_once('/') else {
            continue;
        };
        let Some(size) = frame.as_dictionary().and_then(frame_canvas_size) else {
            continue;
        };
        *by_mod.entry(mod_id).or_default() += 1;
        found.push(GeodeFrame {
            button: geode_button(name),
            size: [size.0, size.1],
        });
    }
    let mod_id = by_mod
        .into_iter()
        .max_by_key(|(_, count)| *count)
        .map(|(id, _)| id.to_string())
        .filter(|id| is_mod_id(id))?;
    found.sort_by(|a, b| a.button.name.cmp(&b.button.name));
    let (base, quality) = Quality::of_stem(&candidate.stem);
    Some(GeodeSheet {
        base: base.to_string(),
        quality,
        mod_id,
        frames: found,
        candidate,
    })
}

/// The mod sheets below `dirs`, at the qualities asked for (all when empty), by mod and name.
pub fn discover_geode(
    dirs: &[PathBuf],
    qualities: &[Quality],
) -> Result<Vec<GeodeSheet>, AppError> {
    let mut sheets = Vec::new();
    for dir in dirs {
        if !dir.is_dir() {
            continue;
        }
        for candidate in discover_sheet_pairs(dir)? {
            let (_, quality) = Quality::of_stem(&candidate.stem);
            if !qualities.is_empty() && !qualities.contains(&quality) {
                continue;
            }
            if let Some(sheet) = read_sheet(candidate) {
                sheets.push(sheet);
            }
            if sheets.len() >= MAX_GEODE_SHEETS {
                break;
            }
        }
    }
    sheets.sort_by(|a, b| (&a.mod_id, &a.base, a.quality).cmp(&(&b.mod_id, &b.base, b.quality)));
    // The same sheet can be reached twice: Geode's resources and an unzipped copy of a mod.
    sheets.dedup_by(|a, b| (&a.mod_id, &a.candidate.stem) == (&b.mod_id, &b.candidate.stem));
    Ok(sheets)
}

/// The folders to look in for a project: the one it names, or Geode's in the game install.
pub fn geode_dirs(
    dir: Option<&str>,
    layout: Option<&GameFilesLayout>,
) -> Result<Vec<PathBuf>, AppError> {
    match dir {
        Some(dir) => {
            let dir = crate::core::safe_fs::parse_user_absolute_path(dir)?;
            if !dir.is_dir() {
                return Err(AppError::InvalidPath(
                    "the folder with the mod sheets does not exist",
                ));
            }
            Ok(vec![dir])
        }
        None => Ok(layout.map(default_geode_dirs).unwrap_or_default()),
    }
}

/// The relative folder a mod's sheet is written to in a pack: the mod's id, as Geode's texture
/// loader expects.
pub fn pack_folder(sheet: &GeodeSheet) -> &Path {
    Path::new(&sheet.mod_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::menu_maker::test_support::{write_sheet, SheetFrame, TempDir};

    #[test]
    fn a_blank_base_gets_the_kind_of_its_base_type_and_any_other_sprite_is_kept() {
        let cases = [
            (
                "geode.loader/baseCircle_Medium_Green.png",
                "geode.circle",
                Shape::Circle,
            ),
            (
                "geode.loader/baseTab_Normal_Selected.png",
                "geode.tab",
                Shape::Tab,
            ),
            (
                "geode.loader/baseEditor_Normal_Green.png",
                "geode.editor",
                Shape::RoundedSquare,
            ),
            (
                "geode.loader/baseAccount_Normal_Blue.png",
                "geode.account",
                Shape::RoundedSquare,
            ),
            (
                "geode.loader/baseIconSelect_Normal_Selected.png",
                "geode.iconSelect",
                Shape::RoundedSquare,
            ),
            (
                "geode.loader/baseLeaderboard_Normal_Blue.png",
                "geode.leaderboard",
                Shape::RoundedSquare,
            ),
            (
                "geode.loader/baseCross_Small_Green.png",
                "geode.cross",
                Shape::Cross,
            ),
            (
                "geode.loader/baseCategory_Big_Green.png",
                "geode.category",
                Shape::Card,
            ),
        ];
        for (name, kind, shape) in cases {
            let button = geode_button(name);
            assert_eq!(
                (button.kind.as_str(), button.shape),
                (kind, shape),
                "{name}"
            );
            assert_eq!(button.family, GEODE_FAMILY);
            assert_eq!(button.default_mode, ButtonMode::BaseOnly, "{name}");
            assert_eq!(button.contents, Contents::None);
            assert!(button.enabled_in_v1 && !button.cataloged && !button.brand);
        }
        // A sprite that is not a blank base: a drawing of the mod's, kept unless it is opted in.
        for name in [
            "geode.loader/logo.png",
            "some.mod/baseCircle_Medium_Green.png",
            "plain.png",
        ] {
            let button = geode_button(name);
            assert_eq!(button.kind, GEODE_OTHER_KIND, "{name}");
            assert_eq!(button.default_mode, ButtonMode::KeepOriginal);
            assert_eq!(
                (button.shape, button.contents),
                (Shape::None, Contents::Art)
            );
        }
        // Every kind has an id of its own.
        let mut ids: Vec<&str> = GEODE_KINDS.iter().map(|(_, kind)| kind.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), GEODE_KINDS.len());
    }

    #[test]
    fn the_last_word_of_a_name_tells_the_state() {
        let state = |name: &str| geode_button(name).state;
        assert_eq!(
            state("geode.loader/baseTab_Normal_Selected.png"),
            ButtonState::On
        );
        assert_eq!(
            state("geode.loader/baseTab_Normal_Unselected.png"),
            ButtonState::Off
        );
        assert_eq!(
            state("geode.loader/baseTab_Normal_UnselectedDark.png"),
            ButtonState::Off
        );
        assert_eq!(
            state("geode.loader/baseIconSelect_Normal_Selected.png"),
            ButtonState::On
        );
        assert_eq!(
            state("geode.loader/baseCircle_Medium_Green.png"),
            ButtonState::Normal
        );
    }

    #[test]
    fn mod_sheets_are_found_by_their_frame_names() {
        let dir = TempDir::new("geode-discover");
        let frame = |name: &str| SheetFrame::new(name, (40, 30), 2, 9);
        write_sheet(
            &dir.path().join("geode.loader"),
            "BlankSheet-uhd",
            &[
                frame("geode.loader/baseCircle_Medium_Green.png"),
                frame("geode.loader/baseTab_Normal_Selected.png"),
            ],
        );
        write_sheet(
            &dir.path().join("geode.loader"),
            "BlankSheet-hd",
            &[frame("geode.loader/baseCircle_Medium_Green.png")],
        );
        write_sheet(
            &dir.path().join("deep").join("some.mod"),
            "Buttons",
            &[frame("some.mod/play.png"), frame("some.mod/stop.png")],
        );
        // A sheet of the game, and one whose frames name a folder outside the pack.
        write_sheet(
            dir.path(),
            "GJ_GameSheet03-uhd",
            &[frame("GJ_infoBtn_001.png")],
        );
        write_sheet(dir.path(), "Odd-uhd", &[frame("../up/one.png")]);

        let dirs = vec![dir.path().to_path_buf()];
        let found = discover_geode(&dirs, &[]).expect("found");
        let seen: Vec<(&str, &str, Quality, usize)> = found
            .iter()
            .map(|sheet| {
                (
                    sheet.mod_id.as_str(),
                    sheet.base.as_str(),
                    sheet.quality,
                    sheet.frames.len(),
                )
            })
            .collect();
        assert_eq!(
            seen,
            [
                ("geode.loader", "BlankSheet", Quality::Hd, 1),
                ("geode.loader", "BlankSheet", Quality::Uhd, 2),
                ("some.mod", "Buttons", Quality::Sd, 2),
            ]
        );
        let blank = &found[1];
        assert_eq!(blank.frames[0].button.kind, "geode.circle");
        assert_eq!(blank.frames[0].size, [40, 30]);
        assert_eq!(pack_folder(blank), Path::new("geode.loader"));
        assert_eq!(blank.info().stem, "BlankSheet-uhd");

        // One quality only.
        let uhd = discover_geode(&dirs, &[Quality::Uhd]).expect("found");
        assert_eq!(uhd.len(), 1);
        // The same folder twice gives each sheet once.
        let twice = vec![dir.path().to_path_buf(), dir.path().to_path_buf()];
        assert_eq!(discover_geode(&twice, &[]).expect("found").len(), 3);
        // A folder that is not there is not an error for the default places, and is one for a
        // folder the user named.
        let gone = dir.path().join("gone");
        assert!(discover_geode(std::slice::from_ref(&gone), &[])
            .expect("empty")
            .is_empty());
        assert!(geode_dirs(Some(&gone.to_string_lossy()), None).is_err());
        assert!(geode_dirs(None, None).expect("none").is_empty());
        assert_eq!(
            geode_dirs(Some(&dir.path().to_string_lossy()), None).expect("dir"),
            dirs
        );
    }
}
