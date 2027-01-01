//! Deterministic fixtures for the performance benchmarks.
//!
//! Everything is painted and packed here from fixed seeds: no game files, no downloads. PNGs
//! are written with the `image` crate's own encoder instead of the app's writer, so a change to
//! the app's writer cannot change the inputs of a later run.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use image::{Rgba, RgbaImage};
use rayon::prelude::*;
use zip::write::SimpleFileOptions;

/// Sheet bases in the generated `Resources` folder: name, uhd frame count, smallest and largest
/// uhd frame edge, uhd atlas width. Sizes follow the shape of a current Geometry Dash install:
/// four large mixed sheets plus smaller menu sheets.
const RESOURCE_SHEETS: &[(&str, usize, u32, u32, u32)] = &[
    ("GJ_GameSheet", 420, 60, 240, 4096),
    ("GJ_GameSheet02", 520, 40, 220, 4096),
    ("GJ_GameSheet03", 640, 40, 200, 4096),
    ("GJ_GameSheet04", 300, 40, 200, 4096),
    ("GJ_LaunchSheet", 60, 40, 200, 2048),
    ("GauntletSheet", 50, 60, 240, 2048),
    ("GJ_ShopSheet", 60, 60, 240, 2048),
    ("GJ_ShopSheet01", 60, 60, 240, 2048),
    ("GJ_ShopSheet02", 60, 60, 240, 2048),
    ("GJ_ShopSheet03", 60, 60, 240, 2048),
];

/// Sheets copied (with other pixels and some frames missing) into the pack the tools work on.
const PACK_SHEETS: usize = 4;
const ICON_COUNT: usize = 400;
const PACK_ICON_COUNT: usize = 60;
const MISC_FILE_COUNT: usize = 2_500;
const INSTALLED_PACK_COUNT: usize = 40;
const INSTALLED_PACK_FILES: usize = 250;
const ZIP_PACK_COUNT: usize = 3;
const ZIP_PACK_FILES: usize = 500;

const ICON_KINDS: &[(&str, &str)] = &[
    ("player", "player"),
    ("ship", "ship"),
    ("ball", "player_ball"),
    ("bird", "bird"),
    ("dart", "dart"),
];

pub(super) const GEODE_FAMILIES: &[&str] = &[
    "baseTab_Normal",
    "baseEditor_Normal",
    "baseAccount_Normal",
    "baseCross_Small",
    "baseCategory_Big",
    "baseLeaderboard_Wide",
    "baseIconSelect_Normal",
    "baseCircle_Big",
];
const GEODE_COLORS: &[&str] = &[
    "Green",
    "Cyan",
    "Pink",
    "DarkAqua",
    "DarkPurple",
    "Gray",
    "Red",
    "Blue",
];

pub(super) struct Fixtures {
    pub root: PathBuf,
}

impl Fixtures {
    pub fn new(root: &Path) -> Self {
        Self {
            root: root.to_path_buf(),
        }
    }

    pub fn game_dir(&self) -> PathBuf {
        self.root.join("gd")
    }

    pub fn resources(&self) -> PathBuf {
        self.game_dir().join("Resources")
    }

    pub fn geode_loader(&self) -> PathBuf {
        self.game_dir()
            .join("geode")
            .join("resources")
            .join("geode.loader")
    }

    pub fn installed_packs(&self) -> PathBuf {
        self.game_dir()
            .join("geode")
            .join("config")
            .join("geode.texture-loader")
            .join("packs")
    }

    /// The pack the sheet tools read.
    pub fn pack(&self) -> PathBuf {
        self.root.join("input").join("pack")
    }

    /// Icon sheets only, for the batch Glow Maker.
    pub fn icon_pack(&self) -> PathBuf {
        self.root.join("input").join("icon-pack")
    }

    /// Where the benchmark setup splits [`Self::pack`]; the merger reads the `Split` folder in it.
    pub fn split_output(&self) -> PathBuf {
        self.root.join("input").join("split-pack")
    }

