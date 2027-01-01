use std::borrow::Cow;
use std::cell::OnceCell;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use image::{Pixel, Rgba, RgbaImage};
use plist::{Dictionary, Value};
use rayon::prelude::*;

use crate::core::contracts::{DimensionOverride, MergerOptions};
use crate::core::dir_entry;
use crate::core::discovery::{has_extension, FirstMatchNameIndex};
use crate::core::errors::AppError;
use crate::core::image_alpha::{clear_orthogonally_isolated_pixels_in_place, occupied_bounds};
use crate::core::plist::{
    denormalize_plist_if_format2, frame_canvas_size, normalize_plist_frames_to_format3,
    set_frame_canvas_size,
};
use crate::core::report::{ReportIssue, ReportLevel};
use crate::core::safe_fs::{is_safe_path_segment, path_from_slashes};
use crate::core::sheet_output::save_sheet;

/// Transparent gutter between packed sprite rects so bilinear filtering does not sample
/// neighboring frames. Uses a **shared** seam: each slot is `w + gap` × `h + gap` and the
/// sprite is drawn at the slot origin, so horizontally/vertically adjacent sprites have
/// exactly `gap` atlas pixels between their opaque bounds (not `2 * gap` from per-side padding).
const PACK_SPRITE_INTER_GAP_PX: u32 = 1;

struct SpritePlacement {
    name: String,
    image: RgbaImage,
    width: u32,
    height: u32,
    x: u32,
    y: u32,
    /// Drawn into the atlas pixel for pixel. See [`merge_plist_from_memory_keeping`].
    exact: bool,
}

pub(crate) fn direct_plist_files(source_dir: &Path) -> Result<Vec<PathBuf>, AppError> {
    direct_plist_files_inner(source_dir)
}

/// Merge one gamesheet plist under `source_dir` into `destination_dir` (one unit of work for parallel merger).
pub fn merge_one_plist_file<F>(
    source_dir: &Path,
    destination_dir: &Path,
    plist_file: &Path,
    options: &MergerOptions,
    on_sprite_loaded: &mut F,
) -> Result<(usize, Vec<ReportIssue>), AppError>
where
    F: FnMut(String) + Send,
{
    merge_single_plist(
        source_dir,
        destination_dir,
        plist_file,
        options,
        on_sprite_loaded,
    )
}

fn merge_single_plist<F>(
    source_dir: &Path,
    destination_dir: &Path,
    plist_file: &Path,
    options: &MergerOptions,
    on_sprite_loaded: &mut F,
) -> Result<(usize, Vec<ReportIssue>), AppError>
where
    F: FnMut(String) + Send,
{
    let mut plist_root = Value::from_file(plist_file)
        .map_err(|err| AppError::ParseError(format!("failed to parse plist: {err}")))?;
    normalize_plist_frames_to_format3(&mut plist_root);

    let root_dict = plist_root.as_dictionary_mut().ok_or(AppError::ParseError(
        "plist root must be a dictionary".to_string(),
    ))?;
    let frames = root_dict
        .get_mut("frames")
        .and_then(Value::as_dictionary_mut)
        .ok_or(AppError::ParseError(
            "plist missing top-level `frames` dictionary".to_string(),
        ))?;

    let mut issues: Vec<ReportIssue> = Vec::new();
    let mut placements: Vec<SpritePlacement> = Vec::new();
    let gamesheet_label = plist_file
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("gamesheet")
        .to_string();
    let mut frame_names: Vec<String> = frames.keys().cloned().collect();
    frame_names.sort();

    // PERF-13: three passes over the sorted frame names instead of decoding one by one.
    // Pass 1 (sequential, cheap): skip non-dictionary entries and resolve sprite paths, with the
    // same issues in the same order as before. The source folder's name index is built at most
    // once, on the first frame that needs the recursive fallback.
    let name_index: OnceCell<FirstMatchNameIndex> = OnceCell::new();
    let mut resolved: Vec<(String, PathBuf)> = Vec::with_capacity(frame_names.len());
    for frame_name in frame_names {
        let Some(frame_value) = frames.get(&frame_name) else {
            continue;
        };
        if frame_value.as_dictionary().is_none() {
            issues.push(ReportIssue {
                level: ReportLevel::Warning,
                message: "frame entry is not a dictionary; skipping".to_string(),
                file: Some(frame_name.clone()),
            });
            continue;
        }

        let Some(sprite_path) = resolve_sprite_path(source_dir, &frame_name, &name_index) else {
            issues.push(ReportIssue {
                level: ReportLevel::Warning,
                message: "sprite file not found; skipping".to_string(),
                file: Some(frame_name.clone()),
            });
            continue;
        };
        resolved.push((frame_name, sprite_path));
    }

    // Pass 2 (parallel, order kept by the indexed collect): decode, clear isolated pixels and
    // compute the alpha trim, so only trimmed images are kept (same memory as before).
    let prepared: Vec<image::ImageResult<TrimResult>> = resolved
        .par_iter()
        .map(|(_, sprite_path)| {
            let sprite = image::open(sprite_path)?;
            Ok(prepare_for_packing(sprite.into_rgba8(), false))
        })
        .collect();

    // Pass 3 (sequential, sorted order): the first decode error fails the sheet as before;
    // otherwise apply the trim and frame edits, and report progress per sprite.
    for ((frame_name, _), prepared) in resolved.into_iter().zip(prepared) {
        let trim = prepared
            .map_err(|err| AppError::ParseError(format!("failed to open sprite: {err}")))?;
        let Some(frame_dict) = frames
            .get_mut(&frame_name)
            .and_then(Value::as_dictionary_mut)
        else {
            continue;
        };
        placements.push(placement_for_frame(frame_name, frame_dict, trim, false));
        on_sprite_loaded(gamesheet_label.clone());
    }

    let target_width = resolve_target_width(&placements, options.dimensions.as_ref());
    let (packed_width, packed_height) = pack_sprites_maxrects(&mut placements, target_width);
    let atlas = draw_atlas(&placements, packed_width, packed_height);
    write_texture_rects(frames, &placements);

    if !root_dict.contains_key("metadata") {
        root_dict.insert("metadata".to_string(), Value::Dictionary(Dictionary::new()));
    }
    let metadata = root_dict.get_mut("metadata").ok_or(AppError::ParseError(
        "failed to create metadata section".to_string(),
    ))?;
    let metadata_dict = metadata.as_dictionary_mut().ok_or(AppError::ParseError(
        "metadata section must be dictionary".to_string(),
    ))?;
    metadata_dict.insert(
        "size".to_string(),
        Value::String(
            format!("{{{},{} }}", packed_width.max(1), packed_height.max(1)).replace(" ", ""),
        ),
    );
    denormalize_plist_if_format2(&mut plist_root);

    let output_base_name = plist_file
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or(AppError::InvalidOperation("invalid plist file name"))?;
    save_sheet(destination_dir, output_base_name, &plist_root, &atlas)?;

    Ok((placements.len(), issues))
}

/// Same packing as [`merge_single_plist`], but sprites are supplied in memory (porter).
pub fn merge_plist_from_memory<F>(
    plist_root: &mut Value,
    sprites: &mut BTreeMap<String, RgbaImage>,
    gamesheet_label: &str,
    options: &MergerOptions,
    on_sprite_loaded: &mut F,
) -> Result<(RgbaImage, u32, u32, usize, Vec<ReportIssue>), AppError>
where
    F: FnMut(String) + Send,
{
    merge_plist_from_memory_keeping(
        plist_root,
        sprites,
        gamesheet_label,
        options,
        &|_| false,
        on_sprite_loaded,
    )
}

