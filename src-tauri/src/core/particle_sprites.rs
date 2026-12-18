//! Single-frame sprite lookup in stock Geometry Dash gamesheets.
//!
//! The Particle Editor preview draws the real in-game object a specialized
//! effect attaches to (portal, speed pad, jump ring, …) instead of a generic
//! cube. The sheet/frame pair comes from the frontend effect catalog; this
//! module resolves it against `{GD}/Resources` and returns a PNG data URL plus
//! the Cocos/node origin inside that image (`spriteOffset` anchor).

use std::io::Cursor;
use std::path::Path;
use std::sync::Mutex;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use image::{DynamicImage, ImageFormat};
use plist::Value;
use serde::Serialize;

use crate::core::contracts::phase_defaults;
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::glow_composite::{sprite_offset_for_frame, trimmed_sprite_anchor};
use crate::core::safe_fs::is_safe_path_segment;
use crate::core::png_region::decode_rgba8_rect;
use crate::core::splitter::{atlas_frame_crop, extract_frame_image};

/// PNG data URL + node-origin pixel inside the image (Icon Editor / TexturePacker).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParticlePreviewSprite {
    pub data_url: String,
    /// X of the Cocos node origin within the image (from the left edge).
    pub anchor_x: f32,
    /// Y of the Cocos node origin within the image (from the top edge).
    pub anchor_y: f32,
}

/// Decoded sprites are small and few (one per specialized effect), so a flat
/// keyed list beats a hash map here and keeps the static const-constructible.
static SPRITE_CACHE: Mutex<Vec<(String, ParticlePreviewSprite)>> = Mutex::new(Vec::new());

fn cache_key(resources_key: &str, sheet_stem: &str, frame_name: &str) -> String {
    format!("{resources_key}|{sheet_stem}|{frame_name}")
}

fn cached_sprite(key: &str) -> Option<ParticlePreviewSprite> {
    let guard = SPRITE_CACHE.lock().ok()?;
    guard
        .iter()
        .find(|(cached, _)| cached == key)
        .map(|(_, sprite)| sprite.clone())
}

fn store_sprite(key: String, sprite: &ParticlePreviewSprite) {
    if let Ok(mut guard) = SPRITE_CACHE.lock() {
        guard.push((key, sprite.clone()));
    }
}

fn rgba_to_preview_sprite(
    img: &image::RgbaImage,
    anchor_x: f32,
    anchor_y: f32,
) -> Result<ParticlePreviewSprite, AppError> {
    let mut bytes = Vec::new();
    {
        let mut cursor = Cursor::new(&mut bytes);
        img.write_to(&mut cursor, ImageFormat::Png).map_err(|err| {
            AppError::ParseError(format!("failed to encode sheet frame PNG: {err}"))
        })?;
    }
    Ok(ParticlePreviewSprite {
        data_url: format!("data:image/png;base64,{}", BASE64_STANDARD.encode(&bytes)),
        anchor_x,
        anchor_y,
    })
}

