//! Texture pack installer: discover zip/folder install units, copy into Geode paths,
//! and scaffold new texture-loader packs.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::core::contracts::{
    ConvertToNewVersionOptions, OperationKind, OperationOptions, OperationPlan, PorterOptions,
};
use crate::core::convert_to_new_version::execute_convert_to_new_version;
use crate::core::dir_entry::{entry_kind, EntryKind};
use crate::core::discovery::is_reserved_output_dir_name;
use crate::core::errors::AppError;
use crate::core::executor::{execute_operation_plan, execute_porter_splitter};
use crate::core::game_files::{geometry_dash_required_error, GameFilesLayout};
use crate::core::pack_backup::{
    back_up_pack, delete_pack_backups, ensure_pack_can_be_backed_up, previous_pack_version,
    PreviousPackVersion,
};
use crate::core::pack_export::exported_pack_folder;
use crate::core::pack_tree::{is_link, PackTree};
use crate::core::report::{OperationProgress, ReportLevel};
use crate::core::safe_fs::{
    ensure_canonical_under_root, ensure_existing_user_file, ensure_user_absolute_path,
    ensure_user_directory_path, is_safe_path_segment, parse_user_absolute_path,
    remove_dir_all_under_root, shorten_path_for_display,
};
use crate::core::shared_file::SharedFile;
use crate::core::tree_copy::copy_tree;

const PACK_INSTALL_TEMP_DIR: &str = "pack-install-temp";
/// Directory names created by [`create_pack_install_temp_dir`].
const PACK_INSTALL_EXTRACT_PREFIX: &str = "extract-";
/// Stable issue code when a zip extract was already renamed and cannot be installed again.
pub const PACK_INSTALL_RESELECT_ARCHIVE_CODE: &str = "packInstallReselectArchive";
/// English fallback kept in the issue message for logs and clients that ignore `code`.
pub const PACK_INSTALL_RESELECT_ARCHIVE: &str =
    "extracted files were already moved; select the archive again";
const MAX_TREE_ENTRIES: usize = 400;
/// How deep to search for a texture-loader `packs/` directory under a source root.
const MAX_PACKS_DIR_SEARCH_DEPTH: usize = 6;
/// Discovery extracts a zip before the user confirms the install, so these caps
/// bound a hostile archive. 2 GiB of uncompressed bytes, 50k central-directory
/// entries, and a ratio just under single-pass deflate's ~1032:1 ceiling.
const MAX_ZIP_UNCOMPRESSED_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_ZIP_ENTRIES: usize = 50_000;
const MAX_ZIP_COMPRESSION_RATIO: u64 = 1024;
/// Bytes unpacked per write while a zip entry is extracted.
const ZIP_EXTRACT_BUFFER_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy, Debug)]
struct ZipExtractLimits {
    max_uncompressed_bytes: u64,
    max_entries: usize,
    max_compression_ratio: u64,
}

const DEFAULT_ZIP_EXTRACT_LIMITS: ZipExtractLimits = ZipExtractLimits {
    max_uncompressed_bytes: MAX_ZIP_UNCOMPRESSED_BYTES,
    max_entries: MAX_ZIP_ENTRIES,
    max_compression_ratio: MAX_ZIP_COMPRESSION_RATIO,
};

#[cfg(test)]
thread_local! {
    static ZIP_EXTRACT_LIMITS_OVERRIDE: std::cell::Cell<Option<ZipExtractLimits>> =
        const { std::cell::Cell::new(None) };
}

fn zip_extract_limits() -> ZipExtractLimits {
    #[cfg(test)]
    {
        if let Some(limits) = ZIP_EXTRACT_LIMITS_OVERRIDE.with(|cell| cell.get()) {
            return limits;
        }
    }
    DEFAULT_ZIP_EXTRACT_LIMITS
}

#[cfg(test)]
struct ZipLimitOverride;

#[cfg(test)]
impl ZipLimitOverride {
    fn set(limits: ZipExtractLimits) -> Self {
        ZIP_EXTRACT_LIMITS_OVERRIDE.with(|cell| cell.set(Some(limits)));
        Self
    }
}

#[cfg(test)]
impl Drop for ZipLimitOverride {
    fn drop(&mut self) {
        ZIP_EXTRACT_LIMITS_OVERRIDE.with(|cell| cell.set(None));
    }
}

/// Removes the discovery temp directory unless disarmed after the plan is built.
struct PackInstallTempGuard {
    path: Option<PathBuf>,
    root: PathBuf,
}

impl PackInstallTempGuard {
    fn new(path: PathBuf, root: PathBuf) -> Self {
        Self {
            path: Some(path),
            root,
        }
    }

    fn disarm(&mut self) {
        self.path.take();
    }
}

