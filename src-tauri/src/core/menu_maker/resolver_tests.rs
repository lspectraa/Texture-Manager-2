//! Which layer wins, for every setting and every pair of layers.

use serde_json::{json, Value};

use super::catalog::{catalog, ButtonMode, ButtonState, Shape};
use super::menu_fx::{EffectSlot, FxStack, ResolvedFx};
use super::project::Project;
use super::resolver::*;
use super::settings::{Flip, SymbolChoice};
use super::symbols::PresetLevel;
use super::Rgb;

const INFO: &str = "GJ_infoBtn_001.png"; // round.symbol, family round, circle
const FRIENDS: &str = "accountBtn_friends_001.png"; // square.account, family square
const TRASH: &str = "GJ_trashBtn_001.png"; // round.symbol
const DELETE: &str = "GJ_deleteBtn_001.png"; // round.symbol
const DISCORD: &str = "gj_discordIcon_001.png"; // square.social, a brand
const AUDIO_OFF: &str = "GJ_audioOffBtn_001.png"; // round.toggle, state off
const AUDIO_ON: &str = "GJ_audioOnBtn_001.png"; // round.toggle, state on
const FREE_LEVELS: &str = "GJ_freeLevelsBtn_001.png"; // main.crossText: text only
const BALL: &str = "gj_ballBtn_off_001.png"; // garage.typeToggle: not in v1
const PLAIN: &str = "GJ_plainBtn_001.png"; // round.blank: base only

fn hex(pair: &str) -> String {
    pair.repeat(32)
}

fn project(layers: Value) -> Project {
    let mut file = json!({ "schema": 1, "id": "t", "name": "T", "catalogVersion": "gd-2.2-1" });
    for (key, value) in layers.as_object().expect("layers") {
        file[key] = value.clone();
    }
    Project::from_json(&file.to_string()).expect("project")
}

fn of(project: &Project, name: &str) -> ResolvedButton {
    resolve_sprite(project, name).unwrap_or_else(|| panic!("{name} is not in the catalog"))
}

fn kind_source(id: &str) -> Source {
    Source::Kind { id: id.to_string() }
}

fn family_source(id: &str) -> Source {
    Source::Family { id: id.to_string() }
}

fn group_source(id: &str, name: &str) -> Source {
    Source::Group {
        id: id.to_string(),
        name: name.to_string(),
    }
}

/// One setting for the table below: how it is written in a layer, and where a resolved button
/// says it came from.
struct Case {
    name: &'static str,
    /// The layer with the setting set to a value.
    set: fn() -> Value,
    /// The layer with the setting set to "none".
    none: fn() -> Value,
    /// The source, whether it was cleared, and whether there is a value.
    read: fn(&ResolvedButton) -> (Source, bool, bool),
}

macro_rules! read {
    ($field:ident) => {
        |button: &ResolvedButton| {
            (
                button.$field.source.clone(),
                button.$field.cleared,
                button.$field.value.is_some(),
            )
        }
    };
}

fn none_marker() -> Value {
    json!({ "none": true })
}

fn slot(name: &str) -> EffectSlot {
    EffectSlot::parse(name).unwrap_or_else(|| panic!("{name} is not an effect"))
}

/// Where one effect of a stack comes from. An effect no layer names is not in the stack at all.
fn effect_of(fx: &ResolvedFx, name: &str) -> (Source, bool, bool) {
    match fx.effect(slot(name)) {
        Some(effect) => (
            effect.source.clone(),
            effect.cleared,
            effect.value.is_some(),
        ),
        None => (Source::BuiltIn, false, false),
    }
}

/// The names of the effects a part of a button is drawn with.
fn drawn_effects(fx: &ResolvedFx) -> Vec<String> {
    fx.effects
        .iter()
        .filter(|effect| effect.effect.value.is_some())
        .map(|effect| effect.slot.to_string())
        .collect()
}

fn cases() -> Vec<Case> {
    vec![
        Case {
            name: "mode",
            set: || json!({ "mode": "symbolOnly" }),
            none: || json!({ "mode": none_marker() }),
            read: read!(mode),
        },
        Case {
            name: "template.id",
            set: || json!({ "template": { "id": hex("1a") } }),
            none: || json!({ "template": { "id": none_marker() } }),
            read: read!(template),
        },
        Case {
            name: "template.shapes",
            set: || json!({ "template": { "shapes": { "circle": hex("2b") } } }),
            none: || json!({ "template": { "shapes": { "circle": none_marker() } } }),
            read: read!(template),
        },
        Case {
            name: "template.variant",
            set: || json!({ "template": { "variant": "off" } }),
            none: || json!({ "template": { "variant": none_marker() } }),
            read: read!(template_variant),
        },
        Case {
            name: "template.scale",
            set: || json!({ "template": { "scale": 0.9 } }),
            none: || json!({ "template": { "scale": none_marker() } }),
            read: read!(template_scale),
        },
        Case {
            name: "template.tint",
            set: || json!({ "template": { "tint": "#3A7BFF" } }),
            none: || json!({ "template": { "tint": none_marker() } }),
            read: read!(template_tint),
        },
        Case {
            name: "template.hue",
            set: || json!({ "template": { "hue": 40 } }),
            none: || json!({ "template": { "hue": none_marker() } }),
            read: read!(template_hue),
        },
        Case {
            name: "template.saturation",
            set: || json!({ "template": { "saturation": -0.5 } }),
            none: || json!({ "template": { "saturation": none_marker() } }),
            read: read!(template_saturation),
        },
        Case {
            name: "template.brightness",
            set: || json!({ "template": { "brightness": 0.25 } }),
            none: || json!({ "template": { "brightness": none_marker() } }),
            read: read!(template_brightness),
        },
        Case {
            name: "symbol.set",
            set: || json!({ "symbol": { "set": "lucide" } }),
            none: || json!({ "symbol": { "set": none_marker() } }),
            read: read!(symbol_set),
        },
        Case {
            name: "symbol.ref",
            set: || json!({ "symbol": { "ref": "lucide:rocket" } }),
            none: || json!({ "symbol": { "ref": none_marker() } }),
            read: read!(symbol),
        },
        Case {
            name: "symbol.scale",
            set: || json!({ "symbol": { "scale": 1.5 } }),
            none: || json!({ "symbol": { "scale": none_marker() } }),
            read: read!(symbol_scale),
        },
        Case {
            name: "symbol.padding",
            set: || json!({ "symbol": { "padding": 0.1 } }),
            none: || json!({ "symbol": { "padding": none_marker() } }),
            read: read!(symbol_padding),
        },
        Case {
            name: "symbol.offset",
            set: || json!({ "symbol": { "offset": [0.1, -0.1] } }),
            none: || json!({ "symbol": { "offset": none_marker() } }),
            read: read!(symbol_offset),
        },
        Case {
            name: "symbol.rotation",
            set: || json!({ "symbol": { "rotation": 45 } }),
            none: || json!({ "symbol": { "rotation": none_marker() } }),
            read: read!(symbol_rotation),
        },
        Case {
            name: "symbol.flip",
            set: || json!({ "symbol": { "flip": "horizontal" } }),
            none: || json!({ "symbol": { "flip": none_marker() } }),
            read: read!(symbol_flip),
        },
        Case {
            name: "tint",
            set: || json!({ "tint": "#102030" }),
            none: || json!({ "tint": none_marker() }),
            read: read!(tint),
        },
        Case {
            name: "label.text",
            set: || json!({ "label": { "text": "Go" } }),
            none: || json!({ "label": { "text": none_marker() } }),
            read: read!(label_text),
        },
        Case {
            name: "label.font",
            set: || json!({ "label": { "font": "Pusab" } }),
            none: || json!({ "label": { "font": none_marker() } }),
            read: read!(label_font),
        },
        Case {
            name: "label.weight",
            set: || json!({ "label": { "weight": 400 } }),
            none: || json!({ "label": { "weight": none_marker() } }),
            read: read!(label_weight),
        },
        Case {
            name: "label.italic",
            set: || json!({ "label": { "italic": true } }),
            none: || json!({ "label": { "italic": none_marker() } }),
            read: read!(label_italic),
        },
        Case {
            name: "label.color",
            set: || json!({ "label": { "color": "#FFCC00" } }),
            none: || json!({ "label": { "color": none_marker() } }),
            read: read!(label_color),
        },
        Case {
            name: "label.scale",
            set: || json!({ "label": { "scale": 0.8 } }),
            none: || json!({ "label": { "scale": none_marker() } }),
            read: read!(label_scale),
        },
        Case {
            name: "label.stroke",
            set: || json!({ "label": { "stroke": { "color": "#000000", "width": 0.08 } } }),
            none: || json!({ "label": { "stroke": none_marker() } }),
            read: read!(label_stroke),
        },
        Case {
            name: "label.shadow",
            set: || {
                json!({ "label": { "shadow": {
                    "color": "#000000", "opacity": 0.5, "offset": [0.0, 0.06], "blur": 0.04
                } } })
            },
            none: || json!({ "label": { "shadow": none_marker() } }),
            read: read!(label_shadow),
        },
        Case {
            name: "menuFx.template.effects.dropShadow",
            set: || json!({ "menuFx": { "template": { "effects": { "dropShadow": {} } } } }),
            none: || json!({ "menuFx": { "template": { "effects": { "dropShadow": none_marker() } } } }),
            read: |button| effect_of(&button.menu_fx_template, "dropShadow"),
        },
        Case {
            name: "menuFx.symbol.effects.stroke",
            set: || json!({ "menuFx": { "symbol": { "effects": { "stroke": { "size": 4 } } } } }),
            none: || json!({ "menuFx": { "symbol": { "effects": { "stroke": none_marker() } } } }),
            read: |button| effect_of(&button.menu_fx_symbol, "stroke"),
        },
        Case {
            name: "menuFx.symbol.effects.stroke#2",
            set: || json!({ "menuFx": { "symbol": { "effects": { "stroke#2": { "size": 2 } } } } }),
            none: || json!({ "menuFx": { "symbol": { "effects": { "stroke#2": none_marker() } } } }),
            read: |button| effect_of(&button.menu_fx_symbol, "stroke#2"),
        },
        Case {
            name: "menuFx.template.blending",
            set: || json!({ "menuFx": { "template": { "blending": { "opacity": 80 } } } }),
            none: || json!({ "menuFx": { "template": { "blending": none_marker() } } }),
            read: |button| {
                let blending = &button.menu_fx_template.blending;
                (
                    blending.source.clone(),
                    blending.cleared,
                    blending.value.is_some(),
                )
            },
        },
        Case {
            name: "menuFx.symbol.globalLight",
            set: || json!({ "menuFx": { "symbol": { "globalLight": { "angle": 45 } } } }),
            none: || json!({ "menuFx": { "symbol": { "globalLight": none_marker() } } }),
            read: |button| {
                let light = &button.menu_fx_symbol.global_light;
                (light.source.clone(), light.cleared, light.value.is_some())
            },
        },
        Case {
            name: "art",
            set: || json!({ "art": hex("3c") }),
            none: || json!({ "art": none_marker() }),
            read: read!(art),
        },
    ]
}

