use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use image::imageops::{self, FilterType};
use rayon::prelude::*;

use crate::core::contracts::{
    phase_defaults, GeodeButtonsOptions, MenuRecolorOptions, MergerOptions, OperationKind,
    OperationOptions, OperationPlan, PorterOptions, SplitterOptions,
};
use crate::core::convert_to_new_version::{
    execute_convert_to_new_version as run_convert_to_new_version, sheet_is_under_icons,
};
use crate::core::discovery::{discover_merge_source_dirs, FileListing, SheetCandidate};
use crate::core::errors::AppError;
use crate::core::game_files::{
    discover_sheet_pairs_with_game_plist_fallback, sheet_pairs_with_game_plist_fallback,
    sheet_uses_external_plist, GameFilesLayout,
};
use crate::core::geode_buttons::run_geode_buttons;
use crate::core::glow_maker::execute_glow_maker as run_glow_maker;
use crate::core::mass_fx::batch::execute_mass_fx;
use crate::core::image_alpha::clear_orthogonally_isolated_pixels;
use crate::core::menu_recolor::run_menu_recolor_shared;
use crate::core::merger::{direct_plist_files, merge_one_plist_file, merge_plist_from_memory};
use crate::core::plist::{
    count_frames_in_plist, frames_and_sprite_pixels, inspect_plist_frames, inspect_plists,
    PlistFrames,
};
use crate::core::porter::{
    downscale_sprites, flattened_bundle_output_dir, pair_port_sources, port_bitmap_fnt,
    port_rename_identifier, port_rename_identifier_force_low, port_rename_plist_and_sprites,
    port_source_tier_from_stem, porter_medium_and_low_linear_scales,
    porter_options_to_merger_options, porter_sheet_scale_factor, porter_stem_eligible,
    scale_plist_geometry, standalone_asset_port_scale, PortPlistRenameMode, PortSourceGraphicsTier,
};
use crate::core::randomizer::execute_randomizer;
use crate::core::report::{OperationProgress, OperationReport, ReportIssue, ReportLevel};
use crate::core::sheet_jobs::run_sheet_jobs;
use crate::core::sheet_output::save_sheet;
use crate::core::splitter::{split_sheet_candidate, split_sheet_candidate_memory};
use crate::core::upscaler::execute_upscaler;
use crate::core::work_windows::atlas_pixels;

fn progress_total_as_u32(total: usize) -> u32 {
    total.max(1).min(u32::MAX as usize) as u32
}

fn progress_done_as_u32(done: usize, total: usize) -> u32 {
    done.min(total.max(1)).min(u32::MAX as usize) as u32
}

fn operation_progress(
    gamesheet_name: String,
    sprites_done: usize,
    sprites_total: usize,
    plists_done: u32,
    plists_total: u32,
) -> OperationProgress {
    OperationProgress {
        gamesheet_name,
        sprites_completed: progress_done_as_u32(sprites_done, sprites_total),
        sprites_total: progress_total_as_u32(sprites_total),
        plists_completed: plists_done,
        plists_total,
    }
}

fn check_cancel(cancel: &AtomicBool) -> Result<(), AppError> {
    if cancel.load(Ordering::Relaxed) {
        return Err(AppError::Cancelled);
    }
    Ok(())
}

fn append_vanilla_plist_fallback_issues(
    input_dir: &Path,
    pairs: &[SheetCandidate],
    issues: &mut Vec<ReportIssue>,
) {
    for pair in pairs {
        if sheet_uses_external_plist(input_dir, pair) {
            issues.push(ReportIssue {
                level: ReportLevel::Info,
                message: format!("Using vanilla plist for {}", pair.stem),
                file: Some(pair.png_path.to_string_lossy().to_string()),
            });
        }
    }
}

pub fn execute_operation_plan<F>(
    plan: &OperationPlan,
    game_files: &GameFilesLayout,
    on_progress: F,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let on_progress = Arc::new(Mutex::new(on_progress));
    let input_dir = Path::new(&plan.input_dir);
    let output_dir = Path::new(&plan.output_dir);

    check_cancel(cancel.as_ref())?;

    #[cfg(target_os = "android")]
    if matches!(plan.kind, OperationKind::Upscaler) {
        return Err(AppError::InvalidOperation(
            "Upscaler is not available on Android",
        ));
    }
    #[cfg(target_os = "android")]
    if matches!(plan.kind, OperationKind::ConvertToNewVersion) {
        return Err(AppError::InvalidOperation(
            "Converter is not available on Android (Geometry Dash Resources are inaccessible)",
        ));
    }

    if !input_dir.exists() {
        return Err(AppError::InvalidPath("input directory does not exist"));
    }
    if !input_dir.is_dir() {
        return Err(AppError::InvalidPath("input path is not a directory"));
    }
    if !output_dir.exists() {
        fs::create_dir_all(output_dir)?;
    }

    let started_at = Instant::now();

    let report = match (&plan.kind, &plan.options) {
        (OperationKind::Splitter, OperationOptions::Splitter(options)) => execute_splitter(
            plan,
            input_dir,
            output_dir,
            started_at,
            options,
            game_files,
            &on_progress,
            cancel,
        )?,
        (OperationKind::PorterSplitter, OperationOptions::PorterSplitter(opts)) => {
            execute_porter_splitter(
                plan,
                input_dir,
                output_dir,
                started_at,
                opts,
                game_files,
                &on_progress,
                cancel,
            )?
        }
        (OperationKind::Merger, OperationOptions::Merger(options)) => execute_merger(
            plan,
            input_dir,
            output_dir,
            started_at,
            options,
            &on_progress,
            cancel,
        )?,
        (OperationKind::ConvertToNewVersion, OperationOptions::ConvertToNewVersion(options)) => {
            run_convert_to_new_version(
                plan,
                input_dir,
                output_dir,
                started_at,
                options,
                game_files,
                &on_progress,
                cancel,
            )?
        }
        (OperationKind::GlowMaker, OperationOptions::GlowMaker(options)) => run_glow_maker(
            plan,
            input_dir,
            output_dir,
            started_at,
            options,
            game_files,
            &on_progress,
            cancel,
        )?,
        (OperationKind::MassFx, OperationOptions::MassFx(options)) => execute_mass_fx(
            plan,
            started_at,
            options,
            game_files,
            &on_progress,
            cancel,
        )?,
        (OperationKind::Randomizer, OperationOptions::Randomizer(options)) => execute_randomizer(
            plan,
            input_dir,
            output_dir,
            started_at,
            options,
            game_files,
            &on_progress,
            cancel,
        )?,
        (OperationKind::GeodeButtons, OperationOptions::GeodeButtons(options)) => {
            execute_geode_buttons(
                plan,
                input_dir,
                output_dir,
                started_at,
                options,
                game_files,
                &on_progress,
                cancel,
            )?
        }
        (OperationKind::Upscaler, OperationOptions::Upscaler(options)) => execute_upscaler(
            plan,
            input_dir,
            output_dir,
            started_at,
            options,
            game_files,
            &on_progress,
            cancel,
        )?,
        (OperationKind::MenuRecolor, OperationOptions::MenuRecolor(options)) => {
            execute_menu_recolor(
                input_dir,
                output_dir,
                started_at,
                options,
                &on_progress,
                cancel,
            )?
        }
        _ => {
            return Err(AppError::InvalidOperation(
                "executor currently supports splitter, porter, merger, convert to new version, glow maker, randomizer, geode buttons, upscaler, and menu recolor",
            ));
        }
    };

    Ok(report)
}

