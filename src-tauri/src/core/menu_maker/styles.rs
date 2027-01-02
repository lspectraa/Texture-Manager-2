//! The saved styles of Menu FX, Mass FX and Icon FX.
//!
//! A style is a named set of effects: what the layer style editor holds. It is kept in the app's
//! data, `{game files}/menu-maker/styles/<id>.json`, so every menu and both FX tools can use it,
//! and it can be written to a JSON file anywhere and read back from one, to share it or move it
//! to another computer.
//!
//! The phone build has this file without the rest of Menu Maker (`phone.rs`), because Mass FX and
//! Icon FX are on the phone.
//!
//! Putting a style on a layer copies it ([`super::menu_fx::FxStack::of_style`]): a menu holds its
//! own effects and does not change when the saved style is edited or deleted later.
//!
//! The style inside a file is the style of Mass FX as it is, so a file made here can be read by
//! anything that reads those.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::now_rfc3339;
use super::store::{is_project_id, new_id, write_whole, MENU_MAKER_DIR};
use crate::core::errors::AppError;
use crate::core::mass_fx::style::{normalize_options, MassFxOptions, MassFxStyle};

pub const STYLE_SCHEMA: u32 = 1;
pub const STYLES_DIR: &str = "styles";
/// What a style file says it is, so a file of another kind is not taken for one.
pub const STYLE_FORMAT: &str = "tm2-menu-fx-style";
const MAX_STYLES: usize = 500;
/// A style with every effect and long gradients is a few kilobytes.
const MAX_STYLE_BYTES: u64 = 1024 * 1024;
const MAX_NAME_CHARS: usize = 80;

/// A style in the library, and the content of a style file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedStyle {
    #[serde(default = "style_format")]
    pub format: String,
    pub schema: u32,
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub style: MassFxStyle,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
    /// Keys this version does not know, kept and written back.
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

fn style_format() -> String {
    STYLE_FORMAT.to_string()
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::ParseError(message.into())
}

fn clean_name(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME_CHARS {
        return Err(invalid("a style needs a name of up to 80 characters"));
    }
    if name.chars().any(char::is_control) {
        return Err(invalid(
            "a style's name has a character that cannot be shown",
        ));
    }
    Ok(name.to_string())
}

/// The style with every value brought into the range the effects take, or why it is not one.
fn usable(style: &MassFxStyle) -> Result<MassFxStyle, AppError> {
    normalize_options(MassFxOptions {
        style: style.clone(),
        ..MassFxOptions::default()
    })
    .map(|options| options.style)
    .map_err(|why| invalid(why.to_string()))
}

fn styles_dir(root: &Path) -> PathBuf {
    root.join(MENU_MAKER_DIR).join(STYLES_DIR)
}

fn style_path(root: &Path, id: &str) -> Result<PathBuf, AppError> {
    if !is_project_id(id) {
        return Err(AppError::InvalidPath("not the id of a saved style"));
    }
    Ok(styles_dir(root).join(format!("{id}.json")))
}

fn read_limited(path: &Path) -> Result<String, AppError> {
    if fs::metadata(path)?.len() > MAX_STYLE_BYTES {
        return Err(invalid("this file is too large to be a style"));
    }
    Ok(fs::read_to_string(path)?)
}

