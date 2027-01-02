//! Makes one game font at one quality: its characters with their effects, its page and its
//! font file.
//!
//! Everything is sized at UHD and drawn at each quality from the same shapes: HD is half, SD a
//! quarter, as the game's own fonts are (docs/app/font-maker.md, 1.4). The effects are the
//! Photoshop layer styles of Mass FX, drawn on each character as on a layer of its own.
//!
//! How a character sits in its line follows the game's fonts:
//! - The line is as high as the game's own font of the slot is for its size, and a capital
//!   letter has its middle where that font has it. So a font of any proportions sits in a
//!   button or a title as the game's does.
//! - A character is as wide as the font says, and wider by a stroke that lies outside it on
//!   both sides, so strokes of neighbours meet and do not overlap. Shadows and glows add
//!   nothing: they fall over the next character, as in the game's fonts.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use image::{imageops, RgbaImage};
use rayon::prelude::*;

use super::config::{FontEntry, MAX_SAMPLE_LINES};
use super::face::{choose_face, font_list, ChosenFace};
use super::fnt::{FntChar, FntFile, FntKerning};
use super::glyphs::{measured, FontShapes, GlyphShape, EM};
use super::pack::{pack, MAX_PAGE_SIDE, SPACING, TOO_LARGE_MESSAGE};
use super::slots::{advance_only, file_names, line_shape};
use crate::core::errors::AppError;
use crate::core::image_alpha::occupied_bounds;
use crate::core::mass_fx::custom_patterns;
use crate::core::mass_fx::render::{apply_style, RenderOptions};
use crate::core::mass_fx::style::{Effect, EffectKind, MassFxOptions, MassFxStyle, StrokePosition};
use crate::core::menu_maker::text::system_fonts;
use crate::core::menu_maker::{Quality, Rgb};

/// What is said when the font of a slot is not on the computer. The name of the font follows.
pub const NOT_INSTALLED_MESSAGE: &str = "this font is not installed on this computer: ";

/// A font of a session, read and ready to be drawn at any quality.
pub struct PreparedFont {
    pub entry: FontEntry,
    pub face: ChosenFace,
    pub shapes: Arc<FontShapes>,
    /// The effects, with the pictures of the custom patterns they use.
    style: MassFxStyle,
    /// Effects that are not drawn because their custom pattern was removed.
    pub left_out: Vec<EffectKind>,
}

/// The numbers of a font at one quality.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Metrics {
    /// The quality's share of UHD.
    pub scale: f32,
    /// Pixels to a unit of the shapes.
    pub unit: f32,
    /// The font size in pixels.
    pub size: i32,
    pub line_height: i32,
    /// From the top of the line to the baseline.
    pub base: i32,
    /// How far a stroke reaches outside a character, in pixels.
    stroke: f32,
    /// Added to the width of every character.
    spacing: f32,
    /// The highest and the lowest row any character of the font is drawn in, from the baseline.
    top: i32,
    bottom: i32,
}

/// A character as it goes on the page.
#[derive(Debug, Clone)]
pub struct BuiltGlyph {
    pub character: char,
    /// `None` for a character without pixels, as a space.
    pub image: Option<RgbaImage>,
    pub xoffset: i32,
    pub yoffset: i32,
    pub xadvance: i32,
}

/// The pictures of one line of a sample, each with where it goes, and the line's width.
type SampleLine<'a> = (Vec<(&'a RgbaImage, i32, i32)>, i32);

/// A font at one quality.
pub struct BuiltFont {
    pub fnt: FntFile,
    pub page: RgbaImage,
}

/// How far the widest enabled stroke reaches outside the letters, in UHD pixels.
fn outside_stroke(style: &MassFxStyle) -> f32 {
    style
        .effects
        .iter()
        .filter_map(|effect| match effect {
            Effect::Stroke(stroke) if stroke.enabled => Some(match stroke.position {
                StrokePosition::Outside => f32::from(stroke.size),
                StrokePosition::Center => f32::from(stroke.size) / 2.0,
                StrokePosition::Inside => 0.0,
            }),
            _ => None,
        })
        .fold(0.0, f32::max)
}

