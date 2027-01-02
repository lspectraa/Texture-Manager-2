//! The fonts installed on the computer, and the one face a font of the session is drawn with.
//!
//! The list is Menu Maker's ([`system_fonts`]): `fontdb` reads the system's font folders on
//! Windows, macOS and Linux. A font is chosen by the name of its family, a weight and whether it
//! is italic, never by a path: a config names a font the same way on every computer, and the
//! app opens no file the user interface names.
//!
//! A chosen face is drawn alone. `usvg` would fill in a character the face lacks from any other
//! font on the computer; here a character the font lacks is reported, so a game font never
//! mixes two faces without its maker knowing.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, OnceLock};

use resvg::usvg::fontdb::{self, Database, Source};
use resvg::usvg::{self, FontData, FontKey};
use serde::{Deserialize, Serialize};

use crate::core::menu_maker::text::{system_fonts, Fonts};

/// The font a slot is drawn with: a family, a weight from 100 to 900, upright or italic.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontChoice {
    pub family: String,
    #[serde(default = "regular")]
    pub weight: u16,
    #[serde(default)]
    pub italic: bool,
}

fn regular() -> u16 {
    400
}

impl FontChoice {
    pub fn new(family: &str, weight: u16, italic: bool) -> Self {
        Self {
            family: family.to_string(),
            weight,
            italic,
        }
    }
}

/// One style of an installed family.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledStyle {
    /// 100 to 900.
    pub weight: u16,
    pub italic: bool,
}

/// A font family installed on the computer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledFamily {
    pub name: String,
    pub styles: Vec<InstalledStyle>,
    pub monospaced: bool,
    /// The file of the family's first face, for the user to tell two fonts of one name apart.
    /// Only ever shown.
    pub file: String,
}

/// The face a [`FontChoice`] is drawn with.
#[derive(Clone)]
pub struct ChosenFace {
    pub id: fontdb::ID,
    /// The family as the font itself writes it.
    pub family: String,
    /// The weight and slant that are drawn, which are the nearest the family has.
    pub weight: u16,
    pub italic: bool,
    /// For a variable font: where on its weight axis the face is drawn.
    pub variable_weight: Option<u16>,
    pub data: FontData,
}

impl ChosenFace {
    /// What tells this face from every other, for a cache.
    pub fn key(&self) -> (fontdb::ID, Option<u16>) {
        (self.id, self.variable_weight)
    }
}

/// Draws with one face and nothing else.
pub struct OneFace<'a>(pub &'a ChosenFace);

const ONLY_FACE: FontKey = FontKey(1);

impl usvg::FontResolver for OneFace<'_> {
    fn select_font(&self, _: &usvg::Font) -> Option<FontKey> {
        Some(ONLY_FACE)
    }

    fn select_fallback(&self, _: char, _: &usvg::Font, _: &[FontKey]) -> Option<FontKey> {
        None
    }

    fn load(&self, key: FontKey) -> Option<FontData> {
        (key == ONLY_FACE).then(|| self.0.data.clone())
    }
}

