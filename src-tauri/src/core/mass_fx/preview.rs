//! The Mass FX preview: the first icon of every type in the pack, before and after the style.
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
use super::pixel_art::style_shown_sprites;
use super::sprite_types::SpriteType;
use super::style::MassFxOptions;
use crate::core::contracts::phase_defaults;
use crate::core::discovery::SheetCandidate;
use crate::core::errors::AppError;
use crate::core::game_files::{discover_sheet_pairs_with_game_plist_fallback_in, GameFilesLayout};
use crate::core::glow_composite::{
    composite_whole_icon, icon_stem_from_frame_name, sprite_offset_for_frame, trimmed_sprite_anchor,
};
use crate::core::image_io::rgba_png_data_url;
use crate::core::porter::{port_source_tier_from_stem, PortSourceGraphicsTier};
use crate::core::splitter::split_sheet_candidate_memory;

/// The icon types of the game by the name their sheets start with, in the order of the game's
/// icon kit: cube, ship, ball, UFO, wave, robot, spider, swing and jetpack.
const ICON_TYPES: [&str; 9] = [
    "player",
    "ship",
    "player_ball",
    "bird",
    "dart",
    "robot",
    "spider",
    "swing",
    "jetpack",
];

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
    /// The quality of the sheet: `uhd`, `hd` or `low`.
    pub quality: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MassFxPreview {
    /// One icon of every type the pack has, in the order of the game's icon kit.
    pub icons: Vec<MassFxPreviewIcon>,
}