/// Reads the font of `entry` and its characters. `game_files_root` is where the effects'
/// custom patterns are.
pub fn prepare(entry: &FontEntry, game_files_root: &Path) -> Result<PreparedFont, AppError> {
    entry.check()?;
    let face = choose_face(system_fonts(), font_list(), &entry.font).ok_or_else(|| {
        AppError::IoError(format!("{NOT_INSTALLED_MESSAGE}{}", entry.font.family))
    })?;
    let shapes = measured(&face, &entry.characters())?;
    let options = MassFxOptions {
        style: entry.style.clone(),
        ..MassFxOptions::default()
    };
    let resolved = custom_patterns::resolve(&options, game_files_root);
    Ok(PreparedFont {
        entry: entry.clone(),
        face,
        shapes,
        style: resolved.options.style,
        left_out: resolved.left_out,
    })
}

impl PreparedFont {
    pub fn metrics(&self, quality: Quality) -> Metrics {
        let scale = quality.scale();
        let size = f32::from(self.entry.size) * scale;
        let unit = size / EM;
        let shape = line_shape(&self.entry.slot);
        let line_height = (size * self.entry.line_height / 100.0).round().max(1.0);
        let capital = self
            .shapes
            .capital_height
            .unwrap_or(shape.capital_height * EM)
            * unit;
        let base = line_height * shape.capital_middle
            + capital / 2.0
            + f32::from(self.entry.baseline_shift) * scale;
        let (top, bottom) = self.shapes.tallest().unwrap_or((0.0, 0.0));
        Metrics {
            scale,
            unit,
            size: size.round().max(1.0) as i32,
            line_height: line_height as i32,
            base: base.round() as i32,
            stroke: outside_stroke(&self.style) * scale,
            spacing: f32::from(self.entry.letter_spacing) * scale,
            // A clear row above and below, so no edge is cut where it is soft.
            top: (top * unit).floor() as i32 - 1,
            bottom: (bottom * unit).ceil() as i32 + 1,
        }
    }

    fn advance(&self, glyph: &GlyphShape, metrics: &Metrics) -> i32 {
        (glyph.advance * metrics.unit + 2.0 * metrics.stroke + metrics.spacing)
            .round()
            .max(0.0) as i32
    }

    /// Draws one character with the effects on it.
    pub fn draw(&self, glyph: &GlyphShape, metrics: &Metrics) -> BuiltGlyph {
        let mut built = BuiltGlyph {
            character: glyph.character,
            image: None,
            xoffset: 0,
            yoffset: 0,
            xadvance: self.advance(glyph, metrics),
        };
        let Some(ink) = glyph.ink else {
            return built;
        };
        // Every character is drawn on a picture of the same rows. A gradient that is not
        // aligned with the layer is laid over that picture, and so is the same on all of them.
        let left = (ink[0] * metrics.unit).floor() as i32 - 1;
        let right = (ink[2] * metrics.unit).ceil() as i32 + 1;
        let (width, height) = (right - left, metrics.bottom - metrics.top);
        if width <= 0 || height <= 0 {
            return built;
        }
        let sprite = glyph.draw(
            metrics.unit,
            (-left as f32, -metrics.top as f32),
            (width as u32, height as u32),
            Rgb(self.entry.color),
        );
        let options = RenderOptions {
            pixel_scale: metrics.scale,
            hard_edges: false,
        };
        let styled = apply_style(&sprite, &self.style, options);
        let Some((x, y, w, h)) = occupied_bounds(&styled.image) else {
            return built;
        };
        built.image = Some(imageops::crop_imm(&styled.image, x, y, w, h).to_image());
        // The stroke begins at the pen, as in the game's fonts: the letter is moved right by it.
        built.xoffset =
            metrics.stroke.round() as i32 + left - styled.padding.left as i32 + x as i32;
        built.yoffset = metrics.base + metrics.top - styled.padding.top as i32 + y as i32;
        built
    }

    /// The characters of `only` that the font has, drawn. `None` for all of them.
    pub fn glyphs(
        &self,
        metrics: &Metrics,
        only: Option<&HashSet<char>>,
        cancel: &AtomicBool,
    ) -> Result<Vec<BuiltGlyph>, AppError> {
        let wanted: Vec<&GlyphShape> = self
            .shapes
            .glyphs
            .iter()
            .filter(|glyph| only.is_none_or(|only| only.contains(&glyph.character)))
            .collect();
        wanted
            .par_iter()
            .map(|glyph| {
                if cancel.load(Ordering::Relaxed) {
                    return Err(AppError::Cancelled);
                }
                Ok(self.draw(glyph, metrics))
            })
            .collect()
    }

    /// The kerning of the font at one quality: whole pixels, and only the pairs that move.
    pub fn kernings(&self, metrics: &Metrics) -> Vec<FntKerning> {
        let mut pairs: Vec<FntKerning> = self
            .shapes
            .kerning
            .iter()
            .map(|(first, second, amount)| FntKerning {
                first: *first as u32,
                second: *second as u32,
                amount: (amount * metrics.unit).round() as i32,
            })
            .filter(|pair| pair.amount != 0)
            .collect();
        pairs.sort();
        pairs
    }

