//! Reading a pack's bitmap fonts and setting a line of text in them.
//!
//! A `.fnt` file comes from anywhere and is often edited by hand, so lines that make no sense are
//! skipped and every count and size has a limit.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};

use image::RgbaImage;

use super::compare::same_picture;
use crate::core::errors::AppError;
use crate::core::menu_maker::raster::draw_over;
use crate::core::safe_fs::ensure_sibling_file_name;

/// The fonts a showcase has a sample of, the ones a player reads everywhere.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum FontSlot {
    Big,
    Gold,
    Chat,
}

impl FontSlot {
    pub const ALL: [FontSlot; 3] = [FontSlot::Big, FontSlot::Gold, FontSlot::Chat];

    /// The name of its files without a quality. Creators know the fonts by it, so it is also the
    /// label in the picture.
    pub fn file_name(self) -> &'static str {
        match self {
            FontSlot::Big => "bigFont",
            FontSlot::Gold => "goldFont",
            FontSlot::Chat => "chatFont",
        }
    }
}

const MAX_FNT_BYTES: u64 = 4 * 1024 * 1024;
const MAX_GLYPHS: usize = 20_000;
const MAX_KERNINGS: usize = 60_000;
/// Largest offset, advance or line height that is believed.
const MAX_METRIC: i32 = 2048;
/// Letters after this are left out: a sample and a title rarely need them.
const LAST_KEPT: u32 = 0x24F;
/// Pixels of all kept letters together.
const MAX_KEPT_PIXELS: u64 = 16 * 1024 * 1024;
/// The letters that are compared with the game's: what English and every menu uses.
const COMPARED: std::ops::RangeInclusive<u32> = 33..=126;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Letter {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    offset_x: i32,
    offset_y: i32,
    advance: i32,
}

/// What a `.fnt` file says, without the picture.
#[derive(Debug, Default)]
pub struct FntFile {
    line_height: i32,
    page: Option<String>,
    letters: BTreeMap<u32, Letter>,
    kernings: HashMap<(u32, u32), i32>,
}

impl FntFile {
    pub fn read(path: &Path) -> Result<Self, AppError> {
        if fs::metadata(path)?.len() > MAX_FNT_BYTES {
            return Err(AppError::ParseError("the font file is too large".into()));
        }
        let fnt = Self::parse(&String::from_utf8_lossy(&fs::read(path)?));
        if fnt.letters.is_empty() {
            return Err(AppError::ParseError("the font file has no letters".into()));
        }
        Ok(fnt)
    }

    fn parse(text: &str) -> Self {
        let mut out = Self::default();
        for line in text.lines() {
            let mut words = line.split_whitespace();
            let kind = words.next().unwrap_or_default();
            if !matches!(kind, "common" | "page" | "char" | "kerning") {
                continue;
            }
            if kind == "page" {
                // A name may have spaces, so it is what the quotes hold.
                if out.page.is_none() {
                    out.page = line
                        .split_once("file=\"")
                        .and_then(|(_, rest)| rest.split_once('"'))
                        .map(|(name, _)| name.to_string());
                }
                continue;
            }
            let values: HashMap<&str, i32> = words
                .filter_map(|word| word.split_once('='))
                .filter_map(|(key, value)| Some((key, value.parse::<f32>().ok()? as i32)))
                .collect();
            let value = |key: &str| values.get(key).copied().unwrap_or(0);
            let metric = |key: &str| value(key).clamp(-MAX_METRIC, MAX_METRIC);
            match kind {
                "common" => out.line_height = metric("lineHeight").max(0),
                // Only the first page is read. The game's fonts have one.
                "char" if value("page") == 0 && out.letters.len() < MAX_GLYPHS => {
                    let Some(id) = values.get("id").and_then(|id| u32::try_from(*id).ok()) else {
                        continue;
                    };
                    out.letters.insert(
                        id,
                        Letter {
                            x: value("x"),
                            y: value("y"),
                            width: value("width"),
                            height: value("height"),
                            offset_x: metric("xoffset"),
                            offset_y: metric("yoffset"),
                            advance: metric("xadvance"),
                        },
                    );
                }
                "kerning" if out.kernings.len() < MAX_KERNINGS => {
                    let id = |key: &str| u32::try_from(value(key)).ok();
                    if let (Some(first), Some(second)) = (id("first"), id("second")) {
                        out.kernings.insert((first, second), metric("amount"));
                    }
                }
                _ => {}
            }
        }
        out
    }

