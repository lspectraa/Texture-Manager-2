//! Mass FX: Photoshop layer styles applied to every icon of a pack. Icon FX, the same styles on the
//! icon that is open in the Icon Editor, is in [`icon`].

pub mod batch;
pub mod blend;
pub mod contour;
pub mod custom_patterns;
pub mod gradient;
pub mod icon;
pub mod memory;
pub mod pattern;
pub mod pixel_art;
pub mod preview;
pub mod raster;
mod recent;
pub mod render;
pub mod sprite_types;
pub mod style;

#[cfg(test)]
mod custom_patterns_tests;
#[cfg(test)]
mod defaults_tests;
#[cfg(test)]
mod icon_tests;
#[cfg(test)]
mod identity_tests;
#[cfg(test)]
mod pack_tests;
#[cfg(test)]
mod reference_tests;
#[cfg(test)]
mod render_tests;

/// The folder inside `icons` a run writes its sheets to.
pub const MASS_FX_OUTPUT_DIR: &str = "MassFX";
