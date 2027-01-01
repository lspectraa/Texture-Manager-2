use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use image::RgbaImage;
use plist::{Dictionary, Value};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::core::contracts::MergerOptions;
use crate::core::errors::AppError;
use crate::core::glow_composite::icon_stem_from_frame_name;
use crate::core::image_io::{rgba_png_data_url, save_rgba_png_fast};
use crate::core::merger::merge_plist_from_memory;
use crate::core::plist::{
    denormalize_plist_if_format2, frame_matches_icon_plist_format,
    normalize_plist_frames_to_format3,
};
use crate::core::safe_fs::{
    ensure_canonical_under_root, ensure_existing_user_file, ensure_readable_image_file,
    ensure_user_absolute_path, is_safe_path_segment, png_file_to_data_url, save_png_data_url,
};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconEditorSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconEditorPoint {
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconEditorRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconEditorFrameInfo {
    pub name: String,
    pub texture_rect: IconEditorRect,
    pub sprite_size: IconEditorSize,
    pub sprite_source_size: IconEditorSize,
    pub sprite_offset: IconEditorPoint,
    pub texture_rotated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconEditorSheetInfo {
    pub plist_path: String,
    pub atlas_path: String,
    pub atlas_size: IconEditorSize,
    pub frames: Vec<IconEditorFrameInfo>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconEditorFrameUpdate {
    pub name: String,
    pub sprite_offset: IconEditorPoint,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconEditorFrameTextureUpdate {
    pub name: String,
    pub png_data_url: String,
    pub sprite_size: IconEditorSize,
    pub sprite_source_size: IconEditorSize,
    pub sprite_offset: IconEditorPoint,
    pub texture_rotated: bool,
    #[serde(default)]
    pub is_new_frame: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconEditorRenameResult {
    pub plist_path: String,
    pub atlas_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IconEditorExtractedFrame {
    pub name: String,
    pub png_data_url: String,
}

pub fn icon_editor_sheet_info(plist_path: &Path) -> Result<IconEditorSheetInfo, AppError> {
    ensure_existing_user_file(plist_path).map_err(|err| {
        AppError::IoError(format!(
            "Cannot read plist `{}`: {err}",
            crate::core::safe_fs::shorten_path_for_display(plist_path)
        ))
    })?;
    let plist_root = load_icon_editor_plist(plist_path)?;
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames_dict = frames_dictionary(root_dict)?;
    if frames_dict.is_empty() {
        return Err(AppError::InvalidOperation(
            "icon editor supports only gamesheet plists with frame entries",
        ));
    }
    let atlas_path = resolve_atlas_path(plist_path, root_dict)?;
    // Header only (PERF-14): the size is all this needs, so do not decode the whole atlas.
    // A file with a valid header but corrupt pixel data now passes here; the next command
    // that decodes the atlas (extract, save, import, rotate, add frame) reports it instead.
    let (atlas_width, atlas_height) = image::image_dimensions(&atlas_path).map_err(|err| {
        AppError::IoError(format!(
            "Found atlas `{}` but could not open it as an image: {err}",
            crate::core::safe_fs::shorten_path_for_display(&atlas_path)
        ))
    })?;
    let atlas_size = IconEditorSize {
        width: atlas_width,
        height: atlas_height,
    };

    let mut frames: Vec<IconEditorFrameInfo> = Vec::with_capacity(frames_dict.len());
    for (name, value) in frames_dict {
        let frame_dict = value
            .as_dictionary()
            .ok_or_else(|| AppError::ParseError(format!("frame `{name}` is not a dictionary")))?;
        let texture_rect_raw = parse_texture_rect(get_required_string(frame_dict, "textureRect")?)?;
        let sprite_size = parse_pair_u32(get_required_string(frame_dict, "spriteSize")?)?;
        let sprite_source_size = parse_pair_u32(
            get_optional_string(frame_dict, "spriteSourceSize")
                .unwrap_or(get_required_string(frame_dict, "spriteSize")?),
        )?;
        let sprite_offset =
            parse_pair_f32(get_optional_string(frame_dict, "spriteOffset").unwrap_or("{0,0}"))?;
        let texture_rotated = frame_dict
            .get("textureRotated")
            .and_then(Value::as_boolean)
            .unwrap_or(false);
        let texture_rect =
            atlas_crop_rect_for_frame(&texture_rect_raw, sprite_size, texture_rotated);

        frames.push(IconEditorFrameInfo {
            name: name.clone(),
            texture_rect,
            sprite_size,
            sprite_source_size,
            sprite_offset,
            texture_rotated,
        });
    }
    frames.sort_by(|left, right| left.name.cmp(&right.name));

    Ok(IconEditorSheetInfo {
        plist_path: plist_path.to_string_lossy().to_string(),
        atlas_path: atlas_path.to_string_lossy().to_string(),
        atlas_size,
        frames,
    })
}

/// Only plist keys that look like the gamesheet "extra" slot are eligible for removal via save.
fn is_removable_extra_frame_key(name: &str) -> bool {
    let base = name.trim();
    let stem = base.strip_suffix(".png").unwrap_or(base);
    stem.to_ascii_lowercase().ends_with("_extra_001")
}

pub fn icon_editor_save_plist(
    plist_path: &Path,
    updates: &[IconEditorFrameUpdate],
    removed_frame_names: &[String],
    frame_texture_updates: &[IconEditorFrameTextureUpdate],
) -> Result<(), AppError> {
    if !plist_path.exists() {
        icon_editor_create_sheet(plist_path, updates, frame_texture_updates)?;
        return Ok(());
    }
    let mut plist_root = load_icon_editor_plist(plist_path)?;

    if !removed_frame_names.is_empty() {
        let root_dict_mut = plist_root
            .as_dictionary_mut()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        let frames_mut = frames_dictionary_mut(root_dict_mut)?;
        for raw in removed_frame_names {
            let name = raw.trim();
            if name.is_empty() || !is_removable_extra_frame_key(name) {
                continue;
            }
            frames_mut.remove(name);
        }
    }

    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let atlas_path = resolve_atlas_path_to_modify(plist_path, root_dict)?;
    let atlas_rgba = image::open(&atlas_path)
        .map_err(|err| AppError::ParseError(format!("failed to open atlas png: {err}")))?
        .into_rgba8();

    let frames = frames_dictionary(root_dict)?;
    let mut frame_names: Vec<String> = frames.keys().cloned().collect();
    frame_names.sort();

    let mut sprites: BTreeMap<String, RgbaImage> = BTreeMap::new();
    let mut trim_by_name: BTreeMap<String, TrimInsets> = BTreeMap::new();
    let mut corrected_texture_rects: BTreeMap<String, IconEditorRect> = BTreeMap::new();
    for frame_name in frame_names {
        let frame_dict = frames
            .get(&frame_name)
            .and_then(Value::as_dictionary)
            .ok_or_else(|| {
                AppError::ParseError(format!("frame `{frame_name}` is not a dictionary"))
            })?;
        let texture_rect = parse_texture_rect(get_required_string(frame_dict, "textureRect")?)?;
        let sprite_size = parse_pair_u32(get_required_string(frame_dict, "spriteSize")?)?;
        let texture_rotated = frame_dict
            .get("textureRotated")
            .and_then(Value::as_boolean)
            .unwrap_or(false);
        let atlas_crop = atlas_crop_rect_for_frame(&texture_rect, sprite_size, texture_rotated);
        let final_sprite = extract_frame_sprite_from_atlas(
            &atlas_rgba,
            &texture_rect,
            sprite_size,
            texture_rotated,
        )?;

        if texture_rect.width != atlas_crop.width || texture_rect.height != atlas_crop.height {
            corrected_texture_rects.insert(frame_name.clone(), atlas_crop);
        }
        trim_by_name.insert(frame_name.clone(), trim_transparent_insets(&final_sprite));
        sprites.insert(frame_name, final_sprite);
    }

    let root_dict_mut = plist_root
        .as_dictionary_mut()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames_mut = frames_dictionary_mut(root_dict_mut)?;

    for (frame_name, corrected) in corrected_texture_rects {
        if let Some(frame_dict) = frames_mut
            .get_mut(&frame_name)
            .and_then(Value::as_dictionary_mut)
        {
            frame_dict.insert(
                "textureRect".to_string(),
                Value::String(format_texture_rect(&corrected)),
            );
        }
    }

    if !frame_texture_updates.is_empty() {
        apply_frame_texture_updates(
            frames_mut,
            &mut sprites,
            &mut trim_by_name,
            frame_texture_updates,
        )?;
    }

    for update in updates {
        let Some(frame_dict) = frames_mut
            .get_mut(&update.name)
            .and_then(Value::as_dictionary_mut)
        else {
            continue;
        };
        let trim = trim_by_name
            .get(&update.name)
            .cloned()
            .unwrap_or(TrimInsets {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            });
        // UI edits are post-merge offsets (plist + trim adjustment). Convert back so merge
        // reapplies trim adjustment and lands on the edited value.
        let pre_merge_offset = IconEditorPoint {
            x: update.sprite_offset.x - (trim.left as f32 / 2.0) + (trim.right as f32 / 2.0),
            y: update.sprite_offset.y + (trim.top as f32 / 2.0) - (trim.bottom as f32 / 2.0),
        };
        frame_dict.insert(
            "spriteOffset".to_string(),
            Value::String(format_pair_f32(&pre_merge_offset)),
        );
    }

    if frame_texture_updates.is_empty() {
        let merger_options = MergerOptions {
            include_outside_plist_files: false,
            dimensions: None,
            sheet_concurrency: 1,
        };
        let sheet_label = plist_path.to_string_lossy().to_string();
        let mut on_sprite_loaded = |_label: String| {};
        let (merged_atlas, _w, _h, _count, _issues) = merge_plist_from_memory(
            &mut plist_root,
            &mut sprites,
            sheet_label.as_str(),
            &merger_options,
            &mut on_sprite_loaded,
        )?;
        save_rgba_png_fast(&atlas_path, &merged_atlas)?;
    } else {
        merge_sheet_to_atlas(plist_path, &mut plist_root, &mut sprites)?;
    }

    write_plist_atomically(plist_path, &plist_root)
}

/// Create a new icon gamesheet at `plist_path` from in-memory frame textures.
pub fn icon_editor_create_sheet(
    plist_path: &Path,
    updates: &[IconEditorFrameUpdate],
    frame_texture_updates: &[IconEditorFrameTextureUpdate],
) -> Result<IconEditorRenameResult, AppError> {
    ensure_user_absolute_path(plist_path)?;
    if frame_texture_updates.is_empty() {
        return Err(AppError::InvalidOperation(
            "cannot create an icon sheet without any sprite textures",
        ));
    }
    let stem = plist_path
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or(AppError::InvalidPath("plist file name is invalid"))?;
    let atlas_file_name = format!("{stem}.png");
    let atlas_path = plist_path.with_file_name(&atlas_file_name);

    let mut plist_root = empty_icon_editor_plist(&atlas_file_name);
    let mut sprites: BTreeMap<String, RgbaImage> = BTreeMap::new();
    let mut trim_by_name: BTreeMap<String, TrimInsets> = BTreeMap::new();

    {
        let root_dict_mut = plist_root
            .as_dictionary_mut()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        let frames_mut = frames_dictionary_mut(root_dict_mut)?;
        let mut new_frame_updates = Vec::with_capacity(frame_texture_updates.len());
        for update in frame_texture_updates {
            new_frame_updates.push(IconEditorFrameTextureUpdate {
                name: update.name.clone(),
                png_data_url: update.png_data_url.clone(),
                sprite_size: update.sprite_size,
                sprite_source_size: update.sprite_source_size,
                sprite_offset: update.sprite_offset.clone(),
                texture_rotated: update.texture_rotated,
                is_new_frame: true,
            });
        }
        apply_frame_texture_updates(
            frames_mut,
            &mut sprites,
            &mut trim_by_name,
            &new_frame_updates,
        )?;
        for update in updates {
            let Some(frame_dict) = frames_mut
                .get_mut(&update.name)
                .and_then(Value::as_dictionary_mut)
            else {
                continue;
            };
            let trim = trim_by_name
                .get(&update.name)
                .cloned()
                .unwrap_or(TrimInsets {
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                });
            let pre_merge_offset = IconEditorPoint {
                x: update.sprite_offset.x - (trim.left as f32 / 2.0) + (trim.right as f32 / 2.0),
                y: update.sprite_offset.y + (trim.top as f32 / 2.0) - (trim.bottom as f32 / 2.0),
            };
            frame_dict.insert(
                "spriteOffset".to_string(),
                Value::String(format_pair_f32(&pre_merge_offset)),
            );
        }
    }

    merge_sheet_to_atlas(plist_path, &mut plist_root, &mut sprites)?;
    write_plist_atomically(plist_path, &plist_root)?;

    Ok(IconEditorRenameResult {
        plist_path: plist_path.to_string_lossy().to_string(),
        atlas_path: atlas_path.to_string_lossy().to_string(),
    })
}

pub fn icon_editor_import_frame(
    plist_path: &Path,
    frame_name: &str,
    texture_path: &Path,
) -> Result<(), AppError> {
    ensure_readable_image_file(texture_path)?;
    let mut plist_root = load_icon_editor_plist(plist_path)?;
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames = frames_dictionary(root_dict)?;
    let actual_frame_key = find_frame_key(frames, frame_name)
        .ok_or_else(|| AppError::ParseError(format!("frame `{frame_name}` not found in plist")))?;
    let atlas_path = resolve_atlas_path(plist_path, root_dict)?;

    let imported = image::open(texture_path)
        .map_err(|err| AppError::ParseError(format!("failed to open imported png: {err}")))?
        .into_rgba8();
    let atlas_rgba = image::open(&atlas_path)
        .map_err(|err| AppError::ParseError(format!("failed to open atlas png: {err}")))?
        .into_rgba8();
    let mut sprites = collect_sheet_sprites_for_remerge(&plist_root, &atlas_rgba)?;
    sprites.insert(actual_frame_key, imported);

    remerge_and_write_sheet(plist_path, &mut plist_root, &mut sprites)
}

#[derive(Debug, Clone, Copy)]
pub enum IconEditorRotateDirection {
    Clockwise,
    CounterClockwise,
}

fn parse_rotate_direction(value: &str) -> Result<IconEditorRotateDirection, AppError> {
    match value.trim().to_ascii_lowercase().as_str() {
        "clockwise" | "cw" => Ok(IconEditorRotateDirection::Clockwise),
        "counterclockwise" | "counter-clockwise" | "counter_clockwise" | "ccw" => {
            Ok(IconEditorRotateDirection::CounterClockwise)
        }
        _ => Err(AppError::ParseError(format!(
            "unsupported rotate direction `{value}`"
        ))),
    }
}

/// Rotates a frame 90° and remerges the atlas. Updates sprite size/offset metadata while
/// preserving each frame's existing `textureRotated` flag.
pub fn icon_editor_rotate_frame(
    plist_path: &Path,
    frame_name: &str,
    direction: &str,
) -> Result<(), AppError> {
    let direction = parse_rotate_direction(direction)?;
    let mut plist_root = load_icon_editor_plist(plist_path)?;
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames = frames_dictionary(root_dict)?;
    let actual_frame_key = find_frame_key(frames, frame_name)
        .ok_or_else(|| AppError::ParseError(format!("frame `{frame_name}` not found in plist")))?;
    let texture_rotated_snapshot = snapshot_texture_rotated_flags(frames);

    let atlas_path = resolve_atlas_path(plist_path, root_dict)?;
    let atlas_rgba = image::open(&atlas_path)
        .map_err(|err| AppError::ParseError(format!("failed to open atlas png: {err}")))?
        .into_rgba8();
    let mut sprites = collect_sheet_sprites_for_remerge(&plist_root, &atlas_rgba)?;

    let Some(sprite) = sprites.remove(&actual_frame_key) else {
        return Err(AppError::ParseError(format!(
            "sprite `{actual_frame_key}` missing from atlas"
        )));
    };
    sprites.insert(
        actual_frame_key.clone(),
        rotate_sprite_image(sprite, direction),
    );

    {
        let root_dict_mut = plist_root
            .as_dictionary_mut()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        let frames_mut = frames_dictionary_mut(root_dict_mut)?;
        let frame_dict = frames_mut
            .get_mut(&actual_frame_key)
            .and_then(Value::as_dictionary_mut)
            .ok_or_else(|| {
                AppError::ParseError(format!("frame `{actual_frame_key}` is not a dictionary"))
            })?;
        apply_rotation_metadata_to_frame(frame_dict, direction)?;
    }

    finalize_merged_atlas_preserving_texture_rotated(
        plist_path,
        &mut plist_root,
        &mut sprites,
        &texture_rotated_snapshot,
    )?;
    write_plist_atomically(plist_path, &plist_root)
}

pub fn icon_editor_add_frame(
    plist_path: &Path,
    frame_name: &str,
    texture_path: &Path,
) -> Result<(), AppError> {
    if frame_name.trim().is_empty() {
        return Err(AppError::InvalidOperation("new frame name cannot be empty"));
    }
    ensure_readable_image_file(texture_path)?;

    let mut plist_root = load_icon_editor_plist(plist_path)?;
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let atlas_path = resolve_atlas_path(plist_path, root_dict)?;
    {
        let frames = frames_dictionary(root_dict)?;
        if find_frame_key(frames, frame_name).is_some() {
            return Err(AppError::InvalidOperation(
                "frame already exists in gamesheet plist",
            ));
        }
    }

    let sprite = image::open(texture_path)
        .map_err(|err| AppError::ParseError(format!("failed to open imported png: {err}")))?
        .into_rgba8();
    let sprite_width = sprite.width().max(1);
    let sprite_height = sprite.height().max(1);
    let atlas_rgba = image::open(&atlas_path)
        .map_err(|err| AppError::ParseError(format!("failed to open atlas png: {err}")))?
        .into_rgba8();
    let mut sprites = collect_sheet_sprites_for_remerge(&plist_root, &atlas_rgba)?;

    let plist_key = ensure_png_frame_key(frame_name);
    let mut frame_dict = Dictionary::new();
    frame_dict.insert("aliases".to_string(), Value::Array(Vec::new()));
    frame_dict.insert(
        "spriteOffset".to_string(),
        Value::String("{0.000,0.000}".to_string()),
    );
    let size_text = format!("{{{},{} }}", sprite_width, sprite_height).replace(" ", "");
    frame_dict.insert("spriteSize".to_string(), Value::String(size_text.clone()));
    frame_dict.insert("spriteSourceSize".to_string(), Value::String(size_text));
    frame_dict.insert("textureRotated".to_string(), Value::Boolean(false));
    frame_dict.insert(
        "textureRect".to_string(),
        Value::String(format_texture_rect(&IconEditorRect {
            x: 0,
            y: 0,
            width: sprite_width,
            height: sprite_height,
        })),
    );
    {
        let root_dict_mut = plist_root
            .as_dictionary_mut()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        let frames = frames_dictionary_mut(root_dict_mut)?;
        frames.insert(plist_key.clone(), Value::Dictionary(frame_dict));
    }
    sprites.insert(plist_key, sprite);

    remerge_and_write_sheet(plist_path, &mut plist_root, &mut sprites)
}

pub fn icon_editor_extract_frames(
    plist_path: &Path,
) -> Result<Vec<IconEditorExtractedFrame>, AppError> {
    let plist_root = load_icon_editor_plist(plist_path)?;
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames_dict = frames_dictionary(root_dict)?;
    if frames_dict.is_empty() {
        return Err(AppError::InvalidOperation(
            "icon editor supports only gamesheet plists with frame entries",
        ));
    }
    let atlas_path = resolve_atlas_path(plist_path, root_dict)?;
    let atlas_rgba = image::open(&atlas_path)
        .map_err(|err| AppError::ParseError(format!("failed to open atlas png: {err}")))?
        .into_rgba8();

    let mut names: Vec<String> = frames_dict.keys().cloned().collect();
    names.sort();

    let extract = |frame_name: String| -> Result<IconEditorExtractedFrame, AppError> {
        let frame_dict = frames_dict
            .get(&frame_name)
            .and_then(Value::as_dictionary)
            .ok_or_else(|| {
                AppError::ParseError(format!("frame `{frame_name}` is not a dictionary"))
            })?;
        let texture_rect = parse_texture_rect(get_required_string(frame_dict, "textureRect")?)?;
        let sprite_size = parse_pair_u32(get_required_string(frame_dict, "spriteSize")?)?;
        let texture_rotated = frame_dict
            .get("textureRotated")
            .and_then(Value::as_boolean)
            .unwrap_or(false);
        let final_sprite = extract_frame_sprite_from_atlas(
            &atlas_rgba,
            &texture_rect,
            sprite_size,
            texture_rotated,
        )?;

        Ok(IconEditorExtractedFrame {
            name: frame_name,
            png_data_url: rgba_png_data_url(&final_sprite)?,
        })
    };
    // Collected before looking at errors, so the first frame in name order decides the message.
    let extracted: Vec<_> = names.into_par_iter().map(extract).collect();
    extracted.into_iter().collect()
}

/// Load gamesheet frame sprites as RGBA images (same atlas resolution as the Icon Editor).
///
/// Used by Glow Maker / Particle Editor custom-icon previews so PNG lookup and frame
/// crops match the path that already works in the Icon Editor.
pub(crate) fn icon_editor_load_sheet_sprites(
    plist_path: &Path,
) -> Result<(Value, BTreeMap<String, RgbaImage>), AppError> {
    let plist_root = load_icon_editor_plist(plist_path)?;
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let atlas_path = resolve_atlas_path(plist_path, root_dict)?;
    icon_editor_load_sheet_sprites_from_atlas(plist_path, &atlas_path, plist_root)
}

/// Like [`icon_editor_load_sheet_sprites`], but crops from a caller-chosen atlas PNG.
pub(crate) fn icon_editor_load_sheet_sprites_from_atlas(
    plist_path: &Path,
    atlas_path: &Path,
    mut plist_root: Value,
) -> Result<(Value, BTreeMap<String, RgbaImage>), AppError> {
    strip_incompatible_icon_editor_frames(&mut plist_root)?;
    ensure_existing_user_file(plist_path)?;
    ensure_readable_image_file(atlas_path)?;
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames_dict = frames_dictionary(root_dict)?;
    if frames_dict.is_empty() {
        return Err(AppError::InvalidOperation(
            "icon sheet has no sprite frames to preview",
        ));
    }
    let atlas_rgba = image::open(atlas_path)
        .map_err(|err| {
            AppError::ParseError(format!(
                "failed to open icon sheet PNG `{}`: {err}",
                atlas_path.display()
            ))
        })?
        .into_rgba8();

    let mut sprites: BTreeMap<String, RgbaImage> = BTreeMap::new();
    for (frame_name, frame_value) in frames_dict {
        let Some(frame_dict) = frame_value.as_dictionary() else {
            continue;
        };
        let Ok(texture_rect_raw) = get_required_string(frame_dict, "textureRect") else {
            continue;
        };
        let Ok(sprite_size_raw) = get_required_string(frame_dict, "spriteSize") else {
            continue;
        };
        let Ok(texture_rect) = parse_texture_rect(texture_rect_raw) else {
            continue;
        };
        let Ok(sprite_size) = parse_pair_u32(sprite_size_raw) else {
            continue;
        };
        let texture_rotated = frame_dict
            .get("textureRotated")
            .and_then(Value::as_boolean)
            .unwrap_or(false);
        let sprite = extract_frame_sprite_from_atlas(
            &atlas_rgba,
            &texture_rect,
            sprite_size,
            texture_rotated,
        )?;
        sprites.insert(frame_name.clone(), sprite);
    }

    if sprites.is_empty() {
        return Err(AppError::InvalidOperation(
            "icon sheet has no extractable sprite frames to preview",
        ));
    }

    Ok((plist_root, sprites))
}

/// PNG data URL for webview previews of user-picked files outside the asset protocol scope.
pub fn icon_editor_png_data_url(texture_path: &Path) -> Result<String, AppError> {
    ensure_readable_image_file(texture_path)?;
    png_file_to_data_url(texture_path)
}

/// Persist a PNG data URL to disk with path / size / magic validation.
pub fn icon_editor_save_png_data_url(
    output_path: &Path,
    png_data_url: &str,
) -> Result<(), AppError> {
    ensure_user_absolute_path(output_path)?;
    save_png_data_url(output_path, png_data_url)
}

fn validate_sheet_stem(new_stem: &str) -> Result<(), AppError> {
    let trimmed = new_stem.trim();
    if trimmed.is_empty() {
        return Err(AppError::InvalidOperation("new sheet name cannot be empty"));
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains('\0') {
        return Err(AppError::InvalidOperation(
            "new sheet name cannot contain separators",
        ));
    }
    if !is_safe_path_segment(trimmed) {
        return Err(AppError::InvalidOperation(
            "new sheet name is not a valid single path segment",
        ));
    }
    // Reject Windows device / reserved names (CON, PRN, AUX, NUL, COM1, LPT1, …).
    let stem_for_reserved = trimmed
        .split_once('.')
        .map(|(before, _)| before)
        .unwrap_or(trimmed);
    let upper = stem_for_reserved.to_ascii_uppercase();
    let reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if reserved {
        return Err(AppError::InvalidOperation(
            "new sheet name cannot use a reserved system name",
        ));
    }
    Ok(())
}

fn sheet_stem_from_plist_path(plist_path: &Path) -> Result<String, AppError> {
    plist_path
        .file_stem()
        .and_then(|value| value.to_str())
        .map(str::to_string)
        .ok_or(AppError::InvalidPath("plist file name is invalid"))
}

fn resolve_sheet_paths_for_stem(
    plist_path: &Path,
    stem: &str,
) -> Result<(PathBuf, PathBuf), AppError> {
    let plist_root = Value::from_file(plist_path)
        .map_err(|err| AppError::ParseError(format!("failed to parse plist: {err}")))?;
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let atlas_path = resolve_atlas_path_to_modify(plist_path, root_dict)?;
    let parent_dir = plist_path
        .parent()
        .ok_or(AppError::InvalidPath("plist path has no parent directory"))?;
    let target_plist_path = parent_dir.join(format!("{stem}.plist"));
    let target_atlas_path = atlas_path.with_file_name(format!("{stem}.png"));
    Ok((target_plist_path, target_atlas_path))
}

fn move_sheet_files_to_stem(
    plist_path: &Path,
    new_stem: &str,
) -> Result<(PathBuf, PathBuf), AppError> {
    ensure_existing_user_file(plist_path)?;
    if !plist_path.exists() {
        return Err(AppError::InvalidPath("plist file does not exist"));
    }

    let (new_plist_path, new_atlas_path) = resolve_sheet_paths_for_stem(plist_path, new_stem)?;
    let plist_root = Value::from_file(plist_path)
        .map_err(|err| AppError::ParseError(format!("failed to parse plist: {err}")))?;
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let atlas_path = resolve_atlas_path_to_modify(plist_path, root_dict)?;

    if plist_path != new_plist_path.as_path() {
        if new_plist_path.exists() {
            return Err(AppError::InvalidOperation(
                "target plist name already exists in destination directory",
            ));
        }
        fs::rename(plist_path, &new_plist_path)?;
    }
    if atlas_path != new_atlas_path && atlas_path.exists() {
        if new_atlas_path.exists() {
            return Err(AppError::InvalidOperation(
                "target png name already exists in destination directory",
            ));
        }
        fs::rename(&atlas_path, &new_atlas_path)?;
    }

    Ok((new_plist_path, new_atlas_path))
}

fn finalize_sheet_stem_in_plist(
    plist_path: &Path,
    old_stem: &str,
    new_stem: &str,
) -> Result<(), AppError> {
    if old_stem == new_stem {
        return Ok(());
    }

    let mut plist_root = load_icon_editor_plist(plist_path)?;
    let atlas_path = {
        let root_dict = plist_root
            .as_dictionary()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        resolve_atlas_path_to_modify(plist_path, root_dict)?
    };

    let old_sprite_stem = strip_graphics_tier_suffix(old_stem);
    let new_sprite_stem = strip_graphics_tier_suffix(new_stem);
    rename_plist_sheet_identifiers(
        &mut plist_root,
        old_stem,
        new_stem,
        old_sprite_stem.as_str(),
        new_sprite_stem.as_str(),
    )?;

    let root_dict = plist_root
        .as_dictionary_mut()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    if !root_dict.contains_key("metadata") {
        root_dict.insert("metadata".to_string(), Value::Dictionary(Dictionary::new()));
    }
    if let Some(metadata) = root_dict
        .get_mut("metadata")
        .and_then(Value::as_dictionary_mut)
    {
        let renamed_file_name = atlas_path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("icons.png")
            .to_string();
        let renamed_metadata_file_name = format!("icons/{renamed_file_name}");
        metadata.insert(
            "textureFileName".to_string(),
            Value::String(renamed_metadata_file_name.clone()),
        );
        metadata.insert(
            "realTextureFileName".to_string(),
            Value::String(renamed_metadata_file_name),
        );
    }

    let atlas_rgba = image::open(&atlas_path)
        .map_err(|err| AppError::ParseError(format!("failed to open atlas png: {err}")))?
        .into_rgba8();
    let mut sprites = collect_sheet_sprites_for_remerge(&plist_root, &atlas_rgba)?;
    let merger_options = MergerOptions {
        include_outside_plist_files: false,
        dimensions: None,
        sheet_concurrency: 1,
    };
    let sheet_label = plist_path.to_string_lossy().to_string();
    let mut on_sprite_loaded = |_label: String| {};
    let (merged_atlas, _w, _h, _count, _issues) = merge_plist_from_memory(
        &mut plist_root,
        &mut sprites,
        sheet_label.as_str(),
        &merger_options,
        &mut on_sprite_loaded,
    )?;
    save_rgba_png_fast(&atlas_path, &merged_atlas)?;
    write_plist_atomically(plist_path, &plist_root)
}

pub fn icon_editor_rename_sheet(
    plist_path: &Path,
    new_stem: &str,
) -> Result<IconEditorRenameResult, AppError> {
    ensure_existing_user_file(plist_path)?;
    validate_sheet_stem(new_stem)?;
    let old_stem = sheet_stem_from_plist_path(plist_path)?;

    let (renamed_plist_path, renamed_atlas_path) = move_sheet_files_to_stem(plist_path, new_stem)?;
    finalize_sheet_stem_in_plist(&renamed_plist_path, &old_stem, new_stem)?;

    Ok(IconEditorRenameResult {
        plist_path: renamed_plist_path.to_string_lossy().to_string(),
        atlas_path: renamed_atlas_path.to_string_lossy().to_string(),
    })
}

pub fn icon_editor_swap_rename_sheet(
    plist_path: &Path,
    new_stem: &str,
) -> Result<IconEditorRenameResult, AppError> {
    ensure_existing_user_file(plist_path)?;
    validate_sheet_stem(new_stem)?;
    let old_stem = sheet_stem_from_plist_path(plist_path)?;
    if old_stem == new_stem {
        return Err(AppError::InvalidOperation(
            "new sheet name must differ from current name",
        ));
    }

    let parent_dir = plist_path
        .parent()
        .ok_or(AppError::InvalidPath("plist path has no parent directory"))?;
    let other_plist_path = parent_dir.join(format!("{new_stem}.plist"));
    if !other_plist_path.exists() {
        return Err(AppError::InvalidOperation(
            "target sheet does not exist for name swap",
        ));
    }

    let temp_stem = format!(
        "__tm_swap_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or(0)
    );

    // Fail before the first move if either atlas cannot be moved, not halfway through the swap.
    resolve_sheet_paths_for_stem(plist_path, &temp_stem)?;
    resolve_sheet_paths_for_stem(&other_plist_path, &old_stem)?;

    let (temp_plist_path, _) = move_sheet_files_to_stem(plist_path, &temp_stem)?;
    move_sheet_files_to_stem(&other_plist_path, &old_stem)?;
    let (final_plist_path, final_atlas_path) =
        move_sheet_files_to_stem(&temp_plist_path, new_stem)?;

    finalize_sheet_stem_in_plist(&final_plist_path, &old_stem, new_stem)?;
    let swapped_away_plist_path = parent_dir.join(format!("{old_stem}.plist"));
    finalize_sheet_stem_in_plist(&swapped_away_plist_path, new_stem, &old_stem)?;

    Ok(IconEditorRenameResult {
        plist_path: final_plist_path.to_string_lossy().to_string(),
        atlas_path: final_atlas_path.to_string_lossy().to_string(),
    })
}

pub fn icon_editor_copy_sheet(
    plist_path: &Path,
    dest_plist_path: &Path,
    updates: &[IconEditorFrameUpdate],
    removed_frame_names: &[String],
    frame_texture_updates: &[IconEditorFrameTextureUpdate],
) -> Result<IconEditorRenameResult, AppError> {
    ensure_existing_user_file(plist_path)?;
    ensure_user_absolute_path(dest_plist_path)?;
    if plist_path == dest_plist_path {
        return Err(AppError::InvalidOperation(
            "copy destination must differ from the current sheet",
        ));
    }
    let new_stem = dest_plist_path
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or(AppError::InvalidPath(
            "destination plist file name is invalid",
        ))?;
    if new_stem.trim().is_empty() {
        return Err(AppError::InvalidOperation("new sheet name cannot be empty"));
    }

    let old_stem = plist_path
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or(AppError::InvalidPath("plist file name is invalid"))?
        .to_string();

    let mut plist_root = load_icon_editor_plist(plist_path)?;

    if !removed_frame_names.is_empty() {
        let root_dict_mut = plist_root
            .as_dictionary_mut()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        let frames_mut = frames_dictionary_mut(root_dict_mut)?;
        for raw in removed_frame_names {
            let name = raw.trim();
            if name.is_empty() || !is_removable_extra_frame_key(name) {
                continue;
            }
            frames_mut.remove(name);
        }
    }

    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let atlas_path = resolve_atlas_path(plist_path, root_dict)?;
    let atlas_rgba = image::open(&atlas_path)
        .map_err(|err| AppError::ParseError(format!("failed to open atlas png: {err}")))?
        .into_rgba8();

    let frames = frames_dictionary(root_dict)?;
    let mut frame_names: Vec<String> = frames.keys().cloned().collect();
    frame_names.sort();

    let mut sprites: BTreeMap<String, RgbaImage> = BTreeMap::new();
    let mut trim_by_name: BTreeMap<String, TrimInsets> = BTreeMap::new();
    let mut corrected_texture_rects: BTreeMap<String, IconEditorRect> = BTreeMap::new();
    for frame_name in frame_names {
        let frame_dict = frames
            .get(&frame_name)
            .and_then(Value::as_dictionary)
            .ok_or_else(|| {
                AppError::ParseError(format!("frame `{frame_name}` is not a dictionary"))
            })?;
        let texture_rect = parse_texture_rect(get_required_string(frame_dict, "textureRect")?)?;
        let sprite_size = parse_pair_u32(get_required_string(frame_dict, "spriteSize")?)?;
        let texture_rotated = frame_dict
            .get("textureRotated")
            .and_then(Value::as_boolean)
            .unwrap_or(false);
        let atlas_crop = atlas_crop_rect_for_frame(&texture_rect, sprite_size, texture_rotated);
        let final_sprite = extract_frame_sprite_from_atlas(
            &atlas_rgba,
            &texture_rect,
            sprite_size,
            texture_rotated,
        )?;

        if texture_rect.width != atlas_crop.width || texture_rect.height != atlas_crop.height {
            corrected_texture_rects.insert(frame_name.clone(), atlas_crop);
        }
        trim_by_name.insert(frame_name.clone(), trim_transparent_insets(&final_sprite));
        sprites.insert(frame_name, final_sprite);
    }

    let root_dict_mut = plist_root
        .as_dictionary_mut()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames_mut = frames_dictionary_mut(root_dict_mut)?;

    for (frame_name, corrected) in corrected_texture_rects {
        if let Some(frame_dict) = frames_mut
            .get_mut(&frame_name)
            .and_then(Value::as_dictionary_mut)
        {
            frame_dict.insert(
                "textureRect".to_string(),
                Value::String(format_texture_rect(&corrected)),
            );
        }
    }

    if !frame_texture_updates.is_empty() {
        apply_frame_texture_updates(
            frames_mut,
            &mut sprites,
            &mut trim_by_name,
            frame_texture_updates,
        )?;
    }

    for update in updates {
        let Some(frame_dict) = frames_mut
            .get_mut(&update.name)
            .and_then(Value::as_dictionary_mut)
        else {
            continue;
        };
        let trim = trim_by_name
            .get(&update.name)
            .cloned()
            .unwrap_or(TrimInsets {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            });
        let pre_merge_offset = IconEditorPoint {
            x: update.sprite_offset.x - (trim.left as f32 / 2.0) + (trim.right as f32 / 2.0),
            y: update.sprite_offset.y + (trim.top as f32 / 2.0) - (trim.bottom as f32 / 2.0),
        };
        frame_dict.insert(
            "spriteOffset".to_string(),
            Value::String(format_pair_f32(&pre_merge_offset)),
        );
    }

    let old_sprite_stem = strip_graphics_tier_suffix(&old_stem);
    let new_sprite_stem = strip_graphics_tier_suffix(new_stem);
    rename_plist_sheet_identifiers(
        &mut plist_root,
        &old_stem,
        new_stem,
        old_sprite_stem.as_str(),
        new_sprite_stem.as_str(),
    )?;

    let copied_plist_path = dest_plist_path.to_path_buf();
    let copied_atlas_path = dest_plist_path.with_file_name(format!("{new_stem}.png"));

    let root_dict_mut = plist_root
        .as_dictionary_mut()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    if !root_dict_mut.contains_key("metadata") {
        root_dict_mut.insert("metadata".to_string(), Value::Dictionary(Dictionary::new()));
    }
    if let Some(metadata) = root_dict_mut
        .get_mut("metadata")
        .and_then(Value::as_dictionary_mut)
    {
        let copied_file_name = copied_atlas_path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("icons.png")
            .to_string();
        let copied_metadata_file_name = format!("icons/{copied_file_name}");
        metadata.insert(
            "textureFileName".to_string(),
            Value::String(copied_metadata_file_name.clone()),
        );
        metadata.insert(
            "realTextureFileName".to_string(),
            Value::String(copied_metadata_file_name),
        );
    }

    let mut remerge_sprites = if frame_texture_updates.is_empty() {
        collect_sheet_sprites_for_remerge(&plist_root, &atlas_rgba)?
    } else {
        sprites
    };
    if !frame_texture_updates.is_empty() {
        merge_sheet_to_atlas(&copied_plist_path, &mut plist_root, &mut remerge_sprites)?;
    } else {
        let merger_options = MergerOptions {
            include_outside_plist_files: false,
            dimensions: None,
            sheet_concurrency: 1,
        };
        let sheet_label = copied_plist_path.to_string_lossy().to_string();
        let mut on_sprite_loaded = |_label: String| {};
        let (merged_atlas, _w, _h, _count, _issues) = merge_plist_from_memory(
            &mut plist_root,
            &mut remerge_sprites,
            sheet_label.as_str(),
            &merger_options,
            &mut on_sprite_loaded,
        )?;
        ensure_atlas_in_plist_folder(&copied_plist_path, &copied_atlas_path)?;
        save_rgba_png_fast(&copied_atlas_path, &merged_atlas)?;
    }
    write_plist_atomically(&copied_plist_path, &plist_root)?;

    Ok(IconEditorRenameResult {
        plist_path: copied_plist_path.to_string_lossy().to_string(),
        atlas_path: copied_atlas_path.to_string_lossy().to_string(),
    })
}

fn frame_key_stem(name: &str) -> &str {
    name.trim().strip_suffix(".png").unwrap_or(name.trim())
}

fn ensure_png_frame_key(name: &str) -> String {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.ends_with(".png") {
        trimmed.to_string()
    } else {
        format!("{trimmed}.png")
    }
}

fn find_frame_key(frames: &Dictionary, name: &str) -> Option<String> {
    let stem = frame_key_stem(name);
    frames
        .keys()
        .find(|key| frame_key_stem(key).eq_ignore_ascii_case(stem))
        .cloned()
}

fn load_icon_editor_plist(plist_path: &Path) -> Result<Value, AppError> {
    ensure_existing_user_file(plist_path)?;
    let mut plist_root = Value::from_file(plist_path)
        .map_err(|err| AppError::ParseError(format!("failed to parse plist: {err}")))?;
    normalize_plist_frames_to_format3(&mut plist_root);
    strip_incompatible_icon_editor_frames(&mut plist_root)?;
    Ok(plist_root)
}

fn keep_icon_editor_frame(name: &str, value: &Value, sheet_has_icon_named_frames: bool) -> bool {
    if !frame_matches_icon_plist_format(value) {
        return false;
    }
    if sheet_has_icon_named_frames {
        return icon_stem_from_frame_name(name).is_some();
    }
    true
}

fn strip_incompatible_icon_editor_frames(plist_root: &mut Value) -> Result<Vec<String>, AppError> {
    let root_dict = plist_root
        .as_dictionary_mut()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames = frames_dictionary_mut(root_dict)?;
    let sheet_has_icon_named_frames = frames
        .keys()
        .any(|name| icon_stem_from_frame_name(name).is_some());
    let mut removed = Vec::new();
    let names: Vec<String> = frames.keys().cloned().collect();
    for name in names {
        let keep = frames
            .get(&name)
            .is_some_and(|value| keep_icon_editor_frame(&name, value, sheet_has_icon_named_frames));
        if !keep {
            frames.remove(&name);
            removed.push(name);
        }
    }
    Ok(removed)
}

fn frames_dictionary(root_dict: &Dictionary) -> Result<&Dictionary, AppError> {
    root_dict
        .get("frames")
        .and_then(Value::as_dictionary)
        .ok_or_else(|| {
            AppError::ParseError("plist missing top-level `frames` dictionary".to_string())
        })
}

fn frames_dictionary_mut(root_dict: &mut Dictionary) -> Result<&mut Dictionary, AppError> {
    root_dict
        .get_mut("frames")
        .and_then(Value::as_dictionary_mut)
        .ok_or_else(|| {
            AppError::ParseError("plist missing top-level `frames` dictionary".to_string())
        })
}

fn empty_icon_editor_plist(atlas_file_name: &str) -> Value {
    let mut metadata = Dictionary::new();
    metadata.insert("format".to_string(), Value::from(3i64));
    metadata.insert(
        "pixelFormat".to_string(),
        Value::String("RGBA8888".to_string()),
    );
    metadata.insert("premultiplyAlpha".to_string(), Value::Boolean(false));
    metadata.insert(
        "textureFileName".to_string(),
        Value::String(atlas_file_name.to_string()),
    );
    metadata.insert(
        "realTextureFileName".to_string(),
        Value::String(atlas_file_name.to_string()),
    );

    let mut root = Dictionary::new();
    root.insert("frames".to_string(), Value::Dictionary(Dictionary::new()));
    root.insert("metadata".to_string(), Value::Dictionary(metadata));
    Value::Dictionary(root)
}

fn resolve_atlas_path(plist_path: &Path, root_dict: &Dictionary) -> Result<PathBuf, AppError> {
    if let Some(path) =
        crate::core::plist_assets::resolve_image_beside_plist(plist_path, Some(root_dict))
    {
        return Ok(path);
    }
    let diagnostic =
        crate::core::plist_assets::diagnose_missing_atlas_image(plist_path, Some(root_dict));
    #[cfg(debug_assertions)]
    eprintln!("[icon_editor] atlas resolve failed:\n{diagnostic}");
    Err(AppError::IoError(format!(
        "Icon sheet PNG not found beside the plist.\n\n{diagnostic}"
    )))
}

/// Refuse an atlas that is really outside the plist's folder, for example through a symlink.
///
/// The name lookup already stays in the folder. This is the second check, before a write or move.
/// An atlas that does not exist yet passes; a dangling symlink does not.
fn ensure_atlas_in_plist_folder(plist_path: &Path, atlas_path: &Path) -> Result<(), AppError> {
    if atlas_path.symlink_metadata().is_err() {
        return Ok(());
    }
    let parent_dir = plist_path
        .parent()
        .ok_or(AppError::InvalidPath("plist path has no parent directory"))?;
    ensure_canonical_under_root(atlas_path, parent_dir).map(|_| ())
}

/// [`resolve_atlas_path`] for callers that overwrite or move the atlas.
fn resolve_atlas_path_to_modify(
    plist_path: &Path,
    root_dict: &Dictionary,
) -> Result<PathBuf, AppError> {
    let atlas_path = resolve_atlas_path(plist_path, root_dict)?;
    ensure_atlas_in_plist_folder(plist_path, &atlas_path)?;
    Ok(atlas_path)
}

/// Where to write the merged atlas: the existing one, or `{plist stem}.png` when there is none.
fn resolve_atlas_path_for_write(
    plist_path: &Path,
    root_dict: &Dictionary,
) -> Result<PathBuf, AppError> {
    let atlas_path = match resolve_atlas_path(plist_path, root_dict) {
        Ok(path) => path,
        Err(_) => {
            let stem = plist_path
                .file_stem()
                .and_then(|value| value.to_str())
                .ok_or(AppError::InvalidPath("plist file name is invalid"))?;
            plist_path.with_file_name(format!("{stem}.png"))
        }
    };
    ensure_atlas_in_plist_folder(plist_path, &atlas_path)?;
    Ok(atlas_path)
}

fn write_plist_atomically(path: &Path, value: &Value) -> Result<(), AppError> {
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(AppError::InvalidPath("invalid plist file name"))?;
    let temp_path = path.with_file_name(format!("{file_name}.tmp"));

    let mut output = value.clone();
    if strip_incompatible_icon_editor_frames(&mut output).is_err() {
        output = value.clone();
    }
    denormalize_plist_if_format2(&mut output);

    output
        .to_file_xml(&temp_path)
        .map_err(|err| AppError::IoError(err.to_string()))?;
    fs::rename(temp_path, path)?;
    Ok(())
}

fn upsert_metadata_size(
    root_dict: &mut Dictionary,
    width: u32,
    height: u32,
) -> Result<(), AppError> {
    if !root_dict.contains_key("metadata") {
        root_dict.insert("metadata".to_string(), Value::Dictionary(Dictionary::new()));
    }
    let metadata = root_dict
        .get_mut("metadata")
        .and_then(Value::as_dictionary_mut)
        .ok_or_else(|| AppError::ParseError("metadata section must be dictionary".to_string()))?;
    metadata.insert(
        "size".to_string(),
        Value::String(format!("{{{},{} }}", width.max(1), height.max(1)).replace(" ", "")),
    );
    Ok(())
}

fn get_required_string<'a>(dict: &'a Dictionary, key: &str) -> Result<&'a str, AppError> {
    dict.get(key)
        .and_then(Value::as_string)
        .ok_or_else(|| AppError::ParseError(format!("missing or invalid `{key}`")))
}

fn get_optional_string<'a>(dict: &'a Dictionary, key: &str) -> Option<&'a str> {
    dict.get(key).and_then(Value::as_string)
}

fn parse_pair_u32(raw: &str) -> Result<IconEditorSize, AppError> {
    let parts = parse_numeric_list(raw)?;
    if parts.len() != 2 {
        return Err(AppError::ParseError(format!(
            "expected 2 numbers in pair `{raw}`"
        )));
    }
    let width = number_to_u32(parts[0])?;
    let height = number_to_u32(parts[1])?;
    Ok(IconEditorSize { width, height })
}

fn parse_pair_f32(raw: &str) -> Result<IconEditorPoint, AppError> {
    let parts = parse_numeric_list(raw)?;
    if parts.len() != 2 {
        return Err(AppError::ParseError(format!(
            "expected 2 numbers in pair `{raw}`"
        )));
    }
    Ok(IconEditorPoint {
        x: parts[0],
        y: parts[1],
    })
}

fn parse_texture_rect(raw: &str) -> Result<IconEditorRect, AppError> {
    let parts = parse_numeric_list(raw)?;
    if parts.len() != 4 {
        return Err(AppError::ParseError(format!(
            "textureRect expected 4 numbers in `{raw}`"
        )));
    }
    Ok(IconEditorRect {
        x: number_to_u32(parts[0])?,
        y: number_to_u32(parts[1])?,
        width: number_to_u32(parts[2])?,
        height: number_to_u32(parts[3])?,
    })
}

/// Atlas crop rectangle for a frame, matching splitter `extract_frame_image` logic:
/// origin from `textureRect`, dimensions from `spriteSize` (swapped when rotated).
fn atlas_crop_rect_for_frame(
    texture_rect: &IconEditorRect,
    sprite_size: IconEditorSize,
    texture_rotated: bool,
) -> IconEditorRect {
    let crop_width = sprite_size.width.max(1);
    let crop_height = sprite_size.height.max(1);
    let (width, height) = if texture_rotated {
        (crop_height, crop_width)
    } else {
        (crop_width, crop_height)
    };
    IconEditorRect {
        x: texture_rect.x,
        y: texture_rect.y,
        width,
        height,
    }
}

fn fit_sprite_to_size(sprite: RgbaImage, sprite_size: IconEditorSize) -> RgbaImage {
    if sprite.width() == sprite_size.width && sprite.height() == sprite_size.height {
        return sprite;
    }
    let mut resized = RgbaImage::from_pixel(
        sprite_size.width.max(1),
        sprite_size.height.max(1),
        image::Rgba([0, 0, 0, 0]),
    );
    let copy_w = sprite.width().min(resized.width());
    let copy_h = sprite.height().min(resized.height());
    for y in 0..copy_h {
        for x in 0..copy_w {
            resized.put_pixel(x, y, *sprite.get_pixel(x, y));
        }
    }
    resized
}

fn extract_frame_sprite_from_atlas(
    atlas_rgba: &RgbaImage,
    texture_rect: &IconEditorRect,
    sprite_size: IconEditorSize,
    texture_rotated: bool,
) -> Result<RgbaImage, AppError> {
    let crop_rect = atlas_crop_rect_for_frame(texture_rect, sprite_size, texture_rotated);
    let atlas_width = atlas_rgba.width();
    let atlas_height = atlas_rgba.height();

    if crop_rect.x >= atlas_width || crop_rect.y >= atlas_height {
        return Ok(transparent_1x1_sprite());
    }

    let safe_width = crop_rect
        .width
        .min(atlas_width.saturating_sub(crop_rect.x))
        .max(1);
    let safe_height = crop_rect
        .height
        .min(atlas_height.saturating_sub(crop_rect.y))
        .max(1);

    let raw_crop = image::imageops::crop_imm(
        atlas_rgba,
        crop_rect.x,
        crop_rect.y,
        safe_width,
        safe_height,
    )
    .to_image();

    let sprite = if texture_rotated {
        image::imageops::rotate270(&raw_crop)
    } else {
        raw_crop
    };

    Ok(fit_sprite_to_size(sprite, sprite_size))
}

fn clear_atlas_rect(atlas: &mut RgbaImage, rect: &IconEditorRect) {
    if rect.width == 0 || rect.height == 0 {
        return;
    }
    let max_x = rect.x.saturating_add(rect.width).min(atlas.width());
    let max_y = rect.y.saturating_add(rect.height).min(atlas.height());
    for y in rect.y..max_y {
        for x in rect.x..max_x {
            atlas.put_pixel(x, y, image::Rgba([0, 0, 0, 0]));
        }
    }
}

fn remerge_and_write_sheet(
    plist_path: &Path,
    plist_root: &mut Value,
    sprites: &mut BTreeMap<String, RgbaImage>,
) -> Result<(), AppError> {
    merge_sheet_to_atlas(plist_path, plist_root, sprites)?;
    write_plist_atomically(plist_path, plist_root)
}

fn merge_sprites_into_atlas(
    plist_root: &mut Value,
    sprites: &mut BTreeMap<String, RgbaImage>,
    sheet_label: &str,
) -> Result<RgbaImage, AppError> {
    let merger_options = MergerOptions {
        include_outside_plist_files: false,
        dimensions: None,
        sheet_concurrency: 1,
    };
    let mut on_sprite_loaded = |_label: String| {};
    let (merged_atlas, _w, _h, _count, _issues) = merge_plist_from_memory(
        plist_root,
        sprites,
        sheet_label,
        &merger_options,
        &mut on_sprite_loaded,
    )?;
    Ok(merged_atlas)
}

/// Repacks every sprite upright and writes the atlas. The merge clears `textureRotated`, which has
/// to stay cleared: a rotated sprite takes a slot of the opposite shape and would spill over its
/// neighbors.
fn merge_sheet_to_atlas(
    plist_path: &Path,
    plist_root: &mut Value,
    sprites: &mut BTreeMap<String, RgbaImage>,
) -> Result<(), AppError> {
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let atlas_path = resolve_atlas_path_for_write(plist_path, root_dict)?;
    let sheet_label = plist_path.to_string_lossy().to_string();
    let merged_atlas = merge_sprites_into_atlas(plist_root, sprites, sheet_label.as_str())?;
    save_rgba_png_fast(&atlas_path, &merged_atlas)
}

fn rotate_sprite_image(sprite: RgbaImage, direction: IconEditorRotateDirection) -> RgbaImage {
    match direction {
        IconEditorRotateDirection::Clockwise => image::imageops::rotate90(&sprite),
        IconEditorRotateDirection::CounterClockwise => image::imageops::rotate270(&sprite),
    }
}

fn swap_icon_editor_size(size: IconEditorSize) -> IconEditorSize {
    IconEditorSize {
        width: size.height,
        height: size.width,
    }
}

fn rotate_sprite_offset(
    offset: IconEditorPoint,
    direction: IconEditorRotateDirection,
) -> IconEditorPoint {
    match direction {
        IconEditorRotateDirection::Clockwise => IconEditorPoint {
            x: offset.y,
            y: -offset.x,
        },
        IconEditorRotateDirection::CounterClockwise => IconEditorPoint {
            x: -offset.y,
            y: offset.x,
        },
    }
}

fn snapshot_texture_rotated_flags(frames: &Dictionary) -> BTreeMap<String, bool> {
    frames
        .iter()
        .map(|(name, value)| {
            let rotated = value
                .as_dictionary()
                .and_then(|dict| dict.get("textureRotated"))
                .and_then(Value::as_boolean)
                .unwrap_or(false);
            (name.clone(), rotated)
        })
        .collect()
}

fn restore_texture_rotated_flags(frames: &mut Dictionary, snapshot: &BTreeMap<String, bool>) {
    for (name, rotated) in snapshot {
        if let Some(frame_dict) = frames.get_mut(name).and_then(Value::as_dictionary_mut) {
            frame_dict.insert("textureRotated".to_string(), Value::Boolean(*rotated));
        }
    }
}

fn decode_png_data_url(png_data_url: &str) -> Result<RgbaImage, AppError> {
    let encoded = png_data_url
        .split_once(',')
        .map(|(_, data)| data)
        .ok_or_else(|| AppError::ParseError("invalid png data url".to_string()))?;
    let bytes = BASE64_STANDARD
        .decode(encoded)
        .map_err(|err| AppError::ParseError(format!("failed to decode png data: {err}")))?;
    image::load_from_memory(&bytes)
        .map_err(|err| AppError::ParseError(format!("failed to decode png image: {err}")))
        .map(|image| image.to_rgba8())
}

fn write_frame_texture_metadata(
    frame_dict: &mut Dictionary,
    update: &IconEditorFrameTextureUpdate,
) -> Result<(), AppError> {
    let size_text = format!(
        "{{{},{} }}",
        update.sprite_size.width, update.sprite_size.height
    )
    .replace(" ", "");
    let source_text = format!(
        "{{{},{} }}",
        update.sprite_source_size.width, update.sprite_source_size.height
    )
    .replace(" ", "");
    frame_dict.insert("spriteSize".to_string(), Value::String(size_text));
    frame_dict.insert("spriteSourceSize".to_string(), Value::String(source_text));
    frame_dict.insert(
        "spriteOffset".to_string(),
        Value::String(format_pair_f32(&update.sprite_offset)),
    );
    frame_dict.insert(
        "textureRotated".to_string(),
        Value::Boolean(update.texture_rotated),
    );
    if update.is_new_frame {
        frame_dict.insert("aliases".to_string(), Value::Array(Vec::new()));
        frame_dict.insert(
            "textureRect".to_string(),
            Value::String(format_texture_rect(&IconEditorRect {
                x: 0,
                y: 0,
                width: update.sprite_size.width,
                height: update.sprite_size.height,
            })),
        );
    }
    Ok(())
}

fn apply_frame_texture_updates(
    frames_mut: &mut Dictionary,
    sprites: &mut BTreeMap<String, RgbaImage>,
    trim_by_name: &mut BTreeMap<String, TrimInsets>,
    updates: &[IconEditorFrameTextureUpdate],
) -> Result<(), AppError> {
    for update in updates {
        let rgba = decode_png_data_url(&update.png_data_url)?;
        let plist_key = if update.is_new_frame {
            let plist_key = ensure_png_frame_key(&update.name);
            if find_frame_key(frames_mut, &plist_key).is_some() {
                return Err(AppError::InvalidOperation(
                    "frame already exists in gamesheet plist",
                ));
            }
            let mut frame_dict = Dictionary::new();
            write_frame_texture_metadata(&mut frame_dict, update)?;
            frames_mut.insert(plist_key.clone(), Value::Dictionary(frame_dict));
            plist_key
        } else {
            let key = find_frame_key(frames_mut, &update.name).ok_or_else(|| {
                AppError::ParseError(format!("frame `{}` not found in plist", update.name))
            })?;
            let frame_dict = frames_mut
                .get_mut(&key)
                .and_then(Value::as_dictionary_mut)
                .ok_or_else(|| {
                    AppError::ParseError(format!("frame `{key}` is not a dictionary"))
                })?;
            write_frame_texture_metadata(frame_dict, update)?;
            key
        };
        trim_by_name.insert(plist_key.clone(), trim_transparent_insets(&rgba));
        sprites.insert(plist_key, rgba);
    }
    Ok(())
}

fn finalize_merged_atlas_preserving_texture_rotated(
    plist_path: &Path,
    plist_root: &mut Value,
    sprites: &mut BTreeMap<String, RgbaImage>,
    texture_rotated_snapshot: &BTreeMap<String, bool>,
) -> Result<(), AppError> {
    let atlas_path = {
        let root_dict = plist_root
            .as_dictionary()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        resolve_atlas_path_for_write(plist_path, root_dict)?
    };
    let sheet_label = plist_path.to_string_lossy().to_string();
    let mut merged_atlas = merge_sprites_into_atlas(plist_root, sprites, sheet_label.as_str())?;

    {
        let root_dict_mut = plist_root
            .as_dictionary_mut()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        let frames_mut = frames_dictionary_mut(root_dict_mut)?;
        restore_texture_rotated_flags(frames_mut, texture_rotated_snapshot);
    }

    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames = frames_dictionary(root_dict)?;
    for (frame_key, texture_rotated) in texture_rotated_snapshot {
        if !texture_rotated {
            continue;
        }
        let Some(frame_dict) = frames.get(frame_key).and_then(Value::as_dictionary) else {
            continue;
        };
        reencode_texture_rotated_frame_in_atlas(&mut merged_atlas, frame_dict)?;
    }

    save_rgba_png_fast(&atlas_path, &merged_atlas)
}

fn apply_rotation_metadata_to_frame(
    frame_dict: &mut Dictionary,
    direction: IconEditorRotateDirection,
) -> Result<(), AppError> {
    let sprite_size = parse_pair_u32(get_required_string(frame_dict, "spriteSize")?)?;
    let new_size = swap_icon_editor_size(sprite_size);
    let size_text = format!("{{{},{} }}", new_size.width, new_size.height).replace(" ", "");
    frame_dict.insert("spriteSize".to_string(), Value::String(size_text.clone()));

    if get_optional_string(frame_dict, "spriteSourceSize").is_some() {
        let source_size = parse_pair_u32(get_required_string(frame_dict, "spriteSourceSize")?)?;
        let new_source = swap_icon_editor_size(source_size);
        frame_dict.insert(
            "spriteSourceSize".to_string(),
            Value::String(
                format!("{{{},{} }}", new_source.width, new_source.height).replace(" ", ""),
            ),
        );
    } else {
        frame_dict.insert("spriteSourceSize".to_string(), Value::String(size_text));
    }

    let offset =
        parse_pair_f32(get_optional_string(frame_dict, "spriteOffset").unwrap_or("{0,0}"))?;
    let rotated_offset = rotate_sprite_offset(offset, direction);
    frame_dict.insert(
        "spriteOffset".to_string(),
        Value::String(format_pair_f32(&rotated_offset)),
    );

    Ok(())
}

fn reencode_texture_rotated_frame_in_atlas(
    atlas: &mut RgbaImage,
    frame_dict: &Dictionary,
) -> Result<(), AppError> {
    let texture_rect = parse_texture_rect(get_required_string(frame_dict, "textureRect")?)?;
    let sprite_size = parse_pair_u32(get_required_string(frame_dict, "spriteSize")?)?;

    if texture_rect.x >= atlas.width() || texture_rect.y >= atlas.height() {
        return Ok(());
    }

    let safe_width = sprite_size
        .width
        .min(atlas.width().saturating_sub(texture_rect.x))
        .max(1);
    let safe_height = sprite_size
        .height
        .min(atlas.height().saturating_sub(texture_rect.y))
        .max(1);
    let upright = image::imageops::crop_imm(
        atlas,
        texture_rect.x,
        texture_rect.y,
        safe_width,
        safe_height,
    )
    .to_image();
    let stored = image::imageops::rotate270(&upright);
    let atlas_crop = atlas_crop_rect_for_frame(&texture_rect, sprite_size, true);
    clear_atlas_rect(atlas, &atlas_crop);
    image::imageops::overlay(
        atlas,
        &stored,
        i64::from(atlas_crop.x),
        i64::from(atlas_crop.y),
    );
    Ok(())
}

fn number_to_u32(value: f32) -> Result<u32, AppError> {
    if !value.is_finite() || value < 0.0 {
        return Err(AppError::ParseError(format!(
            "expected non-negative finite number, got `{value}`"
        )));
    }
    Ok(value.round() as u32)
}

fn parse_numeric_list(raw: &str) -> Result<Vec<f32>, AppError> {
    let cleaned = raw.trim().replace(['{', '}'], " ");
    let mut out: Vec<f32> = Vec::new();
    for chunk in cleaned.split(',') {
        let token = chunk.trim();
        if token.is_empty() {
            continue;
        }
        let parsed = token
            .parse::<f32>()
            .map_err(|_| AppError::ParseError(format!("invalid number `{token}` in `{raw}`")))?;
        out.push(parsed);
    }
    Ok(out)
}

#[derive(Debug, Clone)]
struct TrimInsets {
    left: u32,
    top: u32,
    right: u32,
    bottom: u32,
}

fn trim_transparent_insets(image: &RgbaImage) -> TrimInsets {
    let width = image.width();
    let height = image.height();
    if width == 0 || height == 0 {
        return TrimInsets {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
    }

    let mut min_x = width;
    let mut min_y = height;
    let mut max_x = 0_u32;
    let mut max_y = 0_u32;
    let mut found = false;
    for y in 0..height {
        for x in 0..width {
            if image.get_pixel(x, y).0[3] == 0 {
                continue;
            }
            found = true;
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x);
            max_y = max_y.max(y);
        }
    }

    if !found {
        return TrimInsets {
            left: 0,
            top: 0,
            right: width.saturating_sub(1),
            bottom: height.saturating_sub(1),
        };
    }

    TrimInsets {
        left: min_x,
        top: min_y,
        right: width.saturating_sub(max_x + 1),
        bottom: height.saturating_sub(max_y + 1),
    }
}

fn format_pair_f32(value: &IconEditorPoint) -> String {
    format!("{{{:.1},{:.1}}}", value.x, value.y)
}

fn format_texture_rect(rect: &IconEditorRect) -> String {
    format!(
        "{{{{{},{}}},{{{},{} }}}}",
        rect.x, rect.y, rect.width, rect.height
    )
    .replace(" ", "")
}

fn transparent_1x1_sprite() -> RgbaImage {
    RgbaImage::from_pixel(1, 1, image::Rgba([0, 0, 0, 0]))
}

fn collect_sheet_sprites_for_remerge(
    plist_root: &Value,
    atlas_rgba: &RgbaImage,
) -> Result<BTreeMap<String, RgbaImage>, AppError> {
    let root_dict = plist_root
        .as_dictionary()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
    let frames = frames_dictionary(root_dict)?;
    let mut frame_names: Vec<String> = frames.keys().cloned().collect();
    frame_names.sort();

    let mut sprites: BTreeMap<String, RgbaImage> = BTreeMap::new();
    for frame_name in frame_names {
        let frame_dict = frames
            .get(&frame_name)
            .and_then(Value::as_dictionary)
            .ok_or_else(|| {
                AppError::ParseError(format!("frame `{frame_name}` is not a dictionary"))
            })?;
        let texture_rect = parse_texture_rect(get_required_string(frame_dict, "textureRect")?)?;
        let sprite_size = parse_pair_u32(get_required_string(frame_dict, "spriteSize")?)?;
        let texture_rotated = frame_dict
            .get("textureRotated")
            .and_then(Value::as_boolean)
            .unwrap_or(false);
        let final_sprite = extract_frame_sprite_from_atlas(
            &atlas_rgba,
            &texture_rect,
            sprite_size,
            texture_rotated,
        )?;

        sprites.insert(frame_name, final_sprite);
    }

    Ok(sprites)
}

fn rename_plist_sheet_identifiers(
    plist_root: &mut Value,
    old_stem: &str,
    new_stem: &str,
    old_sprite_stem: &str,
    new_sprite_stem: &str,
) -> Result<(), AppError> {
    if old_stem == new_stem && old_sprite_stem == new_sprite_stem {
        return Ok(());
    }

    let root = plist_root
        .as_dictionary_mut()
        .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;

    if let Some(Value::Dictionary(frames)) = root.get_mut("frames") {
        let old_keys: Vec<String> = frames.keys().cloned().collect();
        let mut renamed_frames = Dictionary::new();
        for old_key in old_keys {
            let new_key = apply_rename_replacements(
                &old_key,
                old_stem,
                new_stem,
                old_sprite_stem,
                new_sprite_stem,
            );
            if let Some(frame_value) = frames.remove(&old_key) {
                renamed_frames.insert(new_key, frame_value);
            }
        }
        *frames = renamed_frames;
    }

    rename_all_string_values(
        plist_root,
        old_stem,
        new_stem,
        old_sprite_stem,
        new_sprite_stem,
    );
    Ok(())
}

fn rename_all_string_values(
    value: &mut Value,
    old_stem: &str,
    new_stem: &str,
    old_sprite_stem: &str,
    new_sprite_stem: &str,
) {
    match value {
        Value::String(text) => {
            *text = apply_rename_replacements(
                text.as_str(),
                old_stem,
                new_stem,
                old_sprite_stem,
                new_sprite_stem,
            );
        }
        Value::Dictionary(dict) => {
            for (_, child) in dict.iter_mut() {
                rename_all_string_values(
                    child,
                    old_stem,
                    new_stem,
                    old_sprite_stem,
                    new_sprite_stem,
                );
            }
        }
        Value::Array(items) => {
            for child in items.iter_mut() {
                rename_all_string_values(
                    child,
                    old_stem,
                    new_stem,
                    old_sprite_stem,
                    new_sprite_stem,
                );
            }
        }
        _ => {}
    }
}

fn apply_rename_replacements(
    text: &str,
    old_stem: &str,
    new_stem: &str,
    old_sprite_stem: &str,
    new_sprite_stem: &str,
) -> String {
    let mut output = text.to_string();
    if old_stem != new_stem && !old_stem.is_empty() {
        output = output.replace(old_stem, new_stem);
    }
    if old_sprite_stem != new_sprite_stem && !old_sprite_stem.is_empty() {
        output = output.replace(old_sprite_stem, new_sprite_stem);
    }
    output
}

fn strip_graphics_tier_suffix(stem: &str) -> String {
    if let Some(value) = stem.strip_suffix("-uhd") {
        return value.to_string();
    }
    if let Some(value) = stem.strip_suffix("-hd") {
        return value.to_string();
    }
    stem.to_string()
}

#[cfg(test)]
mod tests {
    use super::{
        icon_editor_copy_sheet, icon_editor_create_sheet, icon_editor_rename_sheet,
        icon_editor_rotate_frame, icon_editor_save_plist, icon_editor_sheet_info,
        icon_editor_swap_rename_sheet, IconEditorFrameTextureUpdate, IconEditorPoint,
        IconEditorSize,
    };
    use crate::core::errors::AppError;
    use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
    use base64::Engine as _;
    use image::{ImageFormat, Rgba, RgbaImage};
    use plist::Value;
    use std::collections::BTreeMap;
    use std::fs;
    use std::io::Cursor;

    fn write_mixed_icon_sheet(dir: &std::path::Path) -> std::path::PathBuf {
        let plist_path = dir.join("player_01-uhd.plist");
        let png_path = dir.join("player_01-uhd.png");
        let mut atlas = RgbaImage::from_pixel(64, 64, Rgba([0, 0, 0, 0]));
        for y in 0..12 {
            for x in 0..12 {
                atlas.put_pixel(x, y, Rgba([40, 180, 255, 255]));
            }
        }
        for y in 1..20 {
            for x in 1..20 {
                atlas.put_pixel(x + 20, y, Rgba([255, 0, 80, 255]));
            }
        }
        atlas.save(&png_path).expect("atlas png");
        fs::write(
            &plist_path,
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>frames</key>
  <dict>
    <key>player_01_001.png</key>
    <dict>
      <key>aliases</key>
      <array/>
      <key>spriteOffset</key>
      <string>{0,0}</string>
      <key>spriteSize</key>
      <string>{12,12}</string>
      <key>spriteSourceSize</key>
      <string>{12,12}</string>
      <key>textureRect</key>
      <string>{{0,0},{12,12}}</string>
      <key>textureRotated</key>
      <false/>
    </dict>
    <key>Viper_WaterMark.png</key>
    <dict>
      <key>aliases</key>
      <array/>
      <key>spriteOffset</key>
      <string></string>
      <key>spriteSize</key>
      <string>{342,166}</string>
      <key>spriteSourceSize</key>
      <string></string>
      <key>textureRect</key>
      <string>{{1,1},{342,166}}</string>
      <key>textureRotated</key>
      <false/>
    </dict>
  </dict>
  <key>metadata</key>
  <dict>
    <key>textureFileName</key>
    <string>player_01-uhd.png</string>
  </dict>
</dict></plist>"#,
        )
        .expect("plist");
        plist_path
    }

    /// `root/pack/<stem>.plist` whose metadata names `texture_name`. No atlas is written.
    fn write_sheet_naming(
        root: &std::path::Path,
        stem: &str,
        texture_name: &str,
    ) -> std::path::PathBuf {
        let pack = root.join("pack");
        fs::create_dir_all(&pack).expect("pack dir");
        let plist_path = pack.join(format!("{stem}.plist"));
        fs::write(
            &plist_path,
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>frames</key><dict>
    <key>{stem}_001.png</key><dict>
      <key>aliases</key><array/>
      <key>spriteOffset</key><string>{{0,0}}</string>
      <key>spriteSize</key><string>{{12,12}}</string>
      <key>spriteSourceSize</key><string>{{12,12}}</string>
      <key>textureRect</key><string>{{{{0,0}},{{12,12}}}}</string>
      <key>textureRotated</key><false/>
    </dict>
  </dict>
  <key>metadata</key><dict>
    <key>format</key><integer>3</integer>
    <key>realTextureFileName</key><string>{texture_name}</string>
    <key>textureFileName</key><string>{texture_name}</string>
  </dict>
</dict></plist>"#
            ),
        )
        .expect("plist");
        plist_path
    }

    fn write_atlas(path: &std::path::Path) -> Vec<u8> {
        fs::create_dir_all(path.parent().expect("parent")).expect("atlas dir");
        RgbaImage::from_pixel(32, 32, Rgba([40, 180, 255, 255]))
            .save(path)
            .expect("atlas png");
        fs::read(path).expect("atlas bytes")
    }

    fn fresh_root(label: &str) -> std::path::PathBuf {
        let root =
            std::env::temp_dir().join(format!("tm-icon-editor-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("temp dir");
        root
    }

    fn file_names(dir: &std::path::Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .expect("read dir")
            .map(|entry| {
                entry
                    .expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        names.sort();
        names
    }

    #[test]
    fn save_and_rename_leave_an_atlas_outside_the_folder_alone() {
        let root = fresh_root("outside-atlas");
        let outside = root.join("outside.png");
        let outside_bytes = write_atlas(&outside);
        for name in ["../outside.png", &outside.to_string_lossy()] {
            let plist_path = write_sheet_naming(&root, "player_01", name);
            let plist_bytes = fs::read(&plist_path).expect("plist bytes");

            assert!(icon_editor_sheet_info(&plist_path).is_err());
            assert!(icon_editor_save_plist(&plist_path, &[], &[], &[]).is_err());
            assert!(icon_editor_rename_sheet(&plist_path, "player_02").is_err());

            assert_eq!(fs::read(&outside).expect("outside"), outside_bytes);
            assert_eq!(fs::read(&plist_path).expect("plist"), plist_bytes);
            assert_eq!(file_names(&root), ["outside.png", "pack"]);
            assert_eq!(file_names(&root.join("pack")), ["player_01.plist"]);
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn swap_rename_fails_before_moving_when_the_other_atlas_is_outside() {
        let root = fresh_root("swap-outside");
        let outside_bytes = write_atlas(&root.join("outside.png"));
        let plist_path = write_sheet_naming(&root, "player_01", "player_01.png");
        write_atlas(&root.join("pack/player_01.png"));
        write_sheet_naming(&root, "player_02", "../outside.png");
        // A second loose image, so the only-image-in-the-folder fallback does not apply.
        write_atlas(&root.join("pack/other.png"));
        let before = file_names(&root.join("pack"));

        assert!(icon_editor_swap_rename_sheet(&plist_path, "player_02").is_err());

        assert_eq!(file_names(&root.join("pack")), before);
        assert_eq!(
            fs::read(root.join("outside.png")).expect("outside"),
            outside_bytes
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn save_and_rename_keep_working_for_a_nested_atlas() {
        let root = fresh_root("nested-atlas");
        let plist_path = write_sheet_naming(&root, "player_01", "icons/atlas.png");
        let atlas_path = root.join("pack/icons/atlas.png");
        let original = write_atlas(&atlas_path);

        icon_editor_save_plist(&plist_path, &[], &[], &[]).expect("save");
        assert_ne!(fs::read(&atlas_path).expect("atlas"), original);

        let renamed = icon_editor_rename_sheet(&plist_path, "player_02").expect("rename");
        assert_eq!(file_names(&root.join("pack")), ["icons", "player_02.plist"]);
        assert_eq!(file_names(&root.join("pack/icons")), ["player_02.png"]);
        let info = icon_editor_sheet_info(std::path::Path::new(&renamed.plist_path)).expect("info");
        assert_eq!(info.atlas_path, renamed.atlas_path);
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn writes_refuse_an_atlas_symlinked_outside_the_folder() {
        use std::os::unix::fs::symlink;

        let root = fresh_root("symlink-atlas");
        let outside = root.join("outside.png");
        let outside_bytes = write_atlas(&outside);
        let plist_path = write_sheet_naming(&root, "player_01", "player_01.png");
        let link = root.join("pack/player_01.png");
        symlink(&outside, &link).expect("symlink");
        let plist_bytes = fs::read(&plist_path).expect("plist bytes");

        // Reading is fine; every write or move is refused.
        icon_editor_sheet_info(&plist_path).expect("sheet info");
        for result in [
            icon_editor_save_plist(&plist_path, &[], &[], &[]),
            icon_editor_rename_sheet(&plist_path, "player_02").map(|_| ()),
            icon_editor_rotate_frame(&plist_path, "player_01_001.png", "clockwise"),
        ] {
            let err = result.expect_err("symlinked atlas");
            assert!(matches!(err, AppError::InvalidPath(_)), "{err}");
        }
        assert_eq!(fs::read(&outside).expect("outside"), outside_bytes);
        assert_eq!(fs::read(&plist_path).expect("plist"), plist_bytes);
        assert_eq!(
            file_names(&root.join("pack")),
            ["player_01.plist", "player_01.png"]
        );

        // A dangling link must not be used to create a file outside the folder.
        fs::remove_file(&link).expect("unlink");
        let missing = root.join("missing.png");
        symlink(&missing, &link).expect("dangling symlink");
        let plist_root = Value::from_file(&plist_path).expect("plist");
        let root_dict = plist_root.as_dictionary().expect("dict");
        assert!(super::resolve_atlas_path_for_write(&plist_path, root_dict).is_err());
        assert!(!missing.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sheet_info_skips_incompatible_watermark_frame() {
        let dir = std::env::temp_dir().join(format!(
            "tm-icon-editor-watermark-info-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let plist_path = write_mixed_icon_sheet(&dir);

        let info = icon_editor_sheet_info(&plist_path).expect("sheet info");
        let names: Vec<&str> = info
            .frames
            .iter()
            .map(|frame| frame.name.as_str())
            .collect();
        assert_eq!(names, vec!["player_01_001.png"]);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_removes_incompatible_watermark_from_output_plist() {
        let dir = std::env::temp_dir().join(format!(
            "tm-icon-editor-watermark-save-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let plist_path = write_mixed_icon_sheet(&dir);

        icon_editor_save_plist(&plist_path, &[], &[], &[]).expect("save");

        let written = Value::from_file(&plist_path).expect("reload");
        let frames = written
            .as_dictionary()
            .and_then(|dict| dict.get("frames"))
            .and_then(Value::as_dictionary)
            .expect("frames");
        assert!(frames.contains_key("player_01_001.png"));
        assert!(!frames.contains_key("Viper_WaterMark.png"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sheet_info_atlas_size_matches_decoded_size() {
        let dir =
            std::env::temp_dir().join(format!("tm-icon-editor-atlas-size-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");

        // Non-square synthetic atlas, so a width/height swap would show.
        let plist_path = write_mixed_icon_sheet(&dir);
        let png_path = dir.join("player_01-uhd.png");
        RgbaImage::from_pixel(70, 45, Rgba([0, 0, 0, 0]))
            .save(&png_path)
            .expect("atlas png");
        let info = icon_editor_sheet_info(&plist_path).expect("sheet info");
        let decoded = image::open(&png_path).expect("decode atlas");
        assert_eq!(
            (info.atlas_size.width, info.atlas_size.height),
            (decoded.width(), decoded.height())
        );
        assert_eq!((info.atlas_size.width, info.atlas_size.height), (70, 45));

        // A real bundled icon sheet.
        let bundled = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("preview-icons");
        for file in ["player_30-uhd.plist", "player_30-uhd.png"] {
            fs::copy(bundled.join(file), dir.join(file)).expect("copy bundled sheet");
        }
        let info = icon_editor_sheet_info(&dir.join("player_30-uhd.plist")).expect("sheet info");
        let decoded = image::open(dir.join("player_30-uhd.png")).expect("decode atlas");
        assert_eq!(
            (info.atlas_size.width, info.atlas_size.height),
            (decoded.width(), decoded.height())
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sheet_info_reports_non_image_atlas() {
        let dir = std::env::temp_dir().join(format!(
            "tm-icon-editor-atlas-garbage-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let plist_path = write_mixed_icon_sheet(&dir);
        let png_path = dir.join("player_01-uhd.png");
        fs::write(&png_path, b"this is not an image").expect("garbage atlas");

        let err = icon_editor_sheet_info(&plist_path).expect_err("non-image atlas must fail");
        // Same text as before the header-only change, which used the full `image::open` error.
        let open_err = image::open(&png_path).expect_err("garbage does not decode");
        let expected = AppError::IoError(format!(
            "Found atlas `{}` but could not open it as an image: {open_err}",
            crate::core::safe_fs::shorten_path_for_display(&png_path)
        ));
        assert_eq!(err.to_string(), expected.to_string());

        let _ = fs::remove_dir_all(&dir);
    }

    fn png_data_url(image: &RgbaImage) -> String {
        let mut bytes = Vec::new();
        image
            .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
            .expect("encode png");
        format!("data:image/png;base64,{}", BASE64_STANDARD.encode(bytes))
    }

    #[test]
    fn creates_sheet_from_texture_updates_without_existing_plist() {
        let dir =
            std::env::temp_dir().join(format!("tm-icon-editor-create-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let plist_path = dir.join("ship_23-uhd.plist");
        let mut sprite = RgbaImage::from_pixel(8, 8, Rgba([0, 0, 0, 0]));
        for y in 1..7 {
            for x in 1..7 {
                sprite.put_pixel(x, y, Rgba([20, 200, 80, 255]));
            }
        }
        let created = icon_editor_create_sheet(
            &plist_path,
            &[],
            &[IconEditorFrameTextureUpdate {
                name: "ship_23_001.png".to_string(),
                png_data_url: png_data_url(&sprite),
                sprite_size: IconEditorSize {
                    width: 8,
                    height: 8,
                },
                sprite_source_size: IconEditorSize {
                    width: 8,
                    height: 8,
                },
                sprite_offset: IconEditorPoint { x: 0.0, y: 0.0 },
                texture_rotated: false,
                is_new_frame: true,
            }],
        )
        .expect("create sheet");

        assert!(std::path::Path::new(&created.plist_path).is_file());
        assert!(std::path::Path::new(&created.atlas_path).is_file());
        let info = icon_editor_sheet_info(&plist_path).expect("sheet info");
        assert_eq!(info.frames.len(), 1);
        assert_eq!(info.frames[0].name, "ship_23_001.png");

        let _ = fs::remove_dir_all(&dir);
    }

    /// Every visible pixel of a saved sheet by frame, keyed by its position in half pixels from
    /// the icon's center (X right, Y down).
    fn placed_pixels(
        plist_path: &std::path::Path,
    ) -> BTreeMap<String, BTreeMap<(i32, i32), [u8; 4]>> {
        let (_, sprites) = super::icon_editor_load_sheet_sprites(plist_path).expect("sprites");
        let info = icon_editor_sheet_info(plist_path).expect("sheet info");
        info.frames
            .iter()
            .map(|frame| {
                let pixels = place(&sprites[&frame.name], &frame.sprite_offset);
                (frame.name.clone(), pixels)
            })
            .collect()
    }

    fn place(sprite: &RgbaImage, offset: &IconEditorPoint) -> BTreeMap<(i32, i32), [u8; 4]> {
        let left = (offset.x * 2.0).round() as i32 - sprite.width() as i32;
        let top = (-offset.y * 2.0).round() as i32 - sprite.height() as i32;
        sprite
            .enumerate_pixels()
            .filter(|(_, _, pixel)| pixel.0[3] > 0)
            .map(|(x, y, pixel)| ((left + x as i32 * 2, top + y as i32 * 2), pixel.0))
            .collect()
    }

    /// A sheet laid out the way packs ship them: a rotated frame is stored turned 90° clockwise.
    fn write_packed_sheet(
        plist_path: &std::path::Path,
        frames: &[(&str, &RgbaImage, &IconEditorPoint, bool)],
    ) {
        let mut atlas = RgbaImage::new(16, 16 * frames.len() as u32);
        let mut entries = String::new();
        for (slot, (name, sprite, offset, rotated)) in frames.iter().enumerate() {
            let y = 16 * slot as u32;
            let (width, height) = sprite.dimensions();
            let stored = if *rotated {
                image::imageops::rotate90(*sprite)
            } else {
                (*sprite).clone()
            };
            image::imageops::replace(&mut atlas, &stored, 0, i64::from(y));
            entries.push_str(&format!(
                "<key>{name}</key><dict>
                <key>spriteOffset</key><string>{{{},{}}}</string>
                <key>spriteSize</key><string>{{{width},{height}}}</string>
                <key>spriteSourceSize</key><string>{{{width},{height}}}</string>
                <key>textureRect</key><string>{{{{0,{y}}},{{{width},{height}}}}}</string>
                <key>textureRotated</key><{rotated}/></dict>",
                offset.x, offset.y
            ));
        }
        let atlas_path = plist_path.with_extension("png");
        let atlas_name = atlas_path.file_name().unwrap().to_string_lossy();
        fs::write(
            plist_path,
            format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict>
                <key>frames</key><dict>{entries}</dict><key>metadata</key><dict>
                <key>format</key><integer>3</integer>
                <key>textureFileName</key><string>{atlas_name}</string></dict></dict></plist>"
            ),
        )
        .expect("plist");
        atlas.save(&atlas_path).expect("atlas png");
    }

    /// Generate secondary saves a sprite as large as the primary with empty edges, as a new frame
    /// or over an existing one. It has to land on the primary, and every other sprite, including
    /// one the pack stored rotated, has to keep its pixels and position.
    #[test]
    fn saving_a_generated_secondary_keeps_every_sprite_in_place() {
        const PRIMARY: &str = "player_01_001.png";
        const SECONDARY: &str = "player_01_2_001.png";
        const GLOW: &str = "player_01_glow_001.png";
        let art = |width, height| {
            RgbaImage::from_fn(width, height, |x, y| {
                Rgba([x as u8 * 20, y as u8 * 30, 200, 255])
            })
        };
        let (primary, glow, old_secondary) = (art(9, 6), art(11, 4), art(7, 3));
        // Lopsided on purpose, so a wrong trim correction moves it.
        let secondary = RgbaImage::from_fn(9, 6, |x, y| {
            let filled = (1..6).contains(&x) && (1..5).contains(&y);
            Rgba(if filled { [255; 4] } else { [0; 4] })
        });
        let offset = IconEditorPoint { x: 2.5, y: -3.0 };
        let size = IconEditorSize {
            width: 9,
            height: 6,
        };

        for (label, existing) in [
            ("new", None),
            ("upright", Some(false)),
            ("rotated", Some(true)),
        ] {
            let dir = fresh_root(&format!("generated-secondary-{label}"));
            let plist_path = dir.join("player_01-uhd.plist");
            let mut frames = vec![
                (PRIMARY, &primary, &offset, false),
                (GLOW, &glow, &offset, true),
            ];
            if let Some(rotated) = existing {
                frames.push((SECONDARY, &old_secondary, &offset, rotated));
            }
            write_packed_sheet(&plist_path, &frames);
            let before = placed_pixels(&plist_path);
            assert_eq!(before[GLOW], place(&glow, &offset), "{label}");

            let update = [IconEditorFrameTextureUpdate {
                name: SECONDARY.to_string(),
                png_data_url: png_data_url(&secondary),
                sprite_size: size,
                sprite_source_size: size,
                sprite_offset: offset.clone(),
                texture_rotated: existing.unwrap_or(false),
                is_new_frame: existing.is_none(),
            }];
            let copy_dir = dir.join("copy");
            fs::create_dir_all(&copy_dir).expect("copy dir");
            let copy_path = copy_dir.join("player_01-uhd.plist");
            icon_editor_copy_sheet(&plist_path, &copy_path, &[], &[], &update).expect("save copy");
            icon_editor_save_plist(&plist_path, &[], &[], &update).expect("save");

            for saved_path in [&plist_path, &copy_path] {
                let saved = placed_pixels(saved_path);
                assert_eq!(saved.len(), 3, "{label}");
                assert_eq!(saved[SECONDARY], place(&secondary, &offset), "{label}");
                assert_eq!(saved[PRIMARY], before[PRIMARY], "{label}");
                assert_eq!(saved[GLOW], before[GLOW], "{label}");
            }
            let _ = fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn rotate_rewrites_the_target_and_keeps_texture_rotated_frame() {
        let dir = std::env::temp_dir().join(format!("tm-icon-rotate-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp");
        let plist_path = dir.join("icons.plist");
        let png_path = dir.join("icons.png");
        let mut atlas = RgbaImage::from_pixel(16, 16, Rgba([0, 0, 0, 0]));
        for y in 0..2 {
            for x in 0..4 {
                atlas.put_pixel(
                    x,
                    y,
                    Rgba([(40 + x * 40) as u8, (10 + y * 80) as u8, 200, 255]),
                );
            }
        }
        for y in 0..3 {
            for x in 0..2 {
                atlas.put_pixel(
                    x,
                    6 + y,
                    Rgba([255, (20 + x * 40) as u8, (30 + y * 40) as u8, 255]),
                );
            }
        }
        atlas.save(&png_path).expect("atlas");
        fs::write(
            &plist_path,
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple Computer//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>frames</key><dict>
    <key>spin.png</key><dict>
      <key>spriteOffset</key><string>{0,0}</string>
      <key>spriteSize</key><string>{4,2}</string>
      <key>spriteSourceSize</key><string>{4,2}</string>
      <key>textureRect</key><string>{{0,0},{4,2}}</string>
      <key>textureRotated</key><false/>
    </dict>
    <key>keep.png</key><dict>
      <key>spriteOffset</key><string>{0,0}</string>
      <key>spriteSize</key><string>{3,2}</string>
      <key>spriteSourceSize</key><string>{3,2}</string>
      <key>textureRect</key><string>{{0,6},{3,2}}</string>
      <key>textureRotated</key><true/>
    </dict>
  </dict>
  <key>metadata</key><dict>
    <key>format</key><integer>3</integer>
    <key>textureFileName</key><string>icons.png</string>
  </dict>
</dict></plist>"#,
        )
        .expect("plist");

        let before_root = plist::Value::from_file(&plist_path).expect("plist");
        let before_atlas = image::open(&png_path).expect("png").to_rgba8();
        let before =
            super::collect_sheet_sprites_for_remerge(&before_root, &before_atlas).expect("sprites");
        let spin = before.get("spin.png").expect("spin").clone();

        let new_dir = dir.join("new");
        let old_dir = dir.join("old");
        for target in [&new_dir, &old_dir] {
            fs::create_dir_all(target).expect("copy dir");
            fs::copy(&plist_path, target.join("icons.plist")).expect("copy plist");
            fs::copy(&png_path, target.join("icons.png")).expect("copy png");
        }

        let new_plist = new_dir.join("icons.plist");
        super::icon_editor_rotate_frame(&new_plist, "spin.png", "clockwise").expect("rotate");
        rotate_frame_with_disk_roundtrip(&old_dir.join("icons.plist")).expect("old rotate");

        let new_atlas = image::open(new_dir.join("icons.png"))
            .expect("new png")
            .to_rgba8();
        let old_atlas = image::open(old_dir.join("icons.png"))
            .expect("old png")
            .to_rgba8();
        assert_eq!(new_atlas.as_raw(), old_atlas.as_raw());
        let new_text = fs::read_to_string(new_dir.join("icons.plist")).expect("new plist");
        let old_text = fs::read_to_string(old_dir.join("icons.plist")).expect("old plist");
        assert_eq!(new_text, old_text);

        let after = super::collect_sheet_sprites_for_remerge(
            &plist::Value::from_file(&new_plist).expect("plist"),
            &new_atlas,
        )
        .expect("sprites");
        assert_eq!(
            after.get("spin.png").expect("spin after"),
            &image::imageops::rotate90(&spin)
        );
        let _ = fs::remove_dir_all(&dir);
    }

    /// The previous rotate path wrote the merged atlas, decoded it, then wrote it again.
    fn rotate_frame_with_disk_roundtrip(plist_path: &std::path::Path) -> Result<(), AppError> {
        let direction = super::parse_rotate_direction("clockwise")?;
        let mut plist_root = super::load_icon_editor_plist(plist_path)?;
        let root_dict = plist_root
            .as_dictionary()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        let frames = super::frames_dictionary(root_dict)?;
        let actual_frame_key = super::find_frame_key(frames, "spin.png").ok_or_else(|| {
            AppError::ParseError("frame `spin.png` not found in plist".to_string())
        })?;
        let texture_rotated_snapshot = super::snapshot_texture_rotated_flags(frames);
        let atlas_path = super::resolve_atlas_path(plist_path, root_dict)?;
        let atlas_rgba = image::open(&atlas_path)
            .map_err(|err| AppError::ParseError(format!("failed to open atlas png: {err}")))?
            .into_rgba8();
        let mut sprites = super::collect_sheet_sprites_for_remerge(&plist_root, &atlas_rgba)?;
        let sprite = sprites
            .get(&actual_frame_key)
            .cloned()
            .ok_or_else(|| AppError::ParseError("sprite missing from atlas".to_string()))?;
        sprites.insert(
            actual_frame_key.clone(),
            super::rotate_sprite_image(sprite, direction),
        );
        {
            let root_dict_mut = plist_root.as_dictionary_mut().ok_or_else(|| {
                AppError::ParseError("plist root must be a dictionary".to_string())
            })?;
            let frames_mut = super::frames_dictionary_mut(root_dict_mut)?;
            let frame_dict = frames_mut
                .get_mut(&actual_frame_key)
                .and_then(plist::Value::as_dictionary_mut)
                .ok_or_else(|| AppError::ParseError("frame is not a dictionary".to_string()))?;
            super::apply_rotation_metadata_to_frame(frame_dict, direction)?;
        }
        super::merge_sheet_to_atlas(plist_path, &mut plist_root, &mut sprites)?;
        {
            let root_dict_mut = plist_root.as_dictionary_mut().ok_or_else(|| {
                AppError::ParseError("plist root must be a dictionary".to_string())
            })?;
            let frames_mut = super::frames_dictionary_mut(root_dict_mut)?;
            super::restore_texture_rotated_flags(frames_mut, &texture_rotated_snapshot);
        }
        let mut merged_atlas = image::open(&atlas_path)
            .map_err(|err| AppError::ParseError(format!("failed to open atlas png: {err}")))?
            .into_rgba8();
        let root_dict = plist_root
            .as_dictionary()
            .ok_or_else(|| AppError::ParseError("plist root must be a dictionary".to_string()))?;
        let frames = super::frames_dictionary(root_dict)?;
        for (frame_key, texture_rotated) in &texture_rotated_snapshot {
            if !texture_rotated {
                continue;
            }
            let Some(frame_dict) = frames.get(frame_key).and_then(plist::Value::as_dictionary)
            else {
                continue;
            };
            super::reencode_texture_rotated_frame_in_atlas(&mut merged_atlas, frame_dict)?;
        }
        super::save_rgba_png_fast(&atlas_path, &merged_atlas)?;
        super::write_plist_atomically(plist_path, &plist_root)
    }
}
