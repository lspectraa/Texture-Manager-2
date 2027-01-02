//! A session: the game fonts that are made together, each with its font, size and effects.
//!
//! A session is what a config file holds (docs/app/font-maker.md, part 3). It names fonts by
//! family, weight and slant, so a config opens on another computer, and it holds no font file
//! and no picture.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use super::face::FontChoice;
use super::glyphs::is_usable;
use super::slots::{self, is_slot, slot_order};
use crate::core::errors::AppError;
use crate::core::mass_fx::style::{normalize_options, MassFxOptions, MassFxStyle, Rgb};
use crate::core::menu_maker::project::is_project_id;

/// What a config file is called after its name. Only here: the ending is not decided for good.
pub const CONFIG_EXTENSION: &str = "tm2font";
/// What the file says it is.
pub const CONFIG_FORMAT: &str = "tm2-font-maker";
pub const CONFIG_SCHEMA: u32 = 1;
/// A config is a few kilobytes for each font. More than this is not one.
pub const MAX_CONFIG_BYTES: u64 = 4 * 1024 * 1024;

/// The font size at UHD, in pixels.
pub const MIN_SIZE: u16 = 8;
pub const MAX_SIZE: u16 = 512;
/// The line's height as a percentage of the font size, to a tenth.
pub const MIN_LINE_HEIGHT: f32 = 50.0;
pub const MAX_LINE_HEIGHT: f32 = 300.0;
/// Pixels at UHD, either way.
pub const MAX_LETTER_SPACING: i16 = 200;
pub const MAX_BASELINE_SHIFT: i16 = 300;
pub const MAX_SAMPLE_CHARS: usize = 300;
pub const MAX_SAMPLE_LINES: usize = 6;
pub const MAX_EXTRA_CHARS: usize = 2_000;
pub const MAX_FAMILY_CHARS: usize = 200;

const WHITE: Rgb = [255, 255, 255];

fn white() -> Rgb {
    WHITE
}

fn refuse<T>(message: impl Into<String>) -> Result<T, AppError> {
    Err(AppError::ParseError(message.into()))
}

/// One game font of a session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontEntry {
    /// `bigFont`, `goldFont`, `chatFont`, `gjFont01` to `gjFont59`.
    pub slot: String,
    pub font: FontChoice,
    /// The font size at UHD, in pixels. HD is half of it and SD a quarter.
    pub size: u16,
    /// The color of the letters before any effect.
    #[serde(default = "white")]
    pub color: Rgb,
    /// The starter preset the font was last set to, if any.
    #[serde(default)]
    pub preset: Option<String>,
    /// The effects, in UHD pixels: they are halved for HD and quartered for SD.
    #[serde(default)]
    pub style: MassFxStyle,
    #[serde(default)]
    pub sample_text: String,
    /// Added to the width of every character, in UHD pixels. Negative sets them closer.
    #[serde(default)]
    pub letter_spacing: i16,
    /// The height of a line as a percentage of the size, to a tenth: 101.6 is the game's
    /// `bigFont`, whose line is 130 pixels for a size of 128.
    pub line_height: f32,
    /// Moves the letters down in their line, in UHD pixels. Negative moves them up.
    #[serde(default)]
    pub baseline_shift: i16,
    /// Characters the font gets besides those the game's own file of the slot has.
    #[serde(default)]
    pub extra_characters: String,
}

impl FontEntry {
    /// The characters the font is made of: the slot's own, then the extra ones in rising
    /// order. Each once.
    pub fn characters(&self) -> Vec<char> {
        let mut characters = slots::vanilla_characters(&self.slot);
        let mut seen: HashSet<char> = characters.iter().copied().collect();
        let mut extra: Vec<char> = self
            .extra_characters
            .chars()
            .filter(|character| is_usable(*character) && seen.insert(*character))
            .collect();
        extra.sort_unstable();
        characters.extend(extra);
        characters
    }

