//! Writing a showcase to the file the user picked.

use std::fs;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{ExtendedColorType, ImageEncoder, RgbaImage};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

use super::layout::Layout;
use super::render::pixels;
use crate::core::errors::AppError;
use crate::core::export_file::{export_destination, PartialFile};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ExportFormat {
    Png,
    Jpg,
}

/// Longest side of a picture. Few programs open a larger one.
const MAX_SIDE: u32 = 16_384;
/// 256 MB while it is drawn.
const MAX_PIXELS: u64 = 64 * 1024 * 1024;
/// The sizes on offer, in percent of the plain one.
const SCALES: [u32; 4] = [100, 150, 200, 300];
const JPG_QUALITY: u8 = 92;

/// A size a showcase can be exported in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSize {
    /// Percent of the plain size.
    pub scale: u32,
    pub width: u32,
    pub height: u32,
}

fn size_at(layout: &Layout, scale: u32) -> Option<ExportSize> {
    let (width, height) = pixels(layout, scale as f32 / 100.0);
    let fits = width <= MAX_SIDE
        && height <= MAX_SIDE
        && u64::from(width) * u64::from(height) <= MAX_PIXELS;
    fits.then_some(ExportSize {
        scale,
        width,
        height,
    })
}

/// The sizes `layout` can be exported in. There is always one: a sheet that is too high at its
/// plain size is offered as large as it can be.
pub fn sizes(layout: &Layout) -> Vec<ExportSize> {
    let sizes: Vec<ExportSize> = SCALES
        .into_iter()
        .filter_map(|scale| size_at(layout, scale))
        .collect();
    if sizes.is_empty() {
        return (1..100)
            .rev()
            .find_map(|scale| size_at(layout, scale))
            .into_iter()
            .collect();
    }
    sizes
}

/// Checks a size the UI asks for.
pub fn checked_scale(layout: &Layout, scale: u32) -> Result<f32, AppError> {
    if sizes(layout).iter().any(|size| size.scale == scale) {
        Ok(scale as f32 / 100.0)
    } else {
        Err(AppError::InvalidOperation(
            "this picture cannot be exported in this size",
        ))
    }
}

/// The file to write for the answer of the save dialog.
pub fn destination(chosen: &str, format: ExportFormat, pack: &Path) -> Result<PathBuf, AppError> {
    let extension = match format {
        ExportFormat::Png => "png",
        ExportFormat::Jpg if chosen.trim().to_lowercase().ends_with(".jpeg") => "jpeg",
        ExportFormat::Jpg => "jpg",
    };
    export_destination(chosen, extension, pack)
}

/// The file's bytes. The picture is opaque, so it has no alpha in the file either. It is taken
/// and not copied: the largest one is 256 MB.
pub fn encode(image: RgbaImage, format: ExportFormat) -> Result<Vec<u8>, AppError> {
    let (width, height) = image.dimensions();
    let rgb = without_alpha(image);
    let mut bytes = Vec::new();
    let written =
        match format {
            ExportFormat::Png => PngEncoder::new_with_quality(
                &mut bytes,
                CompressionType::Default,
                FilterType::Adaptive,
            )
            .write_image(&rgb, width, height, ExtendedColorType::Rgb8),
            ExportFormat::Jpg => JpegEncoder::new_with_quality(&mut bytes, JPG_QUALITY)
                .write_image(&rgb, width, height, ExtendedColorType::Rgb8),
        };
    written.map_err(|err| AppError::IoError(err.to_string()))?;
    Ok(bytes)
}

/// The colors of `image`, moved together in its own memory.
fn without_alpha(image: RgbaImage) -> Vec<u8> {
    let mut bytes = image.into_raw();
    let pixels = bytes.len() / 4;
    for at in 0..pixels {
        bytes.copy_within(at * 4..at * 4 + 3, at * 3);
    }
    bytes.truncate(pixels * 3);
    bytes
}

/// Writes the file as a whole or not at all.
pub fn save(bytes: &[u8], dest: &Path) -> Result<(), AppError> {
    let partial = PartialFile::beside(dest)?;
    fs::write(&partial.path, bytes)?;
    partial.finish(dest)
}

#[cfg(test)]
mod unit {
    use image::Rgba;

    use super::*;

    #[test]
    fn the_alpha_is_taken_out_in_place() {
        let image = RgbaImage::from_fn(7, 5, |x, y| Rgba([x as u8, y as u8, (x * y) as u8, 255]));
        let expected: Vec<u8> = image
            .pixels()
            .flat_map(|pixel| [pixel[0], pixel[1], pixel[2]])
            .collect();
        let at = image.as_raw().as_ptr();
        let rgb = without_alpha(image);
        assert_eq!(rgb, expected);
        assert_eq!(rgb.as_ptr(), at, "no second picture in memory");
        assert!(without_alpha(RgbaImage::new(0, 0)).is_empty());
    }
}
