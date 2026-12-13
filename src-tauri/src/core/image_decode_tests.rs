//! Regression tests for the `image` decode surface.
//!
//! `image` is built with `default-features = false` and only the decoders the app accepts
//! (see the comment on `image` in `src-tauri/Cargo.toml`, audit 2026-12-12 T1). These tests
//! pin that set: accepted formats decode through the same `image::open` /
//! `image::load_from_memory` calls the loaders use, and formats that `default-formats` would
//! have parsed are now rejected with `ImageError::Unsupported` before any decoder runs.

use std::fs;
use std::io::Cursor;
use std::path::PathBuf;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use image::{DynamicImage, GenericImageView, ImageError, ImageFormat, Rgba, RgbaImage};

use crate::core::particle_editor::particle_editor_load_texture;
use crate::core::plist_assets::IMAGE_EXTENSIONS;

/// Decoders compiled in. PNG, JPEG, TIFF, BMP and WebP come from
/// `plist_assets::IMAGE_EXTENSIONS` and the particle texture picker; GIF from the custom app
/// background picker (`src/components/tools/SettingsToolPanel.tsx`).
const ENABLED_DECODERS: [ImageFormat; 6] = [
    ImageFormat::Png,
    ImageFormat::Jpeg,
    ImageFormat::Tiff,
    ImageFormat::Bmp,
    ImageFormat::WebP,
    ImageFormat::Gif,
];

/// Extensions offered by the custom app background picker (`SettingsToolPanel.tsx`).
const CUSTOM_BACKGROUND_EXTENSIONS: [&str; 5] = ["png", "jpg", "jpeg", "webp", "gif"];

fn scratch_dir(label: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "tm2-image-decode-{label}-{}-{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).expect("create scratch dir");
    dir
}

/// 3x2 RGBA sample with distinct colours and partial alpha (no fully transparent pixels, so
/// lossless encoders have no reason to rewrite hidden RGB values).
fn sample_rgba() -> RgbaImage {
    let mut img = RgbaImage::new(3, 2);
    img.put_pixel(0, 0, Rgba([255, 0, 0, 255]));
    img.put_pixel(1, 0, Rgba([0, 255, 0, 200]));
    img.put_pixel(2, 0, Rgba([0, 0, 255, 128]));
    img.put_pixel(0, 1, Rgba([255, 255, 0, 64]));
    img.put_pixel(1, 1, Rgba([12, 34, 56, 255]));
    img.put_pixel(2, 1, Rgba([200, 100, 50, 1]));
    img
}

fn encode(img: &DynamicImage, format: ImageFormat) -> Vec<u8> {
    let mut bytes = Vec::new();
    img.write_to(&mut Cursor::new(&mut bytes), format)
        .unwrap_or_else(|err| panic!("encode {format:?}: {err}"));
    bytes
}

fn decode_png_data_url(url: &str) -> RgbaImage {
    let payload = url
        .strip_prefix("data:image/png;base64,")
        .expect("PNG data URL prefix");
    let png = BASE64_STANDARD.decode(payload).expect("base64 payload");
    assert_eq!(
        image::guess_format(&png).expect("format of data URL payload"),
        ImageFormat::Png
    );
    image::load_from_memory(&png)
        .expect("decode data URL PNG")
        .to_rgba8()
}

#[test]
fn decoder_set_matches_formats_the_app_accepts() {
    for format in ImageFormat::all() {
        assert_eq!(
            format.reading_enabled(),
            ENABLED_DECODERS.contains(&format),
            "{format:?} decoder enablement changed; update ENABLED_DECODERS and the Cargo.toml comment together"
        );
    }
    // The AVIF encoder (ravif -> rav1e -> paste, RUSTSEC-2024-0436) must stay out of the build.
    assert!(!ImageFormat::Avif.writing_enabled());
    for ext in IMAGE_EXTENSIONS
        .iter()
        .chain(CUSTOM_BACKGROUND_EXTENSIONS.iter())
    {
        let format = ImageFormat::from_extension(ext)
            .unwrap_or_else(|| panic!("{ext} is not an image extension"));
        assert!(
            format.reading_enabled(),
            "{ext} is accepted by the app but its decoder is not compiled in"
        );
    }
}