/// [`merge_plist_from_memory`] for a caller that changed only some sprites of a sheet (Menu
/// Maker). A sprite `untouched` names is art the caller did not make: it keeps its loose pixels,
/// and its pixels go into the atlas as they are, not through the blend the other sprites take,
/// which can move the color of a half-transparent pixel by one. Only its fully transparent border
/// is trimmed, as for every sprite.
pub fn merge_plist_from_memory_keeping<F>(
    plist_root: &mut Value,
    sprites: &mut BTreeMap<String, RgbaImage>,
    gamesheet_label: &str,
    options: &MergerOptions,
    untouched: &(dyn Fn(&str) -> bool + Sync),
    on_sprite_loaded: &mut F,
) -> Result<(RgbaImage, u32, u32, usize, Vec<ReportIssue>), AppError>
where
    F: FnMut(String) + Send,
{
    let root_dict = plist_root.as_dictionary_mut().ok_or(AppError::ParseError(
        "plist root must be a dictionary".to_string(),
    ))?;
    let frames = root_dict
        .get_mut("frames")
        .and_then(Value::as_dictionary_mut)
        .ok_or(AppError::ParseError(
            "plist missing top-level `frames` dictionary".to_string(),
        ))?;

    let mut issues: Vec<ReportIssue> = Vec::new();
    let mut placements: Vec<SpritePlacement> = Vec::new();
    let mut frame_names: Vec<String> = frames.keys().cloned().collect();
    frame_names.sort();

    let mut found: Vec<(String, RgbaImage)> = Vec::with_capacity(frame_names.len());
    for frame_name in frame_names {
        let Some(frame_value) = frames.get(&frame_name) else {
            continue;
        };
        if frame_value.as_dictionary().is_none() {
            issues.push(ReportIssue {
                level: ReportLevel::Warning,
                message: "frame entry is not a dictionary; skipping".to_string(),
                file: Some(frame_name.clone()),
            });
            continue;
        }

        let Some(sprite) = sprites.remove(&frame_name) else {
            issues.push(ReportIssue {
                level: ReportLevel::Warning,
                message: "sprite not present after in-memory split; skipping".to_string(),
                file: Some(frame_name.clone()),
            });
            continue;
        };
        found.push((frame_name, sprite));
    }

    // The pixel work runs in parallel; plist edits and progress stay in sorted frame order.
    let prepared: Vec<(String, TrimResult, bool)> = found
        .into_par_iter()
        .map(|(frame_name, sprite)| {
            let exact = untouched(&frame_name);
            let trim = prepare_for_packing(sprite, exact);
            (frame_name, trim, exact)
        })
        .collect();
    for (frame_name, trim, exact) in prepared {
        let Some(frame_dict) = frames
            .get_mut(&frame_name)
            .and_then(Value::as_dictionary_mut)
        else {
            continue;
        };
        placements.push(placement_for_frame(frame_name, frame_dict, trim, exact));
        on_sprite_loaded(gamesheet_label.to_string());
    }

    let target_width = resolve_target_width(&placements, options.dimensions.as_ref());
    let (packed_width, packed_height) = pack_sprites_maxrects(&mut placements, target_width);
    let atlas = draw_atlas(&placements, packed_width, packed_height);
    write_texture_rects(frames, &placements);

    let placed: HashSet<String> = placements
        .iter()
        .map(|placement| placement.name.clone())
        .collect();
    frames.retain(|name, _| placed.contains(name));

    if !root_dict.contains_key("metadata") {
        root_dict.insert("metadata".to_string(), Value::Dictionary(Dictionary::new()));
    }
    let metadata = root_dict.get_mut("metadata").ok_or(AppError::ParseError(
        "failed to create metadata section".to_string(),
    ))?;
    let metadata_dict = metadata.as_dictionary_mut().ok_or(AppError::ParseError(
        "metadata section must be dictionary".to_string(),
    ))?;
    metadata_dict.insert(
        "size".to_string(),
        Value::String(
            format!("{{{},{} }}", packed_width.max(1), packed_height.max(1)).replace(" ", ""),
        ),
    );
    denormalize_plist_if_format2(plist_root);

    Ok((
        atlas,
        packed_width.max(1),
        packed_height.max(1),
        placements.len(),
        issues,
    ))
}

/// Trims the transparent border, after clearing isolated pixels unless the sprite is kept `exact`.
fn prepare_for_packing(mut sprite: RgbaImage, exact: bool) -> TrimResult {
    if !exact {
        clear_orthogonally_isolated_pixels_in_place(&mut sprite);
    }
    trim_transparent_edges(Cow::Owned(sprite))
}

/// Writes a prepared sprite's geometry into its frame and queues it for packing.
///
/// The frame keeps its canvas (`spriteSourceSize`). The trim only changes `spriteSize` and moves
/// `spriteOffset`, which is measured from the middle of the canvas, so the drawing stays where it
/// was on a canvas of the same size. In the game that canvas is the size of a menu button: a
/// repack that set it to the trimmed size, as this did before, made buttons smaller. A sprite may
/// be larger than its canvas (an effect that reaches past it); the game draws it in place.
///
/// A frame without a usable canvas gets the trimmed size, the smallest canvas that holds it.
fn placement_for_frame(
    name: String,
    frame_dict: &mut Dictionary,
    trim: TrimResult,
    exact: bool,
) -> SpritePlacement {
    let image = apply_trim_to_frame_dict(frame_dict, trim);
    let width = image.width().max(1);
    let height = image.height().max(1);
    frame_dict.insert("textureRotated".to_string(), Value::Boolean(false));
    frame_dict.insert(
        "spriteSize".to_string(),
        Value::String(format!("{{{width},{height}}}")),
    );
    let canvas = frame_canvas_size(frame_dict).unwrap_or((width, height));
    set_frame_canvas_size(frame_dict, canvas);
    SpritePlacement {
        name,
        image,
        width,
        height,
        x: 0,
        y: 0,
        exact,
    }
}

fn write_texture_rects(frames: &mut Dictionary, placements: &[SpritePlacement]) {
    for placement in placements {
        let SpritePlacement {
            x,
            y,
            width,
            height,
            ..
        } = placement;
        if let Some(frame_dict) = frames
            .get_mut(&placement.name)
            .and_then(Value::as_dictionary_mut)
        {
            frame_dict.insert(
                "textureRect".to_string(),
                Value::String(format!("{{{{{x},{y}}},{{{width},{height}}}}}")),
            );
        }
    }
}

/// What `image::imageops::overlay` turns a pixel into when it lands on a clear canvas:
/// `[alpha][channel]` for the color channels, and the resulting alpha.
///
/// Its alpha blend goes through floats and truncates, so semi-transparent colors can drop by
/// one. The table is filled by that same blend, which keeps atlases bit-identical.
struct ClearCanvasBlend {
    channel: Vec<[u8; 256]>,
    alpha: [u8; 256],
}

fn clear_canvas_blend() -> &'static ClearCanvasBlend {
    static TABLE: OnceLock<ClearCanvasBlend> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut table = ClearCanvasBlend {
            channel: vec![[0; 256]; 256],
            alpha: [0; 256],
        };
        for a in 0..=u8::MAX {
            for value in 0..=u8::MAX {
                let mut canvas = Rgba([0, 0, 0, 0]);
                canvas.blend(&Rgba([value, value, value, a]));
                table.channel[usize::from(a)][usize::from(value)] = canvas.0[0];
                table.alpha[usize::from(a)] = canvas.0[3];
            }
        }
        table
    })
}

/// Draws the packed sprites. Slots never overlap, so every sprite lands on clear pixels.
fn draw_atlas(placements: &[SpritePlacement], width: u32, height: u32) -> RgbaImage {
    let mut atlas = RgbaImage::new(width.max(1), height.max(1));
    let stride = atlas.width() as usize * 4;
    let blend = clear_canvas_blend();
    let target: &mut [u8] = atlas.as_mut();
    for placement in placements {
        let row_bytes = placement.image.width() as usize * 4;
        if row_bytes == 0 {
            continue;
        }
        let first = placement.y as usize * stride + placement.x as usize * 4;
        for (row, source) in placement.image.as_raw().chunks_exact(row_bytes).enumerate() {
            let start = first + row * stride;
            let line = &mut target[start..start + row_bytes];
            if placement.exact {
                line.copy_from_slice(source);
                continue;
            }
            for (to, from) in line.chunks_exact_mut(4).zip(source.chunks_exact(4)) {
                match from[3] {
                    0 => {}
                    u8::MAX => to.copy_from_slice(from),
                    a => {
                        let channel = &blend.channel[usize::from(a)];
                        to[0] = channel[usize::from(from[0])];
                        to[1] = channel[usize::from(from[1])];
                        to[2] = channel[usize::from(from[2])];
                        to[3] = blend.alpha[usize::from(a)];
                    }
                }
            }
        }
    }
    atlas
}

