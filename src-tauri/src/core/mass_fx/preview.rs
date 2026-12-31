//! The Mass FX preview: the first icon of every type in the pack, before and after the style.
//!
//! It runs the code of the batch on the sheets it shows, so what it shows is what a run writes.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use image::RgbaImage;
use plist::Value;
use serde::Serialize;

use super::batch::{icons_dir_of, pixel_scale_for_stem, skips_frame};
use super::custom_patterns;
use super::memory::StyleTooLarge;
use super::pixel_art::{KeptSheet, PixelArt};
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
    /// PNG data URLs of the same size, with the icon at the same place in both. `before` is empty
    /// when the picture without the style was not asked for.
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

/// A picture of an icon and the point of it that stays put when its frames grow.
type Picture = (RgbaImage, f32, f32);

/// Where the picture without the style lies on the canvas it shares with the styled one: the
/// size of the canvas, and the corner the picture is put at.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Placement {
    width: u32,
    height: u32,
    x: i64,
    y: i64,
}

/// One decoded sheet of the preview, and what the preview makes of it whatever the style is.
struct Sample {
    stem: String,
    /// The frame that stands for the icon.
    frame: String,
    plist_root: Value,
    sheet: KeptSheet,
    /// The icon without the style, with and without its glow outline. `None` inside for an icon
    /// no picture can be made of.
    before: [OnceLock<Option<Picture>>; 2],
    /// The picture without the style as it was last sent, for each of the two. The style only
    /// moves it when a frame grows, so most steps of a slider ask for the same one again.
    before_sent: [Mutex<Option<(Placement, String)>>; 2],
}

impl Sample {
    fn new(
        stem: String,
        frame: String,
        plist_root: Value,
        sprites: BTreeMap<String, RgbaImage>,
    ) -> Self {
        Self {
            stem,
            frame,
            plist_root,
            sheet: KeptSheet::new(sprites),
            before: [OnceLock::new(), OnceLock::new()],
            before_sent: [Mutex::new(None), Mutex::new(None)],
        }
    }

    /// The icon as the pack has it.
    fn before(&self, with_glow: bool) -> Option<&Picture> {
        let frames = self.sheet.frames();
        self.before[usize::from(with_glow)]
            .get_or_init(|| icon_picture(frames, &self.plist_root, &self.frame, with_glow))
            .as_ref()
    }