fn execute_menu_recolor<F>(
    input_dir: &Path,
    output_dir: &Path,
    started_at: Instant,
    options: &MenuRecolorOptions,
    on_progress: &Arc<Mutex<F>>,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    check_cancel(cancel.as_ref())?;
    run_menu_recolor_shared(
        input_dir,
        output_dir,
        options,
        started_at,
        on_progress,
        cancel,
    )
}

fn execute_geode_buttons<F>(
    _plan: &OperationPlan,
    input_dir: &Path,
    output_dir: &Path,
    started_at: Instant,
    options: &GeodeButtonsOptions,
    game_files: &GameFilesLayout,
    on_progress: &Arc<Mutex<F>>,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    check_cancel(cancel.as_ref())?;

    let mut candidates = discover_sheet_pairs_with_game_plist_fallback(input_dir, game_files)?;
    let stem_filter = options.sheet_stem.trim().to_ascii_lowercase();
    if !stem_filter.is_empty() {
        candidates.retain(|c| c.stem.to_ascii_lowercase() == stem_filter);
    }

    if candidates.is_empty() {
        return Ok(OperationReport {
            operation: "geodeButtons".to_string(),
            files_seen: 0,
            files_processed: 0,
            output_dir: output_dir.to_string_lossy().to_string(),
            elapsed_ms: started_at.elapsed().as_millis(),
            issues: vec![ReportIssue {
                level: ReportLevel::Warning,
                message: "No matching sheets found for Geode Sprites.".to_string(),
                file: None,
            }],
            ..Default::default()
        });
    }

    let mut combined_issues: Vec<ReportIssue> = Vec::new();
    append_vanilla_plist_fallback_issues(input_dir, &candidates, &mut combined_issues);
    let mut processed_total = 0usize;
    let mut out_label = output_dir.to_string_lossy().to_string();

    // Sequential: most users run this for a single BlankSheet.
    for candidate in candidates {
        check_cancel(cancel.as_ref())?;
        let mut progress = on_progress.lock().unwrap();
        let report = run_geode_buttons(
            "geodeButtons",
            &candidate,
            output_dir,
            options,
            &mut *progress,
            Arc::clone(&cancel),
        )?;
        processed_total = processed_total.saturating_add(report.files_processed);
        out_label = report.output_dir.clone();
        combined_issues.extend(report.issues);
    }

    Ok(OperationReport {
        operation: "geodeButtons".to_string(),
        files_seen: 1,
        files_processed: processed_total,
        output_dir: out_label,
        elapsed_ms: started_at.elapsed().as_millis(),
        issues: combined_issues,
        ..Default::default()
    })
}

fn execute_splitter<F>(
    plan: &OperationPlan,
    input_dir: &Path,
    output_dir: &Path,
    started_at: Instant,
    options: &SplitterOptions,
    game_files: &GameFilesLayout,
    on_progress: &Arc<Mutex<F>>,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let split_dir = output_dir.join("Split");
    fs::create_dir_all(&split_dir)?;

    check_cancel(cancel.as_ref())?;
    let mut sheet_pairs = discover_sheet_pairs_with_game_plist_fallback(input_dir, game_files)?;
    if options.skip_icons {
        sheet_pairs.retain(|pair| !sheet_is_under_icons(&pair.relative_dir));
    }
    let mut issues: Vec<ReportIssue> = Vec::new();
    append_vanilla_plist_fallback_issues(input_dir, &sheet_pairs, &mut issues);

    let discovered = sheet_pairs.len();
    let mut runnable = Vec::with_capacity(discovered);
    let mut total_sprites = 0usize;
    let frames = inspect_plists(
        sheet_pairs.iter().map(|pair| pair.plist_path.as_path()),
        cancel.as_ref(),
        inspect_plist_frames,
    )?;
    for (pair, frames) in sheet_pairs.into_iter().zip(frames) {
        match frames {
            PlistFrames::Absent => {
                issues.push(ReportIssue {
                    level: ReportLevel::Warning,
                    message: "Skipped plist with no frames section.".to_string(),
                    file: Some(pair.plist_path.display().to_string()),
                });
            }
            PlistFrames::Present(count) => {
                total_sprites = total_sprites.saturating_add(count);
                runnable.push(pair);
            }
        }
    }

    on_progress.lock().unwrap()(operation_progress(String::new(), 0, total_sprites, 0, 0));

    let completed = AtomicUsize::new(0);
    let sheet_results = run_sheet_jobs(
        weigh_sheets(runnable),
        options.sheet_concurrency,
        cancel.as_ref(),
        |pair| -> Result<(usize, Vec<ReportIssue>), AppError> {
            let pair_output = split_dir.join(&pair.relative_dir).join(&pair.stem);
            fs::create_dir_all(&pair_output)?;
            let split_result = split_sheet_candidate(&pair, &pair_output, options, || {
                let n = completed.fetch_add(1, Ordering::Relaxed) + 1;
                on_progress.lock().unwrap()(operation_progress(
                    pair.stem.clone(),
                    n,
                    total_sprites,
                    0,
                    0,
                ));
            })?;
            Ok((split_result.files_processed, split_result.issues))
        },
    )?;

    let mut processed = 0_usize;
    for entry in sheet_results {
        let (count, mut local_issues) = entry?;
        processed += count;
        issues.append(&mut local_issues);
    }

    if discovered == 0 {
        issues.push(ReportIssue {
            level: ReportLevel::Warning,
            message: "No plist/png sheet pairs discovered from generic matching rules.".to_string(),
            file: None,
        });
    }

    Ok(OperationReport {
        operation: format!("{:?}", plan.kind),
        files_seen: discovered,
        files_processed: processed,
        output_dir: split_dir.to_string_lossy().to_string(),
        elapsed_ms: started_at.elapsed().as_millis(),
        issues,
        ..Default::default()
    })
}

