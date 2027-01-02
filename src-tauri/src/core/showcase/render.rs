//! Drawing a showcase: the art of a scan, laid out for the options, at any scale.
//!
//! The pieces are made ready on several threads and put on the picture one after another, so the
//! same scan and options always give the same bytes.

use std::collections::HashMap;

use image::RgbaImage;
use rayon::prelude::*;

use super::art::{Art, MenuArt, SceneArt};
use super::draw::{backdrop, cover, gradient, outline, round_corners, rounded, stencil, Area};
use super::icons::IconArt;
use super::layout::{lay_out, Content, FontSample, Ink, Item, Layout, Rect, Text, ICON_SHARE};
use super::names::IconKind;
use super::options::{BackgroundKind, Section, ShowcaseOptions};
use super::text::{width, Line, CAP_HEIGHT};
use crate::core::errors::AppError;
use crate::core::menu_maker::raster::{draw_over, resize};

/// Pieces that are made ready at the same time.
const BATCH: usize = 96;
const PANEL_RADIUS: f32 = 20.0;
const TILE_RADIUS: f32 = 14.0;
/// A small icon is drawn smaller than the others of its type, but not below this share of them.
const LEAST_ICON_SHARE: f32 = 0.72;

/// What of the art the options show.
pub fn content(art: &Art, options: &ShowcaseOptions) -> Content {
    let sizes = |section: Section, art: &[MenuArt]| {
        if options.shows(section) {
            art.iter().map(|menu| menu.picture.size).collect()
        } else {
            Vec::new()
        }
    };
    let count = |section: Section, art: &[SceneArt]| {
        if options.shows(section) {
            art.len()
        } else {
            0
        }
    };
    Content {
        icons: if options.shows(Section::Icons) {
            art.icons
                .iter()
                .enumerate()
                .filter(|(_, icon)| options.icon_colors.glow || !icon.only_glow)
                .map(|(index, icon)| (index, icon.id.kind))
                .collect()
        } else {
            Vec::new()
        },
        buttons: sizes(Section::Buttons, &art.buttons),
        sprites: sizes(Section::Sprites, &art.sprites),
        fonts: if options.shows(Section::Fonts) {
            art.fonts
                .iter()
                .map(|font| {
                    let title = Some(options.title.as_str())
                        .filter(|title| !title.is_empty() && font.can_write(title));
                    let lines = title
                        .into_iter()
                        .chain(SAMPLE_LINES)
                        .filter_map(|text| {
                            let (width, height) = font.line(text)?.dimensions();
                            Some((text.to_string(), width as f32, height as f32))
                        })
                        .collect();
                    FontSample {
                        name: font.slot.file_name(),
                        lines,
                    }
                })
                .filter(|font| !font.lines.is_empty())
                .collect()
        } else {
            Vec::new()
        },
        backgrounds: count(Section::Backgrounds, &art.backgrounds),
        grounds: count(Section::Grounds, &art.grounds),
        has_pack_image: art.pack_image.is_some(),
    }
}

/// The letters of a font's sample, after the pack's name. The same in every language: these are
/// the letters the game's fonts have.
const SAMPLE_LINES: [&str; 3] = [
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    "abcdefghijklmnopqrstuvwxyz",
    "0123456789 !?&%",
];

pub fn layout(art: &Art, options: &ShowcaseOptions) -> Layout {
    let known = std::cell::RefCell::new(HashMap::new());
    let measure = |text: &str, bold: bool| -> f32 {
        *known
            .borrow_mut()
            .entry((text.to_string(), bold))
            .or_insert_with(|| width(text, bold))
    };
    lay_out(&content(art, options), options, &measure)
}

/// The colors of words and panels for a background.
struct Theme {
    /// Words right on the background.
    words: [u8; 3],
    panel: [u8; 3],
    panel_strength: f32,
}

const WHITE: [u8; 3] = [255; 3];
const NIGHT: [u8; 3] = [14, 16, 24];
const MUTED: f32 = 0.64;

