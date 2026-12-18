//! Golden-output regression tests for the texture pipelines (audit 2026-12-12 T6).
//!
//! The 2026-12-13 weekly bump moved `pxfm` 0.1 -> 0.2 under `moxcms`, image's colour
//! management crate, without any pixel-level coverage. These tests pin the decoded RGBA
//! bytes for three small PNG fixtures (plain RGBA, embedded ICC profile, gAMA + sRGB chunks),
//! a Merger -> Splitter round trip (sheet and split sprites), and one Menu Recolor output, as
//! SHA-256 hashes.
//!
//! Fixtures are built in code. The PNG files are assembled chunk by chunk here (not with
//! image's encoder), so only the decode side is under test. The ICC profile is placeholder
//! bytes with a valid header shape.
//!
//! The hashes were recorded on Linux x86_64 with image 0.25.10 / png 0.18 / moxcms 0.8.2 /
//! pxfm 0.2.1. If a dependency bump changes one, do not just paste the new value: diff the
//! pixels first and decide whether the change is intended.

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Instant;

use flate2::write::ZlibEncoder;
use flate2::{Compression, Crc};
use image::codecs::png::PngDecoder;
use image::{ImageDecoder, Rgba, RgbaImage};
use plist::{Dictionary, Value};
use sha2::{Digest, Sha256};

use crate::core::color::{BandDelta, BandId, ColorRecipe};
use crate::core::contracts::{
    MenuRecolorOptions, MenuRecolorRuleSet, MergerOptions, SplitterOptions,
};
use crate::core::discovery::SheetCandidate;
use crate::core::menu_recolor::run_menu_recolor;
use crate::core::merger::merge_one_plist_file;
use crate::core::splitter::split_sheet_candidate;

const GOLDEN_PLAIN_RGBA: &str = "41cca69b96d02cde6aba2b8ef9db363be6d338d35b6d87f8fe631c1cafe1389e";
const GOLDEN_ICC_RGB: &str = "9fafe818b7aebab79bd494738d6a02535999c0d88e99ea422aa41c04e3f3c773";
const GOLDEN_GAMA_SRGB_RGBA16: &str =
    "9395be3c9f2511298478c5f057ea1c3a022d7ec5027bdc5149ceeac0980d1155";
const GOLDEN_MERGED_SHEET: &str =
    "5a1a0ed257b2bae96b930b6af0ac52f4965eda6d803a04f9d9c3a31adb43216d";
/// The four split sprites' RGBA bytes, concatenated in fixture order.
const GOLDEN_SPLIT_SPRITES: &str =
    "c321401615b35be7cbd3dac1a215ddf5c4ef5f941dba653f9fb1eaeaf4aa8e31";
const GOLDEN_MENU_RECOLOR: &str =
    "4b044612199da874f4597a67850720825d8e14032bc3be8d65a378ec8e4c9eee";

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn assert_golden(label: &str, rgba: &RgbaImage, expected: &str) {
    let actual = sha256_hex(rgba.as_raw());
    assert_eq!(
        actual,
        expected,
        "{label}: decoded RGBA ({}x{}) no longer matches the recorded hash",
        rgba.width(),
        rgba.height()
    );
}

fn scratch_dir(label: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let dir =
        std::env::temp_dir().join(format!("tm2-golden-{label}-{}-{nanos}", std::process::id()));
    fs::create_dir_all(&dir).expect("create scratch dir");
    dir
}

// ---------------------------------------------------------------------------
// PNG fixtures
// ---------------------------------------------------------------------------

fn png_chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend(u32::try_from(data.len()).expect("chunk size").to_be_bytes());
    let mut crc = Crc::new();
    crc.update(kind);
    crc.update(data);
    out.extend(kind);
    out.extend(data);
    out.extend(crc.sum().to_be_bytes());
}

fn zlib(data: &[u8]) -> Vec<u8> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(data).expect("zlib write");
    encoder.finish().expect("zlib finish")
}

