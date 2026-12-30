//! The kinds of sprite an icon is drawn from, and which of them get the effects.

use serde::{Deserialize, Serialize};

/// What a frame of an icon sheet is to the icon, told by the end of its name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SpriteType {
    /// `player_01_001.png`: the main layer. So is a frame whose name marks no other layer.
    Primary,
    /// `player_01_2_001.png`.
    Secondary,
    /// `player_01_extra_001.png`: details the game does not tint. The capsule of a UFO,
    /// `bird_01_3_001.png`, is not tinted either and counts as one of them.
    Extra,
    /// `player_01_glow_001.png`: the outline behind the icon.
    Glow,
}

impl SpriteType {
    pub fn of(frame_name: &str) -> Self {
        let lower = frame_name.to_ascii_lowercase();
        let base = lower.strip_suffix(".png").unwrap_or(&lower);
        if base.contains("_glow_") {
            Self::Glow
        } else if base.ends_with("_extra_001") || base.ends_with("_3_001") {
            Self::Extra
        } else if base.ends_with("_2_001") {
            Self::Secondary
        } else {
            Self::Primary
        }
    }
}

/// The sprite types a run applies the style to. The sprites of the others stay as they are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StyledSpriteTypes {
    pub primary: bool,
    pub secondary: bool,
    pub extra: bool,
    pub glow: bool,
}

impl Default for StyledSpriteTypes {
    fn default() -> Self {
        Self {
            primary: true,
            secondary: false,
            extra: false,
            glow: false,
        }
    }
}

impl StyledSpriteTypes {
    pub fn includes(self, sprite_type: SpriteType) -> bool {
        match sprite_type {
            SpriteType::Primary => self.primary,
            SpriteType::Secondary => self.secondary,
            SpriteType::Extra => self.extra,
            SpriteType::Glow => self.glow,
        }
    }

    /// True when every type is switched off.
    pub fn is_empty(self) -> bool {
        !(self.primary || self.secondary || self.extra || self.glow)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_type_of_a_sprite_is_read_from_its_name() {
        for (name, expected) in [
            ("player_01_001.png", SpriteType::Primary),
            ("player_ball_12_2_001.png", SpriteType::Secondary),
            ("ship_75_extra_001.png", SpriteType::Extra),
            ("dart_18_glow_001.png", SpriteType::Glow),
            // The parts of a robot and a spider are numbered; the numbers mark no layer.
            ("robot_09_02_001.png", SpriteType::Primary),
            ("robot_09_03_001.png", SpriteType::Primary),
            ("robot_09_02_2_001.png", SpriteType::Secondary),
            ("spider_23_01_extra_001.png", SpriteType::Extra),
            ("spider_23_04_glow_001.png", SpriteType::Glow),
            // A UFO's capsule goes with the other sprites the game does not tint.
            ("bird_25_3_001.png", SpriteType::Extra),
            ("Player_01_GLOW_001.PNG", SpriteType::Glow),
            ("player_01_2_001", SpriteType::Secondary),
            // Frames that are no layer of an icon.
            ("fireBoost_001.png", SpriteType::Primary),
            ("portal_01_back_001.png", SpriteType::Primary),
        ] {
            assert_eq!(SpriteType::of(name), expected, "{name}");
        }
    }

    #[test]
    fn only_the_primary_sprites_are_styled_by_default() {
        let types = StyledSpriteTypes::default();
        assert!(types.includes(SpriteType::Primary));
        for other in [SpriteType::Secondary, SpriteType::Extra, SpriteType::Glow] {
            assert!(!types.includes(other), "{other:?}");
        }
        assert!(!types.is_empty());
        let none = StyledSpriteTypes {
            primary: false,
            ..types
        };
        assert!(none.is_empty());
    }
}
