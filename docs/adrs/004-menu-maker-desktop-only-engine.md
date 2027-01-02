# ADR 004 — Menu Maker's engine is built for desktop only

- Status: accepted
- Date: 2026-12-31
- Deciders: Spectra (tm2-026 brief and the Menu FX scope note: "Desktop only")

## Context

Menu Maker draws symbols and labels with resvg, reads the fonts installed on the computer, and takes the game's own sheets from the Geometry Dash install. None of the three works on Android as it does on a computer: resvg with font discovery is a large dependency that finds no user fonts there, and the game's `Resources` are not reachable the same way. ADR 001 hides two tools from the Android shell but still compiles them; here the engine itself is the cost.

## Options

1. Compile the engine everywhere and reject it at run time on Android, as the Upscaler is.
2. Compile `core::menu_maker` and resvg for desktop targets only, and keep the command names on every platform with an answer that says where Menu Maker is.

## Decision

We chose option 2. `core::menu_maker` is `#[cfg(desktop)]`, and resvg is a dependency of desktop targets only, so the Android build does not carry it. Every `menu_maker_*` command exists on every platform: on a phone each one answers `Menu Maker is only available in the desktop app.`, so `generate_handler!` in `lib.rs` stays one list. The TypeScript wrappers pass that message on as the `error` of their answer (`{ ok: false, unavailable: false, error }`); `unavailable` is true only outside the app, where there is nothing to ask.

Since tm2-029 the saved styles are the exception. Mass FX and Icon FX use the same library and are on Android, and the store needs none of the three things above. So `styles.rs` and the small `store.rs` are built there as well (`core/menu_maker/phone.rs` stands in for `mod.rs`), and the five commands that list, save, delete, export and import styles are real on every platform.

## Code anchors

- `src-tauri/src/core/mod.rs` (`pub mod menu_maker`) — `ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src-tauri/src/core/menu_maker/phone.rs` (file header) — `ADR-004: the engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src-tauri/src/menu_maker_commands.rs` (`not_desktop`) — `ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src-tauri/src/lib.rs` (`MenuMakerSession`) — `ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src-tauri/Cargo.toml` (`resvg`) — `ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src/services/tauriMenuMaker.ts` (`ask`) — `ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src/config/toolNavigation.ts` (`DESKTOP_ONLY_TOOLS`) — `ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src/components/tools/MenuMakerToolPanel.tsx` (`MenuMakerToolPanel`) — `ADR-004: desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src/services/menuMakerPickers.ts` (file header) — `ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src/components/AboutContent.tsx` (the symbol sets section) — `ADR-004: Menu Maker and its symbol sets are in the desktop app only. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src-tauri/src/core/mod.rs` (`pub mod font_maker`) — `ADR-004: Font Maker's engine draws with the same desktop-only crates as Menu Maker's. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src-tauri/src/core/font_maker/mod.rs` (module) — `ADR-004: like Menu Maker's engine, this one draws with resvg and fontdb, which are built for desktop only.`
- `src-tauri/src/font_maker_commands.rs` (`not_desktop`) — `ADR-004: Font Maker's engine is built for desktop only, as Menu Maker's is. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src/services/tauriFontMaker.ts` (`ask`) — `ADR-004: Font Maker's engine is built for desktop only, as Menu Maker's is. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src/components/tools/FontMakerToolPanel.tsx` (`FontMakerToolPanel`) — `ADR-004: desktop only, as Menu Maker is. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src-tauri/src/core/mod.rs` (`pub mod showcase`) — `ADR-004: Showcase sets its words with resvg, as Menu Maker does. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src-tauri/src/core/showcase/mod.rs` (module) — `ADR-004: the words in the picture are drawn with resvg, which is built for desktop only, so this engine is too.`
- `src-tauri/src/showcase_commands.rs` (`desktop_only!`) — `ADR-004: Showcase's engine is built for desktop only, as Menu Maker's is. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src/services/tauriShowcase.ts` (`SHOWCASE_DESKTOP_ONLY`) — `ADR-004: Showcase's engine is built for desktop only, as Menu Maker's is. See docs/adrs/004-menu-maker-desktop-only-engine.md`
- `src/components/tools/ShowcaseToolPanel.tsx` (`ShowcaseToolPanel`) — `ADR-004: desktop only, as Menu Maker is. See docs/adrs/004-menu-maker-desktop-only-engine.md`

## Consequences

- Good: the Android app does not grow by resvg and its text stack, and a phone build cannot reach half an engine.
- Bad / follow-up: the Android target cannot be compiled on every development machine (it needs the NDK), so the phone path is easy to break unseen. The panel hides Menu Maker on Android as ADR 001 does for its two tools: `menuMaker` is in `DESKTOP_ONLY_TOOLS`, and the About page leaves the symbol sets out there.
- Font Maker (tm2-028, [[font-maker]]) follows this decision: `core::font_maker` is `#[cfg(desktop)]`, it adds no crate, every `font_maker_*` command has its stand-in in the `desktop_only!` list of `font_maker_commands.rs`, and `fontMaker` is in `DESKTOP_ONLY_TOOLS`.
- Showcase (tm2-036, [[architecture]] section 14) follows it too: `core::showcase` is `#[cfg(desktop)]`, adds no crate, and has its stand-ins in `showcase_commands.rs`.
- What the next agent should not redo: do not let `styles.rs` or `store.rs` use another file of `menu_maker`, because the phone build has only these two. Do not add a desktop-only `menu_maker_*` command without its entry in the `desktop_only!` list of `menu_maker_commands.rs`; the Android build fails to find the command otherwise.
