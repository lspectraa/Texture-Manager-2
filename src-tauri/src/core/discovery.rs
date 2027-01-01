use std::collections::{HashMap, HashSet};
use std::ffi::OsStr;
use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::core::dir_entry::{self, EntryKind};
use crate::core::errors::AppError;
use crate::core::mass_fx::MASS_FX_OUTPUT_DIR;
use crate::core::plist_assets::{resolve_image_beside_plist_in, SiblingIndex};
use crate::core::porter::porter_stem_eligible;

/// True when `path` is under `input_root` and either:
/// - the first path segment after `input_root` is one of the tool output buckets
///   (`Split`, `Merged`, `Ported`, `GeneratedGlow`, `MassFX`, `ConvertedToLatestVersion`, `Randomized`,
///   `Upscaled`), or
/// - any nested segment is `GeneratedGlow` or `MassFX` (for the icon output inside
///   `icons/GeneratedGlow` and `icons/MassFX`).
pub fn path_is_under_reserved_output_subtree(input_root: &Path, path: &Path) -> bool {
    let Ok(rel) = path.strip_prefix(input_root) else {
        return false;
    };
    let components: Vec<&OsStr> = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(name) => Some(name),
            _ => None,
        })
        .collect();
    let Some(first) = components.first().copied() else {
        return false;
    };
    if reserved_output_dir_name(first) {
        return true;
    }
    components.iter().copied().any(|name| {
        let name = name.to_string_lossy();
        name.eq_ignore_ascii_case("GeneratedGlow") || name.eq_ignore_ascii_case(MASS_FX_OUTPUT_DIR)
    })
}

/// True when `name` is a TM2 reserved tool-output folder (`Split`, `Merged`, …).
pub fn is_reserved_output_dir_name(name: &OsStr) -> bool {
    let s = name.to_string_lossy();
    s.eq_ignore_ascii_case("Split")
        || s.eq_ignore_ascii_case("Merged")
        || s.eq_ignore_ascii_case("Ported")
        || s.eq_ignore_ascii_case("GeneratedGlow")
        || s.eq_ignore_ascii_case(MASS_FX_OUTPUT_DIR)
        || s.eq_ignore_ascii_case("ConvertedToLatestVersion")
        || s.eq_ignore_ascii_case("Randomized")
        || s.eq_ignore_ascii_case("Upscaled")
}