impl Drop for PackInstallTempGuard {
    fn drop(&mut self) {
        if let Some(path) = self.path.take() {
            let _ = remove_dir_all_under_root(&path, &self.root);
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackMetadata {
    pub textureldr: String,
    pub name: String,
    pub id: String,
    pub version: String,
    pub author: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InstallUnitKind {
    Pack,
    ConfigTree,
    Mod,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallTreeNode {
    pub name: String,
    pub is_dir: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<InstallTreeNode>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallUnit {
    pub id: String,
    pub kind: InstallUnitKind,
    pub label: String,
    pub source_path: String,
    pub destination_path: String,
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tree: Option<InstallTreeNode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<PackMetadata>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pack_png_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallPlan {
    pub source_path: String,
    pub work_root: String,
    pub is_zip: bool,
    pub units: Vec<InstallUnit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub temp_dir: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTexturePackRequest {
    pub folder_name: String,
    pub metadata: PackMetadata,
    #[serde(default)]
    pub pack_png_path: Option<String>,
    /// Optional source folder whose contents are copied into the new pack.
    #[serde(default)]
    pub source_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CreateTexturePackResult {
    pub pack_dir: String,
    pub pack_json_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pack_png_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadPackMetadataResult {
    pub metadata: Option<PackMetadata>,
    pub pack_png_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackInstallIssue {
    pub level: ReportLevel,
    pub message: String,
    /// Stable id for UI localization. Absent for ordinary progress and failure text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstallPackResult {
    pub installed: usize,
    pub skipped: usize,
    pub issues: Vec<PackInstallIssue>,
    /// Units whose extract source was renamed into the destination.
    /// A later install of the same plan reports these again so the UI can
    /// point previews at the installed files.
    pub consumed_unit_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackInstallProgress {
    pub unit_id: String,
    pub label: String,
    pub completed: u32,
    pub total: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPackOptions {
    /// When true, run Convert to New Version on each installed Pack unit and overlay results.
    #[serde(default)]
    pub convert_to_latest_version: bool,
    /// Previous game version for convert (e.g. `"2.2"`, `"2.11"`). Required when convert is on.
    #[serde(default)]
    pub game_version: String,
    /// When true, run Porter on each installed Pack unit and overlay `{temp}/Ported` into the pack.
    #[serde(default)]
    pub port_packs: bool,
    /// Porter "Port to Low Graphics" — write medium + low tier outputs when enabled.
    #[serde(default)]
    pub low_port: bool,
    #[serde(default = "default_pack_install_sheet_concurrency")]
    pub sheet_concurrency: u32,
}

fn default_pack_install_sheet_concurrency() -> u32 {
    5
}

impl Default for InstallPackOptions {
    fn default() -> Self {
        Self {
            convert_to_latest_version: false,
            game_version: String::new(),
            port_packs: false,
            low_port: false,
            sheet_concurrency: default_pack_install_sheet_concurrency(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPackSummary {
    pub id: String,
    pub folder_name: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata: Option<PackMetadata>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pack_png_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_count: Option<usize>,
    /// Set when "Restore previous version" is possible.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub previous_version: Option<PreviousPackVersion>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PackOperationKind {
    ConvertToNewVersion,
    PorterSplitter,
    Splitter,
}

impl From<PackOperationKind> for OperationKind {
    fn from(kind: PackOperationKind) -> Self {
        match kind {
            PackOperationKind::ConvertToNewVersion => Self::ConvertToNewVersion,
            PackOperationKind::PorterSplitter => Self::PorterSplitter,
            PackOperationKind::Splitter => Self::Splitter,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunPackOperationOptions {
    #[serde(default)]
    pub game_version: String,
    #[serde(default)]
    pub low_port: bool,
    /// Output directory for Splitter (writes `Split/` under this path).
    #[serde(default)]
    pub output_dir: String,
    #[serde(default = "default_pack_install_sheet_concurrency")]
    pub sheet_concurrency: u32,
}

impl Default for RunPackOperationOptions {
    fn default() -> Self {
        Self {
            game_version: String::new(),
            low_port: false,
            output_dir: String::new(),
            sheet_concurrency: default_pack_install_sheet_concurrency(),
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RunPackOperationResult {
    pub message: String,
    pub issues: Vec<PackInstallIssue>,
}

/// Discover install units from a folder or `.zip` path.
pub fn discover_pack_install(
    path: &str,
    layout: &GameFilesLayout,
) -> Result<InstallPlan, AppError> {
    if !layout.geometry_dash_found() {
        return Err(geometry_dash_required_error());
    }

    let source = parse_user_absolute_path(path)?;
    if !source.exists() {
        return Err(AppError::InvalidPath("path does not exist"));
    }

    let is_zip = source.is_file()
        && source
            .extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"));

    let mut temp_guard = None;
    // A zip from "Export zip…" is one pack, also when its subfolders look like packs.
    let mut exported_pack = None;
    let (work_root, temp_dir) = if is_zip {
        ensure_existing_user_file(&source)?;
        let temp = create_pack_install_temp_dir(layout)?;
        let guard = PackInstallTempGuard::new(temp.clone(), pack_install_temp_root(layout));
        let discovered = if let Some(folder) = exported_pack_folder(&source) {
            let pack_dir = temp.join(folder);
            fs::create_dir(&pack_dir)?;
            extract_zip_to_dir(&source, &pack_dir)?;
            exported_pack = Some(pack_dir.clone());
            pack_dir
        } else {
            extract_zip_to_dir(&source, &temp)?;
            resolve_discovery_root(&temp)
        };
        temp_guard = Some(guard);
        (discovered, Some(temp))
    } else {
        if !source.is_dir() {
            return Err(AppError::InvalidOperation(
                "path must be a folder or a .zip archive",
            ));
        }
        let discovered = resolve_discovery_root(&source);
        (discovered, None)
    };

    let units = match exported_pack {
        Some(pack_dir) => vec![build_pack_unit(&pack_dir, layout)?],
        None => discover_units(&work_root, layout)?,
    };
    if let Some(guard) = temp_guard.as_mut() {
        guard.disarm();
    }
    Ok(InstallPlan {
        source_path: source.to_string_lossy().into_owned(),
        work_root: work_root.to_string_lossy().into_owned(),
        is_zip,
        units,
        temp_dir: temp_dir.map(|p| p.to_string_lossy().into_owned()),
    })
}

/// Install selected units from a previously discovered plan.
pub fn install_pack_plan<F>(
    plan: &InstallPlan,
    unit_ids: &[String],
    layout: &GameFilesLayout,
    options: &InstallPackOptions,
    on_progress: F,
) -> Result<InstallPackResult, AppError>
where
    F: FnMut(PackInstallProgress) + Send + 'static,
{
    if !layout.geometry_dash_found() {
        return Err(geometry_dash_required_error());
    }

    #[cfg(target_os = "android")]
    if options.convert_to_latest_version {
        return Err(AppError::InvalidOperation(
            "Convert to Latest Version is not available on Android (Geometry Dash Resources are inaccessible)",
        ));
    }

    if options.convert_to_latest_version && options.game_version.trim().is_empty() {
        return Err(AppError::InvalidOperation(
            "previous game version is required when Convert to Latest Version is enabled",
        ));
    }

    let selected: Vec<&InstallUnit> = plan
        .units
        .iter()
        .filter(|unit| unit_ids.iter().any(|id| id == &unit.id))
        .collect();

    let total = selected.len() as u32;
    let mut installed = 0usize;
    let mut skipped = 0usize;
    let mut issues = Vec::new();
    let on_progress = Arc::new(Mutex::new(on_progress));

    if total == 0 {
        issues.push(PackInstallIssue {
            level: ReportLevel::Warning,
            message: "No install units were selected.".to_string(),
            code: None,
        });
        return Ok(InstallPackResult {
            installed,
            skipped,
            issues,
            consumed_unit_ids: Vec::new(),
        });
    }

    for unit in &selected {
        if unit.kind == InstallUnitKind::Pack {
            if let Some(metadata) = &unit.metadata {
                if !is_pack_metadata_valid(metadata) {
                    return Err(AppError::IoError(format!(
                        "Pack `{}` has invalid pack.json metadata. All fields (textureldr, name, id, version, author) must be set.",
                        unit.label
                    )));
                }
            }
        }
    }

    let config_root = layout.geode_config();
    let mods_root = layout.geode_mods();
    fs::create_dir_all(&config_root)?;
    fs::create_dir_all(&mods_root)?;
    let temp_root = pack_install_temp_root(layout);
    let mut consumed_unit_ids = Vec::new();

    for (index, unit) in selected.iter().enumerate() {
        on_progress.lock().unwrap()(PackInstallProgress {
            unit_id: unit.id.clone(),
            label: unit.label.clone(),
            completed: index as u32,
            total,
        });

        if !unit.enabled {
            skipped += 1;
            issues.push(PackInstallIssue {
                level: ReportLevel::Info,
                message: format!("Skipped disabled unit `{}`.", unit.label),
                code: None,
            });
            continue;
        }

        let source = parse_user_absolute_path(&unit.source_path)?;
        let destination = parse_user_absolute_path(&unit.destination_path)?;
        ensure_destination_allowed(&destination, &config_root, &mods_root)?;

        let placed = place_install_unit(unit, &source, &destination, plan, &selected, &temp_root);
        match placed {
            Ok(PlaceOutcome::Reselect) => {
                skipped += 1;
                issues.push(reselect_archive_issue(&unit.label));
                continue;
            }
            Err(err) => {
                skipped += 1;
                issues.push(PackInstallIssue {
                    level: ReportLevel::Error,
                    message: format!("Failed to install `{}`: {err}", unit.label),
                    code: None,
                });
                continue;
            }
            Ok(PlaceOutcome::Ready { consumed }) => {
                if consumed {
                    consumed_unit_ids.push(unit.id.clone());
                }
                if let Err(err) = apply_pack_install_overrides(unit, &destination) {
                    skipped += 1;
                    issues.push(PackInstallIssue {
                        level: ReportLevel::Error,
                        message: format!(
                            "Installed `{}` files but failed to apply pack metadata: {err}",
                            unit.label
                        ),
                        code: None,
                    });
                    continue;
                }

                let mut unit_ok = true;

                if options.convert_to_latest_version && unit.kind == InstallUnitKind::Pack {
                    let phase = format!("Converting {}", unit.label);
                    emit_pack_progress(&on_progress, &unit.id, &phase, index as u32, total);
                    let progress = Arc::clone(&on_progress);
                    let unit_id = unit.id.clone();
                    let phase_label = phase.clone();
                    match convert_installed_pack_to_latest(
                        &destination,
                        layout,
                        options,
                        || Ok(()),
                        move |op| {
                            emit_mapped_operation_progress(&progress, &unit_id, &phase_label, &op);
                        },
                    ) {
                        Ok(info) => {
                            if !info.trim().is_empty() {
                                issues.push(PackInstallIssue {
                                    level: ReportLevel::Info,
                                    message: format!(
                                        "Converted pack `{}` to latest version: {info}",
                                        unit.label
                                    ),
                                    code: None,
                                });
                            }
                        }
                        Err(err) => {
                            unit_ok = false;
                            issues.push(PackInstallIssue {
                                level: ReportLevel::Error,
                                message: format!(
                                    "Installed `{}` but Convert to Latest Version failed: {err}",
                                    unit.label
                                ),
                                code: None,
                            });
                        }
                    }
                }

                if unit_ok && options.port_packs && unit.kind == InstallUnitKind::Pack {
                    let phase = format!("Porting {}", unit.label);
                    emit_pack_progress(&on_progress, &unit.id, &phase, index as u32, total);
                    let progress = Arc::clone(&on_progress);
                    let unit_id = unit.id.clone();
                    let phase_label = phase.clone();
                    match port_installed_pack(
                        &destination,
                        layout,
                        options,
                        || Ok(()),
                        move |op| {
                            emit_mapped_operation_progress(&progress, &unit_id, &phase_label, &op);
                        },
                    ) {
                        Ok(info) => {
                            if !info.trim().is_empty() {
                                issues.push(PackInstallIssue {
                                    level: ReportLevel::Info,
                                    message: format!(
                                        "Ported pack `{}` into install folder: {info}",
                                        unit.label
                                    ),
                                    code: None,
                                });
                            }
                        }
                        Err(err) => {
                            unit_ok = false;
                            issues.push(PackInstallIssue {
                                level: ReportLevel::Error,
                                message: format!(
                                    "Installed `{}` but Porter failed: {err}",
                                    unit.label
                                ),
                                code: None,
                            });
                        }
                    }
                }

                if unit_ok {
                    installed += 1;
                } else {
                    skipped += 1;
                }
            }
        }
    }

    emit_pack_progress(&on_progress, "", "Complete", total, total);

    Ok(InstallPackResult {
        installed,
        skipped,
        issues,
        consumed_unit_ids,
    })
}

fn emit_pack_progress<F>(
    on_progress: &Arc<Mutex<F>>,
    unit_id: &str,
    label: &str,
    completed: u32,
    total: u32,
) where
    F: FnMut(PackInstallProgress) + Send + 'static,
{
    on_progress.lock().unwrap()(PackInstallProgress {
        unit_id: unit_id.to_string(),
        label: label.to_string(),
        completed,
        total,
    });
}

fn emit_mapped_operation_progress<F>(
    on_progress: &Arc<Mutex<F>>,
    unit_id: &str,
    phase_label: &str,
    op: &OperationProgress,
) where
    F: FnMut(PackInstallProgress) + Send + 'static,
{
    let sheet = op.gamesheet_name.trim();
    let label = if sheet.is_empty() {
        phase_label.to_string()
    } else {
        format!("{phase_label} · {sheet}")
    };
    let total = op.sprites_total.max(1);
    on_progress.lock().unwrap()(PackInstallProgress {
        unit_id: unit_id.to_string(),
        label,
        completed: op.sprites_completed.min(total),
        total,
    });
}

/// Copy pack is already at `pack_dest`; convert sheets against live GD and overlay updates.
/// `before_overlay` runs when there is something to write into the pack, and can stop it.
fn convert_installed_pack_to_latest<F>(
    pack_dest: &Path,
    layout: &GameFilesLayout,
    options: &InstallPackOptions,
    before_overlay: impl FnOnce() -> Result<(), AppError>,
    on_op_progress: F,
) -> Result<String, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let temp = create_pack_install_temp_dir(layout)?;
    let _temp_guard = PackInstallTempGuard::new(temp.clone(), pack_install_temp_root(layout));
    let convert_options = ConvertToNewVersionOptions {
        game_version: options.game_version.trim().to_string(),
        sheet_concurrency: options.sheet_concurrency.clamp(1, 64),
    };
    let op_plan = OperationPlan {
        kind: OperationKind::ConvertToNewVersion,
        input_dir: pack_dest.to_string_lossy().into_owned(),
        output_dir: temp.to_string_lossy().into_owned(),
        options: OperationOptions::ConvertToNewVersion(convert_options.clone()),
    };

    let progress = Arc::new(Mutex::new(on_op_progress));
    let cancel = Arc::new(AtomicBool::new(false));
    let report = execute_convert_to_new_version(
        &op_plan,
        pack_dest,
        &temp,
        Instant::now(),
        &convert_options,
        layout,
        &progress,
        cancel,
    )?;

    let converted_dir = temp.join("ConvertedToLatestVersion");
    if converted_dir.is_dir() {
        if !PackTree::read(&converted_dir)?.files.is_empty() {
            before_overlay()?;
        }
        overlay_directory_files(&converted_dir, pack_dest)?;
    }

    let errors = report
        .issues
        .iter()
        .filter(|issue| issue.level == ReportLevel::Error)
        .count();
    if errors > 0 {
        return Err(AppError::IoError(format!(
            "convert reported {errors} error(s)"
        )));
    }

    Ok(format!("{} sheet/file update(s)", report.files_processed))
}

/// Port an already-installed pack and overlay `{temp}/Ported` into the pack folder.
/// `before_overlay` as in [`convert_installed_pack_to_latest`].
fn port_installed_pack<F>(
    pack_dest: &Path,
    layout: &GameFilesLayout,
    options: &InstallPackOptions,
    before_overlay: impl FnOnce() -> Result<(), AppError>,
    on_op_progress: F,
) -> Result<String, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let temp = create_pack_install_temp_dir(layout)?;
    let _temp_guard = PackInstallTempGuard::new(temp.clone(), pack_install_temp_root(layout));
    let porter_options = PorterOptions {
        low_port: options.low_port,
        dimensions: None,
        sheet_concurrency: options.sheet_concurrency.clamp(1, 64),
    };
    let op_plan = OperationPlan {
        kind: OperationKind::PorterSplitter,
        input_dir: pack_dest.to_string_lossy().into_owned(),
        output_dir: temp.to_string_lossy().into_owned(),
        options: OperationOptions::PorterSplitter(porter_options.clone()),
    };

    let progress = Arc::new(Mutex::new(on_op_progress));
    let cancel = Arc::new(AtomicBool::new(false));
    let report = execute_porter_splitter(
        &op_plan,
        pack_dest,
        &temp,
        Instant::now(),
        &porter_options,
        layout,
        &progress,
        cancel,
    )?;

    let ported_dir = temp.join("Ported");
    if ported_dir.is_dir() {
        if !PackTree::read(&ported_dir)?.files.is_empty() {
            before_overlay()?;
        }
        overlay_directory_files(&ported_dir, pack_dest)?;
    }

    let errors = report
        .issues
        .iter()
        .filter(|issue| issue.level == ReportLevel::Error)
        .count();
    if errors > 0 {
        return Err(AppError::IoError(format!(
            "porter reported {errors} error(s)"
        )));
    }

    Ok(format!("{} file(s) ported", report.files_processed))
}

/// Copy every file under `from` onto `onto`, preserving relative paths (overwrite).
fn overlay_directory_files(from: &Path, onto: &Path) -> Result<(), AppError> {
    if !from.is_dir() {
        return Ok(());
    }
    copy_tree(from, onto, |_| false)
}

fn is_pack_metadata_valid(metadata: &PackMetadata) -> bool {
    !metadata.textureldr.trim().is_empty()
        && !metadata.name.trim().is_empty()
        && !metadata.id.trim().is_empty()
        && !metadata.version.trim().is_empty()
        && !metadata.author.trim().is_empty()
}

/// Scaffold a new texture pack under texture-loader packs.
///
/// Optionally copies all files from `source_dir`, then writes `pack.json` from
/// request metadata (overwriting any copied copy) and optional `pack.png`.
pub fn create_texture_pack(
    request: &CreateTexturePackRequest,
    layout: &GameFilesLayout,
) -> Result<CreateTexturePackResult, AppError> {
    if !layout.geometry_dash_found() {
        return Err(geometry_dash_required_error());
    }

    let folder_name = request.folder_name.trim();
    if !is_safe_path_segment(folder_name) {
        return Err(AppError::InvalidPath(
            "folder name must be a single safe path segment",
        ));
    }

    if !is_pack_metadata_valid(&request.metadata) {
        return Err(AppError::InvalidOperation(
            "pack.json requires textureldr, name, id, version, and author",
        ));
    }

    let packs_dir = layout.texture_loader_packs();
    fs::create_dir_all(&packs_dir)?;
    let pack_dir = packs_dir.join(folder_name);
    ensure_destination_allowed(&pack_dir, &layout.geode_config(), &layout.geode_mods())?;

    if pack_dir.exists() {
        return Err(AppError::IoError(format!(
            "pack folder already exists: {}",
            shorten_path_for_display(&pack_dir)
        )));
    }

    let source_dir = match request
        .source_dir
        .as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty())
    {
        Some(raw) => {
            let src = parse_user_absolute_path(raw)?;
            ensure_user_directory_path(&src)?;
            if !src.is_dir() {
                return Err(AppError::InvalidPath(
                    "source path must be an existing directory",
                ));
            }
            Some(src)
        }
        None => None,
    };

    fs::create_dir_all(&pack_dir)?;

    if let Some(ref src) = source_dir {
        copy_dir_recursive(src, &pack_dir)?;
    }

    let pack_json_path = pack_dir.join("pack.json");
    let json = serde_json::to_string_pretty(&request.metadata)
        .map_err(|err| AppError::ParseError(format!("failed to serialize pack.json: {err}")))?;
    fs::write(&pack_json_path, format!("{json}\n"))?;

    let mut written_png = None;
    if let Some(raw_png) = request.pack_png_path.as_deref() {
        let trimmed = raw_png.trim();
        if !trimmed.is_empty() {
            let src = parse_user_absolute_path(trimmed)?;
            ensure_existing_user_file(&src)?;
            let dest_png = pack_dir.join("pack.png");
            fs::copy(&src, &dest_png)?;
            written_png = Some(dest_png.to_string_lossy().into_owned());
        }
    }

    if written_png.is_none() {
        written_png = find_pack_png_in_dir(&pack_dir).map(|p| p.to_string_lossy().into_owned());
    }

    Ok(CreateTexturePackResult {
        pack_dir: pack_dir.to_string_lossy().into_owned(),
        pack_json_path: pack_json_path.to_string_lossy().into_owned(),
        pack_png_path: written_png,
    })
}

/// Load `pack.json` / `pack.png` from an existing pack directory.
pub fn read_pack_metadata(pack_dir: &str) -> Result<ReadPackMetadataResult, AppError> {
    let dir = parse_user_absolute_path(pack_dir)?;
    if !dir.is_dir() {
        return Err(AppError::InvalidPath("pack directory does not exist"));
    }

    let json_path = dir.join("pack.json");
    let metadata = if json_path.is_file() {
        let text = fs::read_to_string(&json_path)?;
        match serde_json::from_str::<PackMetadata>(&text) {
            Ok(meta) => Some(meta),
            Err(_) => {
                // Tolerate extra fields / alternate shapes via Value extraction.
                parse_pack_metadata_lenient(&text)
            }
        }
    } else {
        None
    };

    let pack_png_path = find_pack_png_in_dir(&dir).map(|p| p.to_string_lossy().into_owned());

    Ok(ReadPackMetadataResult {
        metadata,
        pack_png_path,
    })
}

/// List immediate child packs under texture-loader's packs folder.
pub fn list_installed_packs(
    layout: &GameFilesLayout,
) -> Result<Vec<InstalledPackSummary>, AppError> {
    if !layout.geometry_dash_found() {
        return Err(geometry_dash_required_error());
    }

    let packs_dir = layout.texture_loader_packs();
    if !packs_dir.is_dir() {
        return Ok(Vec::new());
    }

    let summaries: Vec<Result<Option<InstalledPackSummary>, AppError>> =
        list_child_dirs(&packs_dir)
            .par_iter()
            .map(|child| {
                let summary = installed_pack_summary(child)?;
                Ok(summary.map(|summary| InstalledPackSummary {
                    previous_version: previous_pack_version(child, layout),
                    ..summary
                }))
            })
            .collect();
    let mut packs = Vec::with_capacity(summaries.len());
    for summary in summaries {
        packs.extend(summary?);
    }

    packs.sort_by(|a, b| {
        let a_name = a
            .metadata
            .as_ref()
            .map(|m| m.name.as_str())
            .unwrap_or(a.folder_name.as_str());
        let b_name = b
            .metadata
            .as_ref()
            .map(|m| m.name.as_str())
            .unwrap_or(b.folder_name.as_str());
        a_name.to_lowercase().cmp(&b_name.to_lowercase())
    });
    Ok(packs)
}

/// `None` for folders that are not packs (reserved or unusable names).
pub(crate) fn installed_pack_summary(
    child: &Path,
) -> Result<Option<InstalledPackSummary>, AppError> {
    let Some(folder_name) = child
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| is_safe_path_segment(n))
    else {
        return Ok(None);
    };
    if is_reserved_output_dir_name(child.file_name().unwrap_or_default()) {
        return Ok(None);
    }

    let meta_result = read_pack_metadata(&child.to_string_lossy())?;
    let metadata = if child.join("pack.json").is_file() {
        meta_result
            .metadata
            .or_else(|| Some(default_pack_metadata(folder_name)))
    } else {
        None
    };
    Ok(Some(InstalledPackSummary {
        id: format!("library:{folder_name}"),
        folder_name: folder_name.to_string(),
        path: child.to_string_lossy().into_owned(),
        metadata,
        pack_png_path: meta_result.pack_png_path,
        file_count: Some(count_tree_files(child)),
        previous_version: None,
    }))
}

/// Write `pack.json` and optionally update/clear `pack.png` for an installed pack.
pub fn update_installed_pack_metadata(
    pack_dir: &str,
    metadata: &PackMetadata,
    update_pack_png: bool,
    pack_png_path: Option<&str>,
    layout: &GameFilesLayout,
) -> Result<ReadPackMetadataResult, AppError> {
    if !layout.geometry_dash_found() {
        return Err(geometry_dash_required_error());
    }

    let dir = resolve_installed_pack_dir(pack_dir, layout)?;

    let pack_json_path = dir.join("pack.json");
    if !pack_json_path.is_file() {
        return Err(AppError::InvalidOperation(
            "pack has no pack.json; metadata cannot be saved",
        ));
    }
    if !is_pack_metadata_valid(metadata) {
        return Err(AppError::InvalidOperation(
            "pack.json requires textureldr, name, id, version, and author",
        ));
    }

    let json = serde_json::to_string_pretty(metadata)
        .map_err(|err| AppError::ParseError(format!("failed to serialize pack.json: {err}")))?;
    fs::write(&pack_json_path, format!("{json}\n"))?;

    if update_pack_png {
        let dest_png = dir.join("pack.png");
        match pack_png_path.map(str::trim).filter(|p| !p.is_empty()) {
            Some(png_path) => {
                let src = parse_user_absolute_path(png_path)?;
                ensure_existing_user_file(&src)?;
                // Remove any case-variant pack.png first so we always land on pack.png.
                if let Some(existing) = find_pack_png_in_dir(&dir) {
                    if existing != dest_png {
                        let _ = fs::remove_file(&existing);
                    }
                }
                fs::copy(&src, &dest_png)?;
            }
            None => {
                if let Some(existing) = find_pack_png_in_dir(&dir) {
                    fs::remove_file(&existing)?;
                }
            }
        }
    }

    read_pack_metadata(&dir.to_string_lossy())
}

/// Permanently delete an installed pack folder under texture-loader packs.
pub fn delete_installed_pack(pack_dir: &str, layout: &GameFilesLayout) -> Result<(), AppError> {
    if !layout.geometry_dash_found() {
        return Err(geometry_dash_required_error());
    }

    let dir = resolve_installed_pack_dir(pack_dir, layout)?;
    let packs_root = layout.texture_loader_packs();
    fs::create_dir_all(&packs_root)?;
    // Android scoped-storage paths often fail canonicalize(); lexical checks above are enough.
    #[cfg(target_os = "android")]
    {
        fs::remove_dir_all(&dir).map_err(|err| {
            if err.kind() == ErrorKind::PermissionDenied {
                AppError::IoError(
                    "Permission denied deleting pack. Grant All files access for Texture Manager, then try again.".to_string(),
                )
            } else {
                AppError::IoError(format!(
                    "failed to remove pack folder `{}`: {err}",
                    shorten_path_for_display(&dir)
                ))
            }
        })?;
    }
    #[cfg(not(target_os = "android"))]
    remove_dir_all_under_root(&dir, &packs_root)?;
    delete_pack_backups(&dir, layout);
    Ok(())
}

/// Load `pack.png` from an installed pack directory as a PNG data URL.
pub fn pack_png_data_url_from_dir(pack_dir: &str) -> Result<Option<String>, AppError> {
    let dir = parse_user_absolute_path(pack_dir)?;
    if !dir.is_dir() {
        return Err(AppError::InvalidPath("pack directory does not exist"));
    }
    let Some(png_path) = find_pack_png_in_dir(&dir) else {
        return Ok(None);
    };
    Ok(Some(crate::core::safe_fs::png_file_to_data_url(&png_path)?))
}

/// Run Convert / Port / Split / Merge against an installed pack directory.
///
/// With `backup`, Convert and Port save a complete copy of the pack before they change it, and
/// leave the pack as it is when that fails.
pub fn run_pack_operation<F>(
    pack_dir: &str,
    kind: PackOperationKind,
    options: &RunPackOperationOptions,
    backup: bool,
    layout: &GameFilesLayout,
    on_progress: F,
) -> Result<RunPackOperationResult, AppError>
where
    F: FnMut(PackInstallProgress) + Send + 'static,
{
    if !layout.geometry_dash_found() {
        return Err(geometry_dash_required_error());
    }

    #[cfg(target_os = "android")]
    if matches!(kind, PackOperationKind::ConvertToNewVersion) {
        return Err(AppError::InvalidOperation(
            "Convert to Latest Version is not available on Android (Geometry Dash Resources are inaccessible)",
        ));
    }

    let dir = resolve_installed_pack_dir(pack_dir, layout)?;
    let folder_name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("pack")
        .to_string();
    let unit_id = format!("library:{folder_name}");
    let sheet_concurrency = options.sheet_concurrency.clamp(1, 64);
    let backup = backup && kind != PackOperationKind::Splitter;
    if backup {
        ensure_pack_can_be_backed_up(&dir, layout)?;
    }
    let phase_label = operation_progress_label(kind, &folder_name);
    let on_progress = Arc::new(Mutex::new(on_progress));

    emit_pack_progress(&on_progress, &unit_id, &phase_label, 0, 1);

    let progress = Arc::clone(&on_progress);
    let progress_unit_id = unit_id.clone();
    let progress_phase = phase_label.clone();
    let map_progress = move |op: OperationProgress| {
        emit_mapped_operation_progress(&progress, &progress_unit_id, &progress_phase, &op);
    };

    let before_overlay = || {
        if !backup {
            return Ok(());
        }
        let label = format!("Backing up {folder_name}");
        emit_pack_progress(&on_progress, &unit_id, &label, 0, 1);
        back_up_pack(&dir, kind, layout)
    };

    let message = match kind {
        PackOperationKind::ConvertToNewVersion => {
            let game_version = options.game_version.trim();
            if game_version.is_empty() {
                return Err(AppError::InvalidOperation(
                    "convert requires a previous game version",
                ));
            }
            let install_options = InstallPackOptions {
                convert_to_latest_version: true,
                game_version: game_version.to_string(),
                port_packs: false,
                low_port: false,
                sheet_concurrency,
            };
            convert_installed_pack_to_latest(
                &dir,
                layout,
                &install_options,
                before_overlay,
                map_progress,
            )?
        }
        PackOperationKind::PorterSplitter => {
            let install_options = InstallPackOptions {
                convert_to_latest_version: false,
                game_version: String::new(),
                port_packs: true,
                low_port: options.low_port,
                sheet_concurrency,
            };
            port_installed_pack(&dir, layout, &install_options, before_overlay, map_progress)?
        }
        PackOperationKind::Splitter => {
            let output = options.output_dir.trim();
            if output.is_empty() {
                return Err(AppError::InvalidOperation(
                    "split requires an output folder",
                ));
            }
            let output_dir = parse_user_absolute_path(output)?;
            if !output_dir.exists() {
                fs::create_dir_all(&output_dir)?;
            }
            ensure_user_directory_path(&output_dir)?;
            run_pack_split_operation(&dir, &output_dir, sheet_concurrency, layout, map_progress)?
        }
    };

    emit_pack_progress(&on_progress, &unit_id, &phase_label, 1, 1);

    Ok(RunPackOperationResult {
        message,
        issues: Vec::new(),
    })
}

fn operation_progress_label(kind: PackOperationKind, folder_name: &str) -> String {
    match kind {
        PackOperationKind::ConvertToNewVersion => format!("Converting {folder_name}"),
        PackOperationKind::PorterSplitter => format!("Porting {folder_name}"),
        PackOperationKind::Splitter => format!("Splitting {folder_name}"),
    }
}

/// Split pack sheets into `{output_dir}/Split/...`.
fn run_pack_split_operation<F>(
    pack_dir: &Path,
    output_dir: &Path,
    sheet_concurrency: u32,
    layout: &GameFilesLayout,
    on_op_progress: F,
) -> Result<String, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let plan = OperationPlan {
        kind: OperationKind::Splitter,
        input_dir: pack_dir.to_string_lossy().into_owned(),
        output_dir: output_dir.to_string_lossy().into_owned(),
        options: OperationOptions::Splitter(crate::core::contracts::SplitterOptions {
            sheet_concurrency: sheet_concurrency.clamp(1, 64),
            skip_icons: false,
        }),
    };
    let cancel = Arc::new(AtomicBool::new(false));
    let report = execute_operation_plan(&plan, layout, on_op_progress, cancel)?;
    let errors = report
        .issues
        .iter()
        .filter(|issue| issue.level == ReportLevel::Error)
        .count();
    if errors > 0 {
        return Err(AppError::IoError(format!(
            "operation reported {errors} error(s)"
        )));
    }
    Ok(format!(
        "{} file(s) split → {}",
        report.files_processed,
        shorten_path_for_display(output_dir)
    ))
}

fn resolve_installed_pack_dir(
    pack_dir: &str,
    layout: &GameFilesLayout,
) -> Result<PathBuf, AppError> {
    let dir = parse_user_absolute_path(pack_dir)?;
    if !dir.is_dir() {
        return Err(AppError::InvalidPath("pack directory does not exist"));
    }

    let packs_root = layout.texture_loader_packs();
    if !path_is_under_prefix(&dir, &packs_root) {
        return Err(AppError::InvalidPath(
            "pack must stay under geode.texture-loader/packs",
        ));
    }

    let folder_name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| is_safe_path_segment(n))
        .ok_or(AppError::InvalidPath("pack folder has invalid name"))?;

    if is_reserved_output_dir_name(dir.file_name().unwrap_or_default()) {
        return Err(AppError::InvalidPath(
            "reserved output folder names cannot be treated as packs",
        ));
    }

    // Require an immediate child of the packs root (no nested escape).
    let expected = packs_root.join(folder_name);
    if !path_is_under_prefix(&dir, &expected) || !path_is_under_prefix(&expected, &dir) {
        return Err(AppError::InvalidPath(
            "pack must be an immediate child of texture-loader packs",
        ));
    }

    Ok(dir)
}

/// The library pack that `dir` is, or that it is a folder of. `dir` need not exist yet.
pub fn installed_pack_containing(dir: &Path, layout: &GameFilesLayout) -> Option<PathBuf> {
    if !layout.geometry_dash_found() {
        return None;
    }
    // Without this, the parents of a path with `..` in it would be other folders.
    parse_user_absolute_path(&dir.to_string_lossy()).ok()?;
    dir.ancestors()
        .find_map(|folder| resolve_installed_pack_dir(&folder.to_string_lossy(), layout).ok())
}

/// The folder of an installed pack, for work that must not leave the packs folder: the pack
/// folder itself may not be a link either.
pub(crate) fn resolve_unlinked_pack_dir(
    pack_dir: &str,
    layout: &GameFilesLayout,
) -> Result<PathBuf, AppError> {
    if !layout.geometry_dash_found() {
        return Err(geometry_dash_required_error());
    }
    let dir = resolve_installed_pack_dir(pack_dir, layout)?;
    if is_link(&dir) {
        return Err(AppError::InvalidOperation(
            "this pack folder is a link to another folder, so it cannot be used here",
        ));
    }
    // Android scoped-storage paths often fail canonicalize(); the checks above are enough there.
    #[cfg(not(target_os = "android"))]
    ensure_canonical_under_root(&dir, &layout.texture_loader_packs())?;
    Ok(dir)
}

/// Remove a temp extract directory created by discovery (under game-files root).
pub fn cleanup_pack_install_temp(temp_dir: &str, layout: &GameFilesLayout) -> Result<(), AppError> {
    let path = parse_user_absolute_path(temp_dir)?;
    let temp_root = pack_install_temp_root(layout);
    if !temp_root.exists() {
        return Ok(());
    }
    fs::create_dir_all(&temp_root)?;
    remove_dir_all_under_root(&path, &temp_root)
}

fn pack_install_temp_root(layout: &GameFilesLayout) -> PathBuf {
    layout.root.join(PACK_INSTALL_TEMP_DIR)
}

fn create_pack_install_temp_dir(layout: &GameFilesLayout) -> Result<PathBuf, AppError> {
    let root = pack_install_temp_root(layout);
    fs::create_dir_all(&root)?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = root.join(format!("{PACK_INSTALL_EXTRACT_PREFIX}{nanos}"));
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn zip_open_error(zip_path: &Path, err: impl std::fmt::Display) -> AppError {
    AppError::IoError(format!(
        "failed to read zip `{}`: {err}",
        shorten_path_for_display(zip_path)
    ))
}

/// Keep `enclosed` lexical-relative to `dest`. `enclosed_name()` is the first
/// filter; this rejects a future zip crate that hands back a prefix, root,
/// `.`, or `..`, and rejects a join that leaves `dest`.
fn safe_zip_entry_path(dest: &Path, enclosed: &Path) -> Result<PathBuf, AppError> {
    for component in enclosed.components() {
        match component {
            Component::Normal(part) if !part.is_empty() && part != "." && part != ".." => {}
            Component::Normal(_)
            | Component::CurDir
            | Component::ParentDir
            | Component::RootDir
            | Component::Prefix(_) => {
                return Err(AppError::InvalidPath(
                    "zip entry path is not a safe relative path",
                ));
            }
        }
    }
    let out_path = dest.join(enclosed);
    if !out_path.starts_with(dest) {
        return Err(AppError::InvalidPath(
            "zip entry path escapes the extract directory",
        ));
    }
    Ok(out_path)
}

fn extract_zip_to_dir(zip_path: &Path, dest: &Path) -> Result<(), AppError> {
    let limits = zip_extract_limits();
    let file = File::open(zip_path).map_err(|err| {
        AppError::IoError(format!(
            "failed to open zip `{}`: {err}",
            shorten_path_for_display(zip_path)
        ))
    })?;
    let file = SharedFile::new(file).map_err(|err| zip_open_error(zip_path, err))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|err| zip_open_error(zip_path, err))?;

    if archive.len() > limits.max_entries {
        return Err(AppError::InvalidOperation(
            "zip archive has too many entries",
        ));
    }

    let mut declared_total = 0u64;
    let mut files = Vec::with_capacity(archive.len());
    let mut folders = BTreeSet::new();
    let mut has_unsafe_path = None;
    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|err| AppError::IoError(format!("failed to read zip entry {i}: {err}")))?;
        // enclosed_name() refuses absolute names, `..` and NUL; those entries are skipped.
        let out_path = match entry.enclosed_name() {
            Some(enclosed) if !enclosed.as_os_str().is_empty() => {
                match safe_zip_entry_path(dest, &enclosed) {
                    Ok(out_path) => Some(out_path),
                    Err(err) => {
                        // Reported after the size checks below have seen every entry.
                        has_unsafe_path.get_or_insert(err);
                        None
                    }
                }
            }
            _ => None,
        };
        if entry.is_dir() {
            folders.extend(out_path);
            continue;
        }
        let size = entry.size();
        declared_total = declared_total.saturating_add(size);
        if declared_total > limits.max_uncompressed_bytes {
            return Err(AppError::InvalidOperation(
                "zip archive exceeds the uncompressed size limit",
            ));
        }
        let compressed = entry.compressed_size();
        let ratio = if compressed == 0 {
            if size == 0 {
                0
            } else {
                u64::MAX
            }
        } else {
            size / compressed
        };
        if ratio > limits.max_compression_ratio {
            return Err(AppError::InvalidOperation(
                "zip archive exceeds the compression ratio limit",
            ));
        }
        if let Some(out_path) = out_path {
            folders.extend(out_path.parent().map(Path::to_path_buf));
            files.push((i, out_path));
        }
    }
    if let Some(err) = has_unsafe_path {
        return Err(err);
    }

    for folder in &folders {
        fs::create_dir_all(folder)?;
    }
    let budget = ExtractBudget::new(limits.max_uncompressed_bytes);
    if !has_colliding_paths(&files) {
        let failed = AtomicBool::new(false);
        let extracted: Vec<Result<(), AppError>> = files
            .par_iter()
            .with_max_len(1)
            .map_init(
                || archive.clone(),
                |archive, (index, out_path)| {
                    if failed.load(Ordering::Relaxed) {
                        return Ok(());
                    }
                    extract_zip_entry(archive, *index, out_path, &budget)
                        .inspect_err(|_| failed.store(true, Ordering::Relaxed))
                },
            )
            .collect();
        return extracted.into_iter().collect();
    }
    // Two entries for one file: the later one has to win, so keep the archive order.
    for (index, out_path) in &files {
        extract_zip_entry(&mut archive, *index, out_path, &budget)?;
    }
    Ok(())
}

/// True when two entries end up in the same file, also on file systems that ignore case.
fn has_colliding_paths(files: &[(usize, PathBuf)]) -> bool {
    let mut seen = HashSet::with_capacity(files.len());
    files
        .iter()
        .any(|(_, path)| !seen.insert(path.to_string_lossy().to_lowercase()))
}

/// Bytes that all entries of one archive may still unpack to. Counted while unpacking, because
/// the sizes in the zip headers can lie.
struct ExtractBudget {
    limit: u64,
    used: AtomicU64,
}

impl ExtractBudget {
    fn new(limit: u64) -> Self {
        Self {
            limit,
            used: AtomicU64::new(0),
        }
    }

    /// False once the archive has unpacked to more than the limit.
    fn take(&self, bytes: usize) -> bool {
        let bytes = bytes as u64;
        self.used.fetch_add(bytes, Ordering::Relaxed) + bytes <= self.limit
    }
}

/// Unpacks one entry into `out_path`, whose folder exists.
///
/// Nested archives inside a package are ignored after extract; discovery does not treat them as
/// sources.
///
/// Symlink entries are written as regular files that contain the link target text. This never
/// creates a filesystem symlink, so another entry cannot follow a link outside the extract
/// folder.
fn extract_zip_entry(
    archive: &mut zip::ZipArchive<SharedFile>,
    index: usize,
    out_path: &Path,
    budget: &ExtractBudget,
) -> Result<(), AppError> {
    let mut entry = archive
        .by_index(index)
        .map_err(|err| AppError::IoError(format!("failed to read zip entry {index}: {err}")))?;
    let mut outfile = File::create(out_path).map_err(|err| {
        AppError::IoError(format!(
            "failed to create `{}`: {err}",
            shorten_path_for_display(out_path)
        ))
    })?;
    let mut buffer = vec![0u8; ZIP_EXTRACT_BUFFER_BYTES];
    loop {
        let count = match entry.read(&mut buffer) {
            Ok(0) => return Ok(()),
            Ok(count) => count,
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(err.into()),
        };
        if !budget.take(count) {
            drop(outfile);
            let _ = fs::remove_file(out_path);
            return Err(AppError::InvalidOperation(
                "zip archive exceeds the uncompressed size limit",
            ));
        }
        outfile.write_all(&buffer[..count])?;
    }
}

/// Unwrap a single top-level folder wrapper when present.
fn resolve_discovery_root(work_root: &Path) -> PathBuf {
    if has_config_or_mods(work_root) || directory_looks_like_pack(work_root) {
        return work_root.to_path_buf();
    }

    let dirs = list_child_dirs(work_root);
    let files = list_child_files(work_root);
    // Ignore nested zips at the wrapper root when deciding unwrap.
    let non_zip_files: Vec<_> = files
        .iter()
        .filter(|p| {
            !p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("zip"))
        })
        .collect();

    if dirs.len() == 1 && non_zip_files.is_empty() {
        let child = &dirs[0];
        if has_config_or_mods(child)
            || directory_looks_like_pack(child)
            || !find_pack_folders(child).is_empty()
        {
            return child.clone();
        }
    }
    work_root.to_path_buf()
}

fn discover_units(root: &Path, layout: &GameFilesLayout) -> Result<Vec<InstallUnit>, AppError> {
    if has_config_or_mods(root) {
        return discover_geode_mirror_units(root, layout);
    }

    // Source is already a Geode `config/` directory (children are mod folders).
    if looks_like_geode_config_dir(root) {
        let sibling_mods = root
            .parent()
            .map(|parent| parent.join("mods"))
            .filter(|mods| mods.is_dir());
        return discover_geode_config_contents(root, layout, sibling_mods.as_deref());
    }

    let packs = find_pack_folders(root);
    if !packs.is_empty() {
        let mut units = Vec::with_capacity(packs.len());
        for pack_dir in packs {
            units.push(build_pack_unit(&pack_dir, layout)?);
        }
        return Ok(units);
    }

    if directory_looks_like_pack(root) {
        return Ok(vec![build_pack_unit(root, layout)?]);
    }

    Ok(Vec::new())
}

fn discover_geode_mirror_units(
    root: &Path,
    layout: &GameFilesLayout,
) -> Result<Vec<InstallUnit>, AppError> {
    let config_dir = root.join("config");
    let mods_dir = root.join("mods");
    let mods = mods_dir.is_dir().then_some(mods_dir.as_path());

    if config_dir.is_dir() {
        return discover_geode_config_contents(&config_dir, layout, mods);
    }

    // Mods-only mirror (no config directory).
    let mut units = Vec::new();
    if let Some(mods_dir) = mods {
        append_mod_units(mods_dir, layout, &mut units)?;
    }
    Ok(units)
}

/// Copy every immediate folder under a Geode config directory to `{GD}/geode/config/{name}`,
/// regardless of whether those folders (or their children) look like texture packs.
/// Pack units are still surfaced for metadata editing.
fn discover_geode_config_contents(
    config_dir: &Path,
    layout: &GameFilesLayout,
    mods_dir: Option<&Path>,
) -> Result<Vec<InstallUnit>, AppError> {
    let mut units = Vec::new();

    // Emit one unit per config/* folder so non-pack configs (e.g. more_icons) are copied.
    // Never install `geode.texture-loader` as a config tree — only its discovered packs.
    if looks_like_geode_config_dir(config_dir)
        || config_dir
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case("config"))
    {
        for child in list_child_dirs(config_dir) {
            let Some(name_os) = child.file_name() else {
                continue;
            };
            if is_reserved_output_dir_name(name_os) {
                continue;
            }
            let Some(name) = name_os.to_str() else {
                continue;
            };
            if !is_safe_path_segment(name) {
                continue;
            }
            if is_texture_loader_config_dir_name(name) {
                continue;
            }
            let dest = layout.geode_config().join(name);
            let (tree, file_count) = build_tree_and_count(&child);
            units.push(InstallUnit {
                id: format!("configTree:{name}"),
                kind: InstallUnitKind::ConfigTree,
                label: name.to_string(),
                source_path: child.to_string_lossy().into_owned(),
                destination_path: dest.to_string_lossy().into_owned(),
                enabled: true,
                tree: Some(tree),
                metadata: None,
                pack_png_path: None,
                file_count: Some(file_count),
            });
        }
    }

    if let Some(mods_dir) = mods_dir {
        append_mod_units(mods_dir, layout, &mut units)?;
    }

    // Texture-loader packs (and any other pack markers under config/*) install as Pack units.
    if looks_like_geode_config_dir(config_dir)
        || config_dir
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case("config"))
    {
        for pack_dir in find_pack_folders_under_config(config_dir) {
            units.push(build_pack_unit(&pack_dir, layout)?);
        }
    }

    Ok(units)
}

fn is_texture_loader_config_dir_name(name: &str) -> bool {
    name.eq_ignore_ascii_case("geode.texture-loader")
}

/// True when `dir` looks like Geode's `config` folder (mod-id children, texture-loader, etc.).
fn looks_like_geode_config_dir(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    if dir.join("geode.texture-loader").is_dir() {
        return true;
    }
    // Any child with a `packs/` subdirectory is a strong Geode-config signal.
    list_child_dirs(dir)
        .iter()
        .any(|child| child.join("packs").is_dir())
}

fn append_mod_units(
    mods_dir: &Path,
    layout: &GameFilesLayout,
    units: &mut Vec<InstallUnit>,
) -> Result<(), AppError> {
    let mut entries: Vec<PathBuf> = fs::read_dir(mods_dir)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| {
            path.is_file()
                && path
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("geode"))
        })
        .collect();
    entries.sort();
    for mod_path in entries {
        let Some(name) = mod_path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !is_safe_path_segment(name) {
            continue;
        }
        let dest = layout.geode_mods().join(name);
        units.push(InstallUnit {
            id: format!("mod:{name}"),
            kind: InstallUnitKind::Mod,
            label: name.to_string(),
            source_path: mod_path.to_string_lossy().into_owned(),
            destination_path: dest.to_string_lossy().into_owned(),
            enabled: true,
            tree: None,
            metadata: None,
            pack_png_path: None,
            file_count: Some(1),
        });
    }
    Ok(())
}

/// Folder names that are pack *content*, never pack roots (e.g. Sunix `icons/`).
fn is_pack_content_dir_name(name: &std::ffi::OsStr) -> bool {
    let name = name.to_string_lossy();
    name.eq_ignore_ascii_case("icons") || name.eq_ignore_ascii_case("geode.loader")
}

fn find_pack_folders(root: &Path) -> Vec<PathBuf> {
    // Prefer texture-loader `packs/` directories anywhere under the root — this covers
    // layouts like `geode.texture-loader/packs/{Pack}` that are deeper than one wrapper.
    let mut packs = find_pack_folders_under_packs_dirs(root);
    if !packs.is_empty() {
        packs.sort();
        packs.dedup();
        return packs;
    }

    let mut packs = Vec::new();
    for child in list_child_dirs(root) {
        let Some(name) = child.file_name() else {
            continue;
        };
        if is_reserved_output_dir_name(name) || is_pack_content_dir_name(name) {
            continue;
        }
        let name_str = name.to_string_lossy();
        if name_str.eq_ignore_ascii_case("config") || name_str.eq_ignore_ascii_case("mods") {
            continue;
        }
        if directory_looks_like_pack(&child) {
            packs.push(child);
        }
    }

    if !packs.is_empty() {
        packs.sort();
        return packs;
    }

    // Shallow nested wrappers: one extra level (e.g. `Collection/Pack A`).
    for child in list_child_dirs(root) {
        let Some(name) = child.file_name() else {
            continue;
        };
        if is_reserved_output_dir_name(name) || is_pack_content_dir_name(name) {
            continue;
        }
        let name_str = name.to_string_lossy();
        if name_str.eq_ignore_ascii_case("config")
            || name_str.eq_ignore_ascii_case("mods")
            || name_str.eq_ignore_ascii_case("packs")
        {
            continue;
        }
        if directory_looks_like_pack(&child) {
            continue;
        }
        for grandchild in list_child_dirs(&child) {
            let Some(gname) = grandchild.file_name() else {
                continue;
            };
            if is_reserved_output_dir_name(gname) || is_pack_content_dir_name(gname) {
                continue;
            }
            if directory_looks_like_pack(&grandchild) {
                packs.push(grandchild);
            }
        }
    }
    packs.sort();
    packs
}

/// Find pack entries under every immediate child of a Geode `config/` directory.
///
/// Checks `config/* /packs/*` and any nested folder that contains pack marker files
/// (`pack.png` / `pack.json`), not only `config/geode.texture-loader/...`.
fn find_pack_folders_under_config(config_dir: &Path) -> Vec<PathBuf> {
    let mut packs = Vec::new();
    for mod_folder in list_child_dirs(config_dir) {
        let Some(name) = mod_folder.file_name() else {
            continue;
        };
        if is_reserved_output_dir_name(name) {
            continue;
        }

        let packs_subdir = mod_folder.join("packs");
        if packs_subdir.is_dir() {
            for child in list_child_dirs(&packs_subdir) {
                let Some(child_name) = child.file_name() else {
                    continue;
                };
                if is_reserved_output_dir_name(child_name) {
                    continue;
                }
                packs.push(child);
            }
        }

        // Pack folders may also sit directly under a config mod folder (or nested)
        // with pack.png / pack.json as the marker.
        packs.extend(find_dirs_with_pack_markers(
            &mod_folder,
            MAX_PACKS_DIR_SEARCH_DEPTH,
        ));
    }
    packs.sort();
    packs.dedup();
    packs
}

/// Find directories named `packs` under `root` and treat each immediate child folder
/// as a pack entry (`pack.png` lives in that child folder).
fn find_pack_folders_under_packs_dirs(root: &Path) -> Vec<PathBuf> {
    let mut packs = Vec::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        if depth > MAX_PACKS_DIR_SEARCH_DEPTH {
            continue;
        }

        let dir_name = dir
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();

        if depth > 0 && dir_name.eq_ignore_ascii_case("packs") {
            for child in list_child_dirs(&dir) {
                let Some(name) = child.file_name() else {
                    continue;
                };
                if is_reserved_output_dir_name(name) {
                    continue;
                }
                // Children of `packs/` are pack folder entries; accept directories even
                // when heuristics are weak so pack.png beside them is still associated.
                packs.push(child);
            }
            // Do not walk into pack entries looking for nested packs dirs.
            continue;
        }

        for child in list_child_dirs(&dir) {
            let Some(name) = child.file_name() else {
                continue;
            };
            if is_reserved_output_dir_name(name) {
                continue;
            }
            let name_str = name.to_string_lossy();
            // Skip descending into known pack-content folders to keep the walk small.
            if name_str.eq_ignore_ascii_case("icons")
                || name_str.eq_ignore_ascii_case("geode.loader")
            {
                continue;
            }
            stack.push((child, depth + 1));
        }
    }

    packs.sort();
    packs.dedup();
    packs
}

/// Walk `root` for directories that contain `pack.png` or `pack.json` at their root.
fn find_dirs_with_pack_markers(root: &Path, max_depth: usize) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        if depth > max_depth {
            continue;
        }

        // Only treat nested directories as pack entries — not the mod-config root itself
        // (e.g. skip `config/geode.texture-loader` even if it somehow had markers).
        if depth > 0 && directory_has_pack_markers(&dir) {
            let Some(name) = dir.file_name() else {
                continue;
            };
            if name
                .to_str()
                .is_some_and(|n| n.eq_ignore_ascii_case("packs"))
            {
                // Prefer children of packs/ (handled separately); don't treat packs/ as a pack.
            } else if !is_reserved_output_dir_name(name) {
                found.push(dir.clone());
                // Pack entry root — don't look for packs nested inside it.
                continue;
            }
        }

        for child in list_child_dirs(&dir) {
            let Some(name) = child.file_name() else {
                continue;
            };
            if is_reserved_output_dir_name(name) {
                continue;
            }
            let name_str = name.to_string_lossy();
            if name_str.eq_ignore_ascii_case("icons")
                || name_str.eq_ignore_ascii_case("geode.loader")
            {
                continue;
            }
            stack.push((child, depth + 1));
        }
    }

    found
}

fn directory_has_pack_markers(dir: &Path) -> bool {
    dir.join("pack.json").is_file() || find_pack_png_in_dir(dir).is_some()
}

fn directory_looks_like_pack(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    // `icons/` and `geode.loader/` hold assets inside a pack — never treat them as pack roots
    // just because they contain .png/.plist (Sunix Icons layout).
    if dir.file_name().is_some_and(|n| is_pack_content_dir_name(n)) {
        return dir.join("pack.json").is_file() || find_pack_png_in_dir(dir).is_some();
    }
    if dir.join("pack.json").is_file() || find_pack_png_in_dir(dir).is_some() {
        return true;
    }
    if dir.join("icons").is_dir() || dir.join("geode.loader").is_dir() {
        return true;
    }
    // Texture assets at root (sheet packs).
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    entries.flatten().any(|entry| {
        let path = entry.path();
        // pack.png is handled above; ignore it here so sheet detection stays separate.
        let is_asset = path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| !name.eq_ignore_ascii_case("pack.png"))
            && path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| {
                    ["plist", "png", "fnt"]
                        .iter()
                        .any(|known| extension.eq_ignore_ascii_case(known))
                });
        is_asset && entry_kind(&entry) == EntryKind::File
    })
}

/// `pack.png` is always at the pack folder root (case-insensitive on disk).
fn find_pack_png_in_dir(dir: &Path) -> Option<PathBuf> {
    let direct = dir.join("pack.png");
    if direct.is_file() {
        return Some(direct);
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return None;
    };
    entries
        .flatten()
        .find(|entry| {
            entry
                .file_name()
                .to_str()
                .is_some_and(|name| name.eq_ignore_ascii_case("pack.png"))
                && entry_kind(entry) == EntryKind::File
        })
        .map(|entry| entry.path())
}

fn has_config_or_mods(root: &Path) -> bool {
    root.join("config").is_dir() || root.join("mods").is_dir()
}

fn build_pack_unit(pack_dir: &Path, layout: &GameFilesLayout) -> Result<InstallUnit, AppError> {
    let folder_name = pack_dir
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| is_safe_path_segment(n))
        .ok_or(AppError::InvalidPath("pack folder has invalid name"))?;

    let dest = layout.texture_loader_packs().join(folder_name);
    let meta_result = read_pack_metadata(&pack_dir.to_string_lossy())?;
    let metadata = if pack_dir.join("pack.json").is_file() {
        meta_result
            .metadata
            .or_else(|| Some(default_pack_metadata(folder_name)))
    } else {
        None
    };
    let label = metadata
        .as_ref()
        .map(|m| {
            if m.name.trim().is_empty() {
                folder_name.to_string()
            } else {
                m.name.clone()
            }
        })
        .unwrap_or_else(|| folder_name.to_string());

    let (tree, file_count) = build_tree_and_count(pack_dir);
    Ok(InstallUnit {
        id: format!("pack:{folder_name}"),
        kind: InstallUnitKind::Pack,
        label,
        source_path: pack_dir.to_string_lossy().into_owned(),
        destination_path: dest.to_string_lossy().into_owned(),
        enabled: true,
        tree: Some(tree),
        metadata,
        pack_png_path: meta_result.pack_png_path,
        file_count: Some(file_count),
    })
}

fn build_tree_and_count(root: &Path) -> (InstallTreeNode, usize) {
    let name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("root")
        .to_string();
    let mut count = 0usize;
    let mut budget = MAX_TREE_ENTRIES;
    let children = build_tree_children(root, &mut count, &mut budget);
    (
        InstallTreeNode {
            name,
            is_dir: true,
            children: Some(children),
        },
        count,
    )
}

fn build_tree_children(
    dir: &Path,
    file_count: &mut usize,
    budget: &mut usize,
) -> Vec<InstallTreeNode> {
    if *budget == 0 {
        return Vec::new();
    }
    let TreeLevel { dirs, mut files } = read_tree_level(dir);
    files.sort();

    let mut nodes = Vec::new();
    for name in dirs {
        if *budget == 0 {
            break;
        }
        *budget -= 1;
        let children = build_tree_children(&dir.join(&name), file_count, budget);
        nodes.push(InstallTreeNode {
            name,
            is_dir: true,
            children: Some(children),
        });
    }
    files.truncate(*budget);
    *budget -= files.len();
    *file_count += files.len();
    nodes.extend(files.into_iter().map(|name| InstallTreeNode {
        name,
        is_dir: false,
        children: None,
    }));
    nodes
}

/// The file count of [`build_tree_and_count`] without the tree: it stops at the same
/// [`MAX_TREE_ENTRIES`] entries.
fn count_tree_files(root: &Path) -> usize {
    fn count_level(dir: &Path, budget: &mut usize) -> usize {
        if *budget == 0 {
            return 0;
        }
        let level = read_tree_level(dir);
        let mut count = 0;
        for name in level.dirs {
            if *budget == 0 {
                break;
            }
            *budget -= 1;
            count += count_level(&dir.join(&name), budget);
        }
        let files = level.files.len().min(*budget);
        *budget -= files;
        count + files
    }
    count_level(root, &mut { MAX_TREE_ENTRIES })
}

/// Names in one folder of the install preview.
struct TreeLevel {
    /// Sorted.
    dirs: Vec<String>,
    /// In listing order.
    files: Vec<String>,
}

fn read_tree_level(dir: &Path) -> TreeLevel {
    let mut level = TreeLevel {
        dirs: Vec::new(),
        files: Vec::new(),
    };
    let Ok(read) = fs::read_dir(dir) else {
        return level;
    };
    for entry in read.flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        match entry_kind(&entry) {
            EntryKind::Dir => level.dirs.push(name),
            // Nested zips inside packages are not install sources; omit from preview.
            EntryKind::File if !is_zip_file(Path::new(&name)) => level.files.push(name),
            EntryKind::File | EntryKind::Other => {}
        }
    }
    level.dirs.sort();
    level
}

/// Write edited `pack.json` / `pack.png` after a pack folder copy.
/// When `pack_png_path` is absent, remove any copied `pack.png` (user cleared the image).
fn apply_pack_install_overrides(unit: &InstallUnit, destination: &Path) -> Result<(), AppError> {
    if unit.kind != InstallUnitKind::Pack {
        return Ok(());
    }

    if let Some(metadata) = &unit.metadata {
        let pack_json_path = destination.join("pack.json");
        let json = serde_json::to_string_pretty(metadata)
            .map_err(|err| AppError::ParseError(format!("failed to serialize pack.json: {err}")))?;
        fs::write(pack_json_path, format!("{json}\n"))?;
    }

    let dest_png = destination.join("pack.png");
    match &unit.pack_png_path {
        Some(png_path) => {
            let src = parse_user_absolute_path(png_path)?;
            if src.is_file() {
                if src != dest_png {
                    ensure_existing_user_file(&src)?;
                    fs::copy(&src, &dest_png)?;
                }
            } else if let Ok(relative) = src.strip_prefix(Path::new(&unit.source_path)) {
                // A zip install renames the temp tree into place, so the original
                // pack.png path is gone and the file already sits in `destination`.
                let moved = destination.join(relative);
                if moved.is_file() {
                    if moved != dest_png {
                        ensure_existing_user_file(&moved)?;
                        fs::copy(&moved, &dest_png)?;
                    }
                } else {
                    ensure_existing_user_file(&src)?;
                }
            } else {
                ensure_existing_user_file(&src)?;
            }
        }
        None => {
            if dest_png.is_file() {
                fs::remove_file(&dest_png)?;
            }
        }
    }

    Ok(())
}

fn default_pack_metadata(folder_name: &str) -> PackMetadata {
    PackMetadata {
        textureldr: "1.5.0".to_string(),
        name: folder_name.to_string(),
        id: String::new(),
        version: "1.0.0".to_string(),
        author: String::new(),
    }
}

/// Outcome of putting a unit's files at the install destination.
enum PlaceOutcome {
    /// Files are at the destination. `consumed` is true when the extract source
    /// was renamed (this call, or an earlier install in this process).
    Ready { consumed: bool },
    /// The zip extract is gone and the destination cannot be reused.
    Reselect,
}

enum MovedExtractReplay {
    /// Source is still in place, or this is not a zip plan.
    Fresh,
    /// This process already renamed `source` onto `destination`, which is still there.
    Ready,
    /// The extract source is gone and installing again would not restore it.
    Reselect,
}

fn reselect_archive_issue(label: &str) -> PackInstallIssue {
    PackInstallIssue {
        level: ReportLevel::Error,
        message: format!("Failed to install `{label}`: {PACK_INSTALL_RESELECT_ARCHIVE}"),
        code: Some(PACK_INSTALL_RESELECT_ARCHIVE_CODE.to_string()),
    }
}

/// Moves this process has already performed. Keyed by the plan's source path
/// so a later install can reapply metadata, convert, and port without treating
/// every missing path as permission to modify the destination.
fn moved_extract_sources() -> &'static Mutex<HashMap<PathBuf, PathBuf>> {
    static MOVED: OnceLock<Mutex<HashMap<PathBuf, PathBuf>>> = OnceLock::new();
    MOVED.get_or_init(|| Mutex::new(HashMap::new()))
}

fn moved_extract_lock() -> std::sync::MutexGuard<'static, HashMap<PathBuf, PathBuf>> {
    moved_extract_sources()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn remember_moved_extract(source: &Path, canonical_source: &Path, destination: &Path) {
    let mut moved = moved_extract_lock();
    moved.insert(source.to_path_buf(), destination.to_path_buf());
    if canonical_source != source {
        moved.insert(canonical_source.to_path_buf(), destination.to_path_buf());
    }
}

fn replay_moved_extract(
    plan: &InstallPlan,
    source: &Path,
    destination: &Path,
    kind: InstallUnitKind,
) -> MovedExtractReplay {
    if !plan.is_zip || source.exists() {
        return MovedExtractReplay::Fresh;
    }
    let recorded = moved_extract_lock().get(source).cloned();
    if let Some(recorded_dest) = recorded {
        if recorded_dest == destination && destination_still_holds_move(destination, kind) {
            return MovedExtractReplay::Ready;
        }
        return MovedExtractReplay::Reselect;
    }
    if zip_source_claimed_under_temp(source, plan) {
        return MovedExtractReplay::Reselect;
    }
    MovedExtractReplay::Fresh
}

fn destination_still_holds_move(destination: &Path, kind: InstallUnitKind) -> bool {
    match kind {
        InstallUnitKind::Mod => destination.is_file(),
        InstallUnitKind::Pack | InstallUnitKind::ConfigTree => {
            destination.is_dir() && dir_has_any_entry(destination)
        }
    }
}

fn dir_has_any_entry(dir: &Path) -> bool {
    fs::read_dir(dir)
        .ok()
        .and_then(|mut entries| entries.next())
        .is_some()
}

fn zip_source_claimed_under_temp(source: &Path, plan: &InstallPlan) -> bool {
    let Some(temp_raw) = plan.temp_dir.as_deref() else {
        return false;
    };
    let Ok(temp) = parse_user_absolute_path(temp_raw) else {
        return false;
    };
    path_is_under_prefix(source, &temp)
}

/// `plan.temp_dir` is an extract directory this app created: a direct `extract-*`
/// child of the pack-install temp root, after symlinks are resolved.
fn app_owned_extract_dir(plan: &InstallPlan, temp_root: &Path) -> Option<PathBuf> {
    if !plan.is_zip {
        return None;
    }
    let temp_raw = plan.temp_dir.as_deref()?;
    let temp = parse_user_absolute_path(temp_raw).ok()?;
    if !temp_root.is_dir() {
        return None;
    }
    let temp_canon = ensure_canonical_under_root(&temp, temp_root).ok()?;
    let root_canon = temp_root.canonicalize().ok()?;
    if temp_canon.parent() != Some(root_canon.as_path()) {
        return None;
    }
    let name = temp_canon.file_name()?.to_str()?;
    if !name.starts_with(PACK_INSTALL_EXTRACT_PREFIX)
        || name.len() == PACK_INSTALL_EXTRACT_PREFIX.len()
    {
        return None;
    }
    Some(temp_canon)
}

/// Canonical source path that may be renamed into the install destination.
/// Folder installs, hostile or stale `temp_dir` values, symlink escapes, and any
/// selected unit nested inside another selected unit stay as copies.
fn owned_temp_move_source(
    source: &Path,
    plan: &InstallPlan,
    selected: &[&InstallUnit],
    temp_root: &Path,
) -> Option<PathBuf> {
    let temp = app_owned_extract_dir(plan, temp_root)?;
    let source_canon = ensure_canonical_under_root(source, &temp).ok()?;
    for other in selected {
        let Ok(other_src) = parse_user_absolute_path(&other.source_path) else {
            continue;
        };
        if other_src == source {
            continue;
        }
        let other_under_temp = ensure_canonical_under_root(&other_src, &temp).ok();
        let (left, right) = match other_under_temp.as_ref() {
            Some(canon) => (source_canon.as_path(), canon.as_path()),
            None => (source, other_src.as_path()),
        };
        if left != right && (path_is_under_prefix(left, right) || path_is_under_prefix(right, left))
        {
            return None;
        }
    }
    Some(source_canon)
}

fn place_install_unit(
    unit: &InstallUnit,
    source: &Path,
    destination: &Path,
    plan: &InstallPlan,
    selected: &[&InstallUnit],
    temp_root: &Path,
) -> Result<PlaceOutcome, AppError> {
    match replay_moved_extract(plan, source, destination, unit.kind) {
        MovedExtractReplay::Ready => return Ok(PlaceOutcome::Ready { consumed: true }),
        MovedExtractReplay::Reselect => return Ok(PlaceOutcome::Reselect),
        MovedExtractReplay::Fresh => {}
    }

    let move_canon = owned_temp_move_source(source, plan, selected, temp_root);
    let allow_move = move_canon.is_some();
    let install_source = move_canon.as_deref().unwrap_or(source);
    let moved = install_unit(unit.kind, install_source, destination, allow_move)?;
    if moved {
        remember_moved_extract(source, install_source, destination);
    }
    Ok(PlaceOutcome::Ready { consumed: moved })
}

fn remove_path_if_present(path: &Path) -> Result<(), AppError> {
    if !path.exists() {
        return Ok(());
    }
    if path.is_dir() {
        fs::remove_dir_all(path)?;
    } else {
        fs::remove_file(path)?;
    }
    Ok(())
}

fn is_zip_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
}

/// Copy skips nested zips. A rename would otherwise carry them into the install.
/// `file_type` does not follow symlinks, so a link inside the extract cannot
/// delete archives outside that directory.
fn delete_nested_zips(dir: &Path) -> Result<(), AppError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            delete_nested_zips(&path)?;
        } else if file_type.is_file() && is_zip_file(&path) {
            fs::remove_file(&path)?;
        }
    }
    Ok(())
}

