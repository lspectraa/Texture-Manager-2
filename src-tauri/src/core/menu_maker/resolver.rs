//! Decides what a button gets for every setting, and says which layer it came from.
//!
//! From strongest to weakest:
//!
//! 1. the button's own settings;
//! 2. the user's groups the button is in, the one higher in the list first;
//! 3. its kind;
//! 4. its family;
//! 5. the catalog's defaults: "a logo keeps its original art", "a glyph is kept unless the user
//!    asks for it", "a text button has no symbol", the words a text button says;
//! 6. the whole menu (global);
//! 7. what is built in: for the symbol the preset symbol of the button, and for the mode what the
//!    catalog says the button's kind is made of.
//!
//! Every setting is decided on its own: a button can take its tint from a group, its symbol from
//! itself and its template from its family. In one layer, what is set for the button's state
//! beats what is set for every state; a stronger layer beats both.
//!
//! Menu FX goes one step further: every effect of the template's stack and of the symbol's stack
//! is a setting ([`super::menu_fx`]). A button that sets its own Stroke keeps the Drop Shadow a
//! weaker layer gives it, and "none" removes one effect and leaves the others.
//!
//! This is the only place that decides. The preview, the generator and the screen all use
//! [`resolve`], and none of them looks at the layers themselves.

use std::collections::BTreeSet;

use serde::Serialize;

use super::catalog::{
    catalog, ButtonMode, ButtonState, Catalog, CatalogSprite, Contents, NotInV1Reason, Shape,
};
use super::menu_fx::{EffectSlot, FxTarget, ResolvedEffect, ResolvedFx};
use super::project::Project;
use super::raster::{BaseColor, MAX_HUE_TURN};
use super::settings::{Flip, LabelShadow, LabelStroke, LayerSettings, Setting, SymbolChoice};
use super::symbols::{preset_symbols, symbol_library, PresetLevel, PresetSymbol};
use super::Rgb;

/// The symbol set a preset symbol is taken from when no layer chooses one.
pub const DEFAULT_SYMBOL_SET: &str = "phosphor";
pub const DEFAULT_LABEL_WEIGHT: u16 = 700;

/// What the resolver has to know about a button: a sprite of the catalog, or a sprite of a Geode
/// mod.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ButtonInfo {
    /// The frame name, without a quality level.
    pub name: String,
    pub kind: String,
    pub family: String,
    pub shape: Shape,
    pub contents: Contents,
    pub state: ButtonState,
    pub default_mode: ButtonMode,
    pub enabled_in_v1: bool,
    pub not_in_v1_reason: Option<NotInV1Reason>,
    pub brand: bool,
    /// The words the game's own sprite says.
    pub label: Option<String>,
    pub no_symbol: bool,
    /// A sprite of the catalog. Only these have a preset symbol.
    pub cataloged: bool,
}

