// ADR-005: the Audio tool's engine is pure Rust, on every platform. See docs/adrs/005-audio-engine-pure-rust.md
pub mod audio;
#[cfg(test)]
mod canvas_tests;
pub mod color;
pub mod contracts;
pub mod convert_to_new_version;
pub mod dir_entry;
pub mod discovery;
pub mod errors;
pub mod executor;
mod export_file;
pub mod file_hash_cache;
pub mod game_files;
pub mod geode_buttons;
pub mod glow;
pub mod glow_composite;
pub mod glow_maker;
pub mod glow_preview;
#[cfg(test)]
mod golden_output_tests;
pub mod icon_editor;
pub mod image_alpha;
#[cfg(test)]
mod image_decode_tests;
#[cfg(desktop)]
pub mod image_editors;
pub mod image_finish;
pub mod image_io;
// ADR-004: Font Maker's engine draws with the same desktop-only crates as Menu Maker's. See docs/adrs/004-menu-maker-desktop-only-engine.md
#[cfg(desktop)]
pub mod font_maker;
pub mod mass_fx;
// ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md
#[cfg(desktop)]
pub mod menu_maker;
// The saved styles are on the phone too, for Mass FX and Icon FX.
#[cfg(not(desktop))]
#[path = "menu_maker/phone.rs"]
pub mod menu_maker;
pub mod menu_recolor;
pub mod merger;
pub mod mobile_fs;
pub mod operations;
pub mod pack_backup;
pub mod pack_browser;
pub mod pack_copy;
pub mod pack_duplicate;
pub mod pack_export;
pub mod pack_installer;
#[cfg(test)]
mod pack_test_support;
pub mod pack_tree;
pub mod particle_editor;
pub mod particle_sprites;
#[cfg(test)]
mod perf_bench;
pub mod pipeline;
pub mod plist;
pub mod plist_assets;
pub mod png_fast;
pub mod png_region;
pub mod porter;
pub mod progress_throttle;
pub mod randomizer;
pub mod report;
pub mod safe_fs;
pub mod settings;
pub mod shared_file;
pub mod sheet_jobs;
pub mod sheet_output;
// ADR-004: Showcase sets its words with resvg, as Menu Maker does. See docs/adrs/004-menu-maker-desktop-only-engine.md
#[cfg(desktop)]
pub mod showcase;
pub mod splitter;
pub mod sprite_index;
pub mod texture_loader_applied;
pub mod tree_copy;
pub mod upscaler;
pub mod upscaler_sidecar;
pub mod work_windows;