    /// The picture with the letters, in the folder of the `.fnt` at `path`: the one it names, or
    /// the one with its own name.
    pub fn page_beside(&self, path: &Path) -> Option<PathBuf> {
        let named = self
            .page
            .as_deref()
            .filter(|name| ensure_sibling_file_name(name).is_ok())
            .map(|name| path.with_file_name(name));
        [named, Some(path.with_extension("png"))]
            .into_iter()
            .flatten()
            .find(|page| {
                // A link can point outside the pack.
                fs::symlink_metadata(page).is_ok_and(|meta| meta.is_file())
            })
    }

    /// Cuts the letters out of their page.
    pub fn with_page(self, slot: FontSlot, page: &RgbaImage) -> PackFont {
        let mut kept = 0u64;
        let mut glyphs = BTreeMap::new();
        for (id, letter) in self.letters.range(..=LAST_KEPT) {
            let Some(image) = cut(page, letter) else {
                continue;
            };
            kept += u64::from(image.width()) * u64::from(image.height());
            if kept > MAX_KEPT_PIXELS {
                break;
            }
            glyphs.insert(
                *id,
                Glyph {
                    image,
                    x: letter.offset_x,
                    y: letter.offset_y,
                    advance: letter.advance,
                },
            );
        }
        PackFont {
            slot,
            glyphs,
            kernings: self.kernings,
            line_height: self.line_height,
        }
    }
}

/// The letter's part of the page. A letter without a size, such as a space, is an empty picture.
/// `None` when the page does not have that part.
fn cut(page: &RgbaImage, letter: &Letter) -> Option<RgbaImage> {
    if letter.width <= 0 || letter.height <= 0 {
        return Some(RgbaImage::new(0, 0));
    }
    let x = u32::try_from(letter.x).ok()?;
    let y = u32::try_from(letter.y).ok()?;
    if x >= page.width() || y >= page.height() {
        return None;
    }
    let width = (letter.width as u32).min(page.width() - x);
    let height = (letter.height as u32).min(page.height() - y);
    Some(image::imageops::crop_imm(page, x, y, width, height).to_image())
}

#[derive(Debug, Clone)]
struct Glyph {
    image: RgbaImage,
    x: i32,
    y: i32,
    advance: i32,
}

/// One of a pack's fonts, ready to set a line in.
#[derive(Debug, Clone)]
pub struct PackFont {
    pub slot: FontSlot,
    glyphs: BTreeMap<u32, Glyph>,
    kernings: HashMap<(u32, u32), i32>,
    line_height: i32,
}

impl PackFont {
    /// True when a letter looks different than in `game`'s font, or only one of them has it.
    pub fn differs_from(&self, game: &PackFont) -> bool {
        COMPARED
            .into_iter()
            .any(|id| match (self.glyphs.get(&id), game.glyphs.get(&id)) {
                (Some(own), Some(other)) => !same_picture(&own.image, &other.image),
                (None, None) => false,
                _ => true,
            })
    }

    /// True when the font has a letter for every character of `text`.
    pub fn can_write(&self, text: &str) -> bool {
        text.chars()
            .all(|character| self.glyphs.contains_key(&u32::from(character)))
    }

    /// `text` in the font's own size. Characters it does not have are left out. The picture is as
    /// wide as what is drawn, and as high as the font's lines, so that lines of several pictures
    /// sit alike. `None` when nothing is drawn.
    pub fn line(&self, text: &str) -> Option<RgbaImage> {
        const MAX_WIDTH: i32 = 16_384;
        const MAX_LINE_PIXELS: i64 = 16 * 1024 * 1024;
        let mut placed: Vec<(i32, i32, &RgbaImage)> = Vec::new();
        let (mut pen, mut before) = (0i32, None);
        let (mut left, mut right) = (i32::MAX, i32::MIN);
        let (mut top, mut bottom) = (0, self.line_height.max(1));
        for character in text.chars() {
            let id = u32::from(character);
            let Some(glyph) = self.glyphs.get(&id) else {
                continue;
            };
            if let Some(before) = before {
                pen += self.kernings.get(&(before, id)).copied().unwrap_or(0);
            }
            let (width, height) = (glyph.image.width() as i32, glyph.image.height() as i32);
            if width > 0 && height > 0 {
                let (x, y) = (pen + glyph.x, glyph.y);
                placed.push((x, y, &glyph.image));
                left = left.min(x);
                right = right.max(x + width);
                top = top.min(y);
                bottom = bottom.max(y + height);
            }
            pen += glyph.advance;
            before = Some(id);
            if right > MAX_WIDTH {
                break;
            }
        }
        if placed.is_empty() {
            return None;
        }
        let (width, height) = (right - left, bottom - top);
        if i64::from(width) * i64::from(height) > MAX_LINE_PIXELS {
            return None;
        }
        let mut out = RgbaImage::new(width as u32, height as u32);
        for (x, y, image) in placed {
            draw_over(&mut out, image, i64::from(x - left), i64::from(y - top));
        }
        Some(out)
    }
}

