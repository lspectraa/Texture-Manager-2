//! "Duplicate…" for an installed pack: a second pack with its own folder, name and id.

use std::collections::HashSet;
use std::ffi::OsStr;
use std::fs;
use std::path::Path;

use crate::core::discovery::is_reserved_output_dir_name;
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::pack_copy::{copy_pack, StagedFolder};
use crate::core::pack_installer::{
    installed_pack_summary, list_installed_packs, resolve_unlinked_pack_dir, InstalledPackSummary,
};

/// Copies the pack to a new folder in the library. `name` becomes the name of the copy; a number
/// is added when a pack or folder with that name exists. The original is not changed.
pub fn duplicate_installed_pack(
    pack_dir: &str,
    name: &str,
    layout: &GameFilesLayout,
) -> Result<InstalledPackSummary, AppError> {
    let pack = resolve_unlinked_pack_dir(pack_dir, layout)?;
    let taken = TakenNames::read(layout)?;
    let (name, folder) = taken.free_name(name.trim())?;

    let staged = StagedFolder::beside_packs(layout)?;
    copy_pack(&pack, staged.path())?;
    rename_pack_json(staged.path(), &name, &taken)?;

    let dest = layout.texture_loader_packs().join(folder);
    staged.move_to(&dest)?;
    installed_pack_summary(&dest)?.ok_or(AppError::InvalidOperation(
        "the copy was written but is not a usable pack folder",
    ))
}

/// Names and ids in the library, in lower case: folder names can differ only by case on Linux.
struct TakenNames {
    folders: HashSet<String>,
    names: HashSet<String>,
    ids: HashSet<String>,
}

impl TakenNames {
    fn read(layout: &GameFilesLayout) -> Result<Self, AppError> {
        let mut folders = HashSet::new();
        for entry in fs::read_dir(layout.texture_loader_packs())? {
            folders.insert(entry?.file_name().to_string_lossy().to_lowercase());
        }
        let mut names = HashSet::new();
        let mut ids = HashSet::new();
        for pack in list_installed_packs(layout)? {
            if let Some(metadata) = pack.metadata {
                names.insert(metadata.name.trim().to_lowercase());
                ids.insert(metadata.id.trim().to_lowercase());
            }
        }
        Ok(Self {
            folders,
            names,
            ids,
        })
    }

    /// The first of `name`, `name 2`, `name 3`… that is free, with its folder name.
    fn free_name(&self, name: &str) -> Result<(String, String), AppError> {
        if folder_name_for(name).is_empty() {
            return Err(AppError::InvalidPath(
                "enter a name with at least one letter or number for the copy",
            ));
        }
        let mut number = 1u32;
        loop {
            let candidate = numbered(name, " ", number);
            let folder = folder_name_for(&candidate);
            if !self.names.contains(&candidate.to_lowercase())
                && !self.folders.contains(&folder.to_lowercase())
                && !is_reserved_output_dir_name(OsStr::new(&folder))
            {
                return Ok((candidate, folder));
            }
            number += 1;
        }
    }

    /// `{id}-copy`, `{id}-copy-2`… A copy of a copy continues the same row.
    fn free_id(&self, id: &str) -> String {
        let base = match id.rsplit_once("-copy") {
            Some((base, rest))
                if !base.is_empty()
                    && (rest.is_empty()
                        || rest.strip_prefix('-').is_some_and(|number| {
                            !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit())
                        })) =>
            {
                base
            }
            _ => id,
        };
        let base = format!("{base}-copy");
        (1..)
            .map(|number| numbered(&base, "-", number))
            .find(|id| !self.ids.contains(&id.to_lowercase()))
            .unwrap_or(base)
    }
}

fn numbered(value: &str, separator: &str, number: u32) -> String {
    if number == 1 {
        value.to_string()
    } else {
        format!("{value}{separator}{number}")
    }
}