    /// The whole font at `quality`: every character on one page, and the font file for it.
    pub fn build(&self, quality: Quality, cancel: &AtomicBool) -> Result<BuiltFont, AppError> {
        let metrics = self.metrics(quality);
        // The letters alone, before any effect, are the least the page has to hold. When that
        // is already more than the largest page, nothing is drawn.
        let least: f64 = self
            .shapes
            .glyphs
            .iter()
            .filter_map(|glyph| glyph.ink)
            .map(|ink| {
                f64::from((ink[2] - ink[0]) * metrics.unit)
                    * f64::from((ink[3] - ink[1]) * metrics.unit)
            })
            .sum();
        if least > f64::from(MAX_PAGE_SIDE) * f64::from(MAX_PAGE_SIDE) {
            return Err(AppError::InvalidOperation(TOO_LARGE_MESSAGE));
        }
        let glyphs = self.glyphs(&metrics, None, cancel)?;
        let sizes: Vec<(u32, u32)> = glyphs
            .iter()
            .map(|glyph| {
                glyph
                    .image
                    .as_ref()
                    .map_or((0, 0), |image| image.dimensions())
            })
            .collect();
        let packed = pack(&sizes)?;
        let mut page = RgbaImage::new(packed.width, packed.height);
        let mut chars: Vec<FntChar> = Vec::with_capacity(glyphs.len() + 2);
        for (glyph, &(x, y)) in glyphs.iter().zip(&packed.places) {
            let (width, height) = match &glyph.image {
                Some(image) => {
                    imageops::replace(&mut page, image, i64::from(x), i64::from(y));
                    image.dimensions()
                }
                None => (0, 0),
            };
            chars.push(FntChar {
                id: glyph.character as u32,
                x,
                y,
                width,
                height,
                xoffset: glyph.xoffset,
                yoffset: glyph.yoffset,
                xadvance: glyph.xadvance,
                named: true,
            });
        }
        chars.sort_by_key(|entry| entry.id);
        // The two entries of the big and the chat font that are a width and no picture, after
        // the characters, as the game's files have them.
        let size = f32::from(self.entry.size) * metrics.scale;
        for entry in advance_only(&self.entry.slot) {
            let xadvance = (entry.advance * size).round() as i32;
            chars.push(FntChar {
                id: entry.id,
                x: 0,
                y: 0,
                width: 0,
                height: 0,
                xoffset: xadvance / 2,
                yoffset: metrics.line_height / 2,
                xadvance,
                named: false,
            });
        }
        let [_, page_file] = file_names(&self.entry.slot, quality);
        Ok(BuiltFont {
            fnt: FntFile {
                face: self.face.family.trim().to_string(),
                size: metrics.size,
                bold: self.face.weight >= 600,
                italic: self.face.italic,
                spacing: SPACING,
                line_height: metrics.line_height,
                base: metrics.base,
                scale_w: packed.width,
                scale_h: packed.height,
                page_file,
                chars,
                kernings: self.kernings(&metrics),
            },
            page,
        })
    }