/// Anchored PNG for `frame_name` inside `{Resources}/{sheet_stem}.plist` + `.png`.
///
/// Both identifiers must be plain file-name segments; anything with separators
/// or traversal components is rejected before touching the filesystem.
pub fn particle_editor_sheet_frame_data_url(
    layout: &GameFilesLayout,
    sheet_stem: &str,
    frame_name: &str,
) -> Result<ParticlePreviewSprite, AppError> {
    if !layout.geometry_dash_found() {
        return Err(AppError::InvalidOperation(
            "Geometry Dash is not configured for particle preview sprites",
        ));
    }
    if !is_safe_path_segment(sheet_stem) || !is_safe_path_segment(frame_name) {
        return Err(AppError::InvalidPath(
            "sheet and frame names must be plain file-name segments",
        ));
    }

    let resources_key = layout.resources.to_string_lossy().to_string();
    let key = cache_key(&resources_key, sheet_stem, frame_name);
    if let Some(hit) = cached_sprite(&key) {
        return Ok(hit);
    }

    let plist_path = layout.resources.join(format!("{sheet_stem}.plist"));
    let png_path = crate::core::plist_assets::resolve_png_beside_plist(&plist_path, None);
    if !plist_path.is_file() || !png_path.is_file() {
        return Err(AppError::InvalidPath(
            "gamesheet plist/png pair not found in Resources",
        ));
    }
    crate::core::sprite_index::try_index_sheet_pair(
        layout,
        Path::new(""),
        sheet_stem,
        &plist_path,
        &png_path,
    );

    let mut plist_root = Value::from_file(&plist_path)
        .map_err(|err| AppError::ParseError(format!("failed to parse gamesheet plist: {err}")))?;
    let (img_w, img_h) = image::image_dimensions(&png_path).map_err(|err| {
        AppError::ParseError(format!("failed to read gamesheet image size: {err}"))
    })?;
    let splitter_options = phase_defaults().splitter;
    let offset = sprite_offset_for_frame(&plist_root, frame_name);
    let sprite = {
        let frames = plist_root
            .as_dictionary_mut()
            .and_then(|root| root.get_mut("frames"))
            .and_then(Value::as_dictionary_mut)
            .ok_or(AppError::ParseError(
                "gamesheet plist missing top-level `frames` dictionary".to_string(),
            ))?;
        let frame_dict = frames
            .get_mut(frame_name)
            .and_then(Value::as_dictionary_mut)
            .ok_or(AppError::ParseError(format!(
                "frame `{frame_name}` not found in `{sheet_stem}`"
            )))?;
        let crop = atlas_frame_crop(frame_dict, img_w, img_h)?;
        let cropped = decode_rgba8_rect(&png_path, crop.x, crop.y, crop.width, crop.height)?;
        // The crop is the whole image extract_frame_image sees, so the rect origin is 0,0.
        frame_dict.insert(
            "textureRect".to_string(),
            Value::String(format!("{{{{0,0}},{{{0},{1}}}}}", crop.width, crop.height)),
        );
        let source = DynamicImage::ImageRgba8(cropped);
        extract_frame_image(&source, frame_dict, &splitter_options)?.to_rgba8()
    };

    let (anchor_x, anchor_y) = trimmed_sprite_anchor(sprite.width(), sprite.height(), offset);
    let payload = rgba_to_preview_sprite(&sprite, anchor_x, anchor_y)?;
    store_sprite(key, &payload);
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_key_separates_sheet_and_frame() {
        assert_ne!(
            cache_key("res", "GJ_GameSheet02-uhd", "portal_01_front_001.png"),
            cache_key("res", "GJ_GameSheet02-uhd", "portal_02_front_001.png"),
        );
        assert_eq!(
            cache_key("res", "sheet", "frame.png"),
            cache_key("res", "sheet", "frame.png"),
        );
    }

    #[test]
    fn unsafe_segments_are_rejected_before_io() {
        assert!(!is_safe_path_segment("../GJ_GameSheet02-uhd"));
        assert!(!is_safe_path_segment("sub/dir.png"));
        assert!(is_safe_path_segment("portal_01_front_001.png"));
    }

    #[test]
    fn preview_matches_full_sheet_extract_for_plain_and_rotated_frames() {
        use crate::core::game_files::GameFilesLayout;
        use image::{Rgba, RgbaImage};
        use plist::{Dictionary, Value};
        use std::fs;

        let dir = std::env::temp_dir().join(format!(
            "tm-particle-preview-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        let resources = dir.join("Resources");
        fs::create_dir_all(resources.join("icons")).expect("resources");
        fs::write(dir.join("GeometryDash.exe"), b"").expect("marker");

        let mut sheet = RgbaImage::new(18, 14);
        for (x, y, pixel) in sheet.enumerate_pixels_mut() {
            *pixel = Rgba([
                (x * 13) as u8,
                (y * 17) as u8,
                ((x * 3 + y) * 9) as u8,
                if (x + y) % 4 == 0 { 0 } else { 255 },
            ]);
        }
        let png_path = resources.join("PreviewSheet.png");
        sheet.save(&png_path).expect("sheet");

        let frame = |rect: &str, size: &str, rotated: bool| {
            let mut dict = Dictionary::new();
            dict.insert("textureRect".to_string(), Value::String(rect.to_string()));
            dict.insert("spriteSize".to_string(), Value::String(size.to_string()));
            dict.insert("spriteOffset".to_string(), Value::String("{1,-0.5}".to_string()));
            dict.insert("textureRotated".to_string(), Value::Boolean(rotated));
            Value::Dictionary(dict)
        };
        let mut frames = Dictionary::new();
        frames.insert(
            "plain_001.png".to_string(),
            frame("{{4,3},{5,4}}", "{5,4}", false),
        );
        frames.insert(
            "turned_001.png".to_string(),
            frame("{{1,1},{4,2}}", "{2,4}", true),
        );
        let mut metadata = Dictionary::new();
        metadata.insert("format".to_string(), Value::Integer(3.into()));
        let mut root = Dictionary::new();
        root.insert("frames".to_string(), Value::Dictionary(frames));
        root.insert("metadata".to_string(), Value::Dictionary(metadata));
        let plist_path = resources.join("PreviewSheet.plist");
        Value::Dictionary(root)
            .to_file_xml(&plist_path)
            .expect("plist");

        let layout = GameFilesLayout {
            root: dir.join("game-files"),
            geometry_dash_dir: dir.clone(),
            resources: resources.clone(),
            geode_resources: dir.join("geode").join("resources"),
            geode_unzipped: dir.join("geode").join("unzipped"),
            current_split: dir.join("split-cache"),
            legacy: dir.join("legacy"),
        };
        assert!(layout.geometry_dash_found());

        let options = phase_defaults().splitter;
        let full = image::open(&png_path).expect("full").to_rgba8();
        for frame_name in ["plain_001.png", "turned_001.png"] {
            let mut expected_root = Value::from_file(&plist_path).expect("plist");
            let expected = {
                let frames = expected_root
                    .as_dictionary_mut()
                    .unwrap()
                    .get_mut("frames")
                    .unwrap()
                    .as_dictionary_mut()
                    .unwrap();
                let frame_dict = frames
                    .get_mut(frame_name)
                    .unwrap()
                    .as_dictionary_mut()
                    .unwrap();
                extract_frame_image(&DynamicImage::ImageRgba8(full.clone()), frame_dict, &options)
                    .expect("extract")
                    .to_rgba8()
            };
            let preview =
                particle_editor_sheet_frame_data_url(&layout, "PreviewSheet", frame_name)
                    .expect("preview");
            let encoded = preview
                .data_url
                .split_once(',')
                .expect("data url")
                .1;
            let bytes = BASE64_STANDARD.decode(encoded).expect("base64");
            let actual = image::load_from_memory(&bytes).expect("png").to_rgba8();
            assert_eq!(actual.as_raw(), expected.as_raw(), "{frame_name}");
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