impl ButtonInfo {
    pub fn of_catalog(catalog: &Catalog, sprite: &CatalogSprite) -> Self {
        let kind = catalog.kind_of(sprite);
        Self {
            name: sprite.name.clone(),
            kind: kind.id.clone(),
            family: kind.family.clone(),
            shape: kind.shape,
            contents: kind.contents,
            state: sprite.state,
            default_mode: kind.default_mode,
            enabled_in_v1: kind.enabled_in_v1,
            not_in_v1_reason: kind.not_in_v1_reason,
            brand: sprite.brand,
            label: sprite.label.clone(),
            no_symbol: sprite.no_symbol,
            cataloged: true,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CatalogLevel {
    Sprite,
    Kind,
}

/// The layer a value came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "layer", rename_all = "camelCase")]
pub enum Source {
    Button,
    #[serde(rename_all = "camelCase")]
    Group {
        id: String,
        name: String,
    },
    #[serde(rename_all = "camelCase")]
    Kind {
        id: String,
    },
    #[serde(rename_all = "camelCase")]
    Family {
        id: String,
    },
    /// A default of the catalog, for the sprite or for its kind.
    #[serde(rename_all = "camelCase")]
    Catalog {
        level: CatalogLevel,
    },
    Global,
    /// The preset symbol, from the sprite's own meaning or its kind's or family's.
    #[serde(rename_all = "camelCase")]
    Preset {
        level: PresetLevel,
    },
    BuiltIn,
}

/// One decided setting.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resolved<T> {
    /// `None`: the button has none of this.
    pub value: Option<T>,
    pub source: Source,
    /// The value was set for this state of the button, not for every state.
    pub state: Option<ButtonState>,
    /// A layer said "none". False when no layer said anything and nothing is built in.
    pub cleared: bool,
}

/// The symbol a button is drawn with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SymbolPick {
    None,
    #[serde(rename_all = "camelCase")]
    Bundled {
        /// `set:name`.
        id: String,
        set: String,
        from_preset: bool,
        /// The chosen set has no symbol for the button's meaning; the preset's set is used.
        set_fallback: bool,
        /// The symbol is a company's logo.
        trademark: bool,
    },
    #[serde(rename_all = "camelCase")]
    User {
        asset: String,
    },
    /// The project names a bundled symbol this version of the app does not have.
    #[serde(rename_all = "camelCase")]
    Missing {
        id: String,
    },
}

/// Why a button stays as it is in the source.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum KeepReason {
    /// An editor glyph or a game-mode button: not generated in this version.
    NotInV1,
    /// The mode says so.
    KeepOriginal,
    /// No layer gives a template for the button's shape.
    NoTemplate,
    /// The mode is custom art and no layer gives the art.
    NoArt,
    /// There is no template, no symbol and no label to draw.
    NothingToDraw,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Outcome {
    Generate,
    #[serde(rename_all = "camelCase")]
    Keep {
        reason: KeepReason,
    },
}

/// Everything a button gets.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedButton {
    pub button: ButtonInfo,
    /// The ids of the user's groups the button is in, strongest first.
    pub groups: Vec<String>,
    pub mode: Resolved<ButtonMode>,
    pub template: Resolved<String>,
    pub template_variant: Resolved<ButtonState>,
    pub template_scale: Resolved<f32>,
    /// The color the template is multiplied by. No value: no tint.
    pub template_tint: Resolved<Rgb>,
    /// Degrees the template's colors are turned, -180 to 180.
    pub template_hue: Resolved<f32>,
    /// -1 to 1.
    pub template_saturation: Resolved<f32>,
    /// -1 to 1.
    pub template_brightness: Resolved<f32>,
    pub symbol_set: Resolved<String>,
    pub symbol: Resolved<SymbolChoice>,
    pub symbol_scale: Resolved<f32>,
    pub symbol_padding: Resolved<f32>,
    pub symbol_offset: Resolved<[f32; 2]>,
    pub symbol_rotation: Resolved<f32>,
    pub symbol_flip: Resolved<Flip>,
    pub tint: Resolved<Rgb>,
    pub label_text: Resolved<String>,
    pub label_font: Resolved<String>,
    pub label_weight: Resolved<u16>,
    pub label_italic: Resolved<bool>,
    pub label_color: Resolved<Rgb>,
    pub label_scale: Resolved<f32>,
    pub label_stroke: Resolved<LabelStroke>,
    pub label_shadow: Resolved<LabelShadow>,
    /// The effects on the template, or on the custom art that takes its place.
    pub menu_fx_template: ResolvedFx,
    /// The effects on the symbol and the label.
    pub menu_fx_symbol: ResolvedFx,
    pub art: Resolved<String>,
    /// The button's preset symbol in the resolved symbol set, whatever symbol it has now: what
    /// "reset to preset" gives. `None` for a sprite that is not in the catalog.
    pub preset: Option<PresetSymbol>,
    /// The symbol that is drawn.
    pub symbol_pick: SymbolPick,
    pub outcome: Outcome,
}

impl ResolvedButton {
    pub fn mode(&self) -> ButtonMode {
        self.mode.value.unwrap_or(ButtonMode::KeepOriginal)
    }

