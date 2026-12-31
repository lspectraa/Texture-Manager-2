//! The bundled icon sets, and the preset icon of every button.
//!
//! Five sets are part of the program: Phosphor (Fill), Lucide, Tabler, Font Awesome Free and
//! game-icons.net. `resources/menu-maker/icons/manifest.json` has a record for every bundled
//! icon: its set, where it came from, its license and author, and the buttons it is the default
//! for. The SVG files next to it are the sets' own files, unchanged, and so are the license files.
//!
//! `resources/menu-maker/preset-icons.json` says what each button *means* ("back", "settings")
//! and which icon of each set shows that meaning. A button's preset icon is the icon of its
//! meaning. A sprite without a meaning of its own gets its kind's, and a kind without one its
//! family's, so every sprite of the catalog has a preset icon.

use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use super::catalog::{catalog, Catalog, CatalogSprite};

include!(concat!(env!("OUT_DIR"), "/menu_maker_icons.rs"));

const MANIFEST_JSON: &str = include_str!("../../../resources/menu-maker/icons/manifest.json");
const PRESET_JSON: &str = include_str!("../../../resources/menu-maker/preset-icons.json");
pub const ICON_MANIFEST_SCHEMA: u32 = 1;
pub const PRESET_SCHEMA: u32 = 1;

/// The square game-icons.net draws behind every icon. It is left out when an icon is drawn.
const GAME_ICONS_BACKGROUND: &str = r#"<path d="M0 0h512v512H0z"/>"#;

/// What a set's files have behind the icon.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IconBackground {
    None,
    /// The first path is a filled square over the whole icon.
    FirstPath,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconArchive {
    pub url: String,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconSet {
    pub id: String,
    pub name: String,
    pub style: String,
    /// The release, or for a set without releases the commit, the files were taken from.
    pub version: String,
    /// SPDX id of the set's license.
    pub license: String,
    /// The set's own license file, below the icons folder.
    pub license_file: String,
    pub license_url: Option<String>,
    pub license_sha256: String,
    pub author: String,
    pub homepage: String,
    pub repository: String,
    pub package: String,
    pub archive: IconArchive,
    /// The license asks for a credit wherever the icons are used.
    pub attribution_required: bool,
    pub background: IconBackground,
    pub icons: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconRecord {
    /// `set:name`, as a project names an icon.
    pub id: String,
    pub set: String,
    pub name: String,
    pub file: String,
    /// The archive the file was taken from, and its path in it.
    pub source: String,
    /// SPDX id. An icon of game-icons.net has its author's.
    pub license: String,
    pub author: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author_url: Option<String>,
    pub sha256: String,
    /// The preset meanings this icon shows in its set.
    pub meanings: Vec<String>,
    /// The catalog sprites whose meaning this icon shows in its set.
    pub sprites: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconManifest {
    pub schema: u32,
    pub sets: Vec<IconSet>,
    pub icons: Vec<IconRecord>,
}

/// The bundled icons.
pub struct IconLibrary {
    pub manifest: IconManifest,
    by_id: HashMap<String, usize>,
}

impl IconLibrary {
    fn load() -> Result<Self, String> {
        let manifest: IconManifest =
            serde_json::from_str(MANIFEST_JSON).map_err(|err| err.to_string())?;
        if manifest.schema != ICON_MANIFEST_SCHEMA {
            return Err(format!(
                "icon manifest schema {} is not read",
                manifest.schema
            ));
        }
        let by_id = manifest
            .icons
            .iter()
            .enumerate()
            .map(|(index, icon)| (icon.id.clone(), index))
            .collect();
        Ok(Self { manifest, by_id })
    }

    pub fn set(&self, id: &str) -> Option<&IconSet> {
        self.manifest.sets.iter().find(|set| set.id == id)
    }

    pub fn icon(&self, id: &str) -> Option<&IconRecord> {
        self.by_id.get(id).map(|&at| &self.manifest.icons[at])
    }

    /// The set's license file, word for word.
    pub fn license_text(&self, set: &IconSet) -> &'static str {
        bundled_file(&set.license_file).unwrap_or("")
    }

    /// The icon's file as its set ships it.
    pub fn svg_file(&self, icon: &IconRecord) -> Option<&'static str> {
        bundled_file(&icon.file)
    }

    /// The icon's SVG as it is drawn: the file, without a background its set puts behind it.
    pub fn svg_to_draw(&self, icon: &IconRecord) -> Option<Cow<'static, str>> {
        let file = self.svg_file(icon)?;
        let background = self.set(&icon.set).map(|set| set.background);
        Some(match background {
            Some(IconBackground::FirstPath) => {
                Cow::Owned(file.replacen(GAME_ICONS_BACKGROUND, "", 1))
            }
            _ => Cow::Borrowed(file),
        })
    }
}

