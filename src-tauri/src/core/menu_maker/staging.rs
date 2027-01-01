//! Puts a generated pack into its folder as a whole, or not at all.
//!
//! A run writes its files into a hidden folder inside the output folder ([`Staging`]). When all
//! of them are there, the files of the project's earlier pack are moved out and the new ones in.
//! Moving is renaming: it needs no room on the disk, and every step is undone when one fails. A
//! run that is cancelled or fails has not changed a file of the output folder.
//!
//! The hidden folder is inside the output folder and not beside it: there it is on the same
//! volume in every case, also when the output folder is a drive of its own, and in the only
//! place the user gave the app to write to.
//!
//! The provenance file of a pack lists its files with their hashes. Only those are ever taken
//! away ([`EarlierPack`]): a file the app did not write, or one that was changed since, stops
//! the run before it begins.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use rayon::prelude::*;
use serde::Deserialize;

use super::credits::PROVENANCE_FILE;
use crate::core::errors::AppError;
use crate::core::safe_fs::path_from_slashes;
use crate::core::sprite_index::file_sha256_hex;

const STAGING_PREFIX: &str = ".tm2-menu-maker-";
const STAGING_SUFFIX: &str = ".partial";
/// The new pack, in the hidden folder.
const NEW_DIR: &str = "new";
/// The files of the earlier pack, in the hidden folder, while the new ones are moved in.
const REPLACED_DIR: &str = "replaced";

const NOT_EMPTY_MESSAGE: &str =
    "the output folder already has files in it; choose an empty folder or a new one";
const CHANGED_MESSAGE: &str =
    "files in the output folder were added or changed since its pack was generated, and a new pack would replace them; move them away or choose another folder";

/// `sha256:` and the hash of a file, as the provenance file has it.
pub fn file_hash(path: &Path) -> Result<String, AppError> {
    Ok(format!("sha256:{}", file_sha256_hex(path)?))
}

/// Whether `path` is the hidden folder of a run.
pub(super) fn is_staging(path: &Path) -> bool {
    let named = path
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with(STAGING_PREFIX) && name.ends_with(STAGING_SUFFIX));
    named && fs::symlink_metadata(path).is_ok_and(|found| found.is_dir())
}

/// Whether `path` was left behind by a run that ended with the app, with nothing in it that is
/// not made again: no file of an earlier pack.
fn is_abandoned(path: &Path) -> bool {
    is_staging(path)
        && match fs::read_dir(path.join(REPLACED_DIR)) {
            Ok(mut replaced) => replaced.next().is_none(),
            Err(err) => err.kind() == std::io::ErrorKind::NotFound,
        }
}

/// Whether every folder from `target` down to `file` is a real folder or is not there. A link
/// would lead out of the output folder.
fn in_real_folders(target: &Path, file: &Path) -> bool {
    file.ancestors()
        .skip(1)
        .filter(|folder| !folder.as_os_str().is_empty())
        .all(|folder| match fs::symlink_metadata(target.join(folder)) {
            Ok(found) => found.is_dir(),
            Err(err) => err.kind() == std::io::ErrorKind::NotFound,
        })
}

/// What is read of the provenance file.
#[derive(Deserialize)]
struct Record {
    project: RecordProject,
    files: BTreeMap<String, String>,
}

#[derive(Deserialize)]
struct RecordProject {
    id: String,
}

/// The files of a project's earlier pack that are in its output folder, as they were written.
#[derive(Debug, Default)]
pub struct EarlierPack {
    /// Relative to the output folder. The provenance file is the first: without it the folder
    /// does not pass for a whole pack.
    files: Vec<PathBuf>,
}