/// The user's layers for [`INFO`], weakest first, as (name, source).
fn user_layers() -> Vec<(&'static str, Source)> {
    vec![
        ("global", Source::Global),
        ("family", family_source("round")),
        ("kind", kind_source("round.symbol")),
        ("lower group", group_source("low", "Low")),
        ("upper group", group_source("up", "Up")),
        ("button", Source::Button),
    ]
}

/// A project in which the layers named in `with` hold `settings[n]`.
fn layered(with: &[(&str, Value)]) -> Project {
    let get = |layer: &str| {
        with.iter()
            .find(|(name, _)| *name == layer)
            .map_or_else(|| json!({}), |(_, value)| value.clone())
    };
    project(json!({
        "global": get("global"),
        "families": { "round": get("family") },
        "kinds": { "round.symbol": get("kind") },
        "groups": [
            { "id": "up", "name": "Up", "members": [INFO], "set": get("upper group") },
            { "id": "low", "name": "Low", "members": [INFO], "set": get("lower group") },
            { "id": "other", "name": "Other", "members": [TRASH], "set": get("other group") }
        ],
        "buttons": { INFO: get("button") }
    }))
}

#[test]
fn every_setting_comes_from_the_strongest_layer_that_states_it() {
    let layers = user_layers();
    for case in cases() {
        // With the setting in the weakest `count` layers, the strongest of them supplies it.
        for count in 1..=layers.len() {
            let with: Vec<(&str, Value)> = layers[..count]
                .iter()
                .map(|(name, _)| (*name, (case.set)()))
                .collect();
            let (source, cleared, has_value) = (case.read)(&of(&layered(&with), INFO));
            assert_eq!(
                source,
                layers[count - 1].1,
                "{} with {count} layers",
                case.name
            );
            assert!(!cleared && has_value, "{} with {count} layers", case.name);
        }
        // And each layer alone supplies it too.
        for (name, expected) in &layers {
            let (source, _, has_value) = (case.read)(&of(&layered(&[(name, (case.set)())]), INFO));
            assert_eq!(&source, expected, "{} in {name} alone", case.name);
            assert!(has_value, "{} in {name} alone", case.name);
        }
    }
}

#[test]
fn none_in_a_stronger_layer_hides_a_value_in_every_weaker_layer() {
    let layers = user_layers();
    for case in cases() {
        for clearing in 1..layers.len() {
            let mut with: Vec<(&str, Value)> = layers[..clearing]
                .iter()
                .map(|(name, _)| (*name, (case.set)()))
                .collect();
            with.push((layers[clearing].0, (case.none)()));
            let (source, cleared, has_value) = (case.read)(&of(&layered(&with), INFO));
            assert_eq!(
                source, layers[clearing].1,
                "{} cleared in {}",
                case.name, layers[clearing].0
            );
            assert!(
                cleared && !has_value,
                "{} cleared in {}",
                case.name,
                layers[clearing].0
            );
        }
        // "None" in a weaker layer does not hide a value in a stronger one.
        for setting in 1..layers.len() {
            let with = [
                (layers[setting - 1].0, (case.none)()),
                (layers[setting].0, (case.set)()),
            ];
            let (source, cleared, has_value) = (case.read)(&of(&layered(&with), INFO));
            assert_eq!(
                source, layers[setting].1,
                "{} set in {}",
                case.name, layers[setting].0
            );
            assert!(!cleared && has_value, "{}", case.name);
        }
    }
}

#[test]
fn a_layer_that_says_nothing_about_a_setting_lets_the_weaker_layer_through() {
    // Every stronger layer says something, but about another setting.
    let other = json!({ "label": { "font": "Pusab" } });
    let with = [
        ("global", json!({ "tint": "#102030" })),
        ("family", other.clone()),
        ("kind", other.clone()),
        ("lower group", other.clone()),
        ("upper group", other.clone()),
        ("button", other),
    ];
    let button = of(&layered(&with), INFO);
    assert_eq!(button.tint.value, Some(Rgb([16, 32, 48])));
    assert_eq!(button.tint.source, Source::Global);
    assert_eq!(button.label_font.source, Source::Button);
}

#[test]
fn settings_are_decided_one_at_a_time() {
    // Six settings from six layers, on one button.
    let button = of(
        &layered(&[
            (
                "global",
                json!({ "label": { "font": "Pusab" }, "tint": "#000001", "symbol": { "scale": 2.0 } }),
            ),
            (
                "family",
                json!({ "tint": "#000002", "symbol": { "scale": 1.1 } }),
            ),
            (
                "kind",
                json!({ "symbol": { "rotation": 90 }, "tint": "#000003" }),
            ),
            (
                "lower group",
                json!({ "symbol": { "flip": "both" }, "tint": "#000004" }),
            ),
            (
                "upper group",
                json!({ "symbol": { "padding": 0.2 }, "tint": "#000005" }),
            ),
            ("button", json!({ "symbol": { "ref": "lucide:rocket" } })),
        ]),
        INFO,
    );
    assert_eq!(
        (
            button.label_font.value.as_deref(),
            &button.label_font.source
        ),
        (Some("Pusab"), &Source::Global)
    );
    assert_eq!(
        (button.symbol_scale(), &button.symbol_scale.source),
        (1.1, &family_source("round"))
    );
    assert_eq!(
        (button.symbol_rotation(), &button.symbol_rotation.source),
        (90.0, &kind_source("round.symbol"))
    );
    assert_eq!(
        (button.symbol_flip(), &button.symbol_flip.source),
        (Flip::Both, &group_source("low", "Low"))
    );
    assert_eq!(
        (button.symbol_padding(), &button.symbol_padding.source),
        (0.2, &group_source("up", "Up"))
    );
    assert_eq!(button.tint.value, Some(Rgb([0, 0, 5])));
    assert_eq!(
        button.symbol.value,
        Some(SymbolChoice::Bundled("lucide:rocket".to_string()))
    );
    assert_eq!(button.symbol.source, Source::Button);
    assert_eq!(button.groups, ["up", "low"]);
}

