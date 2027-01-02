//! The sound files of Geometry Dash that a texture pack can replace.
//!
//! The list is `src/domain/audioSlots.json`, which the screen reads too. Its sources are in
//! docs/app/audio.md.

use std::sync::OnceLock;

use serde::Deserialize;

const SLOTS_JSON: &str = include_str!("../../../../src/domain/audioSlots.json");

/// What a slot's file has to be. The game asks for the exact name, so this follows from its
/// extension and is never a choice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SlotFormat {
    Mp3,
    Ogg,
}

#[derive(Debug, Deserialize)]
pub struct Slot {
    /// The file name without its extension.
    pub id: String,
    /// The file name, in the letter case the game asks for.
    pub file: String,
}

impl Slot {
    pub fn format(&self) -> SlotFormat {
        if self.file.ends_with(".ogg") {
            SlotFormat::Ogg
        } else {
            SlotFormat::Mp3
        }
    }
}

pub fn slots() -> &'static [Slot] {
    static SLOTS: OnceLock<Vec<Slot>> = OnceLock::new();
    SLOTS.get_or_init(|| serde_json::from_str(SLOTS_JSON).expect("audioSlots.json is valid"))
}

pub fn slot_by_id(id: &str) -> Option<&'static Slot> {
    slots().iter().find(|slot| slot.id == id)
}

/// The slot that `file_name` fills, in any letter case.
pub fn slot_of_file_name(file_name: &str) -> Option<&'static Slot> {
    slots()
        .iter()
        .find(|slot| slot.file.eq_ignore_ascii_case(file_name))
}

/// The slot that `file_name` was probably meant for: the right name with any extension.
pub fn slot_of_stem(file_name: &str) -> Option<&'static Slot> {
    let stem = file_name
        .rsplit_once('.')
        .map_or(file_name, |(stem, _)| stem);
    slots()
        .iter()
        .find(|slot| slot.id.eq_ignore_ascii_case(stem))
}