/// Adds the size of each decoded sheet, for [`run_sheet_jobs`].
fn weigh_sheets(sheets: Vec<SheetCandidate>) -> Vec<(u64, SheetCandidate)> {
    sheets
        .into_par_iter()
        .map(|sheet| (atlas_pixels(&sheet.png_path), sheet))
        .collect()
}

/// Output basename (no extension) for a plist-less png, using the same stem rename rules as packed sheets.
fn standalone_png_output_stem(source_stem: &str, porter_opts: &PorterOptions) -> Option<String> {
    let out = if porter_opts.low_port {
        port_rename_identifier_force_low(source_stem)
    } else {
        port_rename_identifier(source_stem, port_source_tier_from_stem(source_stem))
    };
    if out.trim().is_empty() {
        None
    } else {
        Some(out)
    }
}

/// Resize + rename standalone `.png` (no plist) like classic Porter, under `Ported/`.
fn save_standalone_png_to_ported(
    png_path: &Path,
    input_dir: &Path,
    porter_dir: &Path,
    destination_stem: &str,
    scale: f32,
) -> Result<(), AppError> {
    let relative_file = png_path
        .strip_prefix(input_dir)
        .map_err(|_| AppError::InvalidOperation("failed to compute relative png path"))?;
    let relative_dir = relative_file
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let source_stem = png_path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
    let relative_sheet: PathBuf = if relative_dir.as_os_str().is_empty() {
        PathBuf::from(source_stem)
    } else {
        relative_dir.join(source_stem)
    };
    let dest_dir = flattened_bundle_output_dir(porter_dir, &relative_sheet);
    fs::create_dir_all(&dest_dir)?;
    let dest_png = dest_dir.join(format!("{destination_stem}.png"));

    let img = image::open(png_path)
        .map_err(|e| AppError::IoError(e.to_string()))?
        .into_rgba8();
    let (w, h) = img.dimensions();
    let out = if (scale - 1.0).abs() < 1e-6 {
        img
    } else {
        let nw = ((w as f32) * scale).round().max(1.0) as u32;
        let nh = ((h as f32) * scale).round().max(1.0) as u32;
        if nw == w && nh == h {
            img
        } else {
            imageops::resize(&img, nw, nh, FilterType::Triangle)
        }
    };
    let cleaned = clear_orthogonally_isolated_pixels(&out);
    crate::core::image_io::save_rgba_png_fast(&dest_png, &cleaned)?;
    Ok(())
}

/// File name for progress and issues.
fn display_name(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .map(str::to_string)
        .unwrap_or_else(|| path.to_string_lossy().to_string())
}

struct PorterSheetWorkOutcome {
    sheets_written: usize,
    issues: Vec<ReportIssue>,
}

