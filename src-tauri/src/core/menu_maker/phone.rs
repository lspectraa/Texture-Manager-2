//! Menu Maker on a phone: only the saved styles, which Mass FX and Icon FX use there too.
//!
//! ADR-004: the engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md

mod store;
pub mod styles;

pub use store::now_rfc3339;
