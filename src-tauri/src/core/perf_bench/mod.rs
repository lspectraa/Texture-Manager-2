//! Performance benchmarks for the Rust side of the app. See `docs/processes/performance-benchmarks.md`.
//!
//! They live inside the crate because `core` is private. Both tests are `#[ignore]`d and do
//! nothing useful without the environment that `scripts/perf/run-rust-bench.mjs` sets:
//!
//! - `TM_PERF_DIR`: folder for the generated fixtures and all output.
//! - `TM_GAME_FILES_DIR` / `TM_GEOMETRY_DASH_DIR`: must point inside `TM_PERF_DIR`, so a run can
//!   never touch a real install or the real app data.
//! - `TM_PERF_CASE`: one case name. The runner starts a new process per case, which gives cold
//!   in-process caches and a clean peak-memory reading.
//! - `TM_PERF_DIGEST_LIST` (optional): file that gets one `digest name` line per output file.
//!
//! Cases call only entry points the UI reaches, so the same file runs before and after an
//! optimization. Every case also prints a digest of what it produced (decoded pixels, plist and
//! JSON bytes). Equal digests mean the faster code still writes the same result.

mod fixtures;
mod mass_fx;
mod packs;

use std::collections::BTreeMap;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;

use base64::{prelude::BASE64_STANDARD, Engine as _};
use rayon::prelude::*;
use sha2::{Digest, Sha256};

use crate::core::color::{BandDelta, BandId, ColorRecipe};
use crate::core::contracts::{
    ConvertToNewVersionOptions, GeodeButtonsOptions, GeodeButtonsTemplates, GeodeButtonsVariant,
    GeodeButtonsVariantRule, GlowMakerOptions, HsvDelta, MenuRecolorOptions, MenuRecolorRuleSet,
    MergerOptions, OperationKind, OperationOptions, OperationPlan, PorterOptions,
    RandomizerOptions, SplitterOptions,
};
use crate::core::errors::AppError;
use crate::core::executor::execute_operation_plan;
use crate::core::game_files::{
    bootstrap_game_files, build_game_files_layout, discover_sheet_pairs_with_game_plist_fallback,
    GameFilesLayout,
};
use crate::core::glow_preview::{
    generate_icon_glow_data_url, glow_maker_preview_data_url, random_uhd_icon_preview_data_url,
};
use crate::core::icon_editor::{
    icon_editor_extract_frames, icon_editor_rotate_frame, icon_editor_sheet_info,
};
use crate::core::menu_recolor::{
    discover_menu_sprites, ensure_menu_recolor_default_input, menu_recolor_thumbs,
};
use crate::core::mobile_fs::export_directory_as_zip;
use crate::core::pack_installer::{
    cleanup_pack_install_temp, delete_installed_pack, discover_pack_install, install_pack_plan,
    list_installed_packs, InstallPackOptions,
};
use crate::core::particle_sprites::particle_editor_sheet_frame_data_url;
use crate::core::plist::count_frames_in_plist;
use crate::core::report::OperationReport;
use crate::core::settings::{app_background_png_data_url, load_settings, settings_view};
use crate::core::sprite_index::try_index_sheet_pairs;
use crate::core::texture_loader_applied::read_texture_loader_applied;

use fixtures::{sorted_files, Fixtures};

const FIXTURE_STAMP: &str = "fixtures-v1";
const SHEET_CONCURRENCY: u32 = 5;

struct Case {
    name: &'static str,
    section: &'static str,
    workload: &'static str,
    /// Timed runs in one process. `1` for cases that need cold in-process caches.
    iterations: usize,
    run: fn(&Context, &mut Recorder),
}

struct Context {
    fixtures: Fixtures,
    layout: GameFilesLayout,
    /// Scratch output, emptied before every process.
    work: PathBuf,
}

impl Context {
    /// An empty output folder, made outside the timed region.
    fn fresh_dir(&self, name: &str) -> PathBuf {
        let dir = self.work.join(name);
        if dir.exists() {
            fs::remove_dir_all(&dir).expect("clear output");
        }
        fs::create_dir_all(&dir).expect("output dir");
        dir
    }
}

struct Recorder {
    iterations: usize,
    samples_ms: Vec<f64>,
    baseline_rss_kb: u64,
    peak_rss_kb: u64,
    digest: String,
    /// Other numbers of a case, by name: bytes that cross the IPC boundary, counts.
    notes: BTreeMap<&'static str, Vec<f64>>,
}

impl Recorder {
    fn new(iterations: usize) -> Self {
        Self {
            iterations,
            samples_ms: Vec::new(),
            baseline_rss_kb: 0,
            peak_rss_kb: 0,
            digest: String::new(),
            notes: BTreeMap::new(),
        }
    }

    /// Records one value of a number the case reports beside its time. The runner prints the
    /// median of all values under one name.
    fn note(&mut self, name: &'static str, value: f64) {
        self.notes.entry(name).or_default().push(value);
    }