/// One plist/png gamesheet through split → (optional dual) merge → save. Invoked in parallel
/// with other gamesheets; `plists_done_atomic` counts finished gamesheets across the pool.
fn porter_process_one_sheet_candidate<F>(
    pair: &SheetCandidate,
    porter_dir: &Path,
    splitter_opts: &SplitterOptions,
    merger_opts: &MergerOptions,
    porter_opts: &PorterOptions,
    total_units: usize,
    completed: &Arc<AtomicUsize>,
    plists_done_atomic: &Arc<AtomicU32>,
    plists_total: u32,
    on_progress: &Arc<Mutex<F>>,
) -> Result<PorterSheetWorkOutcome, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let mut issues: Vec<ReportIssue> = Vec::new();
    let stem = pair.stem.clone();
    let (sheet_w, sheet_h) =
        image::image_dimensions(&pair.png_path).map_err(|e| AppError::IoError(e.to_string()))?;

    let completed_ref = Arc::clone(completed);
    let on_progress_ref = Arc::clone(on_progress);
    let plists_ref = Arc::clone(plists_done_atomic);
    let mut split = split_sheet_candidate_memory(pair, splitter_opts, || {
        let n = completed_ref.fetch_add(1, Ordering::Relaxed) + 1;
        on_progress_ref.lock().unwrap()(operation_progress(
            stem.clone(),
            n,
            total_units,
            plists_ref.load(Ordering::Relaxed),
            plists_total,
        ));
    })?;
    issues.extend(split.issues);
    if split.files_processed == 0 {
        issues.push(ReportIssue {
            level: ReportLevel::Warning,
            message: "No sprites extracted from sheet; skipping merge.".to_string(),
            file: Some(format!("{stem}.plist")),
        });
        let plist_done_now = plists_done_atomic.fetch_add(1, Ordering::Relaxed) + 1;
        on_progress.lock().unwrap()(operation_progress(
            stem.clone(),
            completed.load(Ordering::Relaxed),
            total_units,
            plist_done_now,
            plists_total,
        ));
        return Ok(PorterSheetWorkOutcome {
            sheets_written: 0,
            issues,
        });
    }

    let tier = port_source_tier_from_stem(&pair.stem);
    let relative_sheet: PathBuf = if pair.relative_dir.as_os_str().is_empty() {
        PathBuf::from(&pair.stem)
    } else {
        pair.relative_dir.join(&pair.stem)
    };
    let pair_destination = flattened_bundle_output_dir(porter_dir, &relative_sheet);

    if let Some((scale_medium, scale_low)) =
        porter_medium_and_low_linear_scales(sheet_w, sheet_h, tier, porter_opts)
    {
        let stem_medium = match tier {
            PortSourceGraphicsTier::Uhd => {
                port_rename_identifier(&pair.stem, PortSourceGraphicsTier::Uhd)
            }
            PortSourceGraphicsTier::Hd => pair.stem.clone(),
            PortSourceGraphicsTier::Low => pair.stem.clone(),
        };
        let stem_low = port_rename_identifier_force_low(&pair.stem);
        if stem_medium.trim().is_empty() || stem_low.trim().is_empty() {
            issues.push(ReportIssue {
                level: ReportLevel::Warning,
                message: "Port rename produced an empty stem; skipping save.".to_string(),
                file: Some(format!("{}.plist", pair.stem)),
            });
            let plist_done_now = plists_done_atomic.fetch_add(1, Ordering::Relaxed) + 1;
            on_progress.lock().unwrap()(operation_progress(
                stem.clone(),
                completed.load(Ordering::Relaxed),
                total_units,
                plist_done_now,
                plists_total,
            ));
            return Ok(PorterSheetWorkOutcome {
                sheets_written: 0,
                issues,
            });
        }

        let rename_medium = match tier {
            PortSourceGraphicsTier::Uhd => PortPlistRenameMode::MediumFromUhd,
            PortSourceGraphicsTier::Hd => PortPlistRenameMode::MediumFromHd,
            PortSourceGraphicsTier::Low => PortPlistRenameMode::TierFromStem,
        };

        {
            // One full-resolution clone for the medium pass. Drop it, and the
            // medium atlas, before the low pass mutates the original sprites.
            let mut plist_medium = split.plist_root.clone();
            let mut sprites_medium = split.sprites.clone();
            downscale_sprites(&mut sprites_medium, scale_medium);
            scale_plist_geometry(&mut plist_medium, scale_medium)?;
            port_rename_plist_and_sprites(
                &mut plist_medium,
                &mut sprites_medium,
                &pair.stem,
                rename_medium,
            )?;

            let completed_ref = Arc::clone(completed);
            let on_progress_ref = Arc::clone(on_progress);
            let plists_ref = Arc::clone(plists_done_atomic);
            let label_medium = stem_medium.clone();
            let (atlas_medium, _pw, _ph, _merged_count, merge_issues_medium) =
                merge_plist_from_memory(
                    &mut plist_medium,
                    &mut sprites_medium,
                    stem_medium.as_str(),
                    merger_opts,
                    &mut |_label| {
                        let n = completed_ref.fetch_add(1, Ordering::Relaxed) + 1;
                        on_progress_ref.lock().unwrap()(operation_progress(
                            format!("{label_medium} (pack)"),
                            n,
                            total_units,
                            plists_ref.load(Ordering::Relaxed),
                            plists_total,
                        ));
                    },
                )?;
            issues.extend(merge_issues_medium);
            save_sheet(
                &pair_destination,
                stem_medium.as_str(),
                &plist_medium,
                &atlas_medium,
            )?;
        }

        let mut plist_low = split.plist_root.clone();
        downscale_sprites(&mut split.sprites, scale_low);
        scale_plist_geometry(&mut plist_low, scale_low)?;
        port_rename_plist_and_sprites(
            &mut plist_low,
            &mut split.sprites,
            &pair.stem,
            PortPlistRenameMode::ForceLow,
        )?;

        let completed_ref = Arc::clone(completed);
        let on_progress_ref = Arc::clone(on_progress);
        let plists_ref = Arc::clone(plists_done_atomic);
        let label_low = stem_low.clone();
        let (atlas_low, _pw2, _ph2, _merged_count2, merge_issues_low) = merge_plist_from_memory(
            &mut plist_low,
            &mut split.sprites,
            stem_low.as_str(),
            merger_opts,
            &mut |_label| {
                let n = completed_ref.fetch_add(1, Ordering::Relaxed) + 1;
                on_progress_ref.lock().unwrap()(operation_progress(
                    format!("{label_low} (pack)"),
                    n,
                    total_units,
                    plists_ref.load(Ordering::Relaxed),
                    plists_total,
                ));
            },
        )?;
        issues.extend(merge_issues_low);
        save_sheet(&pair_destination, stem_low.as_str(), &plist_low, &atlas_low)?;
        let plist_done_now = plists_done_atomic.fetch_add(1, Ordering::Relaxed) + 1;
        on_progress.lock().unwrap()(operation_progress(
            stem.clone(),
            completed.load(Ordering::Relaxed),
            total_units,
            plist_done_now,
            plists_total,
        ));
        Ok(PorterSheetWorkOutcome {
            sheets_written: 2,
            issues,
        })
    } else {
        let scale = porter_sheet_scale_factor(sheet_w, sheet_h, porter_opts);
        downscale_sprites(&mut split.sprites, scale);
        scale_plist_geometry(&mut split.plist_root, scale)?;

        let rename_mode = if porter_opts.low_port {
            PortPlistRenameMode::ForceLow
        } else {
            PortPlistRenameMode::TierFromStem
        };
        port_rename_plist_and_sprites(
            &mut split.plist_root,
            &mut split.sprites,
            &pair.stem,
            rename_mode,
        )?;

        let output_stem = if porter_opts.low_port {
            port_rename_identifier_force_low(&pair.stem)
        } else {
            port_rename_identifier(&pair.stem, port_source_tier_from_stem(&pair.stem))
        };
        if output_stem.trim().is_empty() {
            issues.push(ReportIssue {
                level: ReportLevel::Warning,
                message: "Port rename produced an empty stem; skipping save.".to_string(),
                file: Some(format!("{}.plist", pair.stem)),
            });
            let plist_done_now = plists_done_atomic.fetch_add(1, Ordering::Relaxed) + 1;
            on_progress.lock().unwrap()(operation_progress(
                stem.clone(),
                completed.load(Ordering::Relaxed),
                total_units,
                plist_done_now,
                plists_total,
            ));
            return Ok(PorterSheetWorkOutcome {
                sheets_written: 0,
                issues,
            });
        }

        let completed_ref = Arc::clone(completed);
        let on_progress_ref = Arc::clone(on_progress);
        let plists_ref = Arc::clone(plists_done_atomic);
        let label_stem = output_stem.clone();
        let (atlas, _pw, _ph, _merged_count, merge_issues) = merge_plist_from_memory(
            &mut split.plist_root,
            &mut split.sprites,
            label_stem.as_str(),
            merger_opts,
            &mut |_label| {
                let n = completed_ref.fetch_add(1, Ordering::Relaxed) + 1;
                on_progress_ref.lock().unwrap()(operation_progress(
                    format!("{label_stem} (pack)"),
                    n,
                    total_units,
                    plists_ref.load(Ordering::Relaxed),
                    plists_total,
                ));
            },
        )?;
        issues.extend(merge_issues);

        save_sheet(
            &pair_destination,
            output_stem.as_str(),
            &split.plist_root,
            &atlas,
        )?;
        let plist_done_now = plists_done_atomic.fetch_add(1, Ordering::Relaxed) + 1;
        on_progress.lock().unwrap()(operation_progress(
            stem.clone(),
            completed.load(Ordering::Relaxed),
            total_units,
            plist_done_now,
            plists_total,
        ));
        Ok(PorterSheetWorkOutcome {
            sheets_written: 1,
            issues,
        })
    }
}

