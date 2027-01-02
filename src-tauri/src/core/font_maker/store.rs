//! Config files: a session saved where the user chooses, to go on with another day.
//!
//! A config is one JSON file ([`CONFIG_EXTENSION`]). The app remembers the ones that were
//! opened or saved last, in its own folder, so they are one click away; the list holds paths
//! and is not needed to open a file.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::config::{FontConfig, CONFIG_EXTENSION, MAX_CONFIG_BYTES};
use super::generate::{FONT_MAKER_DIR, PROTECTED_MESSAGE};
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::menu_maker::generate::{overlaps, real_path};
use crate::core::menu_maker::now_rfc3339;
use crate::core::menu_maker::project::write_whole;
use crate::core::safe_fs::parse_user_absolute_path;

/// In the app's Font Maker folder: the configs used last.
const RECENT_FILE: &str = "recent.json";
pub const MAX_RECENT: usize = 12;

/// A config that was opened or saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentConfig {
    pub path: String,
    /// The file's name, with its ending.
    pub name: String,
    /// The folder the file is in.
    pub folder: String,
    /// The fonts it held when it was last used, in the game's order.
    pub slots: Vec<String>,
    /// When it was last opened or saved: `2026-12-31T19:04:00Z`.
    pub used_at: String,
}

/// A config with the file it is in.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredConfig {
    pub path: String,
    pub name: String,
    pub config: FontConfig,
}

fn recent_path(game_files_root: &Path) -> PathBuf {
    game_files_root.join(FONT_MAKER_DIR).join(RECENT_FILE)
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// The configs used last, the latest first. One whose file is gone is left out.
pub fn recent_configs(game_files_root: &Path) -> Vec<RecentConfig> {
    let listed: Vec<RecentConfig> = fs::read(recent_path(game_files_root))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    listed
        .into_iter()
        .filter(|recent| Path::new(&recent.path).is_file())
        .take(MAX_RECENT)
        .collect()
}

/// Puts a config first in the list of those used last. The list is a convenience: when it
/// cannot be written, opening and saving still worked.
fn remember(game_files_root: &Path, path: &Path, config: &FontConfig) {
    let shown = path.to_string_lossy().to_string();
    let mut listed = recent_configs(game_files_root);
    listed.retain(|recent| recent.path != shown);
    listed.insert(
        0,
        RecentConfig {
            path: shown,
            name: name_of(path),
            folder: path
                .parent()
                .map(|folder| folder.to_string_lossy().to_string())
                .unwrap_or_default(),
            slots: config.fonts.iter().map(|font| font.slot.clone()).collect(),
            used_at: now_rfc3339(),
        },
    );
    listed.truncate(MAX_RECENT);
    if let Ok(text) = serde_json::to_vec_pretty(&listed) {
        let _ = write_whole(&recent_path(game_files_root), &text);
    }
}

/// Takes a config out of the list of those used last. Its file stays.
pub fn forget_recent(game_files_root: &Path, path: &str) {
    let mut listed = recent_configs(game_files_root);
    let before = listed.len();
    listed.retain(|recent| recent.path != path);
    if listed.len() != before {
        if let Ok(text) = serde_json::to_vec_pretty(&listed) {
            let _ = write_whole(&recent_path(game_files_root), &text);
        }
    }
}

/// Reads the config at `path`.
pub fn open_config(game_files_root: &Path, path: &str) -> Result<StoredConfig, AppError> {
    let path = parse_user_absolute_path(path)?;
    let found = fs::metadata(&path)?;
    if !found.is_file() {
        return Err(AppError::InvalidPath("this is not a file"));
    }
    if found.len() > MAX_CONFIG_BYTES {
        return Err(AppError::ParseError(
            "this file is too large to be a Font Maker config".to_string(),
        ));
    }
    let text = fs::read_to_string(&path)
        .map_err(|_| AppError::ParseError("this file is not a Font Maker config".to_string()))?;
    let config = FontConfig::from_json(&text)?;
    remember(game_files_root, &path, &config);
    Ok(StoredConfig {
        name: name_of(&path),
        path: path.to_string_lossy().to_string(),
        config,
    })
}

/// `path` with the ending of a config file, when it has another or none.
fn with_extension(path: PathBuf) -> PathBuf {
    let has = path
        .extension()
        .is_some_and(|ending| ending.eq_ignore_ascii_case(CONFIG_EXTENSION));
    if has {
        return path;
    }
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".");
    name.push(CONFIG_EXTENSION);
    path.with_file_name(name)
}