impl Theme {
    /// The game's art is made for dark backgrounds, and its fonts are white. So the panels are
    /// dark on a light background, and a little lighter than a dark one.
    fn over(background: [f32; 3]) -> Self {
        let light =
            (0.2126 * background[0] + 0.7152 * background[1] + 0.0722 * background[2]) / 255.0;
        let (panel, panel_strength) = if light < 0.16 {
            (WHITE, 0.06)
        } else {
            (NIGHT, (0.34 + light * 0.6).min(0.9))
        };
        Self {
            words: if light < 0.56 { WHITE } else { NIGHT },
            panel,
            panel_strength,
        }
    }
}

/// True when the options ask for a background of the pack and it has none.
pub fn lacks_pack_background(art: &Art, options: &ShowcaseOptions) -> bool {
    options.background.kind == BackgroundKind::Pack && art.backgrounds.is_empty()
}

fn background(art: &Art, options: &ShowcaseOptions, width: u32, height: u32) -> (RgbaImage, Theme) {
    let own = &options.background;
    if own.kind == BackgroundKind::Pack {
        if let Some(scene) = art.backgrounds.first() {
            let image = backdrop(&scene.picture.image, width, height);
            return (image, Theme::over([0.0; 3]).on_picture());
        }
    }
    let (top, bottom) = match own.kind {
        BackgroundKind::Solid => (own.color, own.color),
        _ => (own.color, own.color_to),
    };
    let middle = |channel: usize| f32::midpoint(top.0[channel].into(), bottom.0[channel].into());
    (
        gradient(width, height, top, bottom),
        Theme::over([middle(0), middle(1), middle(2)]),
    )
}

impl Theme {
    /// Over a picture, panels are dark enough to calm it.
    fn on_picture(self) -> Self {
        Self {
            panel: NIGHT,
            panel_strength: 0.5,
            ..self
        }
    }
}

/// A piece made ready: its pixels and where its corner is.
type Ready = (RgbaImage, i64, i64);

/// Draws `layout`, which was made from the same art and options, `scale` times as large.
pub fn render(
    art: &Art,
    options: &ShowcaseOptions,
    layout: &Layout,
    scale: f32,
) -> Result<RgbaImage, AppError> {
    let (width, height) = pixels(layout, scale);
    let (mut image, theme) = background(art, options, width, height);

    for item in &layout.items {
        if let Item::Panel(at) = item {
            let area = scaled(at, scale);
            let radius = PANEL_RADIUS * scale;
            rounded(&mut image, &area, radius, theme.panel, theme.panel_strength);
            outline(
                &mut image,
                &area,
                radius,
                (1.5 * scale).max(1.0),
                WHITE,
                0.09,
            );
        }
    }
    let typical = typical_sides(&art.icons);
    for batch in layout.items.chunks(BATCH) {
        let ready: Vec<Option<Ready>> = batch
            .par_iter()
            .map(|item| ready(art, options, &typical, item, scale))
            .collect();
        for (item, ready) in batch.iter().zip(ready) {
            if let Some((piece, x, y)) = ready {
                draw_over(&mut image, &piece, x, y);
            }
            match item {
                Item::Text(text) => write(&mut image, &theme, text, scale)?,
                Item::More { at, count } => more(&mut image, at, *count, scale)?,
                _ => {}
            }
        }
    }
    Ok(image)
}

/// The size of the picture in pixels.
pub fn pixels(layout: &Layout, scale: f32) -> (u32, u32) {
    let side = |length: f32| ((length * scale).round() as u32).max(1);
    (side(layout.width), side(layout.height))
}

fn scaled(at: &Rect, scale: f32) -> Area {
    Area {
        x: at.x * scale,
        y: at.y * scale,
        w: at.w * scale,
        h: at.h * scale,
    }
}

/// For each type, how large most of its icons are.
fn typical_sides(icons: &[IconArt]) -> HashMap<IconKind, f32> {
    let mut sides: HashMap<IconKind, Vec<f32>> = HashMap::new();
    for icon in icons {
        sides.entry(icon.id.kind).or_default().push(icon.side);
    }
    sides
        .into_iter()
        .map(|(kind, mut sides)| {
            sides.sort_by(f32::total_cmp);
            (kind, sides[(sides.len() - 1) * 3 / 4])
        })
        .collect()
}

