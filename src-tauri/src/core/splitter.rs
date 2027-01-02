use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;

use image::RgbaImage;
use plist::{Dictionary, Value};
use rayon::prelude::*;

use crate::core::contracts::SplitterOptions;
use crate::core::discovery::SheetCandidate;
use crate::core::errors::AppError;
use crate::core::image_io::save_rgba_png_fast;
use crate::core::plist::{
    denormalize_plist_if_format2, frame_canvas_size, normalize_plist_frames_to_format3,
    set_frame_canvas_size,
};
use crate::core::report::{ReportIssue, ReportLevel};
use crate::core::safe_fs::{is_safe_path_segment, path_from_slashes};
use crate::core::sheet_output::write_plist_xml;

pub struct SplitExecutionResult {
    pub files_processed: usize,
    pub issues: Vec<ReportIssue>,
}

/// Result of splitting a sheet without writing sprite files or plist to disk (porter).
pub struct SplitMemoryResult {
    pub plist_root: Value,
    pub sprites: BTreeMap<String, RgbaImage>,
    pub files_processed: usize,
    pub issues: Vec<ReportIssue>,
}

/// Parsed plist (frames normalized to format 3) and decoded atlas of a sheet.
fn read_sheet(candidate: &SheetCandidate) -> Result<(Value, RgbaImage), AppError> {
    let mut plist_root = Value::from_file(&candidate.plist_path)
        .map_err(|err| AppError::ParseError(format!("failed to parse plist: {err}")))?;
    normalize_plist_frames_to_format3(&mut plist_root);
    let atlas = image::open(&candidate.png_path)
        .map_err(|err| AppError::ParseError(format!("failed to open png: {err}")))?
        .into_rgba8();
    Ok((plist_root, atlas))
}

/// Computes where every frame of `plist_root` sits in the atlas and rewrites its geometry to
/// the extracted sprite's. Frames that cannot be extracted are dropped and reported.
fn plan_frames(
    plist_root: &mut Value,
    atlas: &RgbaImage,
    issues: &mut Vec<ReportIssue>,
) -> Result<Vec<(String, FramePlan)>, AppError> {
    let frames = plist_root
        .as_dictionary_mut()
        .and_then(|root| root.get_mut("frames"))
        .and_then(Value::as_dictionary_mut)
        .ok_or(AppError::ParseError(
            "plist missing top-level `frames` dictionary".to_string(),
        ))?;

    let mut plans = Vec::with_capacity(frames.len());
    frames.retain(|frame_name, frame_value| {
        let planned = match frame_value.as_dictionary_mut() {
            Some(frame_dict) => {
                plan_frame(frame_dict, atlas.width(), atlas.height()).map_err(|err| err.to_string())
            }
            None => Err("frame is not a dictionary; skipping".to_string()),
        };
        match planned {
            Ok(plan) => {
                plans.push((frame_name.clone(), plan));
                true
            }
            Err(message) => {
                issues.push(ReportIssue {
                    level: ReportLevel::Warning,
                    message,
                    file: Some(frame_name.clone()),
                });
                false
            }
        }
    });
    Ok(plans)
}

/// A decoded sheet. Sprites are cut out when they are asked for, so a caller that needs a few of
/// them, or one at a time, does not hold a copy of all sprites next to the atlas.
pub struct OpenSheet {
    atlas: RgbaImage,
    frames: HashMap<String, FramePlan>,
}

impl OpenSheet {
    pub fn open(candidate: &SheetCandidate) -> Result<Self, AppError> {
        let (mut plist_root, atlas) = read_sheet(candidate)?;
        let frames = plan_frames(&mut plist_root, &atlas, &mut Vec::new())?;
        Ok(Self {
            atlas,
            frames: frames.into_iter().collect(),
        })
    }

    /// How large [`Self::sprite`] is, without cutting it out. The offset in a broken plist can ask
    /// for a sprite far larger than its sheet, so check this first for a pack from anywhere.
    pub fn sprite_size(&self, frame_name: &str) -> Option<(u32, u32)> {
        self.frames.get(frame_name).map(FramePlan::sprite_size)
    }