/// Writes the session to `path`, whole or not at all. The file gets the ending of a config
/// when the path has none. Never into the game.
pub fn save_config(
    game_files_root: &Path,
    layout: Option<&GameFilesLayout>,
    path: &str,
    config: &FontConfig,
) -> Result<StoredConfig, AppError> {
    let path = with_extension(parse_user_absolute_path(path)?);
    if path.file_name().is_none() || path.is_dir() {
        return Err(AppError::InvalidPath("the config needs a file name"));
    }
    let real = real_path(&path);
    let in_game = layout.is_some_and(|layout| {
        [&layout.geometry_dash_dir, &layout.resources]
            .into_iter()
            .filter(|dir| !dir.as_os_str().is_empty())
            .any(|dir| overlaps(&real, &real_path(dir)))
    });
    if in_game {
        return Err(AppError::InvalidPath(PROTECTED_MESSAGE));
    }
    let config = config.clone().tidied()?;
    write_whole(&path, config.to_json()?.as_bytes())?;
    remember(game_files_root, &path, &config);
    Ok(StoredConfig {
        name: name_of(&path),
        path: path.to_string_lossy().to_string(),
        config,
    })
}

#[cfg(test)]
mod tests {
    use super::super::config::tests::entry;
    use super::*;
    use crate::core::menu_maker::test_support::TempDir;

    fn session() -> FontConfig {
        FontConfig::new(vec![
            entry("bigFont", "Some Font"),
            entry("goldFont", "Other Font"),
            entry("chatFont", "Some Font"),
        ])
    }

    fn text_of(path: &Path) -> String {
        fs::read_to_string(path).expect("the file")
    }

