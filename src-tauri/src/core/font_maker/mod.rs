//! Font Maker: Geometry Dash font files from the fonts installed on the computer.
//!
//! A session holds the game fonts that are made together: `bigFont`, `goldFont` and `chatFont`,
//! and the level fonts the user adds. Each has a font of the computer, a size and a stack of
//! the Photoshop layer styles Mass FX draws. One run writes every font of the session at SD, HD
//! and UHD, as the `.fnt` and page the game reads. docs/app/font-maker.md describes the files
//! and what the tool does.
//!
//! ADR-004: like Menu Maker's engine, this one draws with `resvg` and `fontdb`, which are built
//! for desktop only. The commands are in `font_maker_commands.rs`, with stand-ins for the phone.

pub mod api;
pub mod build;
mod charsets;
pub mod config;
pub mod face;
pub mod fnt;
pub mod generate;
pub mod glyphs;
pub mod pack;
pub mod presets;
pub mod preview;
pub mod slots;
pub mod store;

#[cfg(test)]
mod generate_tests;
