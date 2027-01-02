//! The Audio tool (tm2-035): replaces Geometry Dash's sounds in a texture pack.
//!
//! ADR-005: everything here is pure Rust and is built for every platform, the phone too.
//! See docs/adrs/005-audio-engine-pure-rust.md
//!
//! A sound goes through: [`decode`] any common format, [`edit`] what the user did to it,
//! [`render`] loudness and sample rate, [`encode`] the format the game looks for, and [`write`]
//! into the folder of the pack that the game reads ([`pack`]). Nothing is written before the
//! last step; [`session`] keeps decoded sounds between the questions of the editor.

pub mod clip;
pub mod decode;
pub mod edit;
pub mod encode;
pub mod loudness;
pub mod pack;
pub mod render;
pub mod resample;
pub mod session;
pub mod slots;
pub mod waveform;
pub mod write;

#[cfg(test)]
mod test_support;
#[cfg(test)]
mod tests;
