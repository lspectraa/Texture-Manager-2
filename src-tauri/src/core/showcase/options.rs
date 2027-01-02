//! What the user chooses for a showcase. Everything here comes from the UI and is checked before
//! it is used.

use serde::{Deserialize, Serialize};

use crate::core::menu_maker::Rgb;

/// The sizes a showcase is made in, before its export scale.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Preset {
    /// 1920 wide, and as tall as the pack needs.
    FullSheet,
    /// 1280 x 720, a YouTube thumbnail.
    Thumbnail,
    /// 1080 x 1080.
    Square,
    /// 1080 x 1920.
    Tall,
}

/// The parts of a showcase, in the order they are laid out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Section {
    Icons,
    Buttons,
    Sprites,
    Fonts,
    Backgrounds,
    Grounds,
}

#[cfg(test)]
impl Section {
    pub const ALL: [Section; 6] = [
        Section::Icons,
        Section::Buttons,
        Section::Sprites,
        Section::Fonts,
        Section::Backgrounds,
        Section::Grounds,
    ];
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BackgroundKind {
    Solid,
    Gradient,
    /// A background of the pack, blurred and darkened. A pack without one gets the gradient.
    Pack,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundOptions {
    pub kind: BackgroundKind,
    /// The solid color, and the top of the gradient.
    pub color: Rgb,
    /// The bottom of the gradient.
    pub color_to: Rgb,
}

/// How the player icons are drawn. The game multiplies an icon's layers by the player's colors.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconColors {
    pub primary: Rgb,
    /// Also the color of the glow outline.
    pub secondary: Rgb,
    pub glow: bool,
}

/// The words of the picture in the app's language. The engine has none of its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Labels {
    pub icons: String,
    pub buttons: String,
    pub sprites: String,
    pub fonts: String,
    pub backgrounds: String,
    pub grounds: String,
    /// Cube, ship, ball, UFO, wave, robot, spider, swing and jetpack.
    pub icon_types: Vec<String>,
    pub watermark: String,
}

impl Labels {
    pub fn section(&self, section: Section) -> &str {
        match section {
            Section::Icons => &self.icons,
            Section::Buttons => &self.buttons,
            Section::Sprites => &self.sprites,
            Section::Fonts => &self.fonts,
            Section::Backgrounds => &self.backgrounds,
            Section::Grounds => &self.grounds,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowcaseOptions {
    pub preset: Preset,
    /// The parts that are shown. The order does not matter.
    pub sections: Vec<Section>,
    pub background: BackgroundOptions,
    pub icon_colors: IconColors,
    /// The pack's name. Empty: no title.
    pub title: String,
    /// The whole line under the title, such as "by Spectra". Empty: no line.
    pub byline: String,
    /// The pack's own `pack.png` beside the title.
    pub pack_image: bool,
    pub watermark: bool,
    pub labels: Labels,
}

/// Longest title, line or label that is drawn, in characters.
pub const MAX_TEXT_CHARS: usize = 120;

/// One line of plain text: no line breaks or other control characters, and not too long.
pub fn clean_line(text: &str) -> String {
    let line: String = text
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .take(MAX_TEXT_CHARS)
        .collect();
    line.trim().to_string()
}

impl ShowcaseOptions {
    /// The same options with every text made safe to draw.
    pub fn cleaned(mut self) -> Self {
        let labels = &mut self.labels;
        for text in [
            &mut self.title,
            &mut self.byline,
            &mut labels.icons,
            &mut labels.buttons,
            &mut labels.sprites,
            &mut labels.fonts,
            &mut labels.backgrounds,
            &mut labels.grounds,
            &mut labels.watermark,
        ] {
            *text = clean_line(text);
        }
        labels
            .icon_types
            .truncate(super::names::IconKind::ALL.len());
        for text in &mut labels.icon_types {
            *text = clean_line(text);
        }
        self
    }

    pub fn shows(&self, section: Section) -> bool {
        self.sections.contains(&section)
    }
}

#[cfg(test)]
mod unit {
    use super::*;

    #[test]
    fn a_line_has_no_breaks_and_a_length_limit() {
        assert_eq!(clean_line("  Neon\nNight\t "), "Neon Night");
        assert_eq!(clean_line(&"é".repeat(500)).chars().count(), MAX_TEXT_CHARS);
        assert_eq!(clean_line("\u{0}\u{7}"), "");
    }
}