fn reserved_output_dir_name(name: &OsStr) -> bool {
    is_reserved_output_dir_name(name)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SheetCandidate {
    pub stem: String,
    pub relative_dir: PathBuf,
    pub plist_path: PathBuf,
    pub png_path: PathBuf,
}

/// Every non-folder entry below a folder, from one walk. Tool-output folders
/// ([`path_is_under_reserved_output_subtree`]) are left out.
///
/// An operation that needs several of the `discover_*` lists walks the tree once and asks this
/// listing for each of them.
pub struct FileListing {
    root: PathBuf,
    /// In walk order: files of one folder keep the order of its directory listing.
    files: Vec<ListedFile>,
}

struct ListedFile {
    path: PathBuf,
    /// False for broken links and special files.
    is_file: bool,
}

impl FileListing {
    pub fn walk(root: &Path) -> Result<Self, AppError> {
        Ok(Self {
            root: root.to_path_buf(),
            files: collect_files_recursive(root)?,
        })
    }

    /// A listing of regular files that another walk below `root` found. Files in tool-output
    /// folders are left out, as in [`Self::walk`].
    pub fn from_files(root: &Path, files: impl IntoIterator<Item = PathBuf>) -> Self {
        Self {
            root: root.to_path_buf(),
            files: files
                .into_iter()
                .filter(|path| {
                    !path
                        .parent()
                        .is_some_and(|dir| path_is_under_reserved_output_subtree(root, dir))
                })
                .map(|path| ListedFile {
                    path,
                    is_file: true,
                })
                .collect(),
        }
    }

    pub fn paths(&self) -> impl Iterator<Item = &Path> {
        self.files.iter().map(|file| file.path.as_path())
    }

    pub fn sheet_pairs(&self) -> Result<Vec<SheetCandidate>, AppError> {
        sheet_pairs_in(&self.root, &self.files)
    }

    /// `.png` files that are not the sheet image for any discovered plist/png pair (same relative
    /// folder + stem as a paired plist).
    pub fn standalone_pngs(&self, paired_png_paths: &HashSet<PathBuf>) -> Vec<PathBuf> {
        let mut out: Vec<PathBuf> = self
            .unpaired_pngs(paired_png_paths)
            .filter(|(_, stem)| porter_stem_eligible(stem))
            .map(|(path, _)| path.to_path_buf())
            .collect();
        out.sort();
        out
    }

    /// Unpaired `.png` files with relative folder + stem keys. Used when resolving a vanilla
    /// game-files plist for PNG-only spritesheets.
    pub fn unpaired_png_keys(
        &self,
        paired_png_paths: &HashSet<PathBuf>,
    ) -> Result<Vec<UnpairedPngKey>, AppError> {
        let mut out: Vec<UnpairedPngKey> = Vec::new();
        for (path, stem) in self.unpaired_pngs(paired_png_paths) {
            let relative_file = path
                .strip_prefix(&self.root)
                .map_err(|_| AppError::InvalidOperation("failed to compute relative file path"))?;
            let relative_dir = relative_file
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_default();
            out.push(UnpairedPngKey {
                stem: stem.to_string(),
                relative_dir,
                png_path: path.to_path_buf(),
            });
        }
        out.sort_by(|left, right| {
            left.relative_dir
                .cmp(&right.relative_dir)
                .then_with(|| left.stem.cmp(&right.stem))
        });
        Ok(out)
    }

    /// `.fnt` files whose stem ends with `-hd` or `-uhd` (classic porter eligibility).
    pub fn standalone_fnts(&self) -> Vec<PathBuf> {
        let mut out: Vec<PathBuf> = self
            .paths()
            .filter(|path| has_extension(path, "fnt"))
            .filter(|path| {
                path.file_stem()
                    .and_then(|stem| stem.to_str())
                    .is_some_and(porter_stem_eligible)
            })
            .map(Path::to_path_buf)
            .collect();
        out.sort();
        out
    }

    fn unpaired_pngs<'a>(
        &'a self,
        paired_png_paths: &'a HashSet<PathBuf>,
    ) -> impl Iterator<Item = (&'a Path, &'a str)> {
        self.files
            .iter()
            .filter(|file| {
                file.is_file
                    && has_extension(&file.path, "png")
                    && !paired_png_paths.contains(&file.path)
            })
            .filter_map(|file| {
                let stem = file.path.file_stem()?.to_str()?;
                Some((file.path.as_path(), stem))
            })
    }
}

pub(crate) fn has_extension(path: &Path, wanted: &str) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(wanted))
}

pub fn discover_sheet_pairs(input_dir: &Path) -> Result<Vec<SheetCandidate>, AppError> {
    FileListing::walk(input_dir)?.sheet_pairs()
}

fn sheet_pairs_in(input_dir: &Path, files: &[ListedFile]) -> Result<Vec<SheetCandidate>, AppError> {
    let mut plists: HashMap<PathBuf, PathBuf> = HashMap::new();
    let mut pngs: HashMap<PathBuf, PathBuf> = HashMap::new();

    for ListedFile { path: file, .. } in files {
        let Some(stem) = file.file_stem().and_then(|value| value.to_str()) else {
            continue;
        };
        let Some(ext) = file.extension().and_then(|value| value.to_str()) else {
            continue;
        };

        let relative_file = file
            .strip_prefix(input_dir)
            .map_err(|_| AppError::InvalidOperation("failed to compute relative file path"))?
            .to_path_buf();
        let parent = relative_file
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default();
        let key = parent.join(stem);

        match ext.to_ascii_lowercase().as_str() {
            "plist" => {
                plists.insert(key, file.clone());
            }
            "png" => {
                pngs.insert(key, file.clone());
            }
            _ => {}
        }
    }

    let mut pairs: Vec<SheetCandidate> = Vec::new();
    let mut paired_plist_paths: HashSet<PathBuf> = HashSet::new();
    for (key, plist_path) in &plists {
        if let Some(png_path) = pngs.get(key) {
            let stem = key
                .file_name()
                .and_then(|value| value.to_str())
                .ok_or(AppError::InvalidOperation("invalid sheet key stem"))?
                .to_string();
            let relative_dir = key.parent().map(Path::to_path_buf).unwrap_or_default();
            paired_plist_paths.insert(plist_path.clone());
            pairs.push(SheetCandidate {
                stem,
                relative_dir,
                plist_path: plist_path.clone(),
                png_path: png_path.clone(),
            });
        }
    }

    let mut siblings = SiblingIndex::default();
    for plist_path in plists.into_values() {
        if paired_plist_paths.contains(&plist_path) {
            continue;
        }
        let Some(png_path) = resolve_image_beside_plist_in(&mut siblings, &plist_path, None) else {
            continue;
        };
        let stem = plist_path
            .file_stem()
            .and_then(|value| value.to_str())
            .ok_or(AppError::InvalidOperation("invalid sheet key stem"))?
            .to_string();
        let relative_dir = plist_path
            .strip_prefix(input_dir)
            .ok()
            .and_then(|rel| rel.parent())
            .map(Path::to_path_buf)
            .unwrap_or_default();
        pairs.push(SheetCandidate {
            stem,
            relative_dir,
            plist_path,
            png_path,
        });
    }

    // The folder breaks ties, so sheets that share a stem do not come out in hash-map order.
    pairs.sort_by(|left, right| {
        left.stem
            .cmp(&right.stem)
            .then_with(|| left.relative_dir.cmp(&right.relative_dir))
    });
    Ok(pairs)
}