    /// One JSON line that the runner script collects.
    fn print(&self, name: &str, section: &str, workload: &str) {
        let growth_kb = self.peak_rss_kb.saturating_sub(self.baseline_rss_kb);
        println!(
            "PERF_RESULT {}",
            serde_json::json!({
                "name": name,
                "section": section,
                "workload": workload,
                "samplesMs": self.samples_ms,
                "peakRssMb": self.peak_rss_kb as f64 / 1024.0,
                "peakGrowthMb": growth_kb as f64 / 1024.0,
                "digest": self.digest,
                "notes": self.notes,
            })
        );
    }

    fn time<T>(&mut self, work: impl FnOnce() -> T) -> T {
        let before = status_kb("VmRSS:");
        reset_peak_rss();
        let started = Instant::now();
        let out = work();
        self.samples_ms
            .push(started.elapsed().as_secs_f64() * 1_000.0);
        let peak = status_kb("VmHWM:");
        if peak > self.peak_rss_kb {
            self.peak_rss_kb = peak;
            self.baseline_rss_kb = before;
        }
        out
    }
}

fn status_kb(field: &str) -> u64 {
    fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|text| {
            text.lines()
                .find(|line| line.starts_with(field))
                .and_then(|line| line.split_whitespace().nth(1))
                .and_then(|value| value.parse().ok())
        })
        .unwrap_or(0)
}

/// Linux resets `VmHWM` to the current size when `5` is written here.
fn reset_peak_rss() {
    let _ = fs::write("/proc/self/clear_refs", "5");
}

fn hex(hasher: Sha256) -> String {
    hasher.finalize()[..8]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn digest_text(text: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(text.as_bytes());
    hex(hasher)
}

/// Pixels, not PNG bytes: a different but equally lossless encoder setting keeps the digest.
fn digest_pixels(hasher: &mut Sha256, image: &image::RgbaImage) {
    hasher.update(image.width().to_le_bytes());
    hasher.update(image.height().to_le_bytes());
    hasher.update(image.as_raw());
}

fn digest_data_urls<'a>(urls: impl IntoIterator<Item = &'a str>) -> String {
    let mut hasher = Sha256::new();
    for url in urls {
        let (_, encoded) = url.split_once(',').expect("data url");
        let bytes = BASE64_STANDARD.decode(encoded).expect("base64");
        let image = image::load_from_memory(&bytes).expect("png").to_rgba8();
        digest_pixels(&mut hasher, &image);
    }
    hex(hasher)
}

fn digest_tree(root: &Path) -> String {
    let files = sorted_files(root);
    let parts: Vec<String> = files
        .par_iter()
        .map(|file| {
            let mut hasher = Sha256::new();
            let name = file.strip_prefix(root).expect("under root");
            hasher.update(name.to_string_lossy().as_bytes());
            let bytes = fs::read(file).expect("file");
            match image::load_from_memory_with_format(&bytes, image::ImageFormat::Png) {
                Ok(image) => digest_pixels(&mut hasher, &image.to_rgba8()),
                Err(_) => hasher.update(&bytes),
            }
            hex(hasher)
        })
        .collect();
    if let Some(list) = std::env::var_os("TM_PERF_DIGEST_LIST") {
        let mut lines = String::new();
        for (file, digest) in files.iter().zip(&parts) {
            let name = file.strip_prefix(root).expect("under root");
            lines += &format!("{digest} {}\n", name.display());
        }
        let mut out = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(list)
            .expect("digest list");
        out.write_all(lines.as_bytes()).expect("write digest list");
    }
    digest_text(&parts.concat())
}