#[test]
fn the_group_higher_in_the_list_wins_and_reordering_changes_the_winner() {
    let make = |first: &str, second: &str| {
        let group = |id: &str| {
            let tint = if id == "a" { "#AA0000" } else { "#00BB00" };
            json!({ "id": id, "name": id.to_uppercase(), "members": [INFO, TRASH], "set": { "tint": tint } })
        };
        project(json!({ "groups": [group(first), group(second)] }))
    };
    let a_first = of(&make("a", "b"), INFO);
    assert_eq!(a_first.tint.value, Some(Rgb([170, 0, 0])));
    assert_eq!(a_first.tint.source, group_source("a", "A"));
    assert_eq!(a_first.groups, ["a", "b"]);
    let b_first = of(&make("b", "a"), INFO);
    assert_eq!(b_first.tint.value, Some(Rgb([0, 187, 0])));
    assert_eq!(b_first.tint.source, group_source("b", "B"));
    assert_eq!(b_first.groups, ["b", "a"]);
}

#[test]
fn a_group_only_counts_for_its_members() {
    let project = project(json!({
        "global": { "tint": "#010101" },
        "groups": [
            { "id": "g1", "name": "One", "members": [TRASH], "set": { "tint": "#FF0000" } },
            { "id": "g2", "name": "Two", "members": [], "set": { "tint": "#00FF00" } },
            // A name of another quality level, or one that differs in case, is another name.
            { "id": "g3", "name": "Three", "members": ["GJ_infoBtn_001-uhd.png", "gj_infobtn_001.png"],
              "set": { "tint": "#0000FF" } }
        ]
    }));
    let info = of(&project, INFO);
    assert_eq!(
        (info.tint.value, &info.tint.source),
        (Some(Rgb([1, 1, 1])), &Source::Global)
    );
    assert!(info.groups.is_empty());
    let trash = of(&project, TRASH);
    assert_eq!(trash.tint.source, group_source("g1", "One"));
    assert_eq!(trash.groups, ["g1"]);
}

#[test]
fn groups_mix_with_none_and_with_saying_nothing() {
    let groups = |upper: Value, lower: Value| {
        project(json!({
            "kinds": { "round.symbol": { "tint": "#000003" } },
            "groups": [
                { "id": "up", "name": "Up", "members": [INFO], "set": upper },
                { "id": "low", "name": "Low", "members": [INFO], "set": lower }
            ]
        }))
    };
    // The upper group says nothing about the tint: the lower group's value is used.
    let button = of(
        &groups(
            json!({ "symbol": { "scale": 2 } }),
            json!({ "tint": "#000004" }),
        ),
        INFO,
    );
    assert_eq!(button.tint.source, group_source("low", "Low"));
    // The upper group says "none": the lower group's value is hidden.
    let button = of(
        &groups(
            json!({ "tint": { "none": true } }),
            json!({ "tint": "#000004" }),
        ),
        INFO,
    );
    assert_eq!((button.tint.value, button.tint.cleared), (None, true));
    assert_eq!(button.tint.source, group_source("up", "Up"));
    // The lower group says "none" and the upper a value: the value.
    let button = of(
        &groups(
            json!({ "tint": "#000005" }),
            json!({ "tint": { "none": true } }),
        ),
        INFO,
    );
    assert_eq!(button.tint.value, Some(Rgb([0, 0, 5])));
    // Neither says anything: the kind.
    let button = of(&groups(json!({}), json!({})), INFO);
    assert_eq!(button.tint.source, kind_source("round.symbol"));
    // A group beats the kind and the family even with "none".
    let button = of(
        &groups(json!({}), json!({ "tint": { "none": true } })),
        INFO,
    );
    assert_eq!(button.tint.source, group_source("low", "Low"));
}

#[test]
fn with_no_layer_the_built_in_values_and_the_preset_symbol_are_used() {
    let button = of(&project(json!({})), INFO);
    assert_eq!(button.mode.value, Some(ButtonMode::Compose));
    assert_eq!(button.mode.source, Source::BuiltIn);
    assert_eq!(
        (button.template.value.as_deref(), button.template.cleared),
        (None, false)
    );
    assert_eq!(button.template.source, Source::BuiltIn);
    assert_eq!(button.variant(), ButtonState::Normal);
    assert_eq!(button.symbol_set.value.as_deref(), Some("phosphor"));
    assert_eq!(button.symbol_set.source, Source::BuiltIn);
    assert_eq!(button.symbol.value, Some(SymbolChoice::Preset));
    assert_eq!(
        button.symbol.source,
        Source::Preset {
            level: PresetLevel::Sprite
        }
    );
    assert_eq!(
        button.symbol_pick,
        SymbolPick::Bundled {
            id: "phosphor:info".to_string(),
            set: "phosphor".to_string(),
            from_preset: true,
            set_fallback: false,
            trademark: false,
        }
    );
    assert_eq!(button.tint.value, Some(Rgb::WHITE));
    assert_eq!(button.tint.source, Source::BuiltIn);
    assert_eq!(
        (
            button.symbol_scale(),
            button.symbol_padding(),
            button.symbol_rotation()
        ),
        (1.0, 0.0, 0.0)
    );
    assert_eq!(
        (button.symbol_offset(), button.symbol_flip()),
        ([0.0, 0.0], Flip::None)
    );
    assert_eq!(button.label_text.value, None);
    assert_eq!(
        (
            button.label_weight(),
            button.label_italic(),
            button.label_scale()
        ),
        (700, false, 1.0)
    );
    assert_eq!(button.label_color(), Rgb::WHITE);
    assert!(button.menu_fx_template.effects.is_empty());
    assert!(button.menu_fx_symbol.effects.is_empty());
    assert_eq!(button.menu_fx_template.style(), None);
    assert_eq!(button.menu_fx_symbol.style(), None);
    assert_eq!(button.art.value, None);
    for source in [
        &button.symbol_scale.source,
        &button.label_text.source,
        &button.label_font.source,
        &button.menu_fx_template.blending.source,
        &button.menu_fx_symbol.global_light.source,
        &button.art.source,
        &button.template_variant.source,
    ] {
        assert_eq!(source, &Source::BuiltIn);
    }
    // Nothing gives a template for a circle, so the button is kept.
    assert_eq!(
        button.outcome,
        Outcome::Keep {
            reason: KeepReason::NoTemplate
        }
    );
}

#[test]
fn in_one_layer_a_states_value_beats_the_plain_value() {
    let project = project(json!({
        "kinds": { "round.toggle": {
            "tint": "#FFFFFF",
            "symbol": { "scale": 1.2 },
            "states": { "off": { "tint": "#808080" }, "on": { "tint": { "none": true } } }
        } }
    }));
    let off = of(&project, AUDIO_OFF);
    assert_eq!(off.button.state, ButtonState::Off);
    assert_eq!(off.tint.value, Some(Rgb([128, 128, 128])));
    assert_eq!(off.tint.state, Some(ButtonState::Off));
    assert_eq!(off.tint.source, kind_source("round.toggle"));
    // What the state block does not mention comes from the plain settings of the same layer.
    assert_eq!((off.symbol_scale(), off.symbol_scale.state), (1.2, None));

    let on = of(&project, AUDIO_ON);
    assert_eq!(
        (on.tint.value, on.tint.cleared, on.tint.state),
        (None, true, Some(ButtonState::On))
    );

    // A sprite in another state does not see either block.
    let other = "GJ_like2Btn2_001.png"; // round.toggle, disabled
    assert_eq!(of(&project, other).button.state, ButtonState::Disabled);
    assert_eq!(of(&project, other).tint.value, Some(Rgb::WHITE));
    assert_eq!(of(&project, other).tint.state, None);
}

#[test]
fn a_stronger_layers_plain_value_beats_a_weaker_layers_state_value() {
    let project = project(json!({
        "global": { "states": { "off": { "tint": "#111111" } } },
        "families": { "round": { "states": { "off": { "tint": "#222222" } } } },
        "kinds": { "round.toggle": { "states": { "off": { "tint": "#808080" } } } },
        "groups": [{ "id": "g", "name": "G", "members": [AUDIO_ON], "set": { "states": { "off": { "tint": "#999999" } } } }],
        "buttons": { AUDIO_OFF: { "tint": "#FF0000" } }
    }));
    let off = of(&project, AUDIO_OFF);
    assert_eq!(off.tint.value, Some(Rgb([255, 0, 0])));
    assert_eq!(
        (off.tint.source.clone(), off.tint.state),
        (Source::Button, None)
    );

    // Without the button's own value the kind's state value is next, then the family's.
    let mut weaker = project.clone();
    weaker.buttons.clear();
    assert_eq!(
        of(&weaker, AUDIO_OFF).tint.source,
        kind_source("round.toggle")
    );
    weaker.kinds.clear();
    assert_eq!(of(&weaker, AUDIO_OFF).tint.source, family_source("round"));
    weaker.families.clear();
    let from_global = of(&weaker, AUDIO_OFF);
    assert_eq!(
        (from_global.tint.source.clone(), from_global.tint.state),
        (Source::Global, Some(ButtonState::Off))
    );
    // The group's block is for `off`, and its member is `on`.
    assert_eq!(of(&project, AUDIO_ON).tint.source, Source::BuiltIn);
}

