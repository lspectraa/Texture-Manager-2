//! Stream a rectangle out of a PNG without allocating the whole decoded sheet.
//!
//! `image::open` decodes every pixel. Particle Editor previews need one frame.
//! Non-interlaced PNGs are read row by row with the same `EXPAND` transform
//! image 0.25 uses, then expanded to RGBA8 the way `DynamicImage::to_rgba8`
//! does (16-bit samples use `(sample + 128) / 257`). Interlaced PNGs and anything that
//! is not a PNG fall back to `image::open` and a crop, so the pixels match.

use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use image::{GenericImageView, Rgba, RgbaImage};

use crate::core::errors::AppError;

/// RGBA8 crop of `path` at `(x, y, width, height)`.
///
/// The rectangle must lie inside the image. The result matches
/// `image::open(path).crop_imm(x, y, width, height).to_rgba8()`.
pub fn decode_rgba8_rect(
    path: &Path,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
) -> Result<RgbaImage, AppError> {
    if let Some(image) = try_png_rgba8_rect(path, x, y, width, height) {
        return Ok(image);
    }
    let image = image::open(path)
        .map_err(|err| AppError::ParseError(format!("failed to open gamesheet image: {err}")))?;
    let (img_w, img_h) = image.dimensions();
    if x >= img_w || y >= img_h {
        return Err(AppError::ParseError(
            "frame crop origin outside source image bounds".to_string(),
        ));
    }
    let safe_w = width.min(img_w.saturating_sub(x)).max(1);
    let safe_h = height.min(img_h.saturating_sub(y)).max(1);
    Ok(image.crop_imm(x, y, safe_w, safe_h).to_rgba8())
}

