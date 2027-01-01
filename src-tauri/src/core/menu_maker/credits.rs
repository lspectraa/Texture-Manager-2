//! The credits and the provenance record that go into every generated pack.
//!
//! `CREDITS.txt` is for people: which symbol sets and whose art the pack uses, under which
//! license, with the link and the note of changes the Creative Commons licenses ask for, and
//! the full text of every license that applies.
//!
//! `menu-maker-provenance.json` is for programs: one record per generated sprite with what it
//! was made of, and a hash of what was drawn, so a later look can tell a generated sprite from
//! one that was edited by hand. It also lists the files of the pack with their hashes: a later
//! run into the same folder replaces those and no others.
//!
//! Neither holds a file path or an account name: a pack is shared in public. An author is only
//! ever what the user typed.

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;
use serde_json::{json, Value};

use super::compose::{Note, NoteCode, Used, UsedSymbol};
use super::library::{AssetKind, AssetOrigin, AssetRecord, Library};
use super::project::{Project, ProjectSource};
use super::symbols::{symbol_library, SymbolRecord, SymbolSet};
use super::Quality;

pub const CREDITS_FILE: &str = "CREDITS.txt";
pub const PROVENANCE_FILE: &str = "menu-maker-provenance.json";
pub const PROVENANCE_SCHEMA: u32 = 1;

/// One generated sprite, over every quality it was generated at.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedSprite {
    pub name: String,
    /// The sheet stem without a quality suffix.
    pub sheet: String,
    pub kind: String,
    pub mode: String,
    pub used: Used,
    /// `sha256:` and the hash of the drawn pixels, by quality.
    pub output_hash: BTreeMap<Quality, String>,
}

impl GeneratedSprite {
    /// Adds the pictures another quality of the sprite was drawn with.
    pub fn also_used(&mut self, used: &Used) {
        let pictures = used.template_pictures.iter().cloned();
        self.used.template_pictures.extend(pictures);
    }
}

/// What the two files are written from.
pub struct PackFacts<'a> {
    pub project: &'a Project,
    pub app_version: &'a str,
    pub created_at: &'a str,
    pub qualities: &'a [Quality],
    pub sprites: &'a [GeneratedSprite],
    /// Sprites of the written sheets that were not generated.
    pub kept: usize,
    pub notes: &'a [Note],
}

struct UsedThings<'a> {
    /// Bundled symbols by set, each with the sprites it is on.
    symbols: BTreeMap<&'a str, BTreeMap<&'a str, &'a SymbolRecord>>,
    assets: BTreeMap<String, AssetRecord>,
    fonts: BTreeSet<&'a str>,
}

fn used_things<'a>(facts: &'a PackFacts, library: &Library) -> UsedThings<'a> {
    let bundled = symbol_library();
    let mut things = UsedThings {
        symbols: BTreeMap::new(),
        assets: BTreeMap::new(),
        fonts: BTreeSet::new(),
    };
    for sprite in facts.sprites {
        let mut asset = |id: &Option<String>| {
            if let Some(record) = id.as_deref().and_then(|id| library.record(id)) {
                things.assets.insert(record.id.clone(), record);
            }
        };
        asset(&sprite.used.template);
        for id in &sprite.used.template_pictures {
            asset(&Some(id.clone()));
        }
        asset(&sprite.used.art);
        match &sprite.used.symbol {
            Some(UsedSymbol::Bundled { id, .. }) => {
                if let Some(record) = bundled.symbol(id) {
                    things
                        .symbols
                        .entry(record.set.as_str())
                        .or_default()
                        .insert(record.name.as_str(), record);
                }
            }
            Some(UsedSymbol::User { asset: id }) => asset(&Some(id.clone())),
            None => {}
        }
        if let Some(font) = &sprite.used.font {
            things.fonts.insert(font);
        }
    }
    things
}

