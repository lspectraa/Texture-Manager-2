//! The same benchmarks on real texture packs that are not part of the repo.
//!
//! `TM_PERF_PACKS_DIR` names a folder with one sub-folder per pack and the original archives in
//! `_archives/`. Without it (CI, other machines) the test returns at once. The packs are only
//! read: [`perf_pack_case`] first copies them into `TM_PERF_DIR`, and every write goes to a
//! scratch folder there. Nothing from that folder may be committed.
//!
//! An operation that does not apply to a pack reports the app's own error as its digest, so
//! "this pack cannot be loaded" is compared before and after like any other result.

use std::io::Write;

use super::*;
use crate::core::discovery::SheetCandidate;
use crate::core::errors::AppError;
use crate::core::icon_editor::icon_editor_save_plist;
use crate::core::mass_fx::preview::mass_fx_preview;
use crate::core::particle_editor::{
    particle_editor_open, particle_editor_save, ParticleSaveRequest,
};

/// Menu Recolor asks for thumbnails in pages of this size.
const THUMB_PAGE: usize = 160;
const THUMB_PAGES: usize = 4;
/// Icons opened, previewed or edited per pack, spread over the whole list.
const ICON_SAMPLE: usize = 24;
const GLOW_PREVIEW_SAMPLE: usize = 2;
/// Icons a slider is dragged on in the Icon FX tab, and icons every style of the sweep is drawn on.
const ICON_FX_SAMPLE: usize = 6;
const SWEEP_SAMPLE: usize = 2;
const NO_ICONS: &str = "not applicable: no icons folder";

struct Pack {
    name: String,
    /// Writable copy of the pack.
    dir: PathBuf,
    archives: Vec<PathBuf>,
}

struct PackCase {
    name: &'static str,
    section: &'static str,
    workload: &'static str,
    run: fn(&Context, &Pack, &mut Recorder),
}

impl Pack {
    fn files(&self, extension: &str) -> Vec<PathBuf> {
        sorted_files(&self.dir)
            .into_iter()
            .filter(|path| {
                path.extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
            })
            .collect()
    }

    fn icon_sheets(&self, ctx: &Context, limit: usize) -> Vec<SheetCandidate> {
        let sheets: Vec<_> = sheet_pairs(ctx, self)
            .into_iter()
            .filter(|pair| in_icons_folder(&pair.relative_dir))
            .collect();
        spread(&sheets, limit)
    }

    /// The folder a user would pick for Glow Maker: the one that holds the largest `icons` folder.
    fn icons_parent(&self) -> Option<PathBuf> {
        let mut counts: BTreeMap<PathBuf, usize> = BTreeMap::new();
        for plist in self.files("plist") {
            let parent = plist.parent().expect("parent");
            if parent.file_name().is_some_and(|name| name == "icons") {
                *counts
                    .entry(parent.parent().expect("icons parent").to_path_buf())
                    .or_default() += 1;
            }
        }
        counts
            .into_iter()
            .max_by_key(|(path, count)| (*count, std::cmp::Reverse(path.clone())))
            .map(|(path, _)| path)
    }
}

fn in_icons_folder(relative_dir: &Path) -> bool {
    relative_dir
        .components()
        .any(|part| part.as_os_str().eq_ignore_ascii_case("icons"))
}

/// At most `limit` items, evenly spaced, so large packs are not judged by one folder.
fn spread<T: Clone>(items: &[T], limit: usize) -> Vec<T> {
    let step = items.len().div_ceil(limit).max(1);
    items.iter().step_by(step).cloned().collect()
}

fn sheet_pairs(ctx: &Context, pack: &Pack) -> Vec<SheetCandidate> {
    let mut pairs =
        discover_sheet_pairs_with_game_plist_fallback(&pack.dir, &ctx.layout).expect("pairs");
    pairs.sort_by(|a, b| a.plist_path.cmp(&b.plist_path));
    pairs
}

fn relative_text(ctx: &Context, value: &str) -> String {
    value.replace(&text(ctx.work.parent().expect("bench root")), "")
}