/// Reads a style file: one this app wrote, or a style of Mass FX on its own.
fn parse(text: &str) -> Result<SavedStyle, AppError> {
    let value: Value = serde_json::from_str(text)
        .map_err(|err| invalid(format!("this file is not a style: {err}")))?;
    let Some(map) = value.as_object() else {
        return Err(invalid("this file is not a style"));
    };
    let mut saved = if map.contains_key("style") {
        if let Some(schema) = map.get("schema").and_then(Value::as_u64) {
            if schema > u64::from(STYLE_SCHEMA) {
                return Err(invalid(
                    "this style was saved by a newer version of the app",
                ));
            }
        }
        if let Some(format) = map.get("format").and_then(Value::as_str) {
            if format != STYLE_FORMAT {
                return Err(invalid("this file is not a Menu FX style"));
            }
        }
        serde_json::from_value::<SavedStyle>(value)
            .map_err(|err| invalid(format!("this file is not a style: {err}")))?
    } else if map.contains_key("effects") || map.contains_key("blending") {
        // The style alone, as the layer style editor holds it.
        SavedStyle {
            format: style_format(),
            schema: STYLE_SCHEMA,
            id: String::new(),
            name: String::new(),
            style: serde_json::from_value(value)
                .map_err(|err| invalid(format!("this file is not a style: {err}")))?,
            created_at: String::new(),
            updated_at: String::new(),
            extra: BTreeMap::new(),
        }
    } else {
        return Err(invalid("this file is not a style"));
    };
    saved.style = usable(&saved.style)?;
    Ok(saved)
}

fn to_json(style: &SavedStyle) -> Result<Vec<u8>, AppError> {
    let mut text = serde_json::to_vec_pretty(style)
        .map_err(|err| invalid(format!("the style cannot be written: {err}")))?;
    text.push(b'\n');
    Ok(text)
}

/// Saves a style in the library. With an `id` the style of that id is replaced and keeps its
/// date of creation; without one the style is new.
pub fn save_style(
    root: &Path,
    id: Option<&str>,
    name: &str,
    style: &MassFxStyle,
) -> Result<SavedStyle, AppError> {
    let name = clean_name(name)?;
    let style = usable(style)?;
    let now = now_rfc3339();
    let (id, created_at, extra) = match id {
        Some(id) => {
            let old = load_style(root, id)?;
            (old.id, old.created_at, old.extra)
        }
        None => {
            let count = fs::read_dir(styles_dir(root)).map_or(0, |entries| entries.count());
            if count >= MAX_STYLES {
                return Err(AppError::InvalidOperation(
                    "the style library is full; delete a style first",
                ));
            }
            (new_id(&name), now.clone(), BTreeMap::new())
        }
    };
    let saved = SavedStyle {
        format: style_format(),
        schema: STYLE_SCHEMA,
        id,
        name,
        style,
        created_at,
        updated_at: now,
        extra,
    };
    write_whole(&style_path(root, &saved.id)?, &to_json(&saved)?)?;
    Ok(saved)
}

pub fn load_style(root: &Path, id: &str) -> Result<SavedStyle, AppError> {
    let path = style_path(root, id)?;
    if !path.is_file() {
        return Err(AppError::InvalidPath(
            "there is no saved style with this id",
        ));
    }
    let mut saved = parse(&read_limited(&path)?)?;
    // The file name is the id: a file copied in by hand is found under its name.
    saved.id = id.to_string();
    Ok(saved)
}

/// The saved styles by name. A file that cannot be read as a style is left out.
pub fn list_styles(root: &Path) -> Vec<SavedStyle> {
    let Ok(entries) = fs::read_dir(styles_dir(root)) else {
        return Vec::new();
    };
    let mut styles: Vec<SavedStyle> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let id = name.strip_suffix(".json")?;
            load_style(root, id).ok()
        })
        .take(MAX_STYLES)
        .collect();
    styles.sort_by(|a, b| (a.name.to_lowercase(), &a.id).cmp(&(b.name.to_lowercase(), &b.id)));
    styles
}

pub fn delete_style(root: &Path, id: &str) -> Result<(), AppError> {
    let path = style_path(root, id)?;
    if !path.is_file() {
        return Err(AppError::InvalidPath(
            "there is no saved style with this id",
        ));
    }
    Ok(fs::remove_file(path)?)
}