/// Returns whether `source` was renamed onto `destination`.
fn install_unit(
    kind: InstallUnitKind,
    source: &Path,
    destination: &Path,
    allow_move: bool,
) -> Result<bool, AppError> {
    match kind {
        InstallUnitKind::Mod => {
            ensure_existing_user_file(source)?;
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent)?;
            }
            remove_path_if_present(destination)?;
            if allow_move {
                match fs::rename(source, destination) {
                    Ok(()) => return Ok(true),
                    Err(_) if source.is_file() => {}
                    Err(err) => return Err(err.into()),
                }
            }
            fs::copy(source, destination)?;
            Ok(false)
        }
        InstallUnitKind::Pack | InstallUnitKind::ConfigTree => {
            if !source.is_dir() {
                return Err(AppError::InvalidPath("source must be a directory"));
            }
            if allow_move {
                delete_nested_zips(source)?;
                if let Some(parent) = destination.parent() {
                    fs::create_dir_all(parent)?;
                }
                remove_path_if_present(destination)?;
                match fs::rename(source, destination) {
                    Ok(()) => return Ok(true),
                    Err(_) if source.is_dir() => {
                        copy_dir_recursive(source, destination)?;
                        return Ok(false);
                    }
                    Err(err) => return Err(err.into()),
                }
            }
            copy_dir_overwrite(source, destination)?;
            Ok(false)
        }
    }
}