fn bundled_file(path: &str) -> Option<&'static str> {
    ICON_FILES
        .binary_search_by(|(file, _)| (*file).cmp(path))
        .ok()
        .map(|at| ICON_FILES[at].1)
}

pub fn icon_library() -> &'static IconLibrary {
    static LIBRARY: OnceLock<IconLibrary> = OnceLock::new();
    LIBRARY.get_or_init(|| {
        IconLibrary::load().expect("the bundled icon manifest is checked by its tests")
    })
}

/// How well a meaning's icons show what the button does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MatchQuality {
    Strong,
    Fair,
    Weak,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Meaning {
    pub id: String,
    pub name: String,
    /// The set whose icon is the preset: Phosphor wherever it has a good one.
    pub preset: String,
    /// The icon of each set that has one, by set id.
    pub icons: BTreeMap<String, String>,
    #[serde(rename = "match")]
    pub match_quality: MatchQuality,
    /// The icons are a company's logo. Using one is reported with a trademark notice.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub trademark: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetIcons {
    pub schema: u32,
    pub preset_version: String,
    pub catalog_version: String,
    pub default_set: String,
    pub meanings: Vec<Meaning>,
    /// Sprite name to meaning id.
    pub sprites: BTreeMap<String, String>,
    /// Kind id to meaning id: for a sprite that has none of its own.
    pub kinds: BTreeMap<String, String>,
    /// Family id to meaning id: for a kind that has none.
    pub families: BTreeMap<String, String>,
    #[serde(skip)]
    meaning_index: HashMap<String, usize>,
}

/// Where a button's meaning comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PresetLevel {
    Sprite,
    Kind,
    Family,
}

/// The preset icon of one button.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetIcon {
    pub sprite: String,
    pub meaning: String,
    pub meaning_name: String,
    pub level: PresetLevel,
    /// The icon, as `set:name`.
    pub icon: String,
    pub set: String,
    /// The set that was asked for has no icon for this meaning, so the preset set's is used.
    pub set_fallback: bool,
    #[serde(rename = "match")]
    pub match_quality: MatchQuality,
    pub trademark: bool,
}

impl PresetIcons {
    fn parse(json: &str) -> Result<Self, String> {
        let mut preset: PresetIcons = serde_json::from_str(json).map_err(|err| err.to_string())?;
        if preset.schema != PRESET_SCHEMA {
            return Err(format!("preset schema {} is not read", preset.schema));
        }
        preset.meaning_index = preset
            .meanings
            .iter()
            .enumerate()
            .map(|(index, meaning)| (meaning.id.clone(), index))
            .collect();
        Ok(preset)
    }

    pub fn meaning(&self, id: &str) -> Option<&Meaning> {
        self.meaning_index.get(id).map(|&at| &self.meanings[at])
    }

    /// The meaning of a catalog sprite, and the level that gave it.
    pub fn meaning_of(
        &self,
        catalog: &Catalog,
        sprite: &CatalogSprite,
    ) -> Option<(&Meaning, PresetLevel)> {
        let kind = catalog.kind_of(sprite);
        let found = self
            .sprites
            .get(&sprite.name)
            .map(|id| (id, PresetLevel::Sprite))
            .or_else(|| self.kinds.get(&kind.id).map(|id| (id, PresetLevel::Kind)))
            .or_else(|| {
                self.families
                    .get(&kind.family)
                    .map(|id| (id, PresetLevel::Family))
            })?;
        Some((self.meaning(found.0)?, found.1))
    }