fn porter_process_one_standalone_png<F>(
    png_path: &Path,
    input_dir: &Path,
    porter_dir: &Path,
    porter_opts: &PorterOptions,
    total_units: usize,
    completed: &Arc<AtomicUsize>,
    gamesheets_done: u32,
    plists_total: u32,
    on_progress: &Arc<Mutex<F>>,
) -> Result<(usize, Vec<ReportIssue>), AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let mut issues: Vec<ReportIssue> = Vec::new();
    let source_stem = png_path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
    let out_stem = standalone_png_output_stem(source_stem, porter_opts);
    let Some(out_stem) = out_stem else {
        issues.push(ReportIssue {
            level: ReportLevel::Warning,
            message: "Port rename produced an empty stem; skipping standalone png.".to_string(),
            file: Some(png_path.to_string_lossy().to_string()),
        });
        return Ok((0, issues));
    };
    let (w, h) = image::image_dimensions(png_path).map_err(|e| AppError::IoError(e.to_string()))?;
    let Some(scale) = standalone_asset_port_scale(w, h, source_stem, porter_opts) else {
        issues.push(ReportIssue {
            level: ReportLevel::Warning,
            message: "Could not compute port scale for standalone png; skipping.".to_string(),
            file: Some(png_path.to_string_lossy().to_string()),
        });
        return Ok((0, issues));
    };
    let label = png_path
        .file_name()
        .and_then(|n| n.to_str())
        .map(str::to_string)
        .unwrap_or_else(|| png_path.to_string_lossy().to_string());
    save_standalone_png_to_ported(png_path, input_dir, porter_dir, &out_stem, scale)?;
    let n = completed.fetch_add(1, Ordering::Relaxed) + 1;
    on_progress.lock().unwrap()(operation_progress(
        label,
        n,
        total_units,
        gamesheets_done,
        plists_total,
    ));
    Ok((1, issues))
}

