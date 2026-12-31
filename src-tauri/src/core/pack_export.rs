//! "Export zip…" for an installed pack: one local zip file, at the path the user picked.
//!
//! The files are at the top of the zip, where Texture Loader expects them. The zip comment
//! names the pack folder, so that installing the zip here restores the same pack whatever the
//! zip is called and however the pack is laid out.

use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use zip::{ZipArchive, ZipWriter};

use crate::core::discovery::is_reserved_output_dir_name;
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::mobile_fs::{write_zip_entries, ZipWalkEntry, ZIP_WRITE_BUFFER_BYTES};
use crate::core::pack_installer::resolve_unlinked_pack_dir;
use crate::core::pack_tree::{slash_path, PackTree};
use crate::core::safe_fs::{
    ensure_sibling_file_name, parse_user_absolute_path, shorten_path_for_display,
};

/// Start of the zip comment. The folder name of the pack follows.
const EXPORT_COMMENT_PREFIX: &str = "Texture Manager 2 pack: ";

/// Writes the pack to `zip_path` and returns the path of the zip. The pack is not changed, and
/// a file that is already at `zip_path` is only replaced by a complete zip.
pub fn export_installed_pack_zip(
    pack_dir: &str,
    zip_path: &str,
    layout: &GameFilesLayout,
) -> Result<PathBuf, AppError> {
    let pack = resolve_unlinked_pack_dir(pack_dir, layout)?;
    let dest = zip_destination(parse_user_absolute_path(zip_path)?)?;
    ensure_outside_pack(&dest, &pack)?;
    let tree = PackTree::read_complete(&pack)?;

    let mut entries: Vec<ZipWalkEntry> = tree
        .folders
        .iter()
        .map(|folder| ZipWalkEntry::Directory(format!("{}/", slash_path(folder))))
        .collect();
    for file in tree.files {
        entries.push(ZipWalkEntry::File {
            name: slash_path(&file.relative),
            len: fs::metadata(&file.path)?.len(),
            path: file.path,
        });
    }

    let partial = PartialFile::beside(&dest)?;
    let folder_name = pack.file_name().unwrap_or_default().to_string_lossy();
    write_pack_zip(&partial.path, &entries, &folder_name)?;
    partial.finish(&dest)?;
    Ok(dest)
}

/// The folder name recorded in a zip written by [`export_installed_pack_zip`]. The comment is
/// untrusted, so anything that is not a plain folder name is ignored.
pub(crate) fn exported_pack_folder(zip_path: &Path) -> Option<String> {
    let archive = ZipArchive::new(File::open(zip_path).ok()?).ok()?;
    let comment = std::str::from_utf8(archive.comment()).ok()?;
    let name = comment.strip_prefix(EXPORT_COMMENT_PREFIX)?;
    let usable = ensure_sibling_file_name(name).is_ok()
        && !name.contains(char::is_control)
        && !is_reserved_output_dir_name(name.as_ref());
    usable.then(|| name.to_string())
}

fn write_pack_zip(
    path: &Path,
    entries: &[ZipWalkEntry],
    folder_name: &str,
) -> Result<(), AppError> {
    let zip_error =
        |err: &dyn std::fmt::Display| AppError::IoError(format!("failed to write the zip: {err}"));
    let file = OpenOptions::new().write(true).truncate(true).open(path)?;
    let mut zip = ZipWriter::new(BufWriter::with_capacity(ZIP_WRITE_BUFFER_BYTES, file));
    zip.set_comment(format!("{EXPORT_COMMENT_PREFIX}{folder_name}"))
        .map_err(|err| zip_error(&err))?;
    write_zip_entries(&mut zip, entries)?;
    let mut writer = zip.finish().map_err(|err| zip_error(&err))?;
    // Dropping a BufWriter would ignore a failed write, such as on a full disk.
    writer.flush().map_err(|err| zip_error(&err))
}

/// Save dialogs can return a name without the extension, and only `.zip` can be installed.
/// Android commits exactly the path it handed out, so it stays as it is there.
fn zip_destination(path: PathBuf) -> Result<PathBuf, AppError> {
    let is_zip = path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("zip"));
    let dest = if is_zip || cfg!(target_os = "android") {
        path
    } else {
        let mut name = path
            .file_name()
            .ok_or(AppError::InvalidPath("choose a file name for the zip"))?
            .to_os_string();
        name.push(".zip");
        let dest = path.with_file_name(name);
        // The dialog asked about the name without the extension, not about this file.
        if dest.exists() {
            return Err(AppError::IoError(format!(
                "`{}` already exists. Choose another name",
                shorten_path_for_display(&dest)
            )));
        }
        dest
    };
    if dest.is_dir() {
        return Err(AppError::InvalidPath("a folder already has this name"));
    }
    Ok(dest)
}