    /// The preset icon of a catalog sprite. `icon_set` is the set the user chose for the button,
    /// or `None` for the preset's own choice.
    pub fn icon_of(
        &self,
        catalog: &Catalog,
        sprite: &CatalogSprite,
        icon_set: Option<&str>,
    ) -> Option<PresetIcon> {
        let (meaning, level) = self.meaning_of(catalog, sprite)?;
        let asked = icon_set.and_then(|set| meaning.icons.get(set).map(|name| (set, name)));
        let (set, name) = match asked {
            Some(found) => found,
            None => (meaning.preset.as_str(), meaning.icons.get(&meaning.preset)?),
        };
        Some(PresetIcon {
            sprite: sprite.name.clone(),
            meaning: meaning.id.clone(),
            meaning_name: meaning.name.clone(),
            level,
            icon: format!("{set}:{name}"),
            set: set.to_string(),
            set_fallback: icon_set.is_some() && asked.is_none(),
            match_quality: meaning.match_quality,
            trademark: meaning.trademark,
        })
    }
}

pub fn preset_icons() -> &'static PresetIcons {
    static PRESET: OnceLock<PresetIcons> = OnceLock::new();
    PRESET.get_or_init(|| {
        PresetIcons::parse(PRESET_JSON).expect("the bundled preset is checked by its tests")
    })
}

