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
//!
//! **Old files are deleted only once the new pack is in place.** Until then they are in
//! `replaced`, and nothing here deletes a file in that folder. When some of them cannot be put
//! back, the hidden folder stays, and no run goes into the output folder until they are taken out
//! of it. A run holds a lock in its hidden folder, so another one can tell a folder that is in
//! use from one that was left behind, and only ever clears the second kind.
//!
//! **Links are not followed.** The output folder is used by its real path, and every path in it
//! is looked at again right before a file is moved, written or deleted there ([`Root::at`]). The
//! standard library cannot look and move in one step, so a link that is put in place between the
//! two would still be followed.

use std::collections::{BTreeSet, HashSet};
use std::fs::{self, File, Metadata, TryLockError};
use std::io::{ErrorKind, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use rayon::prelude::*;
use serde_json::Value;

use super::credits::PROVENANCE_FILE;
use super::sha256_hex;
use crate::core::errors::AppError;
use crate::core::safe_fs::path_from_slashes;

const STAGING_PREFIX: &str = ".tm2-menu-maker-";
const STAGING_SUFFIX: &str = ".partial";
/// In the hidden folder: a file that is locked as long as its run goes on.
const LOCK_FILE: &str = "lock";
/// In the hidden folder: the new pack. It is made after the lock is taken, so a folder without
/// it belongs to a run that is just beginning.
const NEW_DIR: &str = "new";
/// In the hidden folder: the files of the earlier pack while the new ones are moved in.
const REPLACED_DIR: &str = "replaced";
/// In the hidden folder: what `replaced` is called once the new pack is in place.
const SUPERSEDED_DIR: &str = "superseded";

const NOT_EMPTY_MESSAGE: &str =
    "the output folder already has files in it; choose an empty folder or a new one";
const CHANGED_MESSAGE: &str =
    "files in the output folder were added or changed since its pack was generated, and a new pack would replace them; move them away or choose another folder";
const LINK_MESSAGE: &str =
    "a link is in the way of the pack in the output folder, and links are not followed; remove it or choose another folder";
const RECORD_MESSAGE: &str =
    "the list of files in menu-maker-provenance.json in the output folder is not valid, so the files of the pack cannot be told from yours; choose an empty folder or a new one";
// Each of these is followed by the path of a folder.
const RECOVERY_MESSAGE: &str =
    "an earlier run was interrupted, and files of your earlier pack are still in its hidden folder; move them out of it, or delete that folder if you do not need them, then generate again: ";
const BUSY_MESSAGE: &str =
    "another run is writing into the output folder, or was interrupted there; wait for it to end, or delete its hidden folder if no run is going on: ";
/// Followed by the path, and on the next line by what went wrong first.
const NOT_UNDONE_MESSAGE: &str =
    "the new pack could not be put in place, and some files of your earlier pack could not be put back; they are in this hidden folder: ";

/// The file a tool lists the files of its pack in, and what is said when that list is not one
/// the app wrote. Menu Maker's is [`MENU_MAKER_RECORD`]; Font Maker puts its fonts in place the
/// same way and has a record of its own.
#[derive(Debug, Clone, Copy)]
pub struct PackRecord {
    pub file: &'static str,
    pub not_valid: &'static str,
}

pub const MENU_MAKER_RECORD: PackRecord = PackRecord {
    file: PROVENANCE_FILE,
    not_valid: RECORD_MESSAGE,
};

fn refuse<T>(message: &'static str) -> Result<T, AppError> {
    Err(AppError::InvalidPath(message))
}

/// What is at `path`, without following a link. `None` when nothing is.
fn look(path: &Path) -> Result<Option<Metadata>, AppError> {
    match fs::symlink_metadata(path) {
        Ok(found) => Ok(Some(found)),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.into()),
    }
}

/// Whether an opened file is the one that was looked at before, and not one behind a link that
/// was put in its place.
#[cfg(unix)]
fn is_same_file(seen: &Metadata, opened: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    (seen.dev(), seen.ino()) == (opened.dev(), opened.ino())
}

#[cfg(windows)]
fn is_same_file(seen: &Metadata, opened: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    let facts = |file: &Metadata| {
        (
            file.creation_time(),
            file.last_write_time(),
            file.file_size(),
        )
    };
    facts(seen) == facts(opened)
}