/// `Some` when the file is a non-interlaced PNG this decoder can expand.
/// `None` asks the caller to use `image::open`.
fn try_png_rgba8_rect(path: &Path, x: u32, y: u32, width: u32, height: u32) -> Option<RgbaImage> {
    if width == 0 || height == 0 {
        return None;
    }
    let file = BufReader::new(File::open(path).ok()?);
    let mut decoder = png::Decoder::new_with_limits(
        file,
        png::Limits {
            bytes: usize::MAX / 2,
        },
    );
    let (interlaced, img_w, img_h) = {
        let header = decoder.read_header_info().ok()?;
        (header.interlaced, header.width, header.height)
    };
    if interlaced || x >= img_w || y >= img_h {
        return None;
    }
    let safe_w = width.min(img_w.saturating_sub(x));
    let safe_h = height.min(img_h.saturating_sub(y));
    if safe_w != width || safe_h != height {
        return None;
    }

    // image 0.25 sets only EXPAND, which lifts sub-8-bit samples and palettes
    // and leaves 16-bit samples intact.
    decoder.set_transformations(png::Transformations::EXPAND);
    let mut reader = decoder.read_info().ok()?;
    let (color, depth) = reader.output_color_type();
    let sixteen = match depth {
        png::BitDepth::Eight => false,
        png::BitDepth::Sixteen => true,
        _ => return None,
    };
    let channels: usize = match color {
        png::ColorType::Grayscale => 1,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Rgb => 3,
        png::ColorType::Rgba => 4,
        _ => return None,
    };
    let sample_bytes = if sixteen { 2 } else { 1 };
    let bpp = channels * sample_bytes;
    let line_len = reader.output_line_size(img_w)?;
    if line_len
        < (x as usize)
            .saturating_add(width as usize)
            .saturating_mul(bpp)
    {
        return None;
    }
    let mut row = vec![0u8; line_len];
    let mut out = RgbaImage::new(width, height);
    let end = y.saturating_add(height);
    let mut row_index = 0u32;
    while row_index < end {
        reader.read_row(&mut row).ok()??;
        if row_index >= y {
            let dst_y = row_index - y;
            for dx in 0..width {
                let base = ((x + dx) as usize) * bpp;
                let channel = |index: usize| -> u8 {
                    if sixteen {
                        let offset = base + index * 2;
                        let sample = u16::from_be_bytes([row[offset], row[offset + 1]]);
                        // image::color::FromPrimitive<u16> for u8.
                        ((u32::from(sample) + 128) / 257) as u8
                    } else {
                        row[base + index]
                    }
                };
                let pixel = match channels {
                    1 => Rgba([channel(0), channel(0), channel(0), 255]),
                    2 => Rgba([channel(0), channel(0), channel(0), channel(1)]),
                    3 => Rgba([channel(0), channel(1), channel(2), 255]),
                    4 => Rgba([channel(0), channel(1), channel(2), channel(3)]),
                    _ => return None,
                };
                out.put_pixel(dx, dst_y, pixel);
            }
        }
        row_index += 1;
    }
    if row_index < end {
        return None;
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};
    use std::fs;

    fn temp_path(label: &str, ext: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("tm-png-region-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp");
        dir.join(format!("sheet.{ext}"))
    }

    fn assert_matches_image_open(path: &std::path::Path, x: u32, y: u32, w: u32, h: u32) {
        let streamed = decode_rgba8_rect(path, x, y, w, h).expect("rect");
        let full = image::open(path)
            .expect("open")
            .crop_imm(x, y, w, h)
            .to_rgba8();
        assert_eq!(streamed.as_raw(), full.as_raw());
    }

    #[test]
    fn rgba_rgb_and_gray_rects_match_image_open() {
        let rgba_path = temp_path("rgba", "png");
        let mut rgba = RgbaImage::new(12, 9);
        for (x, y, pixel) in rgba.enumerate_pixels_mut() {
            *pixel = Rgba([
                (x * 20) as u8,
                (y * 25) as u8,
                ((x + y) * 9) as u8,
                if (x + y) % 3 == 0 { 0 } else { 200 },
            ]);
        }
        rgba.save(&rgba_path).expect("rgba png");
        assert!(try_png_rgba8_rect(&rgba_path, 2, 3, 5, 4).is_some());
        assert_matches_image_open(&rgba_path, 2, 3, 5, 4);
        assert_matches_image_open(&rgba_path, 0, 0, 12, 9);

        let rgb_path = temp_path("rgb", "png");
        let rgb = RgbImage::from_fn(10, 8, |x, y| Rgb([(x * 15) as u8, (y * 20) as u8, 40]));
        rgb.save(&rgb_path).expect("rgb png");
        assert!(try_png_rgba8_rect(&rgb_path, 1, 2, 4, 3).is_some());
        assert_matches_image_open(&rgb_path, 1, 2, 4, 3);

        let gray_path = temp_path("gray", "png");
        let gray = image::GrayImage::from_fn(8, 6, |x, y| image::Luma([((x + y) * 17) as u8]));
        gray.save(&gray_path).expect("gray png");
        assert!(try_png_rgba8_rect(&gray_path, 0, 1, 3, 2).is_some());
        assert_matches_image_open(&gray_path, 0, 1, 3, 2);

        let _ = fs::remove_dir_all(rgba_path.parent().expect("parent"));
        let _ = fs::remove_dir_all(rgb_path.parent().expect("parent"));
        let _ = fs::remove_dir_all(gray_path.parent().expect("parent"));
    }

    #[test]
    fn rgba16_rect_matches_image_open() {
        let path = temp_path("rgba16", "png");
        let mut file = File::create(&path).expect("create");
        let mut encoder = png::Encoder::new(&mut file, 6, 4);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Sixteen);
        let mut writer = encoder.write_header().expect("header");
        let mut bytes = Vec::new();
        for y in 0..4u16 {
            for x in 0..6u16 {
                for (channel, value) in [
                    x * 4000 + 100,
                    y * 9000 + 200,
                    (x + y) * 1500,
                    if (x + y) % 2 == 0 { 65535 } else { 1000 },
                ]
                .into_iter()
                .enumerate()
                {
                    let _ = channel;
                    bytes.extend(value.to_be_bytes());
                }
            }
        }
        writer.write_image_data(&bytes).expect("pixels");
        drop(writer);
        drop(file);
        assert!(try_png_rgba8_rect(&path, 1, 1, 3, 2).is_some());
        assert_matches_image_open(&path, 1, 1, 3, 2);
        let _ = fs::remove_dir_all(path.parent().expect("parent"));
    }

    #[test]
    fn non_png_falls_back_to_image_open() {
        let path = temp_path("jpeg", "jpg");
        let rgb = RgbImage::from_fn(8, 6, |x, y| Rgb([(x * 30) as u8, (y * 20) as u8, 90]));
        rgb.save(&path).expect("jpeg");
        assert!(try_png_rgba8_rect(&path, 1, 1, 3, 2).is_none());
        assert_matches_image_open(&path, 1, 1, 3, 2);
        let _ = fs::remove_dir_all(path.parent().expect("parent"));
    }
}