fn to_json<T: serde::Serialize>(value: &T) -> String {
    serde_json::to_string(value).expect("json")
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn run_tool(ctx: &Context, input: &Path, output: &Path, options: OperationOptions) {
    try_tool(ctx, input, output, options).expect("tool run");
}

fn try_tool(
    ctx: &Context,
    input: &Path,
    output: &Path,
    options: OperationOptions,
) -> Result<OperationReport, AppError> {
    let kind = match &options {
        OperationOptions::Splitter(_) => OperationKind::Splitter,
        OperationOptions::PorterSplitter(_) => OperationKind::PorterSplitter,
        OperationOptions::Merger(_) => OperationKind::Merger,
        OperationOptions::ConvertToNewVersion(_) => OperationKind::ConvertToNewVersion,
        OperationOptions::Randomizer(_) => OperationKind::Randomizer,
        OperationOptions::GlowMaker(_) => OperationKind::GlowMaker,
        OperationOptions::GeodeButtons(_) => OperationKind::GeodeButtons,
        OperationOptions::Upscaler(_) => OperationKind::Upscaler,
        OperationOptions::MenuRecolor(_) => OperationKind::MenuRecolor,
        OperationOptions::MassFx(_) => OperationKind::MassFx,
    };
    let plan = OperationPlan {
        kind,
        input_dir: text(input),
        output_dir: text(output),
        options,
    };
    execute_operation_plan(&plan, &ctx.layout, |_| {}, Arc::new(AtomicBool::new(false)))
}

/// Times one tool on a fresh output folder per run and digests the last output.
fn time_tool(
    ctx: &Context,
    rec: &mut Recorder,
    input: &Path,
    options: impl Fn() -> OperationOptions,
) {
    for _ in 0..rec.iterations {
        let out = ctx.fresh_dir("out");
        rec.time(|| run_tool(ctx, input, &out, options()));
        rec.digest = digest_tree(&out);
    }
}

fn splitter_options() -> OperationOptions {
    OperationOptions::Splitter(SplitterOptions {
        sheet_concurrency: SHEET_CONCURRENCY,
        skip_icons: false,
    })
}

fn glow_options(thickness: u32) -> GlowMakerOptions {
    GlowMakerOptions {
        thickness,
        tolerance: 6,
        dimensions: None,
        rainbow_glow: false,
        composite_layers: true,
    }
}

fn recolor_recipe() -> ColorRecipe {
    let delta = |hue_deg, sat_delta, val_delta| BandDelta {
        hue_deg,
        sat_delta,
        val_delta,
        radius_deg: 0.0,
        radius_low_deg: 0.0,
        radius_high_deg: 0.0,
    };
    let mut recipe = ColorRecipe::identity();
    recipe.bands.insert(BandId::Green, delta(120.0, 0.1, 0.0));
    recipe.bands.insert(BandId::Blue, delta(-60.0, 0.0, 0.1));
    recipe.bands.insert(BandId::Red, delta(30.0, -0.2, 0.0));
    recipe
}

fn geode_options(template: &Path) -> GeodeButtonsOptions {
    let families = ["primary", "secondary", "darkAqua", "gray", "error"];
    let mut family_templates = BTreeMap::new();
    for base in ["circle", "cross", "category", "leaderboard"] {
        for variant in families {
            family_templates.insert(format!("{base}:{variant}"), text(template));
        }
    }
    let rule = |variant, hue_deg| GeodeButtonsVariantRule {
        variant,
        hsv: HsvDelta {
            hue_deg,
            sat_delta: 0.1,
            val_delta: -0.05,
        },
    };
    GeodeButtonsOptions {
        sheet_stem: "BlankSheet-uhd".to_string(),
        templates: GeodeButtonsTemplates {
            family_templates,
            tab_selected: None,
            tab_unselected: None,
            tab_unselected_dark: None,
        },
        variant_rules: vec![
            rule(GeodeButtonsVariant::Primary, 40.0),
            rule(GeodeButtonsVariant::Secondary, 80.0),
            rule(GeodeButtonsVariant::Error, -30.0),
            rule(GeodeButtonsVariant::Gray, 10.0),
        ],
        family_variant_rules: None,
        sheet_concurrency: 1,
    }
}

fn geode_target_groups(ctx: &Context) -> Vec<crate::core::geode_buttons::GeodeButtonsTargetGroup> {
    crate::core::geode_buttons::geode_buttons_target_index(
        &ctx.fixtures.geode_loader().join("BlankSheet-uhd.plist"),
        &ctx.layout,
        false,
    )
    .expect("geode targets")
}

/// Sheet frame ids of one large sheet, as the Menu Recolor grid asks for them.
fn thumb_ids(ctx: &Context, stem: Option<&str>) -> Vec<String> {
    discover_menu_sprites(&ctx.fixtures.pack())
        .expect("sprites")
        .into_iter()
        .filter(|sprite| sprite.sheet_stem.as_deref() == stem)
        .map(|sprite| sprite.id)
        .take(160)
        .collect()
}

fn icon_glow(ctx: &Context, rec: &mut Recorder, thickness: u32) {
    let source = random_free_icon(ctx);
    for _ in 0..rec.iterations {
        let url = rec.time(|| {
            generate_icon_glow_data_url(&source, thickness, Some("#ff8800")).expect("glow")
        });
        rec.digest = digest_data_urls([url.as_str()]);
    }
}

/// The first frame of a fixed icon, as the Icon Editor sends it.
fn random_free_icon(ctx: &Context) -> String {
    icon_editor_extract_frames(&ctx.fixtures.icon_plist())
        .expect("frames")
        .into_iter()
        .map(|frame| frame.png_data_url)
        .next()
        .expect("icon frame")
}

fn glow_preview(ctx: &Context, rec: &mut Recorder, thickness: u32) {
    let plist = text(&ctx.fixtures.icon_plist());
    for _ in 0..rec.iterations {
        let url = rec.time(|| {
            glow_maker_preview_data_url(&ctx.layout, &glow_options(thickness), false, Some(&plist))
                .expect("preview")
        });
        rec.digest = digest_data_urls([url.as_str()]);
    }
}

fn install_from(ctx: &Context, rec: &mut Recorder, source: &Path) {
    let packs = ctx.fixtures.installed_packs();
    for _ in 0..rec.iterations {
        let mut plan = discover_pack_install(&text(source), &ctx.layout).expect("plan");
        for unit in &mut plan.units {
            unit.enabled = true;
        }
        let ids: Vec<String> = plan.units.iter().map(|unit| unit.id.clone()).collect();
        let result = rec.time(|| {
            install_pack_plan(
                &plan,
                &ids,
                &ctx.layout,
                &InstallPackOptions::default(),
                |_| {},
            )
            .expect("install")
        });
        assert_eq!(result.installed, ids.len(), "every unit installs");
        let mut hasher = Sha256::new();
        for unit in &plan.units {
            let dest = PathBuf::from(&unit.destination_path);
            assert!(dest.starts_with(&packs), "installs into the fixture packs");
            hasher.update(digest_tree(&dest).as_bytes());
            fs::remove_dir_all(&dest).expect("remove installed pack");
        }
        rec.digest = hex(hasher);
        if let Some(temp) = &plan.temp_dir {
            cleanup_pack_install_temp(temp, &ctx.layout).expect("cleanup");
        }
    }
}

fn cases() -> Vec<Case> {
    let mut cases = vec![
        // ---- startup -------------------------------------------------------------------
        Case {
            name: "startup_backend",
            section: "startup",
            workload: "resolve the game folder, load settings, list the 20 backgrounds in a 5,035-file Resources folder, load one background",
            iterations: 1,
            run: |ctx, rec| {
                let view = rec.time(|| {
                    let layout = bootstrap_game_files().expect("bootstrap");
                    let view = settings_view(&load_settings(), &layout);
                    let url =
                        app_background_png_data_url(
                            &layout.resources,
                            &layout.root,
                            "game_bg_01_001-uhd.png",
                        )
                        .expect("background");
                    (to_json(&view), url.len())
                });
                rec.digest = digest_text(&view.0.replace(&text(&ctx.fixtures.root), ""));
            },
        },
        // ---- scanning ------------------------------------------------------------------
        Case {
            name: "scan_pack_library",
            section: "scan",
            workload: "list 40 installed packs (10,000 files) and the applied order",
            iterations: 5,
            run: |ctx, rec| {
                for _ in 0..rec.iterations {
                    let out = rec.time(|| {
                        let packs = list_installed_packs(&ctx.layout).expect("packs");
                        let applied = read_texture_loader_applied(&ctx.layout).expect("applied");
                        (to_json(&packs), applied.entries.len())
                    });
                    rec.digest = digest_text(&out.0.replace(&text(&ctx.fixtures.root), ""));
                }
            },
        },
        Case {
            name: "scan_install_folder",
            section: "scan",
            workload: "build the install plan for a folder of 3 packs (1,512 files)",
            iterations: 5,
            run: |ctx, rec| {
                let source = text(&ctx.fixtures.folder_packs());
                for _ in 0..rec.iterations {
                    let plan =
                        rec.time(|| discover_pack_install(&source, &ctx.layout).expect("plan"));
                    let units = to_json(&plan.units);
                    rec.digest = digest_text(&units.replace(&text(&ctx.fixtures.root), ""));
                }
            },
        },
        Case {
            name: "scan_sheet_pairs",
            section: "scan",
            workload: "pair plists with PNGs in the whole Resources folder (1,230 sheets, 5,035 files)",
            iterations: 5,
            run: |ctx, rec| {
                for _ in 0..rec.iterations {
                    let pairs = rec.time(|| {
                        discover_sheet_pairs_with_game_plist_fallback(
                            &ctx.fixtures.resources(),
                            &ctx.layout,
                        )
                        .expect("pairs")
                    });
                    rec.digest =
                        digest_text(&format!("{pairs:?}").replace(&text(&ctx.fixtures.root), ""));
                }
            },
        },
        Case {
            name: "scan_menu_sprites",
            section: "scan",
            workload: "Menu Recolor sprite list for a pack: 64 sheets, 1,932 sheet sprites, 100 loose PNGs",
            iterations: 5,
            run: |ctx, rec| {
                for _ in 0..rec.iterations {
                    let sprites = rec
                        .time(|| discover_menu_sprites(&ctx.fixtures.pack()).expect("sprites"));
                    rec.digest = digest_text(&to_json(&sprites));
                }
            },
        },
        Case {
            name: "scan_menu_default_cold",
            section: "scan",
            workload: "Menu Recolor default input, first use: find 11 vanilla sheets, index them, stage the files",
            iterations: 1,
            run: |ctx, rec| {
                let input =
                    rec.time(|| ensure_menu_recolor_default_input(&ctx.layout).expect("stage"));
                rec.digest = digest_text(&to_json(&input).replace(&text(&ctx.fixtures.root), ""));
            },
        },
        Case {
            name: "scan_menu_default_warm",
            section: "scan",
            workload: "Menu Recolor default input when the staged files are already current",
            iterations: 5,
            run: |ctx, rec| {
                ensure_menu_recolor_default_input(&ctx.layout).expect("stage");
                for _ in 0..rec.iterations {
                    let input = rec
                        .time(|| ensure_menu_recolor_default_input(&ctx.layout).expect("stage"));
                    rec.digest =
                        digest_text(&to_json(&input).replace(&text(&ctx.fixtures.root), ""));
                }
            },
        },
        Case {
            name: "scan_sprite_index_cold",
            section: "scan",
            workload: "sprite index from empty: 4 large uhd sheets, 1,880 sprites decoded and hashed",
            iterations: 1,
            run: |ctx, rec| {
                let pairs: Vec<_> = discover_sheet_pairs_with_game_plist_fallback(
                    &ctx.fixtures.resources(),
                    &ctx.layout,
                )
                .expect("pairs")
                .into_iter()
                .filter(|pair| {
                    pair.stem.starts_with("GJ_GameSheet") && pair.stem.ends_with("-uhd")
                })
                .map(|pair| (pair.relative_dir, pair.stem, pair.plist_path, pair.png_path))
                .collect();
                assert_eq!(pairs.len(), 4);
                rec.time(|| try_index_sheet_pairs(&ctx.layout, &pairs));
                let index = crate::core::sprite_index::load_index(&ctx.layout).expect("index");
                let names: BTreeMap<_, _> = index.sprites.iter().collect();
                rec.digest = digest_text(&to_json(&names));
            },
        },
        // ---- parsing and previews ------------------------------------------------------
        Case {
            name: "parse_count_frames",
            section: "preview",
            workload: "count the frames of the 64 plists in a pack (1,932 frames)",
            iterations: 9,
            run: |ctx, rec| {
                let plists: Vec<PathBuf> = sorted_files(&ctx.fixtures.pack())
                    .into_iter()
                    .filter(|path| path.extension().is_some_and(|ext| ext == "plist"))
                    .collect();
                for _ in 0..rec.iterations {
                    let total: usize = rec.time(|| {
                        plists
                            .iter()
                            .map(|path| count_frames_in_plist(path).expect("count"))
                            .sum()
                    });
                    rec.digest = total.to_string();
                }
            },
        },
        Case {
            name: "preview_icon_editor_open_icon",
            section: "preview",
            workload: "open one uhd icon in the Icon Editor (sheet info and 4 frame images)",
            iterations: 15,
            run: |ctx, rec| {
                let plist = ctx.fixtures.icon_plist();
                for _ in 0..rec.iterations {
                    let (info, frames) = rec.time(|| {
                        (
                            icon_editor_sheet_info(&plist).expect("info"),
                            icon_editor_extract_frames(&plist).expect("frames"),
                        )
                    });
                    rec.digest = digest_data_urls(frames.iter().map(|f| f.png_data_url.as_str()))
                        + &digest_text(&to_json(&info).replace(&text(&ctx.fixtures.root), ""));
                }
            },
        },
        Case {
            name: "preview_icon_editor_open_large",
            section: "preview",
            workload: "open a large uhd sheet in the Icon Editor (270 frame images)",
            iterations: 3,
            run: |ctx, rec| {
                let plist = ctx.fixtures.pack().join("GJ_GameSheet04-uhd.plist");
                for _ in 0..rec.iterations {
                    let frames =
                        rec.time(|| icon_editor_extract_frames(&plist).expect("frames"));
                    rec.digest = digest_data_urls(frames.iter().map(|f| f.png_data_url.as_str()));
                }
            },
        },
        Case {
            name: "preview_thumbs_cold",
            section: "preview",
            workload: "first 160 Menu Recolor thumbnails of a large uhd sheet, nothing cached",
            iterations: 1,
            run: |ctx, rec| {
                let ids = thumb_ids(ctx, Some("GJ_GameSheet03-uhd"));
                assert_eq!(ids.len(), 160);
                let thumbs = rec
                    .time(|| menu_recolor_thumbs(&ctx.fixtures.pack(), &ids).expect("thumbs"));
                rec.digest = digest_data_urls(thumbs.iter().map(|t| t.data_url.as_str()));
            },
        },
        Case {
            name: "preview_thumbs_warm",
            section: "preview",
            workload: "160 Menu Recolor thumbnails of a sheet that is already open",
            iterations: 5,
            run: |ctx, rec| {
                let ids = thumb_ids(ctx, Some("GJ_GameSheet03-uhd"));
                menu_recolor_thumbs(&ctx.fixtures.pack(), &ids).expect("warm");
                for _ in 0..rec.iterations {
                    let thumbs = rec
                        .time(|| menu_recolor_thumbs(&ctx.fixtures.pack(), &ids).expect("thumbs"));
                    rec.digest = digest_data_urls(thumbs.iter().map(|t| t.data_url.as_str()));
                }
            },
        },
        Case {
            name: "preview_thumbs_loose",
            section: "preview",
            workload: "thumbnails of 100 loose PNG files, session already open",
            iterations: 5,
            run: |ctx, rec| {
                let ids = thumb_ids(ctx, None);
                assert_eq!(ids.len(), 100);
                menu_recolor_thumbs(&ctx.fixtures.pack(), &ids[..1]).expect("warm");
                for _ in 0..rec.iterations {
                    let thumbs = rec
                        .time(|| menu_recolor_thumbs(&ctx.fixtures.pack(), &ids).expect("thumbs"));
                    rec.digest = digest_data_urls(thumbs.iter().map(|t| t.data_url.as_str()));
                }
            },
        },
        Case {
            name: "preview_glow_4",
            section: "preview",
            workload: "Glow Maker preview of a uhd icon, glow 4 px (default)",
            iterations: 9,
            run: |ctx, rec| glow_preview(ctx, rec, 4),
        },
        Case {
            name: "preview_glow_32",
            section: "preview",
            workload: "Glow Maker preview of a uhd icon, glow 32 px",
            iterations: 5,
            run: |ctx, rec| glow_preview(ctx, rec, 32),
        },
        Case {
            name: "preview_glow_128",
            section: "preview",
            workload: "Glow Maker preview of a uhd icon, glow 128 px (slider maximum)",
            iterations: 3,
            run: |ctx, rec| glow_preview(ctx, rec, 128),
        },
        Case {
            name: "preview_icon_editor_glow_32",
            section: "preview",
            workload: "Icon Editor \"generate glow\" for one frame, 32 px",
            iterations: 5,
            run: |ctx, rec| icon_glow(ctx, rec, 32),
        },
        Case {
            name: "preview_random_icon",
            section: "preview",
            workload: "Particle Editor picks another random ship from 400 icons",
            iterations: 7,
            run: |ctx, rec| {
                for _ in 0..rec.iterations {
                    let sprite = rec.time(|| {
                        random_uhd_icon_preview_data_url(&ctx.layout, true, Some("ship"), None)
                            .expect("icon")
                    });
                    assert!(sprite.data_url.len() > 100);
                }
                // The pick is random on purpose, so there is no stable digest.
                rec.digest = "random".to_string();
            },
        },
        Case {
            name: "preview_geode_targets",
            section: "preview",
            workload: "Geode Sprites target grid for a custom sheet (64 frames, 40 groups)",
            iterations: 5,
            run: |ctx, rec| {
                for _ in 0..rec.iterations {
                    let groups = rec.time(|| geode_target_groups(ctx));
                    rec.digest = digest_data_urls(
                        groups
                            .iter()
                            .filter_map(|group| group.preview_png_data_url.as_deref()),
                    );
                }
            },
        },
        Case {
            name: "preview_particle_frame",
            section: "preview",
            workload: "Particle Editor sprite from a large uhd sheet, first use",
            iterations: 1,
            run: |ctx, rec| {
                let sprite = rec.time(|| {
                    particle_editor_sheet_frame_data_url(
                        &ctx.layout,
                        "GJ_GameSheet02-uhd",
                        "GJ_GameSheet02_portal_004_001.png",
                    )
                    .expect("frame")
                });
                rec.digest = digest_data_urls([sprite.data_url.as_str()]);
            },
        },
        // ---- apply and revert ----------------------------------------------------------
        Case {
            name: "apply_split",
            section: "apply",
            workload: "Splitter: 64 sheets to 1,932 PNG files",
            iterations: 2,
            run: |ctx, rec| time_tool(ctx, rec, &ctx.fixtures.pack(), splitter_options),
        },
        Case {
            name: "apply_merge",
            section: "apply",
            workload: "Merger: 1,932 PNG files back into 64 sheets",
            iterations: 2,
            run: |ctx, rec| {
                time_tool(ctx, rec, &ctx.fixtures.split_output().join("Split"), || {
                    OperationOptions::Merger(MergerOptions {
                        include_outside_plist_files: false,
                        dimensions: None,
                        sheet_concurrency: SHEET_CONCURRENCY,
                    })
                });
            },
        },
        Case {
            name: "apply_port",
            section: "apply",
            workload: "Porter: 64 uhd sheets and 100 loose PNGs to medium and low graphics",
            iterations: 2,
            run: |ctx, rec| {
                time_tool(ctx, rec, &ctx.fixtures.pack(), || {
                    OperationOptions::PorterSplitter(PorterOptions {
                        low_port: true,
                        dimensions: None,
                        sheet_concurrency: SHEET_CONCURRENCY,
                    })
                });
            },
        },
        Case {
            name: "apply_convert",
            section: "apply",
            workload: "Converter, first use: index the game sheets and add 188 missing sprites to a 64-sheet pack",
            iterations: 1,
            run: |ctx, rec| {
                time_tool(ctx, rec, &ctx.fixtures.pack(), || {
                    OperationOptions::ConvertToNewVersion(ConvertToNewVersionOptions {
                        game_version: "2.2".to_string(),
                        sheet_concurrency: SHEET_CONCURRENCY,
                    })
                });
            },
        },
        Case {
            name: "apply_menu_recolor",
            section: "apply",
            workload: "Menu Recolor: recolor every non-icon sprite of a pack (4 large sheets, 100 loose PNGs)",
            iterations: 2,
            run: |ctx, rec| {
                time_tool(ctx, rec, &ctx.fixtures.pack(), || {
                    OperationOptions::MenuRecolor(MenuRecolorOptions {
                        rule_set: MenuRecolorRuleSet::ExceptIcons,
                        recipe: recolor_recipe(),
                        overrides: BTreeMap::new(),
                        includes: BTreeMap::new(),
                        sheet_concurrency: SHEET_CONCURRENCY,
                    })
                });
            },
        },
        Case {
            name: "apply_glow_maker_4",
            section: "apply",
            workload: "Glow Maker: 60 uhd icons, glow 4 px (default)",
            iterations: 2,
            run: |ctx, rec| {
                time_tool(ctx, rec, &ctx.fixtures.icon_pack(), || {
                    OperationOptions::GlowMaker(glow_options(4))
                });
            },
        },
        Case {
            name: "apply_glow_maker_32",
            section: "apply",
            workload: "Glow Maker: 60 uhd icons, glow 32 px",
            iterations: 2,
            run: |ctx, rec| {
                time_tool(ctx, rec, &ctx.fixtures.icon_pack(), || {
                    OperationOptions::GlowMaker(glow_options(32))
                });
            },
        },
        Case {
            name: "apply_geode_buttons",
            section: "apply",
            workload: "Geode Sprites: rebuild BlankSheet-uhd (64 frames)",
            iterations: 3,
            run: |ctx, rec| {
                let input = ctx.fixtures.geode_loader();
                let template = ctx.fixtures.template();
                time_tool(ctx, rec, &input, || {
                    OperationOptions::GeodeButtons(geode_options(&template))
                });
            },
        },
        Case {
            name: "apply_randomizer",
            section: "apply",
            workload: "Randomizer: shuffle a 64-sheet pack",
            iterations: 3,
            run: |ctx, rec| {
                time_tool(ctx, rec, &ctx.fixtures.pack(), || {
                    OperationOptions::Randomizer(RandomizerOptions {
                        seed: Some("42".to_string()),
                    })
                });
            },
        },
        Case {
            name: "apply_icon_editor_rotate",
            section: "apply",
            workload: "Icon Editor: rotate one frame of a uhd icon and save the sheet",
            iterations: 9,
            run: |ctx, rec| {
                let dir = ctx.fresh_dir("icon");
                for _ in 0..rec.iterations {
                    for ext in ["plist", "png"] {
                        let source = ctx.fixtures.icon_plist().with_extension(ext);
                        fs::copy(&source, dir.join("player_01-uhd").with_extension(ext))
                            .expect("copy icon");
                    }
                    let plist = dir.join("player_01-uhd.plist");
                    rec.time(|| {
                        icon_editor_rotate_frame(&plist, "player_01_001.png", "clockwise")
                            .expect("rotate")
                    });
                    rec.digest = digest_tree(&dir);
                }
            },
        },
        Case {
            name: "apply_unzip_pack",
            section: "apply",
            workload: "open a pack .zip: extract 1,512 files and build the install plan",
            iterations: 2,
            run: |ctx, rec| {
                let source = text(&ctx.fixtures.zip_pack());
                for _ in 0..rec.iterations {
                    let plan =
                        rec.time(|| discover_pack_install(&source, &ctx.layout).expect("plan"));
                    let temp = plan.temp_dir.expect("temp dir");
                    rec.digest = digest_tree(Path::new(&temp));
                    cleanup_pack_install_temp(&temp, &ctx.layout).expect("cleanup");
                }
            },
        },
        Case {
            name: "apply_install_folder",
            section: "apply",
            workload: "install 3 packs from a folder (copy 1,512 files)",
            iterations: 3,
            run: |ctx, rec| install_from(ctx, rec, &ctx.fixtures.folder_packs()),
        },
        Case {
            name: "apply_install_zip",
            section: "apply",
            workload: "install 3 packs from an opened .zip (1,512 files, already extracted)",
            iterations: 3,
            run: |ctx, rec| install_from(ctx, rec, &ctx.fixtures.zip_pack()),
        },
        Case {
            name: "apply_delete_pack",
            section: "apply",
            workload: "delete one installed pack (504 files)",
            iterations: 5,
            run: |ctx, rec| {
                let source = ctx.fixtures.folder_packs().join("Install Pack 0");
                let dest = ctx.fixtures.installed_packs().join("fixture.delete-me");
                for _ in 0..rec.iterations {
                    copy_tree(&source, &dest);
                    rec.time(|| {
                        delete_installed_pack(&text(&dest), &ctx.layout).expect("delete")
                    });
                    rec.digest = format!("exists={}", dest.exists());
                }
            },
        },
        Case {
            name: "apply_export_zip",
            section: "apply",
            workload: "export a 1,512-file result folder as .zip",
            iterations: 2,
            run: |ctx, rec| {
                let source = text(&ctx.fixtures.folder_packs());
                let zip = ctx.fresh_dir("zip").join("out.zip");
                for _ in 0..rec.iterations {
                    rec.time(|| export_directory_as_zip(&source, &text(&zip)).expect("export"));
                    rec.digest = digest_zip(&zip);
                }
            },
        },
    ];
    cases.extend(mass_fx::cases());
    cases
}

fn copy_tree(source: &Path, dest: &Path) {
    for file in sorted_files(source) {
        let target = dest.join(file.strip_prefix(source).expect("under source"));
        fs::create_dir_all(target.parent().expect("parent")).expect("dir");
        fs::copy(&file, &target).expect("copy");
    }
}

fn digest_zip(path: &Path) -> String {
    let mut archive = zip::ZipArchive::new(fs::File::open(path).expect("zip")).expect("archive");
    let mut entries = BTreeMap::new();
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).expect("entry");
        let mut hasher = Sha256::new();
        std::io::copy(&mut entry, &mut HashWriter(&mut hasher)).expect("read entry");
        entries.insert(entry.name().expect("entry name").into_owned(), hex(hasher));
    }
    digest_text(&to_json(&entries))
}

