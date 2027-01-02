//! Labels: words on a button, set in any font installed on the computer.
//!
//! The fonts come from the system (`fontdb`) and the letters are laid out and drawn by the same
//! `usvg`/`resvg` that draws the symbols, so a preview and a generated pack agree. A label is
//! measured by what it draws, stroke included, and scaled to fill the template's label box
//! without changing its proportions.

use std::collections::{BTreeMap, HashSet};
use std::sync::{Arc, OnceLock};

use image::{GrayImage, Luma, RgbaImage};
use resvg::tiny_skia::Transform;
use resvg::usvg::fontdb::{self, Database};
use resvg::usvg::FontdbResolver;
use serde::Serialize;

use super::raster::{BoxF, Layer};
use super::settings::{LabelShadow, LabelStroke, MAX_LABEL_LINES};
use super::svg::{SvgImage, SYMBOL_LIMITS};
use super::template::{AlignX, AlignY};
use super::Rgb;
use crate::core::errors::AppError;

/// The font size a label is laid out at before it is scaled to its box.
const LAYOUT_SIZE: f32 = 100.0;
/// From one line's baseline to the next, as a share of the font size.
const LINE_HEIGHT: f32 = 1.08;

/// The fonts a label is set in when no layer names one, or the named one is not installed: the
/// first of these that is. Pusab is the game's own font, for a user who has installed it.
const DEFAULT_FAMILIES: [&str; 10] = [
    "Pusab",
    "Arial",
    "Helvetica Neue",
    "Helvetica",
    "Segoe UI",
    "DejaVu Sans",
    "Liberation Sans",
    "Noto Sans",
    "Roboto",
    "Open Sans",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontStyle {
    /// 100 to 900.
    pub weight: u16,
    pub italic: bool,
}

/// A font family installed on the computer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFamily {
    pub name: String,
    pub styles: Vec<FontStyle>,
    pub monospaced: bool,
}

/// The installed fonts.
pub struct Fonts {
    /// The fonts themselves. Font Maker picks one face out of them.
    database: Arc<Database>,
    resolver: FontdbResolver,
    families: Vec<FontFamily>,
    /// Every name a face answers to, in lowercase.
    names: HashSet<String>,
    default_family: Option<String>,
}

impl Fonts {
    pub fn from_database(database: Database) -> Self {
        let mut by_name: BTreeMap<String, FontFamily> = BTreeMap::new();
        let mut names = HashSet::new();
        for face in database.faces() {
            for (name, _) in &face.families {
                names.insert(name.to_lowercase());
            }
            let Some(name) = face
                .families
                .iter()
                .find(|(_, language)| *language == fontdb::Language::English_UnitedStates)
                .or_else(|| face.families.first())
                .map(|(name, _)| name.clone())
            else {
                continue;
            };
            let family = by_name.entry(name.clone()).or_insert_with(|| FontFamily {
                name,
                styles: Vec::new(),
                monospaced: face.monospaced,
            });
            let style = FontStyle {
                weight: face.weight.0,
                italic: face.style != fontdb::Style::Normal,
            };
            if !family.styles.contains(&style) {
                family.styles.push(style);
            }
        }
        let mut families: Vec<FontFamily> = by_name.into_values().collect();
        for family in &mut families {
            family
                .styles
                .sort_by_key(|style| (style.weight, style.italic));
        }
        families.sort_by_key(|family| family.name.to_lowercase());
        let default_family = DEFAULT_FAMILIES
            .iter()
            .find(|name| names.contains(&name.to_lowercase()))
            .map(|name| name.to_string())
            .or_else(|| families.first().map(|family| family.name.clone()));
        let database = Arc::new(database);
        let shared = Arc::clone(&database);
        Self {
            database,
            resolver: FontdbResolver::new(move || shared),
            families,
            names,
            default_family,
        }
    }

    /// The families, by name.
    pub fn families(&self) -> &[FontFamily] {
        &self.families
    }