/// Digest of a result, or of the error the user would see.
fn outcome<T>(result: Result<T, AppError>, digest: impl FnOnce(T) -> String) -> String {
    match result {
        Ok(value) => digest(value),
        Err(err) => format!("error: {err}"),
    }
}

fn tool(
    ctx: &Context,
    rec: &mut Recorder,
    input: &Path,
    options: impl FnOnce() -> OperationOptions,
) {
    let out = ctx.fresh_dir("out");
    let options = options();
    let result = rec.time(|| try_tool(ctx, input, &out, options));
    rec.digest = outcome(result, |_| digest_tree(&out));
}

/// Splitter output of the pack. Kept beside the copies, so before and after merge the same files.
/// An error when the Splitter cannot read the pack.
fn split_copy(ctx: &Context, pack: &Pack) -> Result<PathBuf, AppError> {
    let root = ctx.work.parent().expect("bench root").join("packs-split");
    let split = root.join(&pack.name);
    if !split.exists() {
        let partial = root.join(format!("{}.partial", pack.name));
        if partial.exists() {
            fs::remove_dir_all(&partial).expect("clear partial split");
        }
        fs::create_dir_all(&partial).expect("split dir");
        try_tool(ctx, &pack.dir, &partial, splitter_options())?;
        fs::rename(&partial, &split).expect("finish split");
    }
    Ok(split.join("Split"))
}