impl EarlierPack {
    /// The earlier pack in `target`: nothing when the folder is new or empty. Refuses a folder
    /// with anything else in it, and a pack with a file that was changed.
    pub fn in_folder(target: &Path, project_id: &str) -> Result<Self, AppError> {
        if !target.exists() {
            return Ok(Self::default());
        }
        if !target.is_dir() {
            return Err(AppError::InvalidPath("the output is not a folder"));
        }
        let mut empty = true;
        for entry in fs::read_dir(target)? {
            empty &= is_abandoned(&entry?.path());
        }
        if empty {
            return Ok(Self::default());
        }
        let record: Option<Record> = fs::read_to_string(target.join(PROVENANCE_FILE))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .filter(|record: &Record| record.project.id == project_id);
        let listed: Option<Vec<(PathBuf, String)>> = record.and_then(|record| {
            record
                .files
                .into_iter()
                .map(|(path, hash)| Some((path_from_slashes(&path).ok()?, hash)))
                .collect()
        });
        let Some(listed) = listed else {
            return Err(AppError::InvalidPath(NOT_EMPTY_MESSAGE));
        };
        let as_written: Vec<Option<PathBuf>> = listed
            .into_par_iter()
            .map(|(file, hash)| {
                let path = target.join(&file);
                match fs::symlink_metadata(&path) {
                    // The user took it away.
                    Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
                    Ok(found)
                        if found.is_file()
                            && in_real_folders(target, &file)
                            && file_hash(&path)? == hash =>
                    {
                        Ok(Some(file))
                    }
                    _ => Err(AppError::InvalidPath(CHANGED_MESSAGE)),
                }
            })
            .collect::<Result<_, AppError>>()?;
        let record = PathBuf::from(PROVENANCE_FILE);
        Ok(Self {
            files: std::iter::once(record)
                .chain(as_written.into_iter().flatten())
                .collect(),
        })
    }

    /// Refuses when one of `files` would go where something else than this pack is.
    pub fn check_room(&self, target: &Path, files: &[PathBuf]) -> Result<(), AppError> {
        let free = |file: &PathBuf| {
            self.files.contains(file)
                || (in_real_folders(target, file) && is_free(&target.join(file)))
        };
        if files.iter().all(free) {
            Ok(())
        } else {
            Err(AppError::InvalidPath(CHANGED_MESSAGE))
        }
    }

    /// The folders its files are in, the innermost first.
    fn folders(&self) -> Vec<&Path> {
        let folders: BTreeSet<&Path> = self
            .files
            .iter()
            .flat_map(|file| file.ancestors().skip(1))
            .filter(|folder| !folder.as_os_str().is_empty())
            .collect();
        folders.into_iter().rev().collect()
    }
}

fn is_free(path: &Path) -> bool {
    fs::symlink_metadata(path).is_err_and(|err| err.kind() == std::io::ErrorKind::NotFound)
}

/// Makes `folder` and the folders it is in, and adds those that were not there to `made`.
fn make_folders(folder: &Path, made: &mut Vec<PathBuf>) -> Result<(), AppError> {
    let missing: Vec<&Path> = folder
        .ancestors()
        .take_while(|path| !path.is_dir())
        .collect();
    for path in missing.into_iter().rev() {
        fs::create_dir(path)?;
        made.push(path.to_path_buf());
    }
    Ok(())
}

/// The hidden folder a run writes its pack into. Dropping it takes it away, and with it the
/// folders the run made that are still empty.
pub struct Staging {
    target: PathBuf,
    dir: PathBuf,
    /// Folders this run made, an outer one before those in it.
    made: Vec<PathBuf>,
    /// Files of the earlier pack are in the hidden folder and could not go back.
    keep: bool,
}