/// The lowest and highest weight of a variable font's weight axis. `None` for a font with one
/// weight, and for data that is not a font.
fn weight_axis(data: &[u8], index: u32) -> Option<(f32, f32)> {
    let be16 = |at: usize| {
        let bytes = data.get(at..at.checked_add(2)?)?;
        Some(u16::from_be_bytes([bytes[0], bytes[1]]))
    };
    let be32 = |at: usize| {
        let bytes = data.get(at..at.checked_add(4)?)?;
        Some(u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
    };
    let tag = |at: usize| data.get(at..at.checked_add(4)?);
    let mut start = 0usize;
    if tag(0)? == b"ttcf" {
        if index >= be32(8)? {
            return None;
        }
        start = be32(12usize.checked_add(4usize.checked_mul(index as usize)?)?)? as usize;
    }
    let tables = usize::from(be16(start.checked_add(4)?)?);
    for table in 0..tables {
        let record = start.checked_add(12 + 16 * table)?;
        if tag(record)? != b"fvar" {
            continue;
        }
        let offset = be32(record + 8)? as usize;
        let axes = offset.checked_add(usize::from(be16(offset.checked_add(4)?)?))?;
        let count = usize::from(be16(offset.checked_add(8)?)?);
        let size = usize::from(be16(offset.checked_add(10)?)?);
        for axis in 0..count {
            let at = axes.checked_add(axis.checked_mul(size)?)?;
            if tag(at)? == b"wght" {
                let fixed = |at: usize| Some(be32(at)? as i32 as f32 / 65536.0);
                return Some((fixed(at + 4)?, fixed(at + 12)?));
            }
        }
        return None;
    }
    None
}

/// The weights a user chooses from between the two ends of a weight axis: the hundreds.
fn axis_weights(lowest: f32, highest: f32) -> Vec<u16> {
    (1..=9)
        .map(|hundred| hundred * 100)
        .filter(|weight| f32::from(*weight) >= lowest - 0.5 && f32::from(*weight) <= highest + 0.5)
        .collect()
}

/// A face of the database as Font Maker sees it.
struct Listed {
    id: fontdb::ID,
    weight: u16,
    italic: bool,
    /// The hundreds on the weight axis of a variable font.
    axis: Vec<u16>,
}

/// The installed fonts as Font Maker lists and chooses them.
pub struct FontList {
    families: Vec<InstalledFamily>,
    /// By the name of the family in lowercase, every name a face answers to.
    faces: BTreeMap<String, Vec<Listed>>,
    /// The name of each family as its font writes it, by the same key.
    names: BTreeMap<String, String>,
}

fn english_name(face: &fontdb::FaceInfo) -> Option<&str> {
    face.families
        .iter()
        .find(|(_, language)| *language == fontdb::Language::English_UnitedStates)
        .or_else(|| face.families.first())
        .map(|(name, _)| name.as_str())
}

/// A family name as it is looked up: two spellings of one name are one family. Some fonts write
/// their name with a space after it.
fn name_key(family: &str) -> String {
    family.trim().to_lowercase()
}

fn file_of(source: &Source) -> String {
    match source {
        Source::File(path) | Source::SharedFile(path, _) => path.to_string_lossy().to_string(),
        Source::Binary(_) => String::new(),
    }
}

impl FontList {
    pub fn of(database: &Database) -> Self {
        let mut by_name: BTreeMap<String, InstalledFamily> = BTreeMap::new();
        let mut faces: BTreeMap<String, Vec<Listed>> = BTreeMap::new();
        let mut names: BTreeMap<String, String> = BTreeMap::new();
        for face in database.faces() {
            let Some(name) = english_name(face) else {
                continue;
            };
            let axis = database
                .with_face_data(face.id, weight_axis)
                .flatten()
                .map(|(lowest, highest)| axis_weights(lowest, highest))
                .unwrap_or_default();
            let italic = face.style != fontdb::Style::Normal;
            let family = by_name
                .entry(name.to_string())
                .or_insert_with(|| InstalledFamily {
                    name: name.to_string(),
                    styles: Vec::new(),
                    monospaced: face.monospaced,
                    file: file_of(&face.source),
                });
            let weights = std::iter::once(face.weight.0).chain(axis.iter().copied());
            for weight in weights {
                let style = InstalledStyle { weight, italic };
                if !family.styles.contains(&style) {
                    family.styles.push(style);
                }
            }
            for (answers_to, _) in &face.families {
                let key = name_key(answers_to);
                names.entry(key.clone()).or_insert_with(|| name.to_string());
                faces.entry(key).or_default().push(Listed {
                    id: face.id,
                    weight: face.weight.0,
                    italic,
                    axis: axis.clone(),
                });
            }
        }
        let mut families: Vec<InstalledFamily> = by_name.into_values().collect();
        for family in &mut families {
            family
                .styles
                .sort_by_key(|style| (style.weight, style.italic));
        }
        families.sort_by_key(|family| family.name.to_lowercase());
        Self {
            families,
            faces,
            names,
        }
    }

    /// The families, by name.
    pub fn families(&self) -> &[InstalledFamily] {
        &self.families
    }

    pub fn is_installed(&self, family: &str) -> bool {
        self.faces.contains_key(&name_key(family))
    }

    /// The face of the family that is nearest to the weight and slant asked for. `None` when
    /// the family is not installed.
    fn nearest(&self, choice: &FontChoice) -> Option<(&Listed, Option<u16>, &str)> {
        let key = name_key(&choice.family);
        let faces = self.faces.get(&key)?;
        let asked = choice.weight.clamp(100, 900);
        let mut best: Option<(u32, &Listed, Option<u16>)> = None;
        for face in faces {
            // A variable font is drawn at the hundred on its axis that is nearest.
            let on_axis = face
                .axis
                .iter()
                .copied()
                .min_by_key(|weight| weight.abs_diff(asked));
            let (weight, variable) = match on_axis {
                Some(weight) if weight.abs_diff(asked) <= face.weight.abs_diff(asked) => {
                    (weight, (weight != face.weight).then_some(weight))
                }
                _ => (face.weight, None),
            };
            let distance = u32::from(weight.abs_diff(asked))
                + if face.italic == choice.italic {
                    0
                } else {
                    10_000
                };
            if best.as_ref().is_none_or(|(least, ..)| distance < *least) {
                best = Some((distance, face, variable));
            }
        }
        let name = self.names.get(&key)?;
        best.map(|(_, face, variable)| (face, variable, name.as_str()))
    }
}

/// The installed fonts as Font Maker lists them, read once.
pub fn font_list() -> &'static FontList {
    static LIST: OnceLock<FontList> = OnceLock::new();
    LIST.get_or_init(|| FontList::of(system_fonts().database()))
}