    /// Why the font cannot be made, if it cannot.
    pub fn check(&self) -> Result<(), AppError> {
        if !is_slot(&self.slot) {
            return refuse(format!("\"{}\" is not a font of the game", self.slot));
        }
        let family = self.font.family.trim();
        if family.is_empty() || family.chars().count() > MAX_FAMILY_CHARS {
            return refuse(format!("{}: no font is chosen", self.slot));
        }
        if !(MIN_SIZE..=MAX_SIZE).contains(&self.size) {
            return refuse(format!(
                "{}: the size is {} and has to be {MIN_SIZE} to {MAX_SIZE}",
                self.slot, self.size
            ));
        }
        if !(MIN_LINE_HEIGHT..=MAX_LINE_HEIGHT).contains(&self.line_height) {
            return refuse(format!(
                "{}: the line height is {} percent and has to be {MIN_LINE_HEIGHT} to {MAX_LINE_HEIGHT}",
                self.slot, self.line_height
            ));
        }
        if self.letter_spacing.abs() > MAX_LETTER_SPACING
            || self.baseline_shift.abs() > MAX_BASELINE_SHIFT
        {
            return refuse(format!("{}: the spacing is out of range", self.slot));
        }
        if self.sample_text.chars().count() > MAX_SAMPLE_CHARS
            || self.extra_characters.chars().count() > MAX_EXTRA_CHARS
        {
            return refuse(format!("{}: the text is too long", self.slot));
        }
        Ok(())
    }

    /// Brings what can be out of range without harm into it: the weight and the effects.
    fn tidy(&mut self) -> Result<(), AppError> {
        self.font.family = self.font.family.trim().to_string();
        self.font.weight = self.font.weight.clamp(100, 900);
        self.line_height = (self.line_height * 10.0).round() / 10.0;
        let options = MassFxOptions {
            style: std::mem::take(&mut self.style),
            ..MassFxOptions::default()
        };
        self.style = normalize_options(options)
            .map_err(|message| AppError::ParseError(format!("{}: {message}", self.slot)))?
            .style;
        Ok(())
    }
}

/// A session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontConfig {
    pub format: String,
    pub schema: u32,
    /// Tells the fonts this session generated from those of another, in an output folder.
    pub id: String,
    pub fonts: Vec<FontEntry>,
}

/// A new id: random, so two sessions never share an output folder by accident.
pub fn new_id() -> String {
    format!("fonts-{:08x}", rand::random::<u32>())
}

impl FontConfig {
    pub fn new(fonts: Vec<FontEntry>) -> Self {
        Self {
            format: CONFIG_FORMAT.to_string(),
            schema: CONFIG_SCHEMA,
            id: new_id(),
            fonts,
        }
    }

    /// Why the session cannot be used, if it cannot.
    pub fn check(&self) -> Result<(), AppError> {
        if self.format != CONFIG_FORMAT {
            return refuse("this file is not a Font Maker config");
        }
        if self.schema == 0 || self.schema > CONFIG_SCHEMA {
            return refuse("this config was saved by a newer version of the app");
        }
        if !is_project_id(&self.id) {
            return refuse("the config has no valid id");
        }
        if self.fonts.is_empty() {
            return refuse("the config has no font in it");
        }
        let mut seen = HashSet::new();
        for font in &self.fonts {
            font.check()?;
            if !seen.insert(font.slot.as_str()) {
                return refuse(format!("{} is in the config twice", font.slot));
            }
        }
        Ok(())
    }

    /// The session ready to use: checked, every value in range, the fonts in the game's order.
    pub fn tidied(mut self) -> Result<Self, AppError> {
        self.check()?;
        for font in &mut self.fonts {
            font.tidy()?;
        }
        self.fonts.sort_by_key(|font| slot_order(&font.slot));
        Ok(self)
    }

