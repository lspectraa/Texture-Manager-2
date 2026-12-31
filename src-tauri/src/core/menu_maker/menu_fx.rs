//! Menu FX: layer effects on the two parts of a button.
//!
//! Menu FX is the app's one layer-effects feature, the effects that Mass FX and the Icon FX tab
//! of the icon editor draw: Bevel & Emboss, Stroke, Inner Shadow, Inner Glow, Satin, the three
//! overlays, Outer Glow and Drop Shadow, with Blending Options. Menu Maker adds nothing to that
//! set and draws with the same code ([`crate::core::mass_fx`]).
//!
//! A button has two stacks of effects that know nothing of each other: one on its **template**
//! and one on its **icon** (the icon and the label, which are what is put on the template).
//!
//! **Every effect is a setting of its own.** A layer (the whole menu, a family, a kind, a group,
//! one button) says nothing about an effect, sets it, or says the button has none of it, and
//! [`super::resolver`] decides each effect separately. A button that changes its Stroke still
//! gets the Drop Shadow of the whole menu. This replaces the whole-style `massFx.button` and
//! `massFx.icon` of the first analysis (Spectra, 2026-12-31: "Menu FX inherits per effect, each
//! effect can be overridden or reset on its own").
//!
//! An effect is named by its kind, and by a number when a style holds several of one kind:
//! `stroke`, `stroke#2`, `dropShadow`. The first of a kind is drawn on top, as in Photoshop.

use std::collections::BTreeMap;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

use super::resolver::Resolved;
use super::settings::Setting;
use crate::core::mass_fx::style::{BlendingOptions, Effect, EffectKind, GlobalLight, MassFxStyle};

/// The part of a button a stack of effects is on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FxTarget {
    Template,
    Icon,
}

/// Which effect of a stack: the kind, and which of that kind counting from 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct EffectSlot {
    pub kind: EffectKind,
    pub instance: u8,
}

const INSTANCE_MARK: char = '#';

/// The name of a kind in a file, which is the name Mass FX gives it.
fn kind_name(kind: EffectKind) -> String {
    match serde_json::to_value(kind) {
        Ok(Value::String(name)) => name,
        _ => String::new(),
    }
}

impl EffectSlot {
    pub fn first(kind: EffectKind) -> Self {
        Self { kind, instance: 1 }
    }

    pub fn parse(text: &str) -> Option<Self> {
        let (name, instance) = match text.split_once(INSTANCE_MARK) {
            // `stroke#1` is written `stroke`, so one effect has one name.
            Some((name, number)) => (name, number.parse::<u8>().ok().filter(|n| *n >= 2)?),
            None => (text, 1),
        };
        let kind: EffectKind = serde_json::from_value(Value::String(name.to_string())).ok()?;
        (usize::from(instance) <= kind.max_instances()).then_some(Self { kind, instance })
    }
}

impl std::fmt::Display for EffectSlot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let name = kind_name(self.kind);
        match self.instance {
            0 | 1 => write!(f, "{name}"),
            more => write!(f, "{name}{INSTANCE_MARK}{more}"),
        }
    }
}

impl From<EffectSlot> for String {
    fn from(slot: EffectSlot) -> Self {
        slot.to_string()
    }
}

impl TryFrom<String> for EffectSlot {
    type Error = String;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        EffectSlot::parse(&text)
            .ok_or_else(|| format!("`{text}` is not an effect this version of the app has"))
    }
}

/// Reads the effects of a stack. The key says the kind, so a value may leave its `type` out; a
/// value of another kind than its key is refused.
fn effects_from<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<BTreeMap<EffectSlot, Setting<Effect>>, D::Error> {
    use serde::de::Error;
    let raw = BTreeMap::<EffectSlot, Value>::deserialize(deserializer)?;
    let mut effects = BTreeMap::new();
    for (slot, mut value) in raw {
        if value.is_null() {
            continue;
        }
        let is_none = value
            .as_object()
            .is_some_and(|map| map.len() == 1 && map.get("none") == Some(&Value::Bool(true)));
        if is_none {
            effects.insert(slot, Setting::Clear);
            continue;
        }
        let Some(map) = value.as_object_mut() else {
            return Err(D::Error::custom(format!(
                "the effect `{slot}` is not an effect"
            )));
        };
        // `none` is only ever the marker above; an effect has no such value.
        if map.contains_key("none") {
            return Err(D::Error::custom(format!(
                "the effect `{slot}` is neither an effect nor none"
            )));
        }
        map.entry("type")
            .or_insert_with(|| Value::String(kind_name(slot.kind)));
        let effect: Effect = serde_json::from_value(value).map_err(D::Error::custom)?;
        if effect.kind() != slot.kind {
            return Err(D::Error::custom(format!(
                "the effect `{slot}` holds an effect of another kind"
            )));
        }
        effects.insert(slot, Setting::Set(effect));
    }
    Ok(effects)
}

