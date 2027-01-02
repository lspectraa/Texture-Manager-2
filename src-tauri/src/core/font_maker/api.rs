//! What the app asks of Font Maker, one function for each command.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;

use super::config::{
    FontConfig, FontEntry, CONFIG_EXTENSION, MAX_BASELINE_SHIFT, MAX_EXTRA_CHARS,
    MAX_LETTER_SPACING, MAX_LINE_HEIGHT, MAX_SAMPLE_CHARS, MAX_SIZE, MIN_LINE_HEIGHT, MIN_SIZE,
};
use super::face::{font_list, InstalledFamily};
use super::presets::{self, Preset};
use super::slots::{self, is_slot};
use crate::core::errors::AppError;

/// What the app keeps for Font Maker while it runs.
#[derive(Default)]
pub struct FontMakerSession {
    /// Set to stop the run that is generating.
    pub cancel: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    /// Stops the preview that is being drawn when a newer one is asked for in its place.
    previews: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

/// The places of the screen that each show a preview of their own. More than the screen has.
const MAX_PREVIEW_PLACES: usize = 16;

/// A run that is generating. The session is free for the next one when this is dropped.
pub struct RunGuard {
    cancel: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

impl RunGuard {
    pub fn cancel(&self) -> &AtomicBool {
        &self.cancel
    }
}

impl Drop for RunGuard {
    fn drop(&mut self) {
        self.running.store(false, Ordering::Release);
    }
}

impl FontMakerSession {
    /// Starts a run: one at a time, and with the cancel flag of the last run cleared.
    pub fn begin_run(&self) -> Result<RunGuard, AppError> {
        if self.running.swap(true, Ordering::AcqRel) {
            return Err(AppError::InvalidOperation(
                "Font Maker is already generating fonts",
            ));
        }
        self.cancel.store(false, Ordering::Release);
        Ok(RunGuard {
            cancel: Arc::clone(&self.cancel),
            running: Arc::clone(&self.running),
        })
    }

    /// The flag of a new preview for `place`: the stage, or the card of a starter preset. The
    /// preview that was being drawn for the same place is told to stop, because its picture
    /// would be thrown away; those of the other places go on.
    pub fn begin_preview(&self, place: &str) -> Arc<AtomicBool> {
        let mut places = self.previews.lock().unwrap_or_else(|err| err.into_inner());
        if let Some(before) = places.get(place) {
            before.store(true, Ordering::Release);
        } else if places.len() >= MAX_PREVIEW_PLACES {
            // Names the screen does not use: nothing is kept for them.
            for flag in places.values() {
                flag.store(true, Ordering::Release);
            }
            places.clear();
        }
        let flag = Arc::new(AtomicBool::new(false));
        places.insert(place.to_string(), Arc::clone(&flag));
        flag
    }
}

/// A slot of the game, for the list the user adds fonts from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotInfo {
    pub slot: String,
    /// Whether a new session has it. The level fonts are only ever added by the user.
    pub in_new_session: bool,
    /// How many characters the game's own file of the slot has.
    pub characters: usize,
    /// The preset the slot starts with.
    pub preset: String,
}

/// The ranges the tool's fields take.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub min_size: u16,
    pub max_size: u16,
    pub min_line_height: f32,
    pub max_line_height: f32,
    pub max_letter_spacing: i16,
    pub max_baseline_shift: i16,
    pub max_sample_chars: usize,
    pub max_extra_chars: usize,
}

/// What the tool needs once, when it opens.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontMakerInfo {
    /// The fonts installed on the computer.
    pub families: Vec<InstalledFamily>,
    pub slots: Vec<SlotInfo>,
    pub presets: Vec<Preset>,
    /// What a config file's name ends with, without the dot.
    pub config_extension: String,
    pub limits: Limits,
}

pub fn info() -> FontMakerInfo {
    FontMakerInfo {
        families: font_list().families().to_vec(),
        slots: slots::all_slots()
            .into_iter()
            .map(|slot| SlotInfo {
                in_new_session: slots::DEFAULT_SLOTS.contains(&slot.as_str()),
                characters: slots::vanilla_characters(&slot).len()
                    + slots::advance_only(&slot).len(),
                preset: presets::preset_of_slot(&slot).id.to_string(),
                slot,
            })
            .collect(),
        presets: presets::presets(),
        config_extension: CONFIG_EXTENSION.to_string(),
        limits: Limits {
            min_size: MIN_SIZE,
            max_size: MAX_SIZE,
            min_line_height: MIN_LINE_HEIGHT,
            max_line_height: MAX_LINE_HEIGHT,
            max_letter_spacing: MAX_LETTER_SPACING,
            max_baseline_shift: MAX_BASELINE_SHIFT,
            max_sample_chars: MAX_SAMPLE_CHARS,
            max_extra_chars: MAX_EXTRA_CHARS,
        },
    }
}

