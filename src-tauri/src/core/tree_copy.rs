//! Copies a folder tree: folders first, then the files in parallel.
//!
//! A texture pack is thousands of small files. Most of the time per file is spent waiting for
//! the file system (and, on Windows, the virus scanner), so copying several at once is faster.

use std::fs;
use std::path::{Path, PathBuf};

use rayon::prelude::*;

use crate::core::dir_entry::{entry_kind, EntryKind};
use crate::core::errors::AppError;

/// Copies everything below `source` into `destination`, overwriting files that exist. Files for
/// which `skip_file` returns true are left out. Links are followed; other entries are ignored.
pub fn copy_tree(
    source: &Path,
    destination: &Path,
    skip_file: fn(&Path) -> bool,
) -> Result<(), AppError> {
    let mut files = Vec::new();
    create_folders(source, destination, skip_file, &mut files)?;
    let copied: Vec<Result<(), AppError>> = files
        .par_iter()
        .map(|(from, to)| {
            fs::copy(from, to)?;
            Ok(())
        })
        .collect();
    // The first failure in listing order, whichever thread met it.
    copied.into_iter().collect()
}

/// Creates the folder tree and lists the files to copy as (from, to).
fn create_folders(
    source: &Path,
    destination: &Path,
    skip_file: fn(&Path) -> bool,
    files: &mut Vec<(PathBuf, PathBuf)>,
) -> Result<(), AppError> {
    fs::create_dir_all(destination)?;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let from = entry.path();
        let to = destination.join(entry.file_name());
        match entry_kind(&entry) {
            EntryKind::Dir => create_folders(&from, &to, skip_file, files)?,
            EntryKind::File if !skip_file(&from) => files.push((from, to)),
            EntryKind::File | EntryKind::Other => {}
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::copy_tree;
    use std::fs;
    use std::path::{Path, PathBuf};

    fn temp_root(label: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tm2-tree-copy-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("root");
        root
    }

    fn is_text(path: &Path) -> bool {
        path.extension().is_some_and(|extension| extension == "txt")
    }

    #[test]
    fn copies_nested_files_overwrites_and_skips() {
        let root = temp_root("nested");
        let (from, to) = (root.join("from"), root.join("to"));
        fs::create_dir_all(from.join("icons").join("deep")).expect("folders");
        fs::create_dir_all(from.join("empty")).expect("folders");
        for index in 0..60u32 {
            fs::write(
                from.join("icons").join(format!("icon_{index}.png")),
                index.to_le_bytes().repeat(index as usize),
            )
            .expect("file");
        }
        fs::write(from.join("icons").join("deep").join("a.plist"), b"new").expect("file");
        fs::write(from.join("notes.txt"), b"skip me").expect("file");
        fs::create_dir_all(to.join("icons").join("deep")).expect("folders");
        fs::write(to.join("icons").join("deep").join("a.plist"), b"older").expect("file");
        fs::write(to.join("kept.png"), b"kept").expect("file");

        copy_tree(&from, &to, is_text).expect("copy");

        for index in 0..60u32 {
            assert_eq!(
                fs::read(to.join("icons").join(format!("icon_{index}.png"))).expect("copied"),
                index.to_le_bytes().repeat(index as usize)
            );
        }
        assert_eq!(
            fs::read(to.join("icons").join("deep").join("a.plist")).expect("copied"),
            b"new"
        );
        assert!(to.join("empty").is_dir());
        assert!(!to.join("notes.txt").exists());
        assert_eq!(fs::read(to.join("kept.png")).expect("kept"), b"kept");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn reports_a_file_that_cannot_be_written() {
        let root = temp_root("blocked");
        let (from, to) = (root.join("from"), root.join("to"));
        fs::create_dir_all(&from).expect("folders");
        fs::write(from.join("a.png"), b"a").expect("file");
        fs::write(from.join("b.png"), b"b").expect("file");
        fs::create_dir_all(to.join("a.png")).expect("folder in the way");

        assert!(copy_tree(&from, &to, |_| false).is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