    /// The sprite as [`split_sheet_candidate_memory`] returns it. `None` when the sheet has no
    /// such frame, or the frame cannot be read.
    pub fn sprite(&self, frame_name: &str) -> Option<RgbaImage> {
        let plan = self.frames.get(frame_name)?;
        Some(extract_planned_frame(&self.atlas, plan))
    }
}

pub fn split_sheet_candidate_memory<F>(
    candidate: &SheetCandidate,
    _options: &SplitterOptions,
    mut on_sprite_done: F,
) -> Result<SplitMemoryResult, AppError>
where
    F: FnMut() + Send,
{
    let (mut plist_root, atlas) = read_sheet(candidate)?;
    let mut issues: Vec<ReportIssue> = Vec::new();
    let plans = plan_frames(&mut plist_root, &atlas, &mut issues)?;
    let extracted: Vec<(String, RgbaImage)> = plans
        .into_par_iter()
        .map(|(name, plan)| {
            let sprite = extract_planned_frame(&atlas, &plan);
            (name, sprite)
        })
        .collect();
    drop(atlas);

    let files_processed = extracted.len();
    for _ in 0..files_processed {
        on_sprite_done();
    }

    Ok(SplitMemoryResult {
        plist_root,
        sprites: extracted.into_iter().collect(),
        files_processed,
        issues,
    })
}

pub fn split_sheet_candidate<F>(
    candidate: &SheetCandidate,
    output_dir: &Path,
    _options: &SplitterOptions,
    mut on_sprite_done: F,
) -> Result<SplitExecutionResult, AppError>
where
    F: FnMut() + Send,
{
    let (mut plist_root, atlas) = read_sheet(candidate)?;
    let mut issues: Vec<ReportIssue> = Vec::new();
    let plans = plan_frames(&mut plist_root, &atlas, &mut issues)?;

    // Each sprite is extracted, written and dropped by one worker, so a sheet never holds all
    // of its sprites in memory next to the atlas.
    let write_results: Vec<(String, Result<(), AppError>)> = plans
        .into_par_iter()
        .map(|(frame_name, plan)| {
            let sprite_path = build_sprite_output_path(candidate, output_dir, &frame_name);
            let sprite = extract_planned_frame(&atlas, &plan);
            (frame_name, write_sprite_png(&sprite_path, &sprite))
        })
        .collect();
    drop(atlas);

    let mut files_processed = 0_usize;
    for (frame_name, write) in write_results {
        match write {
            Ok(()) => {
                files_processed += 1;
                on_sprite_done();
            }
            Err(err) => {
                issues.push(ReportIssue {
                    level: ReportLevel::Warning,
                    message: err.to_string(),
                    file: Some(frame_name),
                });
            }
        }
    }

    let plist_output_path = output_dir.join(format!("{}.plist", candidate.stem));
    denormalize_plist_if_format2(&mut plist_root);
    write_plist_xml(&plist_output_path, &plist_root)?;

    Ok(SplitExecutionResult {
        files_processed,
        issues,
    })
}

/// Writes a sprite, creating its folder when it is missing.
fn write_sprite_png(path: &Path, sprite: &RgbaImage) -> Result<(), AppError> {
    write_creating_folder(path, || save_rgba_png_fast(path, sprite))
}

