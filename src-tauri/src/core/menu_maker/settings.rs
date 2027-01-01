//! What can be set for a button, and the three states every setting has.
//!
//! The same settings exist in every layer: the whole menu, a family, a kind, a group of the
//! user's and a single button. A layer says nothing about a setting ([`Setting::Inherit`]), gives
//! it a value ([`Setting::Set`]) or says that the button has none ([`Setting::Clear`]).
//! [`super::resolver`] decides which layer a button gets each setting from.
//!
//! In a file an inherited setting is absent, and "none" is `{ "none": true }`. Keys this version
//! does not know are kept and written back, so an older app does not damage a newer project.

use std::collections::BTreeMap;

use serde::de::DeserializeOwned;
use serde::ser::SerializeMap;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;

use super::catalog::{ButtonMode, ButtonState, Shape};
use super::menu_fx::MenuFxSettings;
use super::Rgb;

/// One setting in one layer.
#[derive(Debug, Clone, PartialEq, Default)]
pub enum Setting<T> {
    /// The layer says nothing: a weaker layer decides.
    #[default]
    Inherit,
    Set(T),
    /// Deliberately nothing, whatever a weaker layer says.
    Clear,
}

impl<T> Setting<T> {
    pub fn is_inherit(&self) -> bool {
        matches!(self, Setting::Inherit)
    }

    /// `None` when inherited, `Some(None)` for "none", `Some(Some(value))` when set.
    pub fn stated(&self) -> Option<Option<&T>> {
        match self {
            Setting::Inherit => None,
            Setting::Clear => Some(None),
            Setting::Set(value) => Some(Some(value)),
        }
    }
}

impl<T: Serialize> Serialize for Setting<T> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            // A struct leaves an inherited setting out; this is only for a setting on its own.
            Setting::Inherit => serializer.serialize_none(),
            Setting::Clear => {
                let mut map = serializer.serialize_map(Some(1))?;
                map.serialize_entry("none", &true)?;
                map.end()
            }
            Setting::Set(value) => value.serialize(serializer),
        }
    }
}

impl<'de, T: DeserializeOwned> Deserialize<'de> for Setting<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = Value::deserialize(deserializer)?;
        if value.is_null() {
            return Ok(Setting::Inherit);
        }
        let is_none = value
            .as_object()
            .is_some_and(|map| map.len() == 1 && map.get("none") == Some(&Value::Bool(true)));
        if is_none {
            return Ok(Setting::Clear);
        }
        serde_json::from_value(value)
            .map(Setting::Set)
            .map_err(serde::de::Error::custom)
    }
}

/// Which symbol a button has.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SymbolChoice {
    /// The preset symbol of the button: the symbol of its meaning in the chosen symbol set.
    Preset,
    /// A bundled symbol, as `set:name`.
    Bundled(String),
    /// A symbol the user added, by its id in the library.
    User(String),
}

const PRESET_CHOICE: &str = "preset";
const USER_PREFIX: &str = "user:";

impl SymbolChoice {
    pub fn parse(text: &str) -> Option<Self> {
        if text == PRESET_CHOICE {
            return Some(SymbolChoice::Preset);
        }
        if let Some(id) = text.strip_prefix(USER_PREFIX) {
            return is_asset_id(id).then(|| SymbolChoice::User(id.to_string()));
        }
        let (set, name) = text.split_once(':')?;
        let plain = |part: &str, more: &str| {
            !part.is_empty()
                && part.len() <= 96
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || more.as_bytes().contains(&byte))
        };
        (plain(set, "-") && plain(name, "-_/")).then(|| SymbolChoice::Bundled(text.to_string()))
    }

    pub fn to_text(&self) -> String {
        match self {
            SymbolChoice::Preset => PRESET_CHOICE.to_string(),
            SymbolChoice::Bundled(id) => id.clone(),
            SymbolChoice::User(id) => format!("{USER_PREFIX}{id}"),
        }
    }
}

impl Serialize for SymbolChoice {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_text())
    }
}

impl<'de> Deserialize<'de> for SymbolChoice {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        SymbolChoice::parse(&text)
            .ok_or_else(|| serde::de::Error::custom(format!("`{text}` does not name a symbol")))
    }
}

