//! Files of an installed pack, listed without following links.
//!
//! Browsing, exporting, duplicating and backing up a pack must stay inside the pack folder. A
//! link in a pack can point anywhere on the disk, so it is reported and never opened.

use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::core::errors::AppError;
use crate::core::safe_fs::shorten_path_for_display;

/// One regular file of a pack.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackFile {
    pub path: PathBuf,
    /// Path below the pack folder.
    pub relative: PathBuf,
}

/// Everything below a pack folder. Paths are sorted, and a folder comes before its content.
#[derive(Debug, Default)]
pub struct PackTree {
    /// Relative to the pack folder.
    pub folders: Vec<PathBuf>,
    pub files: Vec<PackFile>,
    /// Links and special files, relative to the pack folder. They are not opened.
    pub links: Vec<PathBuf>,
}

impl PackTree {
    pub fn read(root: &Path) -> Result<Self, AppError> {
        let mut tree = Self::default();
        let mut stack = vec![PathBuf::new()];
        while let Some(folder) = stack.pop() {
            for entry in fs::read_dir(root.join(&folder))? {
                let entry = entry?;
                let relative = folder.join(entry.file_name());
                // `DirEntry::file_type` describes a link itself, not what it points to.
                let kind = entry.file_type()?;
                if kind.is_dir() {
                    stack.push(relative.clone());
                    tree.folders.push(relative);
                } else if kind.is_file() {
                    tree.files.push(PackFile {
                        path: entry.path(),
                        relative,
                    });
                } else {
                    tree.links.push(relative);
                }
            }
        }
        tree.folders.sort();
        tree.files.sort_by(|a, b| a.relative.cmp(&b.relative));
        tree.links.sort();
        Ok(tree)
    }

    /// Everything in the pack, for work that needs a complete copy. A link would be missing from
    /// the copy, so a pack that contains one is refused.
    pub fn read_complete(root: &Path) -> Result<Self, AppError> {
        let tree = Self::read(root)?;
        match tree.links.first() {
            None => Ok(tree),
            Some(link) => Err(AppError::IoError(format!(
                "this pack contains a link (`{}`). Links can point outside the pack, so it cannot be copied. Replace the link with the real file and try again",
                shorten_path_for_display(link)
            ))),
        }
    }
}

/// A relative path with `/` separators on every platform.
pub fn slash_path(path: &Path) -> String {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(name) => Some(name.to_string_lossy()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// True when `path` itself is a link. A path that cannot be read counts as one.
pub fn is_link(path: &Path) -> bool {
    fs::symlink_metadata(path).map_or(true, |meta| meta.file_type().is_symlink())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_folders_and_files_in_order() {
        let root = std::env::temp_dir().join(format!("tm2-pack-tree-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("icons").join("empty")).expect("folders");
        fs::write(root.join("pack.json"), b"{}").expect("file");
        fs::write(root.join("icons").join("a.png"), b"a").expect("file");

        let tree = PackTree::read(&root).expect("read");
        assert_eq!(
            tree.folders,
            [PathBuf::from("icons"), Path::new("icons").join("empty")]
        );
        let files: Vec<_> = tree
            .files
            .iter()
            .map(|file| file.relative.clone())
            .collect();
        assert_eq!(
            files,
            [Path::new("icons").join("a.png"), PathBuf::from("pack.json")]
        );
        assert!(tree.links.is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn reports_links_without_following_them() {
        use std::os::unix::fs::symlink;

        let base = std::env::temp_dir().join(format!("tm2-pack-links-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let root = base.join("pack");
        let outside = base.join("outside");
        fs::create_dir_all(&root).expect("folders");
        fs::create_dir_all(&outside).expect("folders");
        fs::write(outside.join("secret.png"), b"secret").expect("file");
        symlink(&outside, root.join("linked-folder")).expect("link");
        symlink(outside.join("secret.png"), root.join("linked.png")).expect("link");
        symlink(&root, root.join("loop")).expect("link");

        let tree = PackTree::read(&root).expect("read");
        assert!(tree.files.is_empty());
        assert!(tree.folders.is_empty());
        assert_eq!(
            tree.links,
            ["linked-folder", "linked.png", "loop"].map(PathBuf::from)
        );
        let err = PackTree::read_complete(&root).expect_err("links are refused");
        assert!(err.to_string().contains("linked-folder"), "{err}");
        assert!(is_link(&root.join("linked.png")));
        assert!(!is_link(&outside.join("secret.png")));
        assert!(is_link(&root.join("missing.png")));
        let _ = fs::remove_dir_all(&base);
    }
}