pub fn execute_porter_splitter<F>(
    plan: &OperationPlan,
    input_dir: &Path,
    output_dir: &Path,
    started_at: Instant,
    porter_opts: &PorterOptions,
    game_files: &GameFilesLayout,
    on_progress: &Arc<Mutex<F>>,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let porter_dir = output_dir.join("Ported");
    fs::create_dir_all(&porter_dir)?;

    let splitter_opts = phase_defaults().splitter;
    let merger_opts = porter_options_to_merger_options(porter_opts);

    check_cancel(cancel.as_ref())?;
    let input = FileListing::walk(input_dir)?;
    let sheet_pairs: Vec<SheetCandidate> =
        sheet_pairs_with_game_plist_fallback(&input, game_files, Path::new(""))?
            .into_iter()
            .filter(|p| porter_stem_eligible(&p.stem))
            .collect();
    let paired_pngs: HashSet<PathBuf> = sheet_pairs.iter().map(|p| p.png_path.clone()).collect();
    let standalone_pngs = input.standalone_pngs(&paired_pngs);
    let standalone_fnts = input.standalone_fnts();
    let plists_total = sheet_pairs.len() as u32;
    let mut total_units = 0usize;
    struct SheetJob {
        pair: SheetCandidate,
        pixels: u64,
        progress_units: usize,
    }
    let mut sheet_jobs: Vec<SheetJob> = Vec::with_capacity(sheet_pairs.len());
    let frame_counts = inspect_plists(
        sheet_pairs.iter().map(|pair| pair.plist_path.as_path()),
        cancel.as_ref(),
        count_frames_in_plist,
    )?;
    for (pair, n) in sheet_pairs.iter().zip(frame_counts) {
        check_cancel(cancel.as_ref())?;
        let (sheet_w, sheet_h) = image::image_dimensions(&pair.png_path)
            .map_err(|e| AppError::IoError(e.to_string()))?;
        let tier = port_source_tier_from_stem(&pair.stem);
        let merge_passes =
            if porter_medium_and_low_linear_scales(sheet_w, sheet_h, tier, porter_opts).is_some() {
                2
            } else {
                1
            };
        let progress_units = n.saturating_mul(1 + merge_passes);
        total_units = total_units.saturating_add(progress_units);
        sheet_jobs.push(SheetJob {
            pair: pair.clone(),
            pixels: u64::from(sheet_w) * u64::from(sheet_h),
            progress_units,
        });
    }
    total_units = total_units.saturating_add(standalone_pngs.len());
    total_units = total_units.saturating_add(standalone_fnts.len());
    let completed = Arc::new(AtomicUsize::new(0));

    on_progress.lock().unwrap()(operation_progress(
        String::new(),
        0,
        total_units,
        0,
        plists_total,
    ));

    let mut issues: Vec<ReportIssue> = Vec::new();
    append_vanilla_plist_fallback_issues(input_dir, &sheet_pairs, &mut issues);
    let mut sheets_written = 0_usize;
    let mut standalone_written = 0_usize;
    let mut fnts_written = 0_usize;
    let plists_done_atomic = Arc::new(AtomicU32::new(0));

    check_cancel(cancel.as_ref())?;
    let sheet_sources = pair_port_sources(sheet_jobs, porter_opts.low_port, |job| {
        (job.pair.relative_dir.clone(), job.pair.stem.clone())
    });
    let sheet_results = run_sheet_jobs(
        sheet_sources
            .into_iter()
            .map(|source| (source.item.pixels, source))
            .collect(),
        porter_opts.sheet_concurrency,
        cancel.as_ref(),
        |source| {
            let port = |job: &SheetJob| {
                let result = porter_process_one_sheet_candidate(
                    &job.pair,
                    &porter_dir,
                    &splitter_opts,
                    &merger_opts,
                    porter_opts,
                    total_units,
                    &completed,
                    &plists_done_atomic,
                    plists_total,
                    on_progress,
                );
                (format!("{}.plist", job.pair.stem), result)
            };
            let mut results = vec![port(&source.item)];
            let Some(same_output) = source.same_output else {
                return results;
            };
            match &results[0].1 {
                Ok(outcome) if outcome.sheets_written > 0 => {
                    // The files of this sheet are written already; count it like before.
                    let sheets_written = outcome.sheets_written;
                    let units = same_output.progress_units;
                    let n = completed.fetch_add(units, Ordering::Relaxed) + units;
                    let plists_done = plists_done_atomic.fetch_add(1, Ordering::Relaxed) + 1;
                    on_progress.lock().unwrap()(operation_progress(
                        same_output.pair.stem.clone(),
                        n,
                        total_units,
                        plists_done,
                        plists_total,
                    ));
                    let outcome = PorterSheetWorkOutcome {
                        sheets_written,
                        issues: Vec::new(),
                    };
                    results.push((format!("{}.plist", same_output.pair.stem), Ok(outcome)));
                }
                _ => results.push(port(&same_output)),
            }
            results
        },
    )?;

    for (sheet_label, entry) in sheet_results.into_iter().flatten() {
        let outcome = match entry {
            Ok(v) => v,
            Err(e) => {
                issues.push(ReportIssue {
                    level: ReportLevel::Warning,
                    message: format!("porter sheet failed; continuing with remaining files: {e}"),
                    file: Some(sheet_label),
                });
                continue;
            }
        };
        sheets_written = sheets_written.saturating_add(outcome.sheets_written);
        issues.extend(outcome.issues);
    }

    let gamesheets_done = plists_done_atomic.load(Ordering::Relaxed);
    check_cancel(cancel.as_ref())?;
    let standalone_sources = pair_port_sources(
        standalone_pngs.iter().collect(),
        porter_opts.low_port,
        |path| {
            let folder = path.parent().map(Path::to_path_buf).unwrap_or_default();
            let stem = path
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned());
            (folder, stem.unwrap_or_default())
        },
    );
    let standalone_results = run_sheet_jobs(
        standalone_sources
            .into_par_iter()
            .map(|source| (atlas_pixels(source.item), source))
            .collect(),
        porter_opts.sheet_concurrency,
        cancel.as_ref(),
        |source| {
            let port = |png_path: &Path| {
                let result = porter_process_one_standalone_png(
                    png_path,
                    input_dir,
                    &porter_dir,
                    porter_opts,
                    total_units,
                    &completed,
                    gamesheets_done,
                    plists_total,
                    on_progress,
                );
                (display_name(png_path), result)
            };
            let mut results = vec![port(source.item)];
            let Some(same_output) = source.same_output else {
                return results;
            };
            match &results[0].1 {
                Ok((written, _)) if *written > 0 => {
                    // This file is written already; count it like before.
                    let written = *written;
                    let label = display_name(same_output);
                    let n = completed.fetch_add(1, Ordering::Relaxed) + 1;
                    on_progress.lock().unwrap()(operation_progress(
                        label.clone(),
                        n,
                        total_units,
                        gamesheets_done,
                        plists_total,
                    ));
                    results.push((label, Ok((written, Vec::new()))));
                }
                _ => results.push(port(same_output)),
            }
            results
        },
    )?;

    for (label, entry) in standalone_results.into_iter().flatten() {
        let (written, mut local_issues) = match entry {
            Ok(v) => v,
            Err(e) => {
                issues.push(ReportIssue {
                    level: ReportLevel::Warning,
                    message: format!("porter standalone png failed; continuing: {e}"),
                    file: Some(label),
                });
                continue;
            }
        };
        standalone_written = standalone_written.saturating_add(written);
        issues.append(&mut local_issues);
    }

    check_cancel(cancel.as_ref())?;
    let fnt_results = run_sheet_jobs(
        standalone_fnts
            .iter()
            .map(|fnt_path| (0, fnt_path))
            .collect(),
        porter_opts.sheet_concurrency,
        cancel.as_ref(),
        |fnt_path| {
            let ported = port_bitmap_fnt(fnt_path, input_dir, &porter_dir, porter_opts);
            let n = completed.fetch_add(1, Ordering::Relaxed) + 1;
            on_progress.lock().unwrap()(operation_progress(
                display_name(fnt_path),
                n,
                total_units,
                gamesheets_done,
                plists_total,
            ));
            ported
        },
    )?;
    // Written in name order: two fonts can name the same output (`X-hd.fnt`, then `X-uhd.fnt`).
    for (fnt_path, ported) in standalone_fnts.iter().zip(fnt_results) {
        let written = ported.and_then(|(path, text)| {
            fs::write(path, text).map_err(|e| AppError::IoError(e.to_string()))
        });
        match written {
            Ok(()) => fnts_written += 1,
            Err(e) => issues.push(ReportIssue {
                level: ReportLevel::Warning,
                message: format!("Failed to port .fnt: {e}"),
                file: Some(fnt_path.to_string_lossy().to_string()),
            }),
        }
    }

    if sheet_pairs.is_empty() && standalone_pngs.is_empty() && standalone_fnts.is_empty() {
        issues.push(ReportIssue {
            level: ReportLevel::Warning,
            message: "No eligible plist/png pairs, standalone .png, or .fnt files (-hd / -uhd) for porter."
                .to_string(),
            file: None,
        });
    }

    Ok(OperationReport {
        operation: format!("{:?}", plan.kind),
        files_seen: sheet_pairs.len() + standalone_pngs.len() + standalone_fnts.len(),
        files_processed: sheets_written + standalone_written + fnts_written,
        output_dir: porter_dir.to_string_lossy().to_string(),
        elapsed_ms: started_at.elapsed().as_millis(),
        issues,
        ..Default::default()
    })
}