/// The content of the file at `path`. `None` when there is none. A link is refused.
fn read_real_file(path: &Path) -> Result<Option<Vec<u8>>, AppError> {
    let Some(seen) = look(path)? else {
        return Ok(None);
    };
    if seen.is_symlink() {
        return refuse(LINK_MESSAGE);
    }
    if !seen.is_file() {
        return refuse(CHANGED_MESSAGE);
    }
    let mut file = File::open(path)?;
    if !is_same_file(&seen, &file.metadata()?) {
        return refuse(LINK_MESSAGE);
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

fn hash_of(bytes: &[u8]) -> String {
    format!("sha256:{}", sha256_hex(bytes))
}

/// `sha256:` and the hash of a file, as the provenance file has it.
pub fn file_hash(path: &Path) -> Result<String, AppError> {
    match read_real_file(path)? {
        Some(bytes) => Ok(hash_of(&bytes)),
        None => Err(std::io::Error::from(ErrorKind::NotFound).into()),
    }
}

/// The output folder by its real path.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Root {
    real: PathBuf,
}

impl Root {
    fn of(folder: &Path) -> Result<Self, AppError> {
        Ok(Self {
            real: folder.canonicalize()?,
        })
    }

    /// The path of `inside`, which is relative to the folder, for use right away. Refuses a link
    /// at it or anywhere on the way to it, and a way that leads out of the folder. What is not
    /// there yet is fine.
    fn at(&self, inside: &Path) -> Result<PathBuf, AppError> {
        let plain = |part: Component| matches!(part, Component::Normal(_));
        if !inside.components().all(plain) || self.real.canonicalize()? != self.real {
            return refuse(LINK_MESSAGE);
        }
        let mut found = self.real.clone();
        let mut parts = inside.iter().peekable();
        while let Some(part) = parts.next() {
            let next = found.join(part);
            match look(&next)? {
                Some(there) if there.is_symlink() => return refuse(LINK_MESSAGE),
                Some(there) if !there.is_dir() && parts.peek().is_some() => {
                    return refuse(CHANGED_MESSAGE)
                }
                Some(_) => found = next,
                None => break,
            }
        }
        if !found.canonicalize()?.starts_with(&self.real) {
            return refuse(LINK_MESSAGE);
        }
        let mut path = self.real.clone();
        path.extend(inside);
        Ok(path)
    }

    /// The same for a folder: refuses a file in its place.
    fn folder_at(&self, inside: &Path) -> Result<PathBuf, AppError> {
        let path = self.at(inside)?;
        match look(&path)? {
            Some(there) if !there.is_dir() => refuse(CHANGED_MESSAGE),
            _ => Ok(path),
        }
    }

    /// Takes the folder `inside` away when it is empty.
    fn remove_if_empty(&self, inside: &Path) {
        if let Ok(path) = self.folder_at(inside) {
            let _ = fs::remove_dir(path);
        }
    }
}

/// Whether `name` is what the hidden folder of a run is called.
fn is_staging_name(name: &str) -> bool {
    name.starts_with(STAGING_PREFIX) && name.ends_with(STAGING_SUFFIX)
}

/// Whether `path` is the hidden folder of a run.
pub(super) fn is_staging(path: &Path) -> bool {
    let name = path.file_name().and_then(|name| name.to_str());
    name.is_some_and(is_staging_name)
        && fs::symlink_metadata(path).is_ok_and(|found| found.is_dir())
}

/// Whether there is anything but folders in `dir`. What cannot be read counts as a file.
fn holds_files(dir: &Path) -> bool {
    match look(dir) {
        Ok(None) => false,
        Ok(Some(found)) if found.is_dir() => fs::read_dir(dir).map_or(true, |entries| {
            entries
                .into_iter()
                .any(|entry| entry.map_or(true, |entry| holds_files(&entry.path())))
        }),
        _ => true,
    }
}

/// Takes `dir` and the folders in it away, as far as no file is in them.
fn remove_empty_folders(dir: &Path) {
    if !look(dir).is_ok_and(|found| found.is_some_and(|found| found.is_dir())) {
        return;
    }
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        remove_empty_folders(&entry.path());
    }
    let _ = fs::remove_dir(dir);
}

/// Looks at the hidden folder `name` of another run. Gives its lock when the run ended without
/// clearing it and there is nothing in it that is not made again. Refuses when files of an
/// earlier pack are in it, when its run goes on, and when neither can be told.
fn left_behind(shown: &Path, root: &Root, name: &Path) -> Result<File, AppError> {
    let refused = |message: &str, folder: PathBuf| {
        Err(AppError::IoError(format!("{message}{}", folder.display())))
    };
    let begun = root
        .folder_at(&name.join(NEW_DIR))
        .is_ok_and(|new| new.is_dir());
    let lock = root.at(&name.join(LOCK_FILE)).ok().filter(|_| begun);
    let lock = lock.and_then(|path| File::options().read(true).write(true).open(path).ok());
    let taken = lock.as_ref().map(File::try_lock);
    if matches!(taken, Some(Err(TryLockError::WouldBlock))) {
        return refused(BUSY_MESSAGE, shown.join(name));
    }
    if holds_files(&root.real.join(name).join(REPLACED_DIR)) {
        return refused(RECOVERY_MESSAGE, shown.join(name).join(REPLACED_DIR));
    }
    match (lock, taken) {
        (Some(lock), Some(Ok(()))) => Ok(lock),
        _ => refused(BUSY_MESSAGE, shown.join(name)),
    }
}

/// Deletes the hidden folder `name`, whose lock is `lock`. Files of an earlier pack that are in
/// it stay, and the folder with them.
fn clear(root: &Root, name: &Path, lock: Option<File>) {
    let Ok(dir) = root.folder_at(name) else {
        return;
    };
    // Deleting a folder with all that is in it does not follow links.
    let _ = fs::remove_dir_all(dir.join(SUPERSEDED_DIR));
    let (new, replaced) = (dir.join(NEW_DIR), dir.join(REPLACED_DIR));
    remove_empty_folders(&replaced);
    let _ = fs::remove_dir_all(&new);
    if !is_free(&replaced) {
        // So that it is an ordinary folder that was left behind once the files are out of it.
        let _ = fs::create_dir(&new);
    }
    if is_free(&new) {
        drop(lock);
        let _ = fs::remove_file(dir.join(LOCK_FILE));
        let _ = fs::remove_dir(&dir);
    }
}

