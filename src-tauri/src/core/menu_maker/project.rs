//! A menu's settings as a file.
//!
//! A project holds every layer the resolver reads: the whole menu, families, kinds, the user's
//! groups and single buttons. It is one JSON file with a `schema` number, in
//! `{game files}/menu-maker/projects/<id>.json`. A preset is the same file in
//! `{game files}/menu-maker/presets`: a set of layers to start other projects from.
//!
//! Keys this version does not know are kept when a project is saved. A project of a newer schema
//! is not opened, and is never written over.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::catalog::catalog;
use super::menu_fx::EffectSlot;
use super::settings::{LayerSettings, Setting, SymbolChoice};
use super::symbols::preset_symbols;
use super::{now_rfc3339, Rgb};
use crate::core::errors::AppError;
use crate::core::mass_fx::style::{Effect, EffectKind, StrokeEffect};

pub const PROJECT_SCHEMA: u32 = 1;
/// A project with every button overridden is a few hundred KiB.
pub const MAX_PROJECT_BYTES: u64 = 8 * 1024 * 1024;
pub const MAX_NAME_CHARS: usize = 80;
pub const MAX_GROUPS: usize = 500;
pub const MAX_GROUP_MEMBERS: usize = 5_000;
pub const MAX_BUTTONS: usize = 20_000;

pub const MENU_MAKER_DIR: &str = "menu-maker";

/// Where the art that is not generated comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProjectSource {
    /// The game's own sheets: from the Geometry Dash install the app found, or from the
    /// resources folder given here.
    #[serde(rename_all = "camelCase")]
    GameInstall {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        resources_dir: Option<String>,
    },
    /// A pack folder of the user's.
    #[serde(rename_all = "camelCase")]
    Folder { path: String },
}

impl Default for ProjectSource {
    fn default() -> Self {
        ProjectSource::GameInstall {
            resources_dir: None,
        }
    }
}

/// Whether the buttons of Geode and its mods are part of the menu.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct GeodeSettings {
    pub enabled: bool,
    /// A folder with mod sheets, such as a pack's `geode.loader`. `None`: Geode's own resources
    /// in the game install.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dir: Option<String>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

/// A group of the user's: any buttons, from any family.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserGroup {
    pub id: String,
    pub name: String,
    /// Frame names, without a quality level.
    #[serde(default)]
    pub members: Vec<String>,
    #[serde(default, rename = "set")]
    pub settings: LayerSettings,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub schema: u32,
    pub id: String,
    pub name: String,
    /// The catalog the project was made with.
    pub catalog_version: String,
    /// The preset symbols the project was made with.
    #[serde(default)]
    pub preset_version: String,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub source: ProjectSource,
    #[serde(default)]
    pub geode: GeodeSettings,
    #[serde(default)]
    pub global: LayerSettings,
    /// By family id.
    #[serde(default)]
    pub families: BTreeMap<String, LayerSettings>,
    /// By kind id.
    #[serde(default)]
    pub kinds: BTreeMap<String, LayerSettings>,
    /// The group higher in the list wins.
    #[serde(default)]
    pub groups: Vec<UserGroup>,
    /// By frame name, without a quality level: one entry covers every quality.
    #[serde(default)]
    pub buttons: BTreeMap<String, LayerSettings>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

/// Projects, or the presets projects are started from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StoreKind {
    Project,
    Preset,
}