/// What was done to a set's symbols, as the Creative Commons licenses ask to be told.
fn changes_made(set: &SymbolSet) -> &'static str {
    match set.background {
        super::symbols::SymbolBackground::FirstPath => {
            "the square background of each symbol was removed, and the symbols were resized, recolored \
             and given outlines or other effects to fit the buttons of this pack."
        }
        super::symbols::SymbolBackground::None => {
            "the symbols were resized, recolored and given outlines or other effects to fit the \
             buttons of this pack."
        }
    }
}

fn license_name(spdx: &str) -> &str {
    match spdx {
        "CC-BY-4.0" => "Creative Commons Attribution 4.0 International (CC BY 4.0)",
        "CC-BY-3.0" => "Creative Commons Attribution 3.0 Unported (CC BY 3.0)",
        "CC0-1.0" => "CC0 1.0 Universal (public domain dedication)",
        "MIT" => "MIT License",
        "ISC" => "ISC License",
        other => other,
    }
}

fn license_link(spdx: &str) -> Option<&'static str> {
    match spdx {
        "CC-BY-4.0" => Some("https://creativecommons.org/licenses/by/4.0/"),
        "CC-BY-3.0" => Some("https://creativecommons.org/licenses/by/3.0/"),
        "CC0-1.0" => Some("https://creativecommons.org/publicdomain/zero/1.0/"),
        _ => None,
    }
}

fn origin_words(record: &AssetRecord) -> String {
    let credit = &record.credit;
    let author = credit.author.trim();
    let mut line = match credit.origin {
        AssetOrigin::OwnWork if author.is_empty() => "the pack author's own work".to_string(),
        AssetOrigin::OwnWork => format!("own work of {author}"),
        AssetOrigin::FreeLicense => format!("by {author}, license: {}", credit.license.trim()),
        AssetOrigin::Permission => format!("by {author}, used with permission"),
        AssetOrigin::Unknown => {
            "SOURCE NOT KNOWN. The pack author did not say where this picture comes from."
                .to_string()
        }
    };
    if !credit.source.trim().is_empty() {
        line.push_str(&format!(". Source: {}", credit.source.trim()));
    }
    if !credit.note.trim().is_empty() {
        line.push_str(&format!(". Note: {}", credit.note.trim()));
    }
    line
}

fn kind_word(kind: AssetKind) -> &'static str {
    match kind {
        AssetKind::Template => "template",
        AssetKind::Symbol => "symbol",
        AssetKind::Art => "button art",
    }
}

fn heading(out: &mut String, title: &str) {
    out.push('\n');
    out.push_str(title);
    out.push('\n');
    out.push_str(&"-".repeat(title.chars().count()));
    out.push('\n');
}