fn copy_dir_overwrite(source: &Path, destination: &Path) -> Result<(), AppError> {
    if destination.exists() {
        if destination.is_dir() {
            fs::remove_dir_all(destination)?;
        } else {
            fs::remove_file(destination)?;
        }
    }
    copy_dir_recursive(source, destination)
}

/// Nested zip archives inside packages are skipped.
fn copy_dir_recursive(source: &Path, destination: &Path) -> Result<(), AppError> {
    copy_tree(source, destination, is_zip_file)
}

fn ensure_destination_allowed(
    destination: &Path,
    config_root: &Path,
    mods_root: &Path,
) -> Result<(), AppError> {
    ensure_user_absolute_path(destination)?;
    if path_is_under_prefix(destination, config_root)
        || path_is_under_prefix(destination, mods_root)
    {
        return Ok(());
    }
    Err(AppError::InvalidPath(
        "destination must stay under geode/config or geode/mods",
    ))
}

fn path_is_under_prefix(path: &Path, root: &Path) -> bool {
    let path_components: Vec<_> = path.components().collect();
    let root_components: Vec<_> = root.components().collect();
    if root_components.is_empty() || path_components.len() < root_components.len() {
        return false;
    }
    path_components
        .iter()
        .zip(root_components.iter())
        .all(|(a, b)| component_eq(a, b))
}