fn cases() -> Vec<PackCase> {
    vec![
        PackCase {
            name: "scan_sheets",
            section: "scan",
            workload: "find every plist/PNG sheet pair in the pack",
            run: |ctx, pack, rec| {
                let pairs = rec.time(|| {
                    discover_sheet_pairs_with_game_plist_fallback(&pack.dir, &ctx.layout)
                });
                rec.digest = outcome(pairs, |pairs| {
                    let mut lines: Vec<String> =
                        pairs.iter().map(|pair| format!("{pair:?}")).collect();
                    lines.sort();
                    digest_text(&relative_text(ctx, &lines.concat()))
                });
            },
        },
        PackCase {
            name: "scan_install_plan",
            section: "scan",
            workload: "Pack Installer reads the pack folder and builds the install plan",
            run: |ctx, pack, rec| {
                let plan = rec.time(|| discover_pack_install(&text(&pack.dir), &ctx.layout));
                rec.digest = outcome(plan, |plan| {
                    digest_text(&relative_text(ctx, &to_json(&plan.units)))
                });
            },
        },
        PackCase {
            name: "scan_menu_sprites",
            section: "scan",
            workload: "Menu Recolor lists and tags every sprite in the pack",
            run: |_, pack, rec| {
                let sprites = rec.time(|| discover_menu_sprites(&pack.dir));
                rec.digest = outcome(sprites, |sprites| digest_text(&to_json(&sprites)));
            },
        },
        PackCase {
            name: "parse_plists",
            section: "parse",
            workload: "count the frames of every plist in the pack",
            run: |_, pack, rec| {
                let plists = pack.files("plist");
                let counts: Vec<String> = rec.time(|| {
                    plists
                        .iter()
                        .map(|path| match count_frames_in_plist(path) {
                            Ok(count) => count.to_string(),
                            Err(err) => format!("{err}"),
                        })
                        .collect()
                });
                rec.digest = digest_text(&counts.join("|"));
            },
        },
        PackCase {
            name: "preview_thumbs",
            section: "preview",
            workload: "first 4 pages of Menu Recolor thumbnails (up to 640), nothing cached",
            run: |_, pack, rec| {
                // A pack Menu Recolor cannot list has no thumbnails: record the error instead.
                let sprites = match discover_menu_sprites(&pack.dir) {
                    Ok(sprites) => sprites,
                    Err(err) => {
                        rec.digest = format!("error: {err}");
                        return;
                    }
                };
                let ids: Vec<String> = sprites
                    .into_iter()
                    .map(|sprite| sprite.id)
                    .take(THUMB_PAGE * THUMB_PAGES)
                    .collect();
                let thumbs = rec.time(|| {
                    ids.chunks(THUMB_PAGE)
                        .map(|page| menu_recolor_thumbs(&pack.dir, page))
                        .collect::<Result<Vec<_>, _>>()
                });
                rec.digest = outcome(thumbs, |pages| {
                    digest_data_urls(pages.iter().flatten().map(|thumb| thumb.data_url.as_str()))
                });
            },
        },
        PackCase {
            name: "icon_open",
            section: "icons",
            workload: "open up to 24 icon sheets in the Icon Editor",
            run: |ctx, pack, rec| {
                let sheets = pack.icon_sheets(ctx, ICON_SAMPLE);
                if sheets.is_empty() {
                    rec.digest = "not applicable: no icons folder".to_string();
                    return;
                }
                let opened: Vec<_> = rec.time(|| {
                    sheets
                        .iter()
                        .map(|pair| {
                            icon_editor_sheet_info(&pair.plist_path).and_then(|info| {
                                Ok((info, icon_editor_extract_frames(&pair.plist_path)?))
                            })
                        })
                        .collect()
                });
                let digests: Vec<String> = opened
                    .into_iter()
                    .map(|sheet| {
                        outcome(sheet, |(info, frames)| {
                            digest_text(&relative_text(ctx, &to_json(&info)))
                                + &digest_data_urls(frames.iter().map(|f| f.png_data_url.as_str()))
                        })
                    })
                    .collect();
                rec.digest = digest_text(&digests.concat());
            },
        },
        PackCase {
            name: "icon_edit",
            section: "icons",
            workload: "rotate one frame and save, for up to 24 icon sheets (on copies)",
            run: |ctx, pack, rec| {
                let dir = ctx.fresh_dir("icon-edit");
                let mut plists = Vec::new();
                for (index, pair) in pack.icon_sheets(ctx, ICON_SAMPLE).iter().enumerate() {
                    let target = dir.join(format!("{index:02}"));
                    fs::create_dir_all(&target).expect("icon dir");
                    for source in [&pair.plist_path, &pair.png_path] {
                        fs::copy(source, target.join(source.file_name().expect("name")))
                            .expect("copy icon");
                    }
                    let plist = target.join(pair.plist_path.file_name().expect("name"));
                    let Ok(info) = icon_editor_sheet_info(&plist) else {
                        continue;
                    };
                    if let Some(frame) = info.frames.first() {
                        plists.push((plist, frame.name.clone()));
                    }
                }
                if plists.is_empty() {
                    rec.digest = "not applicable: no icons folder".to_string();
                    return;
                }
                let results: Vec<String> = rec.time(|| {
                    plists
                        .iter()
                        .map(|(plist, frame)| {
                            let saved = icon_editor_rotate_frame(plist, frame, "clockwise")
                                .and_then(|()| icon_editor_save_plist(plist, &[], &[], &[]));
                            outcome(saved, |()| "ok".to_string())
                        })
                        .collect()
                });
                rec.digest = digest_text(&results.concat()) + &digest_tree(&dir);
            },
        },
        PackCase {
            name: "icon_glow_preview",
            section: "icons",
            workload: "Glow Maker preview at 4, 32 and 128 px for up to 2 icons",
            run: |ctx, pack, rec| {
                let sheets = pack.icon_sheets(ctx, GLOW_PREVIEW_SAMPLE);
                if sheets.is_empty() {
                    rec.digest = "not applicable: no icons folder".to_string();
                    return;
                }
                let mut requests = Vec::new();
                for pair in &sheets {
                    for thickness in [4, 32, 128] {
                        requests.push((text(&pair.plist_path), glow_options(thickness)));
                    }
                }
                let previews: Vec<_> = rec.time(|| {
                    requests
                        .iter()
                        .map(|(plist, options)| {
                            glow_maker_preview_data_url(&ctx.layout, options, false, Some(plist))
                        })
                        .collect()
                });
                let digests: Vec<String> = previews
                    .into_iter()
                    .map(|url| outcome(url, |url| digest_data_urls([url.as_str()])))
                    .collect();
                rec.digest = digest_text(&digests.concat());
            },
        },
        PackCase {
            name: "particle_open_save",
            section: "particles",
            workload: "open every particle plist in the pack and save it with its texture (on copies)",
            run: |ctx, pack, rec| {
                let particles: Vec<PathBuf> = pack
                    .files("plist")
                    .into_iter()
                    .filter(|path| {
                        fs::read_to_string(path).is_ok_and(|xml| xml.contains("<key>emitterType"))
                    })
                    .collect();
                if particles.is_empty() {
                    rec.digest = "not applicable: no particle plists".to_string();
                    return;
                }
                let dir = ctx.fresh_dir("particles");
                let results: Vec<String> = rec.time(|| {
                    particles
                        .iter()
                        .enumerate()
                        .map(|(index, path)| {
                            let saved = particle_editor_open(&text(path)).and_then(|opened| {
                                particle_editor_save(ParticleSaveRequest {
                                    path: text(&dir.join(format!("{index:03}/particle.plist"))),
                                    config: opened.config,
                                    texture_png_data_url: opened.texture_png_data_url,
                                    embed_texture: true,
                                    write_sibling_png: true,
                                })
                            });
                            outcome(saved, |()| "ok".to_string())
                        })
                        .collect()
                });
                rec.digest = digest_text(&results.concat()) + &digest_tree(&dir);
            },
        },
        PackCase {
            name: "mass_fx_run",
            section: "mass_fx",
            workload: "Mass FX run on the largest icons folder of the pack: stroke, drop shadow, outer glow, gradient overlay and bevel on the primary sprites",
            run: |ctx, pack, rec| match pack.icons_parent() {
                Some(dir) => tool(ctx, rec, &dir, || {
                    OperationOptions::MassFx(mass_fx::run_options("typical", mass_fx::PRIMARY_ONLY))
                }),
                None => rec.digest = NO_ICONS.to_string(),
            },
        },
        PackCase {
            name: "mass_fx_run_all_types",
            section: "mass_fx",
            workload: "Mass FX run on the largest icons folder of the pack: the same five effects on all four sprite types",
            run: |ctx, pack, rec| match pack.icons_parent() {
                Some(dir) => tool(ctx, rec, &dir, || {
                    OperationOptions::MassFx(mass_fx::run_options("typical", mass_fx::ALL_TYPES))
                }),
                None => rec.digest = NO_ICONS.to_string(),
            },
        },
        PackCase {
            name: "mass_fx_preview_cold",
            section: "mass_fx",
            workload: "first Mass FX preview of the pack (one icon per type), nothing cached, five effects",
            run: |ctx, pack, rec| {
                let Some(dir) = pack.icons_parent() else {
                    rec.digest = NO_ICONS.to_string();
                    return;
                };
                let wanted = mass_fx::run_options("typical", mass_fx::PRIMARY_ONLY);
                let preview = rec.time(|| mass_fx_preview(&dir, &wanted, false, &ctx.layout));
                rec.digest = outcome(preview, |preview| {
                    let mut hasher = Sha256::new();
                    mass_fx::digest_preview(&mut hasher, &preview);
                    hex(hasher)
                });
            },
        },
        PackCase {
            name: "mass_fx_preview_drag",
            section: "mass_fx",
            workload: "Mass FX preview while a slider is dragged (12 steps): shadow distance in a five-effect style, all sprite types",
            run: |ctx, pack, rec| {
                let Some(dir) = pack.icons_parent() else {
                    rec.digest = NO_ICONS.to_string();
                    return;
                };
                let drag = mass_fx::preview_drag(ctx, rec, &dir, "typical", mass_fx::ALL_TYPES);
                rec.digest = outcome(drag, hex);
            },
        },
        PackCase {
            name: "icon_fx_drag",
            section: "mass_fx",
            workload: "Icon FX picture while a slider is dragged (12 steps) on up to 6 icons: five effects on all sprites",
            run: |ctx, pack, rec| {
                let icons = icon_fx_icons(ctx, pack, ICON_FX_SAMPLE);
                if icons.is_empty() {
                    rec.digest = NO_ICONS.to_string();
                    return;
                }
                let mut digests = String::new();
                for (stem, sprites) in &icons {
                    let drag = mass_fx::icon_fx_drag(rec, stem, sprites, "typical", mass_fx::ALL_TYPES);
                    digests += &hex(drag);
                }
                rec.digest = digest_text(&digests);
            },
        },
        PackCase {
            name: "mass_fx_preview_drag_shown",
            section: "mass_fx",
            workload: "as mass_fx_preview_drag, asked as the tool asks in its first view since tm2-022: styled pictures only",
            run: |ctx, pack, rec| {
                let Some(dir) = pack.icons_parent() else {
                    rec.digest = NO_ICONS.to_string();
                    return;
                };
                let types = mass_fx::ALL_TYPES;
                let drag = mass_fx::preview_drag_of(ctx, rec, &dir, "typical", types, false);
                rec.digest = outcome(drag, hex);
            },
        },
        PackCase {
            name: "icon_fx_drag_token",
            section: "mass_fx",
            workload: "as icon_fx_drag, asked as the editor asks since tm2-022: the sprites once, then their token",
            run: |ctx, pack, rec| {
                let icons = icon_fx_icons(ctx, pack, ICON_FX_SAMPLE);
                if icons.is_empty() {
                    rec.digest = NO_ICONS.to_string();
                    return;
                }
                let mut digests = String::new();
                for (stem, sprites) in &icons {
                    let types = mass_fx::ALL_TYPES;
                    let drag = mass_fx::icon_fx_drag_by_token(rec, stem, sprites, "typical", types);
                    digests += &hex(drag);
                }
                rec.digest = digest_text(&digests);
            },
        },
        PackCase {
            name: "mass_fx_style_sweep",
            section: "mass_fx",
            workload: "every blend mode, contour, pattern, gradient and bevel option on up to 2 icons of the pack",
            run: |ctx, pack, rec| {
                let icons = icon_fx_icons(ctx, pack, SWEEP_SAMPLE);
                if icons.is_empty() {
                    rec.digest = NO_ICONS.to_string();
                    return;
                }
                rec.digest = hex(mass_fx::sweep(rec, &icons));
            },
        },
        PackCase {
            name: "apply_split",
            section: "apply",
            workload: "Splitter on the whole pack",
            run: |ctx, pack, rec| tool(ctx, rec, &pack.dir, splitter_options),
        },
        PackCase {
            name: "apply_merge",
            section: "apply",
            workload: "Merger on the split pack",
            run: |ctx, pack, rec| {
                let split = match split_copy(ctx, pack) {
                    Ok(split) => split,
                    Err(err) => {
                        rec.digest = format!("not applicable: the pack cannot be split: {err}");
                        return;
                    }
                };
                tool(ctx, rec, &split, || {
                    OperationOptions::Merger(MergerOptions {
                        include_outside_plist_files: false,
                        dimensions: None,
                        sheet_concurrency: SHEET_CONCURRENCY,
                    })
                });
            },
        },
        PackCase {
            name: "apply_port",
            section: "apply",
            workload: "Porter on the whole pack, medium and low graphics",
            run: |ctx, pack, rec| {
                tool(ctx, rec, &pack.dir, || {
                    OperationOptions::PorterSplitter(PorterOptions {
                        low_port: true,
                        dimensions: None,
                        sheet_concurrency: SHEET_CONCURRENCY,
                    })
                });
            },
        },
        PackCase {
            name: "apply_convert",
            section: "apply",
            workload: "Converter on the main pack folder, against the generated game sheets",
            run: |ctx, pack, rec| {
                // Downloads often bundle add-on packs; a user converts the main one. Packs without
                // an icons folder predate 2.2.
                let (input, version) = match pack.icons_parent() {
                    Some(dir) => (dir, "2.2"),
                    None => (pack.dir.clone(), "2.11"),
                };
                tool(ctx, rec, &input, || {
                    OperationOptions::ConvertToNewVersion(ConvertToNewVersionOptions {
                        game_version: version.to_string(),
                        sheet_concurrency: SHEET_CONCURRENCY,
                    })
                });
            },
        },
        PackCase {
            name: "apply_menu_recolor",
            section: "apply",
            workload: "Menu Recolor on every non-icon sprite of the pack",
            run: |ctx, pack, rec| {
                tool(ctx, rec, &pack.dir, || {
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
        PackCase {
            name: "apply_glow_maker",
            section: "icons",
            workload: "Glow Maker, 4 px (default), on the largest icons folder of the pack",
            run: |ctx, pack, rec| match pack.icons_parent() {
                Some(dir) => tool(ctx, rec, &dir, || OperationOptions::GlowMaker(glow_options(4))),
                None => rec.digest = "not applicable: no icons folder".to_string(),
            },
        },
        PackCase {
            name: "apply_randomizer",
            section: "apply",
            workload: "Randomizer on the whole pack",
            run: |ctx, pack, rec| {
                tool(ctx, rec, &pack.dir, || {
                    OperationOptions::Randomizer(RandomizerOptions {
                        seed: Some("42".to_string()),
                    })
                });
            },
        },
        PackCase {
            name: "apply_unzip",
            section: "apply",
            workload: "Pack Installer opens the original .zip: extract and build the install plan",
            run: |ctx, pack, rec| {
                let mut digests = String::new();
                let plans: Vec<_> = rec.time(|| {
                    pack.archives
                        .iter()
                        .map(|zip| discover_pack_install(&text(zip), &ctx.layout))
                        .collect()
                });
                for plan in plans {
                    digests += &outcome(plan, |plan| {
                        let temp = plan.temp_dir.expect("temp dir");
                        let digest = digest_tree(Path::new(&temp));
                        cleanup_pack_install_temp(&temp, &ctx.layout).expect("cleanup");
                        digest
                    });
                }
                rec.digest = digest_text(&digests);
            },
        },
        PackCase {
            name: "apply_install",
            section: "apply",
            workload: "install the pack folder into the game (copy)",
            run: |ctx, pack, rec| {
                let units = install(ctx, pack, rec);
                rec.digest = digest_text(&units.iter().map(|dir| digest_tree(dir)).collect::<String>());
                remove_installed(&units);
            },
        },
        PackCase {
            name: "revert_delete",
            section: "apply",
            workload: "remove the installed pack again",
            run: |ctx, pack, rec| {
                let mut ignored = Recorder::new(1);
                let units = install(ctx, pack, &mut ignored);
                let packs = ctx.fixtures.installed_packs();
                let (inside, other): (Vec<_>, Vec<_>) =
                    units.into_iter().partition(|dir| dir.starts_with(&packs));
                if inside.is_empty() {
                    rec.digest = "not applicable: installs outside the pack list".to_string();
                } else {
                    let results: Vec<String> = rec.time(|| {
                        inside
                            .iter()
                            .map(|dir| {
                                outcome(delete_installed_pack(&text(dir), &ctx.layout), |()| {
                                    "ok".to_string()
                                })
                            })
                            .collect()
                    });
                    let left = inside.iter().filter(|dir| dir.exists()).count();
                    rec.digest = format!("{} left={left}", results.join(","));
                }
                remove_installed(&inside);
                remove_installed(&other);
            },
        },
        PackCase {
            name: "apply_export_zip",
            section: "apply",
            workload: "export the pack folder as .zip",
            run: |ctx, pack, rec| {
                let zip = ctx.fresh_dir("zip").join("out.zip");
                let done =
                    rec.time(|| export_directory_as_zip(&text(&pack.dir), &text(&zip)));
                rec.digest = outcome(done, |()| digest_zip(&zip));
            },
        },
    ]
}

/// Up to `limit` icons of the pack with their sprites, as the Icon Editor sends them to Icon FX.
/// A sheet the editor cannot open is left out.
fn icon_fx_icons(
    ctx: &Context,
    pack: &Pack,
    limit: usize,
) -> Vec<(String, Vec<crate::core::mass_fx::icon::IconFxSprite>)> {
    pack.icon_sheets(ctx, limit)
        .iter()
        .filter_map(|pair| {
            let sprites = mass_fx::icon_sprites(&pair.plist_path).ok()?;
            Some((mass_fx::sheet_stem(&pair.plist_path), sprites))
        })
        .collect()
}

/// Installs every unit the app finds and returns the folders or files it created.
fn install(ctx: &Context, pack: &Pack, rec: &mut Recorder) -> Vec<PathBuf> {
    let mut plan = discover_pack_install(&text(&pack.dir), &ctx.layout).expect("plan");
    for unit in &mut plan.units {
        unit.enabled = true;
        // Packs without a pack.json get placeholder metadata, as the installer form asks for.
        if let Some(meta) = &mut unit.metadata {
            for field in [
                &mut meta.textureldr,
                &mut meta.name,
                &mut meta.id,
                &mut meta.version,
                &mut meta.author,
            ] {
                if field.trim().is_empty() {
                    *field = "1.0.0".to_string();
                }
            }
        }
    }
    let ids: Vec<String> = plan.units.iter().map(|unit| unit.id.clone()).collect();
    let targets: Vec<PathBuf> = plan
        .units
        .iter()
        .map(|unit| PathBuf::from(&unit.destination_path))
        .collect();
    let game = ctx.fixtures.game_dir();
    assert!(
        targets.iter().all(|dir| dir.starts_with(&game)),
        "installs into the fixture game folder"
    );
    rec.time(|| {
        install_pack_plan(
            &plan,
            &ids,
            &ctx.layout,
            &InstallPackOptions::default(),
            |_| {},
        )
    })
    .expect("install");
    targets
}

/// Only paths [`install`] returned: always inside the generated game folder.
fn remove_installed(targets: &[PathBuf]) {
    for target in targets {
        if target.is_dir() {
            fs::remove_dir_all(target).expect("remove installed unit");
        } else if target.exists() {
            fs::remove_file(target).expect("remove installed file");
        }
    }
}

/// Copies bytes, not permissions, so a read-only source folder still gives writable copies.
fn copy_pack(source: &Path, dest: &Path) {
    let partial = dest.with_extension("partial");
    if partial.exists() {
        fs::remove_dir_all(&partial).expect("clear partial copy");
    }
    for file in sorted_files(source) {
        let target = partial.join(file.strip_prefix(source).expect("under source"));
        fs::create_dir_all(target.parent().expect("parent")).expect("dir");
        fs::File::create(&target)
            .and_then(|mut out| out.write_all(&fs::read(&file)?))
            .expect("copy pack file");
    }
    fs::rename(&partial, dest).expect("finish copy");
}

#[test]
#[ignore = "benchmark; run through scripts/perf/run-rust-bench.mjs --packs"]
fn perf_pack_case() {
    let Some(source) = std::env::var_os("TM_PERF_PACKS_DIR")
        .map(PathBuf::from)
        .filter(|dir| dir.is_dir())
    else {
        println!("PERF_SKIP no real packs on this machine");
        return;
    };
    let mut names: Vec<String> = fs::read_dir(&source)
        .expect("packs dir")
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let name = entry.file_name().into_string().ok()?;
            (entry.path().is_dir() && !name.starts_with('_')).then_some(name)
        })
        .collect();
    names.sort();

    let wanted = std::env::var("TM_PERF_CASE").unwrap_or_default();
    let Some((case_name, pack_name)) = wanted.split_once('@') else {
        for name in &names {
            for case in cases() {
                println!("PERF_NAME {}@{name}", case.name);
            }
        }
        return;
    };
    let case = cases()
        .into_iter()
        .find(|case| case.name == case_name)
        .expect("known pack case");
    assert!(names.iter().any(|name| name == pack_name), "known pack");

    let ctx = context();
    clear_scratch(&ctx);
    let copies = ctx.work.parent().expect("bench root").join("packs");
    fs::create_dir_all(&copies).expect("packs copy dir");
    let dir = copies.join(pack_name);
    if !dir.exists() {
        copy_pack(&source.join(pack_name), &dir);
    }
    let archives = fs::read_dir(source.join("_archives"))
        .map(|entries| {
            let mut zips: Vec<PathBuf> = entries
                .filter_map(|entry| Some(entry.ok()?.path()))
                .filter(|path| {
                    path.extension().is_some_and(|ext| ext == "zip")
                        && path
                            .file_name()
                            .and_then(|name| name.to_str())
                            .is_some_and(|name| name.starts_with(pack_name))
                })
                .collect();
            zips.sort();
            zips
        })
        .unwrap_or_default();
    let pack = Pack {
        name: pack_name.to_string(),
        dir,
        archives,
    };
    let mut recorder = Recorder::new(1);
    (case.run)(&ctx, &pack, &mut recorder);
    recorder.print(&wanted, case.section, case.workload);
}