/// Non-interlaced PNG with filter type 0 on every row. `pixels` is the raw sample data.
fn build_png(
    width: u32,
    height: u32,
    bit_depth: u8,
    color_type: u8,
    pixels: &[u8],
    ancillary: &[(&[u8; 4], Vec<u8>)],
) -> Vec<u8> {
    let rows = usize::try_from(height).expect("height");
    let row_len = pixels.len() / rows;
    assert_eq!(
        row_len * rows,
        pixels.len(),
        "pixel buffer is not whole rows"
    );
    let mut filtered = Vec::with_capacity(pixels.len() + rows);
    for row in pixels.chunks(row_len) {
        filtered.push(0);
        filtered.extend_from_slice(row);
    }

    let mut ihdr = Vec::new();
    ihdr.extend(width.to_be_bytes());
    ihdr.extend(height.to_be_bytes());
    ihdr.extend([bit_depth, color_type, 0, 0, 0]);

    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    png_chunk(&mut out, b"IHDR", &ihdr);
    for (kind, data) in ancillary {
        png_chunk(&mut out, kind, data);
    }
    png_chunk(&mut out, b"IDAT", &zlib(&filtered));
    png_chunk(&mut out, b"IEND", &[]);
    out
}

/// Placeholder ICC profile: a 132-byte v2.1 RGB display-profile header with no tags.
fn placeholder_icc_profile() -> Vec<u8> {
    let mut icc = vec![0u8; 132];
    icc[0..4].copy_from_slice(&132u32.to_be_bytes());
    icc[8..12].copy_from_slice(&[2, 0x10, 0, 0]);
    icc[12..16].copy_from_slice(b"mntr");
    icc[16..20].copy_from_slice(b"RGB ");
    icc[20..24].copy_from_slice(b"XYZ ");
    icc[36..40].copy_from_slice(b"acsp");
    // D50 PCS illuminant (s15Fixed16).
    icc[68..72].copy_from_slice(&0x0000_F6D6u32.to_be_bytes());
    icc[72..76].copy_from_slice(&0x0001_0000u32.to_be_bytes());
    icc[76..80].copy_from_slice(&0x0000_D32Du32.to_be_bytes());
    icc
}

/// 4x4 RGBA8, every pixel distinct, alpha from opaque to almost clear.
fn plain_rgba_pixels() -> Vec<u8> {
    let mut pixels = Vec::new();
    for y in 0u8..4 {
        for x in 0u8..4 {
            pixels.extend([
                x * 60 + 15,
                y * 70 + 5,
                255 - x * 30 - y * 20,
                255 - (x + 4 * y) * 15,
            ]);
        }
    }
    pixels
}

/// 4x3 RGB8 colour ramp.
fn icc_rgb_pixels() -> Vec<u8> {
    let mut pixels = Vec::new();
    for y in 0u8..3 {
        for x in 0u8..4 {
            pixels.extend([x * 80, 40 + y * 90, 200 - x * 25 - y * 30]);
        }
    }
    pixels
}

/// 3x2 RGBA16 big-endian, values that do not divide evenly by 257.
fn rgba16_pixels() -> Vec<u8> {
    let samples: [u16; 24] = [
        0, 1, 2, 65535, 128, 255, 256, 40000, 1000, 2000, 3000, 32768, 65534, 65533, 65000, 12345,
        4660, 22136, 39612, 57005, 48879, 51966, 47806, 1,
    ];
    samples
        .iter()
        .flat_map(|value| value.to_be_bytes())
        .collect()
}

/// Decode through both loader entry points and require identical output.
fn decode_both_ways(label: &str, bytes: &[u8]) -> RgbaImage {
    let from_memory = image::load_from_memory(bytes)
        .unwrap_or_else(|err| panic!("{label} load_from_memory: {err}"))
        .to_rgba8();
    let dir = scratch_dir(label);
    let path = dir.join("fixture.png");
    fs::write(&path, bytes).expect("write fixture");
    let opened = image::open(&path)
        .unwrap_or_else(|err| panic!("{label} open: {err}"))
        .to_rgba8();
    fs::remove_dir_all(&dir).ok();
    assert_eq!(
        from_memory, opened,
        "{label}: open and load_from_memory differ"
    );
    opened
}

