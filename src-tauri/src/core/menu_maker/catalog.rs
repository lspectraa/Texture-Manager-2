//! The game's menu buttons, as data.
//!
//! `resources/menu-maker/catalog.json` lists every sprite Menu Maker knows: its sheet, its kind,
//! its state, the size of its canvas at each quality level and, for a button with text, what the
//! text says. A kind belongs to one family. Families and kinds are the groups a user can give
//! settings to without making a group of their own.
//!
//! The sizes are the game's own: [`tests`] checks them against a game folder when one is given.
//! The file is versioned (`catalogVersion`) and a project records the version it was made with.

use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use super::Quality;

const CATALOG_JSON: &str = include_str!("../../../resources/menu-maker/catalog.json");
/// The `schema` this program reads.
pub const CATALOG_SCHEMA: u32 = 1;

/// How a button is made.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ButtonMode {
    /// A template with a symbol, a label, or both on it.
    Compose,
    /// The template alone.
    BaseOnly,
    /// A symbol or a label on an empty canvas: for sprites the game draws on a button of its own.
    /// Written as `iconOnly` at first; that name is still read.
    #[serde(alias = "iconOnly")]
    SymbolOnly,
    /// The sprite stays as it is in the source sheet.
    KeepOriginal,
    /// A finished picture of the user's is the button. Never a default: the user picks it.
    CustomArt,
}

/// The state a sprite shows. The game has a sprite per state, so this is a fact of the catalog
/// and is never read from a name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ButtonState {
    Normal,
    On,
    Off,
    Disabled,
    Mod,
}

/// The outline a kind's buttons have in the game. A template is made for one shape.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Shape {
    Circle,
    RoundedSquare,
    Card,
    Cross,
    Long,
    Tab,
    /// The sprite is a symbol or a text with no button under it.
    None,
    /// The sprite is a drawing, not a button with something on it.
    Art,
}

/// What the game's own sprite shows on its base.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Contents {
    Symbol,
    Text,
    SymbolText,
    None,
    Art,
}

/// Why a kind is left out of what the first version generates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NotInV1Reason {
    EditorGlyph,
    GameMode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Family {
    pub id: String,
    pub name: String,
}

/// A box on a template's face, in fractions of the face: its middle and its size.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Slot {
    pub cx: f32,
    pub cy: f32,
    pub w: f32,
    pub h: f32,
}

/// Where a symbol and a label go on a button of one shape, unless a template says otherwise.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShapeSlots {
    pub name: String,
    /// The symbol when there is no label.
    pub symbol: Slot,
    /// The symbol when there is a label too.
    pub symbol_with_label: Slot,
    /// The label when there is a symbol too.
    pub label: Slot,
    /// The label when there is no symbol.
    pub label_only: Slot,
    /// The symbol box is a square whose side is `symbol.h` of the face's height, for shapes that are
    /// much wider than high.
    #[serde(default)]
    pub symbol_box_from_height: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Kind {
    pub id: String,
    pub family: String,
    pub name: String,
    pub shape: Shape,
    pub contents: Contents,
    /// What a new project does with the kind.
    pub default_mode: ButtonMode,
    /// What to switch to when the user wants a kind that is kept by default to be generated.
    pub opt_in_mode: ButtonMode,
    /// False for editor glyphs and game-mode buttons: they are in the catalog and have preset
    /// symbols, and the first version does not generate them whatever the settings say.
    pub enabled_in_v1: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub not_in_v1_reason: Option<NotInV1Reason>,
}

/// Canvas sizes of a sprite, in pixels, by quality level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpriteSizes {
    pub sd: [u32; 2],
    pub hd: [u32; 2],
    pub uhd: [u32; 2],
}

