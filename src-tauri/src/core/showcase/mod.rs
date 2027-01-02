//! Showcase: one picture of what a texture pack changes, ready to publish.
//!
//! A scan reads the pack once and keeps the art it can show: player icons, menu buttons and
//! sprites, fonts, backgrounds and grounds ([`scan`]). A sprite that looks the same as the
//! game's own is left out, because a pack's sheets usually carry many of them ([`game`],
//! [`compare`]). A render lays that art out for one of the presets ([`layout`]) and draws it at
//! any scale ([`render`]), so a preview and an exported file are the same picture.
//!
//! The pack and the game are only read. The one file that is written is the exported picture, at
//! the place the user picked outside the pack ([`export`]).
//!
//! ADR-004: the words in the picture are drawn with resvg, which is built for desktop only, so
//! this engine is too. The commands are in `showcase_commands.rs`, with stand-ins for the phone.
//! See docs/adrs/004-menu-maker-desktop-only-engine.md

pub mod api;
mod art;
mod compare;
mod draw;
mod export;
mod fonts;
mod game;
mod icons;
mod layout;
mod names;
pub mod options;
mod render;
pub mod scan;
mod text;

#[cfg(test)]
mod synthetic;
#[cfg(test)]
mod tests;