#[test]
fn golden_decode_plain_rgba_png() {
    let pixels = plain_rgba_pixels();
    let png = build_png(4, 4, 8, 6, &pixels, &[]);
    let decoded = decode_both_ways("plain", &png);
    assert_eq!(decoded.dimensions(), (4, 4));
    assert_eq!(
        decoded.as_raw(),
        &pixels,
        "RGBA8 decode must return the stored samples"
    );
    assert_golden("plain RGBA PNG", &decoded, GOLDEN_PLAIN_RGBA);
}

#[test]
fn golden_decode_png_with_icc_profile() {
    let icc = placeholder_icc_profile();
    let mut iccp = b"placeholder-rgb".to_vec();
    iccp.extend([0, 0]); // name terminator, compression method 0 (zlib)
    iccp.extend(zlib(&icc));
    let pixels = icc_rgb_pixels();
    let png = build_png(4, 3, 8, 2, &pixels, &[(b"iCCP", iccp)]);

    let mut decoder = PngDecoder::new(std::io::Cursor::new(&png)).expect("png header");
    assert_eq!(
        decoder.icc_profile().expect("read iCCP"),
        Some(icc),
        "iCCP profile must be exposed unchanged"
    );

    let decoded = decode_both_ways("icc", &png);
    assert_eq!(decoded.dimensions(), (4, 3));
    // image 0.25 does not colour-manage on decode: RGB samples pass through, alpha is 255.
    for (pixel, rgb) in decoded.pixels().zip(pixels.chunks(3)) {
        assert_eq!(pixel.0, [rgb[0], rgb[1], rgb[2], 255]);
    }
    assert_golden("ICC RGB PNG", &decoded, GOLDEN_ICC_RGB);
}

#[test]
fn golden_decode_png_with_gama_and_srgb_chunks() {
    let pixels = rgba16_pixels();
    let gama = 45_455u32.to_be_bytes().to_vec();
    let srgb = vec![0]; // rendering intent: perceptual
    let png = build_png(3, 2, 16, 6, &pixels, &[(b"gAMA", gama), (b"sRGB", srgb)]);
    // Not asserted: with png 0.18.1, image 0.25.10's `PngDecoder::gamma_value()` returns None
    // here (png now fills `Info::gama_chunk`, not `source_gamma`). The app never reads it.

    let decoded = decode_both_ways("gama-srgb", &png);
    assert_eq!(decoded.dimensions(), (3, 2));
    // No gamma or colour transform on decode: 16-bit samples are only rounded to 8 bits.
    let expected: Vec<u8> = pixels
        .chunks(2)
        .map(|be| {
            let value = u32::from(u16::from_be_bytes([be[0], be[1]]));
            u8::try_from((value * 255 + 32_767) / 65_535).expect("8-bit sample")
        })
        .collect();
    assert_eq!(
        decoded.as_raw(),
        &expected,
        "16-bit to 8-bit conversion changed"
    );
    assert_golden("gAMA/sRGB RGBA16 PNG", &decoded, GOLDEN_GAMA_SRGB_RGBA16);
}

// ---------------------------------------------------------------------------
// Merger -> Splitter round trip
// ---------------------------------------------------------------------------

/// Sprites with no transparent pixels, so the merger's isolated-pixel clear and alpha trim
/// leave them unchanged and the split must give them back exactly.
fn round_trip_sprites() -> Vec<(&'static str, RgbaImage)> {
    let sprite = |width: u32, height: u32, seed: u32| {
        RgbaImage::from_fn(width, height, |x, y| {
            let v = seed
                .wrapping_mul(2_654_435_761)
                .wrapping_add(x * 7919 + y * 104_729);
            Rgba([
                v as u8,
                (v >> 8) as u8,
                (v >> 16) as u8,
                32 + ((x + y + seed) % 224) as u8,
            ])
        })
    };
    vec![
        ("golden_a.png", sprite(5, 3, 1)),
        ("golden_b.png", sprite(2, 7, 2)),
        ("golden_c.png", sprite(4, 4, 3)),
        ("golden_d.png", sprite(9, 2, 4)),
    ]
}