/// Nearly every sprite goes into a folder that exists already, so the folder is only touched
/// after a failed `write`. The second try never depends on whether the folder exists by then:
/// another worker may have created it between the failed write and the check.
pub(crate) fn write_creating_folder(
    path: &Path,
    write: impl Fn() -> Result<(), AppError>,
) -> Result<(), AppError> {
    if write().is_ok() {
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    write()
}

fn build_sprite_output_path(
    candidate: &SheetCandidate,
    output_dir: &Path,
    frame_name: &str,
) -> std::path::PathBuf {
    let normalized_frame = frame_name.replace('\\', "/");
    let relative_parent = candidate
        .relative_dir
        .to_string_lossy()
        .replace('\\', "/")
        .trim_matches('/')
        .to_string();

    let trimmed = if relative_parent.is_empty() {
        normalized_frame
    } else {
        match normalized_frame.strip_prefix(&format!("{relative_parent}/")) {
            Some(value) => value.to_string(),
            None => normalized_frame,
        }
    };

    if let Ok(relative) = path_from_slashes(&trimmed) {
        return output_dir.join(relative);
    }
    // Fall back to basename only when the frame key is unsafe.
    let basename = trimmed
        .rsplit('/')
        .next()
        .filter(|part| is_safe_path_segment(part))
        .unwrap_or("sprite.png");
    output_dir.join(basename)
}

/// Atlas rectangle `extract_frame_image` crops, clamped to the source image.
pub(crate) struct AtlasFrameCrop {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

pub(crate) fn atlas_frame_crop(
    frame_dict: &Dictionary,
    img_w: u32,
    img_h: u32,
) -> Result<AtlasFrameCrop, AppError> {
    let texture_rect_raw = get_string(frame_dict, "textureRect")?;
    let sprite_size_raw = get_string(frame_dict, "spriteSize")?;
    let texture_rotated = get_bool(frame_dict, "textureRotated").unwrap_or(false);
    let rect = parse_texture_rect(texture_rect_raw)?;
    let sprite_size = parse_pair(sprite_size_raw)?;
    let crop_width = sprite_size.0.max(1);
    let crop_height = sprite_size.1.max(1);
    let (x, y, width, height) = if texture_rotated {
        (rect.0, rect.1, crop_height, crop_width)
    } else {
        (rect.0, rect.1, crop_width, crop_height)
    };
    if x >= img_w || y >= img_h {
        return Err(AppError::ParseError(
            "frame crop origin outside source image bounds".to_string(),
        ));
    }
    Ok(AtlasFrameCrop {
        x,
        y,
        width: width.min(img_w.saturating_sub(x)).max(1),
        height: height.min(img_h.saturating_sub(y)).max(1),
    })
}

/// Where a frame's pixels are in the atlas and how they land in its sprite.
pub(crate) struct FramePlan {
    crop: AtlasFrameCrop,
    rotated: bool,
    /// `spriteOffset`, doubled: the sprite grows by this much so that it needs no offset.
    offset_x: i32,
    offset_y: i32,
}

impl FramePlan {
    fn sprite_size(&self) -> (u32, u32) {
        let (width, height) = if self.rotated {
            (self.crop.height, self.crop.width)
        } else {
            (self.crop.width, self.crop.height)
        };
        (
            width + self.offset_x.unsigned_abs(),
            height + self.offset_y.unsigned_abs(),
        )
    }
}

/// Reads a frame's geometry and rewrites it for the extracted sprite: upright, no offset.
///
/// The canvas (`spriteSourceSize`) is left as the sheet has it. The extracted sprite is centered
/// on the middle of that canvas, but is only as large as its drawing needs, so the canvas is the
/// one thing a repack cannot work out from the sprite again. A frame without a usable canvas gets
/// the size of the extracted sprite.
fn plan_frame(frame_dict: &mut Dictionary, img_w: u32, img_h: u32) -> Result<FramePlan, AppError> {
    let rotated = get_bool(frame_dict, "textureRotated").unwrap_or(false);
    let crop = atlas_frame_crop(frame_dict, img_w, img_h)?;
    if rotated {
        frame_dict.insert("textureRotated".to_string(), Value::Boolean(false));
    }
    let offset_raw = get_optional_string(frame_dict, "spriteOffset").unwrap_or("{0,0}");
    let (offset_x_raw, offset_y_raw) = parse_pair_signed(offset_raw)?;
    let plan = FramePlan {
        crop,
        rotated,
        offset_x: (offset_x_raw * 2.0).round() as i32,
        offset_y: (offset_y_raw * 2.0).round() as i32,
    };

    let (width, height) = plan.sprite_size();
    let size = format!("{{{width},{height}}}");
    frame_dict.insert(
        "spriteOffset".to_string(),
        Value::String("{0,0}".to_string()),
    );
    frame_dict.insert("spriteSize".to_string(), Value::String(size));
    let canvas = frame_canvas_size(frame_dict).unwrap_or((width, height));
    set_frame_canvas_size(frame_dict, canvas);
    Ok(plan)
}

/// Copies a planned frame out of the atlas in one pass. Pixels are copied, never blended, so
/// semi-transparent edges stay bit-identical (sprite hashes depend on that).
fn extract_planned_frame(atlas: &RgbaImage, plan: &FramePlan) -> RgbaImage {
    const BYTES_PER_PIXEL: usize = 4;
    let (sprite_w, sprite_h) = plan.sprite_size();
    let paste_x = plan.offset_x.max(0) as usize;
    let paste_y = if plan.offset_y <= 0 {
        plan.offset_y.unsigned_abs() as usize
    } else {
        0
    };
    let mut sprite = RgbaImage::new(sprite_w, sprite_h);
    let sprite_stride = sprite_w as usize * BYTES_PER_PIXEL;
    let atlas_stride = atlas.width() as usize * BYTES_PER_PIXEL;
    let (crop_x, crop_y) = (plan.crop.x as usize, plan.crop.y as usize);
    let (crop_w, crop_h) = (plan.crop.width as usize, plan.crop.height as usize);
    let source = atlas.as_raw();
    let target: &mut [u8] = sprite.as_mut();

    for row in 0..crop_h {
        let start = (crop_y + row) * atlas_stride + crop_x * BYTES_PER_PIXEL;
        let line = &source[start..start + crop_w * BYTES_PER_PIXEL];
        if plan.rotated {
            // Quarter turn counterclockwise: atlas row `row` becomes sprite column `row`,
            // read bottom to top.
            let column = (paste_x + row) * BYTES_PER_PIXEL;
            for (x, pixel) in line.chunks_exact(BYTES_PER_PIXEL).enumerate() {
                let at = (paste_y + crop_w - 1 - x) * sprite_stride + column;
                target[at..at + BYTES_PER_PIXEL].copy_from_slice(pixel);
            }
        } else {
            let at = (paste_y + row) * sprite_stride + paste_x * BYTES_PER_PIXEL;
            target[at..at + line.len()].copy_from_slice(line);
        }
    }
    sprite
}

/// Extracts one frame and rewrites its plist geometry to match the sprite.
pub(crate) fn extract_frame_image(
    atlas: &RgbaImage,
    frame_dict: &mut Dictionary,
) -> Result<RgbaImage, AppError> {
    let plan = plan_frame(frame_dict, atlas.width(), atlas.height())?;
    Ok(extract_planned_frame(atlas, &plan))
}

fn get_string<'a>(dict: &'a Dictionary, key: &str) -> Result<&'a str, AppError> {
    dict.get(key)
        .and_then(Value::as_string)
        .ok_or_else(|| AppError::ParseError(format!("missing or invalid `{key}`")))
}

