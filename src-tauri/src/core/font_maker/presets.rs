//! Starter presets: a size and effects that come close to the look of the game's own fonts.
//!
//! The numbers are measured on the game's fonts at UHD (docs/app/font-maker.md, 1.7): how large
//! they are set, how thick their outline is, how far and how dark their shadow falls, and the
//! two colors of the gold one. A preset is numbers only. It holds no font and no picture of the
//! game, and it sets the user's own font to them.

use serde::Serialize;

use super::config::{FontConfig, FontEntry};
use super::face::{FontChoice, FontList};
use super::slots::{self, BIG_FONT, CHAT_FONT, DEFAULT_SLOTS, GOLD_FONT};
use crate::core::mass_fx::style::{
    BlendMode, Effect, Gradient, GradientFill, GradientOverlayEffect, MassFxStyle, Rgb,
    ShadowEffect, StrokeEffect, StrokePosition,
};

pub const BIG_PRESET: &str = "big";
pub const GOLD_PRESET: &str = "gold";
pub const CHAT_PRESET: &str = "chat";
pub const LEVEL_PRESET: &str = "level";

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/// The gold font's two colors: orange at the top of a letter, yellow at its bottom.
const GOLD_TOP: Rgb = [253, 159, 10];
const GOLD_BOTTOM: Rgb = [255, 227, 72];
/// How wide the blur of a preset's shadow is, in UHD pixels: with it the shadow fades over
/// about as many pixels as the game's does.
const SHADOW_SOFT_EDGE: u16 = 4;

/// A starter preset.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: &'static str,
    /// The slot whose look it comes close to. `gjFont01` stands for every level font.
    pub slot: &'static str,
    /// The font size at UHD.
    pub size: u16,
    pub color: Rgb,
    /// The height of a line as a percentage of the size.
    pub line_height: f32,
    pub style: MassFxStyle,
}

/// A black line around the letters.
fn outline(size: u16) -> Effect {
    Effect::Stroke(StrokeEffect {
        size,
        position: StrokePosition::Outside,
        color: BLACK,
        ..StrokeEffect::default()
    })
}

/// The shadow of the game's fonts: the letter with its outline again, in black at `opacity`
/// percent, moved `distance` pixels to the lower right, with a soft edge.
///
/// A layer style casts its shadow from the letter without the outline, so the shadow first
/// grows by as much as the outline is thick (`Spread`) and only the rest of its `Size` is
/// blur. Without that the outline covers all of it but a faint rim. Measured on the game's
/// fonts at UHD (docs/app/font-maker.md, 1.7): past the outline the shadow keeps its full shade
/// for about 3 pixels in `bigFont` and 2 in `goldFont`, then fades over about 5, to the right
/// and below alike, and no shadow shows to the left or above.
fn shadow(opacity: u8, distance: u16, outline: u16) -> Effect {
    let size = outline + SHADOW_SOFT_EDGE;
    Effect::DropShadow(ShadowEffect {
        blend_mode: BlendMode::Normal,
        color: BLACK,
        opacity,
        // The light comes from the upper left: the shadow falls as far down as to the right.
        angle: 135,
        use_global_light: false,
        distance,
        // The share of the size that is the outline's thickness, in whole percent.
        spread: ((u32::from(outline) * 100 + u32::from(size) / 2) / u32::from(size)) as u8,
        size,
        ..ShadowEffect::default()
    })
}

/// The line of the game's own font of a slot as a percentage of its size, to a tenth.
fn line_height_of(slot: &str) -> f32 {
    (slots::line_shape(slot).line_height * 1000.0).round() / 10.0
}

/// Every preset, in the order they are shown.
pub fn presets() -> Vec<Preset> {
    vec![
        // bigFont: size 128, a 5 pixel outline, and a shadow of 40 percent that is 6 pixels to
        // the right and 6 down (8 along the diagonal).
        Preset {
            id: BIG_PRESET,
            slot: BIG_FONT,
            size: 128,
            color: WHITE,
            line_height: line_height_of(BIG_FONT),
            style: MassFxStyle {
                effects: vec![outline(5), shadow(40, 8, 5)],
                ..MassFxStyle::default()
            },
        },
        // goldFont: size 96, a 3 pixel outline, a shadow of 29 percent that is 4 pixels to the
        // right and 4 down (5 along the diagonal), and each letter goes from orange at its top
        // to yellow at its bottom.
        Preset {
            id: GOLD_PRESET,
            slot: GOLD_FONT,
            size: 96,
            color: WHITE,
            line_height: line_height_of(GOLD_FONT),
            style: MassFxStyle {
                effects: vec![
                    outline(3),
                    Effect::GradientOverlay(GradientOverlayEffect {
                        fill: GradientFill {
                            // At 90 degrees a gradient runs from the bottom to the top.
                            gradient: Gradient::two_colors(GOLD_BOTTOM, GOLD_TOP),
                            align_with_layer: true,
                            angle: 90,
                            ..GradientFill::default()
                        },
                        ..GradientOverlayEffect::default()
                    }),
                    shadow(29, 5, 3),
                ],
                ..MassFxStyle::default()
            },
        },
        // chatFont: size 56, plain white.
        Preset {
            id: CHAT_PRESET,
            slot: CHAT_FONT,
            size: 56,
            color: WHITE,
            line_height: line_height_of(CHAT_FONT),
            style: MassFxStyle::default(),
        },
        // The level fonts: the look of bigFont at the size most of them have.
        Preset {
            id: LEVEL_PRESET,
            slot: "gjFont01",
            size: 128,
            color: WHITE,
            line_height: line_height_of("gjFont01"),
            style: MassFxStyle {
                effects: vec![outline(5), shadow(40, 8, 5)],
                ..MassFxStyle::default()
            },
        },
    ]
}