struct HashWriter<'a>(&'a mut Sha256);

impl std::io::Write for HashWriter<'_> {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.update(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Fixture folder from the environment. Panics unless every app folder is inside it.
fn context() -> Context {
    let root = PathBuf::from(std::env::var("TM_PERF_DIR").expect("set TM_PERF_DIR"));
    let fixtures = Fixtures::new(&root.join("fixtures"));
    for variable in ["TM_GAME_FILES_DIR", "TM_GEOMETRY_DASH_DIR"] {
        let value = PathBuf::from(std::env::var(variable).expect(variable));
        assert!(
            value.starts_with(&root),
            "{variable} must be in TM_PERF_DIR"
        );
    }
    let layout = build_game_files_layout(Some(fixtures.game_dir()));
    assert!(
        layout.root.starts_with(&root),
        "app data stays in TM_PERF_DIR"
    );
    Context {
        fixtures,
        layout,
        work: root.join("work"),
    }
}

#[test]
#[ignore = "benchmark fixtures; run through scripts/perf/run-rust-bench.mjs"]
fn perf_fixtures() {
    let ctx = context();
    let stamp = ctx.fixtures.root.join("stamp.txt");
    if fs::read_to_string(&stamp).is_ok_and(|text| text == FIXTURE_STAMP) {
        return;
    }
    ctx.fixtures.generate();
    let split = ctx.fixtures.split_output();
    fs::create_dir_all(&split).expect("split pack");
    run_tool(&ctx, &ctx.fixtures.pack(), &split, splitter_options());
    fs::write(stamp, FIXTURE_STAMP).expect("stamp");
}

