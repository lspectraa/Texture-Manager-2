//! Icon FX: the style of a run on the sprites of the one icon the Icon Editor has open.
//!
//! It draws with the code of the batch, so an icon looks the same whichever tool styled it. No file
//! is read or written: the editor sends the sprites as it shows them, edits that are not saved yet
//! included, and keeps what it gets back until the user saves.

use std::collections::BTreeMap;

use image::RgbaImage;
use plist::{Dictionary, Value};
use serde::{Deserialize, Serialize};

use super::batch::{ensure_changes_something, pixel_scale_for_stem, skips_frame};
use super::pixel_art::style_sheet_sprites;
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconFxStyledSprite {
    pub name: String,
    pub png_data_url: String,
    pub size: IconEditorSize,
    /// What to add to the frame's `spriteOffset` so that the icon keeps its place: a sprite grows
    /// by what the style needs on each side, which is not the same on all of them.
    pub offset_shift: IconEditorPoint,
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

/// `sprites` with the style of `options`, drawn as a run draws the sheet `sheet_stem`: loose pixels
/// are cleared first, and the limits of [`super::memory`] hold.
pub fn render_icon_fx(
    sheet_stem: &str,
    sprites: &[IconFxSprite],
    options: &MassFxOptions,
) -> Result<IconFxResult, AppError> {
    ensure_changes_something(options)?;
    let mut images: BTreeMap<String, RgbaImage> = BTreeMap::new();
    let mut frames = Dictionary::new();
    for sprite in sprites {
        let png = decode_png_data_url(&sprite.png_data_url)?;
        let image = image::load_from_memory(&png)
            .map_err(|err| AppError::ParseError(format!("failed to decode png image: {err}")))?;
        images.insert(sprite.name.clone(), image.into_rgba8());
        // Without an offset of its own, a frame ends up with what the style moves it by.
        frames.insert(sprite.name.clone(), Value::Dictionary(Dictionary::new()));
    }
    let mut plist_root = Value::Dictionary(Dictionary::from_iter([(
        "frames".to_string(),
        Value::Dictionary(frames),
    )]));

    let (pixel_art, _) = style_sheet_sprites(
        &mut images,
        &mut plist_root,
        &options.style,
        pixel_scale_for_stem(options, sheet_stem),
        options.pixel_art,
        |name| skips_frame(options, name),
    )?;

    let styled = images
        .iter()
        .filter(|(name, _)| !skips_frame(options, name))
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
            })
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    Ok(IconFxResult {
        sprites: styled,
        pixel_art: pixel_art.is_pixel_art(),
        block: pixel_art.block,
    })
}