#[test]
fn a_state_block_works_in_every_layer_and_for_the_normal_state() {
    let project = project(json!({
        "global": { "states": { "normal": { "symbol": { "scale": 0.5 } } }, "symbol": { "scale": 2.0 } },
        "buttons": { AUDIO_OFF: { "states": { "off": { "symbol": { "ref": { "none": true } } }, "on": { "tint": "#00FF00" } } } }
    }));
    let info = of(&project, INFO);
    assert_eq!(
        (info.symbol_scale(), info.symbol_scale.state),
        (0.5, Some(ButtonState::Normal))
    );
    let off = of(&project, AUDIO_OFF);
    assert_eq!((off.symbol_scale(), off.symbol_scale.state), (2.0, None));
    assert_eq!(
        (off.symbol.cleared, off.symbol.state),
        (true, Some(ButtonState::Off))
    );
    assert_eq!(off.symbol_pick, SymbolPick::None);
    // The block for `on` is not for this button.
    assert_eq!(off.tint.source, Source::BuiltIn);
}

#[test]
fn catalog_defaults_sit_between_the_family_and_the_global_layer() {
    // A logo keeps its art whatever the global layer says.
    let global = project(json!({ "global": {
        "mode": "compose", "template": { "id": hex("1a") }, "symbol": { "ref": "lucide:rocket" }
    } }));
    let discord = of(&global, DISCORD);
    assert!(discord.button.brand);
    assert_eq!(discord.mode.value, Some(ButtonMode::KeepOriginal));
    assert_eq!(
        discord.mode.source,
        Source::Catalog {
            level: CatalogLevel::Sprite
        }
    );
    assert_eq!(
        discord.outcome,
        Outcome::Keep {
            reason: KeepReason::KeepOriginal
        }
    );
    // The same global layer does reach a button that is no logo.
    assert_eq!(of(&global, FRIENDS).mode.source, Source::Global);
    assert_eq!(of(&global, FRIENDS).outcome, Outcome::Generate);

    // The family, the kind, a group and the button each beat the catalog.
    for layers in [
        json!({ "families": { "square": { "mode": "compose" } } }),
        json!({ "kinds": { "square.social": { "mode": "compose" } } }),
        json!({ "groups": [{ "id": "g", "name": "G", "members": [DISCORD], "set": { "mode": "compose" } }] }),
        json!({ "buttons": { DISCORD: { "mode": "compose" } } }),
    ] {
        let mut with_template = layers.clone();
        with_template["global"] = json!({ "template": { "id": hex("1a") } });
        let discord = of(&project(with_template), DISCORD);
        assert_eq!(discord.mode.value, Some(ButtonMode::Compose), "{layers}");
        assert_ne!(
            discord.mode.source,
            Source::Catalog {
                level: CatalogLevel::Sprite
            }
        );
        assert_eq!(discord.outcome, Outcome::Generate, "{layers}");
        // Its preset symbol is a company's logo, and is marked as one.
        assert!(
            matches!(
                discord.symbol_pick,
                SymbolPick::Bundled {
                    trademark: true,
                    ..
                }
            ),
            "{layers}"
        );
    }

    // A brand in a kind that is generated by default is still kept.
    let ng = of(&global, "GJ_ngBtn_001.png");
    assert_eq!(ng.button.kind, "round.symbol");
    assert_eq!(
        ng.mode.source,
        Source::Catalog {
            level: CatalogLevel::Sprite
        }
    );
}

#[test]
fn a_text_button_has_its_words_and_no_symbol_unless_a_layer_above_the_catalog_says_so() {
    let plain = of(&project(json!({})), FREE_LEVELS);
    assert_eq!(
        plain.label_text.value.as_deref(),
        plain.button.label.as_deref()
    );
    assert!(plain.label_text.value.is_some());
    assert_eq!(
        plain.label_text.source,
        Source::Catalog {
            level: CatalogLevel::Sprite
        }
    );
    assert_eq!(
        (plain.symbol.cleared, &plain.symbol.source),
        (
            true,
            &Source::Catalog {
                level: CatalogLevel::Kind
            }
        )
    );
    assert_eq!(plain.symbol_pick, SymbolPick::None);
    // It still has a preset symbol to offer.
    assert!(plain.preset.is_some());

    // A symbol for the whole menu does not land on text buttons.
    let global = project(
        json!({ "global": { "symbol": { "ref": "lucide:rocket" }, "label": { "text": "Hi" } } }),
    );
    let button = of(&global, FREE_LEVELS);
    assert_eq!(button.symbol_pick, SymbolPick::None);
    assert_eq!(
        button.label_text.source,
        Source::Catalog {
            level: CatalogLevel::Sprite
        }
    );
    // A symbol button gets the global label, since the catalog says nothing about its label.
    assert_eq!(of(&global, INFO).label_text.value.as_deref(), Some("Hi"));

    // The kind can ask for the preset symbol, and change or remove the words.
    let kind = project(json!({ "kinds": { "main.crossText": {
        "symbol": { "ref": "preset" }, "label": { "text": { "none": true } }
    } } }));
    let button = of(&kind, FREE_LEVELS);
    assert!(matches!(
        button.symbol_pick,
        SymbolPick::Bundled {
            from_preset: true,
            ..
        }
    ));
    assert_eq!(
        (
            button.label_text.value.as_deref(),
            button.label_text.cleared
        ),
        (None, true)
    );
}

#[test]
fn a_template_for_every_shape_beats_a_template_for_one_shape_in_the_same_layer_only() {
    let one = hex("1a");
    let circle = hex("2b");
    let square = hex("3c");
    let same_layer = project(json!({ "global": {
        "template": { "id": one, "shapes": { "circle": circle, "roundedSquare": square } }
    } }));
    assert_eq!(
        of(&same_layer, INFO).template.value.as_deref(),
        Some(one.as_str())
    );

    let set_only = project(json!({ "global": {
        "template": { "shapes": { "circle": circle, "roundedSquare": square } }
    } }));
    assert_eq!(of(&set_only, INFO).button.shape, Shape::Circle);
    assert_eq!(
        of(&set_only, INFO).template.value.as_deref(),
        Some(circle.as_str())
    );
    assert_eq!(
        of(&set_only, FRIENDS).template.value.as_deref(),
        Some(square.as_str())
    );
    // No template for a cross in the set: the button is kept, and says why.
    let play = of(&set_only, "GJ_playBtn_001.png");
    assert_eq!(
        (play.template.value.as_deref(), play.template.cleared),
        (None, false)
    );
    assert_eq!(
        play.outcome,
        Outcome::Keep {
            reason: KeepReason::NoTemplate
        }
    );

    // A stronger layer's template for the shape beats a weaker layer's template for every shape.
    let stronger_set = project(json!({
        "global": { "template": { "id": one } },
        "families": { "round": { "template": { "shapes": { "circle": circle, "cross": square } } } }
    }));
    let info = of(&stronger_set, INFO);
    assert_eq!(info.template.value.as_deref(), Some(circle.as_str()));
    assert_eq!(info.template.source, family_source("round"));
    // A stronger layer with templates for other shapes only says nothing about a circle.
    let other_shapes = project(json!({
        "global": { "template": { "id": one } },
        "families": { "round": { "template": { "shapes": { "long": square } } } }
    }));
    assert_eq!(of(&other_shapes, INFO).template.source, Source::Global);

    // "None" for the shape: the button is drawn without a base.
    let cleared = project(json!({
        "global": { "template": { "id": one } },
        "kinds": { "round.symbol": { "template": { "shapes": { "circle": { "none": true } } } } }
    }));
    let info = of(&cleared, INFO);
    assert_eq!(
        (info.template.value.as_deref(), info.template.cleared),
        (None, true)
    );
    assert_eq!(info.outcome, Outcome::Generate);

    // A state's template in a layer beats that layer's plain template.
    let by_state = project(json!({ "kinds": { "round.toggle": {
        "template": { "id": one }, "states": { "off": { "template": { "shapes": { "circle": circle } } } }
    } } }));
    assert_eq!(
        of(&by_state, AUDIO_OFF).template.value.as_deref(),
        Some(circle.as_str())
    );
    assert_eq!(
        of(&by_state, AUDIO_ON).template.value.as_deref(),
        Some(one.as_str())
    );
}

