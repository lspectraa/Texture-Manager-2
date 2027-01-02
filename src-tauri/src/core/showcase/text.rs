//! The words of a showcase: its title, the line under it and the headings.
//!
//! They are set in Outfit, the app's own font, which is part of the program, so a picture looks
//! the same on every computer. Outfit has the Latin letters only. A line with a character it
//! lacks is set in a font of the system as a whole, and not in two fonts.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use image::RgbaImage;
use resvg::tiny_skia::Transform;
use resvg::usvg::fontdb::{Database, Source};
use resvg::usvg::{self, FontData, FontKey, FontResolver};

use crate::core::errors::AppError;
use crate::core::menu_maker::svg::{Bounds, SvgImage, MAX_RENDER_SIDE, SYMBOL_LIMITS};
use crate::core::menu_maker::text::{system_fonts, Fonts};

const MEDIUM: &[u8] = include_bytes!("../../../resources/showcase/Outfit-Medium.ttf");
const BOLD: &[u8] = include_bytes!("../../../resources/showcase/Outfit-Bold.ttf");
/// The name inside both files. It is not "Outfit", which a user may have installed in another
/// version.
const FAMILY: &str = "TM2 Outfit";
/// The size a line is laid out at. Widths at other sizes follow from it.
const LAYOUT_SIZE: f32 = 100.0;
/// The height of a capital letter of Outfit, as a share of the size.
pub const CAP_HEIGHT: f32 = 0.7;

fn bundled() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(|| {
        let mut database = Database::new();
        for file in [MEDIUM, BOLD] {
            database.load_font_source(Source::Binary(Arc::new(file)));
        }
        Fonts::from_database(database)
    })
}

/// Sets text in the bundled fonts, and remembers when they lack a character.
struct OnlyBundled {
    lacking: AtomicBool,
}

impl FontResolver for OnlyBundled {
    fn select_font(&self, font: &usvg::Font) -> Option<FontKey> {
        bundled().resolver().select_font(font)
    }

    fn select_fallback(&self, _: char, _: &usvg::Font, _: &[FontKey]) -> Option<FontKey> {
        self.lacking.store(true, Ordering::Relaxed);
        None
    }

    fn load(&self, key: FontKey) -> Option<FontData> {
        bundled().resolver().load(key)
    }
}

fn escaped(text: &str) -> String {
    text.chars()
        .map(|character| match character {
            '&' => "&amp;".to_string(),
            '<' => "&lt;".to_string(),
            '>' => "&gt;".to_string(),
            other if other.is_control() => " ".to_string(),
            other => other.to_string(),
        })
        .collect()
}

/// A line of text, set but not drawn. Its start is at x = 0 and its baseline at y = 0.
pub struct Line {
    svg: SvgImage,
    bounds: Bounds,
}

impl Line {
    /// `None` when there is nothing to draw.
    pub fn new(text: &str, bold: bool) -> Option<Self> {
        if text.trim().is_empty() {
            return None;
        }
        let only_bundled = OnlyBundled {
            lacking: AtomicBool::new(false),
        };
        let own = set(text, bold, FAMILY, &only_bundled);
        if !only_bundled.lacking.load(Ordering::Relaxed) {
            return own.ok().flatten();
        }
        let system = system_fonts();
        system
            .default_family()
            .and_then(|family| set(text, bold, family, system.resolver()).ok().flatten())
            // No font at all on this computer: the letters Outfit has are better than none.
            .or_else(|| own.ok().flatten())
    }

    /// How wide the line is at `size`.
    pub fn width(&self, size: f32) -> f32 {
        (self.bounds.x.max(0.0) + self.bounds.width) * size / LAYOUT_SIZE
    }

    /// The line in white at `size`, and where the picture's corner is from the line's start on
    /// its baseline.
    pub fn draw(&self, size: f32) -> Result<(RgbaImage, i64, i64), AppError> {
        let scale = size / LAYOUT_SIZE;
        let left = (self.bounds.x * scale).floor() - 1.0;
        let top = (self.bounds.y * scale).floor() - 1.0;
        let right = ((self.bounds.x + self.bounds.width) * scale).ceil() + 1.0;
        let bottom = ((self.bounds.y + self.bounds.height) * scale).ceil() + 1.0;
        let (width, height) = ((right - left) as u32, (bottom - top) as u32);
        if width > MAX_RENDER_SIDE * 4 {
            return Err(AppError::InvalidOperation("the text is too wide"));
        }
        let mut out = RgbaImage::new(width, height);
        // A line can be wider than one picture is drawn at, so it is drawn in parts.
        for from in (0..width).step_by(MAX_RENDER_SIDE as usize) {
            let part = self.svg.render(
                (width - from).min(MAX_RENDER_SIDE),
                height,
                Transform::from_scale(scale, scale).post_translate(-left - from as f32, -top),
            )?;
            image::imageops::replace(&mut out, &part, i64::from(from), 0);
        }
        Ok((out, left as i64, top as i64))
    }
}