#[test]
fn accepted_formats_decode_through_open_and_load_from_memory() {
    let rgba = sample_rgba();
    let dynamic = DynamicImage::ImageRgba8(rgba.clone());
    let dir = scratch_dir("accepted");

    // Lossless formats: pixels must survive exactly through both loader entry points.
    for (format, ext) in [
        (ImageFormat::Png, "png"),
        (ImageFormat::Tiff, "tiff"),
        (ImageFormat::Bmp, "bmp"),
        (ImageFormat::WebP, "webp"),
    ] {
        let bytes = encode(&dynamic, format);
        let from_memory = image::load_from_memory(&bytes)
            .unwrap_or_else(|err| panic!("{ext} load_from_memory: {err}"))
            .to_rgba8();
        assert_eq!(from_memory, rgba, "{ext} via load_from_memory");
        let path = dir.join(format!("fixture.{ext}"));
        fs::write(&path, &bytes).expect("write fixture");
        let opened = image::open(&path)
            .unwrap_or_else(|err| panic!("{ext} open: {err}"))
            .to_rgba8();
        assert_eq!(opened, rgba, "{ext} via image::open");
    }

    // Lossy or palette formats: decode succeeds with the right size.
    let rgb = DynamicImage::ImageRgb8(dynamic.to_rgb8());
    for (source, format, ext) in [
        (&rgb, ImageFormat::Jpeg, "jpg"),
        (&dynamic, ImageFormat::Gif, "gif"),
    ] {
        let bytes = encode(source, format);
        let from_memory = image::load_from_memory(&bytes)
            .unwrap_or_else(|err| panic!("{ext} load_from_memory: {err}"));
        assert_eq!(
            from_memory.dimensions(),
            (3, 2),
            "{ext} via load_from_memory"
        );
        let path = dir.join(format!("fixture.{ext}"));
        fs::write(&path, &bytes).expect("write fixture");
        let opened = image::open(&path).unwrap_or_else(|err| panic!("{ext} open: {err}"));
        assert_eq!(opened.dimensions(), (3, 2), "{ext} via image::open");
    }

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn particle_texture_loader_decodes_tiff_and_png() {
    // `particle_editor_load_texture` is the Replace Texture path: PNG files are passed through,
    // everything else goes through `image::load_from_memory`.
    let rgba = sample_rgba();
    let dynamic = DynamicImage::ImageRgba8(rgba.clone());
    let dir = scratch_dir("particle");
    for (format, ext) in [(ImageFormat::Tiff, "tiff"), (ImageFormat::Png, "png")] {
        let path = dir.join(format!("texture.{ext}"));
        fs::write(&path, encode(&dynamic, format)).expect("write fixture");
        let url = particle_editor_load_texture(path.to_str().expect("utf-8 temp path"))
            .unwrap_or_else(|err| panic!("{ext} through particle loader: {err:?}"));
        assert_eq!(
            decode_png_data_url(&url),
            rgba,
            "{ext} through particle loader"
        );
    }
    fs::remove_dir_all(&dir).ok();
}

/// Small, valid files in formats that image's `default-formats` would decode.
fn removed_format_fixtures() -> Vec<(&'static str, ImageFormat, Vec<u8>)> {
    // Binary PPM, 1x1.
    let ppm = b"P6\n1 1\n255\n\x10\x20\x30".to_vec();

    // farbfeld, 1x1, 16-bit big-endian RGBA.
    let mut farbfeld = b"farbfeld".to_vec();
    farbfeld.extend(1u32.to_be_bytes());
    farbfeld.extend(1u32.to_be_bytes());
    farbfeld.extend([0x10, 0x10, 0x20, 0x20, 0x30, 0x30, 0xff, 0xff]);

    // QOI, 1x1 RGBA: one QOI_OP_RGBA chunk, then the 8-byte end marker.
    let mut qoi = b"qoif".to_vec();
    qoi.extend(1u32.to_be_bytes());
    qoi.extend(1u32.to_be_bytes());
    qoi.extend([4, 0]);
    qoi.extend([0xff, 0x10, 0x20, 0x30, 0xff]);
    qoi.extend([0, 0, 0, 0, 0, 0, 0, 1]);

    // Radiance HDR, 1x1, one flat RGBE pixel.
    let mut hdr = b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n".to_vec();
    hdr.extend([128, 64, 32, 129]);

    // ICO with one 1x1 PNG entry.
    let png = encode(
        &DynamicImage::ImageRgba8(RgbaImage::from_pixel(1, 1, Rgba([1, 2, 3, 255]))),
        ImageFormat::Png,
    );
    let mut ico = vec![0, 0, 1, 0, 1, 0];
    ico.extend([1, 1, 0, 0]);
    ico.extend(1u16.to_le_bytes());
    ico.extend(32u16.to_le_bytes());
    ico.extend(u32::try_from(png.len()).expect("small PNG").to_le_bytes());
    ico.extend(22u32.to_le_bytes());
    ico.extend(png);

    // OpenEXR and DDS: magic plus a stub header. With their decoders compiled in these fail
    // as decoding errors; with them out they must fail as Unsupported.
    let exr = vec![0x76, 0x2f, 0x31, 0x01, 2, 0, 0, 0];
    let mut dds = b"DDS ".to_vec();
    dds.extend([0u8; 124]);

    vec![
        ("ppm", ImageFormat::Pnm, ppm),
        ("ff", ImageFormat::Farbfeld, farbfeld),
        ("qoi", ImageFormat::Qoi, qoi),
        ("hdr", ImageFormat::Hdr, hdr),
        ("ico", ImageFormat::Ico, ico),
        ("exr", ImageFormat::OpenExr, exr),
        ("dds", ImageFormat::Dds, dds),
    ]
}

fn assert_unsupported(label: &str, result: Result<DynamicImage, ImageError>) {
    match result {
        Err(ImageError::Unsupported(_)) => {}
        Err(other) => panic!("{label}: expected ImageError::Unsupported, got {other}"),
        Ok(img) => panic!(
            "{label}: decoded {:?} but the decoder should be compiled out",
            img.dimensions()
        ),
    }
}

#[test]
fn removed_formats_are_rejected_before_decoding() {
    let dir = scratch_dir("removed");
    for (ext, format, bytes) in removed_format_fixtures() {
        assert_eq!(
            image::guess_format(&bytes).ok(),
            Some(format),
            "{ext} fixture magic"
        );
        assert_unsupported(
            &format!("{ext} via load_from_memory"),
            image::load_from_memory(&bytes),
        );

        let path = dir.join(format!("fixture.{ext}"));
        fs::write(&path, &bytes).expect("write fixture");
        assert_unsupported(&format!("{ext} via image::open"), image::open(&path));
        assert!(
            particle_editor_load_texture(path.to_str().expect("utf-8 temp path")).is_err(),
            "{ext} must not load through the particle texture loader"
        );
    }

    // TGA has no magic number, so it is only reachable by extension. 1x1 uncompressed
    // true-colour with an 8-bit alpha channel, top-left origin.
    let mut tga = vec![0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    tga.extend(1u16.to_le_bytes());
    tga.extend(1u16.to_le_bytes());
    tga.extend([32, 0x28]);
    tga.extend([0x30, 0x20, 0x10, 0xff]);
    let tga_path = dir.join("fixture.tga");
    fs::write(&tga_path, &tga).expect("write fixture");
    assert_unsupported("tga via image::open", image::open(&tga_path));

    fs::remove_dir_all(&dir).ok();
}
