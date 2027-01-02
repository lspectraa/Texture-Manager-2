//! Backup of a library pack before a tool writes into it, and "Restore previous version".
//!
//! A backup is a complete copy at `{game files}/pack-backups/{pack folder}/{time}/pack`, with a
//! `backup.json` beside it. It is outside the `packs` folder, so neither the library nor the
//! game lists it. The newest [`BACKUPS_KEPT`] of each pack are kept.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::core::contracts::{OperationKind, OperationPlan};
use crate::core::errors::AppError;
use crate::core::executor::execute_operation_plan;
use crate::core::game_files::GameFilesLayout;
use crate::core::pack_copy::{copy_pack, same_files, StagedFolder};
use crate::core::pack_installer::{installed_pack_containing, resolve_unlinked_pack_dir};
use crate::core::pack_tree::PackTree;
use crate::core::report::{OperationProgress, OperationReport};
use crate::core::safe_fs::shorten_path_for_display;

const BACKUPS_DIR: &str = "pack-backups";
/// Each backup is as large as the pack, so only a few are kept.
const BACKUPS_KEPT: usize = 3;
const MANIFEST_NAME: &str = "backup.json";
const MANIFEST_VERSION: u32 = 1;
const PACK_COPY_NAME: &str = "pack";

/// The version that "Restore previous version" brings back.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PreviousPackVersion {
    /// Milliseconds since 1970.
    pub created_ms: u64,
    /// What changed the pack after the backup.
    pub operation: OperationKind,
}

/// `backup.json`. Written last, so a folder without it is not a finished backup.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    version: u32,
    /// The pack that was saved. Two Geometry Dash folders can have packs of the same name.
    pack_dir: PathBuf,
    #[serde(flatten)]
    saved: PreviousPackVersion,
}

struct Backup {
    dir: PathBuf,
    saved: PreviousPackVersion,
}

/// Fails when [`back_up_pack`] could not save this pack, so that a long operation does not
/// start for nothing.
pub fn ensure_pack_can_be_backed_up(pack: &Path, layout: &GameFilesLayout) -> Result<(), AppError> {
    resolve_unlinked_pack_dir(&pack.to_string_lossy(), layout)
        .and_then(|pack| PackTree::read_complete(&pack))
        .map(|_| ())
        .map_err(backup_error)
}

/// Saves a complete copy of the pack. The caller may change the pack only after `Ok`.
pub fn back_up_pack(
    pack: &Path,
    operation: impl Into<OperationKind>,
    layout: &GameFilesLayout,
) -> Result<(), AppError> {
    save(pack, operation.into(), layout).map_err(backup_error)?;
    // Only after the new backup is complete.
    remove_old_backups(pack, layout);
    Ok(())
}

/// Runs the plan of a tool page. With `backup`, a library pack that the output folder is, or lies
/// in, is saved first, and the tool does not start when that fails.
///
/// The tool writes straight into the pack, so the copy is made before it is known whether there is
/// something to write. A copy of a pack that the tool left as it was is removed again: three
/// failed runs would otherwise push out every older version.
pub fn run_plan_with_pack_backup<F>(
    plan: &OperationPlan,
    backup: bool,
    layout: &GameFilesLayout,
    mut on_progress: F,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let pack = backup
        .then(|| installed_pack_containing(Path::new(&plan.output_dir), layout))
        .flatten();
    let Some(pack) = pack else {
        return execute_operation_plan(plan, layout, on_progress, cancel);
    };
    ensure_pack_can_be_backed_up(&pack, layout)?;
    let folder_name = pack.file_name().unwrap_or_default().to_string_lossy();
    on_progress(OperationProgress {
        gamesheet_name: format!("Backing up {folder_name}"),
        sprites_completed: 0,
        sprites_total: 1,
        plists_completed: 0,
        plists_total: 0,
    });
    let saved = save(&pack, plan.kind.clone(), layout).map_err(backup_error)?;
    let result = execute_operation_plan(plan, layout, on_progress, cancel);
    // When in doubt, the copy stays.
    if same_files(&pack, &saved.join(PACK_COPY_NAME)).unwrap_or(false) {
        let _ = fs::remove_dir_all(&saved);
    } else {
        remove_old_backups(&pack, layout);
    }
    result
}