impl SpriteSizes {
    pub fn at(&self, quality: Quality) -> (u32, u32) {
        let [width, height] = match quality {
            Quality::Sd => self.sd,
            Quality::Hd => self.hd,
            Quality::Uhd => self.uhd,
        };
        (width, height)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogSprite {
    /// The frame name, without a quality level: one name covers all three.
    pub name: String,
    pub kind: String,
    /// The sheet stem without a quality suffix, such as `GJ_GameSheet03`.
    pub sheet: String,
    pub state: ButtonState,
    pub sizes: SpriteSizes,
    /// A logo or a name someone else owns. Kept as the original art unless the user replaces it,
    /// and replacing it is reported with a trademark notice.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub brand: bool,
    /// What the game's sprite says, for a button with text. Lines are split with `\n`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// The sprite is its kind's base with nothing on it, such as the empty check box.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub no_symbol: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub schema: u32,
    pub catalog_version: String,
    pub game_version: String,
    pub families: Vec<Family>,
    pub shapes: BTreeMap<Shape, ShapeSlots>,
    pub kinds: Vec<Kind>,
    pub sprites: Vec<CatalogSprite>,
    #[serde(skip)]
    sprite_index: HashMap<String, usize>,
    #[serde(skip)]
    kind_index: HashMap<String, usize>,
}

impl Catalog {
    fn parse(json: &str) -> Result<Self, String> {
        let mut catalog: Catalog = serde_json::from_str(json).map_err(|err| err.to_string())?;
        if catalog.schema != CATALOG_SCHEMA {
            return Err(format!("catalog schema {} is not read", catalog.schema));
        }
        catalog.sprite_index = catalog
            .sprites
            .iter()
            .enumerate()
            .map(|(index, sprite)| (sprite.name.clone(), index))
            .collect();
        catalog.kind_index = catalog
            .kinds
            .iter()
            .enumerate()
            .map(|(index, kind)| (kind.id.clone(), index))
            .collect();
        Ok(catalog)
    }

    pub fn sprite(&self, name: &str) -> Option<&CatalogSprite> {
        self.sprite_index.get(name).map(|&at| &self.sprites[at])
    }

    pub fn kind(&self, id: &str) -> Option<&Kind> {
        self.kind_index.get(id).map(|&at| &self.kinds[at])
    }

    #[cfg(test)]
    pub fn family(&self, id: &str) -> Option<&Family> {
        self.families.iter().find(|family| family.id == id)
    }

    /// The kind of a catalog sprite. Every sprite of the catalog has one.
    pub fn kind_of(&self, sprite: &CatalogSprite) -> &Kind {
        self.kind(&sprite.kind)
            .expect("the catalog test checks that every sprite names a kind")
    }

    pub fn slots(&self, shape: Shape) -> &ShapeSlots {
        self.shapes
            .get(&shape)
            .expect("the catalog test checks that every shape has slots")
    }

    /// The sheet stems, without a quality suffix, that hold catalog sprites.
    pub fn sheets(&self) -> Vec<&str> {
        let mut sheets: Vec<&str> = self.sprites.iter().map(|s| s.sheet.as_str()).collect();
        sheets.sort_unstable();
        sheets.dedup();
        sheets
    }
}

/// The catalog that is part of the program.
pub fn catalog() -> &'static Catalog {
    static CATALOG: OnceLock<Catalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        Catalog::parse(CATALOG_JSON).expect("the bundled catalog is checked by its tests")
    })
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeMap, BTreeSet};
    use std::path::PathBuf;

    use plist::Value;

    use super::*;
    use crate::core::plist::frame_canvas_size;

    #[test]
    fn the_catalog_has_13_families_52_kinds_and_732_sprites() {
        let catalog = catalog();
        assert_eq!(catalog.families.len(), 13);
        assert_eq!(catalog.kinds.len(), 52);
        assert_eq!(catalog.sprites.len(), 732);
        assert_eq!(catalog.catalog_version, "gd-2.2-1");
    }

    #[test]
    fn every_sprite_has_one_kind_and_every_kind_one_family() {
        let catalog = catalog();
        let mut names = BTreeSet::new();
        for sprite in &catalog.sprites {
            assert!(
                names.insert(&sprite.name),
                "{} is listed twice",
                sprite.name
            );
            assert!(catalog.kind(&sprite.kind).is_some(), "{}", sprite.name);
            assert!(sprite.name.ends_with(".png"), "{}", sprite.name);
        }
        let mut kinds = BTreeSet::new();
        for kind in &catalog.kinds {
            assert!(kinds.insert(&kind.id), "{} is listed twice", kind.id);
            assert!(catalog.family(&kind.family).is_some(), "{}", kind.id);
            assert!(
                catalog.sprites.iter().any(|sprite| sprite.kind == kind.id),
                "{} has no sprite",
                kind.id
            );
            assert!(catalog.shapes.contains_key(&kind.shape), "{}", kind.id);
        }
        for family in &catalog.families {
            assert!(
                catalog.kinds.iter().any(|kind| kind.family == family.id),
                "{} has no kind",
                family.id
            );
        }
    }

    #[test]
    fn editor_glyphs_and_game_mode_buttons_are_listed_and_not_generated_in_v1() {
        let catalog = catalog();
        let off: BTreeMap<&str, NotInV1Reason> = catalog
            .kinds
            .iter()
            .filter(|kind| !kind.enabled_in_v1)
            .map(|kind| (kind.id.as_str(), kind.not_in_v1_reason.expect("a reason")))
            .collect();
        let expected: BTreeMap<&str, NotInV1Reason> = [
            ("editor.actionGlyph", NotInV1Reason::EditorGlyph),
            ("editor.actionLabel", NotInV1Reason::EditorGlyph),
            ("editor.mode", NotInV1Reason::EditorGlyph),
            ("editor.nudge", NotInV1Reason::EditorGlyph),
            ("editor.object", NotInV1Reason::EditorGlyph),
            ("editor.toggleGlyph", NotInV1Reason::EditorGlyph),
            ("editor.warp", NotInV1Reason::EditorGlyph),
            ("garage.typeToggle", NotInV1Reason::GameMode),
            ("play.controller", NotInV1Reason::GameMode),
            ("play.touch", NotInV1Reason::GameMode),
        ]
        .into_iter()
        .collect();
        assert_eq!(off, expected);
        for kind in catalog.kinds.iter().filter(|kind| kind.enabled_in_v1) {
            assert_eq!(kind.not_in_v1_reason, None, "{}", kind.id);
        }
        // They are still there, with their sprites.
        assert_eq!(
            catalog
                .sprites
                .iter()
                .filter(|sprite| !catalog.kind_of(sprite).enabled_in_v1)
                .count(),
            267
        );
    }

    #[test]
    fn social_logos_are_marked_as_brands_and_kept_by_default() {
        let catalog = catalog();
        let social = catalog.kind("square.social").expect("kind");
        assert_eq!(social.default_mode, ButtonMode::KeepOriginal);
        let logos: Vec<&CatalogSprite> = catalog
            .sprites
            .iter()
            .filter(|sprite| sprite.kind == "square.social")
            .collect();
        assert_eq!(logos.len(), 9);
        assert!(logos.iter().all(|sprite| sprite.brand));
        // Brand art in other kinds is marked too.
        for name in ["GJ_ngBtn_001.png", "gplusSignIn_001.png"] {
            assert!(catalog.sprite(name).expect(name).brand, "{name}");
        }
        assert!(!catalog.sprite("GJ_playBtn_001.png").expect("play").brand);
    }

    #[test]
    fn states_come_from_the_catalog() {
        let catalog = catalog();
        let state = |name: &str| catalog.sprite(name).expect(name).state;
        assert_eq!(state("GJ_musicOnBtn_001.png"), ButtonState::On);
        assert_eq!(state("GJ_musicOffBtn_001.png"), ButtonState::Off);
        assert_eq!(state("gj_shipBtn_off_001.png"), ButtonState::Off);
        assert_eq!(state("GJ_likeBtn2_001.png"), ButtonState::Disabled);
        assert_eq!(state("GJ_starBtnMod_001.png"), ButtonState::Mod);
        // A `2` at the end of a name is not a rule: these are buttons of their own.
        assert_eq!(state("GJ_playBtn2_001.png"), ButtonState::Normal);
        assert_eq!(state("GJ_copyBtn2_001.png"), ButtonState::Normal);
    }

    #[test]
    fn every_button_with_text_has_the_text_and_sizes_shrink_with_quality() {
        let catalog = catalog();
        for sprite in &catalog.sprites {
            let kind = catalog.kind_of(sprite);
            if matches!(kind.contents, Contents::Text | Contents::SymbolText) {
                let label = sprite.label.as_deref().unwrap_or("");
                assert!(!label.trim().is_empty(), "{} has no label", sprite.name);
            }
            for (small, large) in [(Quality::Sd, Quality::Hd), (Quality::Hd, Quality::Uhd)] {
                let (sw, sh) = sprite.sizes.at(small);
                let (lw, lh) = sprite.sizes.at(large);
                assert!(
                    sw >= 1 && sh >= 1 && sw <= lw && sh <= lh,
                    "{}",
                    sprite.name
                );
            }
        }
        assert_eq!(
            catalog.sprite("GJ_playBtn_001.png").expect("play").sizes,
            SpriteSizes {
                sd: [110, 110],
                hd: [219, 219],
                uhd: [438, 438]
            }
        );
    }

    #[test]
    fn a_catalog_of_another_schema_is_refused() {
        let other = CATALOG_JSON.replacen("\"schema\": 1", "\"schema\": 2", 1);
        assert!(Catalog::parse(&other).is_err());
    }

    /// The sizes in the catalog are the game's. `TM2_VANILLA_RESOURCES_DIR` names the game's
    /// `Resources` folder; without it the test returns at once. The folder is only read.
    #[test]
    fn the_catalog_matches_the_games_own_sheets() {
        let Some(resources) = std::env::var_os("TM2_VANILLA_RESOURCES_DIR").map(PathBuf::from)
        else {
            return;
        };
        let catalog = catalog();
        let mut frames: BTreeMap<String, Value> = BTreeMap::new();
        for sprite in &catalog.sprites {
            for quality in Quality::ALL {
                let stem = format!("{}{}", sprite.sheet, quality.suffix());
                let root = frames.entry(stem.clone()).or_insert_with(|| {
                    Value::from_file(resources.join(format!("{stem}.plist"))).expect("plist")
                });
                let frame = root
                    .as_dictionary()
                    .and_then(|root| root.get("frames"))
                    .and_then(Value::as_dictionary)
                    .and_then(|frames| frames.get(&sprite.name))
                    .and_then(Value::as_dictionary)
                    .unwrap_or_else(|| panic!("{stem} has no {}", sprite.name));
                assert_eq!(
                    frame_canvas_size(frame),
                    Some(sprite.sizes.at(quality)),
                    "{stem}, {}",
                    sprite.name
                );
            }
        }
    }
}