/// The files the provenance file lists, each with its hash. `None` when the list is not one the
/// app wrote: it is missing, a path leads out of the folder or into a hidden one, a file is in it
/// twice, or the provenance file itself is.
fn listed_files(record: &Value, record_file: &str) -> Option<Vec<(PathBuf, String)>> {
    let mut seen = HashSet::new();
    record["files"]
        .as_object()?
        .iter()
        .map(|(path, hash)| {
            let file = path_from_slashes(path).ok()?;
            let first = file.iter().next()?.to_str()?;
            let itself = file.to_str()?.eq_ignore_ascii_case(record_file);
            (!itself && !is_staging_name(first) && seen.insert(file.clone()))
                .then_some((file, hash.as_str()?.to_string()))
        })
        .collect()
}

/// The files of a project's earlier pack that are in its output folder, as they were written.
#[derive(Debug, Default)]
pub struct EarlierPack {
    /// `None` when the output folder is not there yet.
    root: Option<Root>,
    /// Relative to the output folder. The provenance file is the first: without it the folder
    /// does not pass for a whole pack.
    files: Vec<PathBuf>,
}

impl EarlierPack {
    /// The earlier pack in `target`: nothing when the folder is new or empty. Refuses a folder
    /// with anything else in it, a pack with a file that was changed, and a folder another run
    /// is writing into or left files of an earlier pack in.
    pub fn in_folder(target: &Path, project_id: &str) -> Result<Self, AppError> {
        Self::in_folder_of(target, &MENU_MAKER_RECORD, project_id)
    }

    /// [`EarlierPack::in_folder`] for a pack whose files are listed in `record`.
    pub fn in_folder_of(
        target: &Path,
        record: &PackRecord,
        project_id: &str,
    ) -> Result<Self, AppError> {
        if !target.exists() {
            return Ok(Self::default());
        }
        if !target.is_dir() {
            return refuse("the output is not a folder");
        }
        Self::read(target, Root::of(target)?, record, project_id, None)
    }

    /// `own` is the hidden folder of the run that asks.
    fn read(
        shown: &Path,
        root: Root,
        kind: &PackRecord,
        project_id: &str,
        own: Option<&Path>,
    ) -> Result<Self, AppError> {
        let mut empty = true;
        for entry in fs::read_dir(root.at(Path::new(""))?)? {
            let entry = entry?;
            let name = PathBuf::from(entry.file_name());
            if !is_staging(&entry.path()) {
                empty = false;
            } else if own != Some(name.as_path()) {
                left_behind(shown, &root, &name)?;
            }
        }
        if empty {
            return Ok(Self {
                root: Some(root),
                files: Vec::new(),
            });
        }
        let record = PathBuf::from(kind.file);
        let listed = read_real_file(&root.at(&record)?)?
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .filter(|found| found["project"]["id"].as_str() == Some(project_id));
        let Some(listed) = listed else {
            return refuse(NOT_EMPTY_MESSAGE);
        };
        let Some(listed) = listed_files(&listed, kind.file) else {
            return refuse(kind.not_valid);
        };
        let as_written: Vec<Option<PathBuf>> = listed
            .into_par_iter()
            .map(|(file, hash)| match read_real_file(&root.at(&file)?)? {
                Some(bytes) if hash_of(&bytes) == hash => Ok(Some(file)),
                Some(_) => refuse(CHANGED_MESSAGE),
                // The user took it away.
                None => Ok(None),
            })
            .collect::<Result<_, AppError>>()?;
        Ok(Self {
            root: Some(root),
            files: std::iter::once(record)
                .chain(as_written.into_iter().flatten())
                .collect(),
        })
    }

