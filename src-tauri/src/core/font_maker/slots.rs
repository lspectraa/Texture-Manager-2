//! The game's font slots: what each is called, which files it is, and which characters it has.
//!
//! The numbers are measured from the game's own files. docs/app/font-maker.md, part 1.

use super::charsets::{BIG_FONT_SET, CHAT_FONT_SET, GOLD_FONT_SET, LEVEL_FONT_SETS, SETS};
use crate::core::menu_maker::Quality;

pub const BIG_FONT: &str = "bigFont";
pub const GOLD_FONT: &str = "goldFont";
pub const CHAT_FONT: &str = "chatFont";
/// `gjFont01` to `gjFont59`: the fonts a level's text objects choose from.
pub const LEVEL_FONT_PREFIX: &str = "gjFont";
pub const LEVEL_FONT_COUNT: u32 = 59;

/// The slots a new session has. The level fonts are only ever added by the user.
pub const DEFAULT_SLOTS: [&str; 3] = [BIG_FONT, GOLD_FONT, CHAT_FONT];

/// An entry of `bigFont` and `chatFont` that has no picture, only a width: ids 30 and 127.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AdvanceOnly {
    pub id: u32,
    /// `xadvance` as a share of the font size.
    pub advance: f32,
}

/// The number of a level font: 1 to 59. `None` for any other name.
pub fn level_font_number(slot: &str) -> Option<u32> {
    let digits = slot.strip_prefix(LEVEL_FONT_PREFIX)?;
    if digits.len() != 2 || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let number: u32 = digits.parse().ok()?;
    (1..=LEVEL_FONT_COUNT).contains(&number).then_some(number)
}

pub fn level_font_name(number: u32) -> String {
    format!("{LEVEL_FONT_PREFIX}{number:02}")
}

/// Whether `slot` is a font of the game, written exactly as its files are.
pub fn is_slot(slot: &str) -> bool {
    DEFAULT_SLOTS.contains(&slot) || level_font_number(slot).is_some()
}

/// Every slot, the three main ones first.
pub fn all_slots() -> Vec<String> {
    DEFAULT_SLOTS
        .iter()
        .map(|slot| slot.to_string())
        .chain((1..=LEVEL_FONT_COUNT).map(level_font_name))
        .collect()
}

/// Where a slot comes in a session: the main ones in the game's order, then the level fonts.
pub fn slot_order(slot: &str) -> u32 {
    DEFAULT_SLOTS
        .iter()
        .position(|name| *name == slot)
        .map(|index| index as u32)
        .or_else(|| level_font_number(slot).map(|number| number + 2))
        .unwrap_or(u32::MAX)
}

/// `bigFont-uhd`, `bigFont-hd`, `bigFont`.
pub fn file_stem(slot: &str, quality: Quality) -> String {
    format!("{slot}{}", quality.suffix())
}

/// The two files a slot is at one quality: the `.fnt` and its page.
pub fn file_names(slot: &str, quality: Quality) -> [String; 2] {
    let stem = file_stem(slot, quality);
    [format!("{stem}.fnt"), format!("{stem}.png")]
}

fn set_of(slot: &str) -> Option<&'static [(u32, u32)]> {
    let index = match slot {
        BIG_FONT => BIG_FONT_SET,
        GOLD_FONT => GOLD_FONT_SET,
        CHAT_FONT => CHAT_FONT_SET,
        other => usize::from(LEVEL_FONT_SETS[level_font_number(other)? as usize - 1]),
    };
    SETS.get(index).copied()
}

/// The entries of a slot that are a width and no picture, in the order the game's files have them.
pub fn advance_only(slot: &str) -> &'static [AdvanceOnly] {
    // UHD: 169 and 202 at size 128 in bigFont, 67 and 83 at size 56 in chatFont.
    const BIG: [AdvanceOnly; 2] = [
        AdvanceOnly {
            id: 127,
            advance: 169.0 / 128.0,
        },
        AdvanceOnly {
            id: 30,
            advance: 202.0 / 128.0,
        },
    ];
    const CHAT: [AdvanceOnly; 2] = [
        AdvanceOnly {
            id: 127,
            advance: 67.0 / 56.0,
        },
        AdvanceOnly {
            id: 30,
            advance: 83.0 / 56.0,
        },
    ];
    match slot {
        BIG_FONT => &BIG,
        CHAT_FONT => &CHAT,
        _ => &[],
    }
}

/// The characters the game's own file of a slot has, in rising order, without the entries that
/// are only a width. Empty for a name that is not a slot.
pub fn vanilla_characters(slot: &str) -> Vec<char> {
    let skip: Vec<u32> = advance_only(slot).iter().map(|entry| entry.id).collect();
    set_of(slot)
        .unwrap_or(&[])
        .iter()
        .flat_map(|&(first, last)| first..=last)
        .filter(|code| !skip.contains(code))
        .filter_map(char::from_u32)
        .collect()
}

/// Every character a keyboard types, and the bullet the game's fonts end with: what the most
/// complete level fonts have.
#[cfg(test)]
pub fn basic_characters() -> Vec<char> {
    (32..=126)
        .chain([8226])
        .filter_map(char::from_u32)
        .collect()
}