    /// Every face of every font, as `fontdb` read them.
    pub fn database(&self) -> &Database {
        &self.database
    }

    /// Picks the fonts for an SVG's text. Showcase sets its words with it.
    pub(crate) fn resolver(&self) -> &FontdbResolver {
        &self.resolver
    }

    pub fn is_installed(&self, family: &str) -> bool {
        self.names.contains(&family.to_lowercase())
    }

    /// The family a label is set in when none is chosen. `None` when no font is installed.
    pub fn default_family(&self) -> Option<&str> {
        self.default_family.as_deref()
    }
}

/// The fonts installed on this computer, read once.
pub fn system_fonts() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(|| {
        let mut database = Database::new();
        database.load_system_fonts();
        Fonts::from_database(database)
    })
}

/// A label to draw.
#[derive(Debug, Clone, PartialEq)]
pub struct LabelStyle<'a> {
    /// The words, with `\n` between lines.
    pub text: &'a str,
    /// The font family asked for. `None`: the default.
    pub family: Option<&'a str>,
    pub weight: u16,
    pub italic: bool,
    pub color: Rgb,
    pub stroke: Option<LabelStroke>,
    pub shadow: Option<LabelShadow>,
}

pub struct DrawnLabel {
    /// The shadow, when there is one, then the letters.
    pub layers: Vec<Layer>,
    /// The family the label was set in.
    pub family: String,
    /// The family that was asked for and is not installed.
    pub not_installed: Option<String>,
}

fn escape_xml(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for character in text.chars() {
        match character {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            other if other.is_control() => out.push(' '),
            other => out.push(other),
        }
    }
    out
}

/// A family name as a CSS `font-family` value: quoted, so a name with a comma or a space is one
/// name.
fn css_family(name: &str) -> String {
    let plain: String = name
        .chars()
        .filter(|character| !matches!(character, '\'' | '"' | '\\') && !character.is_control())
        .collect();
    format!("'{plain}'")
}

/// The label as an SVG at the layout size, with its first baseline at y = 0 and its lines
/// centered on x = 0. `paint` is the color of the letters, or of everything for a shadow.
fn label_svg(style: &LabelStyle, family: &str, paint: Rgb, as_shadow: bool) -> String {
    let stroke = style.stroke.filter(|stroke| stroke.width > 0.0);
    let stroke_attributes = stroke.map_or_else(String::new, |stroke| {
        let color = if as_shadow { paint } else { stroke.color };
        format!(
            r#" stroke="{}" stroke-width="{}" stroke-linejoin="round" paint-order="stroke""#,
            color.to_hex(),
            // The line is centered on the outline, so half of it shows outside the letter.
            stroke.width * LAYOUT_SIZE * 2.0
        )
    });
    let mut lines = String::new();
    for (index, line) in style.text.split('\n').take(MAX_LABEL_LINES).enumerate() {
        lines.push_str(&format!(
            r#"<text x="0" y="{}" text-anchor="middle">{}</text>"#,
            index as f32 * LAYOUT_SIZE * LINE_HEIGHT,
            escape_xml(line.trim())
        ));
    }
    format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><g font-family="{}" font-size="{LAYOUT_SIZE}" font-weight="{}" font-style="{}" fill="{}"{stroke_attributes}>{lines}</g></svg>"#,
        escape_xml(&css_family(family)),
        style.weight.clamp(100, 900),
        if style.italic { "italic" } else { "normal" },
        paint.to_hex(),
    )
}

/// Blurs a one-color picture by its alpha, so no dark fringe comes from its clear pixels.
fn blur_shape(image: &RgbaImage, color: Rgb, sigma: f32) -> RgbaImage {
    let mut alpha = GrayImage::new(image.width(), image.height());
    for (to, from) in alpha.pixels_mut().zip(image.pixels()) {
        *to = Luma([from[3]]);
    }
    let alpha = if sigma > 0.05 {
        image::imageops::blur(&alpha, sigma)
    } else {
        alpha
    };
    let mut out = RgbaImage::new(image.width(), image.height());
    for (to, from) in out.pixels_mut().zip(alpha.pixels()) {
        if from[0] > 0 {
            to.0 = [color.0[0], color.0[1], color.0[2], from[0]];
        }
    }
    out
}