impl Staging {
    /// Makes the hidden folder in `target`, and `target` when it is not there. What a run left
    /// behind that ended with the app is taken away, so `target` has to have passed
    /// [`EarlierPack::in_folder`].
    pub fn begin(target: &Path) -> Result<Self, AppError> {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let name = format!(
            "{STAGING_PREFIX}{}-{}{STAGING_SUFFIX}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        );
        let mut staging = Self {
            target: target.to_path_buf(),
            dir: target.join(name),
            made: Vec::new(),
            keep: false,
        };
        make_folders(target, &mut staging.made)?;
        for entry in fs::read_dir(target)? {
            let path = entry?.path();
            if is_staging(&path) {
                let _ = fs::remove_dir_all(path);
            }
        }
        fs::create_dir_all(staging.pack_dir())?;
        Ok(staging)
    }

    /// Where the files of the new pack are written.
    pub fn pack_dir(&self) -> PathBuf {
        self.dir.join(NEW_DIR)
    }

    /// Takes the files of `earlier` out of the output folder and puts `files` of the new pack
    /// in, in their order. When a step fails, the output folder is as it was.
    pub fn publish(mut self, earlier: &EarlierPack, files: &[PathBuf]) -> Result<(), AppError> {
        let mut moves: Vec<(PathBuf, PathBuf)> = Vec::new();
        if let Err(err) = self.swap(earlier, files, &mut moves) {
            for (from, to) in moves.iter().rev() {
                self.keep |= fs::rename(to, from).is_err();
            }
            if self.keep {
                return Err(AppError::IoError(format!(
                    "{err}. Some files of the earlier pack could not be put back: they are in \"{}\" in the output folder",
                    self.dir.join(REPLACED_DIR).strip_prefix(&self.target).unwrap_or(&self.dir).display()
                )));
            }
            return Err(err);
        }
        // Folders of the earlier pack that the new one does not have. One that still has a file
        // in it stays.
        for folder in earlier.folders() {
            let _ = fs::remove_dir(self.target.join(folder));
        }
        Ok(())
    }

    fn swap(
        &mut self,
        earlier: &EarlierPack,
        files: &[PathBuf],
        moves: &mut Vec<(PathBuf, PathBuf)>,
    ) -> Result<(), AppError> {
        let (new, replaced) = (self.pack_dir(), self.dir.join(REPLACED_DIR));
        let out = earlier
            .files
            .iter()
            .map(|file| (self.target.join(file), replaced.join(file)));
        let back_in = files
            .iter()
            .map(|file| (new.join(file), self.target.join(file)));
        for (from, to) in out.chain(back_in).collect::<Vec<_>>() {
            if let Some(folder) = to.parent() {
                make_folders(folder, &mut self.made)?;
            }
            // Renaming replaces a file that is in the way.
            if !is_free(&to) {
                return Err(AppError::InvalidPath(CHANGED_MESSAGE));
            }
            fs::rename(&from, &to)?;
            moves.push((from, to));
        }
        Ok(())
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        if !self.keep {
            let _ = fs::remove_dir_all(&self.dir);
        }
        // Only an empty folder is removed by this.
        for folder in self.made.iter().rev() {
            let _ = fs::remove_dir(folder);
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::super::test_support::{snapshot, TempDir};
    use super::*;

    const PROJECT: &str = "my-menu";

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().expect("folder")).expect("folder");
        fs::write(path, text).expect("file");
    }

    /// The files of a pack in `dir`, the provenance file last. Each file holds its path and
    /// `mark`.
    fn write_pack(dir: &Path, files: &[&str], mark: &str) -> Vec<PathBuf> {
        let mut listed = BTreeMap::new();
        for file in files {
            write(&dir.join(file), &format!("{file} {mark}"));
            listed.insert(*file, file_hash(&dir.join(file)).expect("hash"));
        }
        let record = json!({ "project": { "id": PROJECT }, "files": listed });
        write(&dir.join(PROVENANCE_FILE), &record.to_string());
        let names = files.iter().copied().chain([PROVENANCE_FILE]);
        names.map(PathBuf::from).collect()
    }

    fn names(dir: &Path) -> Vec<String> {
        snapshot(dir)
            .keys()
            .map(|path| {
                let inner = path.strip_prefix(dir).expect("inside");
                inner.to_string_lossy().replace('\\', "/")
            })
            .collect()
    }

    #[test]
    fn a_new_pack_takes_the_place_of_the_earlier_one_and_of_nothing_else() {
        let root = TempDir::new("staging-swap");
        let target = root.path().join("out");
        write_pack(&target, &["a.png", "b.png", "mod/c.png"], "old");
        write(&target.join("notes.txt"), "mine");
        let earlier = EarlierPack::in_folder(&target, PROJECT).expect("the project's own pack");
        let staging = Staging::begin(&target).expect("staging");
        let files = write_pack(&staging.pack_dir(), &["a.png", "other/d.png"], "new");
        staging.publish(&earlier, &files).expect("published");
        assert_eq!(
            names(&target),
            ["a.png", PROVENANCE_FILE, "notes.txt", "other/d.png"]
        );
        assert_eq!(
            fs::read_to_string(target.join("a.png")).unwrap(),
            "a.png new"
        );
        assert_eq!(
            fs::read_to_string(target.join("notes.txt")).unwrap(),
            "mine"
        );
        assert!(!target.join("mod").exists(), "an empty folder was left");
    }

    #[test]
    fn a_step_that_fails_puts_everything_back() {
        let root = TempDir::new("staging-undo");
        let target = root.path().join("out");
        write_pack(&target, &["a.png", "mod/c.png"], "old");
        write(&target.join("z.png"), "mine");
        let before = snapshot(&target);
        let earlier = EarlierPack::in_folder(&target, PROJECT).expect("the project's own pack");
        // One file of the new pack is where a file of the user's is, and one was not written.
        for files in [
            ["a.png", "new/b.png", "z.png"],
            ["a.png", "new/b.png", "y.png"],
        ] {
            let staging = Staging::begin(&target).expect("staging");
            write_pack(&staging.pack_dir(), &files[..2], "new");
            if files[2] == "z.png" {
                write(&staging.pack_dir().join("z.png"), "new");
            }
            let files = files.map(PathBuf::from);
            assert!(staging.publish(&earlier, &files).is_err());
            assert_eq!(snapshot(&target), before);
            assert!(!target.join("new").exists(), "a new folder was left");
            let hidden = fs::read_dir(&target).unwrap().flatten();
            assert_eq!(hidden.filter(|entry| is_staging(&entry.path())).count(), 0);
        }
    }

    #[test]
    fn only_a_pack_as_it_was_written_may_be_replaced() {
        let root = TempDir::new("staging-check");
        let target = root.path().join("out");
        let refused = |project: &str| {
            EarlierPack::in_folder(&target, project)
                .expect_err("refused")
                .to_string()
        };
        write_pack(&target, &["a.png", "mod/c.png"], "old");
        // Another project's pack.
        assert!(refused("another-menu").contains("already has files"));
        // A file the user took away is no reason to stop.
        fs::remove_file(target.join("a.png")).unwrap();
        let earlier = EarlierPack::in_folder(&target, PROJECT).expect("without one file");
        assert_eq!(
            earlier.files,
            [Path::new(PROVENANCE_FILE), Path::new("mod/c.png")]
        );
        // A place of the new pack with a file in it the record does not have.
        write(&target.join("d.png"), "mine");
        let room = |file: &str| earlier.check_room(&target, &[PathBuf::from(file)]);
        assert!(room("mod/c.png").is_ok() && room("a.png").is_ok() && room("mod/e.png").is_ok());
        assert!(room("d.png").is_err());
        // A folder of the new pack where a file is.
        assert!(room("d.png/e.png").is_err());
        // A file that was changed.
        write(&target.join("mod/c.png"), "painted over");
        assert!(refused(PROJECT).contains("were added or changed"));
        // A record without the list, and one that names a file outside the folder.
        for files in [json!(null), json!({ "../theirs.txt": "sha256:0" })] {
            let record = json!({ "project": { "id": PROJECT }, "files": files });
            write(&target.join(PROVENANCE_FILE), &record.to_string());
            assert!(refused(PROJECT).contains("already has files"));
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_output_folder_is_not_followed() {
        let root = TempDir::new("staging-link");
        let target = root.path().join("out");
        let theirs = root.path().join("theirs");
        write_pack(&target, &["a.png", "mod/c.png"], "old");
        fs::rename(target.join("mod"), &theirs).unwrap();
        std::os::unix::fs::symlink(&theirs, target.join("mod")).unwrap();
        let refused = EarlierPack::in_folder(&target, PROJECT).expect_err("refused");
        assert!(refused.to_string().contains("were added or changed"));
        let none = EarlierPack::default();
        let file = PathBuf::from("mod/new.png");
        assert!(none.check_room(&target, &[file]).is_err());
    }

    #[test]
    fn what_a_stopped_run_left_behind_is_cleared_unless_it_holds_an_earlier_pack() {
        let root = TempDir::new("staging-left");
        let target = root.path().join("out");
        let left = target.join(format!("{STAGING_PREFIX}1-0{STAGING_SUFFIX}"));
        write(&left.join(NEW_DIR).join("a.png"), "half");
        // The folder counts as empty, and the next run clears it.
        EarlierPack::in_folder(&target, PROJECT).expect("as good as empty");
        drop(Staging::begin(&target).expect("staging"));
        assert!(target.is_dir() && fs::read_dir(&target).unwrap().next().is_none());

        // The app ended between moving the earlier pack out and the new one in.
        write(&left.join(REPLACED_DIR).join("a.png"), "the earlier pack");
        let refused = EarlierPack::in_folder(&target, PROJECT).expect_err("refused");
        assert!(refused.to_string().contains("already has files"));
        assert!(left.join(REPLACED_DIR).join("a.png").is_file());

        // With a whole pack in the folder it is only what was not cleared after the run.
        write_pack(&target, &["a.png"], "old");
        EarlierPack::in_folder(&target, PROJECT).expect("the project's own pack");
        drop(Staging::begin(&target).expect("staging"));
        assert_eq!(names(&target), ["a.png", PROVENANCE_FILE]);
    }

    #[test]
    fn a_run_that_is_given_up_takes_the_folders_it_made_away() {
        let root = TempDir::new("staging-made");
        let target = root.path().join("made").join("here");
        let staging = Staging::begin(&target).expect("staging");
        write(&staging.pack_dir().join("a.png"), "half");
        drop(staging);
        assert!(!root.path().join("made").exists());
    }
}