    /// Refuses when one of `files` would go where something else than this pack is.
    pub fn check_room(&self, files: &[PathBuf]) -> Result<(), AppError> {
        let Some(root) = &self.root else {
            return Ok(());
        };
        for file in files {
            if !is_free(&root.at(file)?) && !self.files.contains(file) {
                return refuse(CHANGED_MESSAGE);
            }
        }
        Ok(())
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
    look(path).is_ok_and(|found| found.is_none())
}

/// The output folder and the folders it is in, as far as the run made them. Dropping it takes
/// those away that are still empty.
struct OuterFolders {
    /// Real paths, an outer folder before those in it.
    made: Vec<PathBuf>,
}

impl OuterFolders {
    fn make(target: &Path) -> Result<Self, AppError> {
        let mut outer = Self { made: Vec::new() };
        let there = target.ancestors().find(|folder| folder.is_dir());
        let there = there.ok_or(AppError::InvalidPath("the output is not a folder"))?;
        let mut folder = there.canonicalize()?;
        for part in target.strip_prefix(there).into_iter().flatten() {
            folder.push(part);
            match fs::create_dir(&folder) {
                Ok(()) => outer.made.push(folder.clone()),
                // Made by another run in the meantime.
                Err(err) if err.kind() == ErrorKind::AlreadyExists && folder.is_dir() => {}
                Err(err) => return Err(err.into()),
            }
        }
        Ok(outer)
    }
}

impl Drop for OuterFolders {
    fn drop(&mut self) {
        for folder in self.made.iter().rev() {
            if folder.canonicalize().is_ok_and(|real| real == *folder) {
                let _ = fs::remove_dir(folder);
            }
        }
    }
}

/// What a test does right before a place in the output folder is looked at and used.
#[cfg(test)]
type Watch = Box<dyn FnMut(&Path) + Send + Sync>;

/// The hidden folder a run writes its pack into. Dropping it takes it away, and with it the
/// folders the run made that are still empty. Files of the earlier pack that are in it stay.
pub struct Staging {
    /// The output folder as the user wrote it, for messages.
    shown: PathBuf,
    root: Root,
    /// The name of the hidden folder.
    name: PathBuf,
    lock: Option<File>,
    /// Folders this run made in the output folder, an outer one before those in it.
    made: Vec<PathBuf>,
    #[cfg(test)]
    watch: Option<Watch>,
    /// Dropped after the hidden folder.
    _outer: OuterFolders,
}

impl Staging {
    /// Makes the hidden folder in `target`, and `target` when it is not there. Clears what runs
    /// left behind that ended with the app. Refuses when another run is writing into `target`,
    /// and when one left files of an earlier pack there.
    pub fn begin(target: &Path) -> Result<Self, AppError> {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let outer = OuterFolders::make(target)?;
        let root = Root::of(target)?;
        let name = loop {
            let name = PathBuf::from(format!(
                "{STAGING_PREFIX}{}-{}{STAGING_SUFFIX}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            match fs::create_dir(root.at(&name)?) {
                Ok(()) => break name,
                // Of another run whose process had this number.
                Err(err) if err.kind() == ErrorKind::AlreadyExists => {}
                Err(err) => return Err(err.into()),
            }
        };
        let mut staging = Self {
            shown: target.to_path_buf(),
            root,
            name,
            lock: None,
            made: Vec::new(),
            #[cfg(test)]
            watch: None,
            _outer: outer,
        };
        let lock = File::create_new(staging.root.at(&staging.name.join(LOCK_FILE))?)?;
        // On a drive that has no locks another run cannot take it either, and leaves the folder
        // alone.
        let _ = lock.try_lock();
        staging.lock = Some(lock);
        fs::create_dir(staging.root.at(&staging.name.join(NEW_DIR))?)?;

        // Only now: of two runs that begin at the same time, at least one sees the other.
        for entry in fs::read_dir(&staging.root.real)? {
            let entry = entry?;
            let name = PathBuf::from(entry.file_name());
            if name != staging.name && is_staging(&entry.path()) {
                let lock = left_behind(target, &staging.root, &name)?;
                clear(&staging.root, &name, Some(lock));
            }
        }
        Ok(staging)
    }

    /// Where the files of the new pack are written. Asked for right before `files` are, which
    /// are relative to it: refuses when a link is at one of them or on the way.
    pub fn pack_dir_for(&self, files: &[PathBuf]) -> Result<PathBuf, AppError> {
        let new = self.name.join(NEW_DIR);
        for file in files {
            self.root.at(&new.join(file))?;
        }
        self.root.folder_at(&new)
    }

    /// Takes the files of the project's earlier pack out of the output folder and puts `files` of
    /// the new pack in, in their order. The output folder is looked at again first: much can have
    /// changed in it while the sheets were drawn. When a step fails, the steps before it are
    /// undone. An old file that cannot go back is left in the hidden folder, and the error says
    /// where.
    pub fn publish(self, project_id: &str, files: &[PathBuf]) -> Result<(), AppError> {
        self.publish_as(&MENU_MAKER_RECORD, project_id, files)
    }

    /// [`Staging::publish`] for a pack whose files are listed in `record`.
    pub fn publish_as(
        mut self,
        record: &PackRecord,
        project_id: &str,
        files: &[PathBuf],
    ) -> Result<(), AppError> {
        let earlier = EarlierPack::read(
            &self.shown,
            self.root.clone(),
            record,
            project_id,
            Some(&self.name),
        )?;
        earlier.check_room(files)?;
        let replaced = self.name.join(REPLACED_DIR);
        let mut moves: Vec<(PathBuf, PathBuf)> = Vec::new();
        if let Err(err) = self.swap(&earlier, files, &mut moves) {
            for (from, to) in moves.iter().rev() {
                // Not over a file that is there by now: then the old one stays where it is.
                let _ = self.move_file(to, from);
            }
            if holds_files(&self.root.real.join(&replaced)) {
                return Err(AppError::IoError(format!(
                    "{NOT_UNDONE_MESSAGE}{}\n{err}",
                    self.shown.join(&replaced).display()
                )));
            }
            return Err(err);
        }
        // The new pack is in place. From here on the old files may be deleted, by the next run if
        // not by this one.
        let superseded = self.root.at(&self.name.join(SUPERSEDED_DIR));
        if let (Ok(from), Ok(to)) = (self.root.folder_at(&replaced), superseded) {
            let _ = fs::rename(from, to);
        }
        // Folders of the earlier pack that the new one does not have. One that still has a file
        // in it stays.
        for folder in earlier.folders() {
            self.about_to_use(folder);
            self.root.remove_if_empty(folder);
        }
        Ok(())
    }

    fn swap(
        &mut self,
        earlier: &EarlierPack,
        files: &[PathBuf],
        moves: &mut Vec<(PathBuf, PathBuf)>,
    ) -> Result<(), AppError> {
        let new = self.name.join(NEW_DIR);
        let replaced = self.name.join(REPLACED_DIR);
        let out = earlier
            .files
            .iter()
            .map(|file| (file.clone(), replaced.join(file)));
        let back_in = files.iter().map(|file| (new.join(file), file.clone()));
        for (from, to) in out.chain(back_in) {
            self.move_file(&from, &to)?;
            moves.push((from, to));
        }
        Ok(())
    }

    /// Moves a file in the output folder to a place in it where nothing is. Both are relative to
    /// it, and looked at right before.
    fn move_file(&mut self, from: &Path, to: &Path) -> Result<(), AppError> {
        if let Some(folder) = to.parent() {
            self.make_folders(folder)?;
        }
        self.about_to_use(from);
        self.about_to_use(to);
        let (from, to) = (self.root.at(from)?, self.root.at(to)?);
        // Renaming replaces a file that is in the way.
        if !fs::symlink_metadata(&from)?.is_file() || !is_free(&to) {
            return refuse(CHANGED_MESSAGE);
        }
        Ok(fs::rename(from, to)?)
    }

    /// Makes `folder` and the folders it is in, inside the output folder.
    fn make_folders(&mut self, folder: &Path) -> Result<(), AppError> {
        let mut inside = PathBuf::new();
        for part in folder {
            inside.push(part);
            let path = self.root.folder_at(&inside)?;
            if is_free(&path) {
                fs::create_dir(path)?;
                self.made.push(inside.clone());
            }
        }
        Ok(())
    }

    /// Where a test changes the output folder between two steps.
    fn about_to_use(&mut self, _place: &Path) {
        #[cfg(test)]
        if let Some(watch) = &mut self.watch {
            watch(_place);
        }
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        clear(&self.root, &self.name, self.lock.take());
        for folder in self.made.iter().rev() {
            self.root.remove_if_empty(folder);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde_json::json;

    use super::super::test_support::{snapshot, TempDir};
    use super::*;

    const PROJECT: &str = "my-menu";

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().expect("folder")).expect("folder");
        fs::write(path, text).expect("file");
    }

    fn read(path: &Path) -> String {
        fs::read_to_string(path).unwrap_or_else(|err| panic!("{}: {err}", path.display()))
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

    /// A run into `target` that has written the pack `files`.
    fn run_with(target: &Path, files: &[&str]) -> (Staging, Vec<PathBuf>) {
        let staging = Staging::begin(target).expect("staging");
        let dir = staging.pack_dir_for(&[]).expect("folder");
        let files = write_pack(&dir, files, "new");
        (staging, files)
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

    /// The hidden folders in `target`.
    fn hidden_in(target: &Path) -> Vec<PathBuf> {
        let entries = fs::read_dir(target).expect("folder").flatten();
        let paths = entries.map(|entry| entry.path());
        paths.filter(|path| is_staging(path)).collect()
    }

    fn refusal(target: &Path) -> String {
        EarlierPack::in_folder(target, PROJECT)
            .expect_err("refused")
            .to_string()
    }

    fn refusal_to_begin(target: &Path) -> String {
        let refused = Staging::begin(target).err().expect("refused");
        refused.to_string()
    }

    #[test]
    fn a_new_pack_takes_the_place_of_the_earlier_one_and_of_nothing_else() {
        let root = TempDir::new("staging-swap");
        let target = root.path().join("out");
        write_pack(&target, &["a.png", "b.png", "mod/c.png"], "old");
        write(&target.join("notes.txt"), "mine");
        let (staging, files) = run_with(&target, &["a.png", "other/d.png"]);
        staging.publish(PROJECT, &files).expect("published");
        assert_eq!(
            names(&target),
            ["a.png", PROVENANCE_FILE, "notes.txt", "other/d.png"]
        );
        assert_eq!(read(&target.join("a.png")), "a.png new");
        assert_eq!(read(&target.join("notes.txt")), "mine");
        assert!(!target.join("mod").exists(), "an empty folder was left");
        assert!(hidden_in(&target).is_empty());
    }

    #[test]
    fn a_step_that_fails_puts_everything_back() {
        let root = TempDir::new("staging-undo");
        let target = root.path().join("out");
        write_pack(&target, &["a.png", "mod/c.png"], "old");
        let mut before = snapshot(&target);

        // The last file of the new pack was not written.
        let (staging, mut files) = run_with(&target, &["a.png", "new/b.png"]);
        files.push(PathBuf::from("y.png"));
        assert!(staging.publish(PROJECT, &files).is_err());
        assert_eq!(snapshot(&target), before);
        assert!(!target.join("new").exists(), "a new folder was left");
        assert!(hidden_in(&target).is_empty());

        // A file of the user's appears where one of the new pack goes, right before that.
        let (mut staging, files) = run_with(&target, &["a.png", "new/b.png", "z.png"]);
        let theirs = target.join("z.png");
        before.insert(theirs.clone(), b"mine".to_vec());
        staging.watch = Some(Box::new(move |place| {
            if place == Path::new("z.png") {
                fs::write(&theirs, "mine").expect("file");
            }
        }));
        let refused = staging.publish(PROJECT, &files).expect_err("refused");
        assert!(refused.to_string().contains("were added or changed"));
        assert_eq!(snapshot(&target), before);
        assert!(hidden_in(&target).is_empty());
    }

    #[test]
    fn old_files_that_cannot_go_back_stop_the_next_run_and_are_never_deleted() {
        let root = TempDir::new("staging-recovery");
        let target = root.path().join("out");
        write_pack(&target, &["a.png", "b.png"], "old");
        let record = read(&target.join(PROVENANCE_FILE));

        // The last file is missing, so the steps are undone. By the time the earlier `b.png` goes
        // back, a file of the user's is there.
        let (mut staging, mut files) = run_with(&target, &["a.png", "b.png"]);
        files.push(PathBuf::from("y.png"));
        let in_the_way = target.join("b.png");
        let mut undoing = false;
        staging.watch = Some(Box::new(move |place| {
            undoing |= place.ends_with("y.png");
            if undoing && place == Path::new("b.png") && !in_the_way.exists() {
                fs::write(&in_the_way, "mine").expect("file");
            }
        }));
        let failed = staging.publish(PROJECT, &files).expect_err("failed");

        // Everything else is back, the provenance file too. The error names the place of `b.png`.
        assert_eq!(read(&target.join(PROVENANCE_FILE)), record);
        assert_eq!(read(&target.join("a.png")), "a.png old");
        assert_eq!(read(&target.join("b.png")), "mine");
        let [hidden] = &hidden_in(&target)[..] else {
            panic!("one hidden folder");
        };
        let recovery = hidden.join(REPLACED_DIR);
        assert_eq!(read(&recovery.join("b.png")), "b.png old");
        let failed = failed.to_string();
        assert!(failed.contains(NOT_UNDONE_MESSAGE), "{failed}");
        assert!(failed.contains(&*recovery.to_string_lossy()), "{failed}");

        // The folder looks like a whole pack without one file now. No run may go into it, and
        // none may clear the hidden folder.
        fs::remove_file(target.join("b.png")).expect("removed");
        for refused in [refusal(&target), refusal_to_begin(&target)] {
            assert!(refused.contains(RECOVERY_MESSAGE), "{refused}");
            assert!(refused.contains(&*recovery.to_string_lossy()), "{refused}");
            assert_eq!(read(&recovery.join("b.png")), "b.png old");
            assert_eq!(hidden_in(&target), std::slice::from_ref(hidden));
        }

        // Once it is put back by hand, the next run goes through and clears the rest.
        fs::rename(recovery.join("b.png"), target.join("b.png")).expect("put back");
        let (staging, files) = run_with(&target, &["a.png"]);
        staging.publish(PROJECT, &files).expect("published");
        assert_eq!(names(&target), ["a.png", PROVENANCE_FILE]);
        assert!(hidden_in(&target).is_empty());
    }

    #[test]
    fn the_hidden_folder_of_a_run_that_goes_on_is_left_alone() {
        let root = TempDir::new("staging-busy");
        let target = root.path().join("out");
        write_pack(&target, &["a.png"], "old");
        let (staging, files) = run_with(&target, &["a.png", "b.png"]);
        // Without its lock file, which Windows lets no one else read.
        let hidden = target.join(&staging.name).join(NEW_DIR);
        let before = snapshot(&hidden);
        for refused in [refusal(&target), refusal_to_begin(&target)] {
            assert!(refused.contains(BUSY_MESSAGE), "{refused}");
            assert_eq!(snapshot(&hidden), before);
            assert_eq!(read(&target.join("a.png")), "a.png old");
        }
        staging.publish(PROJECT, &files).expect("published");
        assert_eq!(names(&target), ["a.png", "b.png", PROVENANCE_FILE]);

        // One that is just beginning has made its folder and not taken its lock yet.
        let beginning = target.join(format!("{STAGING_PREFIX}1-0{STAGING_SUFFIX}"));
        for lock in [false, true] {
            fs::create_dir_all(&beginning).expect("folder");
            if lock {
                write(&beginning.join(LOCK_FILE), "");
            }
            for refused in [refusal(&target), refusal_to_begin(&target)] {
                assert!(refused.contains(BUSY_MESSAGE), "{refused}");
                assert!(beginning.is_dir());
            }
        }
    }

    #[test]
    fn what_a_stopped_run_left_behind_is_cleared_unless_it_holds_an_earlier_pack() {
        let root = TempDir::new("staging-left");
        let target = root.path().join("out");
        let left = target.join(format!("{STAGING_PREFIX}1-0{STAGING_SUFFIX}"));
        let leave = || {
            write(&left.join(NEW_DIR).join("a.png"), "half");
            write(&left.join(LOCK_FILE), "");
        };
        // The folder counts as empty, and the next run clears it.
        leave();
        EarlierPack::in_folder(&target, PROJECT).expect("as good as empty");
        drop(Staging::begin(&target).expect("staging"));
        assert!(target.is_dir() && fs::read_dir(&target).unwrap().next().is_none());

        // The app ended between moving the earlier pack out and the new one in, or right after
        // that: with a whole pack in the folder nothing is deleted either.
        for whole in [false, true] {
            leave();
            write(&left.join(REPLACED_DIR).join("a.png"), "the earlier pack");
            if whole {
                write_pack(&target, &["a.png"], "old");
            }
            for refused in [refusal(&target), refusal_to_begin(&target)] {
                assert!(refused.contains(RECOVERY_MESSAGE), "{refused}");
                let kept = left.join(REPLACED_DIR).join("a.png");
                assert_eq!(read(&kept), "the earlier pack");
            }
        }

        // The app ended while it deleted the old files, with the new pack in place.
        fs::rename(left.join(REPLACED_DIR), left.join(SUPERSEDED_DIR)).expect("renamed");
        EarlierPack::in_folder(&target, PROJECT).expect("the project's own pack");
        drop(Staging::begin(&target).expect("staging"));
        assert_eq!(names(&target), ["a.png", PROVENANCE_FILE]);
        assert!(hidden_in(&target).is_empty());
    }

    #[test]
    fn only_a_pack_as_it_was_written_may_be_replaced() {
        let root = TempDir::new("staging-check");
        let target = root.path().join("out");
        write_pack(&target, &["a.png", "mod/c.png"], "old");
        // Another project's pack.
        let refused = EarlierPack::in_folder(&target, "another-menu").expect_err("refused");
        assert!(refused.to_string().contains("already has files"));
        // A file the user took away is no reason to stop.
        fs::remove_file(target.join("a.png")).unwrap();
        let earlier = EarlierPack::in_folder(&target, PROJECT).expect("without one file");
        assert_eq!(
            earlier.files,
            [Path::new(PROVENANCE_FILE), Path::new("mod/c.png")]
        );
        // A place of the new pack with a file in it the record does not have.
        write(&target.join("d.png"), "mine");
        let room = |file: &str| earlier.check_room(&[PathBuf::from(file)]);
        assert!(room("mod/c.png").is_ok() && room("a.png").is_ok() && room("mod/e.png").is_ok());
        assert!(room("d.png").is_err());
        // A folder of the new pack where a file is, and a place outside the folder.
        assert!(room("d.png/e.png").is_err());
        assert!(room("../e.png").is_err());
        // A file that was changed.
        write(&target.join("mod/c.png"), "painted over");
        assert!(refusal(&target).contains("were added or changed"));
    }

    #[test]
    fn a_list_of_files_the_app_did_not_write_is_refused() {
        let root = TempDir::new("staging-record");
        let target = root.path().join("out");
        write_pack(&target, &["mod/c.png"], "old");
        let hash = file_hash(&target.join("mod/c.png")).expect("hash");
        let hidden = format!("{STAGING_PREFIX}1-0{STAGING_SUFFIX}/{REPLACED_DIR}/a.png");
        for files in [
            // None, as in a pack of a development version.
            json!(null),
            json!({ "../theirs.txt": hash }),
            // The provenance file itself, also as a drive that ignores case has it.
            json!({ "mod/c.png": hash, "menu-maker-provenance.json": hash }),
            json!({ "Menu-Maker-Provenance.JSON": hash }),
            json!({ "mod/c.png": hash, "mod//c.png": hash }),
            json!({ hidden: hash }),
            json!({ "mod/c.png": 7 }),
        ] {
            let record = json!({ "project": { "id": PROJECT }, "files": files });
            write(&target.join(PROVENANCE_FILE), &record.to_string());
            let refused = refusal(&target);
            assert!(refused.contains(RECORD_MESSAGE), "{files}: {refused}");
        }
    }

    #[test]
    fn a_run_that_is_given_up_takes_the_folders_it_made_away() {
        let root = TempDir::new("staging-made");
        let target = root.path().join("made").join("here");
        let (staging, _) = run_with(&target, &["a.png"]);
        drop(staging);
        assert!(!root.path().join("made").exists());
    }

    /// Puts `folder` aside and a link to `theirs` in its place.
    #[cfg(unix)]
    fn replace_by_link(folder: &Path, aside: &Path, theirs: &Path) {
        if folder.exists() {
            fs::rename(folder, aside).expect("put aside");
        }
        std::os::unix::fs::symlink(theirs, folder).expect("link");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_output_folder_is_not_followed() {
        let root = TempDir::new("staging-link");
        let theirs = root.path().join("theirs");
        // The provenance file, a file of the pack and a folder of it, each as it was written but
        // behind a link.
        for (index, linked) in [PROVENANCE_FILE, "a.png", "mod"].iter().enumerate() {
            let target = root.path().join(format!("out-{index}"));
            write_pack(&target, &["a.png", "mod/c.png"], "old");
            let moved = theirs.join(format!("moved-{index}"));
            fs::create_dir_all(&theirs).unwrap();
            replace_by_link(&target.join(linked), &moved, &moved);
            let before = snapshot(root.path());
            let refused = refusal(&target);
            assert!(refused.contains(LINK_MESSAGE), "{linked}: {refused}");
            assert_eq!(snapshot(root.path()), before);
            assert!(target.join(linked).is_symlink());
            // Also where the file is opened, after the way to it was looked at.
            if *linked != "mod" {
                let refused = file_hash(&target.join(linked)).expect_err("a link");
                assert!(refused.to_string().contains(LINK_MESSAGE));
            }
        }
        // A link where the new pack has a folder.
        let target = root.path().join("out");
        fs::create_dir_all(&target).unwrap();
        let earlier = EarlierPack::in_folder(&target, PROJECT).expect("empty");
        replace_by_link(&target.join("mod"), root.path(), &theirs);
        let refused = earlier.check_room(&[PathBuf::from("mod/new.png")]);
        assert!(refused.unwrap_err().to_string().contains(LINK_MESSAGE));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_that_appears_while_the_files_are_moved_is_not_followed() {
        const OLD: [&str; 3] = ["a.png", "mod/c.png", "mod/sub/d.png"];
        // What happens when the link appears: the place that is used next (`*` is the hidden
        // folder), the folder that becomes a link, and whether the steps are being undone then.
        let cases = [
            ("an old file is moved out", "mod/c.png", "mod", false),
            (
                "an old file is put into the hidden folder",
                "*/replaced/mod/c.png",
                "*/replaced/mod",
                false,
            ),
            ("a new file is moved in", "mod/new.png", "mod", false),
            (
                "a new file is taken from the hidden folder",
                "*/new/mod/new.png",
                "*/new/mod",
                false,
            ),
            ("an old file is put back", "mod/c.png", "mod", true),
            ("an empty folder is removed", "mod/sub", "mod", false),
            ("the output folder itself", "mod/c.png", "", false),
        ];
        for (index, (name, place, folder, undoing)) in cases.into_iter().enumerate() {
            let root = TempDir::new(&format!("staging-late-link-{index}"));
            let (target, theirs) = (root.path().join("out"), root.path().join("theirs"));
            let aside = root.path().join("aside");
            write_pack(&target, &OLD, "old");
            // Files and an empty folder of the same names, outside the output folder.
            write(&theirs.join("c.png"), "theirs");
            fs::create_dir_all(theirs.join("sub")).unwrap();
            let before = snapshot(&theirs);

            let (mut staging, mut files) = run_with(&target, &["a.png", "mod/new.png"]);
            if undoing {
                files.push(PathBuf::from("y.png"));
            }
            let hidden = staging.name.to_string_lossy().to_string();
            let place = PathBuf::from(place.replace('*', &hidden));
            let folder = match folder {
                "" => target.clone(),
                folder => target.join(folder.replace('*', &hidden)),
            };
            let (mut ready, mut done) = (!undoing, false);
            let outside = theirs.clone();
            staging.watch = Some(Box::new(move |next| {
                ready |= next.ends_with("y.png");
                if ready && !done && next == place {
                    replace_by_link(&folder, &aside, &outside);
                    done = true;
                }
            }));
            let result = staging.publish(PROJECT, &files);
            assert!(
                root.path().join("aside").exists(),
                "{name}: no link was made"
            );
            // Only the removal of a folder is no reason to fail.
            assert_eq!(
                result.is_ok(),
                name.contains("removed"),
                "{name}: {result:?}"
            );

            // Nothing came out of the output folder, nothing of theirs is gone or changed.
            assert_eq!(snapshot(&theirs), before, "{name}");
            assert!(theirs.join("sub").is_dir(), "{name}");
            // Every old file is somewhere still.
            if result.is_err() {
                let all: Vec<Vec<u8>> = snapshot(root.path()).into_values().collect();
                for file in OLD {
                    let old = format!("{file} old").into_bytes();
                    assert!(all.contains(&old), "{name}: {file} is gone");
                }
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn nothing_is_moved_when_a_link_appeared_while_the_sheets_were_drawn() {
        let root = TempDir::new("staging-link-before");
        let (target, theirs) = (root.path().join("out"), root.path().join("theirs"));
        fs::create_dir_all(&theirs).unwrap();
        write_pack(&target, &["a.png"], "old");
        let (mut staging, files) = run_with(&target, &["a.png", "mod/new.png"]);
        // In the hidden folder it stops the next sheet from being written.
        let hidden = target.join(&staging.name).join(NEW_DIR).join("late");
        replace_by_link(&hidden, root.path(), &theirs);
        let late = staging.pack_dir_for(&[PathBuf::from("late/sheet.png")]);
        assert!(late.unwrap_err().to_string().contains(LINK_MESSAGE));

        replace_by_link(&target.join("mod"), root.path(), &theirs);
        staging.watch = Some(Box::new(|place| panic!("{} is used", place.display())));
        let refused = staging.publish(PROJECT, &files).expect_err("refused");
        assert!(refused.to_string().contains(LINK_MESSAGE), "{refused}");
        assert_eq!(read(&target.join("a.png")), "a.png old");
        assert!(fs::read_dir(&theirs).unwrap().next().is_none());
        assert!(hidden_in(&target).is_empty());
    }
}