impl StoreKind {
    fn folder(self) -> &'static str {
        match self {
            StoreKind::Project => "projects",
            StoreKind::Preset => "presets",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub updated_at: String,
    pub schema: u32,
    /// Why the file cannot be opened, when it cannot.
    pub problem: Option<String>,
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::ParseError(message.into())
}

/// A project id is a file name: lowercase letters, digits and `-`, up to 64 of them.
pub fn is_project_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

/// A new id from a name: the name as a file name, and a random end so two of one name differ.
pub(super) fn new_id(name: &str) -> String {
    let mut slug = String::new();
    for character in name.chars() {
        if character.is_ascii_alphanumeric() {
            slug.push(character.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
        if slug.len() >= 40 {
            break;
        }
    }
    let slug = slug.trim_matches('-');
    let slug = if slug.is_empty() { "menu" } else { slug };
    format!("{slug}-{:08x}", rand::random::<u32>())
}

/// The look most of the game's own buttons have: a white symbol with a dark line around it. It is
/// the Stroke of the symbol's Menu FX in a new project's global layer, where the user sees it and
/// can change or remove it.
pub fn default_symbol_stroke() -> Effect {
    Effect::Stroke(StrokeEffect {
        size: 6,
        color: [0, 0, 0],
        ..StrokeEffect::default()
    })
}

/// The kinds whose ids had `icon` in them before symbols had their name. A project written then
/// names its kinds by the old ids, and they are read as the new ones.
const OLD_KIND_IDS: [(&str, &str); 6] = [
    ("round.icon", "round.symbol"),
    ("round.iconText", "round.symbolText"),
    ("square.threadIcon", "square.threadSymbol"),
    ("long.icon", "long.symbol"),
    ("editor.squareIcon", "editor.squareSymbol"),
    ("object.icon", "object.symbol"),
];

impl Project {
    /// A new menu. It starts from the game's own art, every button has its preset symbol, and the
    /// global layer has a white tint and the outline of [`default_symbol_stroke`].
    pub fn new(name: &str) -> Self {
        let name = name.trim();
        let name = if name.is_empty() { "New menu" } else { name };
        let name: String = name.chars().take(MAX_NAME_CHARS).collect();
        let now = now_rfc3339();
        let mut global = LayerSettings {
            tint: Setting::Set(Rgb::WHITE),
            ..LayerSettings::default()
        };
        global.menu_fx.symbol.effects.insert(
            EffectSlot::first(EffectKind::Stroke),
            Setting::Set(default_symbol_stroke()),
        );
        Self {
            schema: PROJECT_SCHEMA,
            id: new_id(&name),
            name,
            catalog_version: catalog().catalog_version.clone(),
            preset_version: preset_symbols().preset_version.clone(),
            created_at: now.clone(),
            updated_at: now,
            source: ProjectSource::default(),
            geode: GeodeSettings::default(),
            global,
            families: BTreeMap::new(),
            kinds: BTreeMap::new(),
            groups: Vec::new(),
            buttons: BTreeMap::new(),
            extra: BTreeMap::new(),
        }
    }

    pub fn from_json(text: &str) -> Result<Self, AppError> {
        let header: Value = serde_json::from_str(text)
            .map_err(|err| invalid(format!("this is not a Menu Maker project: {err}")))?;
        let schema = header.get("schema").and_then(Value::as_u64);
        match schema {
            Some(schema) if schema == u64::from(PROJECT_SCHEMA) => {}
            Some(schema) if schema > u64::from(PROJECT_SCHEMA) => {
                return Err(invalid(
                    "this project was made by a newer version of the app; update to open it",
                ))
            }
            _ => return Err(invalid("this is not a Menu Maker project")),
        }
        let mut project: Project = serde_json::from_value(header)
            .map_err(|err| invalid(format!("this project cannot be read: {err}")))?;
        for (old, new) in OLD_KIND_IDS {
            if let Some(settings) = project.kinds.remove(old) {
                project.kinds.entry(new.to_string()).or_insert(settings);
            }
        }
        project.check()?;
        Ok(project)
    }

    pub fn to_json(&self) -> Result<String, AppError> {
        let mut text = serde_json::to_string_pretty(self)
            .map_err(|err| invalid(format!("the project cannot be written: {err}")))?;
        text.push('\n');
        Ok(text)
    }

    /// Why the project cannot be used.
    pub fn check(&self) -> Result<(), AppError> {
        if self.schema != PROJECT_SCHEMA {
            return Err(invalid("this project has a schema the app does not read"));
        }
        if !is_project_id(&self.id) {
            return Err(invalid("the project's id is not a usable file name"));
        }
        if self.name.trim().is_empty() || self.name.chars().count() > MAX_NAME_CHARS {
            return Err(invalid("a project needs a name of up to 80 characters"));
        }
        if self.groups.len() > MAX_GROUPS || self.buttons.len() > MAX_BUTTONS {
            return Err(invalid(
                "the project has more groups or buttons than the app takes",
            ));
        }
        let layer = |what: &str, settings: &LayerSettings| {
            settings
                .check()
                .map_err(|why| invalid(format!("{what}: {why}")))
        };
        layer("the global settings", &self.global)?;
        for (id, settings) in &self.families {
            layer(&format!("family `{id}`"), settings)?;
        }
        for (id, settings) in &self.kinds {
            layer(&format!("kind `{id}`"), settings)?;
        }
        let mut ids = BTreeSet::new();
        for group in &self.groups {
            if group.id.is_empty() || group.id.len() > 64 || !ids.insert(group.id.as_str()) {
                return Err(invalid("every group needs an id of its own"));
            }
            if group.name.chars().count() > MAX_NAME_CHARS {
                return Err(invalid("a group's name has up to 80 characters"));
            }
            if group.members.len() > MAX_GROUP_MEMBERS {
                return Err(invalid("a group has more buttons than the app takes"));
            }
            layer(&format!("group `{}`", group.name), &group.settings)?;
        }
        for (name, settings) in &self.buttons {
            layer(&format!("button `{name}`"), settings)?;
        }
        Ok(())
    }

    /// Drops layers that say nothing, so a file holds only what the user set.
    pub fn tidy(&mut self) {
        self.global.tidy();
        for map in [&mut self.families, &mut self.kinds, &mut self.buttons] {
            for settings in map.values_mut() {
                settings.tidy();
            }
            map.retain(|_, settings| !settings.is_empty());
        }
        for group in &mut self.groups {
            group.settings.tidy();
            let mut seen = BTreeSet::new();
            group.members.retain(|member| seen.insert(member.clone()));
        }
    }

    /// Takes the buttons' own symbols away, so each shows the symbol the layers below give it: the
    /// preset symbol, unless a group, the kind, the family or the menu says otherwise.
    ///
    /// With `force`, each button is instead set to its preset symbol, whatever those layers say.
    pub fn reset_symbols_to_preset(&mut self, sprites: &[String], force: bool) {
        for name in sprites {
            if force {
                let own = self.buttons.entry(name.clone()).or_default();
                own.symbol.choice = Setting::Set(SymbolChoice::Preset);
                for block in own.states.values_mut() {
                    block.symbol.choice = Setting::Inherit;
                }
            } else if let Some(own) = self.buttons.get_mut(name) {
                own.symbol.choice = Setting::Inherit;
                for block in own.states.values_mut() {
                    block.symbol.choice = Setting::Inherit;
                }
            }
        }
        self.tidy();
    }

    /// Takes every layer of `preset`. The project keeps its id, name, dates and source.
    pub fn apply_preset(&mut self, preset: &Project) {
        self.global = preset.global.clone();
        self.families = preset.families.clone();
        self.kinds = preset.kinds.clone();
        self.groups = preset.groups.clone();
        self.buttons = preset.buttons.clone();
    }
}

fn store_dir(root: &Path, kind: StoreKind) -> PathBuf {
    root.join(MENU_MAKER_DIR).join(kind.folder())
}

fn project_path(root: &Path, kind: StoreKind, id: &str) -> Result<PathBuf, AppError> {
    if !is_project_id(id) {
        return Err(AppError::InvalidPath("not the id of a Menu Maker project"));
    }
    Ok(store_dir(root, kind).join(format!("{id}.json")))
}

fn read_limited(path: &Path) -> Result<String, AppError> {
    let size = fs::metadata(path)?.len();
    if size > MAX_PROJECT_BYTES {
        return Err(invalid("this project file is too large to be one"));
    }
    Ok(fs::read_to_string(path)?)
}

/// Writes `text` to `path` so that the file is the old one or the new one, never half of one.
pub(super) fn write_whole(path: &Path, text: &[u8]) -> Result<(), AppError> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let dir = path
        .parent()
        .ok_or(AppError::InvalidPath("the file has no folder"))?;
    fs::create_dir_all(dir)?;
    let name = path
        .file_name()
        .ok_or(AppError::InvalidPath("the file has no name"))?
        .to_string_lossy();
    let partial = dir.join(format!(
        ".{name}.{}-{}.partial",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let written = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&partial)?;
        file.write_all(text)?;
        file.sync_all()?;
        fs::rename(&partial, path)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&partial);
    }
    Ok(written?)
}

/// Saves a project under `{root}/menu-maker`. `root` is the game files folder.
pub fn save_project(
    root: &Path,
    kind: StoreKind,
    project: &Project,
) -> Result<ProjectSummary, AppError> {
    let mut project = project.clone();
    project.tidy();
    project.check()?;
    let path = project_path(root, kind, &project.id)?;
    // A file of a newer app at this place is someone's work this version cannot read back.
    if let Ok(existing) = read_limited(&path) {
        let newer = serde_json::from_str::<Value>(&existing)
            .ok()
            .and_then(|value| value.get("schema").and_then(Value::as_u64))
            .is_some_and(|schema| schema > u64::from(PROJECT_SCHEMA));
        if newer {
            return Err(AppError::InvalidOperation(
                "a project made by a newer version of the app is saved under this id",
            ));
        }
    }
    project.updated_at = now_rfc3339();
    if project.created_at.is_empty() {
        project.created_at = project.updated_at.clone();
    }
    write_whole(&path, project.to_json()?.as_bytes())?;
    Ok(ProjectSummary {
        id: project.id,
        name: project.name,
        updated_at: project.updated_at,
        schema: project.schema,
        problem: None,
    })
}

pub fn load_project(root: &Path, kind: StoreKind, id: &str) -> Result<Project, AppError> {
    let path = project_path(root, kind, id)?;
    if !path.is_file() {
        return Err(AppError::InvalidPath(
            "there is no Menu Maker project with this id",
        ));
    }
    let project = Project::from_json(&read_limited(&path)?)?;
    if project.id != id {
        return Err(invalid("the project's id does not match its file name"));
    }
    Ok(project)
}

/// The saved projects, newest first. A file that cannot be opened is listed with why.
pub fn list_projects(root: &Path, kind: StoreKind) -> Result<Vec<ProjectSummary>, AppError> {
    let dir = store_dir(root, kind);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Ok(Vec::new());
    };
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let id = match path.file_name().and_then(|name| name.to_str()) {
            Some(name) if name.ends_with(".json") => name.trim_end_matches(".json").to_string(),
            _ => continue,
        };
        if !is_project_id(&id) || !path.is_file() {
            continue;
        }
        let summary = match load_project(root, kind, &id) {
            Ok(project) => ProjectSummary {
                id,
                name: project.name,
                updated_at: project.updated_at,
                schema: project.schema,
                problem: None,
            },
            Err(err) => ProjectSummary {
                name: id.clone(),
                id,
                updated_at: String::new(),
                schema: 0,
                problem: Some(err.to_string()),
            },
        };
        found.push(summary);
    }
    found.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.name.cmp(&b.name))
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(found)
}