fn component_eq(a: &Component<'_>, b: &Component<'_>) -> bool {
    match (a, b) {
        (Component::Prefix(ap), Component::Prefix(bp)) => {
            ap.as_os_str().eq_ignore_ascii_case(bp.as_os_str())
        }
        (Component::RootDir, Component::RootDir) => true,
        (Component::Normal(a), Component::Normal(b)) => a == b,
        (Component::CurDir, Component::CurDir) => true,
        _ => false,
    }
}

fn parse_pack_metadata_lenient(text: &str) -> Option<PackMetadata> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    let obj = value.as_object()?;
    let get = |key: &str| {
        obj.get(key)
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string()
    };
    Some(PackMetadata {
        textureldr: get("textureldr"),
        name: get("name"),
        id: get("id"),
        version: get("version"),
        author: get("author"),
    })
}

fn list_child_dirs(dir: &Path) -> Vec<PathBuf> {
    let Ok(read) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut dirs: Vec<PathBuf> = read
        .flatten()
        .filter(|entry| entry_kind(entry) == EntryKind::Dir)
        .map(|entry| entry.path())
        .collect();
    dirs.sort();
    dirs
}

fn list_child_files(dir: &Path) -> Vec<PathBuf> {
    let Ok(read) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = read
        .flatten()
        .filter(|entry| entry_kind(entry) == EntryKind::File)
        .map(|entry| entry.path())
        .collect();
    files.sort();
    files
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("tm2-pack-installer-{label}-{nanos}"));
        fs::create_dir_all(&dir).expect("temp");
        dir
    }

    fn test_layout(root: &Path, gd: &Path) -> GameFilesLayout {
        // Create minimal GD shape so geometry_dash_found is true.
        fs::create_dir_all(gd.join("Resources")).expect("resources");
        // looks_like_geometry_dash_dir may need more — mirror other tests.
        GameFilesLayout {
            root: root.to_path_buf(),
            geometry_dash_dir: gd.to_path_buf(),
            resources: gd.join("Resources"),
            geode_resources: gd.join("geode").join("resources"),
            geode_unzipped: gd.join("geode").join("unzipped"),
            current_split: root.join("split-cache"),
            legacy: root.join("legacy"),
        }
    }

    fn write_pack_json(dir: &Path, name: &str, id: &str) {
        fs::create_dir_all(dir).expect("pack dir");
        let meta = PackMetadata {
            textureldr: "1.5.0".to_string(),
            name: name.to_string(),
            id: id.to_string(),
            version: "1.0.0".to_string(),
            author: "tester".to_string(),
        };
        let json = serde_json::to_string_pretty(&meta).expect("json");
        fs::write(dir.join("pack.json"), json).expect("write pack.json");
    }

    fn make_gd_found(gd: &Path) {
        // Match looks_like_geometry_dash_dir requirements.
        let resources = gd.join("Resources");
        fs::create_dir_all(resources.join("icons")).expect("resources/icons");
        let _ = fs::write(gd.join("GeometryDash.exe"), b"");
        let _ = fs::write(gd.join("libcocos2d.dll"), b"");
    }

    #[test]
    fn discovers_geode_mirror_tpfull_style() {
        let root = unique_temp("root-tpfull");
        let gd = unique_temp("gd-tpfull");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let source = unique_temp("tpfull");
        let config = source
            .join("config")
            .join("geode.texture-loader")
            .join("packs")
            .join("NestedPack");
        write_pack_json(&config, "Nested Pack", "tester.nested");
        fs::write(config.join("pack.png"), b"png").expect("pack png");
        fs::create_dir_all(source.join("config").join("hiimjustin000.more_icons"))
            .expect("more icons");
        fs::write(
            source
                .join("config")
                .join("hiimjustin000.more_icons")
                .join("settings.json"),
            "{}",
        )
        .expect("settings");
        fs::create_dir_all(source.join("mods")).expect("mods");
        fs::write(
            source.join("mods").join("weebify.st2_wallpaper.geode"),
            b"geode",
        )
        .expect("mod");
        // Nested zip at root should be ignored as a unit.
        fs::write(source.join("extra.zip"), b"not a real zip").expect("nested zip");

        let plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        assert!(!plan.is_zip);
        assert!(plan.temp_dir.is_none());
        // texture-loader config itself must never be a config install unit.
        assert!(!plan.units.iter().any(|u| {
            u.kind == InstallUnitKind::ConfigTree && u.id == "configTree:geode.texture-loader"
        }));
        // Other config/* folders still copy as config units.
        assert!(plan.units.iter().any(|u| {
            u.kind == InstallUnitKind::ConfigTree && u.id == "configTree:hiimjustin000.more_icons"
        }));
        assert!(plan.units.iter().any(|u| {
            u.kind == InstallUnitKind::Mod && u.label == "weebify.st2_wallpaper.geode"
        }));
        // Packs under texture-loader/packs install as Pack units only.
        let nested = plan
            .units
            .iter()
            .find(|u| u.kind == InstallUnitKind::Pack && u.label == "Nested Pack")
            .expect("nested pack unit");
        assert!(nested.pack_png_path.as_ref().is_some_and(|p| {
            PathBuf::from(p).file_name().and_then(|n| n.to_str()) == Some("pack.png")
        }));
    }

    #[test]
    fn discovers_packs_under_all_config_mod_folders() {
        let root = unique_temp("root-config-star");
        let gd = unique_temp("gd-config-star");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let source = unique_temp("config-star-src");
        let texture_pack = source
            .join("config")
            .join("geode.texture-loader")
            .join("packs")
            .join("Loader Pack");
        write_pack_json(&texture_pack, "Loader Pack", "tester.loader");
        fs::write(texture_pack.join("pack.png"), b"a").expect("png");

        // Packs under a different config/* mod folder must also be detected.
        let other_pack = source
            .join("config")
            .join("some.other.mod")
            .join("packs")
            .join("Other Pack");
        write_pack_json(&other_pack, "Other Pack", "tester.other");
        fs::write(other_pack.join("pack.png"), b"b").expect("png");

        // Direct pack folder under config/another.mod (no packs/ wrapper).
        let direct = source
            .join("config")
            .join("another.mod")
            .join("Direct Pack");
        fs::create_dir_all(&direct).expect("direct");
        fs::write(direct.join("pack.png"), b"c").expect("png");
        fs::create_dir_all(direct.join("icons")).expect("icons");

        let plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        let pack_labels: Vec<_> = plan
            .units
            .iter()
            .filter(|u| u.kind == InstallUnitKind::Pack)
            .map(|u| u.label.as_str())
            .collect();
        assert!(
            pack_labels.contains(&"Loader Pack"),
            "missing texture-loader pack: {pack_labels:?}"
        );
        assert!(
            pack_labels.contains(&"Other Pack"),
            "missing other.mod packs/ entry: {pack_labels:?}"
        );
        assert!(
            pack_labels.contains(&"Direct Pack"),
            "missing direct pack under config/*: {pack_labels:?}"
        );
        for unit in plan
            .units
            .iter()
            .filter(|u| u.kind == InstallUnitKind::Pack)
        {
            assert!(unit.pack_png_path.is_some(), "pack.png for {}", unit.label);
        }
    }

    #[test]
    fn discovers_nested_texture_loader_packs_folder_with_pack_png() {
        let root = unique_temp("root-nested-packs");
        let gd = unique_temp("gd-nested-packs");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        // Deeper than the old one-level grandchild scan:
        // wrapper/geode.texture-loader/packs/{PackA,PackB}
        let source = unique_temp("nested-packs-src");
        let packs = source
            .join("wrapper")
            .join("geode.texture-loader")
            .join("packs");
        let pack_a = packs.join("Pack A");
        let pack_b = packs.join("Pack B");
        fs::create_dir_all(&pack_a).expect("a");
        fs::create_dir_all(&pack_b).expect("b");
        fs::write(pack_a.join("pack.png"), b"a").expect("a png");
        fs::write(pack_b.join("Pack.PNG"), b"b").expect("b png case");
        fs::create_dir_all(pack_a.join("icons")).expect("icons");
        fs::write(pack_b.join("sheet.plist"), "x").expect("plist");

        let plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        let pack_units: Vec<_> = plan
            .units
            .iter()
            .filter(|u| u.kind == InstallUnitKind::Pack)
            .collect();
        assert_eq!(
            pack_units.len(),
            2,
            "expected both packs under nested packs/"
        );
        for unit in pack_units {
            assert!(
                unit.pack_png_path.is_some(),
                "pack.png missing for {}",
                unit.label
            );
            let png = PathBuf::from(unit.pack_png_path.as_ref().unwrap());
            assert_eq!(
                png.parent().map(|p| p.to_path_buf()),
                Some(PathBuf::from(&unit.source_path))
            );
        }
    }

    #[test]
    fn discovers_loose_multi_pack_waifu_style() {
        let root = unique_temp("root-waifu");
        let gd = unique_temp("gd-waifu");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let source = unique_temp("waifu");
        write_pack_json(&source.join("Iino Menu"), "Iino Menu", "tester.iino");
        write_pack_json(&source.join("Waifu Dash"), "Waifu Dash", "tester.waifu");
        fs::create_dir_all(source.join("Split")).expect("reserved");
        fs::write(source.join("Split").join("pack.json"), "{}").expect("reserved pack");

        let plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        let pack_labels: Vec<_> = plan
            .units
            .iter()
            .filter(|u| u.kind == InstallUnitKind::Pack)
            .map(|u| u.label.as_str())
            .collect();
        assert_eq!(pack_labels, vec!["Iino Menu", "Waifu Dash"]);
        assert!(plan.units.iter().all(|u| {
            PathBuf::from(&u.destination_path).starts_with(layout.texture_loader_packs())
                || u.destination_path
                    .replace('\\', "/")
                    .contains("geode.texture-loader/packs")
        }));
    }

    #[test]
    fn discovers_root_pack_sunix_style() {
        let root = unique_temp("root-sunix");
        let gd = unique_temp("gd-sunix");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let parent = unique_temp("sunix-parent");
        let source = parent.join("Sunix Icons");
        fs::create_dir_all(&source).expect("sunix dir");
        fs::write(source.join("icons.png"), b"png").expect("png");
        fs::write(source.join("icons.plist"), b"plist").expect("plist");
        fs::create_dir_all(source.join("icons")).expect("icons dir");

        let plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        assert_eq!(plan.units.len(), 1);
        assert_eq!(plan.units[0].kind, InstallUnitKind::Pack);
        assert_eq!(plan.units[0].label, "Sunix Icons");
        assert!(plan.units[0]
            .destination_path
            .replace('\\', "/")
            .contains("geode.texture-loader/packs/Sunix Icons"));
    }

    #[test]
    fn discovers_wrapper_sunix_with_pack_png_not_icons_subdir() {
        // Real layout: Downloads/sunix icons/Sunix Icons/{pack.png, icons/*.png}
        // Must not treat `icons/` as the pack (it has texture files but no pack.png).
        let root = unique_temp("root-sunix-wrap");
        let gd = unique_temp("gd-sunix-wrap");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let wrapper = unique_temp("sunix icons");
        let pack = wrapper.join("Sunix Icons");
        let icons = pack.join("icons");
        fs::create_dir_all(&icons).expect("icons");
        fs::write(pack.join("pack.png"), b"pack-preview").expect("pack.png");
        fs::write(icons.join("player_01-uhd.png"), b"tex").expect("tex png");
        fs::write(icons.join("player_01-uhd.plist"), b"plist").expect("tex plist");

        let plan = discover_pack_install(&wrapper.to_string_lossy(), &layout).expect("discover");
        assert_eq!(plan.units.len(), 1, "units: {:?}", plan.units);
        assert_eq!(plan.units[0].kind, InstallUnitKind::Pack);
        assert_eq!(plan.units[0].label, "Sunix Icons");
        let png = plan.units[0]
            .pack_png_path
            .as_ref()
            .expect("pack.png should be detected on pack root");
        assert!(
            PathBuf::from(png).ends_with("pack.png")
                || PathBuf::from(png)
                    .file_name()
                    .is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("pack.png"))
        );
        assert_eq!(
            PathBuf::from(png).parent().map(|p| p.to_path_buf()),
            Some(PathBuf::from(&plan.units[0].source_path))
        );
    }

    #[test]
    fn install_pack_plan_overwrites_and_copies() {
        let root = unique_temp("root-install");
        let gd = unique_temp("gd-install");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let source = unique_temp("pack-src");
        write_pack_json(&source.join("Demo"), "Demo", "tester.demo");
        fs::write(source.join("Demo").join("sheet.png"), b"a").expect("sheet");

        let plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        let unit_ids: Vec<String> = plan.units.iter().map(|u| u.id.clone()).collect();

        let dest = PathBuf::from(&plan.units[0].destination_path);
        fs::create_dir_all(&dest).expect("preexist");
        fs::write(dest.join("old.txt"), b"old").expect("old");

        let progresses = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let progresses_cb = Arc::clone(&progresses);
        let result = install_pack_plan(
            &plan,
            &unit_ids,
            &layout,
            &InstallPackOptions::default(),
            move |_| {
                progresses_cb.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            },
        )
        .expect("install");
        assert_eq!(result.installed, 1);
        assert_eq!(result.skipped, 0);
        assert!(progresses.load(std::sync::atomic::Ordering::Relaxed) >= 1);
        assert!(dest.join("pack.json").is_file());
        assert!(dest.join("sheet.png").is_file());
        assert!(
            result.consumed_unit_ids.is_empty(),
            "a folder install is copied, not renamed"
        );
        assert!(
            source.join("Demo").join("sheet.png").is_file(),
            "a folder install leaves the source in place"
        );
        assert!(
            !dest.join("old.txt").exists(),
            "overwrite should replace dir"
        );
    }

    #[test]
    fn install_zip_pack_moves_temp_extract_and_skips_nested_zip() {
        let root = unique_temp("root-zip-move");
        let gd = unique_temp("gd-zip-move");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let staging = unique_temp("zip-stage");
        let pack = staging.join("Demo");
        write_pack_json(&pack, "Demo", "tester.demo");
        fs::write(pack.join("pack.png"), b"png-bytes").expect("png");
        fs::write(pack.join("sheet.png"), b"sheet-bytes").expect("sheet");
        fs::write(pack.join("nested.zip"), b"not-a-real-zip").expect("nested");

        let zip_path = unique_temp("zip-file").join("pack.zip");
        {
            let file = File::create(&zip_path).expect("zip");
            let mut zip = zip::ZipWriter::new(file);
            let options = stored_zip_options();
            let mut stack = vec![staging.clone()];
            while let Some(dir) = stack.pop() {
                for entry in fs::read_dir(&dir).expect("read") {
                    let path = entry.expect("entry").path();
                    let name = path
                        .strip_prefix(&staging)
                        .expect("relative")
                        .to_string_lossy()
                        .replace('\\', "/");
                    if path.is_dir() {
                        zip.add_directory(
                            format!("{name}/"),
                            zip::write::SimpleFileOptions::default(),
                        )
                        .expect("dir");
                        stack.push(path);
                    } else {
                        zip.start_file(&name, options).expect("file");
                        zip.write_all(&fs::read(&path).expect("bytes"))
                            .expect("write");
                    }
                }
            }
            zip.finish().expect("finish");
        }

        let plan = discover_pack_install(&zip_path.to_string_lossy(), &layout).expect("discover");
        assert!(plan.is_zip);
        assert!(plan.temp_dir.is_some());
        let unit = plan
            .units
            .iter()
            .find(|unit| unit.kind == InstallUnitKind::Pack)
            .expect("pack unit");
        let source = PathBuf::from(&unit.source_path);
        let dest = PathBuf::from(&unit.destination_path);
        assert!(source.join("sheet.png").is_file());
        let ids = vec![unit.id.clone()];
        let result =
            install_pack_plan(&plan, &ids, &layout, &InstallPackOptions::default(), |_| {})
                .expect("install");
        assert_eq!(result.installed, 1, "{result:?}");
        assert_eq!(
            fs::read(dest.join("sheet.png")).expect("sheet"),
            b"sheet-bytes"
        );
        assert_eq!(fs::read(dest.join("pack.png")).expect("png"), b"png-bytes");
        assert!(
            !dest.join("nested.zip").exists(),
            "nested zip is not installed"
        );
        assert!(
            !source.exists(),
            "owned temp extract is renamed instead of copied"
        );
        assert_eq!(result.consumed_unit_ids, vec![unit.id.clone()]);
    }

    fn demo_metadata() -> PackMetadata {
        PackMetadata {
            textureldr: "1.5.0".to_string(),
            name: "Demo".to_string(),
            id: "tester.demo".to_string(),
            version: "1.0.0".to_string(),
            author: "tester".to_string(),
        }
    }

    fn demo_pack_unit(source: &Path, dest: &Path) -> InstallUnit {
        InstallUnit {
            id: "pack:Demo".to_string(),
            kind: InstallUnitKind::Pack,
            label: "Demo".to_string(),
            source_path: source.to_string_lossy().into_owned(),
            destination_path: dest.to_string_lossy().into_owned(),
            enabled: true,
            tree: None,
            metadata: Some(demo_metadata()),
            pack_png_path: None,
            file_count: None,
        }
    }

    fn zip_claim_plan(source_root: &Path, temp_dir: &str, unit: InstallUnit) -> InstallPlan {
        InstallPlan {
            source_path: source_root.to_string_lossy().into_owned(),
            work_root: source_root.to_string_lossy().into_owned(),
            is_zip: true,
            units: vec![unit],
            temp_dir: Some(temp_dir.to_string()),
        }
    }

    fn write_demo_tree(dir: &Path) {
        write_pack_json(dir, "Demo", "tester.demo");
        fs::write(dir.join("sheet.png"), b"sheet").expect("sheet");
        fs::write(dir.join("keep.zip"), b"keep").expect("zip");
    }

    fn install_only(plan: &InstallPlan, layout: &GameFilesLayout) -> InstallPackResult {
        let ids = vec![plan.units[0].id.clone()];
        install_pack_plan(plan, &ids, layout, &InstallPackOptions::default(), |_| {})
            .expect("install")
    }

    fn assert_copied_without_touching_source(
        source: &Path,
        dest: &Path,
        result: &InstallPackResult,
    ) {
        assert_eq!(result.installed, 1, "{result:?}");
        assert!(
            result.consumed_unit_ids.is_empty(),
            "hostile temp must not rename the source: {result:?}"
        );
        assert!(source.join("keep.zip").is_file(), "source zip was deleted");
        assert!(source.join("sheet.png").is_file(), "source sheet was moved");
        assert_eq!(
            fs::read(dest.join("sheet.png")).expect("copied sheet"),
            b"sheet"
        );
        assert!(!dest.join("keep.zip").exists(), "nested zip was installed");
    }

    #[test]
    fn install_does_not_move_when_temp_dir_is_outside_temp_root() {
        let root = unique_temp("root-outside-temp");
        let gd = unique_temp("gd-outside-temp");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let outside = unique_temp("outside-user");
        let source = outside.join("Demo");
        write_demo_tree(&source);
        let dest = layout.texture_loader_packs().join("Demo");
        let plan = zip_claim_plan(
            &outside,
            &outside.to_string_lossy(),
            demo_pack_unit(&source, &dest),
        );

        let result = install_only(&plan, &layout);
        assert_copied_without_touching_source(&source, &dest, &result);
    }

    #[test]
    fn install_does_not_move_when_temp_dir_is_filesystem_root() {
        let root = unique_temp("root-fs-root");
        let gd = unique_temp("gd-fs-root");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let outside = unique_temp("outside-fs-root");
        let source = outside.join("Demo");
        write_demo_tree(&source);
        let dest = layout.texture_loader_packs().join("Demo");
        let temp_dir = if cfg!(windows) { "C:\\" } else { "/" };
        let plan = zip_claim_plan(&outside, temp_dir, demo_pack_unit(&source, &dest));

        let result = install_only(&plan, &layout);
        assert_copied_without_touching_source(&source, &dest, &result);
    }

    #[test]
    fn install_does_not_move_when_temp_dir_is_the_temp_root_or_not_an_extract() {
        let root = unique_temp("root-temp-root");
        let gd = unique_temp("gd-temp-root");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);
        let temp_root = pack_install_temp_root(&layout);

        let under_root = temp_root.join("Demo");
        write_demo_tree(&under_root);
        let dest = layout.texture_loader_packs().join("Demo");
        let plan = zip_claim_plan(
            &temp_root,
            &temp_root.to_string_lossy(),
            demo_pack_unit(&under_root, &dest),
        );
        let result = install_only(&plan, &layout);
        assert_copied_without_touching_source(&under_root, &dest, &result);

        let notes = temp_root.join("notes");
        let nested = notes.join("Demo");
        write_demo_tree(&nested);
        let nested_dest = layout.texture_loader_packs().join("Nested");
        let nested_plan = zip_claim_plan(
            &notes,
            &notes.to_string_lossy(),
            demo_pack_unit(&nested, &nested_dest),
        );
        let nested_result = install_only(&nested_plan, &layout);
        assert_copied_without_touching_source(&nested, &nested_dest, &nested_result);
    }

    #[cfg(unix)]
    #[test]
    fn install_does_not_delete_zips_through_an_extract_symlink() {
        let root = unique_temp("root-extract-symlink");
        let gd = unique_temp("gd-extract-symlink");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let extract = pack_install_temp_root(&layout).join("extract-owned");
        fs::create_dir_all(&extract).expect("extract");
        let outside = unique_temp("symlink-target");
        let target = outside.join("Demo");
        write_demo_tree(&target);
        std::os::unix::fs::symlink(&target, extract.join("Demo")).expect("symlink");

        let source = extract.join("Demo");
        let dest = layout.texture_loader_packs().join("Demo");
        let plan = zip_claim_plan(
            &extract,
            &extract.to_string_lossy(),
            demo_pack_unit(&source, &dest),
        );
        let result = install_only(&plan, &layout);
        assert_copied_without_touching_source(&target, &dest, &result);
        assert!(source.exists(), "symlink source should stay");
    }

    #[cfg(unix)]
    #[test]
    fn install_does_not_follow_nested_symlink_when_deleting_zips() {
        let root = unique_temp("root-nested-symlink");
        let gd = unique_temp("gd-nested-symlink");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let extract = pack_install_temp_root(&layout).join("extract-owned");
        let pack = extract.join("Demo");
        write_demo_tree(&pack);
        let outside = unique_temp("nested-symlink-target");
        fs::write(outside.join("keep.zip"), b"keep").expect("outside zip");
        fs::write(outside.join("note.txt"), b"note").expect("outside note");
        std::os::unix::fs::symlink(&outside, pack.join("linked")).expect("symlink");

        let dest = layout.texture_loader_packs().join("Demo");
        let plan = zip_claim_plan(
            &extract,
            &extract.to_string_lossy(),
            demo_pack_unit(&pack, &dest),
        );
        let result = install_only(&plan, &layout);
        assert_eq!(result.installed, 1, "{result:?}");
        assert_eq!(result.consumed_unit_ids, vec!["pack:Demo".to_string()]);
        assert!(!pack.exists(), "real extract directory is renamed");
        assert!(outside.join("keep.zip").is_file(), "linked zip was deleted");
        assert!(outside.join("note.txt").is_file(), "linked file was moved");
        assert_eq!(fs::read(dest.join("sheet.png")).expect("sheet"), b"sheet");
        assert!(!dest.join("keep.zip").exists());
    }

    #[test]
    fn second_install_from_same_zip_plan_reapplies_metadata_or_asks_to_reselect() {
        let root = unique_temp("root-zip-retry");
        let gd = unique_temp("gd-zip-retry");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let staging = unique_temp("zip-retry-stage");
        let pack = staging.join("Demo");
        write_demo_tree(&pack);
        fs::write(pack.join("pack.png"), b"png-bytes").expect("png");
        let zip_path = unique_temp("zip-retry-file").join("pack.zip");
        {
            let file = File::create(&zip_path).expect("zip");
            let mut zip = zip::ZipWriter::new(file);
            let options = stored_zip_options();
            let mut stack = vec![staging.clone()];
            while let Some(dir) = stack.pop() {
                for entry in fs::read_dir(&dir).expect("read") {
                    let path = entry.expect("entry").path();
                    let name = path
                        .strip_prefix(&staging)
                        .expect("relative")
                        .to_string_lossy()
                        .replace('\\', "/");
                    if path.is_dir() {
                        zip.add_directory(
                            format!("{name}/"),
                            zip::write::SimpleFileOptions::default(),
                        )
                        .expect("dir");
                        stack.push(path);
                    } else {
                        zip.start_file(&name, options).expect("file");
                        zip.write_all(&fs::read(&path).expect("bytes"))
                            .expect("write");
                    }
                }
            }
            zip.finish().expect("finish");
        }

        let mut plan =
            discover_pack_install(&zip_path.to_string_lossy(), &layout).expect("discover");
        let source = PathBuf::from(&plan.units[0].source_path);
        let dest = PathBuf::from(&plan.units[0].destination_path);
        let first = install_only(&plan, &layout);
        assert_eq!(first.installed, 1, "{first:?}");
        assert!(!source.exists(), "first install renames the extract");
        assert_eq!(first.consumed_unit_ids, vec![plan.units[0].id.clone()]);

        plan.units[0].metadata.as_mut().expect("metadata").name = "Renamed".to_string();
        let second = install_only(&plan, &layout);
        assert_eq!(second.installed, 1, "{second:?}");
        assert!(
            second
                .issues
                .iter()
                .all(|issue| !issue.message.contains("source must be a directory")),
            "{second:?}"
        );
        let json = fs::read_to_string(dest.join("pack.json")).expect("pack.json");
        assert!(json.contains("Renamed"), "{json}");
        assert!(!source.exists());

        fs::remove_dir_all(&dest).expect("remove installed pack");
        let missing = install_only(&plan, &layout);
        assert_eq!(missing.installed, 0, "{missing:?}");
        assert_eq!(missing.skipped, 1, "{missing:?}");
        assert_eq!(
            missing.issues[0].code.as_deref(),
            Some(PACK_INSTALL_RESELECT_ARCHIVE_CODE)
        );
        assert!(missing.issues[0]
            .message
            .contains(PACK_INSTALL_RESELECT_ARCHIVE));
        assert!(!missing.issues[0]
            .message
            .contains("source must be a directory"));
        assert!(!dest.exists(), "a missing destination is not recreated");

        fs::create_dir_all(&dest).expect("empty dest");
        let empty = install_only(&plan, &layout);
        assert_eq!(
            empty.issues[0].code.as_deref(),
            Some(PACK_INSTALL_RESELECT_ARCHIVE_CODE),
            "{empty:?}"
        );
        assert!(
            !dest.join("pack.json").exists(),
            "an empty destination is not treated as the moved pack"
        );
    }

    #[test]
    fn install_pack_plan_applies_edited_metadata_and_png() {
        let root = unique_temp("root-meta");
        let gd = unique_temp("gd-meta");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let source = unique_temp("pack-meta-src");
        write_pack_json(&source.join("Demo"), "Demo", "tester.demo");
        fs::write(source.join("Demo").join("pack.png"), b"old-png").expect("old png");
        fs::write(source.join("Demo").join("sheet.png"), b"a").expect("sheet");

        let mut plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        let override_png = unique_temp("png-override").join("new.png");
        fs::write(&override_png, b"new-png").expect("new png");
        plan.units[0].metadata = Some(PackMetadata {
            textureldr: "1.5.0".to_string(),
            name: "Edited Name".to_string(),
            id: "tester.edited".to_string(),
            version: "2.0.0".to_string(),
            author: "Editor".to_string(),
        });
        plan.units[0].pack_png_path = Some(override_png.to_string_lossy().into_owned());
        let unit_ids = vec![plan.units[0].id.clone()];
        let dest = PathBuf::from(&plan.units[0].destination_path);

        install_pack_plan(
            &plan,
            &unit_ids,
            &layout,
            &InstallPackOptions::default(),
            |_| {},
        )
        .expect("install");

        let json = fs::read_to_string(dest.join("pack.json")).expect("read json");
        assert!(json.contains("Edited Name"));
        assert!(json.contains("tester.edited"));
        assert_eq!(fs::read(dest.join("pack.png")).expect("png"), b"new-png");
    }

    #[test]
    fn create_texture_pack_writes_metadata_and_rejects_conflict() {
        let root = unique_temp("root-create");
        let gd = unique_temp("gd-create");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let png_src = unique_temp("png").join("icon.png");
        fs::write(&png_src, b"\x89PNG\r\n\x1a\nfake").expect("png");

        let request = CreateTexturePackRequest {
            folder_name: "MyPack".to_string(),
            metadata: PackMetadata {
                textureldr: "1.5.0".to_string(),
                name: "My Pack".to_string(),
                id: "tester.my-pack".to_string(),
                version: "1.0.0".to_string(),
                author: "tester".to_string(),
            },
            pack_png_path: Some(png_src.to_string_lossy().into_owned()),
            source_dir: None,
        };

        let created = create_texture_pack(&request, &layout).expect("create");
        assert!(PathBuf::from(&created.pack_dir).join("pack.json").is_file());
        assert!(created.pack_png_path.is_some());

        let err = create_texture_pack(&request, &layout).expect_err("conflict");
        assert!(err.to_string().contains("already exists"));

        let read = read_pack_metadata(&created.pack_dir).expect("read");
        assert_eq!(read.metadata.unwrap().name, "My Pack");
        assert!(read.pack_png_path.is_some());
    }

    #[test]
    fn create_texture_pack_copies_source_dir_contents() {
        let root = unique_temp("root-create-src");
        let gd = unique_temp("gd-create-src");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let source = unique_temp("create-source");
        fs::create_dir_all(source.join("icons")).expect("icons");
        fs::write(source.join("sheet.png"), b"sheet").expect("sheet");
        fs::write(source.join("icons").join("player.png"), b"icon").expect("icon");
        fs::write(source.join("pack.png"), b"\x89PNG\r\n\x1a\nsrc").expect("pack png");

        let request = CreateTexturePackRequest {
            folder_name: "FromSource".to_string(),
            metadata: PackMetadata {
                textureldr: "1.5.0".to_string(),
                name: "From Source".to_string(),
                id: "tester.from-source".to_string(),
                version: "2.0.0".to_string(),
                author: "tester".to_string(),
            },
            pack_png_path: None,
            source_dir: Some(source.to_string_lossy().into_owned()),
        };

        let created = create_texture_pack(&request, &layout).expect("create");
        let pack = PathBuf::from(&created.pack_dir);
        assert!(pack.join("sheet.png").is_file());
        assert!(pack.join("icons").join("player.png").is_file());
        assert!(created.pack_png_path.is_some());
        let json = fs::read_to_string(pack.join("pack.json")).expect("json");
        assert!(json.contains("From Source"));
        assert!(json.contains("tester.from-source"));
    }

    #[test]
    fn discover_zip_extracts_and_cleanup_removes_temp() {
        let root = unique_temp("root-zip");
        let gd = unique_temp("gd-zip");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let pack_dir = unique_temp("zip-pack");
        write_pack_json(&pack_dir.join("ZipPack"), "Zip Pack", "tester.zip");
        fs::write(pack_dir.join("ZipPack").join("a.png"), b"x").expect("png");

        let zip_path = unique_temp("zip-file").join("pack.zip");
        {
            let file = File::create(&zip_path).expect("zip create");
            let mut zip = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            zip.add_directory("ZipPack/", options).expect("dir");
            zip.start_file("ZipPack/pack.json", options).expect("start");
            let json = fs::read(pack_dir.join("ZipPack").join("pack.json")).expect("read json");
            zip.write_all(&json).expect("write json");
            zip.start_file("ZipPack/a.png", options).expect("start png");
            zip.write_all(b"x").expect("write png");
            zip.finish().expect("finish");
        }

        let plan =
            discover_pack_install(&zip_path.to_string_lossy(), &layout).expect("discover zip");
        assert!(plan.is_zip);
        let temp = plan.temp_dir.clone().expect("temp");
        assert!(PathBuf::from(&temp).exists());
        assert_eq!(plan.units.len(), 1);
        assert_eq!(plan.units[0].kind, InstallUnitKind::Pack);

        cleanup_pack_install_temp(&temp, &layout).expect("cleanup");
        assert!(!PathBuf::from(&temp).exists());
    }

    #[test]
    fn rejects_destination_escape() {
        let root = unique_temp("root-escape");
        let gd = unique_temp("gd-escape");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);
        let outside = unique_temp("outside").join("evil");
        let err =
            ensure_destination_allowed(&outside, &layout.geode_config(), &layout.geode_mods())
                .expect_err("escape");
        assert!(
            err.to_string().contains("geode/config") || err.to_string().contains("destination")
        );
    }

    #[test]
    fn list_installed_packs_returns_fixture_packs_and_skips_reserved() {
        let root = unique_temp("root-list");
        let gd = unique_temp("gd-list");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let packs = layout.texture_loader_packs();
        write_pack_json(&packs.join("Alpha"), "Alpha Pack", "tester.alpha");
        fs::write(packs.join("Alpha").join("pack.png"), b"png").expect("png");
        write_pack_json(&packs.join("Beta"), "Beta Pack", "tester.beta");
        fs::create_dir_all(packs.join("Split")).expect("reserved");
        fs::write(packs.join("Split").join("pack.json"), "{}").expect("reserved json");

        let listed = list_installed_packs(&layout).expect("list");
        let names: Vec<_> = listed.iter().map(|p| p.folder_name.as_str()).collect();
        assert_eq!(names, vec!["Alpha", "Beta"]);
        assert!(listed.iter().any(|p| p.pack_png_path.is_some()));
        assert!(listed.iter().all(|p| p.id.starts_with("library:")));
    }

    #[test]
    fn update_installed_pack_metadata_round_trip_and_rejects_escape() {
        let root = unique_temp("root-update-meta");
        let gd = unique_temp("gd-update-meta");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let pack = layout.texture_loader_packs().join("Demo");
        write_pack_json(&pack, "Demo", "tester.demo");
        fs::write(pack.join("pack.png"), b"old").expect("old png");

        let new_png = unique_temp("new-png").join("icon.png");
        fs::write(&new_png, b"new").expect("new png");

        let updated = update_installed_pack_metadata(
            &pack.to_string_lossy(),
            &PackMetadata {
                textureldr: "1.5.0".to_string(),
                name: "Updated Demo".to_string(),
                id: "tester.updated".to_string(),
                version: "2.0.0".to_string(),
                author: "Editor".to_string(),
            },
            true,
            Some(new_png.to_string_lossy().as_ref()),
            &layout,
        )
        .expect("update");
        assert_eq!(updated.metadata.as_ref().unwrap().name, "Updated Demo");
        assert_eq!(fs::read(pack.join("pack.png")).expect("png"), b"new");

        let cleared = update_installed_pack_metadata(
            &pack.to_string_lossy(),
            &PackMetadata {
                textureldr: "1.5.0".to_string(),
                name: "Updated Demo".to_string(),
                id: "tester.updated".to_string(),
                version: "2.0.0".to_string(),
                author: "Editor".to_string(),
            },
            true,
            None,
            &layout,
        )
        .expect("clear png");
        assert!(cleared.pack_png_path.is_none());
        assert!(!pack.join("pack.png").exists());

        let outside = unique_temp("outside-pack");
        fs::create_dir_all(&outside).expect("outside");
        let err = update_installed_pack_metadata(
            &outside.to_string_lossy(),
            &PackMetadata {
                textureldr: "1.5.0".to_string(),
                name: "Evil".to_string(),
                id: "evil".to_string(),
                version: "1.0.0".to_string(),
                author: "x".to_string(),
            },
            false,
            None,
            &layout,
        )
        .expect_err("escape");
        assert!(
            err.to_string().contains("texture-loader")
                || err.to_string().contains("packs")
                || err.to_string().contains("pack must")
        );
    }

    #[test]
    fn run_pack_operation_rejects_path_escape() {
        let root = unique_temp("root-op-escape");
        let gd = unique_temp("gd-op-escape");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);
        let outside = unique_temp("outside-op");
        fs::create_dir_all(&outside).expect("outside");

        let err = run_pack_operation(
            &outside.to_string_lossy(),
            PackOperationKind::Splitter,
            &RunPackOperationOptions::default(),
            true,
            &layout,
            |_| {},
        )
        .expect_err("escape");
        assert!(
            err.to_string().contains("texture-loader")
                || err.to_string().contains("packs")
                || err.to_string().contains("pack must")
        );
    }

    #[test]
    fn delete_installed_pack_removes_folder_and_rejects_escape() {
        let root = unique_temp("root-delete");
        let gd = unique_temp("gd-delete");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let packs = layout.texture_loader_packs();
        let pack = packs.join("Delete Me");
        fs::create_dir_all(pack.join("icons")).expect("pack");
        fs::write(pack.join("pack.json"), r#"{"name":"Delete Me"}"#).expect("json");
        fs::write(pack.join("icons").join("a.png"), b"x").expect("png");

        delete_installed_pack(&pack.to_string_lossy(), &layout).expect("delete");
        assert!(!pack.exists());

        let outside = unique_temp("outside-delete");
        fs::create_dir_all(&outside).expect("outside");
        let err = delete_installed_pack(&outside.to_string_lossy(), &layout).expect_err("escape");
        assert!(
            err.to_string().contains("texture-loader")
                || err.to_string().contains("packs")
                || err.to_string().contains("pack must")
        );
    }

    #[test]
    fn discover_pack_without_pack_json_has_no_metadata() {
        let root = unique_temp("root-no-json");
        let gd = unique_temp("gd-no-json");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let source = unique_temp("pack-no-json-src");
        fs::create_dir_all(source.join("Bare")).expect("pack dir");
        fs::write(source.join("Bare").join("sheet.png"), b"a").expect("sheet");

        let plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        assert_eq!(plan.units.len(), 1);
        assert!(plan.units[0].metadata.is_none());
    }

    #[test]
    fn install_pack_without_pack_json_does_not_create_pack_json() {
        let root = unique_temp("root-install-no-json");
        let gd = unique_temp("gd-install-no-json");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let source = unique_temp("pack-install-no-json-src");
        fs::create_dir_all(source.join("Bare")).expect("pack dir");
        fs::write(source.join("Bare").join("sheet.png"), b"a").expect("sheet");

        let plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        let unit_ids = vec![plan.units[0].id.clone()];
        let dest = PathBuf::from(&plan.units[0].destination_path);

        install_pack_plan(
            &plan,
            &unit_ids,
            &layout,
            &InstallPackOptions::default(),
            |_| {},
        )
        .expect("install");

        assert!(dest.join("sheet.png").is_file());
        assert!(!dest.join("pack.json").exists());
    }

    #[test]
    fn install_pack_plan_rejects_invalid_pack_metadata() {
        let root = unique_temp("root-invalid-meta");
        let gd = unique_temp("gd-invalid-meta");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);

        let source = unique_temp("pack-invalid-meta-src");
        write_pack_json(&source.join("Demo"), "Demo", "tester.demo");
        let mut plan = discover_pack_install(&source.to_string_lossy(), &layout).expect("discover");
        plan.units[0].metadata = Some(PackMetadata {
            textureldr: "1.5.0".to_string(),
            name: String::new(),
            id: "tester.demo".to_string(),
            version: "1.0.0".to_string(),
            author: "tester".to_string(),
        });

        let err = install_pack_plan(
            &plan,
            &[plan.units[0].id.clone()],
            &layout,
            &InstallPackOptions::default(),
            |_| {},
        )
        .expect_err("invalid metadata");
        assert!(err.to_string().contains("invalid pack.json metadata"));
    }

    fn temp_child_count(layout: &GameFilesLayout) -> usize {
        let root = pack_install_temp_root(layout);
        if !root.exists() {
            return 0;
        }
        fs::read_dir(root).expect("temp root").count()
    }

    fn assert_no_file_named(start: &Path, name: &str) {
        let mut dir = start.to_path_buf();
        loop {
            let candidate = dir.join(name);
            assert!(
                !candidate.exists(),
                "found {name} at {}",
                candidate.display()
            );
            if !dir.pop() {
                break;
            }
        }
    }

    fn stored_zip_options() -> zip::write::SimpleFileOptions {
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)
    }

    #[test]
    fn extract_rejects_oversized_archive() {
        let _limits = ZipLimitOverride::set(ZipExtractLimits {
            max_uncompressed_bytes: 32 * 1024 * 1024,
            max_entries: MAX_ZIP_ENTRIES,
            max_compression_ratio: u64::MAX,
        });
        let root = unique_temp("root-zip-oversize");
        let gd = unique_temp("gd-zip-oversize");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);
        let zip_path = unique_temp("zip-oversize").join("bomb.zip");
        {
            let file = File::create(&zip_path).expect("zip");
            let mut zip = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            zip.start_file("zeros.bin", options).expect("start");
            let chunk = vec![0u8; 1024 * 1024];
            for _ in 0..64 {
                zip.write_all(&chunk).expect("zeros");
            }
            zip.finish().expect("finish");
        }

        let err =
            discover_pack_install(&zip_path.to_string_lossy(), &layout).expect_err("oversized zip");
        assert!(err.to_string().contains("uncompressed size limit"), "{err}");
        assert_eq!(temp_child_count(&layout), 0);
    }

    #[test]
    fn extract_rejects_too_many_entries() {
        let _limits = ZipLimitOverride::set(ZipExtractLimits {
            max_uncompressed_bytes: MAX_ZIP_UNCOMPRESSED_BYTES,
            max_entries: 2,
            max_compression_ratio: MAX_ZIP_COMPRESSION_RATIO,
        });
        let root = unique_temp("root-zip-count");
        let gd = unique_temp("gd-zip-count");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);
        let zip_path = unique_temp("zip-count").join("many.zip");
        {
            let file = File::create(&zip_path).expect("zip");
            let mut zip = zip::ZipWriter::new(file);
            let options = stored_zip_options();
            for name in ["a.txt", "b.txt", "c.txt"] {
                zip.start_file(name, options).expect("start");
                zip.write_all(b"x").expect("write");
            }
            zip.finish().expect("finish");
        }

        let err = discover_pack_install(&zip_path.to_string_lossy(), &layout)
            .expect_err("too many entries");
        assert!(err.to_string().contains("too many entries"), "{err}");
        assert_eq!(temp_child_count(&layout), 0);
    }

    #[test]
    fn extract_unpacks_every_entry_with_its_own_bytes() {
        let parent = unique_temp("zip-many");
        let dest = parent.join("dest");
        fs::create_dir_all(&dest).expect("dest");
        let zip_path = parent.join("many.zip");
        let bytes = |index: usize| -> Vec<u8> {
            (0..index * 977)
                .map(|i| ((i * 31 + index) % 251) as u8)
                .collect()
        };
        let name = |index: usize| format!("Pack/icons/level_{}/icon_{index}.png", index % 7);
        {
            let mut zip = zip::ZipWriter::new(File::create(&zip_path).expect("zip"));
            let deflated = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            zip.add_directory("Pack/empty/", deflated).expect("folder");
            for index in 0..150 {
                let options = if index % 2 == 0 {
                    deflated
                } else {
                    stored_zip_options()
                };
                zip.start_file(name(index), options).expect("start");
                zip.write_all(&bytes(index)).expect("write");
            }
            zip.finish().expect("finish");
        }

        extract_zip_to_dir(&zip_path, &dest).expect("extract");

        for index in 0..150 {
            assert_eq!(
                fs::read(dest.join(name(index))).expect("file"),
                bytes(index),
                "entry {index}"
            );
        }
        assert!(dest.join("Pack").join("empty").is_dir());
        let _ = fs::remove_dir_all(&parent);
    }

    #[test]
    fn colliding_entries_are_found_without_case() {
        let files = |names: &[&str]| -> Vec<(usize, PathBuf)> {
            names.iter().map(PathBuf::from).enumerate().collect()
        };
        assert!(!has_colliding_paths(&files(&[
            "a/x.png",
            "b/x.png",
            "a/x.plist"
        ])));
        assert!(has_colliding_paths(&files(&[
            "a/x.png", "b/x.png", "A/X.PNG"
        ])));
    }

    #[test]
    fn extract_budget_counts_all_entries_together() {
        let budget = ExtractBudget::new(10);
        assert!(budget.take(6));
        assert!(budget.take(4));
        assert!(!budget.take(1));
    }

    #[test]
    fn file_count_matches_the_preview_tree_below_and_above_the_entry_limit() {
        for files_per_folder in [3usize, 90, 500] {
            let root = unique_temp("tree-count");
            for folder in ["b", "a", "c/inner", "empty"] {
                fs::create_dir_all(root.join(folder)).expect("folder");
            }
            for folder in ["", "b", "a", "c/inner"] {
                for index in 0..files_per_folder {
                    fs::write(root.join(folder).join(format!("f{index}.png")), b"x").expect("file");
                }
                fs::write(root.join(folder).join("nested.zip"), b"x").expect("zip");
            }
            let (tree, expected) = build_tree_and_count(&root);
            assert_eq!(count_tree_files(&root), expected);
            assert_eq!(tree.children.expect("children")[0].name, "a");
            let _ = fs::remove_dir_all(&root);
        }
    }

    #[test]
    fn extract_never_writes_outside_dest() {
        let parent = unique_temp("zip-slip-parent");
        let dest = parent.join("dest");
        fs::create_dir_all(&dest).expect("dest");
        let zip_path = parent.join("slip.zip");
        {
            let file = File::create(&zip_path).expect("zip");
            let mut zip = zip::ZipWriter::new(file);
            let options = stored_zip_options();
            zip.start_file("ok.txt", options).expect("ok");
            zip.write_all(b"ok").expect("ok bytes");
            zip.start_file("../evil.txt", options).expect("dotdot");
            zip.write_all(b"nope").expect("dotdot bytes");
            zip.start_file("a/../../evil.txt", options).expect("nested");
            zip.write_all(b"nope").expect("nested bytes");
            zip.start_file("/abs.txt", options).expect("abs");
            zip.write_all(b"abs").expect("abs bytes");
            #[cfg(windows)]
            {
                zip.start_file("C:\\evil.txt", options).expect("drive");
                zip.write_all(b"nope").expect("drive bytes");
                zip.start_file("\\\\server\\share\\x", options)
                    .expect("unc");
                zip.write_all(b"nope").expect("unc bytes");
            }
            zip.finish().expect("finish");
        }

        let before: Vec<_> = fs::read_dir(&parent)
            .expect("parent")
            .map(|entry| entry.expect("entry").file_name())
            .collect();
        let result = extract_zip_to_dir(&zip_path, &dest);
        let after: Vec<_> = fs::read_dir(&parent)
            .expect("parent")
            .map(|entry| entry.expect("entry").file_name())
            .collect();
        assert_eq!(before, after, "extract created a sibling of dest");
        assert_no_file_named(&dest, "evil.txt");
        if let Err(err) = result {
            let message = err.to_string();
            assert!(
                message.contains("zip entry") || message.contains("path"),
                "{message}"
            );
        } else {
            assert!(dest.join("ok.txt").is_file());
        }
    }

    #[cfg(unix)]
    #[test]
    fn extract_symlink_entry_is_not_a_symlink() {
        let parent = unique_temp("zip-symlink-parent");
        let dest = parent.join("dest");
        fs::create_dir_all(&dest).expect("dest");
        let zip_path = parent.join("link.zip");
        {
            let file = File::create(&zip_path).expect("zip");
            let mut zip = zip::ZipWriter::new(file);
            // unix_permissions keeps only 0o777; add_symlink puts the symlink
            // type bit back so the entry really is a symlink in the archive.
            let options = stored_zip_options().unix_permissions(0o120777);
            zip.add_symlink("link.txt", "outside-target", options)
                .expect("symlink entry");
            zip.finish().expect("finish");
        }
        {
            let file = File::open(&zip_path).expect("reopen");
            let mut archive = zip::ZipArchive::new(file).expect("archive");
            let entry = archive.by_index(0).expect("entry");
            assert!(entry.is_symlink(), "fixture must be a symlink entry");
        }

        extract_zip_to_dir(&zip_path, &dest).expect("extract");
        let link = dest.join("link.txt");
        let meta = fs::symlink_metadata(&link).expect("metadata");
        assert!(!meta.file_type().is_symlink());
        assert!(meta.is_file());
        assert_eq!(fs::read(&link).expect("bytes"), b"outside-target");
    }

    #[test]
    fn discover_zip_failure_removes_temp() {
        let root = unique_temp("root-zip-fail");
        let gd = unique_temp("gd-zip-fail");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);
        let zip_path = unique_temp("zip-fail").join("bad.zip");
        {
            let file = File::create(&zip_path).expect("zip");
            let mut zip = zip::ZipWriter::new(file);
            let options = stored_zip_options();
            zip.start_file("a", options).expect("file");
            zip.write_all(b"file").expect("file bytes");
            zip.add_directory("a/b/", options).expect("dir");
            zip.finish().expect("finish");
        }

        let err = discover_pack_install(&zip_path.to_string_lossy(), &layout)
            .expect_err("file then directory");
        assert!(!err.to_string().is_empty());
        assert_eq!(temp_child_count(&layout), 0);
    }

    #[test]
    fn discover_truncated_zip_removes_temp() {
        let root = unique_temp("root-zip-trunc");
        let gd = unique_temp("gd-zip-trunc");
        make_gd_found(&gd);
        let layout = test_layout(&root, &gd);
        let zip_path = unique_temp("zip-trunc").join("cut.zip");
        {
            let file = File::create(&zip_path).expect("zip");
            let mut zip = zip::ZipWriter::new(file);
            let options = stored_zip_options();
            zip.start_file("ok.txt", options).expect("start");
            zip.write_all(b"hello zip").expect("write");
            zip.finish().expect("finish");
        }
        let bytes = fs::read(&zip_path).expect("read zip");
        assert!(bytes.len() > 4, "zip too small to truncate");
        fs::write(&zip_path, &bytes[..bytes.len() / 2]).expect("truncate");

        let err =
            discover_pack_install(&zip_path.to_string_lossy(), &layout).expect_err("truncated zip");
        assert!(!err.to_string().is_empty());
        assert_eq!(temp_child_count(&layout), 0);
    }
}