/// One decoded sheet of the preview.
struct Sample {
    stem: String,
    /// The frame that stands for the icon.
    frame: String,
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
/// and again. They are kept as they are in the pack, so no option of a run makes them out of date.
struct Cache {
    icons_dir: PathBuf,
    game_files: GameFilesKey,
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

/// The icon type and the number a sheet's name stands for: `player_ball_07-uhd` is number 7 of the
/// third type. `None` for a sheet that is not named like an icon of the game.
fn icon_of_stem(stem: &str) -> Option<(usize, u32)> {
    let lower = stem.to_ascii_lowercase();
    let base = lower
        .strip_suffix("-uhd")
        .or_else(|| lower.strip_suffix("-hd"))
        .unwrap_or(&lower);
    let (name, number) = base.rsplit_once('_')?;
    if !number.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let icon_type = ICON_TYPES.iter().position(|known| *known == name)?;
    Some((icon_type, number.parse().ok()?))
}

/// The sheets each picture of the preview can be made from, the wanted one first.
///
/// There is one list per icon type the pack has. The best quality comes first, then the sheets
/// that lie directly in `icons`, then the lowest number, counted from 01: the game also has a
/// `player_00` and a `player_ball_00`, which no player can pick and which go last. A pack with no
/// sheet named like an icon of the game has a single list of all its sheets, in the same order
/// but by name.
fn preview_candidates(pairs: Vec<SheetCandidate>) -> Vec<Vec<SheetCandidate>> {
    let quality_rank = |pair: &SheetCandidate| match port_source_tier_from_stem(&pair.stem) {
        PortSourceGraphicsTier::Uhd => 0u8,
        PortSourceGraphicsTier::Hd => 1,
        PortSourceGraphicsTier::Low => 2,
    };
    let sorted = |mut sheets: Vec<(u32, SheetCandidate)>| -> Vec<SheetCandidate> {
        sheets.sort_by_cached_key(|(number, pair)| {
            let depth = pair.relative_dir.components().count();
            let folder = pair.relative_dir.clone();
            let is_zero = *number == 0;
            (
                quality_rank(pair),
                depth,
                is_zero,
                *number,
                folder,
                pair.stem.clone(),
            )
        });
        sheets.into_iter().map(|(_, pair)| pair).collect()
    };
    let mut by_type: Vec<Vec<(u32, SheetCandidate)>> = vec![Vec::new(); ICON_TYPES.len()];
    let mut others = Vec::new();
    for pair in pairs {
        match icon_of_stem(&pair.stem) {
            Some((icon_type, number)) => by_type[icon_type].push((number, pair)),
            None => others.push((1, pair)),
        }
    }
    by_type.retain(|sheets| !sheets.is_empty());
    if by_type.is_empty() && !others.is_empty() {
        by_type.push(others);
    }
    by_type.into_iter().map(sorted).collect()
}

/// The frame that stands for a sheet: an icon's primary frame when it has one.
fn main_frame(sprites: &BTreeMap<String, RgbaImage>) -> Option<String> {
    let primary = |name: &&String| SpriteType::of(name) == SpriteType::Primary;
    sprites
        .keys()
        .filter(primary)
        .find(|name| icon_stem_from_frame_name(name).is_some())
        .or_else(|| sprites.keys().find(primary))
        .or_else(|| sprites.keys().next())
        .cloned()
}

/// True for the frames the picture of `frame` can be made from: itself and its icon's layers.
fn is_shown(frame: &str, name: &str) -> bool {
    name == frame
        || icon_stem_from_frame_name(frame).is_some_and(|icon| {
            icon_stem_from_frame_name(name).is_some_and(|other| other.eq_ignore_ascii_case(&icon))
        })
}

/// The icon of `frame` as the game shows it: its layers stacked, or the frame alone. The glow
/// outline, which the game only draws for players who switch it on, is part of it when
/// `with_glow` is set. The second and third values are a point of the picture that stays put when
/// the frames grow.
fn icon_picture(
    sprites: &BTreeMap<String, RgbaImage>,
    plist_root: &Value,
    frame: &str,
    with_glow: bool,
) -> Option<(RgbaImage, f32, f32)> {
    // The anchor is the icon's origin in the game, which padding a frame does not move.
    if let Ok(Some(stacked)) = composite_whole_icon(sprites, plist_root, frame, with_glow) {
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
) -> Result<Cache, AppError> {
    let pairs =
        discover_sheet_pairs_with_game_plist_fallback_in(icons_dir, layout, Path::new("icons"))?;
    let splitter = phase_defaults().splitter;
    let load = |pair: SheetCandidate| -> Option<Sample> {
        // A sheet that cannot be read is left out of the preview; a run reports it.
        let split = split_sheet_candidate_memory(&pair, &splitter, || {}).ok()?;
        Some(Sample {
            frame: main_frame(&split.sprites)?,
            stem: pair.stem,
            plist_root: split.plist_root,
            sprites: split.sprites,
        })
    };
    // Of each list, the first sheet that has an icon. No other sheet is decoded.
    let samples = preview_candidates(pairs)
        .into_iter()
        .filter_map(|sheets| sheets.into_iter().find_map(load))
        .collect();
    Ok(Cache {
        icons_dir: icons_dir.to_path_buf(),
        game_files,
        samples: Arc::new(samples),
    })
}

/// The first icon of every type in the pack in `input_dir`, with and without the style of
/// `options`; [`preview_candidates`] says which one is the first. `refresh` reads the sheets from
/// disk again; so does another pack, or a change of where the game's files are.
pub fn mass_fx_preview(
    input_dir: &Path,
    options: &MassFxOptions,
    refresh: bool,
    layout: &GameFilesLayout,
) -> Result<MassFxPreview, AppError> {
    let icons_dir = icons_dir_of(input_dir)?;
    let game_files = GameFilesKey::of(layout);
    let samples = {
        let mut cache = CACHE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let reusable = cache.as_ref().is_some_and(|cache| {
            !refresh && cache.icons_dir == icons_dir && cache.game_files == game_files
        });
        if !reusable {
            *cache = Some(load_samples(&icons_dir, layout, game_files)?);
        }
        let cache = cache.as_ref().expect("the cache was just filled");
        Arc::clone(&cache.samples)
    };

    let with_glow = options.sprite_types.glow;
    let mut icons = Vec::with_capacity(samples.len());
    let mut left_out = false;
    for sample in samples.iter() {
        let frame = sample.frame.as_str();
        let mut styled = sample.sprites.clone();
        let mut styled_plist = sample.plist_root.clone();
        let Ok((pixel_art, _)) = style_shown_sprites(
            &mut styled,
            &mut styled_plist,
            &options.style,
            pixel_scale_for_stem(options, &sample.stem),
            options.pixel_art,
            |name| skips_frame(options, name),
            |name| is_shown(frame, name),
        ) else {
            // Too large with this style. A run leaves the sheet out too, and warns about it.
            left_out = true;
            continue;
        };
        let (Some(before), Some(after)) = (
            icon_picture(&sample.sprites, &sample.plist_root, frame, with_glow),
            icon_picture(&styled, &styled_plist, frame, with_glow),
        ) else {
            continue;
        };
        let (before, after) = aligned(before, after);
        icons.push(MassFxPreviewIcon {
            sheet: sample.stem.clone(),
            frame: frame.to_string(),
            width: after.width(),
            height: after.height(),
            before: rgba_png_data_url(&before)?,
            after: rgba_png_data_url(&after)?,
            pixel_art: pixel_art.is_pixel_art(),
            block: pixel_art.block,
            quality: quality_name(port_source_tier_from_stem(&sample.stem)),
        });
    }
    if left_out && icons.is_empty() {
        return Err(StyleTooLarge.into());
    }
    Ok(MassFxPreview { icons })
}