    /// The library id of the template the button is drawn on. `None` for a button without a base.
    pub fn drawn_template(&self) -> Option<&str> {
        matches!(self.mode(), ButtonMode::Compose | ButtonMode::BaseOnly)
            .then_some(self.template.value.as_deref())
            .flatten()
    }

    /// The state whose template art is used.
    pub fn variant(&self) -> ButtonState {
        self.template_variant.value.unwrap_or(self.button.state)
    }

    pub fn template_scale(&self) -> f32 {
        self.template_scale.value.unwrap_or(1.0)
    }

    /// What is done to the colors of the template, or of the custom art in its place.
    pub fn base_color(&self) -> BaseColor {
        BaseColor {
            tint: self.template_tint.value,
            hue: self.template_hue.value.unwrap_or(0.0),
            saturation: self.template_saturation.value.unwrap_or(0.0),
            brightness: self.template_brightness.value.unwrap_or(0.0),
        }
    }

    pub fn symbol_scale(&self) -> f32 {
        self.symbol_scale.value.unwrap_or(1.0)
    }

    pub fn symbol_padding(&self) -> f32 {
        self.symbol_padding.value.unwrap_or(0.0)
    }

    pub fn symbol_offset(&self) -> [f32; 2] {
        self.symbol_offset.value.unwrap_or([0.0, 0.0])
    }

    pub fn symbol_rotation(&self) -> f32 {
        self.symbol_rotation.value.unwrap_or(0.0)
    }

    pub fn symbol_flip(&self) -> Flip {
        self.symbol_flip.value.unwrap_or_default()
    }

    pub fn label_weight(&self) -> u16 {
        self.label_weight.value.unwrap_or(DEFAULT_LABEL_WEIGHT)
    }

    pub fn label_italic(&self) -> bool {
        self.label_italic.value.unwrap_or(false)
    }

    pub fn label_color(&self) -> Rgb {
        self.label_color.value.unwrap_or(Rgb::WHITE)
    }

    pub fn label_scale(&self) -> f32 {
        self.label_scale.value.unwrap_or(1.0)
    }

    pub fn generates(&self) -> bool {
        self.outcome == Outcome::Generate
    }
}

struct Layer<'a> {
    settings: &'a LayerSettings,
    source: Source,
}

/// The effects of one part of a button: each effect any layer names is decided on its own, and
/// so are the blending options and the light.
fn resolve_fx<'a>(layers: &'a [Layer<'a>], state: ButtonState, target: FxTarget) -> ResolvedFx {
    let mut slots: BTreeSet<EffectSlot> = BTreeSet::new();
    for layer in layers {
        let blocks = [Some(layer.settings), layer.settings.states.get(&state)];
        for block in blocks.into_iter().flatten() {
            slots.extend(block.menu_fx.stack(target).effects.keys().copied());
        }
    }
    let effects = slots
        .into_iter()
        .filter_map(|slot| {
            pick(layers, state, |layer| {
                layer
                    .menu_fx
                    .stack(target)
                    .effects
                    .get(&slot)
                    .and_then(Setting::stated)
            })
            .map(|effect| ResolvedEffect { slot, effect })
        })
        .collect();
    ResolvedFx {
        blending: pick(layers, state, |layer| {
            layer.menu_fx.stack(target).blending.stated()
        })
        .unwrap_or_else(|| built_in(None)),
        global_light: pick(layers, state, |layer| {
            layer.menu_fx.stack(target).global_light.stated()
        })
        .unwrap_or_else(|| built_in(None)),
        effects,
    }
}

/// What a layer says about one setting: `None` nothing, `Some(None)` "none", `Some(Some(value))`
/// a value.
type Stated<'a, T> = Option<Option<&'a T>>;

fn pick<'a, T: Clone + 'a>(
    layers: &'a [Layer<'a>],
    state: ButtonState,
    get: impl Fn(&'a LayerSettings) -> Stated<'a, T>,
) -> Option<Resolved<T>> {
    for layer in layers {
        let for_state = layer
            .settings
            .states
            .get(&state)
            .and_then(&get)
            .map(|value| (value, Some(state)));
        let stated = for_state.or_else(|| get(layer.settings).map(|value| (value, None)));
        if let Some((value, state)) = stated {
            return Some(Resolved {
                value: value.cloned(),
                source: layer.source.clone(),
                state,
                cleared: value.is_none(),
            });
        }
    }
    None
}