#[test]
fn the_colors_of_the_template_are_decided_one_by_one_and_kept_in_their_range() {
    use super::raster::BaseColor;

    // No layer says anything: nothing is done to the template's colors.
    let plain = of(&project(json!({})), INFO);
    assert!(plain.base_color().is_identity());
    for (value, source) in [
        (plain.template_hue.value, &plain.template_hue.source),
        (
            plain.template_saturation.value,
            &plain.template_saturation.source,
        ),
        (
            plain.template_brightness.value,
            &plain.template_brightness.source,
        ),
    ] {
        assert_eq!((value, source), (None, &Source::BuiltIn));
    }
    assert_eq!(
        (&plain.template_tint.value, &plain.template_tint.source),
        (&None, &Source::BuiltIn)
    );

    // The tint from the whole menu, the hue from the kind, the brightness from the button: each
    // on its own. A value past its range is brought into it.
    let mixed = project(json!({
        "global": { "template": { "tint": "#FF8000", "hue": 10, "saturation": 3 } },
        "kinds": { "round.symbol": { "template": { "hue": 400 } } },
        "buttons": { INFO: { "template": { "brightness": -7 } } }
    }));
    let button = of(&mixed, INFO);
    assert_eq!(
        (&button.template_tint.value, &button.template_tint.source),
        (&Some(Rgb([255, 128, 0])), &Source::Global)
    );
    assert_eq!(
        (button.template_hue.value, &button.template_hue.source),
        (Some(180.0), &kind_source("round.symbol"))
    );
    assert_eq!(
        (
            button.template_saturation.value,
            &button.template_saturation.source
        ),
        (Some(1.0), &Source::Global)
    );
    assert_eq!(
        (
            button.template_brightness.value,
            &button.template_brightness.source
        ),
        (Some(-1.0), &Source::Button)
    );
    assert_eq!(
        button.base_color(),
        BaseColor {
            tint: Some(Rgb([255, 128, 0])),
            hue: 180.0,
            saturation: 1.0,
            brightness: -1.0,
        }
    );

    // "None" for the tint at the button: no tint, whatever the whole menu says. The numbers of
    // the whole menu still reach it.
    let cleared = project(json!({
        "global": { "template": { "tint": "#FF8000", "hue": 10 } },
        "buttons": { INFO: { "template": { "tint": { "none": true } } } }
    }));
    let button = of(&cleared, INFO);
    assert_eq!(
        (button.template_tint.value, button.template_tint.cleared),
        (None, true)
    );
    assert_eq!(button.base_color().tint, None);
    assert_eq!(button.base_color().hue, 10.0);

    // A state's colors beat the layer's own, for the buttons in that state only.
    let states = project(json!({
        "kinds": { "round.toggle": {
            "template": { "brightness": 0.1 },
            "states": { "off": { "template": { "brightness": -0.4 } } }
        } }
    }));
    let off = of(&states, AUDIO_OFF);
    assert_eq!(
        (off.template_brightness.value, off.template_brightness.state),
        (Some(-0.4), Some(ButtonState::Off))
    );
    let on = of(&states, AUDIO_ON);
    assert_eq!(
        (on.template_brightness.value, on.template_brightness.state),
        (Some(0.1), None)
    );
}

#[test]
fn the_template_variant_is_the_buttons_state_unless_a_layer_says_otherwise() {
    assert_eq!(
        of(&project(json!({})), AUDIO_OFF).variant(),
        ButtonState::Off
    );
    let set =
        project(json!({ "buttons": { AUDIO_OFF: { "template": { "variant": "disabled" } } } }));
    assert_eq!(of(&set, AUDIO_OFF).variant(), ButtonState::Disabled);
    let cleared = project(json!({
        "global": { "template": { "variant": "disabled" } },
        "buttons": { AUDIO_OFF: { "template": { "variant": { "none": true } } } }
    }));
    assert_eq!(of(&cleared, AUDIO_OFF).variant(), ButtonState::Off);
}

#[test]
fn the_preset_symbol_is_the_weakest_layer_and_every_layer_can_replace_or_remove_it() {
    let layers = user_layers();
    for (name, source) in &layers {
        let replaced = of(
            &layered(&[(name, json!({ "symbol": { "ref": "lucide:rocket" } }))]),
            INFO,
        );
        assert_eq!(&replaced.symbol.source, source, "{name}");
        assert!(
            matches!(&replaced.symbol_pick, SymbolPick::Bundled { id, from_preset: false, .. } if id == "lucide:rocket"),
            "{name}"
        );
        // What "reset to preset" would give is still known.
        assert_eq!(
            replaced
                .preset
                .as_ref()
                .map(|preset| preset.symbol.as_str()),
            Some("phosphor:info")
        );

        let removed = of(
            &layered(&[(name, json!({ "symbol": { "ref": { "none": true } } }))]),
            INFO,
        );
        assert_eq!(
            (&removed.symbol.source, removed.symbol.cleared),
            (source, true),
            "{name}"
        );
        assert_eq!(removed.symbol_pick, SymbolPick::None, "{name}");

        // "preset" in a stronger layer brings the preset symbol back over a weaker layer's symbol.
        if *name != "global" {
            let back = of(
                &layered(&[
                    ("global", json!({ "symbol": { "ref": "lucide:rocket" } })),
                    (name, json!({ "symbol": { "ref": "preset" } })),
                ]),
                INFO,
            );
            assert_eq!(&back.symbol.source, source, "{name}");
            assert!(
                matches!(&back.symbol_pick, SymbolPick::Bundled { id, from_preset: true, .. } if id == "phosphor:info")
            );
        }
    }
}

#[test]
fn the_symbol_set_changes_every_preset_symbol_under_it_and_an_exact_symbol_still_wins() {
    let project = project(json!({
        "families": { "round": { "symbol": { "set": "lucide" } } },
        "buttons": { DELETE: { "symbol": { "ref": "tabler:trash" } } }
    }));
    let info = of(&project, INFO);
    assert!(
        matches!(&info.symbol_pick, SymbolPick::Bundled { id, set, from_preset: true, set_fallback: false, .. }
        if id == "lucide:info" && set == "lucide")
    );
    assert_eq!(
        info.symbol.source,
        Source::Preset {
            level: PresetLevel::Sprite
        }
    );
    // Another family is not touched.
    assert!(
        matches!(&of(&project, FRIENDS).symbol_pick, SymbolPick::Bundled { set, .. } if set == "phosphor")
    );
    // An exact symbol is not remapped by the set.
    assert!(
        matches!(&of(&project, DELETE).symbol_pick, SymbolPick::Bundled { id, .. } if id == "tabler:trash")
    );

    // A set without the meaning falls back to the preset's own set, and says so.
    let lucide = super::project::Project::from_json(
        &json!({ "schema": 1, "id": "t", "name": "T", "catalogVersion": "gd-2.2-1",
                 "kinds": { "square.social": { "mode": "compose", "symbol": { "set": "lucide" } } } })
        .to_string(),
    )
    .expect("project");
    assert!(matches!(&of(&lucide, DISCORD).symbol_pick,
        SymbolPick::Bundled { set, set_fallback: true, trademark: true, .. } if set == "phosphor"));
    // "None" for the set is the default set.
    let cleared = self::project(json!({
        "global": { "symbol": { "set": "lucide" } },
        "buttons": { INFO: { "symbol": { "set": { "none": true } } } }
    }));
    assert!(
        matches!(&of(&cleared, INFO).symbol_pick, SymbolPick::Bundled { id, .. } if id == "phosphor:info")
    );
}

#[test]
fn a_symbol_this_version_does_not_have_is_reported_and_a_users_symbol_is_passed_on() {
    let asset = hex("9f");
    let project = project(json!({ "buttons": {
        INFO: { "symbol": { "ref": "phosphor:not-an-icon" } },
        TRASH: { "symbol": { "ref": format!("user:{asset}") } }
    } }));
    assert_eq!(
        of(&project, INFO).symbol_pick,
        SymbolPick::Missing {
            id: "phosphor:not-an-icon".to_string()
        }
    );
    assert_eq!(of(&project, TRASH).symbol_pick, SymbolPick::User { asset });
}