/// Writes a saved style to `file`, a JSON file anywhere the user chose. The file holds the name
/// and the style, and nothing of this computer.
pub fn export_style(root: &Path, id: &str, file: &Path) -> Result<(), AppError> {
    let saved = load_style(root, id)?;
    if !file.is_absolute() || file.is_dir() {
        return Err(AppError::InvalidPath("choose a file to save the style to"));
    }
    let is_json = file
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("json"));
    if !is_json {
        return Err(AppError::InvalidPath("a style is saved as a .json file"));
    }
    // The library's own folder is not a place to export to: its files are named by id.
    if file.starts_with(styles_dir(root)) {
        return Err(AppError::InvalidPath(
            "choose a folder outside the app's own style library",
        ));
    }
    let shared = SavedStyle {
        id: String::new(),
        ..saved
    };
    write_whole(file, &to_json(&shared)?)
}

/// Reads a style from a JSON file and adds it to the library as a new style. A file without a
/// name gets the file's name.
pub fn import_style(root: &Path, file: &Path) -> Result<SavedStyle, AppError> {
    if !file.is_absolute() || !file.is_file() {
        return Err(AppError::InvalidPath("choose a style file to open"));
    }
    let read = parse(&read_limited(file)?)?;
    let name = if read.name.trim().is_empty() {
        file.file_stem()
            .map(|stem| stem.to_string_lossy().to_string())
            .unwrap_or_default()
    } else {
        read.name.clone()
    };
    let name: String = name.trim().chars().take(MAX_NAME_CHARS).collect();
    let name = if name.is_empty() { "Style" } else { &name };
    save_style(root, None, name, &read.style)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::core::mass_fx::style::{Effect, EffectKind, StrokeEffect};
    use crate::core::menu_maker::test_support::TempDir;

    fn glow_and_stroke() -> MassFxStyle {
        MassFxStyle {
            effects: vec![
                Effect::Stroke(StrokeEffect {
                    size: 5,
                    color: [10, 20, 30],
                    ..StrokeEffect::default()
                }),
                Effect::with_defaults(EffectKind::OuterGlow),
            ],
            ..MassFxStyle::default()
        }
    }

    #[test]
    fn a_style_is_saved_listed_changed_and_deleted() {
        let dir = TempDir::new("styles-store");
        assert!(list_styles(dir.path()).is_empty());
        let saved =
            save_style(dir.path(), None, "  Neon line ", &glow_and_stroke()).expect("saved");
        assert_eq!(saved.name, "Neon line");
        assert!(saved.id.starts_with("neon-line-"), "{}", saved.id);
        assert_eq!(saved.style, glow_and_stroke());
        let other = save_style(dir.path(), None, "aqua", &MassFxStyle::default()).expect("saved");
        assert_ne!(other.id, saved.id);

        let names: Vec<String> = list_styles(dir.path())
            .into_iter()
            .map(|style| style.name)
            .collect();
        assert_eq!(names, ["aqua", "Neon line"]);
        assert_eq!(load_style(dir.path(), &saved.id).expect("loaded"), saved);

        // Saved again under its id: the same style with a new name and new effects.
        let changed = save_style(dir.path(), Some(&saved.id), "Line", &MassFxStyle::default())
            .expect("changed");
        assert_eq!(
            (changed.id.as_str(), changed.name.as_str()),
            (saved.id.as_str(), "Line")
        );
        assert_eq!(changed.created_at, saved.created_at);
        assert!(changed.style.effects.is_empty());
        assert_eq!(list_styles(dir.path()).len(), 2);

        delete_style(dir.path(), &saved.id).expect("deleted");
        assert!(load_style(dir.path(), &saved.id).is_err());
        assert!(delete_style(dir.path(), &saved.id).is_err());
        assert_eq!(list_styles(dir.path()).len(), 1);
    }

    /// A file as Menu Maker wrote it before Mass FX and Icon FX used the library. Those read and
    /// write the same files, so this one has to stay readable, with what it says.
    #[test]
    fn a_style_saved_by_menu_maker_is_read_and_replaced_as_it_is() {
        let dir = TempDir::new("styles-menu-maker");
        fs::create_dir_all(styles_dir(dir.path())).unwrap();
        let path = styles_dir(dir.path()).join("gold-bevel-0a1b2c3d.json");
        let file = json!({
            "format": "tm2-menu-fx-style",
            "schema": 1,
            "id": "gold-bevel-0a1b2c3d",
            "name": "Gold bevel",
            "style": {
                "blending": { "fillOpacity": 80 },
                "globalLight": { "angle": 120, "altitude": 45 },
                "effects": [
                    { "type": "bevelEmboss", "enabled": true, "size": 180 },
                    { "type": "dropShadow", "enabled": false, "distance": 900 }
                ]
            },
            "createdAt": "2026-12-31T19:04:00Z",
            "updatedAt": "2026-12-31T19:04:00Z",
            "note": "a key of a later version"
        });
        fs::write(&path, file.to_string()).unwrap();

        let listed = list_styles(dir.path());
        assert_eq!(listed.len(), 1);
        let gold = &listed[0];
        assert_eq!(gold.name, "Gold bevel");
        assert_eq!(gold.style.blending.fill_opacity, 80);
        assert_eq!(gold.style.global_light.angle, 120);
        // Values over the limit of Icon FX, and an effect that is off, are kept as they are.
        assert!(
            matches!(&gold.style.effects[..], [Effect::BevelEmboss(bevel), Effect::DropShadow(shadow)]
                if bevel.size == 180 && shadow.distance == 900 && !shadow.enabled),
            "{:?}",
            gold.style.effects
        );
        // Listing writes nothing.
        assert_eq!(fs::read_to_string(&path).unwrap(), file.to_string());

        let replaced = save_style(dir.path(), Some(&gold.id), "Gold bevel", &glow_and_stroke())
            .expect("replaced");
        assert_eq!(replaced.id, gold.id);
        assert_eq!(replaced.created_at, "2026-12-31T19:04:00Z");
        assert_eq!(replaced.extra["note"], "a key of a later version");
        assert_eq!(list_styles(dir.path()), [replaced]);
    }

    #[test]
    fn two_styles_can_have_one_name() {
        let dir = TempDir::new("styles-one-name");
        let first = save_style(dir.path(), None, "Neon", &glow_and_stroke()).expect("saved");
        let second = save_style(dir.path(), None, "Neon", &MassFxStyle::default()).expect("saved");
        assert_ne!(first.id, second.id);
        assert_eq!(list_styles(dir.path()).len(), 2);
        assert_eq!(load_style(dir.path(), &first.id).expect("loaded"), first);
    }

    #[test]
    fn a_style_that_cannot_be_used_or_named_is_refused() {
        let dir = TempDir::new("styles-refused");
        let style = glow_and_stroke();
        for name in ["", "   ", &"a".repeat(81), "a\nb"] {
            assert!(
                save_style(dir.path(), None, name, &style).is_err(),
                "{name:?}"
            );
        }
        // More strokes than a style holds.
        let many = MassFxStyle {
            effects: vec![Effect::with_defaults(EffectKind::OuterGlow); 2],
            ..MassFxStyle::default()
        };
        assert!(save_style(dir.path(), None, "Many", &many).is_err());
        // An id that is not one, and one that is not there.
        for id in ["../x", "", "A", "a/b", "gone-1"] {
            assert!(
                save_style(dir.path(), Some(id), "Name", &style).is_err(),
                "{id}"
            );
            assert!(load_style(dir.path(), id).is_err(), "{id}");
            assert!(delete_style(dir.path(), id).is_err(), "{id}");
        }
        assert!(list_styles(dir.path()).is_empty());
    }

    #[test]
    fn a_style_goes_to_a_file_and_comes_back_from_one() {
        let dir = TempDir::new("styles-file");
        let other_computer = TempDir::new("styles-file-other");
        let saved = save_style(dir.path(), None, "Neon line", &glow_and_stroke()).expect("saved");
        let file = dir.path().join("shared").join("neon.json");
        export_style(dir.path(), &saved.id, &file).expect("exported");

        // The file names what it is and holds the style, and no id or folder of this computer.
        let text = fs::read_to_string(&file).expect("file");
        let value: Value = serde_json::from_str(&text).expect("json");
        assert_eq!(value["format"], STYLE_FORMAT);
        assert_eq!(value["schema"], 1);
        assert_eq!(value["name"], "Neon line");
        assert_eq!(value["id"], "");
        assert_eq!(value["style"]["effects"][0]["type"], "stroke");
        assert!(!text.contains(&dir.path().to_string_lossy().to_string()));

        let read = import_style(other_computer.path(), &file).expect("imported");
        assert_eq!(read.name, "Neon line");
        assert_eq!(read.style, glow_and_stroke());
        assert_ne!(read.id, saved.id);
        // Read twice, it is there twice: an import never replaces a style.
        import_style(other_computer.path(), &file).expect("imported");
        assert_eq!(list_styles(other_computer.path()).len(), 2);

        // Where a style cannot be exported to.
        assert!(export_style(dir.path(), &saved.id, Path::new("neon.json")).is_err());
        assert!(export_style(dir.path(), &saved.id, &dir.path().join("neon.txt")).is_err());
        assert!(export_style(dir.path(), &saved.id, dir.path()).is_err());
        let inside = styles_dir(dir.path()).join("neon.json");
        assert!(export_style(dir.path(), &saved.id, &inside).is_err());
        assert!(export_style(dir.path(), "gone-1", &file).is_err());
    }

    #[test]
    fn a_file_is_read_as_a_style_only_when_it_is_one() {
        let dir = TempDir::new("styles-import");
        let write = |name: &str, value: Value| {
            let path = dir.path().join(name);
            fs::write(&path, value.to_string()).unwrap();
            path
        };
        // A style of Mass FX on its own: the name is the file's.
        let bare = write("glow.json", json!({ "effects": [{ "type": "outerGlow" }] }));
        let read = import_style(dir.path(), &bare).expect("imported");
        assert_eq!(read.name, "glow");
        assert_eq!(read.style.effects.len(), 1);
        // Values out of range are brought into range, as the editor does.
        let wide = write(
            "wide.json",
            json!({ "name": "Wide", "schema": 1, "style": { "effects": [{ "type": "stroke", "size": 60000 }] } }),
        );
        let read = import_style(dir.path(), &wide).expect("imported");
        assert!(
            matches!(&read.style.effects[0], Effect::Stroke(stroke) if stroke.size < 60000),
            "{:?}",
            read.style.effects
        );

        let refused = [
            write(
                "newer.json",
                json!({ "schema": 2, "name": "N", "style": {} }),
            ),
            write(
                "other.json",
                json!({ "format": "something-else", "schema": 1, "name": "N", "style": {} }),
            ),
            write(
                "project.json",
                json!({ "schema": 1, "id": "t", "name": "T", "global": {} }),
            ),
            write("list.json", json!([1, 2, 3])),
            write(
                "many.json",
                json!({ "effects": [{ "type": "satin" }, { "type": "satin" }] }),
            ),
            write(
                "unknown.json",
                json!({ "effects": [{ "type": "sparkle" }] }),
            ),
        ];
        for path in &refused {
            assert!(import_style(dir.path(), path).is_err(), "{path:?}");
        }
        let not_json = dir.path().join("text.json");
        fs::write(&not_json, "not json").unwrap();
        assert!(import_style(dir.path(), &not_json).is_err());
        let large = dir.path().join("large.json");
        fs::write(&large, vec![b' '; (MAX_STYLE_BYTES + 1) as usize]).unwrap();
        assert!(import_style(dir.path(), &large).is_err());
        assert!(import_style(dir.path(), &dir.path().join("gone.json")).is_err());
        assert!(import_style(dir.path(), Path::new("glow.json")).is_err());
        assert_eq!(list_styles(dir.path()).len(), 2);
    }
}
