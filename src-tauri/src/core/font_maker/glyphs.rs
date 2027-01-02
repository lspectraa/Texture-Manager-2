//! The shapes and the widths of a font's characters.
//!
//! A font is read once, at one size ([`EM`]), by the `usvg` that sets Menu Maker's labels: it
//! gives each character its outline, how far the next one is from it, and how much closer or
//! farther a pair of them stands (kerning). Every quality is then drawn from the same outlines,
//! so SD, HD and UHD are one font at three sizes and not three fonts.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};

use image::RgbaImage;
use resvg::tiny_skia::{FillRule, Paint, Path, Pixmap, Transform};
use resvg::usvg::{self, roxmltree};

use super::face::{ChosenFace, OneFace};
use crate::core::errors::AppError;
use crate::core::menu_maker::Rgb;

/// The font size everything is measured at. A shape is in these units: 1000 to the font size.
pub const EM: f32 = 1000.0;

/// Pairs of these characters are measured for kerning: what a keyboard types, without the
/// space. The game's own fonts have pairs of these and of no others.
const KERNED: std::ops::RangeInclusive<u32> = 33..=126;
/// A pair that differs from its two characters by less than this is not kerned: a thousandth
/// of the font size is less than a pixel at every size the tool draws.
const LEAST_KERNING: f32 = 1.0;
/// The characters a capital letter's height is taken from: the first the font has.
const CAPITALS: [char; 6] = ['H', 'I', 'E', 'X', 'T', 'Z'];

/// One character of a font.
#[derive(Debug, Clone)]
pub struct GlyphShape {
    pub character: char,
    /// From this character's origin to the next one's.
    pub advance: f32,
    /// The outline, with the origin at x = 0 on the baseline at y = 0, and y growing downwards.
    paths: Vec<(Path, FillRule)>,
    /// Left, top, right and bottom of the outline. `None` for a character that draws nothing,
    /// as a space.
    pub ink: Option<[f32; 4]>,
}

/// A font as it was read.
#[derive(Debug, Clone, Default)]
pub struct FontShapes {
    /// The characters the font has, in the order they were asked for.
    pub glyphs: Vec<GlyphShape>,
    /// The characters that were asked for and the font does not have.
    pub missing: Vec<char>,
    /// How much the second character of a pair moves: negative is closer.
    pub kerning: Vec<(char, char, f32)>,
    /// The height of a capital letter. `None` when the font has none.
    pub capital_height: Option<f32>,
}

impl FontShapes {
    #[cfg(test)]
    pub fn glyph(&self, character: char) -> Option<&GlyphShape> {
        self.glyphs
            .iter()
            .find(|glyph| glyph.character == character)
    }

    /// The highest and the lowest point any character reaches, from the baseline: the first is
    /// negative. `None` when no character draws anything.
    pub fn tallest(&self) -> Option<(f32, f32)> {
        let inks = || self.glyphs.iter().filter_map(|glyph| glyph.ink);
        let top = inks().map(|ink| ink[1]).reduce(f32::min)?;
        let bottom = inks().map(|ink| ink[3]).reduce(f32::max)?;
        Some((top, bottom))
    }
}

fn escape(character: char) -> String {
    match character {
        '&' => "&amp;".to_string(),
        '<' => "&lt;".to_string(),
        '>' => "&gt;".to_string(),
        other => other.to_string(),
    }
}

/// Whether a character can be written into a font file and asked of a font: the game reads
/// text as 16-bit units, and a control character has no picture.
pub fn is_usable(character: char) -> bool {
    !character.is_control()
        && (character as u32) < 0xFFFE
        && !matches!(character, '\u{2028}' | '\u{2029}' | '\u{FEFF}')
}

fn collect_paths(group: &usvg::Group, out: &mut Vec<(Path, FillRule)>) {
    for node in group.children() {
        match node {
            usvg::Node::Group(inner) => collect_paths(inner, out),
            usvg::Node::Path(path) => {
                let Some(fill) = path.fill() else { continue };
                let rule = match fill.rule() {
                    usvg::FillRule::NonZero => FillRule::Winding,
                    usvg::FillRule::EvenOdd => FillRule::EvenOdd,
                };
                if let Some(placed) = path.data().clone().transform(path.abs_transform()) {
                    out.push((placed, rule));
                }
            }
            _ => {}
        }
    }
}