fn direct_plist_files_inner(source_dir: &Path) -> Result<Vec<PathBuf>, AppError> {
    let mut files: Vec<PathBuf> = fs::read_dir(source_dir)?
        .filter_map(Result::ok)
        .filter(|entry| {
            has_extension(Path::new(&entry.file_name()), "plist") && dir_entry::is_file(entry)
        })
        .map(|entry| entry.path())
        .collect();
    files.sort();
    Ok(files)
}

fn resolve_target_width(
    placements: &[SpritePlacement],
    dimensions: Option<&DimensionOverride>,
) -> u32 {
    if let Some(value) = dimensions {
        return value.width.max(2);
    }

    if placements.is_empty() {
        return 2;
    }

    let total_area: u64 = placements
        .iter()
        .map(|placement| {
            let sw = placement.width.saturating_add(PACK_SPRITE_INTER_GAP_PX);
            let sh = placement.height.saturating_add(PACK_SPRITE_INTER_GAP_PX);
            u64::from(sw) * u64::from(sh)
        })
        .sum();
    let largest_slot_width = placements
        .iter()
        .map(|placement| placement.width.saturating_add(PACK_SPRITE_INTER_GAP_PX))
        .max()
        .unwrap_or(1);

    let sqrt_area = (total_area as f64).sqrt().ceil() as u32;
    let estimated = sqrt_area.saturating_add(2);
    estimated.max(largest_slot_width.saturating_add(2))
}