/// The preset icon of every catalog sprite, in catalog order. `icon_set` as in
/// [`PresetIcons::icon_of`].
pub fn preset_table(icon_set: Option<&str>) -> Vec<PresetIcon> {
    let catalog = catalog();
    let preset = preset_icons();
    catalog
        .sprites
        .iter()
        .filter_map(|sprite| preset.icon_of(catalog, sprite, icon_set))
        .collect()
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;
    use crate::core::menu_maker::sha256_hex;
    use crate::core::menu_maker::svg::{SvgImage, ICON_LIMITS};

    const SETS: [&str; 5] = ["phosphor", "lucide", "tabler", "fontawesome", "game-icons"];

    #[test]
    fn all_five_sets_are_bundled_with_their_license_files() {
        let library = icon_library();
        let ids: Vec<&str> = library
            .manifest
            .sets
            .iter()
            .map(|s| s.id.as_str())
            .collect();
        assert_eq!(ids, SETS);
        let licenses: Vec<(&str, &str, bool)> = library
            .manifest
            .sets
            .iter()
            .map(|set| {
                (
                    set.id.as_str(),
                    set.license.as_str(),
                    set.attribution_required,
                )
            })
            .collect();
        assert_eq!(
            licenses,
            [
                ("phosphor", "MIT", false),
                ("lucide", "ISC", false),
                ("tabler", "MIT", false),
                ("fontawesome", "CC-BY-4.0", true),
                ("game-icons", "CC-BY-3.0", true),
            ]
        );
        for set in &library.manifest.sets {
            let text = library.license_text(set);
            assert_eq!(
                sha256_hex(text.as_bytes()),
                set.license_sha256,
                "{}",
                set.id
            );
            assert!(set.archive.url.starts_with("https://"), "{}", set.id);
            assert_eq!(set.archive.sha256.len(), 64, "{}", set.id);
            assert_eq!(
                library
                    .manifest
                    .icons
                    .iter()
                    .filter(|icon| icon.set == set.id)
                    .count(),
                set.icons,
                "{}",
                set.id
            );
        }
        // The words each license is known by, from the sets' own files.
        let text = |id: &str| library.license_text(library.set(id).expect(id));
        assert!(text("phosphor").contains("MIT License"));
        assert!(text("lucide").contains("ISC License"));
        assert!(text("tabler").contains("MIT License"));
        assert!(text("fontawesome").contains("CC BY 4.0 License"));
        assert!(text("game-icons").contains("Creative Commons 3.0 BY"));
    }

    #[test]
    fn every_record_of_the_manifest_has_its_unchanged_file() {
        let library = icon_library();
        let mut ids = BTreeSet::new();
        for icon in &library.manifest.icons {
            assert!(ids.insert(&icon.id), "{} is listed twice", icon.id);
            assert_eq!(icon.id, format!("{}:{}", icon.set, icon.name));
            assert!(library.set(&icon.set).is_some(), "{}", icon.id);
            let file = library
                .svg_file(icon)
                .unwrap_or_else(|| panic!("{} has no file", icon.id));
            assert_eq!(sha256_hex(file.as_bytes()), icon.sha256, "{}", icon.id);
            assert!(icon.source.starts_with("https://"), "{}", icon.id);
            assert!(
                !icon.author.is_empty() && !icon.license.is_empty(),
                "{}",
                icon.id
            );
        }
        // And no file is bundled that the manifest does not know.
        let files = ICON_FILES
            .iter()
            .filter(|(path, _)| path.ends_with(".svg"))
            .count();
        assert_eq!(files, library.manifest.icons.len());
        assert!(library.manifest.icons.len() > 1_000);
    }

    #[test]
    fn an_icon_of_game_icons_names_its_own_author_and_is_drawn_without_its_background() {
        let library = icon_library();
        let icon = library.icon("game-icons:lorc/daemon-skull").expect("icon");
        assert_eq!(icon.author, "Lorc");
        assert_eq!(icon.license, "CC-BY-3.0");
        assert_eq!(
            icon.author_url.as_deref(),
            Some("http://lorcblog.blogspot.com")
        );

        for icon in library
            .manifest
            .icons
            .iter()
            .filter(|icon| icon.set == "game-icons")
        {
            let file = library.svg_file(icon).expect("file");
            assert_eq!(
                file.matches(GAME_ICONS_BACKGROUND).count(),
                1,
                "{}",
                icon.id
            );
            let drawn = library.svg_to_draw(icon).expect("svg");
            assert!(!drawn.contains(GAME_ICONS_BACKGROUND), "{}", icon.id);
            let image = SvgImage::parse(&drawn, ICON_LIMITS)
                .expect("parse")
                .render_stretched(32, 32)
                .expect("render");
            assert_eq!(image.get_pixel(0, 0)[3], 0, "{} has a background", icon.id);
        }
        // The other sets' files are drawn as they are.
        let plain = library.icon("phosphor:arrow-left").expect("icon");
        assert!(matches!(library.svg_to_draw(plain), Some(Cow::Borrowed(_))));
    }

    /// The test the preset is for: every one of the 732 catalog sprites gets an icon, the icon's
    /// file is bundled, and it can be drawn.
    #[test]
    fn every_catalog_sprite_has_a_preset_icon_that_is_bundled_and_can_be_drawn() {
        let catalog = catalog();
        let preset = preset_icons();
        let library = icon_library();
        let table = preset_table(None);
        assert_eq!(table.len(), catalog.sprites.len());
        assert_eq!(table.len(), 732);

        let mut drawn: BTreeSet<&str> = BTreeSet::new();
        for (sprite, pick) in catalog.sprites.iter().zip(&table) {
            assert_eq!(pick.sprite, sprite.name);
            assert!(!pick.set_fallback, "{}", sprite.name);
            let icon = library
                .icon(&pick.icon)
                .unwrap_or_else(|| panic!("{}: {} is not bundled", sprite.name, pick.icon));
            let meaning = preset.meaning(&pick.meaning).expect("meaning");
            assert_eq!(pick.set, meaning.preset, "{}", sprite.name);
            if !drawn.insert(icon.id.as_str()) {
                continue;
            }
            let svg = library.svg_to_draw(icon).expect("file");
            let parsed = SvgImage::parse(&svg, ICON_LIMITS)
                .unwrap_or_else(|err| panic!("{}: {err}", icon.id));
            assert!(parsed.drawn_bounds().is_some(), "{} draws nothing", icon.id);
            let image = parsed.render_stretched(48, 48).expect("render");
            assert!(
                image.pixels().any(|pixel| pixel[3] > 0),
                "{} is drawn empty",
                icon.id
            );
        }
        assert!(drawn.len() > 200, "{} different preset icons", drawn.len());
    }

    #[test]
    fn every_icon_a_meaning_names_in_any_set_is_bundled_and_can_be_drawn() {
        let preset = preset_icons();
        let library = icon_library();
        for meaning in &preset.meanings {
            assert!(SETS.contains(&meaning.preset.as_str()), "{}", meaning.id);
            assert!(
                meaning.icons.contains_key(&meaning.preset),
                "{} has no icon in its preset set",
                meaning.id
            );
            for (set, name) in &meaning.icons {
                let id = format!("{set}:{name}");
                let icon = library
                    .icon(&id)
                    .unwrap_or_else(|| panic!("{}: {id} is not bundled", meaning.id));
                assert!(icon.meanings.contains(&meaning.id), "{id}");
                let svg = library.svg_to_draw(icon).expect("file");
                let image = SvgImage::parse(&svg, ICON_LIMITS)
                    .unwrap_or_else(|err| panic!("{id}: {err}"))
                    .render_stretched(24, 24)
                    .expect("render");
                assert!(
                    image.pixels().any(|pixel| pixel[3] > 0),
                    "{id} is drawn empty"
                );
            }
        }
    }

    #[test]
    fn the_preset_falls_back_from_sprite_to_kind_to_family() {
        let catalog = catalog();
        let preset = preset_icons();
        assert_eq!(preset.catalog_version, catalog.catalog_version);
        assert_eq!(preset.default_set, "phosphor");
        // Every key names something that exists.
        for (sprite, meaning) in &preset.sprites {
            assert!(catalog.sprite(sprite).is_some(), "{sprite}");
            assert!(preset.meaning(meaning).is_some(), "{sprite}: {meaning}");
        }
        for kind in &catalog.kinds {
            let meaning = preset
                .kinds
                .get(&kind.id)
                .unwrap_or_else(|| panic!("{}", kind.id));
            assert!(preset.meaning(meaning).is_some(), "{}", kind.id);
        }
        for family in &catalog.families {
            let meaning = preset
                .families
                .get(&family.id)
                .unwrap_or_else(|| panic!("{}", family.id));
            assert!(preset.meaning(meaning).is_some(), "{}", family.id);
        }
        assert_eq!(preset.kinds.len(), catalog.kinds.len());
        assert_eq!(preset.families.len(), catalog.families.len());

        let pick = |name: &str| {
            preset
                .icon_of(catalog, catalog.sprite(name).expect(name), None)
                .expect(name)
        };
        let back = pick("GJ_backBtn_001.png");
        assert_eq!(
            (back.level, back.icon.as_str()),
            (PresetLevel::Sprite, "phosphor:arrow-left")
        );
        // A numbered gauntlet island has no meaning of its own.
        let island = pick("island_new07_001.png");
        assert_eq!(
            (island.level, island.meaning.as_str()),
            (PresetLevel::Kind, "island")
        );

        // With the kind's entry gone, the family's is used: the same answer every time.
        let mut without_kind = PresetIcons::parse(PRESET_JSON).expect("preset");
        without_kind.kinds.remove("object.gauntlet");
        let sprite = catalog.sprite("island_new07_001.png").expect("sprite");
        let first = without_kind.icon_of(catalog, sprite, None).expect("icon");
        assert_eq!(first.level, PresetLevel::Family);
        assert_eq!(
            Some(first.clone()),
            without_kind.icon_of(catalog, sprite, None)
        );
    }

    #[test]
    fn a_chosen_set_is_used_where_it_has_the_meaning_and_the_preset_set_where_it_has_not() {
        let catalog = catalog();
        let preset = preset_icons();
        let back = catalog.sprite("GJ_backBtn_001.png").expect("sprite");
        let lucide = preset.icon_of(catalog, back, Some("lucide")).expect("icon");
        assert_eq!(
            (lucide.icon.as_str(), lucide.set_fallback),
            ("lucide:arrow-left", false)
        );

        // Lucide has no brand logos.
        let youtube = catalog.sprite("gj_ytIcon_001.png").expect("sprite");
        let pick = preset
            .icon_of(catalog, youtube, Some("lucide"))
            .expect("icon");
        assert_eq!(
            (pick.icon.as_str(), pick.set_fallback),
            ("phosphor:youtube-logo", true)
        );
        assert!(pick.trademark);

        // A set that does not exist is the same as a set without the meaning.
        let unknown = preset.icon_of(catalog, back, Some("nope")).expect("icon");
        assert_eq!(
            (unknown.icon.as_str(), unknown.set_fallback),
            ("phosphor:arrow-left", true)
        );
    }

    #[test]
    fn phosphor_is_the_preset_wherever_it_has_an_icon() {
        let preset = preset_icons();
        let mut by_set: BTreeMap<&str, usize> = BTreeMap::new();
        for meaning in &preset.meanings {
            *by_set.entry(meaning.preset.as_str()).or_default() += 1;
            if meaning.preset != "phosphor" && meaning.preset != "game-icons" {
                assert!(
                    !meaning.icons.contains_key("phosphor"),
                    "{} skips Phosphor",
                    meaning.id
                );
            }
        }
        assert!(by_set["phosphor"] > 250, "{by_set:?}");
        // Appendix B of the analysis: every meaning it lists has an icon in the three sets it
        // names, and the same holds for the rest of the first hundred.
        for meaning in preset.meanings.iter().take(97) {
            for set in ["phosphor", "lucide", "tabler"] {
                assert!(meaning.icons.contains_key(set), "{} in {set}", meaning.id);
            }
        }
    }
}