/// Draws a label so that it fills `area` without changing its proportions. `None` when there is
/// nothing to draw: no words, no font, or no room.
pub fn draw_label(
    fonts: &Fonts,
    style: &LabelStyle,
    area: BoxF,
    align: (AlignX, AlignY),
) -> Result<Option<DrawnLabel>, AppError> {
    if style.text.trim().is_empty() || area.w < 1.0 || area.h < 1.0 {
        return Ok(None);
    }
    let asked = style.family.map(str::trim).filter(|name| !name.is_empty());
    let installed = asked.filter(|name| fonts.is_installed(name));
    let Some(family) = installed.or(fonts.default_family()) else {
        return Ok(None);
    };
    let not_installed = match (asked, installed) {
        (Some(asked), None) => Some(asked.to_string()),
        _ => None,
    };

    let parse = |paint: Rgb, as_shadow: bool| {
        SvgImage::parse_with_fonts(
            &label_svg(style, family, paint, as_shadow),
            SYMBOL_LIMITS,
            &fonts.resolver,
        )
    };
    let letters = parse(style.color, false)?;
    let Some(bounds) = letters.drawn_bounds() else {
        return Ok(None);
    };
    if bounds.width <= 0.0 || bounds.height <= 0.0 {
        return Ok(None);
    }
    let scale = (area.w / bounds.width).min(area.h / bounds.height);
    let (width, height) = (bounds.width * scale, bounds.height * scale);
    let left = match align.0 {
        AlignX::Left => area.x,
        AlignX::Center => area.x + (area.w - width) / 2.0,
        AlignX::Right => area.x + area.w - width,
    };
    let top = match align.1 {
        AlignY::Top => area.y,
        AlignY::Middle => area.y + (area.h - height) / 2.0,
        AlignY::Bottom => area.y + area.h - height,
    };
    // One clear pixel around the letters, and their place kept to a fraction of a pixel.
    let (layer_x, layer_y) = (left.floor() as i32 - 1, top.floor() as i32 - 1);
    let layer_w = (left + width).ceil() as i32 - layer_x + 1;
    let layer_h = (top + height).ceil() as i32 - layer_y + 1;
    let transform = Transform::from_scale(scale, scale).post_translate(
        left - layer_x as f32 - bounds.x * scale,
        top - layer_y as f32 - bounds.y * scale,
    );
    let image = letters.render(layer_w as u32, layer_h as u32, transform)?;

    let mut layers = Vec::new();
    if let Some(shadow) = style.shadow.filter(|shadow| shadow.opacity > 0.0) {
        // Sizes of a shadow are shares of the letter height.
        let letter = LAYOUT_SIZE * scale;
        let sigma = shadow.blur * letter;
        let margin = (sigma * 3.0).ceil() as u32 + 1;
        let shape = parse(shadow.color, true)?.render(
            layer_w as u32 + 2 * margin,
            layer_h as u32 + 2 * margin,
            transform.post_translate(margin as f32, margin as f32),
        )?;
        let mut soft = blur_shape(&shape, shadow.color, sigma);
        super::raster::fade(&mut soft, shadow.opacity);
        layers.push(Layer {
            image: soft,
            x: layer_x - margin as i32 + (shadow.offset[0] * letter).round() as i32,
            y: layer_y - margin as i32 + (shadow.offset[1] * letter).round() as i32,
        });
    }
    layers.push(Layer {
        image,
        x: layer_x,
        y: layer_y,
    });
    Ok(Some(DrawnLabel {
        layers,
        family: family.to_string(),
        not_installed,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::menu_maker::raster::{flatten, visible_bounds};

    fn plain(text: &str) -> LabelStyle<'_> {
        LabelStyle {
            text,
            family: None,
            weight: 700,
            italic: false,
            color: Rgb::WHITE,
            stroke: None,
            shadow: None,
        }
    }

    const AREA: BoxF = BoxF {
        x: 20.0,
        y: 30.0,
        w: 160.0,
        h: 40.0,
    };
    const CENTER: (AlignX, AlignY) = (AlignX::Center, AlignY::Middle);

    /// The label on a 200 x 100 canvas, and the box around what it draws.
    fn drawn(
        style: &LabelStyle,
        area: BoxF,
        align: (AlignX, AlignY),
    ) -> (RgbaImage, (u32, u32, u32, u32)) {
        let label = draw_label(system_fonts(), style, area, align)
            .expect("draw")
            .expect("a label");
        let (image, padding) = flatten((200, 100), &label.layers);
        assert_eq!(padding, Default::default(), "the label stays on the canvas");
        let bounds = visible_bounds(&image).expect("something drawn");
        (image, bounds)
    }

    fn fonts_or_skip() -> bool {
        let found = system_fonts().default_family().is_some();
        if !found {
            eprintln!(
                "no font is installed on this computer: the label tests have nothing to draw"
            );
        }
        found
    }

    #[test]
    fn the_installed_fonts_are_listed_by_family() {
        let fonts = system_fonts();
        if !fonts_or_skip() {
            assert!(fonts.families().is_empty());
            return;
        }
        let families = fonts.families();
        assert!(!families.is_empty());
        let names: Vec<String> = families
            .iter()
            .map(|family| family.name.to_lowercase())
            .collect();
        let mut sorted = names.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(names, sorted, "sorted by name, each family once");
        for family in families {
            assert!(!family.styles.is_empty(), "{}", family.name);
            assert!(fonts.is_installed(&family.name), "{}", family.name);
            assert!(
                fonts.is_installed(&family.name.to_uppercase()),
                "{}",
                family.name
            );
        }
        assert!(fonts.is_installed(fonts.default_family().expect("default")));
        assert!(!fonts.is_installed("No Such Font 12345"));
    }

    #[test]
    fn a_label_fills_its_box_without_leaving_it() {
        if !fonts_or_skip() {
            return;
        }
        for text in [
            "Play",
            "A",
            "Free Levels",
            "WWWWWWWWWWWWWWWWWWWW",
            "ij.",
            "Ünïcödé",
        ] {
            let (_, (x, y, w, h)) = drawn(&plain(text), AREA, CENTER);
            let (right, bottom) = (x + w, y + h);
            assert!(
                x >= 19 && y >= 29 && right <= 181 && bottom <= 71,
                "{text}: {x},{y} {w}x{h}"
            );
            // It touches the box on one axis: as large as it can be.
            assert!(w >= 157 || h >= 37, "{text}: {w}x{h}");
            // And sits in the middle on the other.
            let (cx, cy) = (x as f32 + w as f32 / 2.0, y as f32 + h as f32 / 2.0);
            assert!(
                (cx - 100.0).abs() <= 1.5 && (cy - 50.0).abs() <= 1.5,
                "{text}: {cx},{cy}"
            );
        }
    }

    #[test]
    fn a_label_is_drawn_in_its_color_and_aligned_as_asked() {
        if !fonts_or_skip() {
            return;
        }
        let mut style = plain("Go");
        style.color = Rgb([255, 204, 0]);
        let (image, _) = drawn(&style, AREA, CENTER);
        let solid: Vec<_> = image.pixels().filter(|pixel| pixel[3] == 255).collect();
        assert!(!solid.is_empty());
        assert!(solid.iter().all(|pixel| pixel.0 == [255, 204, 0, 255]));

        // A short word in a wide box: its height fills the box, and it goes where it is told.
        let (_, (left_x, _, w, _)) = drawn(&style, AREA, (AlignX::Left, AlignY::Middle));
        let (_, (right_x, _, _, _)) = drawn(&style, AREA, (AlignX::Right, AlignY::Middle));
        assert!(left_x <= 21, "{left_x}");
        assert!(right_x + w >= 179, "{}", right_x + w);
        // A wide word in a high box goes to the top or the bottom.
        let high = BoxF {
            x: 20.0,
            y: 10.0,
            w: 160.0,
            h: 80.0,
        };
        let wide = plain("Wide words here");
        let (_, (_, top_y, _, h)) = drawn(&wide, high, (AlignX::Center, AlignY::Top));
        let (_, (_, bottom_y, _, _)) = drawn(&wide, high, (AlignX::Center, AlignY::Bottom));
        assert!(top_y <= 11, "{top_y}");
        assert!(bottom_y + h >= 89, "{}", bottom_y + h);
    }

    #[test]
    fn lines_are_stacked_and_a_stroke_and_a_shadow_are_drawn_around_the_letters() {
        if !fonts_or_skip() {
            return;
        }
        let square = BoxF {
            x: 60.0,
            y: 10.0,
            w: 80.0,
            h: 80.0,
        };
        let (_, (_, _, one_w, one_h)) = drawn(&plain("Free"), square, CENTER);
        let (_, (_, _, two_w, two_h)) = drawn(&plain("Free\nLevels"), square, CENTER);
        assert!(
            one_w as f32 / one_h as f32 > two_w as f32 / two_h as f32 * 1.3,
            "two lines are less wide for their height"
        );

        let mut outlined = plain("Go");
        outlined.stroke = Some(LabelStroke {
            color: Rgb::BLACK,
            width: 0.08,
        });
        let (image, (x, y, w, h)) = drawn(&outlined, AREA, CENTER);
        assert!(
            x >= 19 && y >= 29 && x + w <= 181 && y + h <= 71,
            "the stroke is inside the box too"
        );
        let black = image
            .pixels()
            .filter(|pixel| pixel.0 == [0, 0, 0, 255])
            .count();
        let white = image
            .pixels()
            .filter(|pixel| pixel.0 == [255, 255, 255, 255])
            .count();
        assert!(
            black > 50 && white > 50,
            "{black} black and {white} white pixels"
        );

        let mut shadowed = plain("Go");
        shadowed.shadow = Some(LabelShadow {
            color: Rgb([255, 0, 0]),
            opacity: 0.5,
            offset: [0.0, 0.2],
            blur: 0.0,
        });
        let label = draw_label(system_fonts(), &shadowed, AREA, CENTER)
            .expect("draw")
            .expect("label");
        assert_eq!(label.layers.len(), 2);
        let (shadow, letters) = (&label.layers[0], &label.layers[1]);
        let shadow_box = visible_bounds(&shadow.image).expect("shadow");
        let letters_box = visible_bounds(&letters.image).expect("letters");
        assert_eq!(
            (shadow_box.2, shadow_box.3),
            (letters_box.2, letters_box.3),
            "the same shape"
        );
        assert_eq!(
            shadow.x + shadow_box.0 as i32,
            letters.x + letters_box.0 as i32,
            "straight below"
        );
        assert!(shadow.y + shadow_box.1 as i32 > letters.y + letters_box.1 as i32);
        assert!(shadow
            .image
            .pixels()
            .all(|pixel| pixel[3] == 0 || (pixel[0], pixel[1], pixel[2]) == (255, 0, 0)));
        assert!(shadow.image.pixels().all(|pixel| pixel[3] <= 128));

        // A soft shadow is wider than a hard one.
        shadowed.shadow = Some(LabelShadow {
            color: Rgb::BLACK,
            opacity: 1.0,
            offset: [0.0, 0.0],
            blur: 0.1,
        });
        let soft = draw_label(system_fonts(), &shadowed, AREA, CENTER)
            .expect("draw")
            .expect("label");
        let soft_box = visible_bounds(&soft.layers[0].image).expect("shadow");
        assert!(soft_box.2 > letters_box.2 && soft_box.3 > letters_box.3);
    }

    #[test]
    fn a_font_that_is_not_installed_is_replaced_and_named() {
        if !fonts_or_skip() {
            return;
        }
        let fonts = system_fonts();
        let default = fonts.default_family().expect("default").to_string();
        let mut style = plain("Play");
        style.family = Some("No Such Font 12345");
        let label = draw_label(fonts, &style, AREA, CENTER)
            .expect("draw")
            .expect("label");
        assert_eq!(label.family, default);
        assert_eq!(label.not_installed.as_deref(), Some("No Such Font 12345"));

        // Every installed family can be asked for by name, in any case.
        let family = fonts.families().last().expect("family").name.clone();
        let upper = family.to_uppercase();
        style.family = Some(&upper);
        let label = draw_label(fonts, &style, AREA, CENTER).expect("draw");
        if let Some(label) = label {
            assert_eq!(label.not_installed, None);
            assert_eq!(label.family, upper);
        }
        style.family = Some("  ");
        let label = draw_label(fonts, &style, AREA, CENTER)
            .expect("draw")
            .expect("label");
        assert_eq!((label.family, label.not_installed), (default, None));
    }

    #[test]
    fn two_installed_fonts_draw_the_same_word_differently() {
        if !fonts_or_skip() {
            return;
        }
        let fonts = system_fonts();
        let pictures: Vec<RgbaImage> = fonts
            .families()
            .iter()
            .filter(|family| !family.monospaced)
            .take(40)
            .filter_map(|family| {
                let mut style = plain("Quartz gym");
                style.family = Some(&family.name);
                let label = draw_label(fonts, &style, AREA, CENTER).ok()??;
                Some(flatten((200, 100), &label.layers).0)
            })
            .collect();
        if pictures.len() < 2 {
            eprintln!("fewer than two usable fonts are installed");
            return;
        }
        assert!(
            pictures.iter().any(|picture| *picture != pictures[0]),
            "the font name is used"
        );
    }

    #[test]
    fn nothing_is_drawn_without_words_room_or_fonts() {
        let fonts = system_fonts();
        for text in ["", "   ", "\n"] {
            assert!(
                draw_label(fonts, &plain(text), AREA, CENTER)
                    .expect("draw")
                    .is_none(),
                "{text:?}"
            );
        }
        let no_room = BoxF {
            x: 0.0,
            y: 0.0,
            w: 0.5,
            h: 10.0,
        };
        assert!(draw_label(fonts, &plain("Play"), no_room, CENTER)
            .expect("draw")
            .is_none());

        let none = Fonts::from_database(Database::new());
        assert!(none.families().is_empty() && none.default_family().is_none());
        assert!(draw_label(&none, &plain("Play"), AREA, CENTER)
            .expect("draw")
            .is_none());
    }

    #[test]
    fn words_cannot_add_markup_to_the_label() {
        assert_eq!(
            escape_xml(r#"<a href="x">&'</a>"#),
            "&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;"
        );
        assert_eq!(css_family(r#"Evil', serif; "x\"#), "'Evil, serif; x'");
        if !fonts_or_skip() {
            return;
        }
        // Markup in the words is drawn as letters, and a link in it is never followed.
        let text = r#"</text><image href="/etc/hostname" width="500" height="500"/><text>"#;
        let label = draw_label(system_fonts(), &plain(text), AREA, CENTER).expect("draw");
        assert!(label.is_some());
        let mut style = plain("Play");
        style.family = Some(r#"x" font-size="9999"#);
        assert!(draw_label(system_fonts(), &style, AREA, CENTER)
            .expect("draw")
            .is_some());
    }
}