    pub fn zip_pack(&self) -> PathBuf {
        self.root.join("input").join("packs.zip")
    }

    pub fn folder_packs(&self) -> PathBuf {
        self.root.join("input").join("folder-packs")
    }

    pub fn template(&self) -> PathBuf {
        self.root.join("input").join("template.png")
    }

    pub fn icon_plist(&self) -> PathBuf {
        self.resources().join("icons").join("player_01-uhd.plist")
    }

    pub fn generate(&self) {
        if self.root.exists() {
            fs::remove_dir_all(&self.root).expect("clear old fixtures");
        }
        self.write_game_install();
        self.write_icon_packs();
        self.write_tool_pack();
        self.write_installable_packs();
    }

    fn write_game_install(&self) {
        let resources = self.resources();
        fs::create_dir_all(&resources).expect("resources");
        fs::write(self.game_dir().join("GeometryDash.exe"), b"fixture").expect("exe marker");
        RESOURCE_SHEETS.par_iter().enumerate().for_each(
            |(index, &(base, count, min, max, width))| {
                let frames = random_frames(index as u64 + 1, count, min, max, |n| {
                    sheet_frame_name(base, n)
                });
                write_tiers(&resources, base, &frames, width, index as u64 + 1);
            },
        );

        let geode = self.geode_loader();
        fs::create_dir_all(&geode).expect("geode.loader");
        write_tiers(&geode, "BlankSheet", &geode_frames(), 2048, 71);
        for (index, base) in ["APISheet", "LogoSheet"].iter().enumerate() {
            let frames = random_frames(80 + index as u64, 40, 40, 200, |n| {
                format!("geode.loader/{base}_item_{n:03}.png")
            });
            write_tiers(&geode, base, &frames, 1024, 80 + index as u64);
        }

        let icons = resources.join("icons");
        fs::create_dir_all(&icons).expect("icons");
        (0..ICON_COUNT).into_par_iter().for_each(|index| {
            let (stem, frames) = icon_sheet(index);
            write_tiers(&icons, &stem, &frames, 256, 1_000 + index as u64);
        });

        for index in 1..=20_u32 {
            for (suffix, edge) in [("-uhd", 1024_u32), ("-hd", 512), ("", 256)] {
                write_png(
                    &resources.join(format!("game_bg_{index:02}_001{suffix}.png")),
                    &gradient(edge, edge, u64::from(index)),
                );
            }
        }
        for base in [
            "GJ_button_01",
            "GJ_square01",
            "GJ_gradientBG",
            "bigFont",
            "goldFont",
        ] {
            for (suffix, edge) in [("-uhd", 256_u32), ("-hd", 128), ("", 64)] {
                write_png(
                    &resources.join(format!("{base}{suffix}.png")),
                    &paint_sprite(edge, edge, name_seed(base)),
                );
            }
        }
        let sfx = resources.join("sfx");
        fs::create_dir_all(&sfx).expect("sfx");
        let mut rng = Rng::new(9_001);
        for index in 0..MISC_FILE_COUNT {
            let bytes = rng.bytes(600 + index % 900);
            let path = match index % 5 {
                0 => resources.join(format!("levelMusic{index:04}.mp3")),
                1 => resources.join(format!("CCEffect{index:04}.plist.bak")),
                _ => sfx.join(format!("s{index:05}.ogg")),
            };
            fs::write(path, bytes).expect("misc file");
        }
    }

    fn write_icon_packs(&self) {
        let icons = self.resources().join("icons");
        let sources = sorted_files(&icons);
        let packs = self.installed_packs();
        (0..INSTALLED_PACK_COUNT).into_par_iter().for_each(|pack| {
            let dir = packs.join(format!("fixture.pack-{pack:02}"));
            write_pack_files(&dir, pack, INSTALLED_PACK_FILES, &sources);
        });
    }