/// The font files that were read last, so a preview does not read its font again for every
/// change. A font file of a large script is tens of megabytes: only a few are kept.
const FONTS_KEPT: usize = 6;

fn kept_fonts() -> &'static Mutex<Vec<(fontdb::ID, FontData)>> {
    static KEPT: OnceLock<Mutex<Vec<(fontdb::ID, FontData)>>> = OnceLock::new();
    KEPT.get_or_init(|| Mutex::new(Vec::new()))
}

fn load(database: &Database, id: fontdb::ID) -> Option<FontData> {
    let mut kept = kept_fonts().lock().unwrap_or_else(|err| err.into_inner());
    if let Some(at) = kept.iter().position(|(kept_id, _)| *kept_id == id) {
        let found = kept.remove(at);
        let data = found.1.clone();
        kept.push(found);
        return Some(data);
    }
    let (source, index) = database.face_source(id)?;
    let data = match source {
        Source::Binary(data) | Source::SharedFile(_, data) => FontData { data, index },
        Source::File(path) => FontData {
            data: Arc::new(std::fs::read(path).ok()?),
            index,
        },
    };
    if kept.len() >= FONTS_KEPT {
        kept.remove(0);
    }
    kept.push((id, data.clone()));
    Some(data)
}

/// The face `choice` is drawn with, out of `fonts`. `None` when the family is not installed or
/// its file can no longer be read.
pub fn choose_face(fonts: &Fonts, list: &FontList, choice: &FontChoice) -> Option<ChosenFace> {
    let (face, variable_weight, family) = list.nearest(choice)?;
    let data = load(fonts.database(), face.id)?;
    Some(ChosenFace {
        id: face.id,
        family: family.to_string(),
        weight: variable_weight.unwrap_or(face.weight),
        italic: face.italic,
        variable_weight,
        data,
    })
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    /// A font of the computer the tests draw with, or `None` with a line that says so.
    pub fn any_font() -> Option<FontChoice> {
        let list = font_list();
        let found = [
            "DejaVu Sans",
            "Liberation Sans",
            "Arial",
            "Helvetica",
            "Noto Sans",
        ]
        .into_iter()
        .find(|name| list.is_installed(name))
        .map(|name| name.to_string())
        .or_else(|| system_fonts().default_family().map(str::to_string));
        if found.is_none() {
            eprintln!("no font is installed on this computer: nothing to draw a game font with");
        }
        found.map(|family| FontChoice::new(&family, 400, false))
    }

    #[test]
    fn the_installed_fonts_are_listed_by_family_with_their_styles() {
        let list = font_list();
        if any_font().is_none() {
            assert!(list.families().is_empty());
            return;
        }
        let names: Vec<String> = list
            .families()
            .iter()
            .map(|family| family.name.to_lowercase())
            .collect();
        let mut sorted = names.clone();
        sorted.sort();
        sorted.dedup();
        assert_eq!(names, sorted, "by name, each family once");
        for family in list.families() {
            assert!(!family.styles.is_empty(), "{}", family.name);
            assert!(list.is_installed(&family.name), "{}", family.name);
            assert!(
                list.is_installed(&family.name.to_uppercase()),
                "{}",
                family.name
            );
            for style in &family.styles {
                assert!((1..=1000).contains(&style.weight), "{}", family.name);
            }
        }
        assert!(!list.is_installed("No Such Font 12345"));
        // The list has what Menu Maker's has.
        assert_eq!(list.families().len(), system_fonts().families().len());
    }

    #[test]
    fn a_face_is_chosen_by_family_weight_and_slant_and_never_by_a_path() {
        let Some(choice) = any_font() else { return };
        let fonts = system_fonts();
        let list = font_list();
        let face = choose_face(fonts, list, &choice).expect("the face");
        assert!(!face.data.as_bytes().is_empty());
        assert!(face.family.eq_ignore_ascii_case(&choice.family));
        // Another spelling of the name is the same family.
        let shouted = FontChoice::new(&format!("  {}  ", choice.family.to_uppercase()), 400, false);
        assert_eq!(
            choose_face(fonts, list, &shouted).expect("face").id,
            face.id
        );
        // A weight the family does not have gives the nearest it has.
        let heavy = choose_face(fonts, list, &FontChoice::new(&choice.family, 900, false));
        let family = list
            .families()
            .iter()
            .find(|family| family.name.eq_ignore_ascii_case(&choice.family))
            .expect("listed");
        let heaviest = family
            .styles
            .iter()
            .filter(|style| !style.italic)
            .map(|style| style.weight)
            .max();
        if let (Some(heavy), Some(heaviest)) = (heavy, heaviest) {
            assert_eq!(heavy.weight, heaviest);
        }
        // What is not a family name finds nothing: a path least of all.
        for not_a_family in [
            "",
            "No Such Font 12345",
            "/etc/passwd",
            "C:\\Windows\\Fonts\\arial.ttf",
        ] {
            let choice = FontChoice::new(not_a_family, 400, false);
            assert!(
                choose_face(fonts, list, &choice).is_none(),
                "{not_a_family}"
            );
        }
    }

    #[test]
    fn the_weight_axis_of_a_variable_font_is_read() {
        // A font file with one table, `fvar`, that has a width axis and a weight axis.
        let mut font = Vec::new();
        font.extend(0x0001_0000u32.to_be_bytes());
        font.extend(1u16.to_be_bytes());
        font.extend([0; 6]);
        font.extend(b"fvar");
        font.extend(0u32.to_be_bytes());
        font.extend(28u32.to_be_bytes());
        font.extend(56u32.to_be_bytes());
        assert_eq!(font.len(), 28);
        font.extend(1u16.to_be_bytes());
        font.extend(0u16.to_be_bytes());
        font.extend(16u16.to_be_bytes());
        font.extend(2u16.to_be_bytes());
        font.extend(2u16.to_be_bytes());
        font.extend(20u16.to_be_bytes());
        font.extend(0u16.to_be_bytes());
        font.extend(0u16.to_be_bytes());
        for (tag, lowest, default, highest) in [(b"wdth", 75, 100, 125), (b"wght", 300, 400, 700)] {
            font.extend(tag);
            for value in [lowest, default, highest] {
                font.extend(((value as u32) << 16).to_be_bytes());
            }
            font.extend([0; 4]);
        }
        assert_eq!(weight_axis(&font, 0), Some((300.0, 700.0)));
        assert_eq!(axis_weights(300.0, 700.0), [300, 400, 500, 600, 700]);
        assert_eq!(axis_weights(250.0, 349.0), [300]);
        // Anything else is a font with one weight, and never a panic.
        for cut in 0..font.len() {
            let _ = weight_axis(&font[..cut], 0);
        }
        assert_eq!(weight_axis(&font[..40], 0), None);
        assert_eq!(weight_axis(b"not a font at all", 0), None);
        assert_eq!(
            weight_axis(b"ttcf\0\0\0\0\0\0\0\x01\xff\xff\xff\xff", 0),
            None
        );
        assert_eq!(
            weight_axis(b"ttcf\0\0\0\0\0\0\0\x01\xff\xff\xff\xff", 7),
            None
        );
    }
}