#[test]
fn resetting_a_buttons_symbol_returns_it_to_the_layers_below_or_to_the_preset() {
    let mut project = project(json!({
        "groups": [{ "id": "g", "name": "Danger", "members": [DELETE, TRASH], "set": { "symbol": { "ref": "tabler:trash" } } }],
        "buttons": {
            DELETE: { "symbol": { "ref": "lucide:rocket", "scale": 1.3 }, "tint": "#FF0000" },
            INFO: { "symbol": { "ref": "lucide:rocket" }, "states": { "normal": { "symbol": { "ref": "lucide:star" } } } }
        }
    }));
    // Reset: the button's own symbol goes, and its other settings stay.
    project.reset_symbols_to_preset(&[DELETE.to_string(), INFO.to_string()], false);
    let delete = of(&project, DELETE);
    assert_eq!(delete.symbol.source, group_source("g", "Danger"));
    assert_eq!(
        (delete.symbol_scale(), delete.tint.value),
        (1.3, Some(Rgb([255, 0, 0])))
    );
    let info = of(&project, INFO);
    assert_eq!(
        info.symbol.source,
        Source::Preset {
            level: PresetLevel::Sprite
        }
    );
    assert!(
        !project.buttons.contains_key(INFO),
        "nothing of the button's own is left"
    );

    // Forced: the preset symbol, whatever the group says.
    project.reset_symbols_to_preset(&[DELETE.to_string(), TRASH.to_string()], true);
    for name in [DELETE, TRASH] {
        let button = of(&project, name);
        assert_eq!(button.symbol.source, Source::Button, "{name}");
        assert!(
            matches!(&button.symbol_pick, SymbolPick::Bundled { from_preset: true, set, .. } if set == "phosphor"),
            "{name}"
        );
    }
    assert_eq!(of(&project, DELETE).symbol_scale(), 1.3);
}

#[test]
fn the_worked_example_of_the_analysis() {
    let neon = hex("1a");
    let slate = hex("2b");
    let project = project(json!({
        "global": {
            "template": { "shapes": { "circle": neon, "roundedSquare": neon } },
            "symbol": { "set": "phosphor", "scale": 1.0 },
            "tint": "#FFFFFF",
            "menuFx": { "template": { "effects": { "outerGlow": {} } } }
        },
        "families": { "square": { "template": { "shapes": { "roundedSquare": slate } } } },
        "groups": [
            { "id": "g1", "name": "Danger", "members": [DELETE, TRASH],
              "set": { "tint": "#FF4D4D", "menuFx": { "template": { "effects": { "outerGlow": { "none": true } } } } } }
        ],
        "buttons": { DELETE: { "symbol": { "ref": "lucide:trash" } } }
    }));
    let danger = group_source("g1", "Danger");

    let info = of(&project, INFO);
    assert_eq!(
        (info.template.value.as_deref(), &info.template.source),
        (Some(neon.as_str()), &Source::Global)
    );
    assert!(
        matches!(&info.symbol_pick, SymbolPick::Bundled { id, from_preset: true, .. } if id == "phosphor:info")
    );
    assert_eq!(
        (info.tint.value, &info.tint.source),
        (Some(Rgb::WHITE), &Source::Global)
    );
    assert_eq!(
        effect_of(&info.menu_fx_template, "outerGlow"),
        (Source::Global, false, true)
    );

    let friends = of(&project, FRIENDS);
    assert_eq!(
        (friends.template.value.as_deref(), &friends.template.source),
        (Some(slate.as_str()), &family_source("square"))
    );
    assert!(
        matches!(&friends.symbol_pick, SymbolPick::Bundled { set, from_preset: true, .. } if set == "phosphor")
    );
    assert_eq!(friends.tint.source, Source::Global);

    let trash = of(&project, TRASH);
    assert_eq!(trash.template.source, Source::Global);
    assert!(matches!(&trash.symbol_pick, SymbolPick::Bundled { id, .. } if id == "phosphor:trash"));
    assert_eq!(
        (trash.tint.value, &trash.tint.source),
        (Some(Rgb([255, 77, 77])), &danger)
    );
    assert_eq!(
        effect_of(&trash.menu_fx_template, "outerGlow"),
        (danger.clone(), true, false)
    );
    assert_eq!(trash.menu_fx_template.style(), None);

    let delete = of(&project, DELETE);
    assert!(
        matches!(&delete.symbol_pick, SymbolPick::Bundled { id, from_preset: false, .. } if id == "lucide:trash")
    );
    assert_eq!(delete.symbol.source, Source::Button);
    assert_eq!(
        (delete.tint.value, &delete.tint.source),
        (Some(Rgb([255, 77, 77])), &danger)
    );
    assert!(effect_of(&delete.menu_fx_template, "outerGlow").1);

    let discord = of(&project, DISCORD);
    assert_eq!(
        discord.outcome,
        Outcome::Keep {
            reason: KeepReason::KeepOriginal
        }
    );
    assert_eq!(
        discord.mode.source,
        Source::Catalog {
            level: CatalogLevel::Sprite
        }
    );

    // A yellow global tint changes the first two and not the red ones.
    let mut yellow = project.clone();
    yellow.global.tint = super::settings::Setting::Set(Rgb([255, 255, 0]));
    assert_eq!(of(&yellow, INFO).tint.value, Some(Rgb([255, 255, 0])));
    assert_eq!(of(&yellow, FRIENDS).tint.value, Some(Rgb([255, 255, 0])));
    assert_eq!(of(&yellow, TRASH).tint.value, Some(Rgb([255, 77, 77])));
    assert_eq!(of(&yellow, DELETE).tint.value, Some(Rgb([255, 77, 77])));

    // Resetting the symbol of the delete button gives its preset symbol back, and it stays red.
    let mut reset = project.clone();
    reset.reset_symbols_to_preset(&[DELETE.to_string()], false);
    let delete = of(&reset, DELETE);
    assert!(
        matches!(&delete.symbol_pick, SymbolPick::Bundled { set, from_preset: true, .. } if set == "phosphor")
    );
    assert_eq!(delete.tint.value, Some(Rgb([255, 77, 77])));
}

#[test]
fn each_effect_is_inherited_overridden_or_removed_on_its_own() {
    // The menu gives every symbol a stroke and a drop shadow. One button changes the stroke and
    // adds a glow, a group removes the shadow, and a kind adds a second stroke.
    let project = project(json!({
        "global": { "menuFx": { "symbol": {
            "blending": { "opacity": 90 },
            "effects": { "stroke": { "size": 9 }, "dropShadow": { "distance": 7 } }
        } } },
        "kinds": { "round.symbol": { "menuFx": { "symbol": { "effects": { "stroke#2": { "size": 2 } } } } } },
        "groups": [{ "id": "g1", "name": "Flat", "members": [TRASH],
            "set": { "menuFx": { "symbol": { "effects": { "dropShadow": { "none": true } } } } } }],
        "buttons": { INFO: { "menuFx": { "symbol": { "effects": {
            "stroke": { "size": 3 }, "outerGlow": {}
        } } } } }
    }));
    let stroke_size = |fx: &ResolvedFx, name: &str| match fx
        .effect(slot(name))
        .and_then(|effect| effect.value.as_ref())
    {
        Some(crate::core::mass_fx::style::Effect::Stroke(stroke)) => Some(stroke.size),
        _ => None,
    };

    // The button's own stroke, and still the menu's shadow and the kind's second stroke.
    let info = of(&project, INFO).menu_fx_symbol;
    assert_eq!(
        drawn_effects(&info),
        ["stroke", "stroke#2", "outerGlow", "dropShadow"]
    );
    assert_eq!(effect_of(&info, "stroke"), (Source::Button, false, true));
    assert_eq!(stroke_size(&info, "stroke"), Some(3));
    assert_eq!(
        effect_of(&info, "stroke#2"),
        (kind_source("round.symbol"), false, true)
    );
    assert_eq!(effect_of(&info, "outerGlow"), (Source::Button, false, true));
    assert_eq!(
        effect_of(&info, "dropShadow"),
        (Source::Global, false, true)
    );
    assert_eq!(info.blending.source, Source::Global);

    // The group removes one effect and the rest stays.
    let trash = of(&project, TRASH).menu_fx_symbol;
    assert_eq!(drawn_effects(&trash), ["stroke", "stroke#2"]);
    assert_eq!(
        effect_of(&trash, "dropShadow"),
        (group_source("g1", "Flat"), true, false)
    );
    assert_eq!(stroke_size(&trash, "stroke"), Some(9));
    // An effect that is none is still listed, so the screen can show it and reset it.
    assert_eq!(trash.effects.len(), 3);

    // A button of another kind has only what the menu gives.
    let friends = of(&project, FRIENDS).menu_fx_symbol;
    assert_eq!(drawn_effects(&friends), ["stroke", "dropShadow"]);

    // The style that is drawn lists the effects in the dialog's order with the menu's blending.
    let style = info.style().expect("style");
    assert_eq!(style.effects.len(), 4);
    assert_eq!(style.blending.opacity, 90);
    assert_eq!(
        style.global_light,
        crate::core::mass_fx::style::GlobalLight::default()
    );

    // Resetting the button's stroke gives the menu's back and leaves its glow.
    let mut reset = project.clone();
    reset
        .buttons
        .get_mut(INFO)
        .unwrap()
        .menu_fx
        .symbol
        .effects
        .remove(&slot("stroke"));
    let info = of(&reset, INFO).menu_fx_symbol;
    assert_eq!(effect_of(&info, "stroke"), (Source::Global, false, true));
    assert_eq!(stroke_size(&info, "stroke"), Some(9));
    assert_eq!(effect_of(&info, "outerGlow"), (Source::Button, false, true));
}

