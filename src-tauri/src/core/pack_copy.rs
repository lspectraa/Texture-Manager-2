//! Complete copies of a pack, built where the library does not see them.

use std::ffi::OsStr;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use rayon::prelude::*;

use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::pack_tree::PackTree;
use crate::core::safe_fs::shorten_path_for_display;

/// Copies every folder and file of `from` into the existing folder `to`. Links are refused, so
/// the copy is either complete or an error.
pub fn copy_pack(from: &Path, to: &Path) -> Result<(), AppError> {
    let tree = PackTree::read_complete(from)?;
    // Sorted, so a folder is created before the ones inside it.
    for folder in &tree.folders {
        fs::create_dir_all(to.join(folder))?;
    }
    tree.files.par_iter().try_for_each(|file| {
        fs::copy(&file.path, to.join(&file.relative)).map_err(|err| {
            AppError::IoError(format!(
                "failed to copy `{}`: {err}",
                shorten_path_for_display(&file.relative)
            ))
        })?;
        Ok(())
    })
}

/// True when both folders hold the same files with the same bytes. Empty folders do not count:
/// some tools make their output folder before they know whether there is something to write. A
/// difference in names or sizes is found without reading a file.
pub fn same_files(a: &Path, b: &Path) -> Result<bool, AppError> {
    let (left, right) = (PackTree::read(a)?, PackTree::read(b)?);
    let names = |tree: &PackTree| -> Vec<PathBuf> {
        tree.files
            .iter()
            .map(|file| file.relative.clone())
            .collect()
    };
    if left.links != right.links || names(&left) != names(&right) {
        return Ok(false);
    }
    let pairs: Vec<(&Path, &Path)> = left
        .files
        .iter()
        .zip(&right.files)
        .map(|(a, b)| (a.path.as_path(), b.path.as_path()))
        .collect();
    for (a, b) in &pairs {
        if fs::metadata(a)?.len() != fs::metadata(b)?.len() {
            return Ok(false);
        }
    }
    for (a, b) in pairs {
        if fs::read(a)? != fs::read(b)? {
            return Ok(false);
        }
    }
    Ok(true)
}

const STAGING_PREFIX: &str = ".tm2-staging-";

/// A new folder that is removed again unless it is moved to its final place.
pub struct StagedFolder {
    path: PathBuf,
}

impl StagedFolder {
    pub fn new_in(parent: &Path) -> Result<Self, AppError> {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        fs::create_dir_all(parent)?;
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_nanos());
        let path = parent.join(format!(
            "{STAGING_PREFIX}{nanos}-{}",
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path)?;
        Ok(Self { path })
    }

    /// Next to the `packs` folder: on the same disk, so the move is a rename, and outside it, so
    /// neither the library nor the game sees an unfinished pack.
    pub fn beside_packs(layout: &GameFilesLayout) -> Result<Self, AppError> {
        let packs = layout.texture_loader_packs();
        // `packs` can be a link to a folder on another disk. Android cannot always resolve it.
        let packs = packs.canonicalize().unwrap_or(packs);
        let parent = packs
            .parent()
            .ok_or(AppError::InvalidPath("the packs folder has no parent"))?;
        Self::new_in(parent)
    }

    pub fn is_staging_name(name: &OsStr) -> bool {
        name.to_string_lossy().starts_with(STAGING_PREFIX)
    }

    /// Removes staging folders in `parent` that a crash left behind. Only for a parent where
    /// they are always unfinished copies.
    pub fn remove_leftovers(parent: &Path) {
        for entry in fs::read_dir(parent).into_iter().flatten().flatten() {
            if Self::is_staging_name(&entry.file_name()) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }

    /// Leaves the folder where it is.
    pub fn keep(self) {
        std::mem::forget(self);
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Renames the folder to `dest`, which must not exist yet.
    pub fn move_to(self, dest: &Path) -> Result<(), AppError> {
        // A rename would silently replace an empty folder on some platforms.
        if fs::symlink_metadata(dest).is_ok() {
            return Err(std::io::Error::from(ErrorKind::AlreadyExists).into());
        }
        fs::rename(&self.path, dest)?;
        Ok(())
    }
}

impl Drop for StagedFolder {
    fn drop(&mut self) {
        // Already gone after a successful `move_to`.
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::pack_test_support::{tree_bytes, write_sheet, TestLibrary};

    #[test]
    fn copies_every_file_and_empty_folder() {
        let library = TestLibrary::new("copy");
        let pack = library.add_pack("Demo", "tester.demo");
        write_sheet(&pack.join("icons"), "player_01", &["player_01_001.png"]);
        fs::create_dir_all(pack.join("a").join("empty")).expect("folder");
        fs::write(pack.join("nested.zip"), "zip").expect("file");
        let to = library.base().join("copy");
        fs::create_dir(&to).expect("folder");

        copy_pack(&pack, &to).expect("copy");
        assert_eq!(tree_bytes(&to), tree_bytes(&pack));
    }

    #[test]
    fn a_change_of_a_file_is_seen() {
        let library = TestLibrary::new("same");
        let pack = library.add_pack("Demo", "tester.demo");
        fs::write(pack.join("a.txt"), "one").expect("file");
        let to = library.base().join("copy");
        fs::create_dir(&to).expect("folder");
        copy_pack(&pack, &to).expect("copy");
        let same = || same_files(&pack, &to).expect("compare");
        assert!(same());

        // Same size, other bytes.
        fs::write(pack.join("a.txt"), "two").expect("file");
        assert!(!same());
        fs::write(pack.join("a.txt"), "one").expect("file");
        assert!(same());
        fs::create_dir(pack.join("empty")).expect("folder");
        assert!(same());
        fs::rename(pack.join("a.txt"), pack.join("b.txt")).expect("rename");
        assert!(!same());
        assert!(same_files(&pack, &library.base().join("gone")).is_err());
    }

    #[test]
    fn a_staged_folder_is_removed_unless_it_is_moved() {
        let library = TestLibrary::new("staged");
        let packs = library.layout.texture_loader_packs();
        let staged = StagedFolder::beside_packs(&library.layout).expect("staged");
        let path = staged.path().to_path_buf();
        assert!(!path.starts_with(packs.canonicalize().expect("packs")));
        fs::write(path.join("a.txt"), "a").expect("file");
        drop(staged);
        assert!(!path.exists());

        let staged = StagedFolder::beside_packs(&library.layout).expect("staged");
        fs::write(staged.path().join("a.txt"), "a").expect("file");
        let taken = library.add_pack("Taken", "tester.taken");
        let before = tree_bytes(&taken);
        staged.move_to(&taken).expect_err("already exists");
        assert_eq!(tree_bytes(&taken), before);

        let staged = StagedFolder::beside_packs(&library.layout).expect("staged");
        fs::write(staged.path().join("a.txt"), "a").expect("file");
        staged.move_to(&packs.join("New")).expect("move");
        assert_eq!(
            fs::read(packs.join("New").join("a.txt")).expect("read"),
            b"a"
        );
    }
}