const NO_FONTS_MESSAGE: &str = "No font is installed on this computer.";

/// A new session: the three main fonts with their presets.
pub fn new_session() -> Result<FontConfig, AppError> {
    presets::new_session(font_list()).ok_or(AppError::InvalidOperation(NO_FONTS_MESSAGE))
}

/// A slot as it joins a session: its preset, in the font a new session would give it.
pub fn slot_entry(slot: &str) -> Result<FontEntry, AppError> {
    if !is_slot(slot) {
        return Err(AppError::InvalidOperation("this is not a font of the game"));
    }
    let font = presets::starting_font(slot, font_list())
        .ok_or(AppError::InvalidOperation(NO_FONTS_MESSAGE))?;
    Ok(presets::starting_entry(slot, font))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tool_is_told_the_fonts_the_slots_and_the_presets() {
        let info = info();
        assert_eq!(info.slots.len(), 62);
        let first: Vec<(&str, bool, usize, &str)> = info.slots[..4]
            .iter()
            .map(|slot| {
                (
                    slot.slot.as_str(),
                    slot.in_new_session,
                    slot.characters,
                    slot.preset.as_str(),
                )
            })
            .collect();
        assert_eq!(
            first,
            [
                ("bigFont", true, 98, "big"),
                ("goldFont", true, 96, "gold"),
                ("chatFont", true, 634, "chat"),
                ("gjFont01", false, 67, "level"),
            ]
        );
        assert!(
            info.slots[3..].iter().all(|slot| !slot.in_new_session),
            "no level font by default"
        );
        assert_eq!(info.presets.len(), 4);
        assert_eq!(info.config_extension, "tm2font");
        assert_eq!((info.limits.min_size, info.limits.max_size), (8, 512));
        let json = serde_json::to_value(&info).expect("json");
        assert!(json["slots"][0]["inNewSession"].as_bool().expect("bool"));
        assert_eq!(json["presets"][1]["size"], 96);
        assert!(json["presets"][1]["lineHeight"].is_number());
        assert!(json["limits"]["maxLetterSpacing"].is_number());
        if let Some(family) = info.families.first() {
            assert!(json["families"][0]["styles"][0]["weight"].is_number());
            assert_eq!(json["families"][0]["name"], family.name.as_str());
        }
    }

    #[test]
    fn a_slot_joins_with_its_preset_and_what_is_not_a_slot_does_not() {
        if font_list().families().is_empty() {
            assert!(new_session().is_err() && slot_entry("gjFont03").is_err());
            return;
        }
        let entry = slot_entry("gjFont03").expect("entry");
        assert_eq!(
            (entry.slot.as_str(), entry.preset.as_deref()),
            ("gjFont03", Some("level"))
        );
        entry.check().expect("valid");
        assert!(slot_entry("gjFont99").is_err());
        assert!(slot_entry("../bigFont").is_err());
        assert_eq!(new_session().expect("session").fonts.len(), 3);
    }

    #[test]
    fn one_run_at_a_time_and_a_newer_preview_stops_the_one_before_in_its_place() {
        let session = FontMakerSession::default();
        let run = session.begin_run().expect("a run");
        assert!(
            session.begin_run().is_err(),
            "a second run while one goes on"
        );
        session.cancel.store(true, Ordering::Release);
        assert!(run.cancel().load(Ordering::Acquire));
        drop(run);
        let next = session.begin_run().expect("the next run");
        assert!(
            !next.cancel().load(Ordering::Acquire),
            "the flag is cleared for it"
        );

        let first = session.begin_preview("stage");
        assert!(!first.load(Ordering::Acquire));
        // The card of a preset is drawn beside the stage, not in its place.
        let card = session.begin_preview("preset:gold");
        assert!(!first.load(Ordering::Acquire) && !card.load(Ordering::Acquire));
        let second = session.begin_preview("stage");
        assert!(first.load(Ordering::Acquire) && !second.load(Ordering::Acquire));
        assert!(!card.load(Ordering::Acquire));
        // Names without end do not fill the memory: the flags kept are a handful.
        for index in 0..100 {
            session.begin_preview(&format!("place-{index}"));
        }
        let kept = session.previews.lock().expect("the places").len();
        assert!(kept <= MAX_PREVIEW_PLACES, "{kept}");
    }
}