    fn write_tool_pack(&self) {
        let pack = self.pack();
        let pack_icons = pack.join("icons");
        fs::create_dir_all(&pack_icons).expect("pack icons");
        RESOURCE_SHEETS[..PACK_SHEETS]
            .par_iter()
            .enumerate()
            .for_each(|(index, &(base, count, min, max, width))| {
                // Same names and sizes as the game sheet, other pixels, every tenth missing.
                let frames: Vec<Frame> = random_frames(index as u64 + 1, count, min, max, |n| {
                    sheet_frame_name(base, n)
                })
                .into_iter()
                .enumerate()
                .filter(|(n, _)| n % 10 != 9)
                .map(|(_, frame)| frame)
                .collect();
                write_sheet(
                    &pack,
                    &format!("{base}-uhd"),
                    &frames,
                    width,
                    500 + index as u64,
                );
            });
        (0..PACK_ICON_COUNT).into_par_iter().for_each(|index| {
            let (stem, frames) = icon_sheet(index);
            write_sheet(
                &pack_icons,
                &format!("{stem}-uhd"),
                &frames,
                256,
                5_000 + index as u64,
            );
        });
        let loose = pack.join("ui");
        fs::create_dir_all(&loose).expect("pack ui");
        for index in 0..100_u64 {
            let edge = 64 + (index as u32 % 5) * 48;
            write_png(
                &loose.join(format!("UI_panel_{index:03}_001-uhd.png")),
                &paint_sprite(edge, edge, 7_000 + index),
            );
        }

        let icon_pack = self.icon_pack().join("icons");
        fs::create_dir_all(&icon_pack).expect("icon pack");
        for file in sorted_files(&pack_icons) {
            let name = file.file_name().expect("file name");
            fs::copy(&file, icon_pack.join(name)).expect("copy icon");
        }
        write_png(&self.template(), &paint_sprite(300, 300, 8_123));
    }

    fn write_installable_packs(&self) {
        let sources = sorted_files(&self.pack().join("icons"));
        let folder = self.folder_packs();
        for pack in 0..ZIP_PACK_COUNT {
            let dir = folder.join(format!("Install Pack {pack}"));
            write_pack_files(&dir, 100 + pack, ZIP_PACK_FILES, &sources);
            // Large gamesheets are what a real texture pack is mostly made of.
            for name in ["GJ_GameSheet03-uhd", "GJ_GameSheet04-uhd"] {
                for ext in ["png", "plist"] {
                    let file = format!("{name}.{ext}");
                    fs::copy(self.pack().join(&file), dir.join(&file)).expect("copy sheet");
                }
            }
        }

        let out = fs::File::create(self.zip_pack()).expect("zip");
        let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(out));
        let mut files = Vec::new();
        collect_files(&folder, &mut files);
        files.sort();
        for file in files {
            let name = file
                .strip_prefix(&folder)
                .expect("under folder")
                .to_string_lossy()
                .replace('\\', "/");
            zip.start_file(name, SimpleFileOptions::default())
                .expect("zip entry");
            zip.write_all(&fs::read(&file).expect("read entry"))
                .expect("zip bytes");
        }
        zip.finish()
            .expect("zip finish")
            .flush()
            .expect("zip flush");
    }
}

/// Small xorshift generator so the fixtures do not depend on the `rand` crate's algorithms.
struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ 0x2545_f491_4f6c_dd1d)
    }

    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    fn range(&mut self, low: u32, high: u32) -> u32 {
        low + (self.next() >> 20) as u32 % (high - low + 1)
    }

    fn bytes(&mut self, len: usize) -> Vec<u8> {
        (0..len).map(|_| (self.next() >> 24) as u8).collect()
    }
}

#[derive(Clone)]
struct Frame {
    name: String,
    width: u32,
    height: u32,
    offset: (i32, i32),
    rotated: bool,
}

fn name_seed(name: &str) -> u64 {
    name.bytes().fold(17, |hash: u64, byte| {
        hash.wrapping_mul(1_099_511_628_211) ^ u64::from(byte)
    })
}