    pub fn from_json(text: &str) -> Result<Self, AppError> {
        if text.len() as u64 > MAX_CONFIG_BYTES {
            return refuse("this file is too large to be a Font Maker config");
        }
        let value: serde_json::Value = serde_json::from_str(text).map_err(|_| {
            AppError::ParseError("this file is not a Font Maker config".to_string())
        })?;
        if value["format"].as_str() != Some(CONFIG_FORMAT) {
            return refuse("this file is not a Font Maker config");
        }
        if value["schema"]
            .as_u64()
            .is_some_and(|schema| schema > u64::from(CONFIG_SCHEMA))
        {
            return refuse("this config was saved by a newer version of the app");
        }
        let config: FontConfig = serde_json::from_value(value).map_err(|err| {
            AppError::ParseError(format!("this Font Maker config cannot be read: {err}"))
        })?;
        config.tidied()
    }

    /// The file's text: indented, so two versions of a config compare line by line.
    pub fn to_json(&self) -> Result<String, AppError> {
        self.check()?;
        let mut text = serde_json::to_string_pretty(self)
            .map_err(|err| AppError::ParseError(format!("the config cannot be written: {err}")))?;
        text.push('\n');
        Ok(text)
    }

    #[cfg(test)]
    pub fn font(&self, slot: &str) -> Option<&FontEntry> {
        self.fonts.iter().find(|font| font.slot == slot)
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::core::mass_fx::style::{Effect, StrokeEffect};

    pub fn entry(slot: &str, family: &str) -> FontEntry {
        FontEntry {
            slot: slot.to_string(),
            font: FontChoice::new(family, 700, false),
            size: 128,
            color: WHITE,
            preset: Some("big".to_string()),
            style: MassFxStyle {
                effects: vec![Effect::Stroke(StrokeEffect {
                    size: 5,
                    ..StrokeEffect::default()
                })],
                ..MassFxStyle::default()
            },
            sample_text: "LEVEL COMPLETE".to_string(),
            letter_spacing: 0,
            line_height: 101.6,
            baseline_shift: 0,
            extra_characters: String::new(),
        }
    }

    fn session() -> FontConfig {
        FontConfig::new(vec![
            entry("bigFont", "Some Font"),
            entry("goldFont", "Other Font"),
            entry("chatFont", "Some Font"),
        ])
    }

    #[test]
    fn a_config_is_read_back_as_it_was_saved() {
        let mut config = session();
        config.fonts[1].italic_and_more();
        let text = config.to_json().expect("written");
        assert!(text.ends_with("}\n"));
        assert!(text.contains(r#""format": "tm2-font-maker""#));
        assert!(text.contains(r#""family": "Other Font""#), "{text}");
        assert!(text.contains(r#""sampleText": "LEVEL COMPLETE""#), "{text}");
        assert!(
            !text.contains("path") && !text.contains(".ttf"),
            "a font is named, not stored"
        );
        let back = FontConfig::from_json(&text).expect("read");
        assert_eq!(back, config);
        assert_eq!(back.to_json().expect("written again"), text);
        assert_eq!(back.font("goldFont").map(|font| font.size), Some(96));
        assert!(back.font("gjFont01").is_none());
    }

    impl FontEntry {
        fn italic_and_more(&mut self) {
            self.font.italic = true;
            self.font.weight = 400;
            self.size = 96;
            self.color = [250, 200, 10];
            self.preset = None;
            self.letter_spacing = -4;
            self.line_height = 108.3;
            self.baseline_shift = 3;
            self.extra_characters = "éñ".to_string();
            self.sample_text = "New Best\n100%".to_string();
        }
    }

    #[test]
    fn a_config_of_an_older_app_gets_what_it_does_not_say() {
        let text = r#"{"format":"tm2-font-maker","schema":1,"id":"fonts-0000abcd","fonts":[
            {"slot":"chatFont","font":{"family":" Fine Sans "},"size":56,"lineHeight":116.12}]}"#;
        let config = FontConfig::from_json(text).expect("read");
        let font = &config.fonts[0];
        assert_eq!(font.font, FontChoice::new("Fine Sans", 400, false));
        assert_eq!(font.color, WHITE);
        assert_eq!(font.style, MassFxStyle::default());
        assert_eq!((font.letter_spacing, font.baseline_shift), (0, 0));
        assert_eq!(font.line_height, 116.1, "to a tenth");
        assert!(font.preset.is_none() && font.sample_text.is_empty());
    }

    #[test]
    fn the_fonts_of_a_session_are_in_the_games_order() {
        let config = FontConfig::new(vec![
            entry("gjFont12", "A"),
            entry("chatFont", "A"),
            entry("gjFont02", "A"),
            entry("bigFont", "A"),
        ]);
        let slots: Vec<String> = config
            .tidied()
            .expect("tidied")
            .fonts
            .into_iter()
            .map(|font| font.slot)
            .collect();
        assert_eq!(slots, ["bigFont", "chatFont", "gjFont02", "gjFont12"]);
    }

    #[test]
    fn what_is_not_a_config_is_refused_with_a_reason() {
        let refused = |text: &str| FontConfig::from_json(text).expect_err(text).to_string();
        assert!(refused("").contains("not a Font Maker config"));
        assert!(refused("{}").contains("not a Font Maker config"));
        assert!(
            refused(r#"{"format":"menu-maker","schema":1}"#).contains("not a Font Maker config")
        );
        let good = session().to_json().expect("written");
        let changed = |from: &str, to: &str| {
            assert!(good.contains(from), "{from}");
            refused(&good.replacen(from, to, 1))
        };
        assert!(changed(r#""schema": 1"#, r#""schema": 2"#).contains("newer version"));
        assert!(changed(r#""slot": "goldFont""#, r#""slot": "bigFont""#).contains("twice"));
        assert!(changed(r#""slot": "goldFont""#, r#""slot": "../goldFont""#)
            .contains("not a font of the game"));
        assert!(changed(r#""slot": "goldFont""#, r#""slot": "gjFont60""#)
            .contains("not a font of the game"));
        assert!(changed(r#""size": 128"#, r#""size": 4"#).contains("size"));
        assert!(changed(r#""size": 128"#, r#""size": 4000"#).contains("size"));
        assert!(changed(r#""lineHeight": 101.6"#, r#""lineHeight": 10"#).contains("line height"));
        assert!(
            changed(r#""family": "Other Font""#, r#""family": "  ""#).contains("no font is chosen")
        );
        assert!(changed(r#""letterSpacing": 0"#, r#""letterSpacing": 900"#).contains("spacing"));
        assert!(changed(r#""id": "fonts-"#, r#""id": "../fonts-"#).contains("id"));
        let mut empty = session();
        empty.fonts.clear();
        assert!(empty.to_json().is_err());
        let big = format!("{}{}", good, " ".repeat(MAX_CONFIG_BYTES as usize));
        assert!(refused(&big).contains("too large"));
    }

    #[test]
    fn effects_out_of_range_are_brought_into_it() {
        let mut config = session();
        if let Effect::Stroke(stroke) = &mut config.fonts[0].style.effects[0] {
            stroke.size = 60_000;
            stroke.opacity = 250;
        }
        config.fonts[0].font.weight = 5;
        let tidy = config.tidied().expect("tidied");
        let Effect::Stroke(stroke) = &tidy.fonts[0].style.effects[0] else {
            panic!("a stroke");
        };
        assert_eq!((stroke.size, stroke.opacity), (250, 100));
        assert_eq!(tidy.fonts[0].font.weight, 100);
        // More strokes than Photoshop has rows for is refused.
        let mut many = session();
        many.fonts[0].style.effects = vec![Effect::Stroke(StrokeEffect::default()); 40];
        assert!(many.tidied().is_err());
    }

    #[test]
    fn a_font_has_its_slots_characters_and_the_extra_ones_once() {
        let mut font = entry("gjFont14", "A");
        let own = font.characters();
        assert_eq!(own.len(), 70);
        assert!(!own.contains(&'a'), "this level font has no small letters");
        font.extra_characters = "zaaé\u{1F600}\n A".to_string();
        let characters = font.characters();
        assert_eq!(characters.len(), 73);
        assert_eq!(
            &characters[70..],
            ['a', 'z', 'é'],
            "rising, after the slot's own"
        );
        assert_eq!(&characters[..70], &own[..]);
        assert_eq!(new_id().len(), "fonts-".len() + 8);
        assert!(is_project_id(&new_id()));
    }
}