/// The text of `CREDITS.txt`.
pub fn credits_text(facts: &PackFacts, library: &Library) -> String {
    let bundled = symbol_library();
    let things = used_things(facts, library);
    let mut out = String::new();
    out.push_str("CREDITS\n=======\n\n");
    out.push_str(&format!(
        "The menu buttons of this pack were made with the Menu Maker of Texture Manager 2 {}.\n",
        facts.app_version
    ));
    out.push_str(&format!(
        "{} sprites were generated on {} (UTC).\n",
        facts.sprites.len(),
        facts.created_at.get(..10).unwrap_or(facts.created_at)
    ));

    heading(&mut out, "Symbols");
    if things.symbols.is_empty() {
        out.push_str("No bundled symbol is used.\n");
    }
    // In the order the app lists the sets.
    for set in &bundled.manifest.sets {
        let Some(symbols) = things.symbols.get(set.id.as_str()) else {
            continue;
        };
        out.push_str(&format!("\n{} ({})\n", set.name, set.style));
        out.push_str(&format!("  By {}. {}\n", set.author, set.homepage));
        out.push_str(&format!("  Version: {}\n", set.version));
        out.push_str(&format!("  Source: {}\n", set.repository));
        match license_link(&set.license) {
            Some(link) => out.push_str(&format!(
                "  License: {} - {link}\n",
                license_name(&set.license)
            )),
            None => out.push_str(&format!("  License: {}\n", license_name(&set.license))),
        }
        out.push_str("  The full license text is at the end of this file.\n");
        out.push_str(&format!("  Changes: {}\n", changes_made(set)));
        // A set with one author lists its symbols on one line; game-icons.net credits each
        // symbol to the person who drew it.
        let per_symbol = symbols.values().any(|symbol| symbol.author != set.author);
        if per_symbol {
            out.push_str(&format!(
                "  Symbols used ({}), each by its author:\n",
                symbols.len()
            ));
            for symbol in symbols.values() {
                let name = symbol.name.rsplit('/').next().unwrap_or(&symbol.name);
                let link = symbol
                    .author_url
                    .as_deref()
                    .map_or_else(String::new, |url| format!(" ({url})"));
                out.push_str(&format!(
                    "    \"{name}\" by {}{link}, {}\n",
                    symbol.author,
                    license_name(&symbol.license)
                ));
            }
        } else {
            let names: Vec<&str> = symbols.keys().copied().collect();
            out.push_str(&format!(
                "  Symbols used ({}): {}\n",
                names.len(),
                names.join(", ")
            ));
        }
    }

    heading(&mut out, "Art added by the pack's author");
    if things.assets.is_empty() {
        out.push_str("None.\n");
    }
    let mut assets: Vec<&AssetRecord> = things.assets.values().collect();
    assets.sort_by(|a, b| {
        (kind_word(a.kind), &a.name, &a.id).cmp(&(kind_word(b.kind), &b.name, &b.id))
    });
    for record in assets {
        out.push_str(&format!(
            "\"{}\" ({}): {}\n",
            record.name,
            kind_word(record.kind),
            origin_words(record)
        ));
    }

    if !things.fonts.is_empty() {
        heading(&mut out, "Fonts");
        let fonts: Vec<&str> = things.fonts.iter().copied().collect();
        out.push_str(&format!("Labels are set in: {}.\n", fonts.join(", ")));
        out.push_str(
            "A font has a license of its own. The letters are part of the pictures; no font file is in this pack.\n",
        );
    }

    heading(&mut out, "Art that was not generated");
    let from = match facts.project.source {
        ProjectSource::GameInstall { .. } => "the game's own files: Geometry Dash, by RobTop Games",
        ProjectSource::Folder { .. } => "the pack this menu was made from",
    };
    out.push_str(&format!(
        "{} sprites in the sheets of this pack were not generated. They are kept as they are in {from}.\n",
        facts.kept
    ));

    let trademark = facts
        .notes
        .iter()
        .any(|note| note.code == NoteCode::Trademark);
    let unknown = facts
        .notes
        .iter()
        .any(|note| note.code == NoteCode::UnknownSource);
    if trademark || unknown {
        heading(&mut out, "Notices");
        if trademark {
            out.push_str(
                "Some buttons show or replace a company's logo. Logos and names are trademarks of their owners, \
                 who are not connected to this pack and do not endorse it.\n",
            );
        }
        if unknown {
            out.push_str(
                "The source of some art in this pack is not known (see above). \
                 Whoever shares the pack is responsible for having the right to use it.\n",
            );
        }
    }

    if !things.symbols.is_empty() {
        heading(&mut out, "License texts");
        for set in &bundled.manifest.sets {
            if !things.symbols.contains_key(set.id.as_str()) {
                continue;
            }
            out.push_str(&format!(
                "\n===== {}: {} =====\n\n",
                set.name,
                license_name(&set.license)
            ));
            out.push_str(bundled.license_text(set).trim_end());
            out.push('\n');
        }
    }
    out
}

fn asset_value(record: &AssetRecord) -> Value {
    json!({
        "kind": record.kind,
        "name": record.name,
        "format": record.format,
        "sha256": record.sha256,
        "origin": record.credit.origin,
        "author": record.credit.author,
        "license": record.credit.license,
        "source": record.credit.source,
        "note": record.credit.note,
    })
}