/// `name` without the characters that Windows does not allow in a folder name. Same rule as
/// `folderNameFromPackName` in the UI, and no dots or spaces at the ends.
fn folder_name_for(name: &str) -> String {
    name.chars()
        .filter(|c| !c.is_control() && !r#"<>:"/\|?*"#.contains(*c))
        .collect::<String>()
        .trim_matches(|c: char| c == '.' || c.is_whitespace())
        .to_string()
}

/// Gives the copy in `dir` its own name and id. Other `pack.json` fields stay. A pack without a
/// readable `pack.json` is known by its folder name only, so there is nothing to change.
fn rename_pack_json(dir: &Path, name: &str, taken: &TakenNames) -> Result<(), AppError> {
    let path = dir.join("pack.json");
    if !path.is_file() {
        return Ok(());
    }
    let Ok(serde_json::Value::Object(mut json)) = serde_json::from_slice(&fs::read(&path)?) else {
        return Ok(());
    };
    let id = json
        .get("id")
        .and_then(|id| id.as_str())
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .unwrap_or("pack");
    let id = taken.free_id(id);
    json.insert("id".to_string(), id.into());
    json.insert("name".to_string(), name.into());
    let text = serde_json::to_string_pretty(&json)
        .map_err(|err| AppError::ParseError(format!("failed to serialize pack.json: {err}")))?;
    // The copy of a write-protected file is write-protected too, so it is replaced.
    fs::remove_file(&path)?;
    fs::write(&path, format!("{text}\n"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::core::pack_test_support::{tree_bytes, write_sheet, TestLibrary};

    fn duplicate(
        library: &TestLibrary,
        pack: &Path,
        name: &str,
    ) -> Result<InstalledPackSummary, AppError> {
        duplicate_installed_pack(&pack.to_string_lossy(), name, &library.layout)
    }

    fn pack_json(pack: &Path) -> serde_json::Value {
        serde_json::from_slice(&fs::read(pack.join("pack.json")).expect("read")).expect("json")
    }

    fn pack_count(library: &TestLibrary) -> usize {
        fs::read_dir(library.layout.texture_loader_packs())
            .expect("read_dir")
            .count()
    }

    /// No staging folder is left beside `packs`.
    fn assert_only_packs(library: &TestLibrary) {
        let packs = library.layout.texture_loader_packs();
        let siblings: Vec<_> = fs::read_dir(packs.parent().expect("parent"))
            .expect("read_dir")
            .map(|entry| entry.expect("entry").path())
            .collect();
        assert_eq!(siblings, [packs]);
    }

    #[test]
    fn the_copy_has_its_own_folder_name_and_id() {
        let library = TestLibrary::new("duplicate");
        let pack = library.add_pack("Demo", "tester.demo");
        write_sheet(&pack.join("icons"), "player_01", &["player_01_001.png"]);
        fs::write(
            pack.join("pack.json"),
            r#"{"textureldr":"1.5.0","name":"Demo","id":"tester.demo","version":"2.1.0","author":"tester","credits":["a","b"]}"#,
        )
        .expect("pack.json");
        let before = tree_bytes(&pack);

        let copy = duplicate(&library, &pack, " Demo: night/day ").expect("duplicate");
        assert_eq!(copy.folder_name, "Demo nightday");
        let copy_dir = PathBuf::from(&copy.path);
        assert_eq!(copy_dir.parent(), pack.parent());
        assert_eq!(
            pack_json(&copy_dir),
            serde_json::json!({
                "textureldr": "1.5.0",
                "name": "Demo: night/day",
                "id": "tester.demo-copy",
                "version": "2.1.0",
                "author": "tester",
                "credits": ["a", "b"],
            })
        );

        assert_eq!(tree_bytes(&pack), before, "the original is unchanged");
        let mut original = before;
        let mut copied = tree_bytes(&copy_dir);
        original.remove(Path::new("pack.json"));
        copied.remove(Path::new("pack.json"));
        assert_eq!(copied, original);
        assert_only_packs(&library);
    }

    #[test]
    fn a_taken_name_gets_a_number() {
        let library = TestLibrary::new("duplicate-taken");
        let pack = library.add_pack("Demo", "tester.demo");
        // Not a pack, but the folder name is used.
        fs::create_dir(library.layout.texture_loader_packs().join("DEMO COPY")).expect("folder");

        let first = duplicate(&library, &pack, "Demo copy").expect("duplicate");
        let second = duplicate(&library, &pack, "demo").expect("duplicate");
        let third = duplicate(&library, Path::new(&first.path), "Demo copy").expect("duplicate");
        let of = |copy: &InstalledPackSummary| {
            let metadata = copy.metadata.clone().expect("metadata");
            (copy.folder_name.clone(), metadata.name, metadata.id)
        };
        let expected = |name: &str, id: &str| (name.to_string(), name.to_string(), id.to_string());
        assert_eq!(of(&first), expected("Demo copy 2", "tester.demo-copy"));
        assert_eq!(of(&second), expected("demo 2", "tester.demo-copy-2"));
        assert_eq!(of(&third), expected("Demo copy 3", "tester.demo-copy-3"));
        assert_eq!(pack_json(&pack)["id"], "tester.demo");
    }

    #[test]
    fn a_name_that_hides_the_pack_from_the_library_gets_a_number() {
        let library = TestLibrary::new("duplicate-reserved");
        let pack = library.add_pack("Demo", "tester.demo");
        let copy = duplicate(&library, &pack, "Split").expect("duplicate");
        assert_eq!(copy.folder_name, "Split 2");
    }

    #[test]
    fn unusable_names_are_refused() {
        let library = TestLibrary::new("duplicate-names");
        let pack = library.add_pack("Demo", "tester.demo");
        for name in ["", "  ", "..", "/", "...", "\u{7}"] {
            duplicate(&library, &pack, name).expect_err(name);
        }
        assert_eq!(pack_count(&library), 1);

        // A path is only a name.
        let copy = duplicate(&library, &pack, "../../escape").expect("duplicate");
        assert_eq!(copy.folder_name, "escape");
        assert_eq!(Path::new(&copy.path).parent(), pack.parent());
    }

    #[test]
    fn a_pack_without_a_readable_pack_json_is_copied_as_it_is() {
        let library = TestLibrary::new("duplicate-no-json");
        let pack = library.add_pack("Plain", "unused");
        fs::remove_file(pack.join("pack.json")).expect("remove");
        fs::write(pack.join("a.txt"), "a").expect("file");
        let copy = duplicate(&library, &pack, "Plain copy").expect("duplicate");
        assert_eq!(copy.metadata, None);
        assert_eq!(tree_bytes(Path::new(&copy.path)), tree_bytes(&pack));

        fs::write(pack.join("pack.json"), "{ not json").expect("file");
        let copy = duplicate(&library, &pack, "Broken copy").expect("duplicate");
        assert_eq!(tree_bytes(Path::new(&copy.path)), tree_bytes(&pack));
    }

    #[test]
    fn a_missing_id_is_filled_in() {
        let library = TestLibrary::new("duplicate-no-id");
        let pack = library.add_pack("Demo", "");
        let copy = duplicate(&library, &pack, "Demo copy").expect("duplicate");
        assert_eq!(copy.metadata.expect("metadata").id, "pack-copy");
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_copy_adds_nothing() {
        let library = TestLibrary::new("duplicate-links");
        let pack = library.add_pack("Demo", "tester.demo");
        std::os::unix::fs::symlink(library.base(), pack.join("linked")).expect("link");
        duplicate(&library, &pack, "Demo copy").expect_err("links are refused");
        assert_eq!(pack_count(&library), 1);
        assert_only_packs(&library);

        // A pack folder that is a link itself points somewhere else.
        let elsewhere = library.base().join("elsewhere");
        fs::create_dir(&elsewhere).expect("folder");
        let linked = library.layout.texture_loader_packs().join("Linked");
        std::os::unix::fs::symlink(&elsewhere, &linked).expect("link");
        duplicate(&library, &linked, "Linked copy").expect_err("linked pack");
    }

    #[cfg(unix)]
    #[test]
    fn a_write_protected_pack_json_can_be_renamed_in_the_copy() {
        use std::os::unix::fs::PermissionsExt;

        let library = TestLibrary::new("duplicate-readonly");
        let pack = library.add_pack("Demo", "tester.demo");
        fs::set_permissions(pack.join("pack.json"), fs::Permissions::from_mode(0o444))
            .expect("permissions");
        let copy = duplicate(&library, &pack, "Demo copy").expect("duplicate");
        assert_eq!(pack_json(Path::new(&copy.path))["name"], "Demo copy");
    }
}