    #[test]
    fn a_session_is_saved_to_a_file_and_opened_again_as_it_was() {
        let dir = TempDir::new("font-store");
        let root = dir.path().join("game-files");
        let mut config = session();
        config.fonts[1].size = 77;
        config.fonts.push(entry("gjFont07", "Third Font"));
        let asked = dir.path().join("my fonts").join("neon-harbor");
        let saved = save_config(&root, None, &asked.to_string_lossy(), &config).expect("saved");
        assert_eq!(saved.name, "neon-harbor.tm2font", "the ending is added");
        assert!(Path::new(&saved.path).is_file());
        let opened = open_config(&root, &saved.path).expect("opened");
        assert_eq!(opened.config, config);
        assert_eq!(
            (opened.name.as_str(), &opened.path),
            ("neon-harbor.tm2font", &saved.path)
        );
        // Saved again under its own name, the file is replaced and not doubled.
        let again = save_config(&root, None, &saved.path, &opened.config).expect("saved again");
        assert_eq!(again.path, saved.path);
        let names: Vec<String> = fs::read_dir(dir.path().join("my fonts"))
            .expect("folder")
            .map(|file| {
                file.expect("file")
                    .file_name()
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        assert_eq!(names, ["neon-harbor.tm2font"]);
        // The file is the session as JSON, and names its fonts.
        let text = text_of(Path::new(&saved.path));
        assert_eq!(FontConfig::from_json(&text).expect("json"), config);
        assert!(text.contains("\"gjFont07\"") && text.contains("\"Third Font\""));
    }

    #[test]
    fn the_configs_used_last_are_remembered_latest_first() {
        let dir = TempDir::new("font-store");
        let root = dir.path().join("game-files");
        assert!(recent_configs(&root).is_empty());
        let path = |name: &str| dir.path().join(name).to_string_lossy().to_string();
        let first = save_config(&root, None, &path("first.tm2font"), &session()).expect("saved");
        let mut with_level = session();
        with_level.fonts.push(entry("gjFont01", "Third Font"));
        let second = save_config(&root, None, &path("second.TM2FONT"), &with_level).expect("saved");
        assert_eq!(
            second.name, "second.TM2FONT",
            "an ending that is there is kept"
        );
        let recent = recent_configs(&root);
        let names: Vec<&str> = recent.iter().map(|recent| recent.name.as_str()).collect();
        assert_eq!(names, ["second.TM2FONT", "first.tm2font"]);
        assert_eq!(
            recent[0].slots,
            ["bigFont", "goldFont", "chatFont", "gjFont01"]
        );
        assert_eq!(recent[0].folder, dir.path().to_string_lossy());
        assert_eq!(recent[0].used_at.len(), "2026-12-31T19:04:00Z".len());
        // Opening puts a config first again, once.
        open_config(&root, &first.path).expect("opened");
        let names: Vec<String> = recent_configs(&root)
            .into_iter()
            .map(|recent| recent.name)
            .collect();
        assert_eq!(names, ["first.tm2font", "second.TM2FONT"]);
        // A file that is gone is not offered, and one the user forgets neither.
        fs::remove_file(&second.path).expect("removed");
        assert_eq!(recent_configs(&root).len(), 1);
        forget_recent(&root, &first.path);
        assert!(recent_configs(&root).is_empty());
        assert!(
            Path::new(&first.path).is_file(),
            "forgetting leaves the file"
        );
        // No more than a dozen.
        for index in 0..MAX_RECENT + 3 {
            save_config(&root, None, &path(&format!("c{index}")), &session()).expect("saved");
        }
        let recent = recent_configs(&root);
        assert_eq!(recent.len(), MAX_RECENT);
        assert_eq!(recent[0].name, format!("c{}.tm2font", MAX_RECENT + 2));
    }

    #[test]
    fn what_is_not_a_config_is_not_opened_and_nothing_is_saved_into_the_game() {
        let dir = TempDir::new("font-store");
        let root = dir.path().join("game-files");
        let other = dir.path().join("notes.tm2font");
        fs::write(&other, "{\"hello\": 1}").expect("written");
        let refused = open_config(&root, &other.to_string_lossy()).expect_err("refused");
        assert!(
            refused.to_string().contains("not a Font Maker config"),
            "{refused}"
        );
        assert!(open_config(&root, "relative/path.tm2font").is_err());
        assert!(
            open_config(&root, &dir.path().to_string_lossy()).is_err(),
            "a folder"
        );
        assert!(open_config(&root, &dir.path().join("gone.tm2font").to_string_lossy()).is_err());
        assert!(
            recent_configs(&root).is_empty(),
            "a refused file is not remembered"
        );

        let game = dir.path().join("Geometry Dash");
        fs::create_dir_all(game.join("Resources")).expect("game");
        let layout = GameFilesLayout {
            root: root.clone(),
            geometry_dash_dir: game.clone(),
            resources: game.join("Resources"),
            geode_resources: game.join("geode").join("resources"),
            geode_unzipped: game.join("geode").join("unzipped"),
            current_split: root.join("split"),
            legacy: root.join("legacy"),
        };
        for inside in [
            game.join("fonts.tm2font"),
            game.join("Resources").join("a").join("b.tm2font"),
        ] {
            let refused = save_config(&root, Some(&layout), &inside.to_string_lossy(), &session())
                .expect_err("refused");
            assert!(refused.to_string().contains(PROTECTED_MESSAGE), "{refused}");
            assert!(!inside.exists());
        }
        assert!(
            !game.join("Resources").join("a").exists(),
            "no folder is made there either"
        );
        // A session that is not valid is not written.
        let mut broken = session();
        broken.fonts[0].slot = "notAFont".to_string();
        let target = dir.path().join("broken.tm2font");
        assert!(save_config(&root, Some(&layout), &target.to_string_lossy(), &broken).is_err());
        assert!(!target.exists());
        assert!(
            save_config(&root, Some(&layout), "fonts.tm2font", &session()).is_err(),
            "not a full path"
        );
    }
}
