//! Folder-or-file checks for directory listings that need no `stat` call per entry.
//!
//! `Path::is_dir` and `Path::is_file` ask the file system again for every path. A directory
//! listing already carries the entry type, so only symbolic links (which both functions follow)
//! need that extra call. The answers are the same as `Path::is_dir` / `Path::is_file`.

use std::fs::DirEntry;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    Dir,
    File,
    /// Broken links, sockets, devices and entries whose type cannot be read.
    Other,
}

/// Type of `entry` with symbolic links followed.
pub fn entry_kind(entry: &DirEntry) -> EntryKind {
    if let Ok(file_type) = entry.file_type() {
        if file_type.is_dir() {
            return EntryKind::Dir;
        }
        if file_type.is_file() {
            return EntryKind::File;
        }
    }
    match std::fs::metadata(entry.path()) {
        Ok(metadata) if metadata.is_dir() => EntryKind::Dir,
        Ok(metadata) if metadata.is_file() => EntryKind::File,
        _ => EntryKind::Other,
    }
}

pub fn is_dir(entry: &DirEntry) -> bool {
    entry_kind(entry) == EntryKind::Dir
}

pub fn is_file(entry: &DirEntry) -> bool {
    entry_kind(entry) == EntryKind::File
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::{entry_kind, EntryKind};

    #[test]
    fn matches_the_path_checks_for_files_folders_and_links() {
        let root = std::env::temp_dir().join(format!("tm2-entry-kind-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("folder")).expect("folder");
        fs::write(root.join("file.txt"), b"x").expect("file");
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(root.join("folder"), root.join("link-to-folder")).expect("link");
            symlink(root.join("file.txt"), root.join("link-to-file")).expect("link");
            symlink(root.join("missing"), root.join("broken-link")).expect("link");
        }

        let mut seen = 0;
        for entry in fs::read_dir(&root).expect("read_dir").flatten() {
            let path = entry.path();
            let expected = if path.is_dir() {
                EntryKind::Dir
            } else if path.is_file() {
                EntryKind::File
            } else {
                EntryKind::Other
            };
            assert_eq!(entry_kind(&entry), expected, "{}", path.display());
            seen += 1;
        }
        assert_eq!(seen, if cfg!(unix) { 5 } else { 2 });
        let _ = fs::remove_dir_all(&root);
    }
}