/// Left, top, right and bottom of what `paths` draw. `None` when that is nothing.
fn ink_of(paths: &[(Path, FillRule)]) -> Option<[f32; 4]> {
    paths
        .iter()
        .filter_map(|(path, _)| path.compute_tight_bounds())
        .map(|bounds| [bounds.left(), bounds.top(), bounds.right(), bounds.bottom()])
        .reduce(|a, b| {
            [
                a[0].min(b[0]),
                a[1].min(b[1]),
                a[2].max(b[2]),
                a[3].max(b[3]),
            ]
        })
        .filter(|ink| ink[2] > ink[0] && ink[3] > ink[1])
}

fn texts<'a>(group: &'a usvg::Group, out: &mut HashMap<&'a str, &'a usvg::Text>) {
    for node in group.children() {
        match node {
            usvg::Node::Group(inner) => texts(inner, out),
            usvg::Node::Text(text) => {
                out.insert(text.id(), text);
            }
            _ => {}
        }
    }
}

/// The glyphs a text was set with: the number of each in the font. 0 is the font's box for a
/// character it does not have.
fn glyph_ids(text: &usvg::Text) -> Vec<u32> {
    text.layouted()
        .iter()
        .flat_map(|span| span.positioned_glyphs.iter().map(|glyph| glyph.id.0))
        .collect()
}

