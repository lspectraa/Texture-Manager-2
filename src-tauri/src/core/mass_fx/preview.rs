//! The Mass FX preview: a few icons of the pack, before and after the style.
//!
//! It runs the code of the batch on the sheets it shows, so what it shows is what a run writes.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use image::RgbaImage;
use plist::Value;
use serde::Serialize;

use super::batch::{icons_dir_of, pixel_scale_for_stem, skips_frame};
use super::memory::StyleTooLarge;
use super::pixel_art::style_sheet_sprites;
use super::style::MassFxOptions;
use crate::core::contracts::phase_defaults;
use crate::core::discovery::SheetCandidate;
use crate::core::errors::AppError;
use crate::core::game_files::{discover_sheet_pairs_with_game_plist_fallback_in, GameFilesLayout};
use crate::core::glow_composite::{
    composite_icon_layers_for_glow, icon_stem_from_frame_name, sprite_offset_for_frame,
    trimmed_sprite_anchor,
};
use crate::core::image_io::rgba_png_data_url;
use crate::core::porter::{port_source_tier_from_stem, PortSourceGraphicsTier};
use crate::core::splitter::split_sheet_candidate_memory;

/// Most icons one preview shows.
pub const MAX_PREVIEW_ICONS: usize = 12;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MassFxPreviewIcon {
    /// The sheet the icon is in, without its extension.
    pub sheet: String,
    /// The frame shown; an icon with several layers is shown as the game stacks them.
    pub frame: String,
    /// PNG data URLs of the same size, with the icon at the same place in both.
    pub before: String,
    pub after: String,
    pub width: u32,
    pub height: u32,
    /// The sheet was drawn as pixel art, with blocks this many pixels wide.
    pub pixel_art: bool,
    pub block: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MassFxPreview {
    pub icons: Vec<MassFxPreviewIcon>,
    /// How many sheets of the previewed quality the pack has.
    pub sheet_count: usize,
    /// Index of the first sheet shown, for the next request to move on from.
    pub offset: usize,
    /// The quality previewed: `uhd`, `hd` or `low`.
    pub quality: &'static str,
}

/// One decoded sheet of the preview.
struct Sample {
    stem: String,
    plist_root: Value,
    sprites: BTreeMap<String, RgbaImage>,
}

/// What of the game files decides which sheets a pack has: a sheet without a plist of its own
/// takes the game's, so the folders the game is looked for in count, and whether it is there.
#[derive(PartialEq, Eq)]
struct GameFilesKey {
    folders: [PathBuf; 7],
    game_found: bool,
}

impl GameFilesKey {
    fn of(layout: &GameFilesLayout) -> Self {
        // Every folder of the layout, so that a folder added to it cannot be left out here.
        let GameFilesLayout {
            root,
            geometry_dash_dir,
            resources,
            geode_resources,
            geode_unzipped,
            current_split,
            legacy,
        } = layout;
        Self {
            folders: [
                root,
                geometry_dash_dir,
                resources,
                geode_resources,
                geode_unzipped,
                current_split,
                legacy,
            ]
            .map(Clone::clone),
            game_found: layout.geometry_dash_found(),
        }
    }
}

/// The sheets the last preview decoded: a slider that is dragged asks for the same icons again
/// and again.
struct Cache {
    icons_dir: PathBuf,
    game_files: GameFilesKey,
    offset: usize,
    limit: usize,
    sheet_count: usize,
    quality: &'static str,
    samples: Arc<Vec<Sample>>,
}

static CACHE: Mutex<Option<Cache>> = Mutex::new(None);

fn quality_name(tier: PortSourceGraphicsTier) -> &'static str {
    match tier {
        PortSourceGraphicsTier::Uhd => "uhd",
        PortSourceGraphicsTier::Hd => "hd",
        PortSourceGraphicsTier::Low => "low",
    }
}

/// The sheets of the best quality the pack has, by name.
fn best_quality_sheets(mut pairs: Vec<SheetCandidate>) -> (Vec<SheetCandidate>, &'static str) {
    let rank = |tier: PortSourceGraphicsTier| match tier {
        PortSourceGraphicsTier::Uhd => 0,
        PortSourceGraphicsTier::Hd => 1,
        PortSourceGraphicsTier::Low => 2,
    };
    let best = pairs
        .iter()
        .map(|pair| port_source_tier_from_stem(&pair.stem))
        .min_by_key(|tier| rank(*tier))
        .unwrap_or(PortSourceGraphicsTier::Uhd);
    pairs.retain(|pair| rank(port_source_tier_from_stem(&pair.stem)) == rank(best));
    pairs.sort_by(|a, b| a.stem.cmp(&b.stem));
    (pairs, quality_name(best))
}

fn is_layer_frame(lower: &str) -> bool {
    let base = lower.strip_suffix(".png").unwrap_or(lower);
    base.contains("_glow_")
        || base.ends_with("_2_001")
        || base.ends_with("_3_001")
        || base.ends_with("_extra_001")
}

/// The frame of a sheet the preview shows: an icon's primary frame when it has one.
fn shown_frame(sprites: &BTreeMap<String, RgbaImage>, options: &MassFxOptions) -> Option<String> {
    let styled = |name: &&String| !skips_frame(options, name);
    sprites
        .keys()
        .filter(styled)
        .find(|name| {
            !is_layer_frame(&name.to_ascii_lowercase()) && icon_stem_from_frame_name(name).is_some()
        })
        .or_else(|| sprites.keys().find(styled))
        .cloned()
}

