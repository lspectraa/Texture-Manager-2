//! The Mass FX run: every icon sheet of a pack is split, styled frame by frame and packed again.
//!
//! The pack that is read is never written to. The styled sheets go to `icons/MassFX` in the
//! output folder, like Glow Maker's go to `icons/GeneratedGlow`, each in the folder it has below
//! the pack's `icons`.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use rayon::prelude::*;

use super::pixel_art::style_sheet_sprites;
use super::render::style_is_identity;
use super::style::MassFxOptions;
use super::MASS_FX_OUTPUT_DIR;
use crate::core::contracts::{phase_defaults, MergerOptions, OperationPlan, SplitterOptions};
use crate::core::discovery::SheetCandidate;
use crate::core::errors::AppError;
use crate::core::game_files::{
    discover_sheet_pairs_with_game_plist_fallback_in, sheet_uses_external_plist, GameFilesLayout,
};
use crate::core::merger::merge_plist_from_memory;
use crate::core::plist::{count_frames_in_plist, inspect_plists};
use crate::core::porter::{port_source_tier_from_stem, PortSourceGraphicsTier};
use crate::core::report::{OperationProgress, OperationReport, ReportIssue, ReportLevel};
use crate::core::sheet_jobs::run_sheet_jobs;
use crate::core::sheet_output::save_sheet;
use crate::core::splitter::split_sheet_candidate_memory;
use crate::core::work_windows::atlas_pixels;

fn is_named_icons(dir: &Path) -> bool {
    dir.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.eq_ignore_ascii_case("icons"))
}

/// The `icons` folder a run reads: the input itself when it is one, its `icons` folder otherwise.
pub fn icons_dir_of(input_dir: &Path) -> Result<PathBuf, AppError> {
    let icons_dir = if is_named_icons(input_dir) {
        input_dir.to_path_buf()
    } else {
        input_dir.join("icons")
    };
    if !icons_dir.is_dir() {
        return Err(AppError::InvalidPath(
            "mass fx expects the input to be `icons` or contain an `icons` folder",
        ));
    }
    Ok(icons_dir)
}

/// The folder a run writes its sheets to.
pub fn styled_dir_of(output_dir: &Path) -> PathBuf {
    if is_named_icons(output_dir) {
        output_dir.join(MASS_FX_OUTPUT_DIR)
    } else {
        output_dir.join("icons").join(MASS_FX_OUTPUT_DIR)
    }
}

/// The folder below `styled_dir` the sheet of `pair` is written to: the one it lies in below the
/// pack's `icons`, so that two sheets of one name in different folders stay two sheets.
///
/// A folder that is not made of plain names would leave `styled_dir`; such a sheet is written
/// to `styled_dir` itself.
fn sheet_output_dir(styled_dir: &Path, pair: &SheetCandidate) -> PathBuf {
    let below = &pair.relative_dir;
    let plain = below
        .components()
        .all(|part| matches!(part, Component::Normal(_)));
    if plain && !below.as_os_str().is_empty() {
        styled_dir.join(below)
    } else {
        styled_dir.to_path_buf()
    }
}

/// The share of the style's pixel values a sheet uses: all of them on a UHD sheet, half on an HD
/// sheet, a quarter on a low sheet.
pub fn pixel_scale_for_stem(options: &MassFxOptions, stem: &str) -> f32 {
    if !options.scale_with_quality {
        return 1.0;
    }
    match port_source_tier_from_stem(stem) {
        PortSourceGraphicsTier::Uhd => 1.0,
        PortSourceGraphicsTier::Hd => 0.5,
        PortSourceGraphicsTier::Low => 0.25,
    }
}

/// True for a frame a run leaves as it is.
pub fn skips_frame(options: &MassFxOptions, frame_name: &str) -> bool {
    options.skip_glow_frames && frame_name.to_ascii_lowercase().contains("_glow_")
}

fn progress_total_as_u32(total: usize) -> u32 {
    total.max(1).min(u32::MAX as usize) as u32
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
        sprites_completed: sprites_done
            .min(sprites_total.max(1))
            .min(u32::MAX as usize) as u32,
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

#[derive(Default)]
struct SheetOutcome {
    sheets_written: usize,
    frames_styled: usize,
    frames_skipped: usize,
    pixel_art: bool,
    issues: Vec<ReportIssue>,
}

/// What every sheet of a run shares.
struct Run<'a, F> {
    options: &'a MassFxOptions,
    splitter: SplitterOptions,
    merger: MergerOptions,
    styled_dir: &'a Path,
    total_units: usize,
    units_done: AtomicUsize,
    plists_done: AtomicU32,
    plists_total: u32,
    on_progress: &'a Arc<Mutex<F>>,
    cancel: &'a AtomicBool,
}