fn get_optional_string<'a>(dict: &'a Dictionary, key: &str) -> Option<&'a str> {
    dict.get(key).and_then(Value::as_string)
}

fn get_bool(dict: &Dictionary, key: &str) -> Option<bool> {
    dict.get(key).and_then(Value::as_boolean)
}

fn parse_texture_rect(value: &str) -> Result<(u32, u32, u32, u32), AppError> {
    let numbers = parse_numbers(value)?;
    if numbers.len() != 4 {
        return Err(AppError::ParseError(format!(
            "textureRect expected 4 numbers, got {} in `{value}`",
            numbers.len()
        )));
    }

    Ok((
        numbers[0].ceil().max(0.0) as u32,
        numbers[1].ceil().max(0.0) as u32,
        numbers[2].floor().max(1.0) as u32,
        numbers[3].floor().max(1.0) as u32,
    ))
}

fn parse_pair(value: &str) -> Result<(u32, u32), AppError> {
    let numbers = parse_numbers(value)?;
    if numbers.len() != 2 {
        return Err(AppError::ParseError(format!(
            "pair expected 2 numbers, got {} in `{value}`",
            numbers.len()
        )));
    }

    Ok((
        numbers[0].floor().max(0.0) as u32,
        numbers[1].floor().max(0.0) as u32,
    ))
}