fn built_in<T>(value: Option<T>) -> Resolved<T> {
    Resolved {
        value,
        source: Source::BuiltIn,
        state: None,
        cleared: false,
    }
}

fn clamped(mut resolved: Resolved<f32>, low: f32, high: f32) -> Resolved<f32> {
    resolved.value = resolved.value.map(|value| value.clamp(low, high));
    resolved
}

/// The catalog's defaults for a button, for its sprite and for its kind.
fn catalog_defaults(button: &ButtonInfo) -> (LayerSettings, LayerSettings) {
    let mut sprite = LayerSettings::default();
    if button.brand {
        sprite.mode = Setting::Set(ButtonMode::KeepOriginal);
    }
    if let Some(label) = &button.label {
        sprite.label.text = Setting::Set(label.clone());
    }
    if button.no_symbol {
        sprite.symbol.choice = Setting::Clear;
    }

    // A kind that is generated by default takes its mode from the built-in values, below the
    // global layer, so the user can change it for the whole menu. A kind that is kept by default
    // is kept by the catalog: a global "compose" must not turn every glyph into a button.
    let mut kind = LayerSettings::default();
    if button.default_mode == ButtonMode::KeepOriginal {
        kind.mode = Setting::Set(ButtonMode::KeepOriginal);
    }
    if !matches!(button.contents, Contents::Symbol | Contents::SymbolText) {
        kind.symbol.choice = Setting::Clear;
    }
    (sprite, kind)
}