/// MaxRects bin packing (Jukka Jylhä): Best Area Fit + split-free-node + prune.
/// Each slot is `w + gap` × `h + gap` with `(x,y)` the top-left where the sprite is drawn;
/// the extra `gap` column/row is the shared transparent seam to the next rect. Atlas outer
/// margin: 1px; atlas size = max edges + 1.
fn pack_sprites_maxrects(placements: &mut [SpritePlacement], target_width: u32) -> (u32, u32) {
    placements.sort_by(|left, right| {
        let left_area = u64::from(left.width) * u64::from(left.height);
        let right_area = u64::from(right.width) * u64::from(right.height);
        right_area
            .cmp(&left_area)
            .then_with(|| right.height.cmp(&left.height))
            .then_with(|| right.width.cmp(&left.width))
    });

    let min_width = placements
        .iter()
        .map(|placement| placement.width.saturating_add(PACK_SPRITE_INTER_GAP_PX))
        .max()
        .unwrap_or(1)
        .saturating_add(2);
    let packing_width = target_width.max(min_width);

    if placements.is_empty() {
        return (2, 2);
    }

    let inner_w = packing_width.saturating_sub(2).max(1);
    const INITIAL_FREE_HEIGHT: u32 = 16_777_216;

    let mut free_rects: Vec<FreeRect> = vec![FreeRect {
        x: 1,
        y: 1,
        w: inner_w,
        h: INITIAL_FREE_HEIGHT,
    }];
    // Parallel to `free_rects`: true for rects created since the last prune
    // (split children and expansion bands). See `prune_free_list`.
    let mut is_new: Vec<bool> = vec![true];

    let mut max_right = 1_u32;
    let mut max_bottom = 1_u32;

    for placement in placements.iter_mut() {
        let pw = placement.width.saturating_add(PACK_SPRITE_INTER_GAP_PX);
        let ph = placement.height.saturating_add(PACK_SPRITE_INTER_GAP_PX);

        let mut expansions = 0_u32;
        let (px, py) = loop {
            if let Some(pos) = find_position_best_area_fit(&free_rects, pw, ph) {
                break pos;
            }
            expansions += 1;
            assert!(
                expansions < 10_000,
                "maxrects: could not place sprite {}x{} in bin width {}",
                pw,
                ph,
                packing_width
            );
            let y_band = max_bottom.max(1);
            free_rects.push(FreeRect {
                x: 1,
                y: y_band,
                w: inner_w,
                h: INITIAL_FREE_HEIGHT,
            });
            is_new.push(true);
        };

        placement.x = px;
        placement.y = py;

        max_right = max_right.max(px.saturating_add(pw));
        max_bottom = max_bottom.max(py.saturating_add(ph));

        let used = FreeRect {
            x: px,
            y: py,
            w: pw,
            h: ph,
        };

        maxrects_place_rect(&mut free_rects, &mut is_new, used);
    }

    (
        max_right.saturating_add(1).max(2),
        max_bottom.saturating_add(1).max(2),
    )
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct FreeRect {
    x: u32,
    y: u32,
    w: u32,
    h: u32,
}

/// Split every free rect that overlaps `used`, then prune. `is_new` runs parallel to
/// `free_rects`: untouched rects keep their flag, split children are marked new.
fn maxrects_place_rect(free_rects: &mut Vec<FreeRect>, is_new: &mut Vec<bool>, used: FreeRect) {
    debug_assert_eq!(free_rects.len(), is_new.len());
    let mut next: Vec<FreeRect> = Vec::with_capacity(free_rects.len());
    let mut next_is_new: Vec<bool> = Vec::with_capacity(free_rects.len());
    for (free, was_new) in free_rects.drain(..).zip(is_new.drain(..)) {
        if !free_rect_intersects(free, used) {
            next.push(free);
            next_is_new.push(was_new);
            continue;
        }
        maxrects_split_free_node(free, used, &mut next);
        next_is_new.resize(next.len(), true);
    }
    *free_rects = next;
    *is_new = next_is_new;
    prune_free_list(free_rects, is_new);
}

fn free_rect_intersects(a: FreeRect, b: FreeRect) -> bool {
    !(a.x >= b.x.saturating_add(b.w)
        || b.x >= a.x.saturating_add(a.w)
        || a.y >= b.y.saturating_add(b.h)
        || b.y >= a.y.saturating_add(a.h))
}

fn find_position_best_area_fit(
    free_rects: &[FreeRect],
    width: u32,
    height: u32,
) -> Option<(u32, u32)> {
    let mut best_area_fit: u64 = u64::MAX;
    let mut best_short_side: u32 = u32::MAX;
    let mut best_x = 0_u32;
    let mut best_y = 0_u32;
    let mut found = false;

    for free in free_rects {
        if free.w < width || free.h < height {
            continue;
        }
        let free_area = u64::from(free.w) * u64::from(free.h);
        let rect_area = u64::from(width) * u64::from(height);
        let area_fit = free_area.saturating_sub(rect_area);
        let short_side = (free.w - width).min(free.h - height);
        if area_fit < best_area_fit || (area_fit == best_area_fit && short_side < best_short_side) {
            best_area_fit = area_fit;
            best_short_side = short_side;
            best_x = free.x;
            best_y = free.y;
            found = true;
        }
    }

    if found {
        Some((best_x, best_y))
    } else {
        None
    }
}

/// Split `free` around `used` when they overlap; append new free rects to `out`.
fn maxrects_split_free_node(free: FreeRect, used: FreeRect, out: &mut Vec<FreeRect>) {
    if used.x < free.x.saturating_add(free.w) && used.x.saturating_add(used.w) > free.x {
        if used.y > free.y && used.y < free.y.saturating_add(free.h) {
            let mut new_node = free;
            new_node.h = used.y.saturating_sub(new_node.y);
            if new_node.h > 0 {
                out.push(new_node);
            }
        }
        if used.y.saturating_add(used.h) < free.y.saturating_add(free.h) {
            let mut new_node = free;
            new_node.y = used.y.saturating_add(used.h);
            new_node.h = free.y.saturating_add(free.h).saturating_sub(new_node.y);
            if new_node.h > 0 {
                out.push(new_node);
            }
        }
    }

    if used.y < free.y.saturating_add(free.h) && used.y.saturating_add(used.h) > free.y {
        if used.x > free.x && used.x < free.x.saturating_add(free.w) {
            let mut new_node = free;
            new_node.w = used.x.saturating_sub(new_node.x);
            if new_node.w > 0 {
                out.push(new_node);
            }
        }
        if used.x.saturating_add(used.w) < free.x.saturating_add(free.w) {
            let mut new_node = free;
            new_node.x = used.x.saturating_add(used.w);
            new_node.w = free.x.saturating_add(free.w).saturating_sub(new_node.x);
            if new_node.w > 0 {
                out.push(new_node);
            }
        }
    }
}

/// Drop every free rect that lies inside a *different* free rect, keeping list order.
///
/// Incremental (PERF-03): after every prune no survivor is contained in a different survivor,
/// so a rect that is not new can only have become redundant because of a rect created since
/// the last prune. Old rects are therefore checked against the new rects only; new rects are
/// checked against the whole list. The per-rect predicate (including `other != rect` for exact
/// duplicates) and the `retain` order are the same as the full all-pairs check
/// (`prune_free_list_reference`), so the free list, placements and atlas are identical, but a
/// placement costs O(n) instead of O(n²). Clears every `is_new` flag.
fn prune_free_list(free_rects: &mut Vec<FreeRect>, is_new: &mut Vec<bool>) {
    debug_assert_eq!(free_rects.len(), is_new.len());
    let all: &[FreeRect] = free_rects;
    let new_rects: Vec<FreeRect> = all
        .iter()
        .zip(is_new.iter())
        .filter(|(_, &new)| new)
        .map(|(&rect, _)| rect)
        .collect();
    let keep: Vec<bool> = all
        .iter()
        .zip(is_new.iter())
        .map(|(&rect, &new)| {
            let pool: &[FreeRect] = if new { all } else { &new_rects };
            !pool
                .iter()
                .any(|&other| other != rect && rect_contained_in(rect, other))
        })
        .collect();
    let mut keep_flags = keep.into_iter();
    free_rects.retain(|_| keep_flags.next().unwrap_or(true));
    is_new.clear();
    is_new.resize(free_rects.len(), false);
}

/// The original all-pairs prune, kept as the golden reference for `prune_free_list`.
#[cfg(test)]
fn prune_free_list_reference(free_rects: &mut Vec<FreeRect>) {
    let snapshot = free_rects.clone();
    free_rects.retain(|&rect| {
        !snapshot
            .iter()
            .any(|&other| other != rect && rect_contained_in(rect, other))
    });
}

fn rect_contained_in(inner: FreeRect, outer: FreeRect) -> bool {
    inner.x >= outer.x
        && inner.y >= outer.y
        && inner.x.saturating_add(inner.w) <= outer.x.saturating_add(outer.w)
        && inner.y.saturating_add(inner.h) <= outer.y.saturating_add(outer.h)
}

struct TrimResult {
    image: RgbaImage,
    left: u32,
    top: u32,
    right: u32,
    bottom: u32,
}

impl TrimResult {
    /// No trim: the image as is, with zero insets.
    fn untrimmed(image: RgbaImage) -> Self {
        Self {
            image,
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        }
    }
}

/// Trim fully transparent rows/columns and fold the insets into `spriteOffset`
/// (same adjustment the merger applies when packing).
pub(crate) fn apply_alpha_trim_to_frame_dict(
    frame_dict: &mut Dictionary,
    rgba: RgbaImage,
) -> RgbaImage {
    apply_trim_to_frame_dict(frame_dict, trim_transparent_edges(Cow::Owned(rgba)))
}

/// The "apply" half of [`apply_alpha_trim_to_frame_dict`]: fold an already computed trim into
/// `spriteOffset` and return the trimmed image.
fn apply_trim_to_frame_dict(frame_dict: &mut Dictionary, trimmed: TrimResult) -> RgbaImage {
    shift_sprite_offset(
        frame_dict,
        trimmed.left as f32,
        trimmed.top as f32,
        trimmed.right as f32,
        trimmed.bottom as f32,
    );
    trimmed.image
}

/// Moves `spriteOffset` by what a sprite lost on each side, so that its picture stays where it is
/// in the game. A side that grew has lost a negative amount.
pub(crate) fn shift_sprite_offset(
    frame_dict: &mut Dictionary,
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
) {
    let original_offset = get_pair_signed(frame_dict, "spriteOffset").unwrap_or((0.0, 0.0));
    let adjusted_offset = (
        original_offset.0 + (left / 2.0) - (right / 2.0),
        original_offset.1 - (top / 2.0) + (bottom / 2.0),
    );
    frame_dict.insert(
        "spriteOffset".to_string(),
        Value::String(format!(
            "{{{:.3},{:.3}}}",
            adjusted_offset.0, adjusted_offset.1
        )),
    );
}

/// Public trim used by the sprite hash index (same opaque-crop rules as merge).
pub fn trim_transparent_rgba(image: &RgbaImage) -> RgbaImage {
    trim_transparent_edges(Cow::Borrowed(image)).image
}

/// Takes the image by value or by reference: an owned image without a transparent border is
/// returned as is.
fn trim_transparent_edges(image: Cow<'_, RgbaImage>) -> TrimResult {
    let width = image.width();
    let height = image.height();
    let Some((left, top, trimmed_width, trimmed_height)) = occupied_bounds(&image) else {
        return TrimResult {
            image: RgbaImage::from_pixel(1, 1, Rgba([0, 0, 0, 0])),
            left: 0,
            top: 0,
            right: width.saturating_sub(1),
            bottom: height.saturating_sub(1),
        };
    };
    if (trimmed_width, trimmed_height) == (width, height) {
        return TrimResult::untrimmed(image.into_owned());
    }

    let cropped =
        image::imageops::crop_imm(&*image, left, top, trimmed_width, trimmed_height).to_image();
    TrimResult {
        image: cropped,
        left,
        top,
        right: width - left - trimmed_width,
        bottom: height - top - trimmed_height,
    }
}

fn get_pair_signed(dict: &Dictionary, key: &str) -> Result<(f32, f32), AppError> {
    let raw = dict
        .get(key)
        .and_then(Value::as_string)
        .ok_or_else(|| AppError::ParseError(format!("missing `{key}` in plist frame")))?;
    parse_pair_signed(raw)
}

fn parse_pair_signed(value: &str) -> Result<(f32, f32), AppError> {
    let cleaned = value.replace(['{', '}'], "");
    let mut parts = cleaned.split(',').map(str::trim);
    let x = parts
        .next()
        .ok_or_else(|| AppError::ParseError("missing x value".to_string()))?
        .parse::<f32>()
        .map_err(|_| AppError::ParseError("invalid x value".to_string()))?;
    let y = parts
        .next()
        .ok_or_else(|| AppError::ParseError("missing y value".to_string()))?
        .parse::<f32>()
        .map_err(|_| AppError::ParseError("invalid y value".to_string()))?;
    Ok((x, y))
}

/// `name_index` caches the source folder's [`FirstMatchNameIndex`] for the recursive fallback
/// (built on first need, PERF-13); it must belong to `source_dir`.
fn resolve_sprite_path(
    source_dir: &Path,
    frame_name: &str,
    name_index: &OnceCell<FirstMatchNameIndex>,
) -> Option<PathBuf> {
    let normalized = frame_name
        .replace('\\', "/")
        .trim_start_matches("./")
        .trim_start_matches('/')
        .to_string();

    let Ok(relative) = path_from_slashes(&normalized) else {
        return None;
    };
    let direct = source_dir.join(&relative);
    if direct.exists() {
        return Some(direct);
    }

    // Common case for icon-based sheets where frame keys may include `icons/` or folder prefixes.
    let mut prefixes: Vec<String> = Vec::new();
    if let Some(dir_name) = source_dir.file_name().and_then(|v| v.to_str()) {
        if !dir_name.is_empty() {
            prefixes.push(format!("{dir_name}/"));
        }
    }
    if let Some(parent_name) = source_dir
        .parent()
        .and_then(|value| value.file_name())
        .and_then(|value| value.to_str())
    {
        if !parent_name.is_empty() {
            prefixes.push(format!("{parent_name}/"));
        }
    }
    prefixes.push("icons/".to_string());
    for prefix in prefixes {
        if let Some(trimmed) = normalized.strip_prefix(&prefix) {
            if let Ok(trimmed_rel) = path_from_slashes(trimmed) {
                let trimmed_path = source_dir.join(trimmed_rel);
                if trimmed_path.exists() {
                    return Some(trimmed_path);
                }
            }
        }
    }

    if let Some(file_name_only) = normalized.rsplit('/').next() {
        if is_safe_path_segment(file_name_only) {
            let direct_filename = source_dir.join(file_name_only);
            if direct_filename.exists() {
                return Some(direct_filename);
            }
            // Same place in the probe order as the old per-frame tree walk, same answer.
            if let Some(found) = name_index
                .get_or_init(|| FirstMatchNameIndex::build(source_dir, |_| true))
                .find(file_name_only)
            {
                return Some(found.to_path_buf());
            }
        }
    }

    // Robust fallback: drop leading path segments progressively
    // (e.g. icons/foo.png, pack/icons/foo.png, etc.) until a file exists.
    let parts: Vec<&str> = normalized.split('/').filter(|p| !p.is_empty()).collect();
    if parts.len() > 1 {
        for start in 1..parts.len() {
            let remainder = parts[start..].join("/");
            if let Ok(remainder_rel) = path_from_slashes(&remainder) {
                let candidate = source_dir.join(remainder_rel);
                if candidate.exists() {
                    return Some(candidate);
                }
            }
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::image_alpha::clear_orthogonally_isolated_pixels;
    use crate::core::image_io::save_rgba_png_fast;
    use image::imageops::overlay;
    use std::thread;

    /// Small deterministic generator: the same seed gives the same list on every platform and
    /// for every `rand` version, so a failing case can be replayed exactly.
    struct Lcg(u64);

    impl Lcg {
        fn next_u32(&mut self) -> u32 {
            self.0 = self
                .0
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (self.0 >> 33) as u32
        }

        fn range(&mut self, low: u32, high_inclusive: u32) -> u32 {
            low + self.next_u32() % (high_inclusive - low + 1)
        }
    }

    fn sized_placements(sizes: &[(u32, u32)]) -> Vec<SpritePlacement> {
        sizes
            .iter()
            .enumerate()
            .map(|(index, &(width, height))| SpritePlacement {
                name: format!("frame_{index:05}"),
                image: RgbaImage::new(0, 0),
                width,
                height,
                x: 0,
                y: 0,
                exact: false,
            })
            .collect()
    }

    fn layout_of(placements: &[SpritePlacement]) -> Vec<(String, u32, u32, u32, u32)> {
        placements
            .iter()
            .map(|p| (p.name.clone(), p.x, p.y, p.width, p.height))
            .collect()
    }

    fn random_sizes(rng: &mut Lcg, count: usize, max_side: u32) -> Vec<(u32, u32)> {
        (0..count)
            .map(|_| (rng.range(1, max_side), rng.range(1, max_side)))
            .collect()
    }

    fn has_exact_duplicates(rects: &[FreeRect]) -> bool {
        rects
            .iter()
            .enumerate()
            .any(|(index, rect)| rects[index + 1..].contains(rect))
    }

    #[derive(Default)]
    struct ReferenceStats {
        expansions: usize,
    }

    /// Pre-PERF-03 `maxrects_place_rect`: split, then the full all-pairs prune.
    fn maxrects_place_rect_reference(free_rects: &mut Vec<FreeRect>, used: FreeRect) {
        let mut next: Vec<FreeRect> = Vec::new();
        for free in free_rects.drain(..) {
            if !free_rect_intersects(free, used) {
                next.push(free);
                continue;
            }
            maxrects_split_free_node(free, used, &mut next);
        }
        *free_rects = next;
        prune_free_list_reference(free_rects);
    }

    /// Pre-PERF-03 `pack_sprites_maxrects`, verbatim apart from the instrumentation: it also runs
    /// the production incremental free list in lockstep and asserts that both free lists are
    /// identical after every placement (not just the final layout).
    fn pack_sprites_maxrects_reference(
        placements: &mut [SpritePlacement],
        target_width: u32,
        stats: &mut ReferenceStats,
    ) -> (u32, u32) {
        placements.sort_by(|left, right| {
            let left_area = u64::from(left.width) * u64::from(left.height);
            let right_area = u64::from(right.width) * u64::from(right.height);
            right_area
                .cmp(&left_area)
                .then_with(|| right.height.cmp(&left.height))
                .then_with(|| right.width.cmp(&left.width))
        });

        let min_width = placements
            .iter()
            .map(|placement| placement.width.saturating_add(PACK_SPRITE_INTER_GAP_PX))
            .max()
            .unwrap_or(1)
            .saturating_add(2);
        let packing_width = target_width.max(min_width);

        if placements.is_empty() {
            return (2, 2);
        }

        let inner_w = packing_width.saturating_sub(2).max(1);
        const INITIAL_FREE_HEIGHT: u32 = 16_777_216;

        let mut free_rects: Vec<FreeRect> = vec![FreeRect {
            x: 1,
            y: 1,
            w: inner_w,
            h: INITIAL_FREE_HEIGHT,
        }];
        let mut shadow_rects = free_rects.clone();
        let mut shadow_is_new = vec![true];

        let mut max_right = 1_u32;
        let mut max_bottom = 1_u32;

        for (step, placement) in placements.iter_mut().enumerate() {
            let pw = placement.width.saturating_add(PACK_SPRITE_INTER_GAP_PX);
            let ph = placement.height.saturating_add(PACK_SPRITE_INTER_GAP_PX);

            let mut expansions = 0_u32;
            let (px, py) = loop {
                if let Some(pos) = find_position_best_area_fit(&free_rects, pw, ph) {
                    break pos;
                }
                expansions += 1;
                assert!(
                    expansions < 10_000,
                    "maxrects: could not place sprite {}x{} in bin width {}",
                    pw,
                    ph,
                    packing_width
                );
                let y_band = max_bottom.max(1);
                let band = FreeRect {
                    x: 1,
                    y: y_band,
                    w: inner_w,
                    h: INITIAL_FREE_HEIGHT,
                };
                free_rects.push(band);
                shadow_rects.push(band);
                shadow_is_new.push(true);
                stats.expansions += 1;
            };

            placement.x = px;
            placement.y = py;

            max_right = max_right.max(px.saturating_add(pw));
            max_bottom = max_bottom.max(py.saturating_add(ph));

            let used = FreeRect {
                x: px,
                y: py,
                w: pw,
                h: ph,
            };

            maxrects_place_rect_reference(&mut free_rects, used);
            maxrects_place_rect(&mut shadow_rects, &mut shadow_is_new, used);
            assert_eq!(
                shadow_rects, free_rects,
                "incremental free list diverged from the reference after placement {step}"
            );
        }

        (
            max_right.saturating_add(1).max(2),
            max_bottom.saturating_add(1).max(2),
        )
    }

    /// Packs `sizes` with the production packer and with the reference; asserts identical
    /// `(x, y)` for every placement (in the same order) and identical atlas size.
    fn assert_pack_matches_reference(
        label: &str,
        sizes: &[(u32, u32)],
        dimensions: Option<&DimensionOverride>,
    ) -> ReferenceStats {
        let mut production = sized_placements(sizes);
        let mut reference = sized_placements(sizes);
        let production_width = resolve_target_width(&production, dimensions);
        let reference_width = resolve_target_width(&reference, dimensions);
        assert_eq!(production_width, reference_width);

        let mut stats = ReferenceStats::default();
        let production_size = pack_sprites_maxrects(&mut production, production_width);
        let reference_size =
            pack_sprites_maxrects_reference(&mut reference, reference_width, &mut stats);

        assert_eq!(production_size, reference_size, "{label}: atlas size");
        assert_eq!(
            layout_of(&production),
            layout_of(&reference),
            "{label}: placements"
        );
        stats
    }

    #[test]
    fn maxrects_incremental_prune_matches_reference_on_seeded_random_lists() {
        for seed in 1_u64..=4 {
            for count in [0_usize, 1, 2, 3, 5, 13, 64, 250, 600] {
                let mut rng = Lcg(seed * 7_919 + count as u64);
                let sizes = random_sizes(&mut rng, count, 200);
                assert_pack_matches_reference(&format!("seed {seed}, n={count}"), &sizes, None);
            }
        }
    }

    #[test]
    fn maxrects_incremental_prune_matches_reference_with_many_equal_sizes() {
        let palette = [(16, 16), (32, 32), (32, 16), (16, 32), (64, 64), (8, 40)];
        for seed in 1_u64..=4 {
            let mut rng = Lcg(seed);
            let sizes: Vec<(u32, u32)> = (0..300)
                .map(|_| palette[rng.range(0, palette.len() as u32 - 1) as usize])
                .collect();
            assert_pack_matches_reference(&format!("equal sizes seed {seed}"), &sizes, None);
        }
        let all_same = vec![(24_u32, 24_u32); 400];
        assert_pack_matches_reference("400 equal sprites", &all_same, None);
    }

    #[test]
    fn maxrects_incremental_prune_matches_reference_with_expansion_bands_and_over_wide_sprite() {
        // A sprite wider than the requested width forces the min-width path.
        let narrow = DimensionOverride {
            width: 64,
            height: 64,
        };
        let mut rng = Lcg(99);
        let mut sizes = random_sizes(&mut rng, 120, 40);
        sizes.push((300, 20));
        assert_pack_matches_reference("over-wide sprite", &sizes, Some(&narrow));

        // Sprites taller than half the initial free height cannot stack in one band, so the
        // packer has to push expansion bands (the only way to reach that branch).
        let tall = 9_000_000_u32;
        let mut sizes = vec![(60_u32, tall); 3];
        sizes.extend(random_sizes(&mut rng, 80, 30));
        let stats = assert_pack_matches_reference(
            "expansion bands",
            &sizes,
            Some(&DimensionOverride {
                width: 100,
                height: 100,
            }),
        );
        assert!(stats.expansions > 0, "expected expansion bands");
    }

    #[test]
    fn maxrects_incremental_prune_matches_reference_with_dimension_override() {
        for (seed, width) in [(5_u64, 256_u32), (6, 1024), (7, 4096), (8, 2)] {
            let mut rng = Lcg(seed);
            let sizes = random_sizes(&mut rng, 300, 120);
            let dimensions = DimensionOverride { width, height: 0 };
            assert_pack_matches_reference(&format!("override {width}"), &sizes, Some(&dimensions));
        }
    }

    #[test]
    fn maxrects_incremental_prune_matches_reference_on_real_gamesheet_sizes() {
        // Frame sizes (width height per line) of the real GJ_GameSheet02-uhd plist; no pixels.
        let sizes: Vec<(u32, u32)> = include_str!("testdata/gj_gamesheet02_uhd_frame_sizes.txt")
            .lines()
            .filter_map(|line| {
                let mut parts = line.split_whitespace().map(str::parse::<u32>);
                Some((parts.next()?.ok()?, parts.next()?.ok()?))
            })
            .collect();
        assert_eq!(sizes.len(), 585);
        assert_pack_matches_reference("GJ_GameSheet02-uhd", &sizes, None);
    }

    /// The split rules practically never produce two identical free rects, so the packer tests
    /// above cannot reach the `other != rect` duplicate rule. This drives `prune_free_list`
    /// directly with exact duplicates (of old and of new rects) and with new rects that contain
    /// old ones, at random positions in the list.
    #[test]
    fn incremental_prune_matches_reference_prune_on_random_free_lists() {
        fn random_rect(rng: &mut Lcg) -> FreeRect {
            FreeRect {
                x: rng.range(0, 12),
                y: rng.range(0, 12),
                w: rng.range(1, 10),
                h: rng.range(1, 10),
            }
        }
        let mut lists_with_duplicates = 0;
        for seed in 1_u64..=2_000 {
            let mut rng = Lcg(seed);
            // Old part: a reference-pruned list, which is the incremental prune's precondition
            // (no survivor inside a different survivor; exact duplicates may remain).
            let mut old: Vec<FreeRect> = (0..rng.range(0, 25))
                .map(|_| random_rect(&mut rng))
                .collect();
            prune_free_list_reference(&mut old);

            let mut list = old.clone();
            let mut is_new = vec![false; old.len()];
            for _ in 0..rng.range(0, 10) {
                let rect = match (rng.range(0, 3), old.is_empty(), list.is_empty()) {
                    (1, false, _) => old[rng.range(0, old.len() as u32 - 1) as usize],
                    (2, false, _) => {
                        let inner = old[rng.range(0, old.len() as u32 - 1) as usize];
                        let grow_left = rng.range(0, inner.x.min(2));
                        let grow_top = rng.range(0, inner.y.min(2));
                        FreeRect {
                            x: inner.x - grow_left,
                            y: inner.y - grow_top,
                            w: inner.w + grow_left + rng.range(0, 2),
                            h: inner.h + grow_top + rng.range(0, 2),
                        }
                    }
                    (3, _, false) => list[rng.range(0, list.len() as u32 - 1) as usize],
                    _ => random_rect(&mut rng),
                };
                // New rects can sit anywhere in the list (split children replace their parent).
                let at = rng.range(0, list.len() as u32) as usize;
                list.insert(at, rect);
                is_new.insert(at, true);
            }

            if has_exact_duplicates(&list) {
                lists_with_duplicates += 1;
            }

            let mut expected = list.clone();
            prune_free_list_reference(&mut expected);
            let mut actual = list.clone();
            prune_free_list(&mut actual, &mut is_new);
            assert_eq!(actual, expected, "seed {seed}");
            assert_eq!(
                is_new,
                vec![false; actual.len()],
                "seed {seed}: flags reset"
            );
        }
        assert!(
            lists_with_duplicates > 100,
            "duplicate rule barely exercised"
        );
    }

    // ---- PERF-13 references: the pre-PERF-13 merge path, verbatim apart from the renames
    // (sequential decode, per-frame tree walk, pre-PERF-03 packer).

    /// Pre-PERF-13 `recursive_find_file_named` (the merger's own copy, deleted from production).
    fn recursive_find_file_named_reference(root: &Path, wanted_file_name: &str) -> Option<PathBuf> {
        if !is_safe_path_segment(wanted_file_name) {
            return None;
        }
        let mut stack: Vec<PathBuf> = vec![root.to_path_buf()];
        while let Some(dir) = stack.pop() {
            let entries = fs::read_dir(&dir).ok()?;
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    stack.push(path);
                    continue;
                }
                let matches = path
                    .file_name()
                    .and_then(|v| v.to_str())
                    .map(|v| v.eq_ignore_ascii_case(wanted_file_name))
                    .unwrap_or(false);
                if matches {
                    return Some(path);
                }
            }
        }
        None
    }

    /// Pre-PERF-13 `resolve_sprite_path`: the recursive fallback walks the tree per frame.
    fn resolve_sprite_path_reference(source_dir: &Path, frame_name: &str) -> Option<PathBuf> {
        let normalized = frame_name
            .replace('\\', "/")
            .trim_start_matches("./")
            .trim_start_matches('/')
            .to_string();

        let Ok(relative) = path_from_slashes(&normalized) else {
            return None;
        };
        let direct = source_dir.join(&relative);
        if direct.exists() {
            return Some(direct);
        }

        // Common case for icon-based sheets where frame keys may include `icons/` or folder prefixes.
        let mut prefixes: Vec<String> = Vec::new();
        if let Some(dir_name) = source_dir.file_name().and_then(|v| v.to_str()) {
            if !dir_name.is_empty() {
                prefixes.push(format!("{dir_name}/"));
            }
        }
        if let Some(parent_name) = source_dir
            .parent()
            .and_then(|value| value.file_name())
            .and_then(|value| value.to_str())
        {
            if !parent_name.is_empty() {
                prefixes.push(format!("{parent_name}/"));
            }
        }
        prefixes.push("icons/".to_string());
        for prefix in prefixes {
            if let Some(trimmed) = normalized.strip_prefix(&prefix) {
                if let Ok(trimmed_rel) = path_from_slashes(trimmed) {
                    let trimmed_path = source_dir.join(trimmed_rel);
                    if trimmed_path.exists() {
                        return Some(trimmed_path);
                    }
                }
            }
        }

        if let Some(file_name_only) = normalized.rsplit('/').next() {
            if is_safe_path_segment(file_name_only) {
                let direct_filename = source_dir.join(file_name_only);
                if direct_filename.exists() {
                    return Some(direct_filename);
                }
                if let Some(found) = recursive_find_file_named_reference(source_dir, file_name_only)
                {
                    return Some(found);
                }
            }
        }

        // Robust fallback: drop leading path segments progressively
        // (e.g. icons/foo.png, pack/icons/foo.png, etc.) until a file exists.
        let parts: Vec<&str> = normalized.split('/').filter(|p| !p.is_empty()).collect();
        if parts.len() > 1 {
            for start in 1..parts.len() {
                let remainder = parts[start..].join("/");
                if let Ok(remainder_rel) = path_from_slashes(&remainder) {
                    let candidate = source_dir.join(remainder_rel);
                    if candidate.exists() {
                        return Some(candidate);
                    }
                }
            }
        }

        None
    }

    /// Pre-PERF-13 `merge_single_plist`: frames decoded one by one in sorted order.
    fn merge_single_plist_reference<F>(
        source_dir: &Path,
        destination_dir: &Path,
        plist_file: &Path,
        options: &MergerOptions,
        on_sprite_loaded: &mut F,
    ) -> Result<(usize, Vec<ReportIssue>), AppError>
    where
        F: FnMut(String) + Send,
    {
        let mut plist_root = Value::from_file(plist_file)
            .map_err(|err| AppError::ParseError(format!("failed to parse plist: {err}")))?;
        normalize_plist_frames_to_format3(&mut plist_root);

        let root_dict = plist_root.as_dictionary_mut().ok_or(AppError::ParseError(
            "plist root must be a dictionary".to_string(),
        ))?;
        let frames = root_dict
            .get_mut("frames")
            .and_then(Value::as_dictionary_mut)
            .ok_or(AppError::ParseError(
                "plist missing top-level `frames` dictionary".to_string(),
            ))?;

        let mut issues: Vec<ReportIssue> = Vec::new();
        let mut placements: Vec<SpritePlacement> = Vec::new();
        let gamesheet_label = plist_file
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("gamesheet")
            .to_string();
        let mut frame_names: Vec<String> = frames.keys().cloned().collect();
        frame_names.sort();

        for frame_name in frame_names {
            let Some(frame_value) = frames.get_mut(&frame_name) else {
                continue;
            };
            let Some(frame_dict) = frame_value.as_dictionary_mut() else {
                issues.push(ReportIssue {
                    level: ReportLevel::Warning,
                    message: "frame entry is not a dictionary; skipping".to_string(),
                    file: Some(frame_name.clone()),
                });
                continue;
            };

            let sprite_path = resolve_sprite_path_reference(source_dir, &frame_name);
            if sprite_path.is_none() {
                issues.push(ReportIssue {
                    level: ReportLevel::Warning,
                    message: "sprite file not found; skipping".to_string(),
                    file: Some(frame_name.clone()),
                });
                continue;
            }
            let sprite_path = sprite_path.expect("checked is_some above");

            let sprite = image::open(&sprite_path)
                .map_err(|err| AppError::ParseError(format!("failed to open sprite: {err}")))?;
            let mut rgba = clear_orthogonally_isolated_pixels(&sprite.to_rgba8());

            const LOCKED_ALPHA_TRIM: bool = true;
            if LOCKED_ALPHA_TRIM {
                rgba = apply_alpha_trim_to_frame_dict(frame_dict, rgba);
            }

            let width = rgba.width().max(1);
            let height = rgba.height().max(1);

            frame_dict.insert("textureRotated".to_string(), Value::Boolean(false));
            frame_dict.insert(
                "spriteSize".to_string(),
                Value::String(format!("{{{},{} }}", width, height).replace(" ", "")),
            );
            // The canvas is kept, as in `placement_for_frame`. Before tm2-026 this wrote the
            // trimmed size here.
            let canvas = frame_canvas_size(frame_dict).unwrap_or((width, height));
            set_frame_canvas_size(frame_dict, canvas);

            placements.push(SpritePlacement {
                name: frame_name,
                image: rgba,
                width,
                height,
                x: 0,
                y: 0,
                exact: false,
            });
            on_sprite_loaded(gamesheet_label.clone());
        }

        let target_width = resolve_target_width(&placements, options.dimensions.as_ref());
        let (packed_width, packed_height) = pack_sprites_maxrects_reference(
            &mut placements,
            target_width,
            &mut ReferenceStats::default(),
        );
        let mut atlas = RgbaImage::from_pixel(
            packed_width.max(1),
            packed_height.max(1),
            Rgba([0, 0, 0, 0]),
        );

        for placement in &placements {
            let draw_x = placement.x;
            let draw_y = placement.y;
            overlay(
                &mut atlas,
                &placement.image,
                i64::from(draw_x),
                i64::from(draw_y),
            );

            if let Some(frame_value) = frames.get_mut(&placement.name) {
                if let Some(frame_dict) = frame_value.as_dictionary_mut() {
                    frame_dict.insert(
                        "textureRect".to_string(),
                        Value::String(
                            format!(
                                "{{{{{},{}}},{{{},{} }}}}",
                                draw_x, draw_y, placement.width, placement.height
                            )
                            .replace(" ", ""),
                        ),
                    );
                }
            }
        }

        if !root_dict.contains_key("metadata") {
            root_dict.insert("metadata".to_string(), Value::Dictionary(Dictionary::new()));
        }
        let metadata = root_dict.get_mut("metadata").ok_or(AppError::ParseError(
            "failed to create metadata section".to_string(),
        ))?;
        let metadata_dict = metadata.as_dictionary_mut().ok_or(AppError::ParseError(
            "metadata section must be dictionary".to_string(),
        ))?;
        metadata_dict.insert(
            "size".to_string(),
            Value::String(
                format!("{{{},{} }}", packed_width.max(1), packed_height.max(1)).replace(" ", ""),
            ),
        );
        denormalize_plist_if_format2(&mut plist_root);

        fs::create_dir_all(destination_dir)?;
        let output_base_name = plist_file
            .file_stem()
            .and_then(|value| value.to_str())
            .ok_or(AppError::InvalidOperation("invalid plist file name"))?;
        let output_png = destination_dir.join(format!("{output_base_name}.png"));
        let output_plist = destination_dir.join(format!("{output_base_name}.plist"));

        thread::scope(|s| {
            let png_path = &output_png;
            let plist_path = &output_plist;
            let rgba = &atlas;
            let png_handle = s.spawn(|| save_rgba_png_fast(png_path, rgba));
            plist_root
                .to_file_xml(plist_path)
                .map_err(|err| AppError::IoError(err.to_string()))?;
            match png_handle.join() {
                Ok(Ok(())) => Ok(()),
                Ok(Err(e)) => Err(e),
                Err(_) => Err(AppError::IoError("png write thread panicked".to_string())),
            }
        })?;

        Ok((placements.len(), issues))
    }

    // ---- PERF-13 fixture and tests

    fn merge_test_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tm-merger-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    /// Sprite with a transparent margin, a noisy opaque core and a few isolated pixels, so both
    /// `clear_orthogonally_isolated_pixels` and the alpha trim change it.
    fn fixture_sprite(rng: &mut Lcg) -> RgbaImage {
        let width = rng.range(6, 48);
        let height = rng.range(6, 48);
        let mut image = RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 0]));
        let (left, top) = (rng.range(0, 3), rng.range(0, 3));
        let (right, bottom) = (rng.range(0, 3), rng.range(0, 3));
        for y in top..height.saturating_sub(bottom).max(top + 1) {
            for x in left..width.saturating_sub(right).max(left + 1) {
                let value = rng.next_u32();
                // A third of the pixels are translucent: the atlas blend changes their color.
                let alpha = if rng.range(0, 2) == 0 {
                    (value >> 24) as u8
                } else {
                    255
                };
                image.put_pixel(
                    x.min(width - 1),
                    y.min(height - 1),
                    Rgba([value as u8, (value >> 8) as u8, (value >> 16) as u8, alpha]),
                );
            }
        }
        for _ in 0..3 {
            image.put_pixel(rng.range(0, width - 1), 0, Rgba([255, 255, 255, 255]));
        }
        image
    }

    fn frame_dict(width: u32, height: u32) -> Value {
        let mut frame = Dictionary::new();
        frame.insert("aliases".to_string(), Value::Array(Vec::new()));
        frame.insert(
            "spriteOffset".to_string(),
            Value::String("{1,-2}".to_string()),
        );
        frame.insert(
            "spriteSize".to_string(),
            Value::String(format!("{{{width},{height}}}")),
        );
        frame.insert(
            "spriteSourceSize".to_string(),
            Value::String(format!("{{{width},{height}}}")),
        );
        frame.insert(
            "textureRect".to_string(),
            Value::String(format!("{{{{0,0}},{{{width},{height}}}}}")),
        );
        frame.insert("textureRotated".to_string(), Value::Boolean(false));
        Value::Dictionary(frame)
    }

    /// Merger source folder: direct sprites, nested sprites only the recursive fallback finds,
    /// one name at two depths (first match wins), a case-insensitive file name, a prefixed
    /// frame key, a missing frame and a non-dictionary entry. Returns (source dir, plist).
    fn write_merge_fixture(dir: &Path) -> (PathBuf, PathBuf) {
        let source = dir.join("pack").join("sheetsrc");
        let mut rng = Lcg(2026);
        let mut frames = Dictionary::new();
        let mut put = |key: &str, file: PathBuf, rng: &mut Lcg| {
            let sprite = fixture_sprite(rng);
            fs::create_dir_all(file.parent().expect("parent")).expect("sprite dir");
            sprite.save(&file).expect("sprite png");
            frames.insert(key.to_string(), frame_dict(sprite.width(), sprite.height()));
        };
        for index in 0..16 {
            let name = format!("spr_{index:02}.png");
            put(&name, source.join(&name), &mut rng);
        }
        put(
            "nested_a.png",
            source.join("deep").join("er").join("nested_a.png"),
            &mut rng,
        );
        put(
            "nested_b.png",
            source.join("deep").join("nested_b.png"),
            &mut rng,
        );
        put("dup.png", source.join("x").join("dup.png"), &mut rng);
        let second_dup = source.join("y").join("z");
        fs::create_dir_all(&second_dup).expect("dup dir");
        fixture_sprite(&mut rng)
            .save(second_dup.join("dup.png"))
            .expect("dup png");
        put(
            "Upper_Case.png",
            source.join("q").join("upper_case.PNG"),
            &mut rng,
        );
        put(
            "icons/pref_icon.png",
            source.join("pref_icon.png"),
            &mut rng,
        );
        put(
            "foo/bar/sub2/drop.png",
            source.join("sub2").join("drop.png"),
            &mut rng,
        );
        frames.insert("missing_frame.png".to_string(), frame_dict(10, 10));
        frames.insert(
            "bad_entry.png".to_string(),
            Value::String("not a frame".to_string()),
        );

        let mut metadata = Dictionary::new();
        metadata.insert("format".to_string(), Value::Integer(3.into()));
        metadata.insert("size".to_string(), Value::String("{0,0}".to_string()));
        metadata.insert(
            "textureFileName".to_string(),
            Value::String("GJ_TestSheet-uhd.png".to_string()),
        );
        let mut root = Dictionary::new();
        root.insert("frames".to_string(), Value::Dictionary(frames));
        root.insert("metadata".to_string(), Value::Dictionary(metadata));
        let plist_path = dir.join("pack").join("GJ_TestSheet-uhd.plist");
        Value::Dictionary(root)
            .to_file_xml(&plist_path)
            .expect("fixture plist");
        (source, plist_path)
    }

    struct MergeRun {
        result: Result<(usize, Vec<ReportIssue>), String>,
        labels: Vec<String>,
        png: Option<Vec<u8>>,
        plist: Option<Vec<u8>>,
    }

    fn run_merge(use_reference: bool, source: &Path, plist: &Path, out: &Path) -> MergeRun {
        let options = MergerOptions {
            include_outside_plist_files: false,
            dimensions: None,
            sheet_concurrency: 1,
        };
        let mut labels: Vec<String> = Vec::new();
        let mut on_sprite = |label: String| labels.push(label);
        let result = if use_reference {
            merge_single_plist_reference(source, out, plist, &options, &mut on_sprite)
        } else {
            merge_one_plist_file(source, out, plist, &options, &mut on_sprite)
        };
        let stem = plist.file_stem().and_then(|s| s.to_str()).expect("stem");
        MergeRun {
            result: result.map_err(|err| err.to_string()),
            labels,
            png: fs::read(out.join(format!("{stem}.png"))).ok(),
            plist: fs::read(out.join(format!("{stem}.plist"))).ok(),
        }
    }

    #[test]
    fn merge_parallel_decode_matches_sequential_reference() {
        let dir = merge_test_dir("perf13-identical");
        let (source, plist) = write_merge_fixture(&dir);

        let new = run_merge(false, &source, &plist, &dir.join("out-new"));
        let old = run_merge(true, &source, &plist, &dir.join("out-old"));

        let (count, issues) = new.result.clone().expect("merge");
        assert_eq!(new.result, old.result, "count and issues (same order)");
        assert_eq!(new.labels, old.labels, "progress callbacks");
        assert!(new.png.is_some());
        assert_eq!(new.png, old.png, "atlas PNG bytes");
        assert_eq!(new.plist, old.plist, "plist bytes");
        assert_eq!(count, 22);
        assert_eq!(new.labels.len(), 22);
        let issue_files: Vec<Option<String>> = issues.iter().map(|i| i.file.clone()).collect();
        assert_eq!(
            issue_files,
            vec![
                Some("bad_entry.png".to_string()),
                Some("missing_frame.png".to_string())
            ]
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_decode_error_matches_sequential_reference() {
        let dir = merge_test_dir("perf13-decode-error");
        let (source, plist) = write_merge_fixture(&dir);
        fs::write(source.join("spr_07.png"), b"not a png").expect("corrupt sprite");

        let new = run_merge(false, &source, &plist, &dir.join("out-new"));
        let old = run_merge(true, &source, &plist, &dir.join("out-old"));

        assert!(new.result.is_err());
        assert_eq!(new.result, old.result, "same first error");
        assert_eq!(new.labels, old.labels, "same progress before the error");
        assert_eq!(new.png, None);
        assert_eq!(old.png, None);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_sprite_path_matches_old_walk_for_every_frame_name() {
        let dir = merge_test_dir("perf13-resolve");
        let (source, _plist) = write_merge_fixture(&dir);
        // More duplicate names at several depths.
        for (index, sub) in ["m", "m/n", "m/n/o", "p"].iter().enumerate() {
            let folder = sub
                .split('/')
                .fold(source.clone(), |path, part| path.join(part));
            fs::create_dir_all(&folder).expect("dup dir");
            for name in ["twin.png", "TWIN.png", "solo_{i}.png"] {
                let name = name.replace("{i}", &index.to_string());
                fs::write(folder.join(name), b"x").expect("dup file");
            }
        }

        let mut names: Vec<String> = vec![
            "missing.png".to_string(),
            "../spr_01.png".to_string(),
            "".to_string(),
            "icons/nested_a.png".to_string(),
            "sheetsrc/nested_b.png".to_string(),
            "pack/dup.png".to_string(),
            "a/b/c/twin.png".to_string(),
            "./deep/er/nested_a.png".to_string(),
            "\\deep\\nested_b.png".to_string(),
        ];
        let mut stack = vec![source.clone()];
        while let Some(folder) = stack.pop() {
            for entry in fs::read_dir(&folder).expect("read_dir") {
                let path = entry.expect("entry").path();
                if path.is_dir() {
                    stack.push(path);
                } else if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    names.push(name.to_string());
                    names.push(name.to_ascii_uppercase());
                }
            }
        }

        let shared_index: OnceCell<FirstMatchNameIndex> = OnceCell::new();
        for name in &names {
            let expected = resolve_sprite_path_reference(&source, name);
            assert_eq!(
                resolve_sprite_path(&source, name, &shared_index),
                expected,
                "shared index, frame {name:?}"
            );
            assert_eq!(
                resolve_sprite_path(&source, name, &OnceCell::new()),
                expected,
                "fresh index, frame {name:?}"
            );
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_builds_the_name_index_once_per_sheet() {
        use crate::core::discovery::name_index_test_hooks::walks;

        let dir = merge_test_dir("perf13-walks");
        let (source, plist) = write_merge_fixture(&dir);
        // Five frames need the recursive fallback (two nested, the duplicate, the case-insensitive
        // name and the missing frame): one walk instead of five.
        let before = walks();
        let run = run_merge(false, &source, &plist, &dir.join("out"));
        assert!(run.result.is_ok());
        assert_eq!(walks() - before, 1);

        let _ = fs::remove_dir_all(&dir);
    }
}
