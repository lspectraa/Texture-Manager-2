//! Writing one file to the place the user picked in a save dialog, for content that comes from
//! an installed pack: the pack itself is never written to, and a file that is already there is
//! only replaced by a complete one.

use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::core::errors::AppError;
use crate::core::safe_fs::{parse_user_absolute_path, shorten_path_for_display};

/// The file to write for `chosen`, the answer of the save dialog.
///
/// Save dialogs can return a name without the extension, so a missing one is added. Android
/// commits exactly the path it handed out, so it stays as it is there.
pub(crate) fn export_destination(
    chosen: &str,
    extension: &str,
    pack: &Path,
) -> Result<PathBuf, AppError> {
    let path = parse_user_absolute_path(chosen)?;
    let has_extension = path
        .extension()
        .is_some_and(|found| found.eq_ignore_ascii_case(extension));
    let dest = if has_extension || cfg!(target_os = "android") {
        path
    } else {
        let mut name = path
            .file_name()
            .ok_or(AppError::InvalidPath("choose a file name"))?
            .to_os_string();
        name.push(".");
        name.push(extension);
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
    ensure_outside_pack(&dest, pack)?;
    Ok(dest)
}

fn ensure_outside_pack(dest: &Path, pack: &Path) -> Result<(), AppError> {
    let parent = dest
        .parent()
        .filter(|parent| parent.is_dir())
        .ok_or(AppError::InvalidPath(
            "the folder to save in does not exist",
        ))?;
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    if real(parent).starts_with(real(pack)) {
        return Err(AppError::InvalidOperation(
            "choose a place outside the pack folder",
        ));
    }
    Ok(())
}

/// A new, hidden file next to the final one. It is removed unless [`Self::finish`] succeeds.
pub(crate) struct PartialFile {
    pub(crate) path: PathBuf,
}

impl PartialFile {
    pub(crate) fn beside(dest: &Path) -> Result<Self, AppError> {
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

    pub(crate) fn finish(self, dest: &Path) -> Result<(), AppError> {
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