fn execute_merger<F>(
    plan: &OperationPlan,
    input_dir: &Path,
    output_dir: &Path,
    started_at: Instant,
    options: &MergerOptions,
    on_progress: &Arc<Mutex<F>>,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    let merged_dir = output_dir.join("Merged");
    fs::create_dir_all(&merged_dir)?;

    check_cancel(cancel.as_ref())?;
    let source_dirs = discover_merge_source_dirs(input_dir)?;
    struct MergeJob<'a> {
        source: &'a Path,
        destination: PathBuf,
        plist: PathBuf,
    }
    let mut jobs: Vec<MergeJob> = Vec::new();
    for source in &source_dirs {
        check_cancel(cancel.as_ref())?;
        let relative_dir = source
            .strip_prefix(input_dir)
            .map_err(|_| AppError::InvalidOperation("failed to compute merger relative dir"))?;
        let destination = flattened_bundle_output_dir(&merged_dir, relative_dir);
        jobs.extend(
            direct_plist_files(source)?
                .into_iter()
                .map(|plist| MergeJob {
                    source,
                    destination: destination.clone(),
                    plist,
                }),
        );
    }
    let frames_and_pixels = inspect_plists(
        jobs.iter().map(|job| job.plist.as_path()),
        cancel.as_ref(),
        frames_and_sprite_pixels,
    )?;
    let total_sprites = frames_and_pixels.iter().map(|(frames, _)| frames).sum();
    on_progress.lock().unwrap()(operation_progress(String::new(), 0, total_sprites, 0, 0));

    let completed = AtomicUsize::new(0);
    let merge_results = run_sheet_jobs(
        frames_and_pixels
            .iter()
            .map(|(_, pixels)| *pixels)
            .zip(jobs)
            .collect(),
        options.sheet_concurrency,
        cancel.as_ref(),
        |job| {
            let mut emit = |gamesheet_name: String| {
                let n = completed.fetch_add(1, Ordering::Relaxed) + 1;
                on_progress.lock().unwrap()(operation_progress(
                    gamesheet_name,
                    n,
                    total_sprites,
                    0,
                    0,
                ));
            };
            merge_one_plist_file(job.source, &job.destination, &job.plist, options, &mut emit)
                .unwrap_or_else(|e| {
                    let issue = ReportIssue {
                        level: ReportLevel::Error,
                        message: e.to_string(),
                        file: Some(job.plist.to_string_lossy().to_string()),
                    };
                    (0, vec![issue])
                })
        },
    )?;

    let mut issues: Vec<ReportIssue> = Vec::new();
    let mut processed = 0_usize;
    for (count, mut local_issues) in merge_results {
        processed += count;
        issues.append(&mut local_issues);
    }

    if source_dirs.is_empty() {
        issues.push(ReportIssue {
            level: ReportLevel::Warning,
            message: "No merger source directories with plist files were discovered.".to_string(),
            file: None,
        });
    }

    Ok(OperationReport {
        operation: format!("{:?}", plan.kind),
        files_seen: processed,
        files_processed: processed,
        output_dir: merged_dir.to_string_lossy().to_string(),
        elapsed_ms: started_at.elapsed().as_millis(),
        issues,
        ..Default::default()
    })
}