/// Sets `lines`, each a text with its id, in `face` at [`EM`].
fn set(face: &ChosenFace, lines: &[(String, String)]) -> Result<usvg::Tree, AppError> {
    let mut svg = String::with_capacity(lines.len() * 64 + 256);
    let variation = face
        .variable_weight
        .map(|weight| format!(r#" font-variation-settings="'wght' {weight}""#))
        .unwrap_or_default();
    svg.push_str(&format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><g font-family="f" font-size="{EM}" fill="#fff"{variation}>"##
    ));
    for (id, text) in lines {
        svg.push_str(&format!(
            r#"<text id="{id}" x="0" y="0" xml:space="preserve">{text}</text>"#
        ));
    }
    svg.push_str("</g></svg>");
    let unreadable = |_| AppError::ParseError("the font could not be read".to_string());
    let document = roxmltree::Document::parse(&svg).map_err(unreadable)?;
    let options = usvg::Options {
        resources_dir: None,
        ..usvg::Options::default()
    };
    let resolver = OneFace(face);
    let no_images = usvg::ImageHrefResolver {
        resolve_data: Box::new(|_, _, _, _| None),
        resolve_string: Box::new(|_, _, _| None),
    };
    let resolvers = usvg::Resolvers {
        font: &resolver,
        image_href: no_images,
    };
    usvg::Tree::from_xmltree(&document, &options, &resolvers)
        .map_err(|_| AppError::ParseError("the font could not be read".to_string()))
}

fn width(text: &usvg::Text) -> f32 {
    text.bounding_box().width()
}

/// Reads `characters` of `face`: each one's outline and width, and the kerning of the pairs.
pub fn measure(face: &ChosenFace, characters: &[char]) -> Result<FontShapes, AppError> {
    let mut seen = HashSet::new();
    let asked: Vec<char> = characters
        .iter()
        .copied()
        .filter(|character| is_usable(*character) && seen.insert(*character))
        .collect();
    // Each character alone. The capitals come after them, for the height of a capital letter.
    let alone: Vec<(String, String)> = asked
        .iter()
        .enumerate()
        .map(|(index, character)| (format!("c{index}"), escape(*character)))
        .chain(
            CAPITALS
                .iter()
                .enumerate()
                .map(|(index, character)| (format!("r{index}"), character.to_string())),
        )
        .collect();
    let tree = set(face, &alone)?;
    let mut found = HashMap::new();
    texts(tree.root(), &mut found);

    let mut shapes = FontShapes::default();
    // The number of each character's glyph in the font, to tell a pair from a ligature.
    let mut glyph_of: HashMap<char, u32> = HashMap::new();
    // A text that draws nothing is not set at all: those are looked at again below.
    let mut unseen: Vec<(usize, char)> = Vec::new();
    let mut read: Vec<Option<GlyphShape>> = Vec::with_capacity(asked.len());
    for (index, character) in asked.iter().copied().enumerate() {
        let Some(text) = found.get(format!("c{index}").as_str()) else {
            unseen.push((index, character));
            read.push(None);
            continue;
        };
        let ids = glyph_ids(text);
        if ids.is_empty() || ids.contains(&0) {
            read.push(None);
            continue;
        }
        let mut paths = Vec::new();
        collect_paths(text.flattened(), &mut paths);
        let ink = ink_of(&paths);
        if let [only] = ids[..] {
            glyph_of.insert(character, only);
        }
        read.push(Some(GlyphShape {
            character,
            advance: width(text),
            paths,
            ink,
        }));
    }
    shapes.capital_height = (0..CAPITALS.len())
        .filter_map(|index| found.get(format!("r{index}").as_str()))
        .filter(|text| !glyph_ids(text).contains(&0))
        .filter_map(|text| {
            let mut paths = Vec::new();
            collect_paths(text.flattened(), &mut paths);
            ink_of(&paths)
        })
        .map(|ink| -ink[1])
        .find(|height| *height > 0.0);

    // A character that draws nothing, as a space, is set between two of one that does. Set
    // twice, it is wider by its own width, whatever the font does between it and its
    // neighbours.
    let anchor = read
        .iter()
        .flatten()
        .find(|glyph| glyph.ink.is_some())
        .map(|glyph| escape(glyph.character));
    if let (Some(anchor), false) = (anchor, unseen.is_empty()) {
        let between: Vec<(String, String)> = unseen
            .iter()
            .flat_map(|(index, character)| {
                let one = escape(*character);
                [
                    (format!("a{index}"), format!("{anchor}{one}{anchor}")),
                    (format!("b{index}"), format!("{anchor}{one}{one}{anchor}")),
                ]
            })
            .collect();
        let tree = set(face, &between)?;
        let mut found = HashMap::new();
        texts(tree.root(), &mut found);
        for (index, character) in &unseen {
            let once = found.get(format!("a{index}").as_str());
            let twice = found.get(format!("b{index}").as_str());
            let (Some(once), Some(twice)) = (once, twice) else {
                continue;
            };
            if glyph_ids(once).contains(&0) {
                continue;
            }
            read[*index] = Some(GlyphShape {
                character: *character,
                advance: (width(twice) - width(once)).max(0.0),
                paths: Vec::new(),
                ink: None,
            });
        }
    }
    for (index, glyph) in read.into_iter().enumerate() {
        match glyph {
            Some(glyph) => shapes.glyphs.push(glyph),
            None => shapes.missing.push(asked[index]),
        }
    }

    // Every pair of the keyboard's characters: it is wider or narrower than its two characters
    // by the kerning between them.
    let kerned: Vec<(char, f32, u32)> = shapes
        .glyphs
        .iter()
        .filter(|glyph| KERNED.contains(&(glyph.character as u32)))
        .filter_map(|glyph| {
            Some((
                glyph.character,
                glyph.advance,
                *glyph_of.get(&glyph.character)?,
            ))
        })
        .collect();
    if kerned.len() > 1 {
        let pairs: Vec<(String, String)> = kerned
            .iter()
            .enumerate()
            .flat_map(|(first, (a, ..))| {
                kerned.iter().enumerate().map(move |(second, (b, ..))| {
                    (
                        format!("k{first}_{second}"),
                        format!("{}{}", escape(*a), escape(*b)),
                    )
                })
            })
            .collect();
        let tree = set(face, &pairs)?;
        let mut found = HashMap::new();
        texts(tree.root(), &mut found);
        for (first, (a, a_advance, a_glyph)) in kerned.iter().enumerate() {
            for (second, (b, b_advance, b_glyph)) in kerned.iter().enumerate() {
                let Some(text) = found.get(format!("k{first}_{second}").as_str()) else {
                    continue;
                };
                // A font may draw a pair as one glyph of its own (a ligature). The font file
                // has the two apart, so such a pair is left as it is.
                if glyph_ids(text)[..] != [*a_glyph, *b_glyph] {
                    continue;
                }
                let amount = width(text) - a_advance - b_advance;
                if amount.abs() >= LEAST_KERNING {
                    shapes.kerning.push((*a, *b, amount));
                }
            }
        }
    }
    Ok(shapes)
}

/// What was read last, so a change of an effect or a size does not read the font again.
const SHAPES_KEPT: usize = 8;

type ShapesKey = (resvg::usvg::fontdb::ID, Option<u16>, Vec<char>);

type KeptShapes = Mutex<Vec<(ShapesKey, Arc<FontShapes>)>>;

fn kept_shapes() -> &'static KeptShapes {
    static KEPT: OnceLock<KeptShapes> = OnceLock::new();
    KEPT.get_or_init(|| Mutex::new(Vec::new()))
}