#[test]
fn the_template_and_the_symbol_have_stacks_that_do_not_mix() {
    let project = project(json!({
        "global": { "menuFx": {
            "template": { "effects": { "dropShadow": {}, "outerGlow": {} }, "globalLight": { "angle": 120 } },
            "symbol": { "effects": { "stroke": {} } }
        } },
        "buttons": { INFO: { "menuFx": {
            "template": { "effects": { "outerGlow": { "none": true } } },
            "symbol": { "effects": { "dropShadow": {} }, "blending": { "opacity": 40 } }
        } } }
    }));
    let info = of(&project, INFO);
    // Removing the template's glow does nothing to the symbol, and the symbol's shadow is its own.
    assert_eq!(drawn_effects(&info.menu_fx_template), ["dropShadow"]);
    assert_eq!(
        drawn_effects(&info.menu_fx_symbol),
        ["stroke", "dropShadow"]
    );
    assert_eq!(
        effect_of(&info.menu_fx_template, "dropShadow"),
        (Source::Global, false, true)
    );
    assert_eq!(
        effect_of(&info.menu_fx_symbol, "dropShadow"),
        (Source::Button, false, true)
    );
    // Blending and the light are settings of their own, for each part.
    assert_eq!(
        info.menu_fx_template
            .global_light
            .value
            .map(|light| light.angle),
        Some(120)
    );
    assert_eq!(info.menu_fx_symbol.global_light.value, None);
    assert_eq!(info.menu_fx_template.blending.value, None);
    assert_eq!(
        info.menu_fx_symbol
            .blending
            .value
            .as_ref()
            .map(|blending| blending.opacity),
        Some(40)
    );
    let other = of(&project, TRASH);
    assert_eq!(
        drawn_effects(&other.menu_fx_template),
        ["outerGlow", "dropShadow"]
    );
    assert_eq!(drawn_effects(&other.menu_fx_symbol), ["stroke"]);
}

#[test]
fn an_effect_can_be_set_for_one_state() {
    // The kind grays out the symbol of an "off" toggle with an overlay; "on" toggles have none.
    let project = project(json!({
        "global": { "menuFx": { "symbol": { "effects": { "stroke": {} } } } },
        "kinds": { "round.toggle": { "states": { "off": { "menuFx": { "symbol": { "effects": {
            "colorOverlay": { "color": [128, 128, 128] },
            "stroke": { "none": true }
        } } } } } } },
        "buttons": { AUDIO_OFF: { "menuFx": { "symbol": { "effects": { "stroke": { "size": 2 } } } } } }
    }));
    let off = of(&project, AUDIO_OFF).menu_fx_symbol;
    let overlay = off.effect(slot("colorOverlay")).expect("overlay");
    assert_eq!(overlay.state, Some(ButtonState::Off));
    assert_eq!(overlay.source, kind_source("round.toggle"));
    // The button's own stroke beats the kind's "none" for the state.
    assert_eq!(effect_of(&off, "stroke"), (Source::Button, false, true));
    assert_eq!(drawn_effects(&off), ["stroke", "colorOverlay"]);
    let on = of(&project, AUDIO_ON).menu_fx_symbol;
    assert_eq!(drawn_effects(&on), ["stroke"]);
    assert_eq!(effect_of(&on, "stroke"), (Source::Global, false, true));
}

#[test]
fn a_saved_style_put_on_a_layer_hides_what_weaker_layers_have() {
    use crate::core::mass_fx::style::{Effect, EffectKind, MassFxStyle};
    let mut project = project(json!({
        "global": { "menuFx": { "symbol": { "effects": { "stroke": {}, "dropShadow": {} } } } }
    }));
    let glow = MassFxStyle {
        effects: vec![Effect::with_defaults(EffectKind::OuterGlow)],
        ..MassFxStyle::default()
    };
    // What the button has now is what the style has to replace.
    let now: Vec<EffectSlot> = of(&project, INFO)
        .menu_fx_symbol
        .effects
        .iter()
        .map(|effect| effect.slot)
        .collect();
    let mut layer = super::settings::LayerSettings::default();
    layer.menu_fx.symbol = FxStack::of_style(&glow, &now);
    project.buttons.insert(INFO.to_string(), layer);
    let info = of(&project, INFO).menu_fx_symbol;
    assert_eq!(drawn_effects(&info), ["outerGlow"]);
    assert_eq!(info.style().expect("style").effects, glow.effects);
    // Another button is as it was.
    assert_eq!(
        drawn_effects(&of(&project, TRASH).menu_fx_symbol),
        ["stroke", "dropShadow"]
    );
}

#[test]
fn what_is_drawn_follows_the_mode_the_template_and_what_there_is_to_draw() {
    let template = json!({ "template": { "id": hex("1a") } });
    let outcome = |layers: Value, name: &str| of(&project(layers), name).outcome;
    let keep = |reason| Outcome::Keep { reason };

    // Editor glyphs and game-mode buttons are never generated, whatever is set.
    let forced = json!({ "global": template, "buttons": { BALL: { "mode": "compose", "template": { "id": hex("1a") } } } });
    assert_eq!(outcome(forced, BALL), keep(KeepReason::NotInV1));
    assert!(!of(&project(json!({})), BALL).button.enabled_in_v1);

    // A blank base needs a template.
    assert_eq!(outcome(json!({}), PLAIN), keep(KeepReason::NoTemplate));
    assert_eq!(
        outcome(json!({ "global": template }), PLAIN),
        Outcome::Generate
    );
    assert_eq!(
        outcome(
            json!({ "global": { "template": { "id": { "none": true } } } }),
            PLAIN
        ),
        keep(KeepReason::NothingToDraw)
    );

    // "None" for the mode is the same as keeping the original.
    assert_eq!(
        outcome(
            json!({ "global": template, "buttons": { INFO: { "mode": { "none": true } } } }),
            INFO
        ),
        keep(KeepReason::KeepOriginal)
    );

    // Symbol only: a symbol or a label, or nothing to draw.
    assert_eq!(
        outcome(
            json!({ "buttons": { INFO: { "mode": "symbolOnly" } } }),
            INFO
        ),
        Outcome::Generate
    );
    assert_eq!(
        outcome(
            json!({ "buttons": { INFO: { "mode": "symbolOnly", "symbol": { "ref": { "none": true } } } } }),
            INFO
        ),
        keep(KeepReason::NothingToDraw)
    );
    assert_eq!(
        outcome(
            json!({ "buttons": { INFO: { "mode": "symbolOnly", "symbol": { "ref": { "none": true } }, "label": { "text": "Info" } } } }),
            INFO
        ),
        Outcome::Generate
    );
    assert_eq!(
        outcome(
            json!({ "buttons": { INFO: { "mode": "symbolOnly", "symbol": { "ref": { "none": true } }, "label": { "text": "  " } } } }),
            INFO
        ),
        keep(KeepReason::NothingToDraw)
    );

    // Custom art needs the art.
    assert_eq!(
        outcome(
            json!({ "buttons": { DISCORD: { "mode": "customArt" } } }),
            DISCORD
        ),
        keep(KeepReason::NoArt)
    );
    assert_eq!(
        outcome(
            json!({ "buttons": { DISCORD: { "mode": "customArt", "art": hex("3c") } } }),
            DISCORD
        ),
        Outcome::Generate
    );
    assert_eq!(
        outcome(
            json!({ "global": { "art": hex("3c") }, "buttons": { DISCORD: { "mode": "customArt", "art": { "none": true } } } }),
            DISCORD
        ),
        keep(KeepReason::NoArt)
    );
}

#[test]
fn numbers_out_of_range_are_brought_into_range() {
    let project = project(json!({ "buttons": { INFO: {
        "symbol": { "scale": 99, "padding": 3, "offset": [-7, 7], "rotation": 9999 },
        "label": {
            "scale": 0, "weight": 5000,
            "stroke": { "color": "#000000", "width": 4 },
            "shadow": { "color": "#000000", "opacity": 7, "offset": [3, -3], "blur": 2 }
        }
    } } }));
    let button = of(&project, INFO);
    assert_eq!(
        (
            button.symbol_scale(),
            button.symbol_padding(),
            button.symbol_rotation()
        ),
        (4.0, 0.45, 360.0)
    );
    assert_eq!(button.symbol_offset(), [-1.0, 1.0]);
    assert_eq!((button.label_scale(), button.label_weight()), (0.1, 900));
    assert_eq!(button.label_stroke.value.expect("stroke").width, 0.5);
    let shadow = button.label_shadow.value.expect("shadow");
    assert_eq!(
        (shadow.opacity, shadow.offset, shadow.blur),
        (1.0, [1.0, -1.0], 0.5)
    );
}