#[cfg(test)]
mod splitter_frames_tests {
    use super::*;
    use crate::core::game_files::GameFilesLayout;
    use image::{Rgba, RgbaImage};
    use plist::{Dictionary, Value};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("tm-splitter-{label}-{nanos}"));
        fs::create_dir_all(&dir).expect("temp");
        dir
    }

    fn layout_without_geometry_dash(root: &Path) -> GameFilesLayout {
        GameFilesLayout {
            root: root.to_path_buf(),
            geometry_dash_dir: root.join("missing-gd"),
            resources: root.join("Resources"),
            geode_resources: root.join("geode").join("resources"),
            geode_unzipped: root.join("geode").join("unzipped"),
            current_split: root.join("split-cache"),
            legacy: root.join("legacy"),
        }
    }

    fn write_frame_sheet(dir: &Path, stem: &str, frame: &str) {
        RgbaImage::from_pixel(4, 4, Rgba([20, 180, 40, 255]))
            .save(dir.join(format!("{stem}.png")))
            .expect("png");
        let mut frame_dict = Dictionary::new();
        frame_dict.insert(
            "textureRect".to_string(),
            Value::String("{{0,0},{4,4}}".to_string()),
        );
        frame_dict.insert("spriteSize".to_string(), Value::String("{4,4}".to_string()));
        frame_dict.insert(
            "spriteOffset".to_string(),
            Value::String("{0,0}".to_string()),
        );
        frame_dict.insert("textureRotated".to_string(), Value::Boolean(false));
        let mut frames = Dictionary::new();
        frames.insert(frame.to_string(), Value::Dictionary(frame_dict));
        let mut metadata = Dictionary::new();
        metadata.insert("format".to_string(), Value::Integer(3.into()));
        let mut root = Dictionary::new();
        root.insert("frames".to_string(), Value::Dictionary(frames));
        root.insert("metadata".to_string(), Value::Dictionary(metadata));
        Value::Dictionary(root)
            .to_file_xml(dir.join(format!("{stem}.plist")))
            .expect("plist");
    }

    #[test]
    fn frames_less_plist_is_skipped_and_the_other_sheet_splits() {
        let root = temp_dir("root");
        let input = root.join("in");
        let output = root.join("out");
        fs::create_dir_all(&input).expect("input");
        fs::create_dir_all(&output).expect("output");
        write_frame_sheet(&input, "GJ_GameSheet03", "square_01.png");
        let mut particle = Dictionary::new();
        particle.insert("maxParticles".to_string(), Value::Integer(12.into()));
        particle.insert(
            "textureFileName".to_string(),
            Value::String("particle.png".to_string()),
        );
        Value::Dictionary(particle)
            .to_file_xml(input.join("particle.plist"))
            .expect("particle");
        RgbaImage::from_pixel(2, 2, Rgba([1, 2, 3, 255]))
            .save(input.join("particle.png"))
            .expect("particle png");

        let plan = OperationPlan {
            kind: OperationKind::Splitter,
            input_dir: input.to_string_lossy().into_owned(),
            output_dir: output.to_string_lossy().into_owned(),
            options: OperationOptions::Splitter(SplitterOptions {
                sheet_concurrency: 2,
                skip_icons: false,
            }),
        };
        let report = execute_operation_plan(
            &plan,
            &layout_without_geometry_dash(&root),
            |_| {},
            Arc::new(AtomicBool::new(false)),
        )
        .expect("splitter");
        assert_eq!(report.files_seen, 2, "{report:?}");
        assert_eq!(report.files_processed, 1, "{report:?}");
        assert!(output
            .join("Split")
            .join("GJ_GameSheet03")
            .join("square_01.png")
            .is_file());
        assert!(
            report.issues.iter().any(|issue| {
                issue.level == ReportLevel::Warning
                    && issue.message.contains("no frames section")
                    && issue
                        .file
                        .as_deref()
                        .is_some_and(|file| file.contains("particle.plist"))
            }),
            "{:?}",
            report.issues
        );
        let _ = fs::remove_dir_all(&root);
    }

    /// `X-uhd` and `X-hd` both port to the medium and low `X`. The larger source is kept, and the
    /// `-hd` file still fills in when the `-uhd` file is broken.
    #[test]
    fn low_port_keeps_the_uhd_output_and_falls_back_to_the_hd_file() {
        let root = temp_dir("porter-same-output");
        let input = root.join("in");
        fs::create_dir_all(&input).expect("input");
        let red = Rgba([200, 10, 10, 255]);
        let blue = Rgba([10, 10, 200, 255]);
        let save = |name: &str, color| {
            RgbaImage::from_pixel(8, 8, color)
                .save(input.join(name))
                .expect("png");
        };
        save("Both-uhd.png", red);
        save("Both-hd.png", blue);
        fs::write(input.join("Broken-uhd.png"), b"not a png").expect("broken");
        save("Broken-hd.png", blue);
        write_frame_sheet(&input, "Sheet-uhd", "a.png");
        write_frame_sheet(&input, "Sheet-hd", "a.png");

        let plan = OperationPlan {
            kind: OperationKind::PorterSplitter,
            input_dir: input.to_string_lossy().into_owned(),
            output_dir: root.join("out").to_string_lossy().into_owned(),
            options: OperationOptions::PorterSplitter(PorterOptions {
                low_port: true,
                dimensions: None,
                sheet_concurrency: 4,
            }),
        };
        let progress = Arc::new(Mutex::new(Vec::new()));
        let seen = progress.clone();
        let report = execute_operation_plan(
            &plan,
            &layout_without_geometry_dash(&root),
            move |update| {
                seen.lock()
                    .unwrap()
                    .push((update.sprites_completed, update.sprites_total))
            },
            Arc::new(AtomicBool::new(false)),
        )
        .expect("porter");

        let ported = root.join("out").join("Ported");
        let first_pixel = |name: &str| {
            *image::open(ported.join(name))
                .expect("ported png")
                .to_rgba8()
                .get_pixel(0, 0)
        };
        assert_eq!(first_pixel("Both.png"), red);
        assert_eq!(first_pixel("Broken.png"), blue);
        for name in ["Sheet-hd.plist", "Sheet-hd.png", "Sheet.plist", "Sheet.png"] {
            assert!(ported.join(name).is_file(), "{name}");
        }
        // Every source counts, as it did when each one was processed.
        assert_eq!(report.files_seen, 6, "{report:?}");
        assert_eq!(report.files_processed, 7, "{report:?}");
        assert_eq!(report.issues.len(), 1, "{:?}", report.issues);
        assert_eq!(report.issues[0].file.as_deref(), Some("Broken-uhd.png"));
        let progress = progress.lock().unwrap();
        let (completed, total) = *progress.iter().max().expect("progress");
        // Only the broken file is missing.
        assert_eq!(completed + 1, total);
        let _ = fs::remove_dir_all(&root);
    }
}
