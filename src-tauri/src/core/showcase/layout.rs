//! Where everything goes, for each preset. Only numbers: nothing here draws or reads a file.
//!
//! Lengths are in units: one is a pixel of a picture at its plain size. The renderer multiplies
//! them, so a preview, an exported file and one at twice the size are laid out alike.

use super::names::IconKind;
use super::options::{Preset, Section, ShowcaseOptions};
use super::text::CAP_HEIGHT;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Rect {
    pub const fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }

    pub fn right(self) -> f32 {
        self.x + self.w
    }

    pub fn bottom(self) -> f32 {
        self.y + self.h
    }

    fn inset(self, by: f32) -> Self {
        Self::new(
            self.x + by,
            self.y + by,
            (self.w - 2.0 * by).max(0.0),
            (self.h - 2.0 * by).max(0.0),
        )
    }

    /// The box of this size in the middle of this one.
    fn middle(self, w: f32, h: f32) -> Self {
        Self::new(
            self.x + (self.w - w) / 2.0,
            self.y + (self.h - h) / 2.0,
            w,
            h,
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ink {
    Strong,
    Muted,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Text {
    pub text: String,
    pub x: f32,
    pub baseline: f32,
    pub size: f32,
    pub bold: bool,
    pub ink: Ink,
    /// On a panel, and not right on the background.
    pub on_panel: bool,
}

/// One thing to draw. An index is the place of a piece in the list of its section.
#[derive(Debug, Clone, PartialEq)]
pub enum Item {
    Panel(Rect),
    Text(Text),
    PackImage(Rect),
    /// An icon in its cell. It is drawn as large as fits, in the middle.
    Icon {
        cell: Rect,
        index: usize,
    },
    /// A menu button or sprite, exactly this large.
    Menu {
        at: Rect,
        section: Section,
        index: usize,
    },
    /// A background or ground that fills the box, with round corners.
    Scene {
        at: Rect,
        section: Section,
        index: usize,
    },
    /// A line in one of the pack's fonts, exactly this large.
    FontLine {
        at: Rect,
        font: usize,
        text: String,
    },
    /// How many more there are than the picture has room for.
    More {
        at: Rect,
        count: usize,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Layout {
    pub width: f32,
    pub height: f32,
    pub items: Vec<Item>,
}

/// A font and the lines of its sample: each with its size in the font's own pixels.
#[derive(Debug, Clone, PartialEq)]
pub struct FontSample {
    pub name: &'static str,
    pub lines: Vec<(String, f32, f32)>,
}

/// What there is to lay out, without what is switched off.
#[derive(Debug, Clone, Default)]
pub struct Content {
    /// The place of each icon in the scan and its type, in order.
    pub icons: Vec<(usize, IconKind)>,
    /// How large each is in the game.
    pub buttons: Vec<(f32, f32)>,
    pub sprites: Vec<(f32, f32)>,
    pub fonts: Vec<FontSample>,
    /// How many there are.
    pub backgrounds: usize,
    pub grounds: usize,
    pub has_pack_image: bool,
}

impl Content {
    fn count(&self, section: Section) -> usize {
        match section {
            Section::Icons => self.icons.len(),
            Section::Buttons => self.buttons.len(),
            Section::Sprites => self.sprites.len(),
            Section::Fonts => self.fonts.len(),
            Section::Backgrounds => self.backgrounds,
            Section::Grounds => self.grounds,
        }
    }

    fn sizes(&self, section: Section) -> &[(f32, f32)] {
        match section {
            Section::Buttons => &self.buttons,
            _ => &self.sprites,
        }
    }
}

/// How wide a text is at size 1, in bold or not.
pub type Measure<'a> = &'a dyn Fn(&str, bool) -> f32;

const GAP: f32 = 24.0;
const HEADING: f32 = 22.0;
/// The share of its cell an icon fills.
pub const ICON_SHARE: f32 = 0.84;

/// How a preset lays out its panels.
struct Style {
    width: f32,
    /// `None`: as high as the content needs.
    height: Option<f32>,
    margin: f32,
    /// Inside a panel.
    pad: f32,
    /// A heading and the space under it.
    heading: f32,
    title: f32,
    byline: f32,
    /// The smallest and the largest cell of an icon.
    icon: (f32, f32),
    /// The same for the height of a row of menu sprites.
    row: (f32, f32),
}

fn style(preset: Preset) -> Style {
    match preset {
        Preset::FullSheet => Style {
            width: 1920.0,
            height: None,
            margin: 64.0,
            pad: 24.0,
            heading: 40.0,
            title: 72.0,
            byline: 30.0,
            icon: (64.0, 128.0),
            row: (64.0, 112.0),
        },
        Preset::Thumbnail => Style {
            width: 1280.0,
            height: Some(720.0),
            margin: 40.0,
            pad: 18.0,
            heading: 34.0,
            title: 64.0,
            byline: 28.0,
            icon: (92.0, 176.0),
            row: (76.0, 150.0),
        },
        Preset::Square => Style {
            width: 1080.0,
            height: Some(1080.0),
            margin: 48.0,
            pad: 22.0,
            heading: 38.0,
            title: 60.0,
            byline: 28.0,
            icon: (84.0, 176.0),
            row: (68.0, 140.0),
        },
        Preset::Tall => Style {
            width: 1080.0,
            height: Some(1920.0),
            margin: 48.0,
            pad: 24.0,
            heading: 40.0,
            title: 72.0,
            byline: 32.0,
            icon: (92.0, 176.0),
            row: (80.0, 150.0),
        },
    }
}

/// Lays out `content` for the chosen preset.
pub fn lay_out(content: &Content, options: &ShowcaseOptions, measure: Measure) -> Layout {
    let style = style(options.preset);
    let mut page = Page {
        content,
        options,
        measure,
        pad: style.pad,
        heading: style.heading,
        icon: style.icon,
        row: style.row,
        items: Vec::new(),
    };
    let height = match (options.preset, style.height) {
        (Preset::Thumbnail, Some(height)) => {
            page.thumbnail(&style, height);
            height
        }
        (_, Some(height)) => {
            page.poster(&style, height);
            height
        }
        (_, None) => page.full_sheet(&style),
    };
    Layout {
        width: style.width,
        height,
        items: page.items,
    }
}

struct Page<'a> {
    content: &'a Content,
    options: &'a ShowcaseOptions,
    measure: Measure<'a>,
    pad: f32,
    heading: f32,
    icon: (f32, f32),
    row: (f32, f32),
    items: Vec<Item>,
}

/// One or two sections next to each other.
struct Row {
    sections: Vec<Section>,
    /// The share of the height it gets when there is not enough for all.
    weight: f32,
}

impl Page<'_> {
    fn has(&self, section: Section) -> bool {
        self.content.count(section) > 0
    }

    // Presets -----------------------------------------------------------------------------------

    /// As high as the pack needs: every section over the whole width, one under another.
    fn full_sheet(&mut self, style: &Style) -> f32 {
        let inner = style.width - 2.0 * style.margin;
        let mut y = style.margin;
        let header = self.header(Rect::new(style.margin, y, inner, 132.0), style);
        if header > 0.0 {
            y += header + 44.0;
        }
        if self.has(Section::Icons) {
            y = self.icon_panels(Rect::new(style.margin, y, inner, 0.0)) + GAP;
        }
        for section in [Section::Buttons, Section::Sprites] {
            let count = self.content.count(section);
            if count == 0 {
                continue;
            }
            // Many small sprites do not need the room of a few.
            let most = match count {
                0..=40 => self.row.1,
                41..=120 => 88.0,
                121..=300 => 76.0,
                _ => self.row.0,
            };
            let sizes = self.content.sizes(section);
            let rows = flow(sizes, inner - 2.0 * self.pad, most)
                .len()
                .min(FULL_ROWS);
            let height = 2.0 * self.pad + self.heading + rows as f32 * most * ROW_STEP;
            let own = self.row;
            self.row = (most, most);
            self.menu_panel(Rect::new(style.margin, y, inner, height), section);
            self.row = own;
            y += height + GAP;
        }
        if self.has(Section::Fonts) {
            let height = self.fonts_height(inner);
            self.fonts_panel(Rect::new(style.margin, y, inner, height));
            y += height + GAP;
        }
        let scenes = self.present(&[Section::Backgrounds, Section::Grounds]);
        if !scenes.is_empty() {
            let boxes = self.split(Rect::new(style.margin, y, inner, 0.0), &scenes);
            let height = boxes
                .iter()
                .zip(&scenes)
                .map(|(area, section)| {
                    let count = self.content.count(*section);
                    let tiles = Tiles::height_for(count, area.w - 2.0 * self.pad);
                    2.0 * self.pad + self.heading + tiles
                })
                .fold(0.0, f32::max);
            for (area, section) in boxes.into_iter().zip(scenes) {
                self.scene_panel(Rect { h: height, ..area }, section);
            }
            y += height + GAP;
        }
        y -= GAP;
        if self.watermark(style.width / 2.0, y + 62.0, 22.0, true) {
            y += 62.0;
        }
        (y + style.margin).ceil()
    }

    /// A header over rows of panels that fill the rest: the square and the tall one.
    fn poster(&mut self, style: &Style, height: f32) {
        let inner = style.width - 2.0 * style.margin;
        let tall = height > style.width;
        let mut top = style.margin;
        let header_height = if tall { 148.0 } else { 108.0 };
        let header = self.header(Rect::new(style.margin, top, inner, header_height), style);
        if header > 0.0 {
            top += header + if tall { 40.0 } else { 28.0 };
        }
        let mut bottom = height - style.margin;
        if self.watermark(style.width / 2.0, height - 30.0, 20.0, true) {
            bottom = height - 66.0;
        }
        let rows = if tall {
            vec![
                (vec![Section::Icons], 6.0),
                (vec![Section::Buttons], 2.6),
                (vec![Section::Sprites], 2.6),
                (vec![Section::Fonts], 2.0),
                (vec![Section::Backgrounds, Section::Grounds], 1.8),
            ]
        } else {
            vec![
                (vec![Section::Icons], 4.0),
                (vec![Section::Buttons, Section::Sprites], 3.0),
                (
                    vec![Section::Fonts, Section::Backgrounds, Section::Grounds],
                    2.5,
                ),
            ]
        };
        self.rows(Rect::new(style.margin, top, inner, bottom - top), rows);
    }

    /// The name large on the left, and the art on the right. The corner at the bottom right has
    /// nothing that matters: YouTube puts the length of the video there.
    fn thumbnail(&mut self, style: &Style, height: f32) {
        let side = 400.0;
        let area = Rect::new(
            style.margin,
            style.margin,
            style.width - 2.0 * style.margin,
            height - 2.0 * style.margin,
        );
        let has_words = !self.options.title.is_empty()
            || !self.options.byline.is_empty()
            || self.shows_pack_image();
        let art = self.present(&[
            Section::Icons,
            Section::Buttons,
            Section::Sprites,
            Section::Backgrounds,
            Section::Grounds,
        ]);
        let has_fonts = self.has(Section::Fonts);
        if !has_words && !has_fonts {
            self.watermark(style.margin, height - 18.0, 18.0, false);
            self.rows(area, thumbnail_rows());
            return;
        }
        let left = if art.is_empty() { area.w } else { side };
        let mut y = area.y;
        let mut column_bottom = area.bottom();
        if self.watermark(style.margin, area.bottom() - 4.0, 18.0, false) {
            column_bottom -= 42.0;
        }
        // The pack's picture gives way to a sample of the fonts, and is left out last.
        let fonts = self.content.fonts.len() as f32;
        let least_fonts = if has_fonts {
            fonts * 52.0 + 2.0 * self.pad + GAP
        } else {
            0.0
        };
        let words = Rect::new(area.x, y, left, 0.0);
        let room = column_bottom - y;
        let image = [176.0, 144.0, 112.0]
            .into_iter()
            .find(|side| self.thumbnail_words(words, style, *side, false) + least_fonts <= room)
            .unwrap_or(0.0);
        let words_height = self.thumbnail_words(words, style, image, false);
        let fonts_height = if has_fonts {
            (fonts * 74.0 + 2.0 * self.pad).min(room - words_height - GAP)
        } else {
            0.0
        };
        // The words are in the middle of the height that the sample leaves them.
        let taken = if has_fonts { fonts_height + GAP } else { 0.0 };
        y += ((room - words_height - taken) / 2.0).max(0.0);
        self.thumbnail_words(Rect { y, ..words }, style, image, true);
        if has_fonts && fonts_height > 2.0 * self.pad {
            let top = column_bottom - fonts_height;
            self.fonts_sample_panel(Rect::new(area.x, top, left, fonts_height));
        }
        if !art.is_empty() {
            let x = area.x + left + 36.0;
            let rest = Rect::new(x, area.y, area.right() - x, area.h);
            self.rows(rest, thumbnail_rows());
        }
    }

    /// The pack's picture, its name and the line under it, one under another. Returns the height
    /// they have, or would have when they are not drawn.
    fn thumbnail_words(&mut self, at: Rect, style: &Style, image: f32, draw: bool) -> f32 {
        let mut y = at.y;
        let options = self.options;
        if self.shows_pack_image() && image > 0.0 {
            if draw {
                self.items
                    .push(Item::PackImage(Rect::new(at.x, y, image, image)));
            }
            y += image + 28.0;
        }
        if !options.title.is_empty() {
            let (lines, size) = self.wrapped(&options.title, at.w, style.title, 3);
            for line in lines {
                if draw {
                    self.text(&line, at.x, y + size * 0.86, size, true, Ink::Strong);
                }
                y += size * 1.06;
            }
        }
        if !options.byline.is_empty() {
            y += 10.0;
            let (line, size) = self.fitted(&options.byline, false, at.w, style.byline, 18.0);
            if draw {
                self.text(&line, at.x, y + size * 0.9, size, false, Ink::Muted);
            }
            y += size * 1.2;
        }
        y - at.y
    }

    // Header, words and watermark ---------------------------------------------------------------

    fn shows_pack_image(&self) -> bool {
        self.options.pack_image && self.content.has_pack_image
    }

    /// The pack's picture, its name and the line under it, in a row. Returns its height: 0 when
    /// there is none of them.
    fn header(&mut self, at: Rect, style: &Style) -> f32 {
        let options = self.options;
        let (title, byline) = (!options.title.is_empty(), !options.byline.is_empty());
        let mut x = at.x;
        let mut height = 0.0;
        if self.shows_pack_image() {
            self.items
                .push(Item::PackImage(Rect::new(x, at.y, at.h, at.h)));
            x += at.h + 32.0;
            height = at.h;
        }
        if !title && !byline {
            return height;
        }
        let width = at.right() - x;
        let (title_line, title_size) =
            self.fitted(&options.title, true, width, style.title, style.title * 0.5);
        let (byline_line, byline_size) = self.fitted(
            &options.byline,
            false,
            width,
            style.byline,
            style.byline * 0.6,
        );
        // Both lines as one block, measured by their capitals.
        let space = style.byline * 0.95;
        let block = match (title, byline) {
            (true, true) => (title_size + byline_size) * CAP_HEIGHT + space,
            (true, false) => title_size * CAP_HEIGHT,
            _ => byline_size * CAP_HEIGHT,
        };
        height = if height > 0.0 { height } else { block + 12.0 };
        let mut y = at.y + (height - block) / 2.0;
        if title {
            y += title_size * CAP_HEIGHT;
            self.text(&title_line, x, y, title_size, true, Ink::Strong);
            y += space;
        }
        if byline {
            y += byline_size * CAP_HEIGHT;
            self.text(&byline_line, x, y, byline_size, false, Ink::Muted);
        }
        height
    }

    fn watermark(&mut self, x: f32, baseline: f32, size: f32, centered: bool) -> bool {
        let text = &self.options.labels.watermark;
        if !self.options.watermark || text.is_empty() {
            return false;
        }
        let x = if centered {
            x - (self.measure)(text, false) * size / 2.0
        } else {
            x
        };
        let text = text.clone();
        self.text(&text, x, baseline, size, false, Ink::Muted);
        true
    }

    /// Words right on the background.
    fn text(&mut self, text: &str, x: f32, baseline: f32, size: f32, bold: bool, ink: Ink) {
        self.write(text, (x, baseline), size, (bold, ink), false);
    }

    fn write(
        &mut self,
        text: &str,
        (x, baseline): (f32, f32),
        size: f32,
        (bold, ink): (bool, Ink),
        on_panel: bool,
    ) {
        if !text.is_empty() {
            self.items.push(Item::Text(Text {
                text: text.to_string(),
                x,
                baseline,
                size,
                bold,
                ink,
                on_panel,
            }));
        }
    }

    /// `text` at a size that fits `width`, between `least` and `most`. Text that is too long even
    /// then ends with dots.
    fn fitted(&self, text: &str, bold: bool, width: f32, most: f32, least: f32) -> (String, f32) {
        let own = (self.measure)(text, bold);
        if own <= 0.0 {
            return (text.to_string(), most);
        }
        let size = (width / own).min(most);
        if size >= least {
            return (text.to_string(), size);
        }
        let mut letters: Vec<char> = text.chars().collect();
        while letters.pop().is_some() {
            let short = format!("{}…", letters.iter().collect::<String>().trim_end());
            if (self.measure)(&short, bold) * least <= width {
                return (short, least);
            }
        }
        (String::new(), least)
    }

    /// `text` in up to `most_lines` lines, at the largest size up to `size` they fit in.
    fn wrapped(&self, text: &str, width: f32, size: f32, most_lines: usize) -> (Vec<String>, f32) {
        let words: Vec<&str> = text.split_whitespace().collect();
        for share in [1.0, 0.88, 0.76, 0.66, 0.56] {
            let size = size * share;
            let mut lines: Vec<String> = Vec::new();
            for word in &words {
                let joined = lines.last().map(|line| format!("{line} {word}"));
                match joined.filter(|line| (self.measure)(line, true) * size <= width) {
                    Some(joined) => {
                        lines.pop();
                        lines.push(joined);
                    }
                    None => lines.push((*word).to_string()),
                }
            }
            let fits = lines
                .iter()
                .all(|line| (self.measure)(line, true) * size <= width);
            if fits && lines.len() <= most_lines {
                return (lines, size);
            }
        }
        let (line, size) = self.fitted(text, true, width, size, size * 0.5);
        (vec![line], size)
    }

    /// The panel's background and heading. Returns the room under the heading.
    fn panel(&mut self, at: Rect, label: &str, count: usize) -> Rect {
        self.items.push(Item::Panel(at));
        let inner = at.inset(self.pad);
        let baseline = inner.y + HEADING * CAP_HEIGHT + 2.0;
        let number = count.to_string();
        let number_width = (self.measure)(&number, false) * HEADING + 12.0;
        let (label, size) = self.fitted(label, true, inner.w - number_width, HEADING, 14.0);
        self.write(&label, (inner.x, baseline), size, (true, Ink::Strong), true);
        let x = if label.is_empty() {
            inner.x
        } else {
            inner.x + (self.measure)(&label, true) * size + 12.0
        };
        self.write(&number, (x, baseline), HEADING, (false, Ink::Muted), true);
        Rect::new(
            inner.x,
            inner.y + self.heading,
            inner.w,
            (inner.h - self.heading).max(0.0),
        )
    }

    // Rows of panels in a fixed height ----------------------------------------------------------

    fn present(&self, sections: &[Section]) -> Vec<Section> {
        sections
            .iter()
            .copied()
            .filter(|section| self.has(*section))
            .collect()
    }

    /// `area` in columns for sections next to each other. The ones with more get more.
    fn split(&self, area: Rect, sections: &[Section]) -> Vec<Rect> {
        let free = area.w - GAP * (sections.len().max(1) - 1) as f32;
        let wanted: Vec<f32> = sections
            .iter()
            .map(|section| match section {
                Section::Fonts => 3.5,
                Section::Backgrounds | Section::Grounds => {
                    (self.content.count(*section) as f32).clamp(3.0, 6.0)
                }
                section => (self.content.count(*section) as f32).sqrt().clamp(2.0, 6.0),
            })
            .collect();
        let total: f32 = wanted.iter().sum();
        let mut x = area.x;
        wanted
            .into_iter()
            .map(|share| {
                let w = free * share / total;
                let at = Rect::new(x, area.y, w, area.h);
                x += w + GAP;
                at
            })
            .collect()
    }

    /// Fills `area` with rows of panels. A row that has little to show gets only what it needs,
    /// and the others share the rest.
    fn rows(&mut self, area: Rect, rows: Vec<(Vec<Section>, f32)>) {
        let rows: Vec<Row> = rows
            .into_iter()
            .map(|(sections, weight)| Row {
                sections: self.present(&sections),
                weight,
            })
            .filter(|row| !row.sections.is_empty())
            .collect();
        if rows.is_empty() {
            return;
        }
        let wanted: Vec<f32> = rows
            .iter()
            .map(|row| {
                self.split(area, &row.sections)
                    .iter()
                    .zip(&row.sections)
                    .map(|(at, section)| self.wanted_height(*section, at.w))
                    .fold(0.0, f32::max)
            })
            .collect();
        let weights: Vec<f32> = rows.iter().map(|row| row.weight).collect();
        let free = area.h - GAP * (rows.len() - 1) as f32;
        let heights = share_height(free, &weights, &wanted);
        let mut y = area.y;
        for (row, height) in rows.iter().zip(heights) {
            let columns = self.split(Rect::new(area.x, y, area.w, height), &row.sections);
            for (at, section) in columns.into_iter().zip(&row.sections) {
                match section {
                    Section::Icons => self.icon_panel(at),
                    Section::Buttons | Section::Sprites => self.menu_panel(at, *section),
                    Section::Fonts => self.fonts_panel(at),
                    Section::Backgrounds | Section::Grounds => self.scene_panel(at, *section),
                }
            }
            y += height + GAP;
        }
    }

    /// The height a section fills with everything at its largest.
    fn wanted_height(&self, section: Section, width: f32) -> f32 {
        let inner = width - 2.0 * self.pad;
        let content = match section {
            Section::Icons => {
                let columns = (inner / self.icon.1).floor().max(1.0);
                (self.content.icons.len() as f32 / columns).ceil() * self.icon.1
            }
            Section::Buttons | Section::Sprites => {
                let rows = flow(self.content.sizes(section), inner, self.row.1).len();
                rows as f32 * self.row.1 * ROW_STEP
            }
            Section::Fonts => return self.fonts_height(width),
            Section::Backgrounds | Section::Grounds => {
                Tiles::height_for(self.content.count(section), inner)
            }
        };
        content + self.heading + 2.0 * self.pad
    }

    // Icons -------------------------------------------------------------------------------------

    /// Groups of the icons by type, in order: the type and the places in the content's list.
    fn icon_groups(&self) -> Vec<(IconKind, Vec<usize>)> {
        let mut groups: Vec<(IconKind, Vec<usize>)> = Vec::new();
        for (index, kind) in &self.content.icons {
            match groups.last_mut() {
                Some((last, icons)) if last == kind => icons.push(*index),
                _ => groups.push((*kind, vec![*index])),
            }
        }
        groups
    }

    /// One panel with icons of every type, in the order of the types.
    fn icon_panel(&mut self, at: Rect) {
        let total = self.content.icons.len();
        let label = self.options.labels.icons.clone();
        let inner = self.panel(at, &label, total);
        let grid = Grid::fit(total, inner, self.icon.0, self.icon.1);
        let groups = self.icon_groups();
        let shown = grid.shown(total);
        let counts: Vec<usize> = groups.iter().map(|(_, icons)| icons.len()).collect();
        let mut place = 0;
        for ((_, icons), count) in groups.iter().zip(even_pick(&counts, shown)) {
            for index in icons.iter().take(count) {
                let cell = grid.cell(place, inner);
                self.items.push(Item::Icon {
                    cell,
                    index: *index,
                });
                place += 1;
            }
        }
        if shown < total {
            self.more(grid.cell(place, inner), total - shown);
        }
    }

    /// A panel for each type. Types with few icons share a row. Returns where the last one ends.
    fn icon_panels(&mut self, at: Rect) -> f32 {
        let groups = self.icon_groups();
        let total = self.content.icons.len();
        let cell = match total {
            0..=40 => self.icon.1,
            41..=120 => 112.0,
            121..=300 => 96.0,
            301..=700 => 80.0,
            _ => self.icon.0,
        };
        let mut y = at.y;
        let shelf = Shelf {
            width: at.w,
            cell,
            pad: self.pad,
            heading: self.heading,
        };
        for row in shelf.rows(&groups) {
            let free = at.w - GAP * (row.len() - 1) as f32;
            let columns = shelf.columns(row);
            let spare = free
                - columns
                    .iter()
                    .map(|columns| *columns as f32 * cell + 2.0 * self.pad)
                    .sum::<f32>();
            let lines = row
                .iter()
                .zip(&columns)
                .map(|((_, icons), columns)| icons.len().div_ceil(*columns))
                .max()
                .unwrap_or(1)
                .min(FULL_ROWS);
            let height = 2.0 * self.pad + self.heading + lines as f32 * cell;
            let mut x = at.x;
            for ((kind, icons), columns) in row.iter().zip(&columns) {
                let width = *columns as f32 * cell + 2.0 * self.pad + spare / row.len() as f32;
                let label = self
                    .options
                    .labels
                    .icon_types
                    .get(*kind as usize)
                    .cloned()
                    .unwrap_or_default();
                let inner = self.panel(Rect::new(x, y, width, height), &label, icons.len());
                let grid = Grid {
                    columns: *columns,
                    rows: lines,
                    cell,
                };
                let shown = grid.shown(icons.len());
                for (place, index) in icons.iter().take(shown).enumerate() {
                    let cell = grid.cell_from_left(place, inner);
                    self.items.push(Item::Icon {
                        cell,
                        index: *index,
                    });
                }
                if shown < icons.len() {
                    self.more(grid.cell_from_left(shown, inner), icons.len() - shown);
                }
                x += width + GAP;
            }
            y += height + GAP;
        }
        y - GAP
    }

    fn more(&mut self, cell: Rect, count: usize) {
        let at = cell.middle(cell.w * ICON_SHARE, cell.h * ICON_SHARE);
        self.items.push(Item::More { at, count });
    }

    // Menu buttons and sprites ------------------------------------------------------------------

    fn menu_panel(&mut self, at: Rect, section: Section) {
        let sizes = self.content.sizes(section);
        let label = self.options.labels.section(section).to_string();
        let inner = self.panel(at, &label, sizes.len());
        let fits = |height: f32| ((inner.h / (height * ROW_STEP) + 0.01).floor() as usize).max(1);
        let (least, most) = self.row;
        // The largest rows that all of it fits in, else the ones that show the most.
        let mut height = fullest_rows(sizes, inner, least * 0.7, most);
        for step in 0..=12 {
            let tried = most + (least - most) * step as f32 / 12.0;
            if tried * ROW_STEP <= inner.h && flow(sizes, inner.w, tried).len() <= fits(tried) {
                height = tried;
                break;
            }
        }
        let rows = flow(sizes, inner.w, height);
        let lines = rows.len().min(fits(height));
        let shown: Vec<std::ops::Range<usize>> = rows[..lines].to_vec();
        let mut last = shown.last().map_or(0, |row| row.end);
        let more = last < sizes.len();
        let used = lines as f32 * height * ROW_STEP;
        let mut y = inner.y + (inner.h - used).max(0.0) / 2.0;
        for (line, row) in shown.iter().enumerate() {
            let mut places: Vec<(f32, f32)> = sizes[row.clone()]
                .iter()
                .map(|size| fit(*size, height))
                .collect();
            let has_more = more && line + 1 == lines;
            if has_more {
                // The last ones make room for the number.
                let tile = (height * 0.9, height * 0.74);
                while !places.is_empty() && row_width(&places) + FLOW_GAP + tile.0 > inner.w {
                    places.pop();
                }
                last = row.start + places.len();
                places.push(tile);
            }
            // Full rows reach from edge to edge. The last one is as loose as they are at most.
            let own = row_width(&places);
            let free = inner.w - own;
            let gaps = (places.len() - 1) as f32;
            let full = rows.len() > 1 && (line + 1 < rows.len());
            let extra = if gaps == 0.0 {
                0.0
            } else if full {
                (free / gaps).min(height * 0.45)
            } else {
                (free / gaps).min(FLOW_GAP)
            };
            let mut x = inner.x + (free - extra * gaps) / 2.0;
            let count = places.len();
            for (place, (w, h)) in places.into_iter().enumerate() {
                let at = Rect::new(x, y + (height * ROW_STEP - h) / 2.0, w, h);
                if has_more && place + 1 == count {
                    let count = sizes.len() - last;
                    self.items.push(Item::More { at, count });
                } else {
                    self.items.push(Item::Menu {
                        at,
                        section,
                        index: row.start + place,
                    });
                }
                x += w + FLOW_GAP + extra;
            }
            y += height * ROW_STEP;
        }
    }

    // Fonts -------------------------------------------------------------------------------------

    fn font_columns(&self, width: f32) -> usize {
        if width >= 900.0 {
            self.content.fonts.len().max(1)
        } else {
            1
        }
    }

    /// The height every font's whole sample fills.
    fn fonts_height(&self, width: f32) -> f32 {
        let columns = self.font_columns(width);
        let inner = (width - 2.0 * self.pad - FONT_GAP * (columns - 1) as f32) / columns as f32;
        let heights = self
            .content
            .fonts
            .iter()
            .map(|font| FONT_NAME_ROOM + sample_height(font, inner));
        let content = if columns > 1 {
            heights.fold(0.0, f32::max)
        } else {
            let gaps = (self.content.fonts.len().max(1) - 1) as f32 * GAP;
            heights.sum::<f32>() + gaps
        };
        content + self.heading + 2.0 * self.pad
    }

    fn fonts_panel(&mut self, at: Rect) {
        let label = self.options.labels.fonts.clone();
        let count = self.content.fonts.len();
        let inner = self.panel(at, &label, count);
        let columns = self.font_columns(at.w);
        if columns == 1 && inner.h < count as f32 * (FONT_NAME_ROOM + 40.0) {
            self.font_lines(inner);
            return;
        }
        let rows = count.div_ceil(columns).max(1);
        let width = (inner.w - FONT_GAP * (columns - 1) as f32) / columns as f32;
        let height = (inner.h - GAP * (rows - 1) as f32) / rows as f32;
        // Fonts next to each other have as many lines as each has room for. The name is written
        // smaller when another line fits then.
        let lines_at = |most: f32| {
            let fonts = self.content.fonts.iter();
            fonts
                .map(|font| lines_within(font, width, height - FONT_NAME_ROOM, most))
                .min()
                .unwrap_or(1)
        };
        let (mut most, mut lines) = (FONT_LINE_MOST, lines_at(FONT_LINE_MOST));
        for smaller in [56.0, 48.0, 40.0] {
            if lines_at(smaller) > lines {
                (most, lines) = (smaller, lines_at(smaller));
            }
        }
        for index in 0..count {
            let (column, row) = (index % columns, index / columns);
            let cell = Rect::new(
                inner.x + column as f32 * (width + FONT_GAP),
                inner.y + row as f32 * (height + GAP),
                width,
                height,
            );
            self.font_sample(cell, index, lines, most);
        }
    }

    /// A font's file name and the first lines of its sample.
    fn font_sample(&mut self, cell: Rect, index: usize, lines: usize, most: f32) {
        let content = self.content;
        let font = &content.fonts[index];
        let baseline = cell.y + 16.0 * CAP_HEIGHT + 2.0;
        self.write(
            font.name,
            (cell.x, baseline),
            16.0,
            (false, Ink::Muted),
            true,
        );
        let mut y = cell.y + FONT_NAME_ROOM;
        for line in font.lines.iter().take(lines) {
            // A single line is always there, however small it has to be.
            let height = line_height(line, cell.w, most).min((cell.bottom() - y).max(1.0));
            self.items.push(Item::FontLine {
                at: Rect::new(cell.x, y, line.1 / line.2 * height, height),
                font: index,
                text: line.0.clone(),
            });
            y += height * FONT_LINE_STEP;
        }
    }

    /// One line of each font, for the thumbnail.
    fn fonts_sample_panel(&mut self, at: Rect) {
        self.items.push(Item::Panel(at));
        self.font_lines(at.inset(self.pad));
    }

    /// One line of each font, one under another.
    fn font_lines(&mut self, inner: Rect) {
        let content = self.content;
        let count = content.fonts.len().max(1) as f32;
        let height = inner.h / count;
        for (index, font) in content.fonts.iter().enumerate() {
            let Some((text, w, h)) = font.lines.first() else {
                continue;
            };
            let own = (inner.w * h / w).min(height * 0.94).min(64.0);
            let (w, y) = (w / h * own, inner.y + index as f32 * height);
            self.items.push(Item::FontLine {
                at: Rect::new(inner.x, y + (height - own) / 2.0, w, own),
                font: index,
                text: text.clone(),
            });
        }
    }

    // Backgrounds and grounds -------------------------------------------------------------------

    fn scene_panel(&mut self, at: Rect, section: Section) {
        let count = self.content.count(section);
        let label = self.options.labels.section(section).to_string();
        let inner = self.panel(at, &label, count);
        let tiles = Tiles::fit(count, inner.w, inner.h);
        let shown = tiles.shown(count);
        for index in 0..shown {
            self.items.push(Item::Scene {
                at: tiles.at(index, inner),
                section,
                index,
            });
        }
        if shown < count {
            self.items.push(Item::More {
                at: tiles.at(shown, inner),
                count: count - shown,
            });
        }
    }
}

/// Backgrounds or grounds in rows. A tile is a square, or an upright cut of one where there is
/// little room.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Tiles {
    columns: usize,
    rows: usize,
    w: f32,
    h: f32,
}

impl Tiles {
    /// The largest tiles with which all of them fit, else one row of narrow ones.
    fn fit(count: usize, width: f32, height: f32) -> Self {
        let count = count.max(1);
        let mut best: Option<Self> = None;
        for rows in 1..=count.min(FULL_ROWS) {
            let columns = count.div_ceil(rows);
            let h = ((height + SCENE_GAP) / rows as f32 - SCENE_GAP).min(SCENE_MOST);
            let w = ((width + SCENE_GAP) / columns as f32 - SCENE_GAP).min(h);
            // Another row is only worth it for tiles that are clearly larger.
            let larger = best.is_none_or(|best| w * h > best.w * best.h * 1.3);
            if h > 0.0 && w >= h * NARROWEST && w >= 32.0 && larger {
                best = Some(Self {
                    columns,
                    rows,
                    w,
                    h: h.min(w / NARROWEST),
                });
            }
        }
        best.unwrap_or_else(|| {
            let rows = ((height + SCENE_GAP) / (120.0 + SCENE_GAP))
                .floor()
                .max(1.0);
            let h = ((height + SCENE_GAP) / rows - SCENE_GAP).clamp(1.0, SCENE_MOST);
            let columns = ((width + SCENE_GAP) / (h * NARROWEST + SCENE_GAP))
                .floor()
                .max(1.0);
            Self {
                columns: columns as usize,
                rows: rows as usize,
                w: ((width + SCENE_GAP) / columns - SCENE_GAP).clamp(1.0, h),
                h,
            }
        })
    }

    /// How high a panel of the full sheet has to be.
    fn height_for(count: usize, width: f32) -> f32 {
        let columns = ((width + SCENE_GAP) / (SCENE_USUAL + SCENE_GAP))
            .round()
            .max(1.0);
        let rows = (count as f32 / columns).ceil().clamp(1.0, FULL_ROWS as f32);
        let in_row = (count as f32 / rows).ceil().min(columns).max(1.0);
        let side = ((width + SCENE_GAP) / in_row - SCENE_GAP).min(SCENE_MOST);
        rows * (side + SCENE_GAP) - SCENE_GAP
    }

    fn shown(&self, count: usize) -> usize {
        let room = self.columns * self.rows;
        if count <= room {
            count
        } else {
            room - 1
        }
    }

    /// The tile at `place`, with all of them in the middle of `area`.
    fn at(&self, place: usize, area: Rect) -> Rect {
        let span = |count: usize, length: f32| count as f32 * (length + SCENE_GAP) - SCENE_GAP;
        let inner = area.middle(span(self.columns, self.w), span(self.rows, self.h));
        let (column, row) = (place % self.columns, place / self.columns);
        Rect::new(
            inner.x + column as f32 * (self.w + SCENE_GAP),
            inner.y + row as f32 * (self.h + SCENE_GAP),
            self.w,
            self.h,
        )
    }
}

fn thumbnail_rows() -> Vec<(Vec<Section>, f32)> {
    vec![
        (vec![Section::Icons], 3.4),
        (vec![Section::Buttons, Section::Sprites], 2.6),
        (vec![Section::Backgrounds, Section::Grounds], 1.8),
    ]
}

/// Most rows of one panel of the full sheet. All 485 cubes of the game need 18.
const FULL_ROWS: usize = 40;
const SCENE_GAP: f32 = 16.0;
/// The side of a background on the full sheet, and its largest anywhere.
const SCENE_USUAL: f32 = 200.0;
const SCENE_MOST: f32 = 280.0;
/// The narrowest a tile is, as a share of its height.
const NARROWEST: f32 = 0.4;
const FONT_GAP: f32 = 56.0;
const FONT_NAME_ROOM: f32 = 30.0;
/// From one line of a sample to the next, in lines.
const FONT_LINE_STEP: f32 = 1.16;
const FONT_LINE_MOST: f32 = 64.0;
/// Least space between two menu sprites.
const FLOW_GAP: f32 = 22.0;
/// From one row of menu sprites to the next, in rows.
const ROW_STEP: f32 = 1.18;

fn line_height(line: &(String, f32, f32), width: f32, most: f32) -> f32 {
    (width * line.2 / line.1.max(1.0)).min(most)
}

/// How many lines of a sample there is room for, at least one.
fn lines_within(font: &FontSample, width: f32, height: f32, most: f32) -> usize {
    let mut used = 0.0;
    let fitting = font
        .lines
        .iter()
        .take_while(|line| {
            let own = line_height(line, width, most);
            let fits = used + own <= height + 0.5;
            used += own * FONT_LINE_STEP;
            fits
        })
        .count();
    fitting.max(1)
}

fn sample_height(font: &FontSample, width: f32) -> f32 {
    let lines: Vec<f32> = font
        .lines
        .iter()
        .map(|line| line_height(line, width, FONT_LINE_MOST))
        .collect();
    let all: f32 = lines.iter().map(|height| height * FONT_LINE_STEP).sum();
    all - lines.last().copied().unwrap_or(0.0) * (FONT_LINE_STEP - 1.0)
}

/// Cells of the same size in rows.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Grid {
    columns: usize,
    rows: usize,
    cell: f32,
}

impl Grid {
    /// The largest cells from `least` to `most` with which `count` of them fit `area`. When they
    /// do not fit at the smallest, as many as there is room for.
    fn fit(count: usize, area: Rect, least: f32, most: f32) -> Self {
        let with = |cell: f32| {
            let along = |length: f32| (length / cell + 0.001).floor().max(1.0);
            Self {
                columns: along(area.w) as usize,
                rows: along(area.h) as usize,
                cell,
            }
        };
        let least = least.min(area.w).min(area.h).max(1.0);
        let most = most.min(area.w).min(area.h).max(least);
        // When they do not all fit, the size near the smallest that fills the area best.
        let mut best = with(least);
        let filled = |grid: &Self| (grid.columns * grid.rows) as f32 * grid.cell * grid.cell;
        let mut cell = (least * 1.3).min(most);
        while cell >= least * 0.9 {
            let tried = with(cell);
            if filled(&tried) > filled(&best) * 1.01 {
                best = tried;
            }
            cell -= 1.0;
        }
        let mut cell = most;
        while cell > least {
            let tried = with(cell);
            if tried.columns * tried.rows >= count {
                best = tried;
                break;
            }
            cell -= 2.0;
        }
        // No more rows and columns than there are cells, so that they are in the middle.
        if best.columns * best.rows >= count {
            best.columns = best.columns.min(count.max(1));
            best.rows = count.div_ceil(best.columns).max(1);
            // Two full rows look better than a full one and one with a single cell.
            while best.columns > 1 && count.div_ceil(best.columns - 1) == best.rows {
                best.columns -= 1;
            }
        }
        best
    }

    /// How many of `count` are shown: all, or all but the cell that says how many more there are.
    fn shown(&self, count: usize) -> usize {
        let room = self.columns * self.rows;
        if count <= room {
            count
        } else {
            room - 1
        }
    }

    fn middle_of(&self, area: Rect) -> Rect {
        area.middle(
            self.columns as f32 * self.cell,
            self.rows as f32 * self.cell,
        )
    }

    fn at(&self, place: usize, x: f32, y: f32) -> Rect {
        let (column, row) = (place % self.columns, place / self.columns);
        Rect::new(
            x + column as f32 * self.cell,
            y + row as f32 * self.cell,
            self.cell,
            self.cell,
        )
    }

    /// The cell at `place`, with the grid in the middle of `area`.
    fn cell(&self, place: usize, area: Rect) -> Rect {
        let inner = self.middle_of(area);
        self.at(place, inner.x, inner.y)
    }

    /// The same with the grid at the top, and spread over the width.
    fn cell_from_left(&self, place: usize, area: Rect) -> Rect {
        let inner = self.middle_of(area);
        self.at(place, inner.x, area.y)
    }
}

/// The size a menu sprite is drawn at in a row of this height. Long ones and round ones get
/// about the same area, and a small one is not blown up.
fn fit((w, h): (f32, f32), height: f32) -> (f32, f32) {
    let (w, h) = (w.max(1.0), h.max(1.0));
    let scale = (height * 0.86 / (w * h).sqrt())
        .min(height / h)
        .min(height * 2.6 / w)
        .min(1.1);
    (w * scale, h * scale)
}

fn row_width(places: &[(f32, f32)]) -> f32 {
    places.iter().map(|(w, _)| w).sum::<f32>() + FLOW_GAP * (places.len().max(1) - 1) as f32
}

/// Which sprites are in which row, when each row is filled before the next.
fn flow(sizes: &[(f32, f32)], width: f32, height: f32) -> Vec<std::ops::Range<usize>> {
    let mut rows = Vec::new();
    let (mut start, mut used) = (0, 0.0);
    for (index, size) in sizes.iter().enumerate() {
        let (own, _) = fit(*size, height);
        if index > start && used + FLOW_GAP + own > width {
            rows.push(start..index);
            (start, used) = (index, own);
        } else {
            used += own + if index > start { FLOW_GAP } else { 0.0 };
        }
    }
    if start < sizes.len() {
        rows.push(start..sizes.len());
    }
    rows
}

/// The height of rows that fill `area` when not all of `sizes` fits: the best of many small
/// sprites and few large ones.
fn fullest_rows(sizes: &[(f32, f32)], area: Rect, least: f32, most: f32) -> f32 {
    let mut best = (0.0, least.min(area.h / ROW_STEP));
    for lines in 1..=32usize {
        let height = (area.h / (lines as f32 * ROW_STEP)).min(most);
        if height < least {
            break;
        }
        let shown = flow(sizes, area.w, height)
            .get(lines - 1)
            .map_or(sizes.len(), |row| row.end);
        let filled: f32 = sizes[..shown]
            .iter()
            .map(|size| fit(*size, height))
            .map(|(w, h)| w * h)
            .sum();
        let score = filled * (shown as f32).sqrt();
        if score > best.0 {
            best = (score, height);
        }
    }
    best.1
}

/// How many of each group are shown when `room` is not enough for all: the same number of each,
/// as far as it has them.
fn even_pick(counts: &[usize], room: usize) -> Vec<usize> {
    let mut picked = vec![0; counts.len()];
    let mut left = room.min(counts.iter().sum());
    while left > 0 {
        for (picked, count) in picked.iter_mut().zip(counts) {
            if left > 0 && *picked < *count {
                *picked += 1;
                left -= 1;
            }
        }
    }
    picked
}

/// The heights of rows that share `free`. None gets more than it `wants` while another still
/// wants more. When all have what they want, the rest is shared as well.
fn share_height(free: f32, weights: &[f32], wants: &[f32]) -> Vec<f32> {
    let mut heights: Vec<Option<f32>> = vec![None; weights.len()];
    loop {
        let open: f32 = heights
            .iter()
            .zip(weights)
            .filter(|(height, _)| height.is_none())
            .map(|(_, weight)| weight)
            .sum();
        let left = free - heights.iter().flatten().sum::<f32>();
        if open == 0.0 {
            let used: f32 = heights.iter().flatten().sum();
            return heights
                .into_iter()
                .flatten()
                .map(|height| height * free / used.max(1.0))
                .collect();
        }
        let satisfied = (0..weights.len())
            .find(|row| heights[*row].is_none() && wants[*row] <= left * weights[*row] / open);
        match satisfied {
            Some(row) => heights[row] = Some(wants[row]),
            None => {
                return heights
                    .into_iter()
                    .zip(weights)
                    .map(|(height, weight)| height.unwrap_or(left * weight / open))
                    .collect();
            }
        }
    }
}

type Group = (IconKind, Vec<usize>);

/// The room for the panels of the icon types on a full sheet.
struct Shelf {
    width: f32,
    cell: f32,
    pad: f32,
    heading: f32,
}

/// A panel is at least this many cells wide, so that its heading has room.
const LEAST_COLUMNS: usize = 2;
/// Most types next to each other, and most rows of cells they have then.
const MOST_TYPES: usize = 5;
const MOST_SHARED_LINES: usize = 8;

impl Shelf {
    /// How many cells fit next to each other in this many panels.
    fn room(&self, panels: usize) -> usize {
        let free = self.width - GAP * (panels - 1) as f32 - 2.0 * self.pad * panels as f32;
        ((free / self.cell).floor() as usize).max(1)
    }

    /// The fewest rows of cells in which these types fit next to each other.
    fn lines(&self, row: &[Group]) -> usize {
        let room = self.room(row.len());
        let most = row.iter().map(|(_, icons)| icons.len()).max().unwrap_or(1);
        (1..most)
            .find(|lines| {
                let needed: usize = row
                    .iter()
                    .map(|(_, icons)| icons.len().div_ceil(*lines).max(LEAST_COLUMNS))
                    .sum();
                needed <= room
            })
            .unwrap_or(most)
    }

    /// The columns of each type of a row.
    fn columns(&self, row: &[Group]) -> Vec<usize> {
        if row.len() == 1 {
            return vec![self.room(1)];
        }
        let lines = self.lines(row);
        row.iter()
            .map(|(_, icons)| icons.len().div_ceil(lines).max(LEAST_COLUMNS))
            .collect()
    }

    /// The types in rows, in their order. Of all the ways to break the list, the one that is
    /// lowest and has the fewest empty cells. There are at most nine types, so 256 ways.
    fn rows<'g>(&self, groups: &'g [Group]) -> Vec<&'g [Group]> {
        let breaks = groups.len().saturating_sub(1);
        let split = |choice: u32| {
            let mut rows = Vec::new();
            let mut start = 0;
            for end in 1..=groups.len() {
                if end == groups.len() || choice & (1 << (end - 1)) != 0 {
                    rows.push(&groups[start..end]);
                    start = end;
                }
            }
            rows
        };
        let mut best = (f32::INFINITY, u32::MAX);
        for choice in 0..1u32 << breaks.min(16) {
            let rows = split(choice);
            let (mut height, mut cells, mut icons) = (0.0, 0, 0);
            let mut allowed = true;
            for row in &rows {
                let lines = if row.len() == 1 {
                    row[0].1.len().div_ceil(self.room(1))
                } else {
                    self.lines(row)
                };
                let fits = row.len() <= MOST_TYPES
                    && lines <= MOST_SHARED_LINES
                    && self.columns(row).iter().sum::<usize>() <= self.room(row.len());
                allowed &= row.len() == 1 || fits;
                height += 2.0 * self.pad + self.heading + lines as f32 * self.cell + GAP;
                cells += lines * self.room(row.len());
                icons += row.iter().map(|(_, icons)| icons.len()).sum::<usize>();
            }
            let empty = 1.0 - icons as f32 / cells.max(1) as f32;
            let score = height * (1.0 + empty.max(0.0) * 0.5);
            if allowed && score < best.0 - 0.01 {
                best = (score, choice);
            }
        }
        split(best.1)
    }
}