fn sheet_frame_name(base: &str, index: usize) -> String {
    let kind = match index % 6 {
        0 => "btn",
        1 => "square",
        2 => "block",
        3 => "difficulty",
        4 => "portal",
        _ => "label",
    };
    format!("{base}_{kind}_{index:03}_001.png")
}

fn random_frames(
    seed: u64,
    count: usize,
    min: u32,
    max: u32,
    name: impl Fn(usize) -> String,
) -> Vec<Frame> {
    let mut rng = Rng::new(seed);
    (0..count)
        .map(|index| Frame {
            name: name(index),
            // Multiples of four keep the -hd and low tiers at whole pixels.
            width: rng.range(min / 4, max / 4) * 4,
            height: rng.range(min / 4, max / 4) * 4,
            offset: (
                rng.range(0, 4) as i32 * 2 - 4,
                rng.range(0, 4) as i32 * 2 - 4,
            ),
            rotated: index % 7 == 3,
        })
        .collect()
}

fn geode_frames() -> Vec<Frame> {
    let mut rng = Rng::new(77);
    let mut frames = Vec::new();
    for family in GEODE_FAMILIES {
        let edge = rng.range(20, 60) * 4;
        for color in GEODE_COLORS {
            frames.push(Frame {
                name: format!("geode.loader/{family}_{color}.png"),
                width: edge,
                height: edge,
                offset: (0, 0),
                rotated: false,
            });
        }
    }
    frames
}

fn icon_sheet(index: usize) -> (String, Vec<Frame>) {
    let (kind, prefix) = ICON_KINDS[index % ICON_KINDS.len()];
    let number = index / ICON_KINDS.len() + 1;
    let stem = if kind == "ball" {
        format!("player_ball_{number:02}")
    } else {
        format!("{prefix}_{number:02}")
    };
    let mut rng = Rng::new(3_000 + index as u64);
    let edge = rng.range(26, 32) * 4;
    let frames = ["_001.png", "_2_001.png", "_extra_001.png", "_glow_001.png"]
        .iter()
        .enumerate()
        .map(|(layer, suffix)| Frame {
            name: format!("{stem}{suffix}"),
            width: edge - layer as u32 % 3 * 16,
            height: edge - layer as u32 % 3 * 8,
            offset: (0, layer as i32 * 2),
            rotated: layer == 1,
        })
        .collect();
    (stem, frames)
}

/// Writes the uhd, hd and low tier of one sheet.
fn write_tiers(dir: &Path, base: &str, frames: &[Frame], atlas_width: u32, seed: u64) {
    for (suffix, divisor) in [("-uhd", 1_u32), ("-hd", 2), ("", 4)] {
        let scaled: Vec<Frame> = frames
            .iter()
            .map(|frame| Frame {
                width: (frame.width / divisor).max(1),
                height: (frame.height / divisor).max(1),
                offset: (
                    frame.offset.0 / divisor as i32,
                    frame.offset.1 / divisor as i32,
                ),
                ..frame.clone()
            })
            .collect();
        write_sheet(
            dir,
            &format!("{base}{suffix}"),
            &scaled,
            (atlas_width / divisor).max(64),
            seed,
        );
    }
}

