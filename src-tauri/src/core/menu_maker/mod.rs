//! Menu Maker: generates a pack's menu buttons from a template, a symbol or a label, with layer
//! effects on each (Menu FX) (tm2-026). Desktop only.
//!
//! This is the engine. It has no screen of its own yet: the Tauri commands in
//! `menu_maker_commands.rs` and the types in `src/domain/menuMaker.ts` are what a screen will call.
//!
//! - [`catalog`]: the game's menu buttons as data: 13 families, 52 kinds, 732 sprites.
//! - [`symbols`]: the five bundled symbol sets and the preset symbol of every button.
//! - [`settings`] and [`resolver`]: what the user set, layer by layer, and what a button gets.
//! - [`menu_fx`]: the layer effects on a button's template and on its symbol, each effect a
//!   setting of its own. [`styles`]: saved sets of effects, with JSON export and import.
//! - [`project`]: a menu's settings as a file.
//! - [`library`]: the templates, symbols and art a user added.
//! - [`svg`], [`template`], [`text`], [`compose`]: drawing one button.
//! - [`source`], [`geode`], [`generate`], [`credits`], `staging`: reading sheets and writing a
//!   pack folder, as a whole or not at all.
//!
//! The data files are in `src-tauri/resources/menu-maker` and are part of the program.

pub mod api;
pub mod catalog;
pub mod compose;
pub mod credits;
pub mod generate;
pub mod geode;
pub mod library;
pub mod menu_fx;
pub mod project;
pub mod raster;
pub mod resolver;
pub mod settings;
pub mod source;
// Font Maker puts its fonts into their folder the same way.
pub(crate) mod staging;
pub mod styles;
pub mod svg;
mod svg_limits;
pub mod symbols;
pub mod template;
pub mod text;

#[cfg(test)]
mod compose_tests;
#[cfg(test)]
mod generate_tests;
#[cfg(test)]
mod resolver_tests;
#[cfg(test)]
mod sample_tests;
#[cfg(test)]
pub(crate) mod test_support;

use serde::{Deserialize, Serialize};

/// A quality level of the game's sheets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Quality {
    /// Low: no suffix.
    Sd,
    /// Medium: `-hd`.
    Hd,
    /// High: `-uhd`.
    Uhd,
}

impl Quality {
    pub const ALL: [Quality; 3] = [Quality::Sd, Quality::Hd, Quality::Uhd];

    /// What a sheet's file name ends with before `.png`.
    pub fn suffix(self) -> &'static str {
        match self {
            Quality::Sd => "",
            Quality::Hd => "-hd",
            Quality::Uhd => "-uhd",
        }
    }

    /// The share of UHD size: a pixel value meant for UHD times this is the value here.
    pub fn scale(self) -> f32 {
        match self {
            Quality::Sd => 0.25,
            Quality::Hd => 0.5,
            Quality::Uhd => 1.0,
        }
    }

    /// The quality of a sheet stem such as `GJ_GameSheet03-uhd`, and the stem without it.
    pub fn of_stem(stem: &str) -> (&str, Quality) {
        if let Some(base) = stem.strip_suffix("-uhd") {
            (base, Quality::Uhd)
        } else if let Some(base) = stem.strip_suffix("-hd") {
            (base, Quality::Hd)
        } else {
            (stem, Quality::Sd)
        }
    }
}

/// A color as `#RRGGBB`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Rgb(pub [u8; 3]);

impl Rgb {
    pub const WHITE: Rgb = Rgb([255, 255, 255]);
    #[cfg(test)]
    pub const BLACK: Rgb = Rgb([0, 0, 0]);

    pub fn parse(text: &str) -> Option<Self> {
        let hex = text.strip_prefix('#')?;
        if hex.len() != 6 || !hex.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return None;
        }
        let byte = |at: usize| u8::from_str_radix(&hex[at..at + 2], 16).ok();
        Some(Rgb([byte(0)?, byte(2)?, byte(4)?]))
    }

    pub fn to_hex(self) -> String {
        format!("#{:02X}{:02X}{:02X}", self.0[0], self.0[1], self.0[2])
    }
}

impl Serialize for Rgb {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_hex())
    }
}

impl<'de> Deserialize<'de> for Rgb {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = String::deserialize(deserializer)?;
        Rgb::parse(&text)
            .ok_or_else(|| serde::de::Error::custom(format!("`{text}` is not a #RRGGBB color")))
    }
}

/// A SHA-256 as lowercase hex.
pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Now, in UTC, as `2026-12-31T19:04:00Z`.
pub fn now_rfc3339() -> String {
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    rfc3339_of(seconds)
}

/// Seconds since 1970 as a UTC date and time.
fn rfc3339_of(seconds: u64) -> String {
    let days = (seconds / 86_400) as i64;
    let in_day = seconds % 86_400;
    // Days to a date of the Gregorian calendar, by eras of 400 years that start on March 1.
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_from_march = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_from_march + 2) / 5 + 1;
    let month = if month_from_march < 10 {
        month_from_march + 3
    } else {
        month_from_march - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        in_day / 3_600,
        in_day % 3_600 / 60,
        in_day % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_written_as_utc() {
        assert_eq!(rfc3339_of(0), "1970-01-01T00:00:00Z");
        assert_eq!(rfc3339_of(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(rfc3339_of(1_798_743_840), "2026-12-31T19:04:00Z");
        assert_eq!(rfc3339_of(4_102_444_799), "2099-12-31T23:59:59Z");
        assert_eq!(now_rfc3339().len(), 20);
    }

    #[test]
    fn a_color_is_six_hex_digits_after_a_hash() {
        assert_eq!(Rgb::parse("#FF4d4D"), Some(Rgb([255, 77, 77])));
        assert_eq!(Rgb([255, 77, 77]).to_hex(), "#FF4D4D");
        for wrong in ["FF4D4D", "#FFF", "#GGGGGG", "#FF4D4D00", "", "#+12345"] {
            assert_eq!(Rgb::parse(wrong), None, "{wrong}");
        }
    }

    #[test]
    fn a_sheet_stem_tells_its_quality() {
        assert_eq!(
            Quality::of_stem("GJ_GameSheet03-uhd"),
            ("GJ_GameSheet03", Quality::Uhd)
        );
        assert_eq!(
            Quality::of_stem("GJ_GameSheet03-hd"),
            ("GJ_GameSheet03", Quality::Hd)
        );
        assert_eq!(
            Quality::of_stem("GJ_GameSheet03"),
            ("GJ_GameSheet03", Quality::Sd)
        );
        assert_eq!(Quality::ALL.map(Quality::suffix), ["", "-hd", "-uhd"]);
        assert_eq!(Quality::ALL.map(Quality::scale), [0.25, 0.5, 1.0]);
    }
}