fn set(
    text: &str,
    bold: bool,
    family: &str,
    fonts: &dyn FontResolver,
) -> Result<Option<Line>, AppError> {
    let family: String = family
        .chars()
        .filter(|character| !matches!(character, '\'' | '"' | '\\') && !character.is_control())
        .collect();
    let svg = SvgImage::parse_with_fonts(
        &format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text font-family="'{}'" font-size="{LAYOUT_SIZE}" font-weight="{}" fill="#ffffff">{}</text></svg>"##,
            escaped(&family),
            if bold { 700 } else { 500 },
            escaped(text.trim()),
        ),
        SYMBOL_LIMITS,
        fonts,
    )?;
    let bounds = svg.drawn_bounds();
    Ok(bounds.map(|bounds| Line { svg, bounds }))
}

/// How wide `text` is at size 1. 0 when nothing of it is drawn.
pub fn width(text: &str, bold: bool) -> f32 {
    Line::new(text, bold).map_or(0.0, |line| line.width(1.0))
}

#[cfg(test)]
mod unit {
    use super::*;

    fn is_bundled(text: &str) -> bool {
        let fonts = OnlyBundled {
            lacking: AtomicBool::new(false),
        };
        let line = set(text, true, FAMILY, &fonts).expect("set");
        assert!(line.is_some(), "{text}");
        !fonts.lacking.load(Ordering::Relaxed)
    }

    #[test]
    fn latin_lines_are_set_in_the_bundled_font() {
        for text in [
            "Neon Night 2.2 (v1)",
            "von Zoë & Łukasz, Fußgänger",
            "Créé par Æther <x>",
            "¿Qué? ¡Sí!",
            "Símbolos e botões",
        ] {
            assert!(is_bundled(text), "{text}");
        }
        for text in ["Иконки", "アイコン", "아이콘", "图标"] {
            let fonts = OnlyBundled {
                lacking: AtomicBool::new(false),
            };
            let _ = set(text, false, FAMILY, &fonts);
            assert!(fonts.lacking.load(Ordering::Relaxed), "{text}");
        }
    }

    #[test]
    fn a_line_is_drawn_where_it_was_measured() {
        let line = Line::new("Hxg", true).expect("line");
        let (image, left, top) = line.draw(50.0).expect("draw");
        assert!((i64::from(image.width()) + left - line.width(50.0) as i64).abs() <= 3);
        // A capital stands on the baseline and is as high as the constant says.
        let capital = Line::new("H", true).expect("line");
        let (image, _, top_of_h) = capital.draw(100.0).expect("draw");
        assert!((top_of_h + i64::from(image.height())).abs() <= 1);
        assert!(
            (top_of_h as f32 + CAP_HEIGHT * 100.0).abs() <= 2.0,
            "{top_of_h}"
        );
        assert!(top < -30);
        let bold = width("Showcase", true);
        let medium = width("Showcase", false);
        assert!(bold > medium && medium > 3.0, "{bold} {medium}");
    }

    #[test]
    fn a_line_wider_than_one_picture_has_no_gaps() {
        let line = Line::new(&"W".repeat(60), true).expect("line");
        let (image, _, _) = line.draw(150.0).expect("draw");
        assert!(image.width() > MAX_RENDER_SIDE);
        let filled = |x: u32| (0..image.height()).any(|y| image.get_pixel(x, y)[3] > 0);
        let edge = MAX_RENDER_SIDE;
        let empty = (edge - 60..edge + 60).filter(|x| !filled(*x)).count();
        assert!(empty < 30, "{empty}");
        assert!(line.draw(2000.0).is_err());
    }

    #[test]
    fn nothing_to_write_is_no_line() {
        assert!(Line::new("   ", true).is_none());
        assert_eq!(width("", false), 0.0);
    }
}