/// Shelf-packs the frames into `{stem}.png` and writes the matching format 3 plist.
fn write_sheet(dir: &Path, stem: &str, frames: &[Frame], atlas_width: u32, seed: u64) {
    const PADDING: u32 = 2;
    let mut order: Vec<usize> = (0..frames.len()).collect();
    let stored = |frame: &Frame| {
        if frame.rotated {
            (frame.height, frame.width)
        } else {
            (frame.width, frame.height)
        }
    };
    order.sort_by_key(|&index| (std::cmp::Reverse(stored(&frames[index]).1), index));

    let mut slots = vec![(0_u32, 0_u32); frames.len()];
    let (mut x, mut y, mut shelf) = (PADDING, PADDING, 0_u32);
    for &index in &order {
        let (width, height) = stored(&frames[index]);
        if x + width + PADDING > atlas_width {
            x = PADDING;
            y += shelf + PADDING;
            shelf = 0;
        }
        slots[index] = (x, y);
        x += width + PADDING;
        shelf = shelf.max(height);
    }
    let atlas_height = (y + shelf + PADDING).next_multiple_of(4);

    let mut atlas = RgbaImage::new(atlas_width, atlas_height);
    let mut entries = String::new();
    for (frame, &(left, top)) in frames.iter().zip(&slots) {
        let sprite = paint_sprite(frame.width, frame.height, seed ^ name_seed(&frame.name));
        let sprite = if frame.rotated {
            image::imageops::rotate90(&sprite)
        } else {
            sprite
        };
        image::imageops::replace(&mut atlas, &sprite, i64::from(left), i64::from(top));
        let (dx, dy) = frame.offset;
        let source_width = frame.width + 2 * dx.unsigned_abs();
        let source_height = frame.height + 2 * dy.unsigned_abs();
        entries.push_str(&format!(
            "\t\t\t<key>{name}</key>\n\t\t\t<dict>\n\
             \t\t\t\t<key>aliases</key>\n\t\t\t\t<array/>\n\
             \t\t\t\t<key>spriteOffset</key>\n\t\t\t\t<string>{{{dx},{dy}}}</string>\n\
             \t\t\t\t<key>spriteSize</key>\n\t\t\t\t<string>{{{w},{h}}}</string>\n\
             \t\t\t\t<key>spriteSourceSize</key>\n\t\t\t\t<string>{{{source_width},{source_height}}}</string>\n\
             \t\t\t\t<key>textureRect</key>\n\t\t\t\t<string>{{{{{left},{top}}},{{{w},{h}}}}}</string>\n\
             \t\t\t\t<key>textureRotated</key>\n\t\t\t\t<{rotated}/>\n\t\t\t</dict>\n",
            name = frame.name,
            w = frame.width,
            h = frame.height,
            rotated = frame.rotated,
        ));
    }
    let plist = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
         <!DOCTYPE plist PUBLIC \"-//Apple Computer//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
         <plist version=\"1.0\">\n\t<dict>\n\t\t<key>frames</key>\n\t\t<dict>\n{entries}\t\t</dict>\n\
         \t\t<key>metadata</key>\n\t\t<dict>\n\
         \t\t\t<key>format</key>\n\t\t\t<integer>3</integer>\n\
         \t\t\t<key>pixelFormat</key>\n\t\t\t<string>RGBA8888</string>\n\
         \t\t\t<key>premultiplyAlpha</key>\n\t\t\t<false/>\n\
         \t\t\t<key>realTextureFileName</key>\n\t\t\t<string>{stem}.png</string>\n\
         \t\t\t<key>size</key>\n\t\t\t<string>{{{atlas_width},{atlas_height}}}</string>\n\
         \t\t\t<key>textureFileName</key>\n\t\t\t<string>{stem}.png</string>\n\
         \t\t</dict>\n\t</dict>\n</plist>\n"
    );
    fs::write(dir.join(format!("{stem}.plist")), plist).expect("plist");
    write_png(&dir.join(format!("{stem}.png")), &atlas);
}

fn write_png(path: &Path, image: &RgbaImage) {
    image.save(path).expect("fixture png");
}