/// Unpaired `.png` files under `input_dir` (no matching plist), with no stem eligibility filter.
/// Used by Convert to New Version to copy-through assets like `edit_eAlphaBtn_001.png`.
#[cfg(test)]
pub fn discover_unpaired_pngs(
    input_dir: &Path,
    paired_png_paths: &HashSet<PathBuf>,
) -> Result<Vec<PathBuf>, AppError> {
    let keys = discover_unpaired_png_keys(input_dir, paired_png_paths)?;
    Ok(keys.into_iter().map(|entry| entry.png_path).collect())
}

/// An unpaired pack PNG with its discovery key (`relative_dir` + `stem`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnpairedPngKey {
    pub stem: String,
    pub relative_dir: PathBuf,
    pub png_path: PathBuf,
}

/// Unpaired `.png` files under `input_dir` with relative folder + stem keys.
/// Used when resolving a vanilla game-files plist for PNG-only spritesheets.
#[cfg(test)]
pub fn discover_unpaired_png_keys(
    input_dir: &Path,
    paired_png_paths: &HashSet<PathBuf>,
) -> Result<Vec<UnpairedPngKey>, AppError> {
    FileListing::walk(input_dir)?.unpaired_png_keys(paired_png_paths)
}

pub fn discover_merge_source_dirs(input_dir: &Path) -> Result<Vec<PathBuf>, AppError> {
    let all_dirs = collect_dirs_recursive(input_dir)?;
    let mut dirs: Vec<PathBuf> = all_dirs
        .into_iter()
        .filter(|dir| directory_has_direct_plist_file(dir))
        .collect();

    dirs.sort();
    Ok(dirs)
}

/// First-match file-name index of a folder tree (PERF-01, PERF-13).
///
/// Replaces a full tree walk per looked-up name with one walk per tree. The walk is the one the
/// per-name `recursive_find_file_named` helpers do: a stack DFS from `root`, entries in
/// `read_dir` order, every non-folder entry of a folder checked before any of its subfolders,
/// names compared ASCII-case-insensitively, and the first match wins. Like those helpers
/// (`fs::read_dir(&dir).ok()?`), the walk stops at the first folder it cannot read, so a name
/// first seen after that point is not found. Every lookup therefore returns exactly what the
/// per-name walk returned for an unchanged tree.
#[derive(Debug, Default)]
pub struct FirstMatchNameIndex {
    by_name: HashMap<String, PathBuf>,
}

impl FirstMatchNameIndex {
    /// Walk `root` once. Only names for which `keep(name)` is true are stored; a lookup must only
    /// ask for names that pass `keep`.
    pub fn build(root: &Path, keep: impl Fn(&str) -> bool) -> Self {
        #[cfg(test)]
        name_index_test_hooks::count_walk();
        let mut by_name: HashMap<String, PathBuf> = HashMap::new();
        let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else {
                // Same as the per-name walk: an unreadable folder ends the search.
                break;
            };
            for entry in entries.flatten() {
                if dir_entry::is_dir(&entry) {
                    stack.push(entry.path());
                    continue;
                }
                let file_name = entry.file_name();
                let Some(name) = file_name.to_str() else {
                    continue;
                };
                if !keep(name) {
                    continue;
                }
                by_name
                    .entry(name.to_ascii_lowercase())
                    .or_insert_with(|| entry.path());
            }
        }
        Self { by_name }
    }

    /// The first file named `file_name` (ASCII case-insensitive) in walk order. Names that are
    /// not a single safe path segment are never found, like the per-name walk.
    pub fn find(&self, file_name: &str) -> Option<&Path> {
        if !crate::core::safe_fs::is_safe_path_segment(file_name) {
            return None;
        }
        self.by_name
            .get(&file_name.to_ascii_lowercase())
            .map(PathBuf::as_path)
    }
}