/// What one layer says about the effects on one part of a button.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct FxStack {
    /// Blending Options: opacity, fill opacity and the rest. One setting.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub blending: Setting<BlendingOptions>,
    /// The angle and altitude of every effect with "Use Global Light". One setting.
    #[serde(skip_serializing_if = "Setting::is_inherit")]
    pub global_light: Setting<GlobalLight>,
    /// Each effect on its own.
    #[serde(
        skip_serializing_if = "BTreeMap::is_empty",
        deserialize_with = "effects_from"
    )]
    pub effects: BTreeMap<EffectSlot, Setting<Effect>>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

impl FxStack {
    /// How many settings the layer has here: the number the screen shows beside a target.
    pub fn local_changes(&self) -> usize {
        usize::from(!self.blending.is_inherit())
            + usize::from(!self.global_light.is_inherit())
            + self
                .effects
                .values()
                .filter(|effect| !effect.is_inherit())
                .count()
    }

    pub fn tidy(&mut self) {
        self.effects.retain(|_, effect| !effect.is_inherit());
    }

    /// The stack that sets everything `style` has. The effects in `clear` that the style does
    /// not have are set to none, so a layer that takes a saved style looks like that style
    /// whatever the weaker layers say.
    pub fn of_style(style: &MassFxStyle, clear: &[EffectSlot]) -> Self {
        let mut stack = FxStack {
            blending: Setting::Set(style.blending.clone()),
            global_light: Setting::Set(style.global_light),
            ..FxStack::default()
        };
        for (slot, effect) in slots_of(&style.effects) {
            stack.effects.insert(slot, Setting::Set(effect.clone()));
        }
        for slot in clear {
            stack.effects.entry(*slot).or_insert(Setting::Clear);
        }
        stack
    }
}

/// The effects of a style with the name each has in a stack: the rows of one kind are numbered
/// in the order the style lists them. Rows past what a kind can hold are left out.
pub fn slots_of(effects: &[Effect]) -> Vec<(EffectSlot, &Effect)> {
    let mut seen: BTreeMap<EffectKind, u8> = BTreeMap::new();
    let mut slots = Vec::new();
    for effect in effects {
        let kind = effect.kind();
        let count = seen.entry(kind).or_insert(0);
        if usize::from(*count) >= kind.max_instances() {
            continue;
        }
        *count += 1;
        slots.push((
            EffectSlot {
                kind,
                instance: *count,
            },
            effect,
        ));
    }
    slots
}

/// Menu FX in one layer.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MenuFxSettings {
    /// On the template, or on the custom art that takes its place.
    #[serde(skip_serializing_if = "is_default_stack")]
    pub template: FxStack,
    /// On the icon and the label.
    #[serde(skip_serializing_if = "is_default_stack")]
    pub icon: FxStack,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

fn is_default_stack(stack: &FxStack) -> bool {
    *stack == FxStack::default()
}

impl MenuFxSettings {
    pub fn stack(&self, target: FxTarget) -> &FxStack {
        match target {
            FxTarget::Template => &self.template,
            FxTarget::Icon => &self.icon,
        }
    }

    pub fn stack_mut(&mut self, target: FxTarget) -> &mut FxStack {
        match target {
            FxTarget::Template => &mut self.template,
            FxTarget::Icon => &mut self.icon,
        }
    }

    pub fn tidy(&mut self) {
        self.template.tidy();
        self.icon.tidy();
    }

    pub fn local_changes(&self) -> usize {
        self.template.local_changes() + self.icon.local_changes()
    }
}

/// One effect of a button, and the layer it comes from.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedEffect {
    pub slot: EffectSlot,
    /// The effect, or nothing when a layer says the button has none of it.
    #[serde(flatten)]
    pub effect: Resolved<Effect>,
}

/// The effects one part of a button gets.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedFx {
    pub blending: Resolved<BlendingOptions>,
    pub global_light: Resolved<GlobalLight>,
    /// Every effect a layer says something about, in the order of Photoshop's dialog. An effect
    /// that a layer set to none is listed without a value, so the screen can show it.
    pub effects: Vec<ResolvedEffect>,
}

impl ResolvedFx {
    /// The style to draw, or `None` when no layer gives this part an effect or blending.
    pub fn style(&self) -> Option<MassFxStyle> {
        let effects: Vec<Effect> = self
            .effects
            .iter()
            .filter_map(|effect| effect.effect.value.clone())
            .collect();
        if effects.is_empty() && self.blending.value.is_none() {
            return None;
        }
        Some(MassFxStyle {
            blending: self.blending.value.clone().unwrap_or_default(),
            global_light: self.global_light.value.unwrap_or_default(),
            effects,
        })
    }

