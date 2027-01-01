//! Icon FX: the style of a run on the sprites of the one icon the Icon Editor has open.
//!
//! It draws with the code of the batch, at the icon's own size: a pixel of the style is a pixel of
//! the icon, whatever the quality of its sheet. The options' `scale_with_quality` is for a run,
//! which has every quality of an icon to match, and is not read here. No file of the icon is read or
//! written: the editor sends the sprites as it shows them, edits that are not saved yet included,
//! and keeps what it gets back until the user saves.
//!
//! The editor sends the sprites once. The answer names them with a token, and while the style
//! is changed the editor sends only that: the sprites are not sent, decoded and cleared of loose
//! pixels again for every step of a slider.

use std::path::Path;
use std::sync::{Arc, Mutex};

use image::RgbaImage;
use plist::{Dictionary, Value};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::batch::skips_frame;
use super::custom_patterns;
use super::pixel_art::KeptSheet;
use super::style::MassFxOptions;
use crate::core::errors::AppError;
use crate::core::glow_composite::sprite_offset_for_frame;
use crate::core::icon_editor::{IconEditorPoint, IconEditorSize};
use crate::core::image_io::rgba_png_data_url;
use crate::core::safe_fs::decode_png_data_url;

/// One sprite of the icon, under the name of its frame in the sheet.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconFxSprite {
    pub name: String,
    pub png_data_url: String,
}

/// How many rows and columns at each edge of a sprite have nothing on them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconFxEdges {
    pub left: u32,
    pub top: u32,
    pub right: u32,
    pub bottom: u32,
}