fn frame_dict(width: u32, height: u32) -> Value {
    let mut frame = Dictionary::new();
    frame.insert("aliases".to_string(), Value::Array(Vec::new()));
    frame.insert(
        "spriteOffset".to_string(),
        Value::String("{0,0}".to_string()),
    );
    frame.insert(
        "spriteSize".to_string(),
        Value::String(format!("{{{width},{height}}}")),
    );
    frame.insert(
        "spriteSourceSize".to_string(),
        Value::String(format!("{{{width},{height}}}")),
    );
    frame.insert(
        "textureRect".to_string(),
        Value::String(format!("{{{{0,0}},{{{width},{height}}}}}")),
    );
    frame.insert("textureRotated".to_string(), Value::Boolean(false));
    Value::Dictionary(frame)
}

#[test]
fn golden_merger_splitter_round_trip() {
    let dir = scratch_dir("round-trip");
    let source = dir.join("pack").join("sheetsrc");
    fs::create_dir_all(&source).expect("source dir");
    let sprites = round_trip_sprites();
    let mut frames = Dictionary::new();
    for (name, sprite) in &sprites {
        sprite.save(source.join(name)).expect("sprite png");
        frames.insert(
            name.to_string(),
            frame_dict(sprite.width(), sprite.height()),
        );
    }
    let mut metadata = Dictionary::new();
    metadata.insert("format".to_string(), Value::Integer(3.into()));
    metadata.insert("size".to_string(), Value::String("{0,0}".to_string()));
    metadata.insert(
        "textureFileName".to_string(),
        Value::String("GJ_GoldenSheet.png".to_string()),
    );
    let mut root = Dictionary::new();
    root.insert("frames".to_string(), Value::Dictionary(frames));
    root.insert("metadata".to_string(), Value::Dictionary(metadata));
    let plist_path = dir.join("pack").join("GJ_GoldenSheet.plist");
    Value::Dictionary(root)
        .to_file_xml(&plist_path)
        .expect("fixture plist");

    let merged_dir = dir.join("merged");
    fs::create_dir_all(&merged_dir).expect("merged dir");
    let options = MergerOptions {
        include_outside_plist_files: false,
        dimensions: None,
        sheet_concurrency: 1,
    };
    let mut loaded = Vec::new();
    let (placed, issues) = merge_one_plist_file(
        &source,
        &merged_dir,
        &plist_path,
        &options,
        &mut |label: String| loaded.push(label),
    )
    .expect("merge");
    assert_eq!(placed, sprites.len());
    assert!(issues.is_empty(), "merge issues: {issues:?}");

    let sheet_png = merged_dir.join("GJ_GoldenSheet.png");
    let sheet = image::open(&sheet_png).expect("merged sheet").to_rgba8();
    assert_golden("merged sheet", &sheet, GOLDEN_MERGED_SHEET);

    let split_dir = dir.join("split");
    fs::create_dir_all(&split_dir).expect("split dir");
    let candidate = SheetCandidate {
        stem: "GJ_GoldenSheet".to_string(),
        relative_dir: PathBuf::new(),
        plist_path: merged_dir.join("GJ_GoldenSheet.plist"),
        png_path: sheet_png,
    };
    let split = split_sheet_candidate(
        &candidate,
        &split_dir,
        &SplitterOptions {
            sheet_concurrency: 1,
            skip_icons: false,
        },
        || {},
    )
    .expect("split");
    assert_eq!(split.files_processed, sprites.len());
    assert!(split.issues.is_empty(), "split issues: {:?}", split.issues);
    // The merger composites each sprite onto a transparent sheet with `imageops::overlay`,
    // whose float alpha blend can move a colour channel of a semi-transparent pixel by 1.
    // Alpha and size must survive exactly; the exact split bytes are pinned by the hash.
    let mut split_bytes = Vec::new();
    for (name, sprite) in &sprites {
        let back = image::open(split_dir.join(name))
            .unwrap_or_else(|err| panic!("split sprite {name}: {err}"))
            .to_rgba8();
        assert_eq!(back.dimensions(), sprite.dimensions(), "{name} size");
        for (after, before) in back.pixels().zip(sprite.pixels()) {
            assert_eq!(after.0[3], before.0[3], "{name} alpha changed");
            for channel in 0..3 {
                assert!(
                    after.0[channel].abs_diff(before.0[channel]) <= 1,
                    "{name}: {:?} came back as {:?}",
                    before.0,
                    after.0
                );
            }
        }
        split_bytes.extend_from_slice(back.as_raw());
    }
    assert_eq!(
        sha256_hex(&split_bytes),
        GOLDEN_SPLIT_SPRITES,
        "split sprites no longer match the recorded hash"
    );

    fs::remove_dir_all(&dir).ok();
}

