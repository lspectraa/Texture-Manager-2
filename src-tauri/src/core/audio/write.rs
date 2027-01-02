//! Writing the sounds into a pack.
//!
//! Every sound is finished in memory before the pack is touched. Then the pack is backed up, and
//! the files are swapped in one after the other. When one of them fails, those before it are put
//! back, so a pack never has half of a change.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};

use crate::core::audio::loudness::Loudness;
use crate::core::audio::pack::{
    file_of_slot, game_folder, resolve_pack, scan_pack, FileStamp, PackAudio,
};
use crate::core::audio::render::{can_copy, encode_for_slot, level_change, Recipe};
use crate::core::audio::session::{SoundStore, UNKNOWN_SLOT};
use crate::core::audio::slots::{slot_by_id, Slot};
use crate::core::contracts::OperationKind;
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::pack_backup::{back_up_pack, ensure_pack_can_be_backed_up};
use crate::core::pack_copy::StagedFolder;
use crate::core::pack_installer::installed_pack_containing;
use crate::core::pack_tree::is_link;
use crate::core::safe_fs::{parse_user_absolute_path, shorten_path_for_display};

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Replace {
        source: String,
        recipe: Recipe,
    },
    /// Takes the sound out of the pack, so the game plays its own again.
    Remove,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub slot: String,
    /// The file of the pack that the user was told would be replaced or removed.
    pub seen: Option<FileStamp>,
    pub action: Action,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteRequest {
    pub pack_dir: String,
    pub changes: Vec<Change>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WriteStage {
    Preparing,
    BackingUp,
    Writing,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteProgress {
    pub stage: WriteStage,
    pub done: usize,
    pub total: usize,
    /// The sound that is worked on.
    pub slot: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Written,
    /// The bytes of the file that was chosen.
    Copied,
    /// The pack already had exactly this.
    Unchanged,
    Removed,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WrittenSound {
    pub slot: String,
    pub outcome: Outcome,
    /// Measured in the written file.
    pub loudness: Option<Loudness>,
    pub peak_limited: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteReport {
    pub sounds: Vec<WrittenSound>,
    pub backed_up: bool,
    /// The pack as it is now.
    pub pack: PackAudio,
}

pub struct WriteEnv<'a> {
    pub layout: &'a GameFilesLayout,
    /// What the settings say about this tool.
    pub backup: bool,
    pub cancel: &'a AtomicBool,
}

/// One file to change. Nothing in here has happened yet.
struct Step {
    slot: &'static Slot,
    /// The file of the pack that goes away.
    old: Option<PathBuf>,
    /// `None` to only remove the old one.
    new: Option<Vec<u8>>,
}

pub fn write_sounds(
    env: &WriteEnv,
    request: &WriteRequest,
    sounds: &SoundStore,
    on_progress: &dyn Fn(WriteProgress),
) -> Result<WriteReport, AppError> {
    let pack = resolve_pack(&request.pack_dir)?;
    let folder = game_folder(&pack)?;
    refuse_game_resources(&folder, env.layout)?;
    if request.changes.is_empty() {
        return Err(AppError::InvalidOperation("there is nothing to write"));
    }
    let library_pack = env
        .backup
        .then(|| installed_pack_containing(&folder, env.layout))
        .flatten();
    if let Some(pack) = &library_pack {
        ensure_pack_can_be_backed_up(pack, env.layout)?;
    }

    let total = request.changes.len();
    let progress = |stage: WriteStage, done: usize, slot: Option<&str>| {
        on_progress(WriteProgress {
            stage,
            done,
            total,
            slot: slot.map(str::to_string),
        });
    };
    let mut steps: Vec<Step> = Vec::new();
    let mut written: Vec<WrittenSound> = Vec::new();
    for (done, change) in request.changes.iter().enumerate() {
        ensure_running(env.cancel)?;
        let slot = slot_by_id(&change.slot).ok_or(UNKNOWN_SLOT)?;
        if written.iter().any(|sound| sound.slot == slot.id) {
            return Err(AppError::InvalidOperation(
                "a sound is in the list of changes twice",
            ));
        }
        progress(WriteStage::Preparing, done, Some(&slot.id));
        let old = seen_file(&folder, slot, change.seen.as_ref())?;
        let (step, sound) = prepare(slot, old, &change.action, sounds)?;
        steps.extend(step);
        written.push(sound);
    }
    ensure_running(env.cancel)?;

    let backed_up = !steps.is_empty() && library_pack.is_some();
    if let (true, Some(pack)) = (backed_up, &library_pack) {
        progress(WriteStage::BackingUp, total, None);
        back_up_pack(pack, OperationKind::Audio, env.layout)?;
    }
    if !steps.is_empty() {
        progress(WriteStage::Writing, total, None);
        // Encoding took a while. What is replaced must still be what the user was shown.
        for change in &request.changes {
            let slot = slot_by_id(&change.slot).ok_or(UNKNOWN_SLOT)?;
            seen_file(&folder, slot, change.seen.as_ref())?;
        }
        swap_in(&folder, &steps)?;
    }
    Ok(WriteReport {
        sounds: written,
        backed_up,
        pack: scan_pack(&request.pack_dir)?,
    })
}

fn ensure_running(cancel: &AtomicBool) -> Result<(), AppError> {
    if cancel.load(Ordering::Acquire) {
        Err(AppError::Cancelled)
    } else {
        Ok(())
    }
}

/// The game's own sounds have the same names, and there is no second copy of them.
fn refuse_game_resources(folder: &Path, layout: &GameFilesLayout) -> Result<(), AppError> {
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let own = &layout.resources;
    if !own.as_os_str().is_empty() && real(folder).starts_with(real(own)) {
        return Err(AppError::InvalidOperation(
            "this is Geometry Dash's own Resources folder. Choose a texture pack instead",
        ));
    }
    Ok(())
}

/// The file that the change replaces, when it still is the one the user saw.
fn seen_file(
    folder: &Path,
    slot: &Slot,
    seen: Option<&FileStamp>,
) -> Result<Option<PathBuf>, AppError> {
    let target = folder.join(&slot.file);
    if target.symlink_metadata().is_ok() && is_link(&target) {
        return Err(AppError::IoError(format!(
            "`{}` is a link to another file. Remove it from the pack first",
            slot.file
        )));
    }
    let found = file_of_slot(folder, slot)?;
    let stamp = found.as_deref().map(FileStamp::of).transpose()?;
    if stamp.as_ref() != seen {
        return Err(AppError::IoError(format!(
            "`{}` was changed in the pack since it was listed here. Read the pack again",
            slot.file
        )));
    }
    Ok(found)
}

fn prepare(
    slot: &'static Slot,
    old: Option<PathBuf>,
    action: &Action,
    sounds: &SoundStore,
) -> Result<(Option<Step>, WrittenSound), AppError> {
    let report = |outcome, loudness, peak_limited| WrittenSound {
        slot: slot.id.clone(),
        outcome,
        loudness,
        peak_limited,
    };
    let (source, recipe) = match action {
        Action::Replace { source, recipe } => (parse_user_absolute_path(source)?, recipe),
        Action::Remove => {
            let gone = report(Outcome::Removed, None, false);
            let step = old.map(|old| Step {
                slot,
                old: Some(old),
                new: None,
            });
            return Ok((step, gone));
        }
    };
    let sound = sounds.open(&source, &recipe.edits)?;
    let edited = sound.edited.loudness()?;
    let change = level_change(edited, recipe.normalize)?;
    let copy = can_copy(
        &sound.source.clip,
        sound.format,
        slot.format(),
        recipe,
        change,
    );
    if copy {
        let bytes = fs::read(&source)?;
        if let Some(old) = &old {
            // Only the exact name: a file in other letter case still gets the right one.
            if old.ends_with(&slot.file) && fs::read(old)? == bytes {
                let same = report(Outcome::Unchanged, Some(edited), change.peak_limited);
                return Ok((None, same));
            }
        }
        let step = Step {
            slot,
            old,
            new: Some(bytes),
        };
        let copied = report(Outcome::Copied, Some(edited), change.peak_limited);
        return Ok((Some(step), copied));
    }
    let encoded = encode_for_slot(&sound.edited.clip, slot.format(), recipe.normalize, change)?;
    let step = Step {
        slot,
        old,
        new: Some(encoded.bytes),
    };
    let done = report(
        Outcome::Written,
        Some(encoded.loudness),
        encoded.peak_limited,
    );
    Ok((Some(step), done))
}

/// A file that was moved, for the way back.
struct Moved {
    from: PathBuf,
    to: PathBuf,
}

fn swap_in(folder: &Path, steps: &[Step]) -> Result<(), AppError> {
    // In the same folder, so every move is a rename. The game does not look into folders.
    let staged = StagedFolder::new_in(folder)?;
    for (at, step) in steps.iter().enumerate() {
        if let Some(bytes) = &step.new {
            fs::write(new_file(&staged, at), bytes)?;
        }
    }
    let mut moved: Vec<Moved> = Vec::new();
    let result = steps
        .iter()
        .enumerate()
        .try_for_each(|(at, step)| swap_one(folder, &staged, at, step, &mut moved));
    let Err(err) = result else { return Ok(()) };
    let mut undone = true;
    for file in moved.iter().rev() {
        undone &= fs::rename(&file.to, &file.from).is_ok();
    }
    if !undone {
        let kept = shorten_path_for_display(staged.path());
        staged.keep();
        return Err(AppError::IoError(format!(
            "writing into the pack failed: {err}. The sounds it had before are in `{kept}`"
        )));
    }
    Err(err)
}

fn new_file(staged: &StagedFolder, at: usize) -> PathBuf {
    staged.path().join(format!("{at}-new"))
}

fn swap_one(
    folder: &Path,
    staged: &StagedFolder,
    at: usize,
    step: &Step,
    moved: &mut Vec<Moved>,
) -> Result<(), AppError> {
    let mut rename = |from: PathBuf, to: PathBuf| -> Result<(), AppError> {
        fs::rename(&from, &to).map_err(|err| {
            AppError::IoError(format!("`{}` could not be changed: {err}", step.slot.file))
        })?;
        moved.push(Moved { from, to });
        Ok(())
    };
    if let Some(old) = &step.old {
        rename(old.clone(), staged.path().join(format!("{at}-old")))?;
    }
    if step.new.is_some() {
        let target = folder.join(&step.slot.file);
        // A rename would silently replace a file that is not in the list of changes.
        if target.symlink_metadata().is_ok() {
            return Err(AppError::IoError(format!(
                "`{}` already exists in the pack",
                step.slot.file
            )));
        }
        rename(new_file(staged, at), target)?;
    }
    Ok(())
}
