//! Menu Maker: generates a pack's menu buttons from a template, an icon or a label, and a Mass FX
//! style (tm2-026). Desktop only.
//!
//! This is the engine. It has no screen of its own yet: the Tauri commands in `lib.rs` and the
//! types in `src/domain/menuMaker.ts` are what a screen will call.
//!
//! - [`catalog`]: the game's menu buttons as data: 13 families, 52 kinds, 732 sprites.
//! - [`icons`]: the five bundled icon sets and the preset icon of every button.
//! - [`settings`] and [`resolver`]: what the user set, layer by layer, and what a button gets.
//! - [`project`]: a menu's settings as a file.
//! - [`library`]: the templates, icons and art a user added.
//! - [`svg`], [`template`], [`text`], [`compose`]: drawing one button.
//! - [`source`], [`geode`], [`generate`], [`credits`]: reading sheets and writing a pack folder.
//!
//! The data files are in `src-tauri/resources/menu-maker` and are part of the program.

pub mod catalog;
pub mod icons;
pub mod svg;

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