fn parse_pair_signed(value: &str) -> Result<(f32, f32), AppError> {
    let numbers = parse_numbers(value)?;
    if numbers.len() != 2 {
        return Err(AppError::ParseError(format!(
            "pair expected 2 numbers, got {} in `{value}`",
            numbers.len()
        )));
    }

    Ok((numbers[0], numbers[1]))
}

fn parse_numbers(value: &str) -> Result<Vec<f32>, AppError> {
    let mut cleaned = String::with_capacity(value.len());
    for ch in value.chars() {
        if matches!(ch, '{' | '}') {
            continue;
        }
        cleaned.push(ch);
    }

    let mut numbers: Vec<f32> = Vec::new();
    for part in cleaned.split(',') {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parsed = trimmed
            .parse::<f32>()
            .map_err(|_| AppError::ParseError(format!("invalid numeric value `{trimmed}`")))?;
        numbers.push(parsed);
    }
    Ok(numbers)
}

#[cfg(test)]
mod tests {
    use super::{extract_frame_image, get_bool, get_string, write_creating_folder};
    use crate::core::errors::AppError;
    use crate::core::plist::normalize_plist_frames_to_format3;
    use image::{Rgba, RgbaImage};
    use plist::{Dictionary, Value};

    /// Regression: when another worker created the folder between the failed write and the
    /// check for the folder, the sprite was reported as failed and missing from the output.
    #[test]
    fn a_sprite_is_saved_when_another_worker_creates_its_folder_first() {
        let root = std::env::temp_dir().join(format!("tm2-split-race-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let path = root.join("geode.loader").join("a.png");
        write_creating_folder(&path, || {
            let written = std::fs::write(&path, b"png");
            std::fs::create_dir_all(root.join("geode.loader")).expect("the other worker");
            written.map_err(AppError::from)
        })
        .expect("saved");
        assert_eq!(std::fs::read(&path).expect("file"), b"png");

        let failed = write_creating_folder(&path, || Err(AppError::IoError("disk".into())));
        assert!(matches!(failed, Err(AppError::IoError(message)) if message == "disk"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn extract_frame_image_reads_normalized_format2_rotated_frame() {
        let mut frame = Dictionary::new();
        frame.insert(
            "frame".to_string(),
            Value::String("{{1,2},{4,3}}".to_string()),
        );
        frame.insert("offset".to_string(), Value::String("{0,0}".to_string()));
        frame.insert("rotated".to_string(), Value::Boolean(true));
        frame.insert(
            "sourceColorRect".to_string(),
            Value::String("{{0,0},{4,3}}".to_string()),
        );
        frame.insert("sourceSize".to_string(), Value::String("{4,3}".to_string()));

        let mut frames = Dictionary::new();
        frames.insert("bird_01_001.png".to_string(), Value::Dictionary(frame));
        let mut metadata = Dictionary::new();
        metadata.insert("format".to_string(), Value::Integer(2.into()));
        let mut root = Dictionary::new();
        root.insert("frames".to_string(), Value::Dictionary(frames));
        root.insert("metadata".to_string(), Value::Dictionary(metadata));
        let mut plist_root = Value::Dictionary(root);
        normalize_plist_frames_to_format3(&mut plist_root);

        let frame_dict = plist_root
            .as_dictionary_mut()
            .and_then(|dict| dict.get_mut("frames"))
            .and_then(Value::as_dictionary_mut)
            .and_then(|frames| frames.get_mut("bird_01_001.png"))
            .and_then(Value::as_dictionary_mut)
            .expect("frame");

        let mut atlas = RgbaImage::from_pixel(8, 8, Rgba([0, 0, 0, 0]));
        atlas.put_pixel(1, 2, Rgba([255, 0, 0, 255]));
        let extracted = extract_frame_image(&atlas, frame_dict).expect("extract");
        assert!(extracted.width() >= 1);
        assert!(extracted.height() >= 1);
    }

    /// Rotate, then paste onto a padded canvas: the steps the one-pass copy replaced.
    fn extract_step_by_step(
        atlas: &RgbaImage,
        rect: (u32, u32, u32, u32),
        rotated: bool,
        offset: (f32, f32),
    ) -> RgbaImage {
        use image::imageops::{crop_imm, replace, rotate270};
        let (x, y, width, height) = rect;
        let (crop_w, crop_h) = if rotated {
            (height, width)
        } else {
            (width, height)
        };
        let crop_w = crop_w.min(atlas.width() - x).max(1);
        let crop_h = crop_h.min(atlas.height() - y).max(1);
        let mut sprite = crop_imm(atlas, x, y, crop_w, crop_h).to_image();
        if rotated {
            sprite = rotate270(&sprite);
        }
        let offset_x = (offset.0 * 2.0).round() as i32;
        let offset_y = (offset.1 * 2.0).round() as i32;
        let mut canvas = RgbaImage::new(
            sprite.width() + offset_x.unsigned_abs(),
            sprite.height() + offset_y.unsigned_abs(),
        );
        let paste_y = if offset_y <= 0 {
            offset_y.unsigned_abs()
        } else {
            0
        };
        replace(
            &mut canvas,
            &sprite,
            i64::from(offset_x.max(0)),
            i64::from(paste_y),
        );
        canvas
    }

    #[test]
    fn one_pass_extraction_matches_crop_rotate_and_paste() {
        let atlas = RgbaImage::from_fn(37, 29, |x, y| {
            Rgba([x as u8, y as u8, (x * y) as u8, (x * 7 + y * 13) as u8])
        });
        let rects = [
            (0, 0, 1, 1),
            (3, 5, 9, 4),
            (30, 20, 12, 12),
            (0, 0, 37, 29),
            (36, 28, 5, 5),
        ];
        let offsets = [(0.0, 0.0), (1.5, -2.0), (-3.0, 4.5), (0.2, 0.3)];
        for rect in rects {
            for rotated in [false, true] {
                for offset in offsets {
                    let (x, y, width, height) = rect;
                    let mut frame = Dictionary::new();
                    let text = |value: String| Value::String(value);
                    frame.insert(
                        "textureRect".into(),
                        text(format!("{{{{{x},{y}}},{{{width},{height}}}}}")),
                    );
                    frame.insert("spriteSize".into(), text(format!("{{{width},{height}}}")));
                    frame.insert(
                        "spriteOffset".into(),
                        text(format!("{{{},{}}}", offset.0, offset.1)),
                    );
                    frame.insert("textureRotated".into(), Value::Boolean(rotated));

                    let sprite = extract_frame_image(&atlas, &mut frame).expect("extract");
                    let expected = extract_step_by_step(&atlas, rect, rotated, offset);
                    let label = format!("{rect:?} rotated={rotated} offset={offset:?}");
                    assert_eq!(sprite.dimensions(), expected.dimensions(), "{label}");
                    assert!(sprite.as_raw() == expected.as_raw(), "{label}");
                    let size = format!("{{{},{}}}", sprite.width(), sprite.height());
                    assert_eq!(get_string(&frame, "spriteSize").unwrap(), size);
                    assert_eq!(get_string(&frame, "spriteSourceSize").unwrap(), size);
                    assert_eq!(get_string(&frame, "spriteOffset").unwrap(), "{0,0}");
                    assert_eq!(get_bool(&frame, "textureRotated"), Some(false));
                }
            }
        }
    }
}