/// The preset a slot starts with.
pub fn preset_of_slot(slot: &str) -> Preset {
    let id = match slot {
        BIG_FONT => BIG_PRESET,
        GOLD_FONT => GOLD_PRESET,
        CHAT_FONT => CHAT_PRESET,
        _ => LEVEL_PRESET,
    };
    presets()
        .into_iter()
        .find(|preset| preset.id == id)
        .expect("every slot has a preset")
}

/// Fonts a slot starts with: the first that is installed. Heavy, rounded ones for the titles
/// and a plain one for the chat, none of them the game's. "Pusab" is there for a user who has
/// installed it.
const TITLE_FAMILIES: [&str; 14] = [
    "Pusab",
    "Lilita One",
    "Titan One",
    "Fredoka One",
    "Fredoka",
    "Baloo 2",
    "Arial Rounded MT Bold",
    "Arial Black",
    "Impact",
    "Verdana",
    "Arial",
    "Helvetica Neue",
    "DejaVu Sans",
    "Liberation Sans",
];
const CHAT_FAMILIES: [&str; 9] = [
    "Helvetica Neue",
    "Helvetica",
    "Arial",
    "Segoe UI",
    "Roboto",
    "Noto Sans",
    "Open Sans",
    "DejaVu Sans",
    "Liberation Sans",
];

/// The text a slot's preview starts with.
pub fn sample_text_of(slot: &str) -> &'static str {
    match slot {
        BIG_FONT => "LEVEL COMPLETE\nPractice Mode\n0123456789",
        GOLD_FONT => "LEVEL COMPLETE\nNew Best 100%",
        CHAT_FONT => "Practice Mode\nThe quick brown fox jumps over the lazy dog",
        _ => "Nova Circuit 100%\nABCDEFG 0123456789",
    }
}

/// The font a slot starts with: `None` when no font is installed.
pub fn starting_font(slot: &str, list: &FontList) -> Option<FontChoice> {
    let (families, weight): (&[&str], u16) = match slot {
        CHAT_FONT => (&CHAT_FAMILIES, 400),
        _ => (&TITLE_FAMILIES, 700),
    };
    families
        .iter()
        .find(|family| list.is_installed(family))
        .map(|family| family.to_string())
        .or_else(|| list.families().first().map(|family| family.name.clone()))
        .map(|family| FontChoice::new(&family, weight, false))
}

/// A slot as it is when it joins a session: its preset, set in `font`.
pub fn starting_entry(slot: &str, font: FontChoice) -> FontEntry {
    let preset = preset_of_slot(slot);
    FontEntry {
        slot: slot.to_string(),
        font,
        size: preset.size,
        color: preset.color,
        preset: Some(preset.id.to_string()),
        style: preset.style,
        sample_text: sample_text_of(slot).to_string(),
        letter_spacing: 0,
        line_height: preset.line_height,
        baseline_shift: 0,
        extra_characters: String::new(),
    }
}

/// A new session: the three main fonts, and no level font. `None` when no font is installed.
pub fn new_session(list: &FontList) -> Option<FontConfig> {
    let fonts = DEFAULT_SLOTS
        .iter()
        .map(|slot| Some(starting_entry(slot, starting_font(slot, list)?)))
        .collect::<Option<Vec<FontEntry>>>()?;
    Some(FontConfig::new(fonts))
}

#[cfg(test)]
mod tests {
    use super::super::face::font_list;
    use super::*;
    use crate::core::mass_fx::render::style_is_identity;