/// An id in the user's library: the SHA-256 of the file, as 64 hex digits.
pub fn is_asset_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Flip {
    #[default]
    None,
    Horizontal,
    Vertical,
    Both,
}

/// A line around the letters of a label.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelStroke {
    pub color: Rgb,
    /// As a share of the letter height, 0 to 0.5.
    pub width: f32,
}

/// A shadow behind the letters of a label.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelShadow {
    pub color: Rgb,
    /// 0 to 1.
    pub opacity: f32,
    /// Right and down, as shares of the letter height, each -1 to 1.
    pub offset: [f32; 2],
    /// Softness, as a share of the letter height, 0 to 0.5.
    pub blur: f32,
}

fn no_shapes(shapes: &BTreeMap<Shape, Setting<String>>) -> bool {
    shapes.values().all(Setting::is_inherit)
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TemplateSettings {
    /// One template, whatever the button's shape. Beats `shapes` in the same layer.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub id: Setting<String>,
    /// A template for each shape: a template set.
    #[serde(skip_serializing_if = "no_shapes")]
    pub shapes: BTreeMap<Shape, Setting<String>>,
    /// The state whose art of the template is used. Inherited or none: the button's own state.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub variant: Setting<ButtonState>,
    /// How much of the button the template's face covers: 1 is the size the game's own buttons
    /// have. 0.1 to 2.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub scale: Setting<f32>,
    /// The color the template's own colors are multiplied by, the way the game tints a sprite:
    /// what is white takes the color, what is black stays black. None: no tint.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub tint: Setting<Rgb>,
    /// Degrees the template's colors are turned around the color wheel. -180 to 180.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub hue: Setting<f32>,
    /// More or less saturation: -1 is gray, 1 the most there is. Gray stays gray.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub saturation: Setting<f32>,
    /// Toward white or toward black: -1 is black, 1 white.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub brightness: Setting<f32>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SymbolSettings {
    /// The symbol set a preset symbol is taken from.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub set: Setting<String>,
    /// The symbol. None: the button has no symbol.
    #[serde(rename = "ref", skip_serializing_if = "Setting::is_inherit")]
    pub choice: Setting<SymbolChoice>,
    /// 1 fills the template's symbol box. 0.1 to 4.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub scale: Setting<f32>,
    /// Room kept free on every side of the symbol box, as a share of the box. 0 to 0.45.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub padding: Setting<f32>,
    /// Right and down from the box's own place, as shares of the template's face. Each -1 to 1.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub offset: Setting<[f32; 2]>,
    /// Degrees clockwise.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub rotation: Setting<f32>,
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub flip: Setting<Flip>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct LabelSettings {
    /// The words on the button, with `\n` between lines. None: no label.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub text: Setting<String>,
    /// The family name of a font installed on the computer.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub font: Setting<String>,
    /// 100 to 900; 400 is regular and 700 bold.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub weight: Setting<u16>,
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub italic: Setting<bool>,
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub color: Setting<Rgb>,
    /// 1 fills the template's label box. 0.1 to 4.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub scale: Setting<f32>,
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub stroke: Setting<LabelStroke>,
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub shadow: Setting<LabelShadow>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
}

/// Everything one layer says.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct LayerSettings {
    /// What is drawn. None is the same as `keepOriginal`.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub mode: Setting<ButtonMode>,
    #[serde(skip_serializing_if = "is_default")]
    pub template: TemplateSettings,
    /// Written as `icon` before symbols had this name; that key is still read.
    #[serde(alias = "icon", skip_serializing_if = "is_default")]
    pub symbol: SymbolSettings,
    /// The color of the symbol. None: the symbol keeps its own colors.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub tint: Setting<Rgb>,
    #[serde(skip_serializing_if = "is_default")]
    pub label: LabelSettings,
    /// The layer effects on the template and on the symbol, each effect a setting of its own.
    #[serde(skip_serializing_if = "is_default")]
    pub menu_fx: MenuFxSettings,
    /// A finished picture of the user's that is the button, for the `customArt` mode.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub art: Setting<String>,
    /// Settings for the buttons in one state, such as `off`. In this layer they beat the settings
    /// above; a stronger layer still beats them.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub states: BTreeMap<ButtonState, LayerSettings>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

pub const MAX_LABEL_CHARS: usize = 80;
/// A label is split into lines with `\n`.
pub const MAX_LABEL_LINES: usize = 4;
pub const MAX_FONT_NAME_CHARS: usize = 120;

fn check_number(name: &str, setting: &Setting<f32>) -> Result<(), String> {
    match setting {
        Setting::Set(value) if !value.is_finite() => Err(format!("{name} is not a number")),
        _ => Ok(()),
    }
}

fn check_asset(name: &str, setting: &Setting<String>) -> Result<(), String> {
    match setting {
        Setting::Set(id) if !is_asset_id(id) => {
            Err(format!("{name} is not the id of a file in the library"))
        }
        _ => Ok(()),
    }
}

fn check_text(name: &str, setting: &Setting<String>, max_chars: usize) -> Result<(), String> {
    let Setting::Set(text) = setting else {
        return Ok(());
    };
    if text.chars().count() > max_chars {
        return Err(format!("{name} is longer than {max_chars} characters"));
    }
    if text
        .chars()
        .any(|character| character.is_control() && character != '\n')
    {
        return Err(format!("{name} has a character that cannot be drawn"));
    }
    Ok(())
}

impl LayerSettings {
    /// True when the layer says nothing at all and holds no unknown keys.
    pub fn is_empty(&self) -> bool {
        *self == LayerSettings::default()
    }

    /// Drops what says nothing: template shapes and effects that inherit, and state blocks that
    /// are empty.
    pub fn tidy(&mut self) {
        self.template.shapes.retain(|_, id| !id.is_inherit());
        self.menu_fx.tidy();
        for block in self.states.values_mut() {
            block.tidy();
        }
        self.states.retain(|_, block| !block.is_empty());
    }

    /// Why the layer cannot be used, in words for the user.
    pub fn check(&self) -> Result<(), String> {
        self.check_block()?;
        for block in self.states.values() {
            if !block.states.is_empty() {
                return Err("a state's settings cannot have states of their own".to_string());
            }
            block.check_block()?;
        }
        Ok(())
    }

    fn check_block(&self) -> Result<(), String> {
        check_asset("the template", &self.template.id)?;
        for id in self.template.shapes.values() {
            check_asset("a shape's template", id)?;
        }
        check_asset("the custom art", &self.art)?;
        if let Setting::Set(set) = &self.symbol.set {
            if set.is_empty() || set.len() > 64 {
                return Err("the symbol set has no usable name".to_string());
            }
        }
        check_number("the template scale", &self.template.scale)?;
        check_number("the template hue", &self.template.hue)?;
        check_number("the template saturation", &self.template.saturation)?;
        check_number("the template brightness", &self.template.brightness)?;
        check_number("the symbol scale", &self.symbol.scale)?;
        check_number("the symbol padding", &self.symbol.padding)?;
        check_number("the symbol rotation", &self.symbol.rotation)?;
        if let Setting::Set(offset) = &self.symbol.offset {
            if offset.iter().any(|value| !value.is_finite()) {
                return Err("the symbol offset is not a number".to_string());
            }
        }
        check_text("the label", &self.label.text, MAX_LABEL_CHARS)?;
        if let Setting::Set(text) = &self.label.text {
            if text.split('\n').count() > MAX_LABEL_LINES {
                return Err(format!("the label has more than {MAX_LABEL_LINES} lines"));
            }
        }
        check_text("the font name", &self.label.font, MAX_FONT_NAME_CHARS)?;
        if matches!(&self.label.font, Setting::Set(font) if font.contains('\n')) {
            return Err("the font name has a line break".to_string());
        }
        check_number("the label scale", &self.label.scale)?;
        if let Setting::Set(stroke) = &self.label.stroke {
            if !stroke.width.is_finite() {
                return Err("the label's stroke width is not a number".to_string());
            }
        }
        if let Setting::Set(shadow) = &self.label.shadow {
            let numbers = [
                shadow.opacity,
                shadow.blur,
                shadow.offset[0],
                shadow.offset[1],
            ];
            if numbers.iter().any(|value| !value.is_finite()) {
                return Err("the label's shadow has a value that is not a number".to_string());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::core::mass_fx::style::EffectKind;
    use crate::core::menu_maker::menu_fx::{EffectSlot, FxStack};

    #[test]
    fn a_setting_is_absent_a_value_or_none_in_a_file() {
        let layer: LayerSettings = serde_json::from_value(json!({
            "tint": "#FF4D4D",
            "symbol": { "ref": { "none": true }, "scale": 1.25 },
            "menuFx": { "template": { "effects": { "dropShadow": { "none": true } } } },
            "label": { "text": null }
        }))
        .expect("layer");
        assert_eq!(layer.tint, Setting::Set(Rgb([255, 77, 77])));
        assert_eq!(layer.symbol.choice, Setting::Clear);
        assert_eq!(layer.symbol.scale, Setting::Set(1.25));
        assert_eq!(layer.symbol.set, Setting::Inherit);
        assert_eq!(
            layer.menu_fx.template.effects[&EffectSlot::first(EffectKind::DropShadow)],
            Setting::Clear
        );
        assert_eq!(layer.menu_fx.symbol, FxStack::default());
        assert_eq!(layer.label.text, Setting::Inherit);
        assert_eq!(layer.mode, Setting::Inherit);

        // Written back, an inherited setting is absent again.
        assert_eq!(
            serde_json::to_value(&layer).expect("json"),
            json!({
                "tint": "#FF4D4D",
                "symbol": { "ref": { "none": true }, "scale": 1.25 },
                "menuFx": { "template": { "effects": { "dropShadow": { "none": true } } } }
            })
        );
        assert_eq!(
            serde_json::to_value(LayerSettings::default()).expect("json"),
            json!({})
        );
        assert!(LayerSettings::default().is_empty());
    }

    #[test]
    fn the_colors_of_a_template_are_settings_like_the_others() {
        let layer: LayerSettings = serde_json::from_value(json!({
            "template": {
                "tint": "#3A7BFF",
                "hue": -120,
                "saturation": { "none": true },
                "brightness": 0.25
            }
        }))
        .expect("layer");
        assert_eq!(layer.template.tint, Setting::Set(Rgb([58, 123, 255])));
        assert_eq!(layer.template.hue, Setting::Set(-120.0));
        assert_eq!(layer.template.saturation, Setting::Clear);
        assert_eq!(layer.template.brightness, Setting::Set(0.25));
        assert_eq!(layer.check(), Ok(()));
        assert_eq!(
            serde_json::to_value(&layer).expect("json"),
            json!({
                "template": {
                    "tint": "#3A7BFF",
                    "hue": -120.0,
                    "saturation": { "none": true },
                    "brightness": 0.25
                }
            })
        );

        // A project from before the colors has none of them, and is written back as it was.
        let before: LayerSettings =
            serde_json::from_value(json!({ "template": { "scale": 0.5 } })).expect("layer");
        assert!(before.template.tint.is_inherit());
        assert!(before.template.hue.is_inherit());
        assert!(before.template.saturation.is_inherit());
        assert!(before.template.brightness.is_inherit());
        assert_eq!(
            serde_json::to_value(&before).expect("json"),
            json!({ "template": { "scale": 0.5 } })
        );

        assert!(
            serde_json::from_value::<LayerSettings>(json!({ "template": { "tint": "blue" } }))
                .is_err()
        );
    }

    #[test]
    fn none_is_only_the_exact_marker() {
        // `none: false` and a marker with more in it are values, and not ones a color can be.
        for wrong in [json!({ "none": false }), json!({ "none": true, "x": 1 })] {
            assert!(serde_json::from_value::<Setting<Rgb>>(wrong).is_err());
        }
        assert_eq!(
            serde_json::from_value::<Setting<Rgb>>(json!({ "none": true })).expect("none"),
            Setting::Clear
        );
        assert_eq!(
            serde_json::to_value(Setting::<Rgb>::Clear).expect("json"),
            json!({ "none": true })
        );
        assert_eq!(
            serde_json::to_value(Setting::<Rgb>::Inherit).expect("json"),
            Value::Null
        );
    }

    #[test]
    fn a_symbol_is_named_as_preset_a_bundled_symbol_or_a_file_of_the_user() {
        let user = "ab".repeat(32);
        for (text, choice) in [
            ("preset", SymbolChoice::Preset),
            (
                "lucide:rocket",
                SymbolChoice::Bundled("lucide:rocket".to_string()),
            ),
            (
                "game-icons:lorc/daemon-skull",
                SymbolChoice::Bundled("game-icons:lorc/daemon-skull".to_string()),
            ),
            (&format!("user:{user}"), SymbolChoice::User(user.clone())),
        ] {
            assert_eq!(SymbolChoice::parse(text), Some(choice.clone()), "{text}");
            assert_eq!(choice.to_text(), text);
        }
        for wrong in [
            "",
            "rocket",
            "user:abc",
            "lucide:",
            ":x",
            "a:b c",
            "a:../b",
            "user:ABCD",
        ] {
            assert_eq!(SymbolChoice::parse(wrong), None, "{wrong}");
        }
        assert!(serde_json::from_value::<SymbolChoice>(json!("a:../b")).is_err());
    }

    #[test]
    fn keys_this_version_does_not_know_are_kept() {
        let file = json!({
            "tint": "#000000",
            "futureSetting": { "a": [1, 2] },
            "symbol": { "set": "lucide", "glow": true },
            "template": { "id": "cd".repeat(32), "blend": "screen" },
            "label": { "font": "Pusab", "kerning": 0.1 },
            "menuFx": { "badge": "ring", "symbol": { "later": [1] } },
            "states": { "off": { "tint": "#808080", "later": 1 } }
        });
        let layer: LayerSettings = serde_json::from_value(file.clone()).expect("layer");
        assert_eq!(layer.extra["futureSetting"], json!({ "a": [1, 2] }));
        assert_eq!(layer.states[&ButtonState::Off].extra["later"], json!(1));
        assert_eq!(serde_json::to_value(&layer).expect("json"), file);
    }

    #[test]
    fn a_layer_that_cannot_be_used_says_why() {
        let check = |value: Value| {
            serde_json::from_value::<LayerSettings>(value)
                .expect("layer")
                .check()
        };
        assert_eq!(
            check(json!({ "tint": "#FFFFFF", "states": { "off": { "tint": "#000000" } } })),
            Ok(())
        );
        assert!(check(json!({ "template": { "id": "abc" } })).is_err());
        assert!(check(json!({ "template": { "shapes": { "circle": "../x" } } })).is_err());
        assert!(check(json!({ "art": "x" })).is_err());
        assert!(check(json!({ "label": { "text": "a".repeat(81) } })).is_err());
        assert!(check(json!({ "label": { "text": "a\tb" } })).is_err());
        assert!(check(json!({ "label": { "text": "a\nb" } })).is_ok());
        assert!(check(json!({ "label": { "text": "a\nb\nc\nd\ne" } })).is_err());
        assert!(check(json!({ "label": { "font": "a\nb" } })).is_err());
        assert!(check(json!({ "label": { "text": "é".repeat(80) } })).is_ok());
        assert!(check(
            json!({ "states": { "off": { "states": { "on": { "tint": "#000000" } } } } })
        )
        .is_err());
        assert!(check(json!({ "states": { "off": { "art": "x" } } })).is_err());

        // An effect the app does not have, or one under another effect's name, is not read.
        for wrong in [
            json!({ "menuFx": { "symbol": { "effects": { "sparkle": {} } } } }),
            json!({ "menuFx": { "symbol": { "effects": { "stroke": { "type": "satin" } } } } }),
            json!({ "menuFx": { "symbol": { "effects": { "stroke#11": {} } } } }),
        ] {
            assert!(serde_json::from_value::<LayerSettings>(wrong).is_err());
        }
    }

    #[test]
    fn tidying_drops_what_says_nothing() {
        let mut layer: LayerSettings = serde_json::from_value(json!({
            "template": { "shapes": { "circle": null, "long": { "none": true } } },
            "menuFx": { "symbol": { "effects": { "stroke": null } } },
            "states": { "off": {}, "on": { "tint": "#111111" } }
        }))
        .expect("layer");
        layer.tidy();
        assert_eq!(
            serde_json::to_value(&layer).expect("json"),
            json!({
                "template": { "shapes": { "long": { "none": true } } },
                "states": { "on": { "tint": "#111111" } }
            })
        );
    }
}