/// [`measure`], or what it gave the last time for the same face and characters.
pub fn measured(face: &ChosenFace, characters: &[char]) -> Result<Arc<FontShapes>, AppError> {
    let (id, weight) = face.key();
    let key: ShapesKey = (id, weight, characters.to_vec());
    {
        let mut kept = kept_shapes().lock().unwrap_or_else(|err| err.into_inner());
        if let Some(at) = kept.iter().position(|(kept_key, _)| *kept_key == key) {
            let found = kept.remove(at);
            let shapes = Arc::clone(&found.1);
            kept.push(found);
            return Ok(shapes);
        }
    }
    // Not under the lock: two fonts of a session are read at the same time.
    let shapes = Arc::new(measure(face, characters)?);
    let mut kept = kept_shapes().lock().unwrap_or_else(|err| err.into_inner());
    if kept.len() >= SHAPES_KEPT {
        kept.remove(0);
    }
    kept.push((key, Arc::clone(&shapes)));
    Ok(shapes)
}

impl GlyphShape {
    /// Draws the outline in one color with smooth edges. `scale` is pixels to a unit of the
    /// shape, and `origin` the pixel of the picture the character's origin is at.
    pub fn draw(&self, scale: f32, origin: (f32, f32), size: (u32, u32), color: Rgb) -> RgbaImage {
        let mut image = RgbaImage::new(size.0, size.1);
        let Some(mut pixmap) = Pixmap::new(size.0, size.1) else {
            return image;
        };
        let mut paint = Paint::default();
        paint.set_color_rgba8(255, 255, 255, 255);
        paint.anti_alias = true;
        let transform = Transform::from_scale(scale, scale).post_translate(origin.0, origin.1);
        for (path, rule) in &self.paths {
            pixmap.fill_path(path, &paint, *rule, transform, None);
        }
        // One color with the coverage as its alpha: nothing is lost to multiplying and
        // dividing by it.
        let [red, green, blue] = color.0;
        for (to, from) in image.pixels_mut().zip(pixmap.pixels()) {
            let alpha = from.alpha();
            if alpha > 0 {
                to.0 = [red, green, blue, alpha];
            }
        }
        image
    }
}

#[cfg(test)]
mod tests {
    use super::super::face::tests::any_font;
    use super::super::face::{choose_face, font_list};
    use super::*;
    use crate::core::image_alpha::occupied_bounds;
    use crate::core::menu_maker::text::system_fonts;

    fn face() -> Option<ChosenFace> {
        choose_face(system_fonts(), font_list(), &any_font()?)
    }

    #[test]
    fn a_font_gives_its_characters_their_widths_and_what_it_lacks() {
        let Some(face) = face() else { return };
        let asked: Vec<char> = "HAV g.\u{E000}H\u{7}".chars().collect();
        let shapes = measure(&face, &asked).expect("measured");
        let drawn: String = shapes.glyphs.iter().map(|glyph| glyph.character).collect();
        assert_eq!(
            drawn, "HAV g.",
            "each once, in the order asked, without what is lacking"
        );
        // A private-use character no text font has. The control character is not asked at all.
        assert_eq!(shapes.missing, ['\u{E000}']);
        for glyph in &shapes.glyphs {
            assert!(glyph.advance > 0.0, "{:?}", glyph.character);
            if glyph.character == ' ' {
                assert!(glyph.ink.is_none(), "a space draws nothing");
                assert!(
                    glyph.advance > 0.1 * EM && glyph.advance < EM,
                    "{}",
                    glyph.advance
                );
            } else {
                let ink = glyph.ink.expect("drawn");
                assert!(ink[0] < ink[2] && ink[1] < ink[3]);
                assert!(ink[2] - ink[0] < 1.5 * EM);
            }
        }
        // A capital stands on the baseline and is between half and all of the font size high.
        let capital = shapes.capital_height.expect("the font has an H");
        assert!((0.5 * EM..EM).contains(&capital), "{capital}");
        let h = shapes.glyph('H').and_then(|glyph| glyph.ink).expect("H");
        assert!((h[1] + capital).abs() < 1.0 && h[3].abs() < 0.02 * EM);
        let g = shapes.glyph('g').and_then(|glyph| glyph.ink).expect("g");
        assert!(g[3] > 0.1 * EM, "a g goes below the baseline");
        let (top, bottom) = shapes.tallest().expect("something is drawn");
        assert!(top <= h[1] && bottom >= g[3]);
    }