pub fn delete_project(root: &Path, kind: StoreKind, id: &str) -> Result<(), AppError> {
    let path = project_path(root, kind, id)?;
    if !path.is_file() {
        return Err(AppError::InvalidPath(
            "there is no Menu Maker project with this id",
        ));
    }
    Ok(fs::remove_file(path)?)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use crate::core::menu_maker::catalog::ButtonMode;

    use super::*;
    use crate::core::menu_maker::test_support::TempDir;

    #[test]
    fn a_new_project_starts_from_the_game_with_preset_symbols() {
        let project = Project::new("  My Menu!  ");
        assert_eq!(project.name, "My Menu!");
        assert!(project.id.starts_with("my-menu-"), "{}", project.id);
        assert!(is_project_id(&project.id));
        assert_eq!(project.schema, PROJECT_SCHEMA);
        assert_eq!(project.catalog_version, "gd-2.2-1");
        assert_eq!(project.preset_version, preset_symbols().preset_version);
        assert_eq!(
            project.source,
            ProjectSource::GameInstall {
                resources_dir: None
            }
        );
        assert!(!project.geode.enabled);
        assert_eq!(project.global.tint, Setting::Set(Rgb::WHITE));
        assert_eq!(
            project.global.menu_fx.symbol.effects[&EffectSlot::first(EffectKind::Stroke)],
            Setting::Set(default_symbol_stroke())
        );
        assert_eq!(project.global.menu_fx.local_changes(), 1);
        // The preset symbols are not copied into the project: no layer names a symbol.
        assert_eq!(project.global.symbol.choice, Setting::Inherit);
        assert!(project.buttons.is_empty() && project.kinds.is_empty());
        project.check().expect("a new project is usable");

        assert_ne!(Project::new("My Menu!").id, project.id);
        assert!(Project::new("").id.starts_with("new-menu-"));
        assert_eq!(Project::new("").name, "New menu");
        assert!(Project::new("日本語").id.starts_with("menu-"));
        assert_eq!(
            Project::new("x".repeat(200).as_str()).name.chars().count(),
            80
        );
    }

    #[test]
    fn a_project_survives_a_save_and_a_load_with_keys_it_does_not_know() {
        let dir = TempDir::new("project-round-trip");
        let file = json!({
            "schema": 1,
            "id": "my-pack",
            "name": "My Pack",
            "catalogVersion": "gd-2.2-1",
            "presetVersion": "2026.12-1",
            "createdAt": "2026-12-31T19:04:00Z",
            "updatedAt": "2026-12-31T19:04:00Z",
            "source": { "kind": "folder", "path": "/packs/mine" },
            "geode": { "enabled": true, "dir": "/packs/mine/geode.loader", "later": 1 },
            "fromTheFuture": { "a": 1 },
            "global": {
                "template": { "shapes": { "circle": "ab".repeat(32) } },
                "symbol": { "set": "phosphor", "scale": 1.0 },
                "tint": "#FFFFFF",
                "menuFx": { "template": { "effects": { "dropShadow": { "none": true } } } }
            },
            "families": { "square": { "tint": "#C0C0C0", "soon": true } },
            "kinds": { "round.toggle": { "states": { "off": { "tint": "#808080" } } } },
            "groups": [
                { "id": "g1", "name": "Danger", "color": "red",
                  "members": ["GJ_deleteBtn_001.png", "GJ_trashBtn_001.png"],
                  "set": { "tint": "#FF4D4D", "menuFx": { "symbol": { "effects": { "stroke": { "none": true } } } } } }
            ],
            "buttons": { "GJ_deleteBtn_001.png": { "symbol": { "ref": "lucide:trash" } } }
        });
        let project = Project::from_json(&file.to_string()).expect("project");
        assert_eq!(project.groups[0].extra["color"], json!("red"));
        assert_eq!(project.extra["fromTheFuture"], json!({ "a": 1 }));

        let summary = save_project(dir.path(), StoreKind::Project, &project).expect("save");
        assert_eq!(
            (summary.id.as_str(), summary.name.as_str()),
            ("my-pack", "My Pack")
        );
        let path = dir.path().join("menu-maker/projects/my-pack.json");
        let mut saved: Value =
            serde_json::from_str(&fs::read_to_string(&path).expect("file")).expect("json");
        // Only the date of the save differs.
        assert_ne!(saved["updatedAt"], file["updatedAt"]);
        saved["updatedAt"] = file["updatedAt"].clone();
        assert_eq!(saved, file);

        let loaded = load_project(dir.path(), StoreKind::Project, "my-pack").expect("load");
        assert_eq!(loaded.global, project.global);
        assert_eq!(loaded.groups, project.groups);
        assert_eq!(loaded.buttons, project.buttons);
        // Nothing is left beside the file.
        let names: Vec<String> = fs::read_dir(path.parent().expect("dir"))
            .expect("dir")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        assert_eq!(names, ["my-pack.json"]);
    }

    #[test]
    fn projects_and_presets_are_listed_newest_first_and_deleted() {
        let dir = TempDir::new("project-list");
        let mut first = Project::new("First");
        first.id = "first".to_string();
        let mut second = Project::new("Second");
        second.id = "second".to_string();
        save_project(dir.path(), StoreKind::Project, &first).expect("save");
        save_project(dir.path(), StoreKind::Project, &second).expect("save");
        save_project(dir.path(), StoreKind::Preset, &first).expect("save");
        // A file that is not a project, and one that is not named like one.
        let projects = dir.path().join("menu-maker/projects");
        fs::write(projects.join("broken.json"), "{").expect("write");
        fs::write(projects.join("Not An Id.json"), "{}").expect("write");
        fs::write(projects.join("notes.txt"), "x").expect("write");

        let listed = list_projects(dir.path(), StoreKind::Project).expect("list");
        let mut ids: Vec<&str> = listed.iter().map(|summary| summary.id.as_str()).collect();
        assert_eq!(ids.pop(), Some("broken"), "a file without a date is last");
        ids.sort_unstable();
        assert_eq!(ids, ["first", "second"]);
        assert!(listed.last().expect("broken").problem.is_some());
        assert!(listed[0].updated_at >= listed[1].updated_at);

        let presets = list_projects(dir.path(), StoreKind::Preset).expect("list");
        assert_eq!(presets.len(), 1);
        assert_eq!(
            list_projects(&dir.path().join("nowhere"), StoreKind::Project).expect("list"),
            []
        );

        delete_project(dir.path(), StoreKind::Project, "first").expect("delete");
        assert!(load_project(dir.path(), StoreKind::Project, "first").is_err());
        assert!(delete_project(dir.path(), StoreKind::Project, "first").is_err());
        assert!(load_project(dir.path(), StoreKind::Preset, "first").is_ok());
    }

    #[test]
    fn an_id_can_never_leave_the_projects_folder() {
        let dir = TempDir::new("project-ids");
        for id in [
            "../x",
            "a/b",
            "a\\b",
            "",
            ".",
            "..",
            "A",
            "a.json",
            "-a",
            &"a".repeat(65),
            "a b",
        ] {
            assert!(!is_project_id(id), "{id:?}");
            assert!(
                load_project(dir.path(), StoreKind::Project, id).is_err(),
                "{id:?}"
            );
            assert!(
                delete_project(dir.path(), StoreKind::Project, id).is_err(),
                "{id:?}"
            );
            let mut project = Project::new("x");
            project.id = id.to_string();
            assert!(
                save_project(dir.path(), StoreKind::Project, &project).is_err(),
                "{id:?}"
            );
        }
        assert!(
            !dir.path().join("menu-maker").exists()
                || fs::read_dir(dir.path().join("menu-maker/projects"))
                    .map_or(true, |mut entries| entries.next().is_none())
        );
        // A file whose id is not its name is not opened under that name.
        let mut project = Project::new("x");
        project.id = "real".to_string();
        save_project(dir.path(), StoreKind::Project, &project).expect("save");
        let projects = dir.path().join("menu-maker/projects");
        fs::copy(projects.join("real.json"), projects.join("copy.json")).expect("copy");
        assert!(load_project(dir.path(), StoreKind::Project, "copy").is_err());
    }

    #[test]
    fn a_project_of_a_newer_schema_is_not_opened_and_not_written_over() {
        let dir = TempDir::new("project-newer");
        let newer = json!({ "schema": 2, "id": "later", "name": "Later", "catalogVersion": "gd-2.3-1", "shiny": true });
        let err = Project::from_json(&newer.to_string()).expect_err("newer");
        assert!(err.to_string().contains("newer version"), "{err}");
        for wrong in [
            json!({}),
            json!({ "schema": 0 }),
            json!({ "schema": "1" }),
            json!([1]),
        ] {
            assert!(Project::from_json(&wrong.to_string()).is_err(), "{wrong}");
        }
        assert!(Project::from_json("not json").is_err());

        let projects = dir.path().join("menu-maker/projects");
        fs::create_dir_all(&projects).expect("dir");
        fs::write(projects.join("later.json"), newer.to_string()).expect("write");
        let mut mine = Project::new("Mine");
        mine.id = "later".to_string();
        assert!(save_project(dir.path(), StoreKind::Project, &mine).is_err());
        let kept: Value =
            serde_json::from_str(&fs::read_to_string(projects.join("later.json")).expect("read"))
                .expect("json");
        assert_eq!(kept, newer);
    }

    #[test]
    fn a_project_that_cannot_be_used_is_refused_with_the_place_of_the_fault() {
        let base = || serde_json::to_value(Project::new("x")).expect("json");
        let with = |change: fn(&mut Value)| {
            let mut value = base();
            change(&mut value);
            Project::from_json(&value.to_string())
        };
        assert!(with(|_| {}).is_ok());
        let err = with(|value| value["kinds"] = json!({ "round.side": { "art": "nope" } }))
            .expect_err("art");
        assert!(err.to_string().contains("kind `round.side`"), "{err}");
        let err = with(|value| {
            value["buttons"] = json!({ "GJ_playBtn_001.png": { "label": { "text": "a\tb" } } })
        })
        .expect_err("label");
        assert!(
            err.to_string().contains("button `GJ_playBtn_001.png`"),
            "{err}"
        );
        assert!(with(|value| value["groups"] =
            json!([{ "id": "a", "name": "A" }, { "id": "a", "name": "B" }]))
        .is_err());
        assert!(with(|value| value["groups"] = json!([{ "id": "", "name": "A" }])).is_err());
        assert!(with(|value| value["name"] = json!("  ")).is_err());
        assert!(with(|value| value["id"] = json!("../x")).is_err());
        assert!(with(|value| value["global"] = json!({ "tint": "red" })).is_err());
        assert!(with(|value| value["source"] = json!({ "kind": "cloud" })).is_err());

        let dir = TempDir::new("project-large");
        let projects = dir.path().join("menu-maker/projects");
        fs::create_dir_all(&projects).expect("dir");
        fs::write(
            projects.join("big.json"),
            vec![b' '; (MAX_PROJECT_BYTES + 1) as usize],
        )
        .expect("write");
        let err = load_project(dir.path(), StoreKind::Project, "big").expect_err("large");
        assert!(err.to_string().contains("too large"), "{err}");
    }

    #[test]
    fn saving_drops_layers_that_say_nothing_and_members_listed_twice() {
        let dir = TempDir::new("project-tidy");
        let mut project = Project::new("Tidy");
        project.id = "tidy".to_string();
        project
            .kinds
            .insert("round.side".to_string(), LayerSettings::default());
        project
            .buttons
            .insert("GJ_playBtn_001.png".to_string(), LayerSettings::default());
        project.groups.push(UserGroup {
            id: "g".to_string(),
            name: "G".to_string(),
            members: vec!["a".to_string(), "b".to_string(), "a".to_string()],
            ..UserGroup::default()
        });
        save_project(dir.path(), StoreKind::Project, &project).expect("save");
        let loaded = load_project(dir.path(), StoreKind::Project, "tidy").expect("load");
        assert!(loaded.kinds.is_empty() && loaded.buttons.is_empty());
        // An empty group is kept: the user made it.
        assert_eq!(loaded.groups[0].members, ["a", "b"]);
    }

    #[test]
    fn a_preset_gives_a_project_its_layers_and_nothing_else() {
        let mut preset = Project::new("Neon");
        preset.global.tint = Setting::Set(Rgb([0, 255, 0]));
        preset.kinds.insert(
            "round.side".to_string(),
            LayerSettings {
                tint: Setting::Clear,
                ..LayerSettings::default()
            },
        );
        let mut project = Project::new("Mine");
        project.source = ProjectSource::Folder {
            path: "/packs/mine".to_string(),
        };
        project.buttons.insert(
            "GJ_playBtn_001.png".to_string(),
            LayerSettings {
                tint: Setting::Set(Rgb::BLACK),
                ..LayerSettings::default()
            },
        );
        let before = project.clone();
        project.apply_preset(&preset);
        assert_eq!(project.global, preset.global);
        assert_eq!(project.kinds, preset.kinds);
        assert!(project.buttons.is_empty());
        assert_eq!(
            (
                &project.id,
                &project.name,
                &project.source,
                &project.created_at
            ),
            (&before.id, &before.name, &before.source, &before.created_at)
        );
    }
    #[test]
    fn a_project_from_when_symbols_were_called_icons_is_read_and_written_with_the_new_names() {
        let head = |settings: Value, kinds: Value, button: Value| {
            json!({
                "schema": 1, "id": "old-names", "name": "Old names",
                "catalogVersion": "gd-2.2-1", "presetVersion": "2026.12-1",
                "global": settings,
                "kinds": kinds,
                "buttons": { "GJ_deleteBtn_001.png": button }
            })
        };
        let old = head(
            json!({
                "mode": "iconOnly",
                "icon": { "set": "lucide", "scale": 0.8 },
                "menuFx": { "icon": { "effects": { "stroke": { "none": true } } } },
                "states": { "off": { "icon": { "ref": "lucide:trash" } } }
            }),
            json!({
                "round.icon": { "tint": "#112233" },
                "round.iconText": { "tint": "#223344" },
                "square.threadIcon": { "tint": "#334455" },
                "long.icon": { "tint": "#445566" },
                "editor.squareIcon": { "tint": "#556677" },
                "object.icon": { "tint": "#667788" }
            }),
            json!({ "icon": { "ref": "lucide:trash" } }),
        );
        let new = head(
            json!({
                "mode": "symbolOnly",
                "symbol": { "set": "lucide", "scale": 0.8 },
                "menuFx": { "symbol": { "effects": { "stroke": { "none": true } } } },
                "states": { "off": { "symbol": { "ref": "lucide:trash" } } }
            }),
            json!({
                "round.symbol": { "tint": "#112233" },
                "round.symbolText": { "tint": "#223344" },
                "square.threadSymbol": { "tint": "#334455" },
                "long.symbol": { "tint": "#445566" },
                "editor.squareSymbol": { "tint": "#556677" },
                "object.symbol": { "tint": "#667788" }
            }),
            json!({ "symbol": { "ref": "lucide:trash" } }),
        );
        let read = Project::from_json(&old.to_string()).expect("old names");
        assert_eq!(
            read,
            Project::from_json(&new.to_string()).expect("new names")
        );
        // What was read is real: the settings are there, and every kind is one of the catalog.
        assert_eq!(read.global.mode, Setting::Set(ButtonMode::SymbolOnly));
        assert_eq!(read.global.symbol.set, Setting::Set("lucide".to_string()));
        assert_eq!(read.global.menu_fx.symbol.effects.len(), 1);
        assert_eq!(read.kinds.len(), 6);
        for id in read.kinds.keys() {
            assert!(catalog().kind(id).is_some(), "{id}");
        }
        // It is written with the new names only.
        let written = read.to_json().expect("json");
        assert!(written.contains("\"symbolOnly\"") && written.contains("\"round.symbol\""));
        assert!(
            !written.contains("icon") && !written.contains("Icon"),
            "{written}"
        );
        // A kind given by both names keeps what the new name says.
        let both = head(
            json!({}),
            json!({ "round.icon": { "tint": "#111111" }, "round.symbol": { "tint": "#222222" } }),
            json!({}),
        );
        let both = Project::from_json(&both.to_string()).expect("both");
        assert_eq!(both.kinds.len(), 1);
        assert_eq!(
            both.kinds["round.symbol"].tint,
            Setting::Set(Rgb::parse("#222222").expect("color"))
        );
    }
}
