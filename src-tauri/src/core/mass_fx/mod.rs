//! Mass FX: Photoshop layer styles applied to every icon of a pack.

pub mod batch;
pub mod blend;
pub mod contour;
pub mod gradient;
pub mod memory;
pub mod pattern;
pub mod pixel_art;
pub mod preview;
pub mod raster;
pub mod render;
pub mod sprite_types;
pub mod style;

#[cfg(test)]
mod defaults_tests;
#[cfg(test)]
mod pack_tests;
#[cfg(test)]
mod reference_tests;
#[cfg(test)]
mod render_tests;

/// The folder inside `icons` a run writes its sheets to.
pub const MASS_FX_OUTPUT_DIR: &str = "MassFX";