    #[test]
    fn kerning_is_the_difference_a_pair_makes() {
        let Some(face) = face() else { return };
        let asked: Vec<char> = (32u8..=126).map(char::from).collect();
        let started = std::time::Instant::now();
        let shapes = measure(&face, &asked).expect("measured");
        eprintln!(
            "{}: {} characters and {} kerning pairs read in {:?}",
            face.family,
            shapes.glyphs.len(),
            shapes.kerning.len(),
            started.elapsed()
        );
        for (first, second, amount) in &shapes.kerning {
            assert!(KERNED.contains(&(*first as u32)) && KERNED.contains(&(*second as u32)));
            assert!(amount.abs() >= LEAST_KERNING && amount.abs() < 0.5 * EM);
        }
        let mut pairs: Vec<(char, char)> =
            shapes.kerning.iter().map(|pair| (pair.0, pair.1)).collect();
        let count = pairs.len();
        pairs.sort();
        pairs.dedup();
        assert_eq!(pairs.len(), count, "each pair once");
        // A font with kerning moves a V under an A.
        if face.family == "DejaVu Sans" {
            let av = shapes
                .kerning
                .iter()
                .find(|pair| (pair.0, pair.1) == ('A', 'V'));
            assert!(av.is_some_and(|pair| pair.2 < -20.0), "{av:?}");
        }
        // Asked again, the same font is not read again.
        let first = measured(&face, &asked).expect("measured");
        let second = measured(&face, &asked).expect("measured");
        assert!(Arc::ptr_eq(&first, &second));
    }

    #[test]
    fn a_character_is_drawn_at_any_size_with_smooth_edges() {
        let Some(face) = face() else { return };
        let shapes = measure(&face, &['H']).expect("measured");
        let glyph = shapes.glyph('H').expect("H");
        let capital = shapes.capital_height.expect("capital");
        for size in [32.0f32, 128.0] {
            let scale = size / EM;
            let image = glyph.draw(
                scale,
                (2.0, size),
                (size as u32, size as u32 + 4),
                Rgb([10, 200, 30]),
            );
            let (x, y, w, h) = occupied_bounds(&image).expect("drawn");
            let ink = glyph.ink.expect("ink");
            assert!(
                (x as f32 - (2.0 + ink[0] * scale)).abs() <= 1.0,
                "left at {x}"
            );
            assert!(
                (w as f32 - (ink[2] - ink[0]) * scale).abs() <= 2.0,
                "{w} wide"
            );
            assert!((h as f32 - capital * scale).abs() <= 2.0, "{h} high");
            assert!(
                ((y + h) as f32 - size).abs() <= 1.0,
                "stands on the baseline"
            );
            assert!(image
                .pixels()
                .all(|pixel| pixel[3] == 0 || pixel.0[..3] == [10, 200, 30]));
            assert!(image.pixels().any(|pixel| pixel[3] == 255), "solid inside");
            assert!(
                image.pixels().any(|pixel| pixel[3] > 0 && pixel[3] < 255) || size > 100.0,
                "soft at the edge"
            );
        }
    }

    #[test]
    fn only_what_the_game_can_read_is_asked_of_a_font() {
        for usable in ['A', ' ', '•', 'é', 'Я', '漢', '\u{E000}'] {
            assert!(is_usable(usable), "{usable:?}");
        }
        for not_usable in [
            '\n', '\t', '\u{7f}', '\u{1}', '😀', '\u{FFFF}', '\u{FEFF}', '\u{2028}',
        ] {
            assert!(!is_usable(not_usable), "{not_usable:?}");
        }
    }
}