#[test]
fn every_catalog_sprite_resolves_and_a_new_project_generates_nothing_without_a_template() {
    let new = Project::new("New");
    let all = resolve_catalog(&new);
    assert_eq!(all.len(), 732);
    assert!(
        all.iter().all(|button| !button.generates()),
        "no template yet"
    );
    assert!(all.iter().all(|button| button.preset.is_some()));
    assert_eq!(resolve_sprite(&new, "not_a_sprite.png"), None);

    // With a template for every shape, the kinds that are on by default are generated and the
    // rest are kept for the reason the catalog gives.
    let mut with_templates = new.clone();
    for shape in [
        Shape::Circle,
        Shape::RoundedSquare,
        Shape::Card,
        Shape::Cross,
        Shape::Long,
        Shape::Tab,
    ] {
        with_templates
            .global
            .template
            .shapes
            .insert(shape, super::settings::Setting::Set(hex("1a")));
    }
    let all = resolve_catalog(&with_templates);
    let catalog = catalog();
    for button in &all {
        let kind = catalog.kind(&button.button.kind).expect("kind");
        let expected = if !kind.enabled_in_v1 {
            Outcome::Keep {
                reason: KeepReason::NotInV1,
            }
        } else if button.button.brand || kind.default_mode == ButtonMode::KeepOriginal {
            Outcome::Keep {
                reason: KeepReason::KeepOriginal,
            }
        } else {
            Outcome::Generate
        };
        assert_eq!(button.outcome, expected, "{}", button.button.name);
    }
    let generated = all.iter().filter(|button| button.generates()).count();
    assert!(
        generated > 150,
        "{generated} buttons are generated by default"
    );
    let not_in_v1 = all
        .iter()
        .filter(|b| {
            b.outcome
                == Outcome::Keep {
                    reason: KeepReason::NotInV1,
                }
        })
        .count();
    assert_eq!(not_in_v1, 267);
}

#[test]
fn a_sprite_outside_the_catalog_resolves_through_the_same_layers_without_a_preset() {
    let button = ButtonInfo {
        name: "geode.loader/baseCircle_Big_Green.png".to_string(),
        kind: "geode.circle".to_string(),
        family: "geode".to_string(),
        shape: Shape::Circle,
        contents: super::catalog::Contents::None,
        state: ButtonState::Normal,
        default_mode: ButtonMode::BaseOnly,
        enabled_in_v1: true,
        not_in_v1_reason: None,
        brand: false,
        label: None,
        no_symbol: false,
        cataloged: false,
    };
    let project = project(json!({
        "global": { "template": { "shapes": { "circle": hex("1a") } } },
        "families": { "geode": { "tint": "#00FF00" } },
        "kinds": { "geode.circle": { "symbol": { "scale": 0.9 } } },
        "groups": [{ "id": "g", "name": "G", "members": [button.name], "set": { "label": { "text": "Mods" } } }]
    }));
    let resolved = resolve(&project, &button);
    assert_eq!(resolved.mode.value, Some(ButtonMode::BaseOnly));
    assert_eq!(resolved.outcome, Outcome::Generate);
    assert_eq!(resolved.tint.source, family_source("geode"));
    assert_eq!(resolved.symbol_scale.source, kind_source("geode.circle"));
    assert_eq!(resolved.label_text.source, group_source("g", "G"));
    assert_eq!(resolved.preset, None);
    assert_eq!(resolved.symbol_pick, SymbolPick::None);
    // An exact symbol works; "preset" has nothing to give.
    let mut with_symbol = project.clone();
    with_symbol.buttons.insert(
        button.name.clone(),
        serde_json::from_value(json!({ "mode": "compose", "symbol": { "ref": "lucide:rocket" } }))
            .expect("layer"),
    );
    assert!(matches!(
        resolve(&with_symbol, &button).symbol_pick,
        SymbolPick::Bundled { .. }
    ));
    with_symbol.buttons.insert(
        button.name.clone(),
        serde_json::from_value(json!({ "mode": "compose", "symbol": { "ref": "preset" } }))
            .expect("layer"),
    );
    assert_eq!(resolve(&with_symbol, &button).symbol_pick, SymbolPick::None);
}

#[test]
fn a_resolved_button_is_written_for_the_screen_with_value_and_source() {
    let project = project(json!({
        "groups": [{ "id": "g1", "name": "Danger", "members": [TRASH], "set": { "tint": "#FF4D4D", "menuFx": { "template": { "effects": { "outerGlow": { "none": true } } } } } }],
        "global": { "menuFx": { "symbol": { "effects": { "stroke": { "size": 5 } } } } }
    }));
    let value = serde_json::to_value(of(&project, TRASH)).expect("json");
    assert_eq!(value["button"]["name"], json!(TRASH));
    assert_eq!(value["button"]["enabledInV1"], json!(true));
    assert_eq!(
        value["tint"],
        json!({ "value": "#FF4D4D", "source": { "layer": "group", "id": "g1", "name": "Danger" }, "state": null, "cleared": false })
    );
    // Each effect of each part with its own value and source.
    assert_eq!(
        value["menuFxTemplate"]["effects"],
        json!([{ "slot": "outerGlow", "value": null,
            "source": { "layer": "group", "id": "g1", "name": "Danger" }, "state": null, "cleared": true }])
    );
    let stroke = &value["menuFxSymbol"]["effects"][0];
    assert_eq!(stroke["slot"], json!("stroke"));
    assert_eq!(stroke["value"]["type"], json!("stroke"));
    assert_eq!(stroke["value"]["size"], json!(5));
    assert_eq!(stroke["source"], json!({ "layer": "global" }));
    assert_eq!(
        value["menuFxSymbol"]["blending"],
        json!({ "value": null, "source": { "layer": "builtIn" }, "state": null, "cleared": false })
    );
    assert_eq!(
        value["symbol"],
        json!({ "value": "preset", "source": { "layer": "preset", "level": "sprite" }, "state": null, "cleared": false })
    );
    assert_eq!(value["symbolPick"]["kind"], json!("bundled"));
    assert_eq!(value["symbolPick"]["fromPreset"], json!(true));
    assert_eq!(value["mode"]["source"], json!({ "layer": "builtIn" }));
    assert_eq!(
        value["outcome"],
        json!({ "kind": "keep", "reason": "noTemplate" })
    );
    assert_eq!(value["preset"]["symbol"], json!("phosphor:trash"));
    assert_eq!(value["symbolSet"]["source"], json!({ "layer": "builtIn" }));
}

#[test]
fn a_kind_that_is_kept_by_default_is_not_switched_on_by_the_global_layer() {
    const FACE: &str = "diffIcon_00_btn_001.png"; // difficulty.face: kept, opt in as symbol only
    let global =
        project(json!({ "global": { "mode": "compose", "template": { "id": hex("1a") } } }));
    let face = of(&global, FACE);
    assert_eq!(face.mode.value, Some(ButtonMode::KeepOriginal));
    assert_eq!(
        face.mode.source,
        Source::Catalog {
            level: CatalogLevel::Kind
        }
    );
    // A kind that is generated by default does follow the global mode.
    let info = of(
        &project(json!({ "global": { "mode": "symbolOnly" } })),
        INFO,
    );
    assert_eq!(
        (info.mode.value, &info.mode.source),
        (Some(ButtonMode::SymbolOnly), &Source::Global)
    );
    assert_eq!(info.outcome, Outcome::Generate);

    // The user opts the kind in on the kind itself, with the mode the catalog suggests.
    let kind = catalog().kind("difficulty.face").expect("kind");
    assert_eq!(kind.opt_in_mode, ButtonMode::SymbolOnly);
    let opted_in = project(json!({ "kinds": { "difficulty.face": { "mode": "symbolOnly" } } }));
    let face = of(&opted_in, FACE);
    assert_eq!(face.mode.source, kind_source("difficulty.face"));
    // Its contents are a drawing, so the catalog gives it no symbol; with one it is generated.
    assert_eq!(
        face.outcome,
        Outcome::Keep {
            reason: KeepReason::NothingToDraw
        }
    );
    let with_symbol = project(
        json!({ "kinds": { "difficulty.face": { "mode": "symbolOnly", "symbol": { "ref": "preset" } } } }),
    );
    assert_eq!(of(&with_symbol, FACE).outcome, Outcome::Generate);
}