fn remove_old_backups(pack: &Path, layout: &GameFilesLayout) {
    for old in backups(pack, layout).iter().skip(BACKUPS_KEPT) {
        let _ = fs::remove_dir_all(&old.dir);
    }
}

/// Returns the folder of the new backup.
fn save(
    pack: &Path,
    operation: OperationKind,
    layout: &GameFilesLayout,
) -> Result<PathBuf, AppError> {
    let folder = backups_dir(pack, layout)?;
    StagedFolder::remove_leftovers(&folder);
    let staged = StagedFolder::new_in(&folder)?;
    let copy = staged.path().join(PACK_COPY_NAME);
    fs::create_dir(&copy)?;
    copy_pack(pack, &copy)?;

    let created_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as u64);
    // The newest backup must also sort first when the clock was set back.
    let newest = backups(pack, layout)
        .first()
        .map_or(0, |b| b.saved.created_ms);
    let created_ms = created_ms.max(newest + 1);
    let manifest = Manifest {
        version: MANIFEST_VERSION,
        pack_dir: pack.to_path_buf(),
        saved: PreviousPackVersion {
            created_ms,
            operation,
        },
    };
    let json = serde_json::to_string_pretty(&manifest)
        .map_err(|err| AppError::ParseError(format!("failed to write {MANIFEST_NAME}: {err}")))?;
    fs::write(staged.path().join(MANIFEST_NAME), json)?;
    let dir = folder.join(created_ms.to_string());
    staged.move_to(&dir)?;
    Ok(dir)
}

/// The backup that [`restore_previous_pack_version`] would use.
pub fn previous_pack_version(pack: &Path, layout: &GameFilesLayout) -> Option<PreviousPackVersion> {
    backups(pack, layout).into_iter().next().map(|b| b.saved)
}

/// Replaces the pack with its newest backup. Files that were added since then are gone too. The
/// backup is used up, so restoring again goes one more version back.
pub fn restore_previous_pack_version(
    pack_dir: &str,
    layout: &GameFilesLayout,
) -> Result<(), AppError> {
    let pack = resolve_unlinked_pack_dir(pack_dir, layout)?;
    let backup = backups(&pack, layout)
        .into_iter()
        .next()
        .ok_or(AppError::InvalidOperation(
            "there is no previous version of this pack",
        ))?;

    let restored = StagedFolder::beside_packs(layout)?;
    copy_pack(&backup.dir.join(PACK_COPY_NAME), restored.path())?;

    // The pack is only replaced now that the copy is complete, and put back if that fails.
    let replaced = StagedFolder::beside_packs(layout)?;
    let current = replaced.path().join(PACK_COPY_NAME);
    fs::rename(&pack, &current)?;
    if let Err(err) = restored.move_to(&pack) {
        if fs::rename(&current, &pack).is_err() {
            let kept = shorten_path_for_display(&current);
            replaced.keep();
            return Err(AppError::IoError(format!(
                "failed to restore the pack: {err}. Its files are in `{kept}`"
            )));
        }
        return Err(err);
    }
    let _ = fs::remove_dir_all(&backup.dir);
    Ok(())
}

/// Removes the backups of a deleted pack: another pack can get the same folder name later.
pub fn delete_pack_backups(pack: &Path, layout: &GameFilesLayout) {
    for backup in backups(pack, layout) {
        let _ = fs::remove_dir_all(&backup.dir);
    }
    // Fails while it still holds backups of a pack in another Geometry Dash folder.
    if let Ok(folder) = backups_dir(pack, layout) {
        let _ = fs::remove_dir(folder);
    }
}

/// Finished backups of this pack, newest first.
fn backups(pack: &Path, layout: &GameFilesLayout) -> Vec<Backup> {
    let Ok(entries) = backups_dir(pack, layout).and_then(|dir| Ok(fs::read_dir(dir)?)) else {
        return Vec::new();
    };
    let mut found: Vec<Backup> = entries
        .flatten()
        // The type of the entry itself, so a link is not followed.
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| !StagedFolder::is_staging_name(&entry.file_name()))
        .filter_map(|entry| {
            let dir = entry.path();
            let manifest: Manifest =
                serde_json::from_slice(&fs::read(dir.join(MANIFEST_NAME)).ok()?).ok()?;
            let usable = manifest.version == MANIFEST_VERSION
                && manifest.pack_dir == pack
                && dir.join(PACK_COPY_NAME).is_dir();
            usable.then_some(Backup {
                dir,
                saved: manifest.saved,
            })
        })
        .collect();
    found.sort_by_key(|backup| std::cmp::Reverse(backup.saved.created_ms));
    found
}