impl IconFxEdges {
    /// The edges of `image` that are fully see-through, as the editor reads them from a canvas
    /// (`trimTransparentEdgesFromCanvas`): a sprite with nothing on it keeps its first pixel.
    ///
    /// ADR (tm2-022): the editor read every styled sprite back from its canvas to find these,
    /// for each picture of the preview. The engine has the pixels at hand and sends the answer.
    pub fn of(image: &RgbaImage) -> Self {
        let (width, height) = image.dimensions();
        let stride = width as usize * 4;
        let pixels = image.as_raw();
        let row_shows = |y: u32| {
            let row = &pixels[y as usize * stride..(y as usize + 1) * stride];
            row.iter().skip(3).step_by(4).any(|&alpha| alpha != 0)
        };
        let Some(first) = (0..height).find(|&y| row_shows(y)) else {
            return Self {
                left: 0,
                top: 0,
                right: width.saturating_sub(1),
                bottom: height.saturating_sub(1),
            };
        };
        let last = (first..height)
            .rev()
            .find(|&y| row_shows(y))
            .unwrap_or(first);
        let column_shows =
            |x: u32| (first..=last).any(|y| pixels[y as usize * stride + x as usize * 4 + 3] != 0);
        let left = (0..width).find(|&x| column_shows(x)).unwrap_or(0);
        let right = (left..width)
            .rev()
            .find(|&x| column_shows(x))
            .unwrap_or(left);
        Self {
            left,
            top: first,
            right: width - (right + 1),
            bottom: height - (last + 1),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconFxStyledSprite {
    pub name: String,
    pub png_data_url: String,
    pub size: IconEditorSize,
    /// What to add to the frame's `spriteOffset` so that the icon keeps its place: a sprite grows
    /// by what the style needs on each side, which is not the same on all of them.
    pub offset_shift: IconEditorPoint,
    /// The empty edges of the picture, which the editor cuts off to show it.
    pub trim: IconFxEdges,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconFxResult {
    /// The sprites that got the style. Those of a type that is switched off are not among them.
    pub sprites: Vec<IconFxStyledSprite>,
    /// The icon was drawn as pixel art, with blocks this many pixels wide.
    pub pixel_art: bool,
    pub block: u32,
}

/// What the engine says to the editor's question.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconFxAnswer {
    /// Names the sprites the question was about. Sent instead of them, it asks about them again.
    pub token: String,
    /// `None` when the question had only a token and the engine no longer holds its sprites: the
    /// editor asks again and sends them.
    pub result: Option<IconFxResult>,
}

/// How many icons' sprites the engine holds for their tokens. The editor has one icon open; an
/// edit of it makes a new set, and undo goes back to the one before.
pub const KEPT_ICONS_MAX: usize = 4;

/// The sprites of the icons last asked about, the latest first, each under its token.
static KEPT_ICONS: Mutex<Vec<(String, Arc<KeptSheet>)>> = Mutex::new(Vec::new());

fn kept_icons() -> std::sync::MutexGuard<'static, Vec<(String, Arc<KeptSheet>)>> {
    // An entry is whole before it is put in, so what a thread that panicked left is sound.
    KEPT_ICONS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The token of `sprites`: the same for the same names and pictures, whoever sends them.
fn token_of(sprites: &[IconFxSprite]) -> String {
    let mut hasher = Sha256::new();
    for sprite in sprites {
        for part in [&sprite.name, &sprite.png_data_url] {
            hasher.update((part.len() as u64).to_le_bytes());
            hasher.update(part.as_bytes());
        }
    }
    let digest = hasher.finalize();
    digest[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// The sprites as pictures, under the names of their frames.
fn decoded(sprites: &[IconFxSprite]) -> Result<KeptSheet, AppError> {
    use rayon::prelude::*;

    let pictures = sprites
        .par_iter()
        .map(|sprite| {
            let png = decode_png_data_url(&sprite.png_data_url)?;
            let image = image::load_from_memory(&png).map_err(|err| {
                AppError::ParseError(format!("failed to decode png image: {err}"))
            })?;
            Ok((sprite.name.clone(), image.into_rgba8()))
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    // In the order they were sent: of two sprites with one name the later one counts.
    Ok(KeptSheet::new(pictures.into_iter().collect()))
}

/// The sprites of `token`, when the engine holds them. They move to the front of the line.
fn kept(token: &str) -> Option<Arc<KeptSheet>> {
    let mut icons = kept_icons();
    let position = icons.iter().position(|(known, _)| known == token)?;
    icons[..=position].rotate_right(1);
    Some(Arc::clone(&icons[0].1))
}

fn keep(token: &str, sheet: KeptSheet) -> Arc<KeptSheet> {
    let sheet = Arc::new(sheet);
    let mut icons = kept_icons();
    icons.retain(|(known, _)| known != token);
    icons.insert(0, (token.to_string(), Arc::clone(&sheet)));
    icons.truncate(KEPT_ICONS_MAX);
    sheet
}

/// The style of `options` on the sprites of an icon, at the icon's own size. The custom patterns it
/// uses are those of the app folder `root`.
///
/// The icon is `sprites` when they are sent, and else the sprites the engine holds for `token`.
/// When it holds none, the answer has no result and the editor sends the sprites.
pub fn draw_icon_fx(
    sprites: Option<&[IconFxSprite]>,
    token: Option<&str>,
    options: &MassFxOptions,
    root: &Path,
) -> Result<IconFxAnswer, AppError> {
    let resolved = custom_patterns::resolve(options, root);
    resolved.ensure_changes_something()?;
    let options = &resolved.options;
    let (token, sheet) = match (sprites, token) {
        (Some(sprites), _) => {
            let token = token_of(sprites);
            let sheet = match kept(&token) {
                Some(sheet) => sheet,
                None => keep(&token, decoded(sprites)?),
            };
            (token, sheet)
        }
        (None, Some(token)) => match kept(token) {
            Some(sheet) => (token.to_string(), sheet),
            None => {
                return Ok(IconFxAnswer {
                    token: token.to_string(),
                    result: None,
                })
            }
        },
        (None, None) => {
            return Err(AppError::InvalidOperation(
                "icon fx needs the sprites of the icon or their token",
            ))
        }
    };
    Ok(IconFxAnswer {
        token,
        result: Some(styled(&sheet, options)?),
    })
}

/// `sprites` with the style of `options`, as [`draw_icon_fx`] draws them: loose pixels are cleared
/// first, and the limits of [`super::memory`] hold. Nothing of it is kept: this is the question
/// with the sprites in it, as the tests and the benchmarks ask it.
#[cfg(test)]
pub fn render_icon_fx(
    sprites: &[IconFxSprite],
    options: &MassFxOptions,
) -> Result<IconFxResult, AppError> {
    super::batch::ensure_changes_something(options)?;
    styled(&decoded(sprites)?, options)
}

fn styled(sheet: &KeptSheet, options: &MassFxOptions) -> Result<IconFxResult, AppError> {
    /// The icon's own size, which the pixel values of the style are meant for.
    const PIXEL_SCALE: f32 = 1.0;
    use rayon::prelude::*;

    // Without an offset of its own, a frame ends up with what the style moves it by.
    let frames = sheet
        .frames()
        .keys()
        .map(|name| (name.clone(), Value::Dictionary(Dictionary::new())));
    let mut plist_root = Value::Dictionary(Dictionary::from_iter([(
        "frames".to_string(),
        Value::Dictionary(Dictionary::from_iter(frames)),
    )]));

    let (drawn, pixel_art) = sheet.styled(
        &mut plist_root,
        &options.style,
        PIXEL_SCALE,
        options.pixel_art,
        |name| skips_frame(options, name),
        |_| true,
    )?;

    let drawn: Vec<(&String, &RgbaImage)> = drawn.iter().collect();
    let styled = drawn
        .into_par_iter()
        .map(|(name, image)| {
            let shift = sprite_offset_for_frame(&plist_root, name);
            Ok(IconFxStyledSprite {
                name: name.clone(),
                png_data_url: rgba_png_data_url(image)?,
                size: IconEditorSize {
                    width: image.width(),
                    height: image.height(),
                },
                offset_shift: IconEditorPoint {
                    x: shift.x,
                    y: shift.y,
                },
                trim: IconFxEdges::of(image),
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(IconFxResult {
        sprites: styled,
        pixel_art: pixel_art.is_pixel_art(),
        block: pixel_art.block,
    })
}