/// How a slot's line is built around its letters, measured on the game's fonts at UHD.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LineShape {
    /// `lineHeight` as a share of the font size.
    pub line_height: f32,
    /// Where the middle of a capital letter is in the line, from its top: 0 to 1.
    pub capital_middle: f32,
    /// The height of a capital letter as a share of the font size, for a font that has none.
    pub capital_height: f32,
}

/// The line of a slot. The level fonts share one: they differ too much from one another to copy
/// each, and a level font is laid out by the level's author anyway.
pub fn line_shape(slot: &str) -> LineShape {
    match slot {
        // lineHeight 130 at size 128; a capital is 78 high with its middle 73 down.
        BIG_FONT => LineShape {
            line_height: 130.0 / 128.0,
            capital_middle: 73.0 / 130.0,
            capital_height: 78.0 / 128.0,
        },
        // lineHeight 104 at size 96; a capital is 62 high with its middle 61 down.
        GOLD_FONT => LineShape {
            line_height: 104.0 / 96.0,
            capital_middle: 61.0 / 104.0,
            capital_height: 62.0 / 96.0,
        },
        // lineHeight 65 at size 56; a capital is 40 high with its middle 36 down.
        CHAT_FONT => LineShape {
            line_height: 65.0 / 56.0,
            capital_middle: 36.0 / 65.0,
            capital_height: 40.0 / 56.0,
        },
        // The median level font: lineHeight 150 at size 128, a capital 85 high with its
        // middle a little above the middle of the line.
        _ => LineShape {
            line_height: 150.0 / 128.0,
            capital_middle: 0.49,
            capital_height: 85.0 / 128.0,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_slots_are_the_three_main_fonts_and_fifty_nine_level_fonts() {
        let slots = all_slots();
        assert_eq!(slots.len(), 62);
        assert_eq!(&slots[..4], ["bigFont", "goldFont", "chatFont", "gjFont01"]);
        assert_eq!(slots.last().map(String::as_str), Some("gjFont59"));
        for slot in &slots {
            assert!(is_slot(slot), "{slot}");
        }
        for not_a_slot in [
            "",
            "bigfont",
            "BigFont",
            "gjFont",
            "gjFont0",
            "gjFont00",
            "gjFont60",
            "gjFont1",
            "gjFont001",
            "gjFont+1",
            "bigFont-hd",
            "../bigFont",
            "gjFont01.fnt",
        ] {
            assert!(!is_slot(not_a_slot), "{not_a_slot}");
        }
        let mut sorted = slots.clone();
        sorted.sort_by_key(|slot| slot_order(slot));
        assert_eq!(sorted, slots);
    }

    #[test]
    fn a_slot_is_two_files_at_each_quality() {
        assert_eq!(
            file_names("bigFont", Quality::Sd),
            ["bigFont.fnt", "bigFont.png"]
        );
        assert_eq!(
            file_names("goldFont", Quality::Hd),
            ["goldFont-hd.fnt", "goldFont-hd.png"]
        );
        assert_eq!(
            file_names("gjFont07", Quality::Uhd),
            ["gjFont07-uhd.fnt", "gjFont07-uhd.png"]
        );
    }

    #[test]
    fn every_slot_has_its_characters() {
        // The counts of docs/app/font-maker.md 1.8, less the entries that are only a width.
        assert_eq!(vanilla_characters(BIG_FONT).len(), 96);
        assert_eq!(vanilla_characters(GOLD_FONT).len(), 96);
        assert_eq!(vanilla_characters(CHAT_FONT).len(), 632);
        assert_eq!(vanilla_characters("gjFont01").len(), 67);
        assert_eq!(vanilla_characters("gjFont11").len(), 80);
        assert_eq!(vanilla_characters("gjFont48").len(), 69);
        assert!(vanilla_characters("notAFont").is_empty());
        for slot in all_slots() {
            let characters = vanilla_characters(&slot);
            assert!(characters.len() >= 67, "{slot}");
            assert!(characters.contains(&' '), "{slot}");
            assert!(characters.contains(&'A'), "{slot}");
            assert!(characters.contains(&'0'), "{slot}");
            assert!(
                characters.windows(2).all(|pair| pair[0] < pair[1]),
                "{slot}: rising, each once"
            );
            assert!(
                characters.iter().all(|character| !character.is_control()),
                "{slot}: nothing that cannot be drawn"
            );
        }
        // Only one level font has no bullet.
        let without_bullet: Vec<String> = all_slots()
            .into_iter()
            .filter(|slot| !vanilla_characters(slot).contains(&'\u{2022}'))
            .collect();
        assert_eq!(without_bullet, ["gjFont48"]);
        assert_eq!(basic_characters().len(), 96);
        assert_eq!(vanilla_characters(GOLD_FONT), basic_characters());
    }

    #[test]
    fn only_the_big_and_the_chat_font_have_entries_without_a_picture() {
        for slot in all_slots() {
            let entries = advance_only(&slot);
            match slot.as_str() {
                BIG_FONT | CHAT_FONT => {
                    let ids: Vec<u32> = entries.iter().map(|entry| entry.id).collect();
                    assert_eq!(ids, [127, 30], "{slot}: in the order of the game's file");
                }
                _ => assert!(entries.is_empty(), "{slot}"),
            }
        }
    }
}