/// Test-only walk counter for [`FirstMatchNameIndex::build`] (per thread, so parallel tests do
/// not see each other's walks).
#[cfg(test)]
pub(crate) mod name_index_test_hooks {
    use std::cell::Cell;

    thread_local! {
        static WALKS: Cell<usize> = const { Cell::new(0) };
    }

    pub(crate) fn count_walk() {
        WALKS.with(|walks| walks.set(walks.get() + 1));
    }

    pub(crate) fn walks() -> usize {
        WALKS.with(Cell::get)
    }
}

fn collect_files_recursive(root: &Path) -> Result<Vec<ListedFile>, AppError> {
    let mut files: Vec<ListedFile> = Vec::new();
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    let mut seen_dirs: HashSet<PathBuf> = HashSet::new();

    while let Some(dir) = stack.pop() {
        if !seen_dirs.insert(dir.clone()) {
            continue;
        }

        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let path = entry.path();
            match dir_entry::entry_kind(&entry) {
                EntryKind::Dir => {
                    if !path_is_under_reserved_output_subtree(root, &path) {
                        stack.push(path);
                    }
                }
                kind => files.push(ListedFile {
                    path,
                    is_file: kind == EntryKind::File,
                }),
            }
        }
    }

    Ok(files)
}

fn collect_dirs_recursive(root: &Path) -> Result<Vec<PathBuf>, AppError> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
    let mut seen_dirs: HashSet<PathBuf> = HashSet::new();

    while let Some(dir) = stack.pop() {
        if !seen_dirs.insert(dir.clone()) {
            continue;
        }
        dirs.push(dir.clone());

        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            if dir_entry::is_dir(&entry) {
                let path = entry.path();
                if !path_is_under_reserved_output_subtree(root, &path) {
                    stack.push(path);
                }
            }
        }
    }

    Ok(dirs)
}

fn directory_has_direct_plist_file(directory: &Path) -> bool {
    let Ok(read_dir) = fs::read_dir(directory) else {
        return false;
    };

    read_dir.filter_map(Result::ok).any(|entry| {
        has_extension(Path::new(&entry.file_name()), "plist") && dir_entry::is_file(&entry)
    })
}

#[cfg(test)]
mod reserved_path_tests {
    use std::path::Path;

    use super::path_is_under_reserved_output_subtree;

    #[test]
    fn split_merged_ported_direct_children_are_reserved() {
        let root = Path::new("C:/proj/textures");
        assert!(path_is_under_reserved_output_subtree(
            root,
            Path::new("C:/proj/textures/Split/Icons")
        ));
        assert!(path_is_under_reserved_output_subtree(
            root,
            Path::new("C:/proj/textures/merged/out")
        ));
        assert!(path_is_under_reserved_output_subtree(
            root,
            Path::new("C:/proj/textures/PORTED/foo.plist")
        ));
        assert!(path_is_under_reserved_output_subtree(
            root,
            Path::new("C:/proj/textures/GeneratedGlow/icon.plist")
        ));
        assert!(path_is_under_reserved_output_subtree(
            root,
            Path::new("C:/proj/textures/ConvertedToLatestVersion/sheet.plist")
        ));
    }

    #[test]
    fn nested_non_reserved_paths_not_flagged() {
        let root = Path::new("C:/proj/textures");
        assert!(!path_is_under_reserved_output_subtree(
            root,
            Path::new("C:/proj/textures/mods/pack/Icons")
        ));
        assert!(path_is_under_reserved_output_subtree(
            root,
            Path::new("C:/proj/textures/icons/GeneratedGlow/player_01.plist")
        ));
    }

    #[test]
    fn mass_fx_output_is_reserved_at_the_top_and_inside_icons() {
        let root = Path::new("C:/proj/textures");
        for path in [
            "C:/proj/textures/MassFX/player_01-uhd.plist",
            "C:/proj/textures/icons/MassFX/player_01-uhd.plist",
            "C:/proj/textures/icons/massfx/player_01-uhd.png",
        ] {
            assert!(
                path_is_under_reserved_output_subtree(root, Path::new(path)),
                "{path}"
            );
        }
        assert!(super::is_reserved_output_dir_name(std::ffi::OsStr::new(
            "MassFX"
        )));
        assert!(!path_is_under_reserved_output_subtree(
            root,
            Path::new("C:/proj/textures/icons/MassFXish/player_01-uhd.plist")
        ));
    }
}