    /// The data URL of the picture without the style, placed as `placement` says.
    fn before_url(&self, with_glow: bool, placement: Placement) -> Result<String, AppError> {
        let Some((picture, _, _)) = self.before(with_glow) else {
            return Ok(String::new());
        };
        let sent = &self.before_sent[usize::from(with_glow)];
        let mut sent = sent.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some((_, url)) = sent.as_ref().filter(|(placed, _)| *placed == placement) {
            return Ok(url.clone());
        }
        let url = rgba_png_data_url(&placement.put(picture))?;
        *sent = Some((placement, url.clone()));
        Ok(url)
    }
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

impl Placement {
    /// `picture` on a canvas of the shared size, at its place.
    fn put(self, picture: &RgbaImage) -> RgbaImage {
        let mut canvas = RgbaImage::new(self.width, self.height);
        image::imageops::replace(&mut canvas, picture, self.x, self.y);
        canvas
    }
}

/// Where both pictures lie on canvases of one size, with their fixed points at the same place:
/// first the picture without the style, then the one with it.
fn aligned(before: &Picture, after: &Picture) -> (Placement, Placement) {
    let (before, bx, by) = before;
    let (after, ax, ay) = after;
    let left = bx.max(*ax).ceil();
    let top = by.max(*ay).ceil();
    let right = (before.width() as f32 - bx)
        .max(after.width() as f32 - ax)
        .ceil();
    let bottom = (before.height() as f32 - by)
        .max(after.height() as f32 - ay)
        .ceil();
    let (width, height) = (
        (left + right).max(1.0) as u32,
        (top + bottom).max(1.0) as u32,
    );
    let place = |x: f32, y: f32| Placement {
        width,
        height,
        x: (left - x).round() as i64,
        y: (top - y).round() as i64,
    };
    (place(*bx, *by), place(*ax, *ay))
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
        let frame = main_frame(&split.sprites)?;
        Some(Sample::new(
            pair.stem,
            frame,
            split.plist_root,
            split.sprites,
        ))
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

/// What became of one sheet of the preview.
enum Drawn {
    Icon(MassFxPreviewIcon),
    /// Too large with this style. A run leaves the sheet out too, and warns about it.
    TooLarge,
    /// No picture can be made of it.
    Nothing,
}

/// The icon of `sample` with the style of `options`, and without it when `with_before` is set.
fn draw_sample(
    sample: &Sample,
    options: &MassFxOptions,
    with_before: bool,
) -> Result<Drawn, AppError> {
    let frame = sample.frame.as_str();
    let with_glow = options.sprite_types.glow;
    let mut styled_plist = sample.plist_root.clone();
    let Ok((mut styled, pixel_art)) = sample.sheet.styled(
        &mut styled_plist,
        &options.style,
        pixel_scale_for_stem(options, &sample.stem),
        options.pixel_art,
        |name| skips_frame(options, name),
        |name| is_shown(frame, name),
    ) else {
        return Ok(Drawn::TooLarge);
    };
    // The layers of the icon the style is not drawn on are part of its picture as they are.
    for (name, sprite) in sample.sheet.frames() {
        if is_shown(frame, name) && !styled.contains_key(name) {
            styled.insert(name.clone(), sprite.clone());
        }
    }
    let (Some(before), Some(after)) = (
        sample.before(with_glow),
        icon_picture(&styled, &styled_plist, frame, with_glow),
    ) else {
        return Ok(Drawn::Nothing);
    };
    let (before_at, after_at) = aligned(before, &after);
    let PixelArt { block, .. } = pixel_art;
    Ok(Drawn::Icon(MassFxPreviewIcon {
        sheet: sample.stem.clone(),
        frame: frame.to_string(),
        width: after_at.width,
        height: after_at.height,
        before: if with_before {
            sample.before_url(with_glow, before_at)?
        } else {
            String::new()
        },
        after: rgba_png_data_url(&after_at.put(&after.0))?,
        pixel_art: pixel_art.is_pixel_art(),
        block,
        quality: quality_name(port_source_tier_from_stem(&sample.stem)),
    }))
}

/// The first icon of every type in the pack in `input_dir`, with and without the style of
/// `options`; [`preview_candidates`] says which one is the first. `refresh` reads the sheets from
/// disk again; so does another pack, or a change of where the game's files are.
///
/// The tool asks through [`mass_fx_preview_of`]; the tests and benchmarks ask for both pictures.
#[cfg(test)]
pub fn mass_fx_preview(
    input_dir: &Path,
    options: &MassFxOptions,
    refresh: bool,
    layout: &GameFilesLayout,
) -> Result<MassFxPreview, AppError> {
    mass_fx_preview_of(input_dir, options, refresh, layout, true)
}

/// [`mass_fx_preview`], with the pictures without the style only when `with_before` is set: a
/// view that does not show them does not have to wait for them.
pub fn mass_fx_preview_of(
    input_dir: &Path,
    options: &MassFxOptions,
    refresh: bool,
    layout: &GameFilesLayout,
    with_before: bool,
) -> Result<MassFxPreview, AppError> {
    use rayon::prelude::*;

    // The images are looked up for every picture: the sheets that are kept have no style on them,
    // so a pattern that was removed or added since shows at once.
    let options = &custom_patterns::resolve(options, &layout.root).options;
    let icons_dir = icons_dir_of(input_dir)?;
    let game_files = GameFilesKey::of(layout);
    let samples = {
        let mut cache = CACHE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let reusable = cache.as_ref().is_some_and(|cache| {
            !refresh && cache.icons_dir == icons_dir && cache.game_files == game_files
        });
        if !reusable {
            *cache = Some(load_samples(&icons_dir, layout, game_files)?);
        }
        let cache = cache.as_ref().expect("the cache was just filled");
        Arc::clone(&cache.samples)
    };

    // One sheet per thread, and the frames of a sheet on the threads that are free. Nothing that
    // holds drawing memory waits for another thread, so the limit on that memory still holds.
    let drawn = samples
        .par_iter()
        .map(|sample| draw_sample(sample, options, with_before))
        .collect::<Result<Vec<Drawn>, AppError>>()?;
    let left_out = drawn.iter().any(|drawn| matches!(drawn, Drawn::TooLarge));
    let icons: Vec<MassFxPreviewIcon> = drawn
        .into_iter()
        .filter_map(|drawn| match drawn {
            Drawn::Icon(icon) => Some(icon),
            Drawn::TooLarge | Drawn::Nothing => None,
        })
        .collect();
    if left_out && icons.is_empty() {
        return Err(StyleTooLarge.into());
    }
    Ok(MassFxPreview { icons })
}