/// What `project` gives `button`.
pub fn resolve(project: &Project, button: &ButtonInfo) -> ResolvedButton {
    let empty = LayerSettings::default();
    let (sprite_defaults, kind_defaults) = catalog_defaults(button);

    let mut layers: Vec<Layer> = Vec::new();
    if let Some(settings) = project.buttons.get(&button.name) {
        layers.push(Layer {
            settings,
            source: Source::Button,
        });
    }
    let mut groups = Vec::new();
    for group in &project.groups {
        if group.members.contains(&button.name) {
            groups.push(group.id.clone());
            layers.push(Layer {
                settings: &group.settings,
                source: Source::Group {
                    id: group.id.clone(),
                    name: group.name.clone(),
                },
            });
        }
    }
    layers.push(Layer {
        settings: project.kinds.get(&button.kind).unwrap_or(&empty),
        source: Source::Kind {
            id: button.kind.clone(),
        },
    });
    layers.push(Layer {
        settings: project.families.get(&button.family).unwrap_or(&empty),
        source: Source::Family {
            id: button.family.clone(),
        },
    });
    layers.push(Layer {
        settings: &sprite_defaults,
        source: Source::Catalog {
            level: CatalogLevel::Sprite,
        },
    });
    layers.push(Layer {
        settings: &kind_defaults,
        source: Source::Catalog {
            level: CatalogLevel::Kind,
        },
    });
    layers.push(Layer {
        settings: &project.global,
        source: Source::Global,
    });
    let layers = &layers[..];
    let state = button.state;
    let shape = button.shape;

    let mode = pick(layers, state, |layer| layer.mode.stated())
        .unwrap_or_else(|| built_in(Some(button.default_mode)));
    // One template for every shape beats a template for the button's shape in the same layer.
    let template = pick(layers, state, |layer| {
        layer
            .template
            .id
            .stated()
            .or_else(|| layer.template.shapes.get(&shape).and_then(|id| id.stated()))
    })
    .unwrap_or_else(|| built_in(None));
    let template_variant = pick(layers, state, |layer| layer.template.variant.stated())
        .unwrap_or_else(|| built_in(None));

    let symbol_set = pick(layers, state, |layer| layer.symbol.set.stated())
        .unwrap_or_else(|| built_in(Some(DEFAULT_SYMBOL_SET.to_string())));
    let chosen_set = symbol_set.value.as_deref();
    let preset = if button.cataloged {
        let catalog = catalog();
        catalog
            .sprite(&button.name)
            .and_then(|sprite| preset_symbols().symbol_of(catalog, sprite, chosen_set))
    } else {
        None
    };
    let symbol =
        pick(layers, state, |layer| layer.symbol.choice.stated()).unwrap_or_else(
            || match &preset {
                Some(preset) => Resolved {
                    value: Some(SymbolChoice::Preset),
                    source: Source::Preset {
                        level: preset.level,
                    },
                    state: None,
                    cleared: false,
                },
                None => built_in(None),
            },
        );
    let symbol_pick = match &symbol.value {
        None => SymbolPick::None,
        Some(SymbolChoice::Preset) => match &preset {
            Some(preset) => SymbolPick::Bundled {
                id: preset.symbol.clone(),
                set: preset.set.clone(),
                from_preset: true,
                set_fallback: preset.set_fallback,
                trademark: preset.trademark,
            },
            None => SymbolPick::None,
        },
        Some(SymbolChoice::Bundled(id)) => match symbol_library().symbol(id) {
            Some(record) => SymbolPick::Bundled {
                id: id.clone(),
                set: record.set.clone(),
                from_preset: false,
                set_fallback: false,
                trademark: record.meanings.iter().any(|meaning| {
                    preset_symbols()
                        .meaning(meaning)
                        .is_some_and(|meaning| meaning.trademark)
                }),
            },
            None => SymbolPick::Missing { id: id.clone() },
        },
        Some(SymbolChoice::User(asset)) => SymbolPick::User {
            asset: asset.clone(),
        },
    };

    let number = |get: fn(&LayerSettings) -> &Setting<f32>, low: f32, high: f32| {
        clamped(
            pick(layers, state, |layer| get(layer).stated()).unwrap_or_else(|| built_in(None)),
            low,
            high,
        )
    };
    let template_scale = number(|layer| &layer.template.scale, 0.1, 2.0);
    let template_tint =
        pick(layers, state, |layer| layer.template.tint.stated()).unwrap_or_else(|| built_in(None));
    let template_hue = number(|layer| &layer.template.hue, -MAX_HUE_TURN, MAX_HUE_TURN);
    let template_saturation = number(|layer| &layer.template.saturation, -1.0, 1.0);
    let template_brightness = number(|layer| &layer.template.brightness, -1.0, 1.0);
    let symbol_scale = number(|layer| &layer.symbol.scale, 0.1, 4.0);
    let symbol_padding = number(|layer| &layer.symbol.padding, 0.0, 0.45);
    let symbol_rotation = number(|layer| &layer.symbol.rotation, -360.0, 360.0);
    let label_scale = number(|layer| &layer.label.scale, 0.1, 4.0);
    let mut symbol_offset =
        pick(layers, state, |layer| layer.symbol.offset.stated()).unwrap_or_else(|| built_in(None));
    symbol_offset.value = symbol_offset
        .value
        .map(|[x, y]| [x.clamp(-1.0, 1.0), y.clamp(-1.0, 1.0)]);
    let symbol_flip =
        pick(layers, state, |layer| layer.symbol.flip.stated()).unwrap_or_else(|| built_in(None));

    let tint = pick(layers, state, |layer| layer.tint.stated())
        .unwrap_or_else(|| built_in(Some(Rgb::WHITE)));

    let label_text =
        pick(layers, state, |layer| layer.label.text.stated()).unwrap_or_else(|| built_in(None));
    let label_font =
        pick(layers, state, |layer| layer.label.font.stated()).unwrap_or_else(|| built_in(None));
    let mut label_weight =
        pick(layers, state, |layer| layer.label.weight.stated()).unwrap_or_else(|| built_in(None));
    label_weight.value = label_weight.value.map(|weight| weight.clamp(100, 900));
    let label_italic =
        pick(layers, state, |layer| layer.label.italic.stated()).unwrap_or_else(|| built_in(None));
    let label_color =
        pick(layers, state, |layer| layer.label.color.stated()).unwrap_or_else(|| built_in(None));
    let mut label_stroke =
        pick(layers, state, |layer| layer.label.stroke.stated()).unwrap_or_else(|| built_in(None));
    label_stroke.value = label_stroke.value.map(|stroke| LabelStroke {
        width: stroke.width.clamp(0.0, 0.5),
        ..stroke
    });
    let mut label_shadow =
        pick(layers, state, |layer| layer.label.shadow.stated()).unwrap_or_else(|| built_in(None));
    label_shadow.value = label_shadow.value.map(|shadow| LabelShadow {
        color: shadow.color,
        opacity: shadow.opacity.clamp(0.0, 1.0),
        offset: [
            shadow.offset[0].clamp(-1.0, 1.0),
            shadow.offset[1].clamp(-1.0, 1.0),
        ],
        blur: shadow.blur.clamp(0.0, 0.5),
    });

    let menu_fx_template = resolve_fx(layers, state, FxTarget::Template);
    let menu_fx_symbol = resolve_fx(layers, state, FxTarget::Symbol);
    let art = pick(layers, state, |layer| layer.art.stated()).unwrap_or_else(|| built_in(None));

    let has_symbol = symbol_pick != SymbolPick::None;
    let has_label = label_text
        .value
        .as_deref()
        .is_some_and(|text| !text.trim().is_empty());
    let keep = |reason| Outcome::Keep { reason };
    let outcome = if !button.enabled_in_v1 {
        keep(KeepReason::NotInV1)
    } else {
        match mode.value.unwrap_or(ButtonMode::KeepOriginal) {
            ButtonMode::KeepOriginal => keep(KeepReason::KeepOriginal),
            ButtonMode::CustomArt if art.value.is_none() => keep(KeepReason::NoArt),
            ButtonMode::CustomArt => Outcome::Generate,
            ButtonMode::BaseOnly if template.value.is_some() => Outcome::Generate,
            ButtonMode::BaseOnly if template.cleared => keep(KeepReason::NothingToDraw),
            ButtonMode::BaseOnly => keep(KeepReason::NoTemplate),
            // Without a template for its shape a button is kept, not drawn as a bare symbol.
            // "None" for the template is the user asking for exactly that bare symbol.
            ButtonMode::Compose if template.value.is_none() && !template.cleared => {
                keep(KeepReason::NoTemplate)
            }
            ButtonMode::Compose if template.value.is_some() => Outcome::Generate,
            ButtonMode::Compose | ButtonMode::SymbolOnly if has_symbol || has_label => {
                Outcome::Generate
            }
            ButtonMode::Compose | ButtonMode::SymbolOnly => keep(KeepReason::NothingToDraw),
        }
    };

    ResolvedButton {
        button: button.clone(),
        groups,
        mode,
        template,
        template_variant,
        template_scale,
        template_tint,
        template_hue,
        template_saturation,
        template_brightness,
        symbol_set,
        symbol,
        symbol_scale,
        symbol_padding,
        symbol_offset,
        symbol_rotation,
        symbol_flip,
        tint,
        label_text,
        label_font,
        label_weight,
        label_italic,
        label_color,
        label_scale,
        label_stroke,
        label_shadow,
        menu_fx_template,
        menu_fx_symbol,
        art,
        preset,
        symbol_pick,
        outcome,
    }
}

/// What `project` gives a sprite of the catalog.
#[cfg(test)]
pub fn resolve_sprite(project: &Project, name: &str) -> Option<ResolvedButton> {
    let catalog = catalog();
    let sprite = catalog.sprite(name)?;
    Some(resolve(project, &ButtonInfo::of_catalog(catalog, sprite)))
}

/// What `project` gives every sprite of the catalog, in catalog order.
pub fn resolve_catalog(project: &Project) -> Vec<ResolvedButton> {
    let catalog = catalog();
    catalog
        .sprites
        .iter()
        .map(|sprite| resolve(project, &ButtonInfo::of_catalog(catalog, sprite)))
        .collect()
}