fn ensure_outside_pack(dest: &Path, pack: &Path) -> Result<(), AppError> {
    let parent = dest
        .parent()
        .filter(|parent| parent.is_dir())
        .ok_or(AppError::InvalidPath(
            "the folder for the zip does not exist",
        ))?;
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    if real(parent).starts_with(real(pack)) {
        return Err(AppError::InvalidOperation(
            "choose a place outside the pack folder for the zip",
        ));
    }
    Ok(())
}

/// A new, hidden file next to the final one. It is removed unless [`Self::finish`] succeeds.
struct PartialFile {
    path: PathBuf,
}

impl PartialFile {
    fn beside(dest: &Path) -> Result<Self, AppError> {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_nanos());
        let path = dest.with_file_name(format!(".tm2-export-{nanos}.partial"));
        // `create_new` also refuses a link that is already there.
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
        Ok(Self { path })
    }

    fn finish(self, dest: &Path) -> Result<(), AppError> {
        fs::rename(&self.path, dest)?;
        Ok(())
    }
}

impl Drop for PartialFile {
    fn drop(&mut self) {
        // Already gone after a successful `finish`.
        let _ = fs::remove_file(&self.path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::pack_installer::{
        discover_pack_install, install_pack_plan, InstallPackOptions, InstallPlan,
    };
    use crate::core::pack_test_support::{tree_bytes, write_sheet, TestLibrary};

    fn export(library: &TestLibrary, pack: &Path, zip: &Path) -> Result<PathBuf, AppError> {
        export_installed_pack_zip(
            &pack.to_string_lossy(),
            &zip.to_string_lossy(),
            &library.layout,
        )
    }

    fn discover(library: &TestLibrary, zip: &Path) -> InstallPlan {
        discover_pack_install(&zip.to_string_lossy(), &library.layout).expect("discover")
    }

    /// A pack that discovery alone would split up: its subfolders look like packs of their own.
    fn add_layered_pack(library: &TestLibrary, folder: &str, id: &str) -> PathBuf {
        let pack = library.add_pack(folder, id);
        write_sheet(&pack, "GJ_GameSheet03-uhd", &["a_001.png", "b_001.png"]);
        write_sheet(&pack.join("icons"), "player_01-uhd", &["player_01_001.png"]);
        write_sheet(&pack.join("Extra trails"), "streaks", &["streak.png"]);
        fs::create_dir_all(pack.join("empty")).expect("folder");
        fs::write(pack.join("notes – ü.txt"), "läuft").expect("file");
        pack
    }

    #[test]
    fn an_exported_pack_installs_again_with_the_same_content() {
        let library = TestLibrary::new("export-roundtrip");
        let pack = add_layered_pack(&library, "Demo Pack", "tester.demo");
        let before = tree_bytes(&pack);

        // The user can rename the zip.
        let zip = library.base().join("renamed.zip");
        assert_eq!(export(&library, &pack, &zip).expect("export"), zip);
        assert_eq!(tree_bytes(&pack), before, "the pack is unchanged");

        fs::remove_dir_all(&pack).expect("remove pack");
        let plan = discover(&library, &zip);
        assert_eq!(plan.units.len(), 1);
        assert_eq!(plan.units[0].destination_path, pack.to_string_lossy());
        assert_eq!(plan.units[0].label, "Demo Pack");

        let ids = [plan.units[0].id.clone()];
        let result = install_pack_plan(
            &plan,
            &ids,
            &library.layout,
            &InstallPackOptions::default(),
            |_| {},
        )
        .expect("install");
        assert_eq!((result.installed, result.skipped), (1, 0));

        let mut after = tree_bytes(&pack);
        let mut before = before;
        // The installer writes pack.json again, so its formatting can differ.
        let parsed = |tree: &mut std::collections::BTreeMap<PathBuf, Option<Vec<u8>>>| {
            let bytes = tree
                .remove(Path::new("pack.json"))
                .flatten()
                .expect("pack.json");
            serde_json::from_slice::<serde_json::Value>(&bytes).expect("json")
        };
        assert_eq!(parsed(&mut after), parsed(&mut before));
        assert_eq!(after, before);
    }

    #[test]
    fn a_pack_without_pack_json_installs_again_as_one_pack() {
        let library = TestLibrary::new("export-no-json");
        let pack = add_layered_pack(&library, "Plain", "unused");
        fs::remove_file(pack.join("pack.json")).expect("remove");
        fs::create_dir_all(pack.join("mods")).expect("folder");

        let zip = library.base().join("Plain.zip");
        export(&library, &pack, &zip).expect("export");
        let plan = discover(&library, &zip);
        assert_eq!(plan.units.len(), 1);
        assert_eq!(plan.units[0].destination_path, pack.to_string_lossy());
        assert_eq!(plan.units[0].metadata, None);
    }

    #[test]
    fn files_are_at_the_top_of_the_zip() {
        let library = TestLibrary::new("export-layout");
        let pack = library.add_pack("Demo", "tester.demo");
        fs::create_dir_all(pack.join("icons")).expect("folder");
        fs::write(pack.join("icons").join("a.txt"), "a").expect("file");
        let zip = library.base().join("Demo.zip");
        export(&library, &pack, &zip).expect("export");

        let archive = ZipArchive::new(File::open(&zip).expect("open")).expect("zip");
        let mut names: Vec<_> = archive
            .file_names()
            .map(|name| name.expect("name").into_owned())
            .collect();
        names.sort();
        assert_eq!(names, ["icons/", "icons/a.txt", "pack.json"]);
    }

    #[test]
    fn a_missing_extension_is_added_but_never_replaces_another_file() {
        let library = TestLibrary::new("export-extension");
        let pack = library.add_pack("Demo", "tester.demo");
        let chosen = library.base().join("My v1.2 export");
        let expected = library.base().join("My v1.2 export.zip");
        assert_eq!(export(&library, &pack, &chosen).expect("export"), expected);

        fs::write(&expected, "other").expect("file");
        export(&library, &pack, &chosen).expect_err("already exists");
        assert_eq!(fs::read(&expected).expect("read"), b"other");
        // The dialog confirmed this name, so it is replaced.
        export(&library, &pack, &expected).expect("export");
        assert_ne!(fs::read(&expected).expect("read"), b"other");
    }

    #[test]
    fn refuses_a_zip_inside_the_pack_and_folders_that_are_not_installed_packs() {
        let library = TestLibrary::new("export-refuse");
        let pack = library.add_pack("Demo", "tester.demo");
        fs::create_dir_all(pack.join("sub")).expect("folder");
        let before = tree_bytes(&pack);
        export(&library, &pack, &pack.join("Demo.zip")).expect_err("inside the pack");
        export(&library, &pack, &pack.join("sub").join("Demo.zip")).expect_err("inside the pack");
        assert_eq!(tree_bytes(&pack), before);

        let outside = library.base().join("elsewhere");
        fs::create_dir_all(&outside).expect("folder");
        let zip = library.base().join("x.zip");
        export(&library, &outside, &zip).expect_err("not a pack");
        export(&library, &pack.join("sub"), &zip).expect_err("not a pack");
        assert!(!zip.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_export_leaves_no_file_and_keeps_the_old_zip() {
        let library = TestLibrary::new("export-links");
        let pack = library.add_pack("Demo", "tester.demo");
        let secret = library.base().join("secret.txt");
        fs::write(&secret, "secret").expect("file");
        std::os::unix::fs::symlink(&secret, pack.join("linked.txt")).expect("link");
        let folder = library.base().join("exports");
        fs::create_dir_all(&folder).expect("folder");
        let zip = folder.join("Demo.zip");
        fs::write(&zip, "previous export").expect("file");

        export(&library, &pack, &zip).expect_err("links are refused");
        assert_eq!(fs::read(&zip).expect("read"), b"previous export");
        assert_eq!(fs::read_dir(&folder).expect("read_dir").count(), 1);
    }

    #[test]
    fn a_partial_zip_is_removed_when_writing_fails() {
        let library = TestLibrary::new("export-partial");
        let zip = library.base().join("Demo.zip");
        let partial = PartialFile::beside(&zip).expect("partial");
        let entries = [ZipWalkEntry::File {
            name: "gone.png".to_string(),
            path: library.base().join("gone.png"),
            len: 1,
        }];
        write_pack_zip(&partial.path, &entries, "Demo").expect_err("missing file");
        let path = partial.path.clone();
        assert!(path.exists());
        drop(partial);
        assert!(!path.exists());
        assert!(!zip.exists());
    }

    #[test]
    fn the_recorded_folder_name_must_be_a_plain_name() {
        let library = TestLibrary::new("export-comment");
        let zip = library.base().join("crafted.zip");
        for (name, expected) in [
            ("Demo Pack", Some("Demo Pack")),
            ("../../escape", None),
            ("/etc", None),
            ("a\\b", None),
            ("C:", None),
            ("..", None),
            ("", None),
            ("bad\nname", None),
            ("Split", None),
        ] {
            fs::write(&zip, "").expect("file");
            write_pack_zip(&zip, &[], name).expect("zip");
            assert_eq!(exported_pack_folder(&zip).as_deref(), expected, "{name:?}");
        }
        fs::write(&zip, "not a zip").expect("file");
        assert_eq!(exported_pack_folder(&zip), None);
    }
}