/// A shaded shape with a dark outline, antialiased edge and light grain. Compresses roughly
/// like drawn game art: flat enough for filters to help, not a solid colour.
fn paint_sprite(width: u32, height: u32, seed: u64) -> RgbaImage {
    let mut rng = Rng::new(seed);
    let base = [
        rng.range(30, 255) as f32,
        rng.range(30, 255) as f32,
        rng.range(30, 255) as f32,
    ];
    let roundness = rng.range(2, 6) as i32;
    let hole = rng.range(0, 2) == 0;
    let (half_w, half_h) = (width as f32 / 2.0, height as f32 / 2.0);
    let edge = half_w.min(half_h).max(1.0);
    let mut image = RgbaImage::new(width, height);
    for (x, y, pixel) in image.enumerate_pixels_mut() {
        let nx = ((x as f32 + 0.5 - half_w) / half_w).abs();
        let ny = ((y as f32 + 0.5 - half_h) / half_h).abs();
        let distance = (nx.powi(roundness) + ny.powi(roundness)).powf(1.0 / roundness as f32);
        let depth = (1.0 - distance) * edge;
        let inner = if hole { (distance - 0.3) * edge } else { depth };
        let alpha = depth.min(inner).clamp(0.0, 1.0);
        if alpha <= 0.0 {
            continue;
        }
        let shade = if depth < 4.0 {
            0.05
        } else {
            1.15 - y as f32 / height as f32 * 0.6
        };
        let grain = (rng.next() >> 40) as f32 % 5.0 - 2.0;
        let channel = |value: f32| (value * shade + grain).clamp(0.0, 255.0) as u8;
        *pixel = Rgba([
            channel(base[0]),
            channel(base[1]),
            channel(base[2]),
            (alpha * 255.0) as u8,
        ]);
    }
    image
}

fn gradient(width: u32, height: u32, seed: u64) -> RgbaImage {
    let mut rng = Rng::new(seed);
    let tint = [rng.range(80, 255), rng.range(80, 255), rng.range(80, 255)];
    RgbaImage::from_fn(width, height, |x, y| {
        let level = 90 + (y * 120 / height) + ((x / 64 + y / 64) % 2) * 20;
        let channel = |value: u32| (value * level / 255) as u8;
        Rgba([channel(tint[0]), channel(tint[1]), channel(tint[2]), 255])
    })
}

/// `pack.json`, icon sheets, loose files, and on every second pack a `pack.png`.
fn write_pack_files(dir: &Path, pack: usize, file_count: usize, sources: &[PathBuf]) {
    let icons = dir.join("icons");
    let extra = dir.join("audio").join("nested");
    fs::create_dir_all(&icons).expect("pack icons");
    fs::create_dir_all(&extra).expect("pack extra");
    fs::write(
        dir.join("pack.json"),
        format!(
            "{{\n  \"textureldr\": \"1.10.0\",\n  \"name\": \"Fixture Pack {pack}\",\n  \
             \"id\": \"fixture.pack-{pack}\",\n  \"version\": \"1.0.{pack}\",\n  \
             \"author\": \"Fixture\"\n}}\n"
        ),
    )
    .expect("pack.json");
    let cover = if pack % 2 == 0 {
        "pack.png"
    } else {
        "cover.png"
    };
    write_png(&dir.join(cover), &paint_sprite(128, 128, 600 + pack as u64));
    let mut rng = Rng::new(40_000 + pack as u64);
    for index in 0..file_count - 2 {
        if index % 5 == 4 {
            let bytes = rng.bytes(400 + index);
            fs::write(extra.join(format!("clip{index:04}.ogg")), bytes).expect("clip");
        } else {
            let source = &sources[(pack * 37 + index) % sources.len()];
            let name = source.file_name().expect("source name");
            fs::copy(
                source,
                icons.join(format!("{index:04}_{}", name.to_string_lossy())),
            )
            .expect("copy icon");
        }
    }
}

fn collect_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).expect("read fixture dir") {
        let path = entry.expect("fixture entry").path();
        if path.is_dir() {
            collect_files(&path, out);
        } else {
            out.push(path);
        }
    }
}

/// Every file below `dir`. A single file (an installed `.geode` mod) lists itself.
pub(super) fn sorted_files(dir: &Path) -> Vec<PathBuf> {
    if dir.is_file() {
        return vec![dir.to_path_buf()];
    }
    let mut files = Vec::new();
    collect_files(dir, &mut files);
    files.sort();
    files
}