// ---------------------------------------------------------------------------
// Menu Recolor
// ---------------------------------------------------------------------------

/// 8x2 `GJ_button_01.png`: one pixel per hue band, plus gray, gold-ish and dark pixels and
/// partial alpha.
fn menu_recolor_input() -> RgbaImage {
    let colors: [[u8; 4]; 16] = [
        [230, 40, 40, 255],
        [240, 140, 30, 255],
        [235, 220, 40, 255],
        [60, 200, 70, 255],
        [40, 210, 210, 255],
        [40, 80, 230, 255],
        [140, 60, 220, 255],
        [220, 50, 180, 255],
        [128, 128, 128, 255],
        [250, 250, 250, 255],
        [212, 175, 55, 255],
        [20, 20, 30, 255],
        [200, 90, 90, 128],
        [90, 160, 220, 64],
        [100, 220, 120, 200],
        [255, 0, 0, 1],
    ];
    RgbaImage::from_fn(8, 2, |x, y| Rgba(colors[(y * 8 + x) as usize]))
}

fn find_pngs(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).expect("read output dir").flatten() {
        let path = entry.path();
        if path.is_dir() {
            find_pngs(&path, out);
        } else if path.extension().and_then(|ext| ext.to_str()) == Some("png") {
            out.push(path);
        }
    }
}

#[test]
fn golden_menu_recolor_output() {
    let dir = scratch_dir("menu-recolor");
    let input = dir.join("in");
    let output = dir.join("out");
    fs::create_dir_all(&input).expect("input dir");
    fs::create_dir_all(&output).expect("output dir");
    let source = menu_recolor_input();
    source
        .save(input.join("GJ_button_01.png"))
        .expect("input png");

    let mut recipe = ColorRecipe::identity();
    for (band, hue_deg, sat_delta, val_delta) in [
        (BandId::Red, 30.0, 0.0, 0.0),
        (BandId::Green, -45.0, 0.1, 0.0),
        (BandId::Blue, 60.0, -0.2, 0.1),
        (BandId::Purple, 0.0, 0.0, -0.15),
    ] {
        recipe.bands.insert(
            band,
            BandDelta {
                hue_deg,
                sat_delta,
                val_delta,
                ..BandDelta::ZERO
            },
        );
    }
    let options = MenuRecolorOptions {
        rule_set: MenuRecolorRuleSet::MenuChrome,
        recipe,
        overrides: BTreeMap::new(),
        includes: BTreeMap::new(),
        sheet_concurrency: 1,
    };
    let report = run_menu_recolor(
        &input,
        &output,
        &options,
        Instant::now(),
        |_| {},
        Arc::new(AtomicBool::new(false)),
    )
    .expect("menu recolor run");
    assert_eq!(report.files_processed, 1, "issues: {:?}", report.issues);

    let mut written = Vec::new();
    find_pngs(&output, &mut written);
    assert_eq!(written.len(), 1, "outputs: {written:?}");
    let recolored = image::open(&written[0]).expect("recolor output").to_rgba8();
    assert_eq!(recolored.dimensions(), source.dimensions());
    assert_ne!(recolored, source, "the recipe must change some pixels");
    // Neutral lock (default on): gray and white stay put; alpha is never touched.
    assert_eq!(recolored.get_pixel(0, 1), source.get_pixel(0, 1));
    assert_eq!(recolored.get_pixel(1, 1), source.get_pixel(1, 1));
    for (after, before) in recolored.pixels().zip(source.pixels()) {
        assert_eq!(after.0[3], before.0[3], "alpha changed");
    }
    assert_golden("Menu Recolor output", &recolored, GOLDEN_MENU_RECOLOR);

    fs::remove_dir_all(&dir).ok();
}