/// The icon of `frame` as the game shows it: its layers stacked, or the frame alone. The second
/// and third values are a point of the picture that stays put when the frames grow.
fn icon_picture(
    sprites: &BTreeMap<String, RgbaImage>,
    plist_root: &Value,
    frame: &str,
) -> Option<(RgbaImage, f32, f32)> {
    // The anchor is the icon's origin in the game, which padding a frame does not move.
    if let Ok(Some(stacked)) = composite_icon_layers_for_glow(sprites, plist_root, frame) {
        return Some(stacked);
    }
    let picture = sprites.get(frame)?.clone();
    let offset = sprite_offset_for_frame(plist_root, frame);
    let (anchor_x, anchor_y) = trimmed_sprite_anchor(picture.width(), picture.height(), offset);
    Some((picture, anchor_x, anchor_y))
}

/// Both pictures on canvases of one size, with their fixed points at the same place.
fn aligned(
    before: (RgbaImage, f32, f32),
    after: (RgbaImage, f32, f32),
) -> (RgbaImage, RgbaImage) {
    let (before, bx, by) = before;
    let (after, ax, ay) = after;
    let left = bx.max(ax).ceil();
    let top = by.max(ay).ceil();
    let right = (before.width() as f32 - bx).max(after.width() as f32 - ax).ceil();
    let bottom = (before.height() as f32 - by).max(after.height() as f32 - ay).ceil();
    let (width, height) = ((left + right).max(1.0) as u32, (top + bottom).max(1.0) as u32);
    let place = |picture: &RgbaImage, x: f32, y: f32| {
        let mut canvas = RgbaImage::new(width, height);
        image::imageops::replace(
            &mut canvas,
            picture,
            (left - x).round() as i64,
            (top - y).round() as i64,
        );
        canvas
    };
    (place(&before, bx, by), place(&after, ax, ay))
}

fn load_samples(
    icons_dir: &Path,
    layout: &GameFilesLayout,
    game_files: GameFilesKey,
    offset: usize,
    limit: usize,
) -> Result<Cache, AppError> {
    let pairs =
        discover_sheet_pairs_with_game_plist_fallback_in(icons_dir, layout, Path::new("icons"))?;
    let (pairs, quality) = best_quality_sheets(pairs);
    let sheet_count = pairs.len();
    let offset = if sheet_count == 0 { 0 } else { offset % sheet_count };
    let splitter = phase_defaults().splitter;
    let mut samples = Vec::new();
    for pair in pairs.iter().cycle().skip(offset).take(limit.min(sheet_count)) {
        // A sheet that cannot be read is left out of the preview; a run reports it.
        let Ok(split) = split_sheet_candidate_memory(pair, &splitter, || {}) else {
            continue;
        };
        samples.push(Sample {
            stem: pair.stem.clone(),
            plist_root: split.plist_root,
            sprites: split.sprites,
        });
    }
    Ok(Cache {
        icons_dir: icons_dir.to_path_buf(),
        game_files,
        offset,
        limit,
        sheet_count,
        quality,
        samples: Arc::new(samples),
    })
}

/// Up to `limit` icons of the pack in `input_dir`, starting at sheet `offset`, with and without
/// the style of `options`. `refresh` reads the sheets from disk again; so does another pack,
/// another page, or a change of where the game's files are.
pub fn mass_fx_preview(
    input_dir: &Path,
    options: &MassFxOptions,
    offset: usize,
    limit: usize,
    refresh: bool,
    layout: &GameFilesLayout,
) -> Result<MassFxPreview, AppError> {
    let icons_dir = icons_dir_of(input_dir)?;
    let limit = limit.clamp(1, MAX_PREVIEW_ICONS);
    let game_files = GameFilesKey::of(layout);
    let (samples, sheet_count, offset, quality) = {
        let mut cache = CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let reusable = cache.as_ref().is_some_and(|cache| {
            !refresh
                && cache.icons_dir == icons_dir
                && cache.game_files == game_files
                && cache.limit == limit
                && cache.offset == offset % cache.sheet_count.max(1)
        });
        if !reusable {
            *cache = Some(load_samples(&icons_dir, layout, game_files, offset, limit)?);
        }
        let cache = cache.as_ref().expect("the cache was just filled");
        (
            Arc::clone(&cache.samples),
            cache.sheet_count,
            cache.offset,
            cache.quality,
        )
    };

    let mut icons = Vec::with_capacity(samples.len());
    let mut too_large = None;
    for sample in samples.iter() {
        let Some(frame) = shown_frame(&sample.sprites, options) else {
            continue;
        };
        let mut styled = sample.sprites.clone();
        let mut styled_plist = sample.plist_root.clone();
        let pixel_art = match style_sheet_sprites(
            &mut styled,
            &mut styled_plist,
            &options.style,
            pixel_scale_for_stem(options, &sample.stem),
            options.pixel_art,
            |name| skips_frame(options, name),
        ) {
            Ok((pixel_art, _)) => pixel_art,
            // A run leaves the sheet out too, and warns about it.
            Err(error) => {
                too_large = Some(error);
                continue;
            }
        };
        let (Some(before), Some(after)) = (
            icon_picture(&sample.sprites, &sample.plist_root, &frame),
            icon_picture(&styled, &styled_plist, &frame),
        ) else {
            continue;
        };
        let (before, after) = aligned(before, after);
        icons.push(MassFxPreviewIcon {
            sheet: sample.stem.clone(),
            frame,
            width: after.width(),
            height: after.height(),
            before: rgba_png_data_url(&before)?,
            after: rgba_png_data_url(&after)?,
            pixel_art: pixel_art.is_pixel_art(),
            block: pixel_art.block,
        });
    }
    if let Some(StyleTooLarge) = too_large.filter(|_| icons.is_empty()) {
        return Err(StyleTooLarge.into());
    }
    Ok(MassFxPreview {
        icons,
        sheet_count,
        offset,
        quality,
    })
}