    #[test]
    fn the_presets_are_the_measured_sizes_and_effects() {
        let presets = presets();
        let ids: Vec<&str> = presets.iter().map(|preset| preset.id).collect();
        assert_eq!(ids, ["big", "gold", "chat", "level"]);
        let sizes: Vec<u16> = presets.iter().map(|preset| preset.size).collect();
        assert_eq!(
            sizes,
            [128, 96, 56, 128],
            "the sizes of the game's own files at UHD"
        );
        let lines: Vec<f32> = presets.iter().map(|preset| preset.line_height).collect();
        assert_eq!(lines, [101.6, 108.3, 116.1, 117.2]);
        // The lines of the game's own fonts at UHD: 130, 104, 65 and 150 pixels.
        let pixels: Vec<f32> = presets
            .iter()
            .map(|preset| (f32::from(preset.size) * preset.line_height / 100.0).round())
            .collect();
        assert_eq!(pixels, [130.0, 104.0, 65.0, 150.0]);
        let kinds = |preset: &Preset| -> Vec<String> {
            preset
                .style
                .effects
                .iter()
                .map(|effect| format!("{:?}", effect.kind()))
                .collect()
        };
        assert_eq!(kinds(&presets[0]), ["Stroke", "DropShadow"]);
        assert_eq!(
            kinds(&presets[1]),
            ["Stroke", "GradientOverlay", "DropShadow"]
        );
        assert!(
            style_is_identity(&presets[2].style),
            "the chat font is plain"
        );
        assert_eq!(kinds(&presets[3]), kinds(&presets[0]));
        for preset in &presets {
            assert!(slots::is_slot(preset.slot));
            assert!(preset.style.effects.iter().all(Effect::enabled));
        }
        for slot in slots::all_slots() {
            let preset = preset_of_slot(&slot);
            let expected = match slot.as_str() {
                "bigFont" => "big",
                "goldFont" => "gold",
                "chatFont" => "chat",
                _ => "level",
            };
            assert_eq!(preset.id, expected, "{slot}");
        }
    }

    #[test]
    fn a_new_session_is_the_three_main_fonts_and_no_level_font() {
        let list = font_list();
        let Some(session) = new_session(list) else {
            assert!(
                list.families().is_empty(),
                "no session only when no font is installed"
            );
            return;
        };
        let slots: Vec<&str> = session
            .fonts
            .iter()
            .map(|font| font.slot.as_str())
            .collect();
        assert_eq!(slots, ["bigFont", "goldFont", "chatFont"]);
        session.check().expect("a new session is valid");
        for font in &session.fonts {
            assert!(list.is_installed(&font.font.family), "{}", font.font.family);
            assert_eq!(font.preset.as_deref(), Some(preset_of_slot(&font.slot).id));
            assert!(!font.sample_text.is_empty());
            assert!(font.extra_characters.is_empty());
        }
        let other = new_session(list).expect("another");
        assert_ne!(other.id, session.id, "two sessions never share an id");
    }

    /// Font Maker keeps no styles of its own: the effects of a font are saved to the library
    /// Mass FX, Icon FX and Menu Maker read (`menu_maker::styles`), and a style of that library
    /// becomes the effects of a font. Both ways the style has to arrive as it was.
    #[test]
    fn the_effects_of_a_font_are_a_style_of_the_shared_library_and_back() {
        use crate::core::mass_fx::style::EffectKind;
        use crate::core::menu_maker::styles::{list_styles, save_style};
        use crate::core::menu_maker::test_support::TempDir;

        let dir = TempDir::new("font-maker-styles");
        // From a font to the library: no value of a preset's effects is changed on the way.
        for preset in presets() {
            let saved = save_style(dir.path(), None, preset.id, &preset.style).expect("saved");
            assert_eq!(saved.style, preset.style, "{}", preset.id);
        }
        // What another tool may have saved: every kind of effect there is.
        let every_kind = MassFxStyle {
            effects: EffectKind::ALL.map(Effect::with_defaults).to_vec(),
            ..MassFxStyle::default()
        };
        save_style(dir.path(), None, "Every effect", &every_kind).expect("saved");
        let library = list_styles(dir.path());
        assert_eq!(library.len(), presets().len() + 1);

        // From the library to a font: the config takes the style as it is, and keeps the rest
        // of the font.
        let own = starting_entry(CHAT_FONT, FontChoice::new("Some Font", 400, false));
        for saved in library {
            let mut entry = own.clone();
            entry.style = saved.style.clone();
            let config = FontConfig::new(vec![entry])
                .tidied()
                .unwrap_or_else(|why| panic!("{}: {why:?}", saved.name));
            let text = config.to_json().expect("written");
            let back = FontConfig::from_json(&text).expect("read");
            assert_eq!(back.fonts[0].style, saved.style, "{}", saved.name);
            let mut rest = back.fonts[0].clone();
            rest.style = own.style.clone();
            assert_eq!(rest, own, "{}", saved.name);
        }
    }

    #[test]
    fn a_preset_holds_nothing_of_the_game() {
        // Numbers and colors only: no font name, no file, no picture.
        let text = serde_json::to_string(&presets()).expect("json");
        for word in [
            "Pusab",
            "Helvetica",
            "FONT0",
            ".png",
            ".fnt",
            "face",
            "family",
        ] {
            assert!(!text.contains(word), "{word}");
        }
    }
}