    /// `text` set in the font as the game sets a label, its lines centered: the pen moves by
    /// each character's width and the kerning of the pair, and a character the font does not
    /// have is left out.
    pub fn sample(
        &self,
        quality: Quality,
        text: &str,
        cancel: &AtomicBool,
    ) -> Result<RgbaImage, AppError> {
        let metrics = self.metrics(quality);
        let needed: HashSet<char> = text.chars().collect();
        let glyphs: HashMap<char, BuiltGlyph> = self
            .glyphs(&metrics, Some(&needed), cancel)?
            .into_iter()
            .map(|glyph| (glyph.character, glyph))
            .collect();
        let kerning: HashMap<(u32, u32), i32> = self
            .kernings(&metrics)
            .into_iter()
            .map(|pair| ((pair.first, pair.second), pair.amount))
            .collect();

        // Each picture with its place, in a line that begins at x = 0.
        let mut lines: Vec<SampleLine> = Vec::new();
        for (index, line) in text.split('\n').take(MAX_SAMPLE_LINES).enumerate() {
            let line_top = index as i32 * metrics.line_height;
            let (mut pen, mut before, mut placed) = (0, None, Vec::new());
            for character in line.chars() {
                let Some(glyph) = glyphs.get(&character) else {
                    continue;
                };
                let moved = before
                    .and_then(|before: char| kerning.get(&(before as u32, character as u32)))
                    .copied()
                    .unwrap_or(0);
                if let Some(image) = &glyph.image {
                    placed.push((image, pen + glyph.xoffset + moved, line_top + glyph.yoffset));
                }
                pen += glyph.xadvance + moved;
                before = Some(character);
            }
            lines.push((placed, pen));
        }
        let widest = lines.iter().map(|(_, width)| *width).max().unwrap_or(0);
        let tall = lines.len() as i32 * metrics.line_height;
        // The picture holds the lines and whatever reaches out of them.
        let (mut left, mut top, mut right, mut bottom) = (0, 0, widest.max(1), tall.max(1));
        let mut placed: Vec<(&RgbaImage, i32, i32)> = Vec::new();
        for (line, width) in &lines {
            let shift = (widest - width) / 2;
            for &(image, x, y) in line {
                let x = x + shift;
                left = left.min(x);
                top = top.min(y);
                right = right.max(x + image.width() as i32);
                bottom = bottom.max(y + image.height() as i32);
                placed.push((image, x, y));
            }
        }
        let (width, height) = ((right - left) as u32, (bottom - top) as u32);
        let mut out = RgbaImage::new(width, height);
        for (image, x, y) in placed {
            imageops::overlay(&mut out, image, i64::from(x - left), i64::from(y - top));
        }
        Ok(out)
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::config::tests::entry;
    use super::super::face::tests::any_font;
    use super::super::fnt::reader::read;
    use super::super::pack::tests::flaw;
    use super::super::presets::{preset_of_slot, starting_entry};
    use super::super::slots::{all_slots, vanilla_characters};
    use super::*;
    use crate::core::mass_fx::style::StrokeEffect;

    static NOT_CANCELLED: AtomicBool = AtomicBool::new(false);

    pub fn no_patterns() -> std::path::PathBuf {
        std::env::temp_dir().join("tm2-font-maker-no-such-folder")
    }

    /// The starting font of a slot, in a font of this computer. `None` when it has none.
    pub fn prepared(slot: &str) -> Option<PreparedFont> {
        let font = any_font()?;
        Some(prepare(&starting_entry(slot, font), &no_patterns()).expect("prepared"))
    }

    /// What is wrong with a built font, if anything.
    fn check_built(font: &PreparedFont, quality: Quality, built: &BuiltFont) -> Result<(), String> {
        let fnt = &built.fnt;
        let text = fnt.to_text();
        let back = read(&text)?;
        if back != *fnt {
            return Err("the file does not read back as it was written".to_string());
        }
        if (fnt.scale_w, fnt.scale_h) != built.page.dimensions() {
            return Err("the page is not the size the file says".to_string());
        }
        if !fnt.scale_w.is_power_of_two() || !fnt.scale_h.is_power_of_two() {
            return Err("the page's sides are not powers of two".to_string());
        }
        let [_, page_file] = file_names(&font.entry.slot, quality);
        if fnt.page_file != page_file {
            return Err(format!("the page is called {}", fnt.page_file));
        }
        let sizes: Vec<(u32, u32)> = fnt.chars.iter().map(|c| (c.width, c.height)).collect();
        let places: Vec<(u32, u32)> = fnt.chars.iter().map(|c| (c.x, c.y)).collect();
        if let Some(flaw) = flaw(&sizes, &places, (fnt.scale_w, fnt.scale_h)) {
            return Err(flaw);
        }
        // Every pixel of the page that is not clear is inside a character's picture, and every
        // picture reaches each of its four edges.
        let mut covered = vec![false; (fnt.scale_w * fnt.scale_h) as usize];
        for entry in fnt.chars.iter().filter(|entry| entry.width > 0) {
            let picture =
                imageops::crop_imm(&built.page, entry.x, entry.y, entry.width, entry.height)
                    .to_image();
            if occupied_bounds(&picture) != Some((0, 0, entry.width, entry.height)) {
                return Err(format!(
                    "the picture of {} has clear edges or none",
                    entry.id
                ));
            }
            for y in entry.y..entry.y + entry.height {
                for x in entry.x..entry.x + entry.width {
                    covered[(y * fnt.scale_w + x) as usize] = true;
                }
            }
        }
        let stray = built
            .page
            .pixels()
            .zip(&covered)
            .any(|(pixel, covered)| pixel[3] > 0 && !covered);
        if stray {
            return Err("a pixel of the page belongs to no character".to_string());
        }
        let mut ids: Vec<u32> = fnt.chars.iter().map(|entry| entry.id).collect();
        let count = ids.len();
        ids.sort_unstable();
        ids.dedup();
        if ids.len() != count {
            return Err("a character is in the file twice".to_string());
        }
        Ok(())
    }

    #[test]
    fn the_three_main_fonts_are_made_at_every_quality_with_their_characters() {
        for slot in ["bigFont", "goldFont", "chatFont"] {
            let Some(font) = prepared(slot) else { return };
            let mut by_quality = Vec::new();
            for quality in Quality::ALL {
                let built = font.build(quality, &NOT_CANCELLED).expect("built");
                check_built(&font, quality, &built)
                    .unwrap_or_else(|flaw| panic!("{slot} {quality:?}: {flaw}"));
                // Every character of the slot is in the file or is reported missing.
                let in_file: HashSet<u32> = built.fnt.chars.iter().map(|entry| entry.id).collect();
                let missing: HashSet<char> = font.shapes.missing.iter().copied().collect();
                for character in vanilla_characters(slot) {
                    assert!(
                        in_file.contains(&(character as u32)) != missing.contains(&character),
                        "{slot} {quality:?}: {character:?} is in the file or missing, not both or neither"
                    );
                }
                for only_a_width in advance_only(slot) {
                    let entry = built.fnt.char(only_a_width.id).expect("the entry");
                    assert_eq!((entry.width, entry.height, entry.named), (0, 0, false));
                    assert!(entry.xadvance > 0);
                }
                let last: Vec<u32> = built
                    .fnt
                    .chars
                    .iter()
                    .rev()
                    .take(2)
                    .map(|entry| entry.id)
                    .collect();
                if slot != "goldFont" {
                    assert_eq!(last, [30, 127], "{slot}: the two widths end the file");
                }
                assert!(in_file.contains(&32) && in_file.contains(&65), "{slot}");
                by_quality.push(built);
            }
            // SD, HD and UHD are one font at three sizes.
            let [sd, hd, uhd] = &by_quality[..] else {
                panic!("three qualities")
            };
            let preset = preset_of_slot(slot);
            assert_eq!(uhd.fnt.size, i32::from(preset.size));
            assert_eq!(hd.fnt.size * 2, uhd.fnt.size);
            assert_eq!(sd.fnt.size * 4, uhd.fnt.size);
            let near =
                |small: i32, large: i32, factor: i32| (small * factor - large).abs() <= factor;
            assert!(near(hd.fnt.line_height, uhd.fnt.line_height, 2), "{slot}");
            assert!(near(sd.fnt.line_height, uhd.fnt.line_height, 4), "{slot}");
            assert!(near(hd.fnt.base, uhd.fnt.base, 2) && near(sd.fnt.base, uhd.fnt.base, 4));
            assert_eq!(sd.fnt.chars.len(), uhd.fnt.chars.len());
            assert_eq!(hd.fnt.chars.len(), uhd.fnt.chars.len());
            for (small, large) in sd.fnt.chars.iter().zip(&uhd.fnt.chars) {
                assert_eq!(small.id, large.id);
                assert!(
                    near(small.xadvance, large.xadvance, 4),
                    "{slot} {}",
                    small.id
                );
                assert!(
                    (small.width as i32 * 4 - large.width as i32).abs() <= 12,
                    "{slot} {}: {} and {}",
                    small.id,
                    small.width,
                    large.width
                );
            }
            assert!(sd.page.width() <= hd.page.width() && hd.page.width() <= uhd.page.width());
            assert!(sd.fnt.kernings.len() <= uhd.fnt.kernings.len());
        }
    }

    #[test]
    fn every_slot_is_made_with_its_own_characters_and_file_names() {
        let Some(font) = any_font() else { return };
        for slot in all_slots() {
            // SD is enough to tell: the characters are the same at every quality.
            let mut entry = starting_entry(&slot, font.clone());
            entry.size = 48;
            let prepared = prepare(&entry, &no_patterns()).expect("prepared");
            let built = prepared.build(Quality::Sd, &NOT_CANCELLED).expect("built");
            check_built(&prepared, Quality::Sd, &built)
                .unwrap_or_else(|flaw| panic!("{slot}: {flaw}"));
            assert_eq!(built.fnt.page_file, format!("{slot}.png"));
            let own = vanilla_characters(&slot);
            let drawn = built.fnt.chars.iter().filter(|entry| entry.named).count();
            assert_eq!(drawn + prepared.shapes.missing.len(), own.len(), "{slot}");
        }
    }

    #[test]
    fn a_letter_sits_in_its_line_as_the_games_fonts_do() {
        let Some(font) = prepared("bigFont") else {
            return;
        };
        let built = font.build(Quality::Uhd, &NOT_CANCELLED).expect("built");
        let fnt = &built.fnt;
        assert_eq!(
            fnt.line_height, 130,
            "the height of the game's own line at this size"
        );
        let h = fnt.char(72).expect("H");
        // The middle of a capital is where the game's own font has it: 73 of 130 down.
        let capital = font.shapes.capital_height.expect("capital") * 0.128;
        assert!(
            (fnt.base as f32 - (73.0 + capital / 2.0)).abs() <= 1.0,
            "base {}",
            fnt.base
        );
        // The picture begins above the letter by the 5 pixel stroke of the preset at least.
        let letter_top = fnt.base as f32 - capital;
        assert!((h.yoffset as f32) <= letter_top - 4.0 && (h.yoffset as f32) >= letter_top - 16.0);
        // The stroke begins at the pen, and the character is wider by the stroke on both sides.
        let plain = font.shapes.glyph('H').expect("H");
        let bearing = (plain.ink.expect("ink")[0] * 0.128).floor() as i32;
        assert!(
            h.xoffset <= bearing + 1 && h.xoffset >= bearing - 10,
            "xoffset {} for a bearing of {bearing}",
            h.xoffset
        );
        assert_eq!(h.xadvance, (plain.advance * 0.128 + 10.0).round() as i32);
        // A space has a width and no picture.
        let space = fnt.char(32).expect("space");
        assert_eq!((space.width, space.height), (0, 0));
        assert!(space.xadvance > 10);
    }

    #[test]
    fn the_settings_of_a_font_change_what_they_say() {
        let Some(choice) = any_font() else { return };
        let mut entry = entry("goldFont", &choice.family);
        entry.font = choice;
        entry.style = MassFxStyle::default();
        entry.size = 96;
        entry.line_height = 100.0;
        let build = |entry: &FontEntry| {
            prepare(entry, &no_patterns())
                .expect("prepared")
                .build(Quality::Uhd, &NOT_CANCELLED)
                .expect("built")
                .fnt
        };
        let plain = build(&entry);
        assert_eq!((plain.size, plain.line_height), (96, 96));
        let a = *plain.char(65).expect("A");

        let mut spaced = entry.clone();
        spaced.letter_spacing = 7;
        assert_eq!(build(&spaced).char(65).expect("A").xadvance, a.xadvance + 7);

        let mut lower = entry.clone();
        lower.baseline_shift = 9;
        let moved = build(&lower);
        assert_eq!(moved.char(65).expect("A").yoffset, a.yoffset + 9);
        assert_eq!(moved.base, plain.base + 9);

        let mut taller = entry.clone();
        taller.line_height = 150.0;
        assert_eq!(build(&taller).line_height, 144);

        let mut stroked = entry.clone();
        stroked.style.effects = vec![Effect::Stroke(StrokeEffect {
            size: 6,
            ..StrokeEffect::default()
        })];
        let with_stroke = build(&stroked);
        let wide = with_stroke.char(65).expect("A");
        assert_eq!(
            wide.xadvance,
            a.xadvance + 12,
            "wider by the stroke on both sides"
        );
        assert!(
            (wide.width as i32 - (a.width as i32 + 12)).abs() <= 2,
            "{} and {}",
            wide.width,
            a.width
        );
        assert!((wide.yoffset - (a.yoffset - 6)).abs() <= 1);

        let mut more = entry.clone();
        more.extra_characters = "éA".to_string();
        let extra = build(&more);
        let had = prepare(&more, &no_patterns())
            .expect("prepared")
            .shapes
            .missing
            .contains(&'é');
        assert_eq!(extra.chars.len(), plain.chars.len() + usize::from(!had));

        let mut red = entry.clone();
        red.color = [200, 10, 20];
        let page = prepare(&red, &no_patterns())
            .expect("prepared")
            .build(Quality::Hd, &NOT_CANCELLED)
            .expect("built")
            .page;
        assert!(page.pixels().any(|pixel| pixel[3] == 255));
        assert!(page
            .pixels()
            .all(|pixel| pixel[3] == 0 || pixel.0[..3] == [200, 10, 20]));
    }

    #[test]
    fn the_gold_preset_goes_from_orange_at_the_top_of_a_letter_to_yellow_at_its_bottom() {
        let Some(font) = prepared("goldFont") else {
            return;
        };
        let metrics = font.metrics(Quality::Uhd);
        let glyph = font.draw(font.shapes.glyph('I').expect("I"), &metrics);
        let image = glyph.image.expect("drawn");
        // The fill is what is opaque and not black: the column that has the most of it.
        let is_fill = |pixel: &image::Rgba<u8>| pixel[3] == 255 && pixel[0] > 200;
        let x = (0..image.width())
            .max_by_key(|x| {
                (0..image.height())
                    .filter(|y| is_fill(image.get_pixel(*x, *y)))
                    .count()
            })
            .expect("a column");
        let rows: Vec<u32> = (0..image.height())
            .filter(|y| is_fill(image.get_pixel(x, *y)))
            .collect();
        let (first_row, last_row) = (rows[0], rows[rows.len() - 1]);
        let (first, last) = (
            image.get_pixel(x, first_row + 2).0,
            image.get_pixel(x, last_row - 2).0,
        );
        assert!(
            first[1] < 185 && first[2] < 40,
            "orange at the top: {first:?}"
        );
        assert!(
            last[1] > 205 && last[2] > 40,
            "yellow at the bottom: {last:?}"
        );
        // Around it the black stroke, 3 pixels wide.
        let above = image.get_pixel(x, first_row - 2).0;
        assert!(above[..3] == [0, 0, 0] && above[3] == 255, "{above:?}");
        // The shadow falls to the lower right: the picture reaches farther below the fill than
        // above it, and farther to its right than to its left.
        let columns: Vec<u32> = (0..image.width())
            .filter(|x| is_fill(image.get_pixel(*x, (first_row + last_row) / 2)))
            .collect();
        let (left, right) = (columns[0], image.width() - 1 - columns[columns.len() - 1]);
        let (top, bottom) = (first_row, image.height() - 1 - last_row);
        assert!(
            bottom > top && right > left,
            "{left} {top} {right} {bottom}"
        );
        assert!(top >= 3 && left >= 3, "the stroke at least: {left} {top}");
    }

    /// The shadow of a preset shows past the outline as the game's does (docs/app/font-maker.md,
    /// 1.7): a band of even shade, then a soft edge, to the right and below, and nothing to the
    /// left and above. A shadow that is only as far away as the outline is thick hides under it.
    #[test]
    fn the_shadow_of_a_preset_shows_past_the_outline_to_the_lower_right() {
        // The slot, the shade of its shadow in 255ths, how many pixels of that shade at least.
        for (slot, shade, band) in [("bigFont", 102_i32, 2), ("goldFont", 74, 1)] {
            let Some(font) = prepared(slot) else { return };
            let metrics = font.metrics(Quality::Uhd);
            let glyph = font.draw(font.shapes.glyph('I').expect("I"), &metrics);
            let image = glyph.image.expect("drawn");
            let (width, height) = image.dimensions();
            let row: Vec<i32> = (0..width)
                .map(|x| i32::from(image.get_pixel(x, height / 2)[3]))
                .collect();
            // The column through the middle of what is opaque in that row: the letter's stem.
            let solid: Vec<u32> = (0..width).filter(|x| row[*x as usize] >= 250).collect();
            let middle = (solid[0] + solid[solid.len() - 1]) / 2;
            let column: Vec<i32> = (0..height)
                .map(|y| i32::from(image.get_pixel(middle, y)[3]))
                .collect();
            for (line, name) in [(&row, "to the right"), (&column, "below")] {
                let first = line.iter().position(|alpha| *alpha >= 250).expect("ink");
                let last = line.iter().rposition(|alpha| *alpha >= 250).expect("ink");
                let before = line[..first].iter().filter(|alpha| **alpha > 0).count();
                let after: Vec<i32> = line[last + 1..].to_vec();
                let shown = after.iter().filter(|alpha| **alpha > 0).count();
                let even = after
                    .iter()
                    .filter(|alpha| (**alpha - shade).abs() <= 12)
                    .count();
                assert!(
                    before <= 1,
                    "{slot}: no shadow on the other side, {name}: {line:?}"
                );
                assert!(
                    (5..=12).contains(&shown) && even >= band,
                    "{slot}: the shadow {name} is {after:?}"
                );
                // It only gets lighter on its way out.
                let soft: Vec<i32> = after.iter().copied().skip(1).collect();
                assert!(soft.windows(2).all(|pair| pair[1] <= pair[0]), "{soft:?}");
            }
        }
    }

    #[test]
    fn effects_are_halved_and_quartered_with_the_quality() {
        let Some(font) = prepared("bigFont") else {
            return;
        };
        let plain_entry = FontEntry {
            style: MassFxStyle::default(),
            ..font.entry.clone()
        };
        let plain = prepare(&plain_entry, &no_patterns()).expect("prepared");
        // The stroke of 5 pixels on both sides and the shadow around it, at UHD; half of that
        // at HD and a quarter at SD.
        let mut grown_by = Vec::new();
        for (quality, least, most) in [
            (Quality::Uhd, 10, 34),
            (Quality::Hd, 5, 19),
            (Quality::Sd, 2, 12),
        ] {
            let metrics = font.metrics(quality);
            let with = font.draw(font.shapes.glyph('H').expect("H"), &metrics);
            let without = plain.draw(plain.shapes.glyph('H').expect("H"), &plain.metrics(quality));
            let (with, without) = (with.image.expect("drawn"), without.image.expect("drawn"));
            let grown = with.width() as i32 - without.width() as i32;
            assert!(
                (least..=most).contains(&grown),
                "{quality:?}: wider by {grown}"
            );
            grown_by.push(grown);
        }
        assert!(
            grown_by[0] > grown_by[1] && grown_by[1] > grown_by[2],
            "{grown_by:?}"
        );
    }

    #[test]
    fn a_sample_is_set_as_the_game_sets_a_label() {
        let Some(font) = prepared("bigFont") else {
            return;
        };
        let metrics = font.metrics(Quality::Hd);
        let one = font
            .sample(Quality::Hd, "HI", &NOT_CANCELLED)
            .expect("sample");
        let two = font
            .sample(Quality::Hd, "HI\nHIHI", &NOT_CANCELLED)
            .expect("sample");
        assert!(
            two.width() > one.width()
                && two.height() >= one.height() + metrics.line_height as u32 - 2
        );
        assert!(one.height() >= metrics.line_height as u32);
        // No more lines than the tool shows.
        let many = font
            .sample(Quality::Hd, &"HI\n".repeat(20), &NOT_CANCELLED)
            .expect("sample");
        assert!(many.height() <= (MAX_SAMPLE_LINES as u32 + 1) * metrics.line_height as u32);
        // What the font does not have is left out, and nothing at all is still a picture.
        let same = font
            .sample(Quality::Hd, "H\u{E000}I", &NOT_CANCELLED)
            .expect("sample");
        assert_eq!(same.dimensions(), one.dimensions());
        let nothing = font
            .sample(Quality::Hd, "", &NOT_CANCELLED)
            .expect("sample");
        assert!(nothing.width() >= 1 && occupied_bounds(&nothing).is_none());
        // The short line of two is centered under the long one.
        let (x, _, w, _) = occupied_bounds(
            &imageops::crop_imm(&two, 0, 0, two.width(), metrics.line_height as u32 / 2).to_image(),
        )
        .expect("first line");
        let middle = x as f32 + w as f32 / 2.0;
        assert!(
            (middle - two.width() as f32 / 2.0).abs() <= 8.0,
            "{middle} of {}",
            two.width()
        );
    }

    #[test]
    fn a_font_that_is_not_installed_and_a_cancelled_run_say_so() {
        let missing = entry("bigFont", "No Such Font 12345");
        let refused = prepare(&missing, &no_patterns())
            .err()
            .expect("refused")
            .to_string();
        assert!(
            refused.contains(NOT_INSTALLED_MESSAGE) && refused.ends_with("No Such Font 12345"),
            "{refused}"
        );
        let Some(font) = prepared("goldFont") else {
            return;
        };
        let cancelled = AtomicBool::new(true);
        assert!(matches!(
            font.build(Quality::Sd, &cancelled),
            Err(AppError::Cancelled)
        ));
    }

    #[test]
    fn a_font_too_large_for_one_page_is_refused() {
        let Some(choice) = any_font() else { return };
        let mut entry = starting_entry("chatFont", choice);
        entry.size = 512;
        let font = prepare(&entry, &no_patterns()).expect("prepared");
        if font.shapes.glyphs.len() < 300 {
            eprintln!(
                "this computer's font has too few of the chat font's characters to overfill a page"
            );
            return;
        }
        let refused = font
            .build(Quality::Uhd, &NOT_CANCELLED)
            .err()
            .expect("refused");
        assert!(
            refused.to_string().contains("do not fit on one page"),
            "{refused}"
        );
        assert!(font.build(Quality::Sd, &NOT_CANCELLED).is_ok());
    }
}