impl<F> Run<'_, F>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    fn report(&self, label: String) {
        self.on_progress.lock().unwrap()(operation_progress(
            label,
            self.units_done.load(Ordering::Relaxed),
            self.total_units,
            self.plists_done.load(Ordering::Relaxed),
            self.plists_total,
        ));
    }

    fn unit_done(&self, label: String) {
        self.units_done.fetch_add(1, Ordering::Relaxed);
        self.report(label);
    }

    fn sheet_done(&self, label: String) {
        self.plists_done.fetch_add(1, Ordering::Relaxed);
        self.report(label);
    }

    fn process_sheet(&self, pair: &SheetCandidate) -> Result<SheetOutcome, AppError> {
        check_cancel(self.cancel)?;
        let stem = pair.stem.clone();
        let mut outcome = SheetOutcome::default();
        let mut split =
            split_sheet_candidate_memory(pair, &self.splitter, || self.unit_done(stem.clone()))?;
        outcome.issues.append(&mut split.issues);
        if split.files_processed == 0 {
            outcome.issues.push(ReportIssue {
                level: ReportLevel::Warning,
                message: "No sprites extracted from icons sheet; skipping Mass FX.".to_string(),
                file: Some(format!("{stem}.plist")),
            });
            self.sheet_done(stem);
            return Ok(outcome);
        }

        check_cancel(self.cancel)?;
        let options = self.options;
        outcome.frames_skipped = split
            .sprites
            .keys()
            .filter(|name| skips_frame(options, name))
            .count();
        let (pixel_art, styled) = style_sheet_sprites(
            &mut split.sprites,
            &options.style,
            pixel_scale_for_stem(options, &stem),
            options.pixel_art,
            |name| skips_frame(options, name),
        );
        outcome.frames_styled = styled;
        outcome.pixel_art = pixel_art.is_pixel_art();

        check_cancel(self.cancel)?;
        let (atlas, _width, _height, _count, merge_issues) = merge_plist_from_memory(
            &mut split.plist_root,
            &mut split.sprites,
            stem.as_str(),
            &self.merger,
            &mut |label| self.unit_done(label),
        )?;
        outcome.issues.extend(merge_issues);
        save_sheet(
            &sheet_output_dir(self.styled_dir, pair),
            stem.as_str(),
            &split.plist_root,
            &atlas,
        )?;
        outcome.sheets_written = 1;
        self.sheet_done(stem);
        Ok(outcome)
    }
}

pub fn execute_mass_fx<F>(
    plan: &OperationPlan,
    started_at: Instant,
    options: &MassFxOptions,
    game_files: &GameFilesLayout,
    on_progress: &Arc<Mutex<F>>,
    cancel: Arc<AtomicBool>,
) -> Result<OperationReport, AppError>
where
    F: FnMut(OperationProgress) + Send + 'static,
{
    if style_is_identity(&options.style) {
        return Err(AppError::InvalidOperation(
            "mass fx has no effect switched on",
        ));
    }
    let icons_dir = icons_dir_of(Path::new(&plan.input_dir))?;
    let styled_dir = styled_dir_of(Path::new(&plan.output_dir));
    fs::create_dir_all(&styled_dir)?;

    check_cancel(cancel.as_ref())?;
    let sheet_pairs =
        discover_sheet_pairs_with_game_plist_fallback_in(&icons_dir, game_files, Path::new("icons"))?;
    let plists_total = sheet_pairs.len() as u32;
    // Every frame is counted twice: once when it is cut out, once when it is packed.
    let total_units = inspect_plists(
        sheet_pairs.iter().map(|pair| pair.plist_path.as_path()),
        cancel.as_ref(),
        count_frames_in_plist,
    )?
    .into_iter()
    .map(|frames| frames * 2)
    .sum();

    let run = Run {
        options,
        splitter: phase_defaults().splitter,
        merger: MergerOptions {
            include_outside_plist_files: false,
            dimensions: None,
            sheet_concurrency: 1,
        },
        styled_dir: &styled_dir,
        total_units,
        units_done: AtomicUsize::new(0),
        plists_done: AtomicU32::new(0),
        plists_total,
        on_progress,
        cancel: cancel.as_ref(),
    };
    run.report(String::new());

    let mut issues: Vec<ReportIssue> = Vec::new();
    for pair in &sheet_pairs {
        if sheet_uses_external_plist(&icons_dir, pair) {
            issues.push(ReportIssue {
                level: ReportLevel::Info,
                message: format!("Using vanilla plist for {}", pair.stem),
                file: Some(pair.png_path.to_string_lossy().to_string()),
            });
        }
    }

    let jobs: Vec<(u64, &SheetCandidate)> = sheet_pairs
        .par_iter()
        .map(|pair| (atlas_pixels(&pair.png_path), pair))
        .collect();
    check_cancel(cancel.as_ref())?;
    let results = run_sheet_jobs(
        jobs,
        phase_defaults().merger.sheet_concurrency,
        cancel.as_ref(),
        |pair| run.process_sheet(pair),
    )?;

    let mut sheets_written = 0usize;
    let mut frames_styled = 0usize;
    let mut frames_skipped = 0usize;
    let mut pixel_art_sheets = 0usize;
    for entry in results {
        let outcome = entry?;
        sheets_written += outcome.sheets_written;
        frames_styled += outcome.frames_styled;
        frames_skipped += outcome.frames_skipped;
        pixel_art_sheets += usize::from(outcome.pixel_art && outcome.sheets_written > 0);
        issues.extend(outcome.issues);
    }

    if sheet_pairs.is_empty() {
        issues.push(ReportIssue {
            level: ReportLevel::Warning,
            message: "No plist/png icon sheet pairs discovered under `icons`.".to_string(),
            file: None,
        });
    } else {
        issues.push(ReportIssue {
            level: ReportLevel::Info,
            message: format!(
                "Mass FX styled {frames_styled} frames in {sheets_written} sheets; \
                 {frames_skipped} glow frames left as they were; \
                 {pixel_art_sheets} sheets drawn as pixel art."
            ),
            file: None,
        });
    }

    Ok(OperationReport {
        operation: format!("{:?}", plan.kind),
        files_seen: sheet_pairs.len(),
        files_processed: sheets_written,
        output_dir: styled_dir.to_string_lossy().to_string(),
        elapsed_ms: started_at.elapsed().as_millis(),
        issues,
        ..Default::default()
    })
}