/// The content of `menu-maker-provenance.json`. `files` are the other files of the pack, by
/// their path in it, each with the hash of its content.
pub fn provenance(facts: &PackFacts, library: &Library, files: &BTreeMap<String, String>) -> Value {
    let bundled = symbol_library();
    let things = used_things(facts, library);

    let symbol_sets: BTreeMap<&str, Value> = bundled
        .manifest
        .sets
        .iter()
        .filter(|set| things.symbols.contains_key(set.id.as_str()))
        .map(|set| {
            (
                set.id.as_str(),
                json!({
                    "name": set.name,
                    "style": set.style,
                    "version": set.version,
                    "license": set.license,
                    "licenseUrl": set.license_url.as_deref().or(license_link(&set.license)),
                    "author": set.author,
                    "homepage": set.homepage,
                    "repository": set.repository,
                    "package": set.package,
                    "attributionRequired": set.attribution_required,
                    "modified": true,
                    "changes": changes_made(set),
                }),
            )
        })
        .collect();

    let sprites: BTreeMap<&str, Value> = facts
        .sprites
        .iter()
        .map(|sprite| {
            let mut record = json!({
                "sheet": sprite.sheet,
                "kind": sprite.kind,
                "mode": sprite.mode,
                "menuFx": { "template": sprite.used.menu_fx_template, "symbol": sprite.used.menu_fx_symbol },
                "outputHash": sprite.output_hash,
            });
            // Only where it happened, so a pack without color changes has the record it had.
            if sprite.used.template_recolored {
                record["templateRecolored"] = json!(true);
            }
            match &sprite.used.symbol {
                Some(UsedSymbol::Bundled { id, from_preset }) => {
                    if let Some(symbol) = bundled.symbol(id) {
                        let set = bundled.set(&symbol.set);
                        record["symbol"] = json!({
                            "id": symbol.id,
                            "set": symbol.set,
                            "name": symbol.name,
                            "version": set.map(|set| set.version.as_str()),
                            "license": symbol.license,
                            "author": symbol.author,
                            "authorUrl": symbol.author_url,
                            "source": symbol.source,
                            "sha256": symbol.sha256,
                            "fromPreset": from_preset,
                            "modified": true,
                        });
                    }
                }
                Some(UsedSymbol::User { asset }) => {
                    record["symbol"] = json!({ "asset": asset });
                }
                None => {}
            }
            if let Some(template) = &sprite.used.template {
                record["template"] = json!({ "asset": template });
                // The pictures it has for a state or a quality, where one was drawn.
                if !sprite.used.template_pictures.is_empty() {
                    record["template"]["pictures"] = json!(sprite.used.template_pictures);
                }
            }
            if let Some(art) = &sprite.used.art {
                record["art"] = json!({ "asset": art });
            }
            if let Some(text) = &sprite.used.label {
                record["label"] = json!({ "text": text, "font": sprite.used.font });
            }
            (sprite.name.as_str(), record)
        })
        .collect();

    let assets: BTreeMap<&str, Value> = things
        .assets
        .iter()
        .map(|(id, record)| (id.as_str(), asset_value(record)))
        .collect();

    json!({
        "schema": PROVENANCE_SCHEMA,
        "generator": format!("Texture Manager 2 {}", facts.app_version),
        "tool": "Menu Maker",
        "createdAt": facts.created_at,
        "project": { "id": facts.project.id, "name": facts.project.name },
        "catalogVersion": facts.project.catalog_version,
        "presetVersion": facts.project.preset_version,
        "source": match facts.project.source {
            ProjectSource::GameInstall { .. } => "gameInstall",
            ProjectSource::Folder { .. } => "folder",
        },
        "qualities": facts.qualities,
        "generated": facts.sprites.len(),
        "kept": facts.kept,
        "symbolSets": symbol_sets,
        "assets": assets,
        "sprites": sprites,
        "files": files,
        "notes": facts.notes,
    })
}