#[cfg(test)]
mod unit {
    use image::Rgba;

    use super::*;

    const FNT: &str = "info face=\"Two Words\" size=32 padding=3,3,3,3 spacing=-6,-6\n\
        common lineHeight=40 base=30 scaleW=64 scaleH=64 pages=1 packed=0\n\
        page id=0 file=\"my font.png\"\n\
        chars count=4\n\
        char id=32 x=0 y=0 width=0 height=0 xoffset=0 yoffset=0 xadvance=10 page=0 chnl=0\n\
        char id=65   x=0  y=0  width=20 height=30 xoffset=1  yoffset=5 xadvance=22 page=0 chnl=0 letter=\"A\"\n\
        char id=66 x=20 y=0 width=10 height=10 xoffset=-2 yoffset=8 xadvance=12 page=0\n\
        char id=67 x=900 y=0 width=10 height=10 xoffset=0 yoffset=0 xadvance=10 page=0\n\
        char id=68 x=0 y=0 width=9999999 height=99999999999 xoffset=-99999 yoffset=0 xadvance=9 page=0\n\
        char id=x nonsense\nchar\n\
        kernings count=1\nkerning first=65 second=66 amount=-3\n";

    fn page() -> RgbaImage {
        RgbaImage::from_fn(64, 64, |x, _| {
            if x < 20 {
                Rgba([255, 0, 0, 255])
            } else {
                Rgba([0, 255, 0, 255])
            }
        })
    }

    #[test]
    fn a_line_is_set_with_offsets_advances_and_kerning() {
        let font = FntFile::parse(FNT).with_page(FontSlot::Big, &page());
        assert!(font.can_write("A B"));
        assert!(!font.can_write("ABC"));
        let line = font.line("AB").expect("line");
        // A starts at 1. B starts at 22 - 3 - 2 = 17, so 26 is the right end.
        assert_eq!(line.dimensions(), (26, 40));
        assert_eq!(line.get_pixel(0, 5).0, [255, 0, 0, 255]);
        assert_eq!(line.get_pixel(0, 4)[3], 0);
        assert_eq!(line.get_pixel(17, 9).0, [0, 255, 0, 255]);
        assert!(font.line("   ").is_none());
        assert!(font.line("xyz").is_none());
        // Without kerning between them, and with a space.
        assert_eq!(
            font.line("A B").expect("line").width(),
            22 + 10 - 2 + 10 - 1
        );
    }

    #[test]
    fn a_broken_file_gives_no_letters_and_no_panic() {
        for text in [
            "",
            "char",
            "char id=-5 width=3",
            "\u{0}\u{1}\u{2}",
            "<xml/>",
        ] {
            assert!(FntFile::parse(text).letters.is_empty(), "{text:?}");
        }
        let font = FntFile::parse(FNT).with_page(FontSlot::Big, &RgbaImage::new(1, 1));
        assert!(font.line("ABCD").is_some());
    }

    #[test]
    fn a_page_is_only_looked_for_beside_the_file() {
        let folder = std::env::temp_dir().join(format!("tm2-showcase-font-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(folder.join("inner")).expect("folder");
        fs::write(folder.join("secret.png"), b"x").expect("file");
        fs::write(folder.join("inner").join("bigFont.png"), b"x").expect("file");
        let fnt = folder.join("inner").join("bigFont.fnt");
        let page = |name: &str| {
            FntFile::parse(&format!("page id=0 file=\"{name}\""))
                .page_beside(&fnt)
                .and_then(|page| Some(page.file_name()?.to_str()?.to_string()))
        };
        for name in ["../secret.png", "gone.png", "", "C:\\secret.png"] {
            assert_eq!(page(name).as_deref(), Some("bigFont.png"), "{name}");
        }
        fs::write(folder.join("inner").join("my page.png"), b"x").expect("file");
        assert_eq!(page("my page.png").as_deref(), Some("my page.png"));
        let _ = fs::remove_dir_all(&folder);
    }

    #[test]
    fn a_font_differs_when_a_letter_looks_different() {
        let font = |page: &RgbaImage| FntFile::parse(FNT).with_page(FontSlot::Big, page);
        let own = font(&page());
        assert!(!own.differs_from(&font(&page())));
        let mut other = page();
        for x in 0..20 {
            other.put_pixel(x, 10, Rgba([0, 0, 255, 255]));
        }
        assert!(own.differs_from(&font(&other)));
        // Elsewhere on the page is no change.
        let mut other = page();
        other.put_pixel(60, 60, Rgba([0, 0, 255, 255]));
        assert!(!own.differs_from(&font(&other)));
        let fewer = FntFile::parse(&FNT.replace("id=66", "id=200"));
        assert!(own.differs_from(&fewer.with_page(FontSlot::Big, &page())));
    }
}