fn backups_dir(pack: &Path, layout: &GameFilesLayout) -> Result<PathBuf, AppError> {
    let folder = pack
        .file_name()
        .ok_or(AppError::InvalidPath("pack folder has invalid name"))?;
    Ok(layout.root.join(BACKUPS_DIR).join(folder))
}

fn backup_error(err: AppError) -> AppError {
    let reason = match err {
        AppError::InvalidPath(reason) | AppError::InvalidOperation(reason) => reason.to_string(),
        AppError::IoError(reason) | AppError::ParseError(reason) => reason,
        AppError::Cancelled => err.to_string(),
    };
    AppError::IoError(format!(
        "the pack could not be backed up, so it was not changed: {reason}. Pack backups can be turned off for this tool, or for every tool in Settings"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::contracts::{OperationKind, OperationRequest};
    use crate::core::operations::build_operation_plan;
    use crate::core::pack_installer::{
        delete_installed_pack, list_installed_packs, run_pack_operation, PackOperationKind,
        RunPackOperationOptions, RunPackOperationResult,
    };
    use crate::core::pack_test_support::{tree_bytes, write_sheet, TestLibrary};

    const PORT: PackOperationKind = PackOperationKind::PorterSplitter;

    fn port(
        library: &TestLibrary,
        pack: &Path,
        backup: bool,
    ) -> Result<RunPackOperationResult, AppError> {
        run_pack_operation(
            &pack.to_string_lossy(),
            PORT,
            &RunPackOperationOptions::default(),
            backup,
            &library.layout,
            |_| {},
        )
    }

    fn restore(library: &TestLibrary, pack: &Path) -> Result<(), AppError> {
        restore_previous_pack_version(&pack.to_string_lossy(), &library.layout)
    }

    fn add_uhd_pack(library: &TestLibrary) -> PathBuf {
        let pack = library.add_pack("Demo", "tester.demo");
        write_sheet(&pack, "GJ_GameSheet03-uhd", &["a_001.png", "b_001.png"]);
        fs::create_dir(pack.join("empty")).expect("folder");
        pack
    }

    fn backups_root(library: &TestLibrary) -> PathBuf {
        library.layout.root.join(BACKUPS_DIR)
    }

    /// What a tool page runs, with its default options.
    fn run_tool(
        library: &TestLibrary,
        kind: OperationKind,
        input: &Path,
        output: &Path,
        backup: bool,
    ) -> Result<OperationReport, AppError> {
        let plan = build_operation_plan(OperationRequest {
            kind,
            input_dir: input.to_string_lossy().into_owned(),
            output_dir: output.to_string_lossy().into_owned(),
            options: None,
        })
        .expect("plan");
        run_plan_with_pack_backup(
            &plan,
            backup,
            &library.layout,
            |_| {},
            Arc::new(AtomicBool::new(false)),
        )
    }

    /// Nothing is left beside `packs`, and no port output in the temp folder.
    fn assert_no_leftovers(library: &TestLibrary) {
        let packs = library.layout.texture_loader_packs();
        let siblings = fs::read_dir(packs.parent().expect("parent")).expect("read_dir");
        assert_eq!(siblings.count(), 1);
        let temp = library.layout.root.join("pack-install-temp");
        if let Ok(entries) = fs::read_dir(temp) {
            assert_eq!(entries.count(), 0);
        }
    }

    #[test]
    fn port_saves_the_pack_first_and_restore_brings_all_of_it_back() {
        let library = TestLibrary::new("backup-port");
        let pack = add_uhd_pack(&library);
        let before = tree_bytes(&pack);
        assert_eq!(previous_pack_version(&pack, &library.layout), None);

        port(&library, &pack, true).expect("port");
        let ported = tree_bytes(&pack);
        assert!(ported.contains_key(Path::new("GJ_GameSheet03-hd.plist")));
        let saved = previous_pack_version(&pack, &library.layout).expect("backup");
        assert_eq!(saved.operation, PORT.into());

        // The backup is not a pack in the library, but the pack knows about it.
        let listed = list_installed_packs(&library.layout).expect("list");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].previous_version, Some(saved));

        fs::remove_file(pack.join("GJ_GameSheet03-uhd.png")).expect("remove");
        fs::write(pack.join("added later.txt"), "x").expect("file");
        restore(&library, &pack).expect("restore");
        assert_eq!(tree_bytes(&pack), before);
        assert_no_leftovers(&library);

        // The backup is used up.
        let listed = list_installed_packs(&library.layout).expect("list");
        assert_eq!(listed[0].previous_version, None);
        restore(&library, &pack).expect_err("nothing to restore");
        assert_eq!(tree_bytes(&pack), before);
    }

    #[test]
    fn convert_saves_the_pack_first_too() {
        let library = TestLibrary::new("backup-convert");
        let pack = add_uhd_pack(&library);
        // The game's sheet has a frame that the pack does not have yet.
        write_sheet(
            &library.layout.resources,
            "GJ_GameSheet03-uhd",
            &["a_001.png", "b_001.png", "new_001.png"],
        );
        let before = tree_bytes(&pack);
        let convert = PackOperationKind::ConvertToNewVersion;
        let options = RunPackOperationOptions {
            game_version: "2.2".to_string(),
            ..RunPackOperationOptions::default()
        };
        run_pack_operation(
            &pack.to_string_lossy(),
            convert,
            &options,
            true,
            &library.layout,
            |_| {},
        )
        .expect("convert");
        let plist = fs::read_to_string(pack.join("GJ_GameSheet03-uhd.plist")).expect("read");
        assert!(plist.contains("new_001.png"));

        let saved = previous_pack_version(&pack, &library.layout).expect("backup");
        assert_eq!(saved.operation, convert.into());
        restore(&library, &pack).expect("restore");
        assert_eq!(tree_bytes(&pack), before);
        assert_no_leftovers(&library);
    }

    #[test]
    fn with_the_setting_off_port_gives_the_same_result_without_a_backup() {
        let with = TestLibrary::new("backup-on");
        let without = TestLibrary::new("backup-off");
        let saved_pack = add_uhd_pack(&with);
        let plain_pack = add_uhd_pack(&without);
        let on = port(&with, &saved_pack, true).expect("port");
        let off = port(&without, &plain_pack, false).expect("port");
        assert_eq!(on.message, off.message);
        assert_eq!(tree_bytes(&saved_pack), tree_bytes(&plain_pack));
        assert!(!backups_root(&without).exists());
        assert_eq!(previous_pack_version(&plain_pack, &without.layout), None);
    }

    #[test]
    fn a_failed_backup_leaves_the_pack_unchanged() {
        let library = TestLibrary::new("backup-fails");
        let pack = add_uhd_pack(&library);
        let before = tree_bytes(&pack);
        // A file where the backup folder belongs.
        fs::write(backups_root(&library), "in the way").expect("file");

        let err = port(&library, &pack, true).expect_err("no backup, no port");
        assert!(err.to_string().contains("it was not changed"), "{err}");
        assert_eq!(tree_bytes(&pack), before);
        assert_no_leftovers(&library);

        port(&library, &pack, false).expect("the setting can be turned off");
        assert_ne!(tree_bytes(&pack), before);
    }

    #[test]
    fn a_tool_page_saves_the_pack_it_writes_into() {
        let library = TestLibrary::new("backup-tool");
        let pack = add_uhd_pack(&library);
        let before = tree_bytes(&pack);
        run_tool(&library, OperationKind::PorterSplitter, &pack, &pack, true).expect("port");
        assert_ne!(tree_bytes(&pack), before);
        let saved = previous_pack_version(&pack, &library.layout).expect("backup");
        assert_eq!(saved.operation, OperationKind::PorterSplitter);
        restore(&library, &pack).expect("restore");
        assert_eq!(tree_bytes(&pack), before);

        // A folder in the pack that the tool has yet to create belongs to it as well.
        let inside = pack.join("out").join("new");
        run_tool(
            &library,
            OperationKind::PorterSplitter,
            &pack,
            &inside,
            true,
        )
        .expect("port");
        assert!(previous_pack_version(&pack, &library.layout).is_some());
        restore(&library, &pack).expect("restore");
        assert_eq!(tree_bytes(&pack), before);
        assert_no_leftovers(&library);
    }

    #[test]
    fn a_folder_belongs_to_the_pack_it_lies_in() {
        let library = TestLibrary::new("backup-owner");
        let pack = library.add_pack("Demo", "tester.demo");
        let packs = library.layout.texture_loader_packs();
        let owner = |dir: &Path| installed_pack_containing(dir, &library.layout);
        assert_eq!(owner(&pack).as_deref(), Some(pack.as_path()));
        assert_eq!(
            owner(&pack.join("icons").join("not yet")).as_deref(),
            Some(pack.as_path())
        );
        for dir in [
            packs.clone(),
            packs.join("No Such Pack"),
            library.base().to_path_buf(),
            pack.join("..").join("No Such Pack"),
            PathBuf::from("Demo"),
            PathBuf::new(),
        ] {
            assert_eq!(owner(&dir), None, "{}", dir.display());
        }
    }

    #[test]
    fn a_tool_page_saves_nothing_elsewhere_or_when_it_is_turned_off() {
        let library = TestLibrary::new("backup-tool-off");
        let pack = add_uhd_pack(&library);
        let before = tree_bytes(&pack);
        let outside = library.base().join("out");
        run_tool(
            &library,
            OperationKind::PorterSplitter,
            &pack,
            &outside,
            true,
        )
        .expect("port");
        assert!(outside.exists());
        assert_eq!(tree_bytes(&pack), before);
        run_tool(&library, OperationKind::PorterSplitter, &pack, &pack, false).expect("port");
        assert_ne!(tree_bytes(&pack), before);
        assert!(!backups_root(&library).exists());
    }

    #[test]
    fn a_tool_page_that_changes_nothing_leaves_the_older_backups_alone() {
        let library = TestLibrary::new("backup-tool-same");
        let pack = library.add_pack("Demo", "tester.demo");
        for _ in 0..BACKUPS_KEPT {
            back_up_pack(&pack, PORT, &library.layout).expect("backup");
        }
        let kept = |library: &TestLibrary| -> Vec<PathBuf> {
            let found = backups(&pack, &library.layout);
            found.into_iter().map(|backup| backup.dir).collect()
        };
        let older = kept(&library);

        // The pack has no sheet to merge, whether the tool calls that an error or not.
        let _ = run_tool(&library, OperationKind::Merger, &pack, &pack, true);
        let after = kept(&library);
        assert_eq!(after, older);
        assert_eq!(after.len(), BACKUPS_KEPT);

        // A run that changes the pack takes the place of the oldest one.
        write_sheet(&pack, "GJ_GameSheet03-uhd", &["a_001.png"]);
        run_tool(&library, OperationKind::PorterSplitter, &pack, &pack, true).expect("port");
        let newer = kept(&library);
        assert_eq!(newer.len(), BACKUPS_KEPT);
        assert_eq!(newer[1..], older[..BACKUPS_KEPT - 1]);
    }

    #[test]
    fn a_tool_page_does_not_run_when_the_backup_fails() {
        let library = TestLibrary::new("backup-tool-fails");
        let pack = add_uhd_pack(&library);
        let before = tree_bytes(&pack);
        fs::write(backups_root(&library), "in the way").expect("file");
        let err = run_tool(&library, OperationKind::PorterSplitter, &pack, &pack, true)
            .expect_err("no backup, no port");
        assert!(err.to_string().contains("it was not changed"), "{err}");
        assert_eq!(tree_bytes(&pack), before);
    }

    #[cfg(unix)]
    #[test]
    fn a_pack_with_links_is_refused_before_the_operation_starts() {
        let library = TestLibrary::new("backup-links");
        let pack = add_uhd_pack(&library);
        std::os::unix::fs::symlink(library.base(), pack.join("linked")).expect("link");
        let steps = std::sync::Arc::new(std::sync::atomic::AtomicU32::new(0));
        let seen = std::sync::Arc::clone(&steps);
        run_pack_operation(
            &pack.to_string_lossy(),
            PORT,
            &RunPackOperationOptions::default(),
            true,
            &library.layout,
            move |_| {
                seen.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            },
        )
        .expect_err("links are refused");
        assert_eq!(steps.load(std::sync::atomic::Ordering::Relaxed), 0);
        assert!(!pack.join("GJ_GameSheet03-hd.plist").exists());
        assert!(!backups_root(&library).exists());
    }

    #[test]
    fn keeps_the_newest_backups_and_restores_them_one_by_one() {
        let library = TestLibrary::new("backup-keep");
        let pack = library.add_pack("Demo", "tester.demo");
        let version = |number: usize| fs::write(pack.join("version.txt"), number.to_string());
        for number in 1..=BACKUPS_KEPT + 2 {
            version(number).expect("file");
            back_up_pack(&pack, PORT, &library.layout).expect("backup");
        }
        version(99).expect("file");
        let folder = backups_dir(&pack, &library.layout).expect("folder");
        assert_eq!(
            fs::read_dir(&folder).expect("read_dir").count(),
            BACKUPS_KEPT
        );

        for number in (3..=BACKUPS_KEPT + 2).rev() {
            restore(&library, &pack).expect("restore");
            let text = fs::read_to_string(pack.join("version.txt")).expect("read");
            assert_eq!(text, number.to_string());
        }
        restore(&library, &pack).expect_err("all used up");
    }

    #[test]
    fn unfinished_and_foreign_backups_are_not_offered() {
        let library = TestLibrary::new("backup-foreign");
        let pack = library.add_pack("Demo", "tester.demo");
        back_up_pack(&pack, PORT, &library.layout).expect("backup");
        let folder = backups_dir(&pack, &library.layout).expect("folder");
        let finished = fs::read_dir(&folder)
            .expect("read_dir")
            .next()
            .expect("backup")
            .expect("entry")
            .path();

        // The same pack name in another Geometry Dash folder.
        let manifest = fs::read_to_string(finished.join(MANIFEST_NAME)).expect("read");
        let mut other: serde_json::Value = serde_json::from_str(&manifest).expect("json");
        other["packDir"] = "/other/packs/Demo".into();
        fs::write(finished.join(MANIFEST_NAME), other.to_string()).expect("write");
        assert_eq!(previous_pack_version(&pack, &library.layout), None);
        delete_pack_backups(&pack, &library.layout);
        assert!(finished.exists(), "the other pack's backup stays");

        // A backup that was interrupted has no manifest yet.
        fs::remove_file(finished.join(MANIFEST_NAME)).expect("remove");
        assert_eq!(previous_pack_version(&pack, &library.layout), None);

        // A backup that lost its files.
        fs::write(finished.join(MANIFEST_NAME), &manifest).expect("write");
        assert!(previous_pack_version(&pack, &library.layout).is_some());
        fs::remove_dir_all(finished.join(PACK_COPY_NAME)).expect("remove");
        assert_eq!(previous_pack_version(&pack, &library.layout), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_restore_keeps_the_pack_and_the_backup() {
        let library = TestLibrary::new("backup-restore-fails");
        let pack = library.add_pack("Demo", "tester.demo");
        back_up_pack(&pack, PORT, &library.layout).expect("backup");
        fs::write(pack.join("new.txt"), "new").expect("file");
        let before = tree_bytes(&pack);

        // Someone put a link into the backup.
        let backup = backups(&pack, &library.layout).remove(0);
        let link = backup.dir.join(PACK_COPY_NAME).join("linked");
        std::os::unix::fs::symlink(library.base(), &link).expect("link");
        restore(&library, &pack).expect_err("links are refused");
        assert_eq!(tree_bytes(&pack), before);
        assert!(previous_pack_version(&pack, &library.layout).is_some());
        assert_no_leftovers(&library);
    }

    #[test]
    fn deleting_a_pack_deletes_its_backups() {
        let library = TestLibrary::new("backup-delete");
        let pack = library.add_pack("Demo", "tester.demo");
        let other = library.add_pack("Other", "tester.other");
        back_up_pack(&pack, PORT, &library.layout).expect("backup");
        back_up_pack(&other, PORT, &library.layout).expect("backup");

        delete_installed_pack(&pack.to_string_lossy(), &library.layout).expect("delete");
        library.add_pack("Demo", "tester.new");
        assert_eq!(previous_pack_version(&pack, &library.layout), None);
        assert!(!backups_dir(&pack, &library.layout)
            .expect("folder")
            .exists());
        assert!(previous_pack_version(&other, &library.layout).is_some());
    }

    #[test]
    fn restore_only_touches_installed_packs() {
        let library = TestLibrary::new("backup-outside");
        library.add_pack("Demo", "tester.demo");
        let outside = library.base().join("elsewhere");
        fs::create_dir(&outside).expect("folder");
        restore(&library, &outside).expect_err("not a pack");
        restore(&library, &backups_root(&library)).expect_err("not a pack");
    }
}