#[test]
#[ignore = "benchmark; run through scripts/perf/run-rust-bench.mjs"]
fn perf_case() {
    let wanted = std::env::var("TM_PERF_CASE").unwrap_or_default();
    if wanted.is_empty() {
        for case in cases() {
            println!("PERF_NAME {}", case.name);
        }
        return;
    }
    let case = cases()
        .into_iter()
        .find(|case| case.name == wanted)
        .expect("known TM_PERF_CASE");
    let ctx = context();
    clear_scratch(&ctx);
    let mut recorder = Recorder::new(case.iterations);
    (case.run)(&ctx, &mut recorder);
    recorder.print(case.name, case.section, case.workload);
}

fn clear_scratch(ctx: &Context) {
    for dir in [&ctx.work, &ctx.layout.root] {
        if dir.exists() {
            fs::remove_dir_all(dir).expect("clear scratch");
        }
        fs::create_dir_all(dir).expect("scratch");
    }
}

/// The styles of the Mass FX sweep, each once: between them they reach every option of the Layer
/// Style dialog. The renderer's own tests draw them to show that it still draws the same pixels.
pub(crate) fn sweep_styles() -> Vec<crate::core::mass_fx::style::MassFxStyle> {
    let mut styles: Vec<_> = mass_fx::sweep_options()
        .into_iter()
        .map(|options| options.style)
        .collect();
    styles.dedup();
    styles
}
