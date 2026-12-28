use std::fs::File;
use std::io::Write;
use std::path::Path;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{DynamicImage, ExtendedColorType, ImageEncoder, RgbaImage};

use crate::core::errors::AppError;
use crate::core::png_fast;

/// PNG file bytes, tuned for speed over smallest file size (batch splits, atlases, previews).
/// Large images are encoded on several threads; the bytes do not depend on that.
pub fn encode_rgba_png(rgba: &RgbaImage) -> Result<Vec<u8>, AppError> {
    let (width, height) = rgba.dimensions();
    if let Some(bytes) = png_fast::encode_rgba(rgba.as_raw(), width, height) {
        return Ok(bytes);
    }
    let mut bytes = Vec::new();
    PngEncoder::new_with_quality(&mut bytes, CompressionType::Fast, FilterType::Adaptive)
        .write_image(rgba.as_raw(), width, height, ExtendedColorType::Rgba8)
        .map_err(|e| AppError::IoError(e.to_string()))?;
    Ok(bytes)
}

/// `data:image/png;base64,…` URL for the UI.
pub fn rgba_png_data_url(rgba: &RgbaImage) -> Result<String, AppError> {
    const PREFIX: &str = "data:image/png;base64,";
    let png = encode_rgba_png(rgba)?;
    let mut url = String::with_capacity(PREFIX.len() + png.len().div_ceil(3) * 4);
    url.push_str(PREFIX);
    BASE64_STANDARD.encode_string(&png, &mut url);
    Ok(url)
}

pub fn save_rgba_png_fast(path: &Path, rgba: &RgbaImage) -> Result<(), AppError> {
    // Created first, so a path that cannot be written fails before the encoding work.
    let mut file = File::create(path).map_err(|e| AppError::IoError(e.to_string()))?;
    let bytes = encode_rgba_png(rgba)?;
    file.write_all(&bytes)
        .map_err(|e| AppError::IoError(e.to_string()))
}

pub fn save_dynamic_png_fast(path: &Path, image: &DynamicImage) -> Result<(), AppError> {
    match image {
        DynamicImage::ImageRgba8(rgba) => save_rgba_png_fast(path, rgba),
        other => save_rgba_png_fast(path, &other.to_rgba8()),
    }
}