/// `image` as large as it fits a box of `w` x `h` in the middle of `area`.
fn centered(image: &RgbaImage, area: &Area, w: f32, h: f32) -> Ready {
    let (own_w, own_h) = (image.width() as f32, image.height() as f32);
    let factor = (w / own_w).min(h / own_h);
    let side = |length: f32| ((length * factor).round() as u32).max(1);
    let (w, h) = (side(own_w), side(own_h));
    let x = (area.x + (area.w - w as f32) / 2.0).round() as i64;
    let y = (area.y + (area.h - h as f32) / 2.0).round() as i64;
    (resize(image, w, h), x, y)
}

fn ready(
    art: &Art,
    options: &ShowcaseOptions,
    typical: &HashMap<IconKind, f32>,
    item: &Item,
    scale: f32,
) -> Option<Ready> {
    match item {
        Item::Icon { cell, index } => {
            let icon = art.icons.get(*index)?;
            let usual = typical.get(&icon.id.kind).copied().unwrap_or(icon.side);
            let share = (icon.side / usual.max(1.0)).clamp(LEAST_ICON_SHARE, 1.0);
            let area = scaled(cell, scale);
            let side = area.w * ICON_SHARE * share;
            let image = super::compare::trimmed(&icon.drawn(&options.icon_colors))?;
            Some(centered(&image, &area, side, side))
        }
        Item::Menu { at, section, index } => {
            let list = match section {
                Section::Buttons => &art.buttons,
                _ => &art.sprites,
            };
            let area = scaled(at, scale);
            Some(centered(
                &list.get(*index)?.picture.image,
                &area,
                area.w,
                area.h,
            ))
        }
        Item::Scene { at, section, index } => {
            let list = match section {
                Section::Backgrounds => &art.backgrounds,
                _ => &art.grounds,
            };
            Some(tile(
                &list.get(*index)?.picture.image,
                at,
                TILE_RADIUS,
                scale,
            ))
        }
        Item::PackImage(at) => Some(tile(art.pack_image.as_ref()?, at, at.w * 0.16, scale)),
        Item::FontLine { at, font, text } => {
            let area = scaled(at, scale);
            let line = art.fonts.get(*font)?.line(text)?;
            Some(centered(&line, &area, area.w, area.h))
        }
        Item::Panel(_) | Item::Text(_) | Item::More { .. } => None,
    }
}

/// A picture that fills its box, with round corners.
fn tile(image: &RgbaImage, at: &Rect, radius: f32, scale: f32) -> Ready {
    let area = scaled(at, scale);
    let (x, y) = (area.x.round(), area.y.round());
    let mut image = cover(
        image,
        (area.x + area.w).round() as u32 - x as u32,
        (area.y + area.h).round() as u32 - y as u32,
    );
    round_corners(&mut image, radius * scale);
    (image, x as i64, y as i64)
}

fn write(image: &mut RgbaImage, theme: &Theme, text: &Text, scale: f32) -> Result<(), AppError> {
    let Some(line) = Line::new(&text.text, text.bold) else {
        return Ok(());
    };
    let (mask, left, top) = line.draw(text.size * scale)?;
    let at = (
        (text.x * scale).round() as i64 + left,
        (text.baseline * scale).round() as i64 + top,
    );
    let color = if text.on_panel { WHITE } else { theme.words };
    let strength = match text.ink {
        Ink::Strong => 1.0,
        Ink::Muted => MUTED,
    };
    stencil(image, &mask, at, color, strength);
    Ok(())
}

/// The tile that says how many pieces there was no room for.
fn more(image: &mut RgbaImage, at: &Rect, count: usize, scale: f32) -> Result<(), AppError> {
    let area = scaled(at, scale);
    rounded(image, &area, TILE_RADIUS * scale, WHITE, 0.1);
    let text = format!("+{count}");
    let Some(line) = Line::new(&text, true) else {
        return Ok(());
    };
    let size = (at.h * 0.36).min(at.w * 0.74 / line.width(1.0)).min(44.0);
    let (mask, left, top) = line.draw(size * scale)?;
    let x = area.x + (area.w - line.width(size * scale)) / 2.0;
    let baseline = area.y + (area.h + size * scale * CAP_HEIGHT) / 2.0;
    let at = (x.round() as i64 + left, baseline.round() as i64 + top);
    stencil(image, &mask, at, WHITE, 0.92);
    Ok(())
}