    pub fn effect(&self, slot: EffectSlot) -> Option<&Resolved<Effect>> {
        self.effects
            .iter()
            .find(|effect| effect.slot == slot)
            .map(|effect| &effect.effect)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::core::mass_fx::style::{ShadowEffect, StrokeEffect};

    #[test]
    fn an_effect_is_named_by_its_kind_and_a_number_past_the_first() {
        let slot = |text: &str| EffectSlot::parse(text);
        assert_eq!(slot("stroke"), Some(EffectSlot::first(EffectKind::Stroke)));
        assert_eq!(
            slot("dropShadow#3"),
            Some(EffectSlot {
                kind: EffectKind::DropShadow,
                instance: 3
            })
        );
        // One effect has one name, and a kind holds as many rows as Photoshop's dialog.
        for wrong in [
            "stroke#1",
            "stroke#0",
            "stroke#11",
            "outerGlow#2",
            "satin#2",
            "Stroke",
            "glow",
            "stroke#",
            "stroke#x",
            "",
        ] {
            assert_eq!(slot(wrong), None, "{wrong}");
        }
        // Every kind, and every row it can hold, reads back as written.
        for kind in EffectKind::ALL {
            for instance in 1..=kind.max_instances() as u8 {
                let slot = EffectSlot { kind, instance };
                assert_eq!(EffectSlot::parse(&slot.to_string()), Some(slot));
            }
        }
        // The order is the order of the dialog, then the number.
        let mut slots = vec![
            slot("dropShadow").unwrap(),
            slot("stroke#2").unwrap(),
            slot("bevelEmboss").unwrap(),
            slot("stroke").unwrap(),
        ];
        slots.sort();
        let names: Vec<String> = slots.iter().map(EffectSlot::to_string).collect();
        assert_eq!(names, ["bevelEmboss", "stroke", "stroke#2", "dropShadow"]);
    }

    #[test]
    fn a_stack_reads_each_effect_as_absent_a_value_or_none() {
        let stack: FxStack = serde_json::from_value(json!({
            "blending": { "opacity": 50 },
            "effects": {
                "stroke": { "size": 9 },
                "stroke#2": { "type": "stroke", "size": 3 },
                "outerGlow": { "none": true },
                "satin": null
            }
        }))
        .expect("stack");
        assert!(matches!(&stack.blending, Setting::Set(blending) if blending.opacity == 50));
        assert_eq!(stack.global_light, Setting::Inherit);
        let size = |name: &str| match &stack.effects[&EffectSlot::parse(name).unwrap()] {
            Setting::Set(Effect::Stroke(stroke)) => Some(stroke.size),
            _ => None,
        };
        assert_eq!((size("stroke"), size("stroke#2")), (Some(9), Some(3)));
        assert_eq!(
            stack.effects[&EffectSlot::first(EffectKind::OuterGlow)],
            Setting::Clear
        );
        assert!(!stack
            .effects
            .contains_key(&EffectSlot::first(EffectKind::Satin)));
        assert_eq!(stack.local_changes(), 4);

        // Written back, every effect has its type and "none" is the marker.
        let written = serde_json::to_value(&stack).expect("json");
        assert_eq!(written["effects"]["stroke"]["type"], "stroke");
        assert_eq!(written["effects"]["stroke"]["size"], 9);
        assert_eq!(written["effects"]["outerGlow"], json!({ "none": true }));
        assert!(written.get("globalLight").is_none());
        let again: FxStack = serde_json::from_value(written).expect("stack");
        assert_eq!(again, stack);
        assert_eq!(
            serde_json::to_value(MenuFxSettings::default()).expect("json"),
            json!({})
        );
    }

    #[test]
    fn an_effect_under_the_wrong_name_or_an_unknown_one_is_refused() {
        let read = |value: Value| serde_json::from_value::<FxStack>(value);
        assert!(read(json!({ "effects": { "stroke": { "type": "dropShadow" } } })).is_err());
        assert!(read(json!({ "effects": { "sparkle": { "size": 1 } } })).is_err());
        assert!(read(json!({ "effects": { "stroke": 7 } })).is_err());
        assert!(read(json!({ "effects": { "outerGlow#2": {} } })).is_err());
        assert!(read(json!({ "effects": { "stroke": { "none": false } } })).is_err());
    }

    #[test]
    fn a_saved_style_becomes_a_stack_and_back() {
        let style = MassFxStyle {
            effects: vec![
                Effect::DropShadow(ShadowEffect::default()),
                Effect::Stroke(StrokeEffect {
                    size: 4,
                    ..StrokeEffect::default()
                }),
                Effect::Stroke(StrokeEffect {
                    size: 8,
                    ..StrokeEffect::default()
                }),
            ],
            ..MassFxStyle::default()
        };
        let glow = EffectSlot::first(EffectKind::OuterGlow);
        let stroke = EffectSlot::first(EffectKind::Stroke);
        let stack = FxStack::of_style(&style, &[glow, stroke]);
        let names: Vec<String> = stack.effects.keys().map(EffectSlot::to_string).collect();
        assert_eq!(names, ["stroke", "stroke#2", "outerGlow", "dropShadow"]);
        // What the style has is set, and what it does not have is none.
        assert_eq!(stack.effects[&glow], Setting::Clear);
        assert!(
            matches!(&stack.effects[&stroke], Setting::Set(Effect::Stroke(first)) if first.size == 4)
        );
        assert_eq!(stack.blending, Setting::Set(BlendingOptions::default()));
        assert_eq!(stack.global_light, Setting::Set(GlobalLight::default()));

        // More rows of a kind than it holds are left out.
        let glows = vec![Effect::with_defaults(EffectKind::OuterGlow); 3];
        assert_eq!(slots_of(&glows).len(), 1);
    }
}
