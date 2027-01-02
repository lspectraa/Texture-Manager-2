# Purpose and flows

**Texture Manager 2** (`com.spectra.texturemanager2`) is Geometry Dash texture tooling: edit icons, split/merge/port sheets, glow, Geode Sprites, particles, pack install/library, randomize, convert, and (desktop) AI upscale.

Stack: Tauri 2 · React 19 · TypeScript · Vite · Rust. Version lives in root `package.json` (synced into Tauri/Cargo). Built by Spectra. GPL-3.0-or-later; upscaler third-party binaries keep their own licenses (`src-tauri/resources/upscaler/NOTICE`).

## Who uses it

- Creators editing GD / Geode texture assets on Windows, macOS, or Android.
- Devs: see [[run-test-lint]].

## Tools (16 desktop / 12 Android)

Nav source of truth: `src/config/toolNavigation.ts`.

| Section | Tools |
| --- | --- |
| Design | Icon Editor (featured), Glow Maker, Geode Sprites, Menu Recolor, Menu Maker, Font Maker, Particle Editor |
| Sheets | Splitter, Merger, Porter, Upscaler |
| Batch | Randomizer, Mass FX, Audio, Converter, Showcase, Texture Pack Installer |

Display names only: Geode Sprites is tool id `geodeButtons`, Converter is `convertToNewVersion`.

Desktop-only (omitted on mobile shell): **Upscaler** (Vulkan sidecars), **Converter** (game `Resources`), **Menu Maker**, **Font Maker** and **Showcase** (their engine is not built for Android). See [[001-desktop-only-tools]] and [[004-menu-maker-desktop-only-engine]].

## Core user flows

1. **First run** — language, theme, (Android) All files access, Geometry Dash / Geode path. Mobile requires onboarding version 2; desktop version 1.
2. **Home → tool** — desktop Path home (hover previews, one click enters) or bottom dock; on Android, stacked Path cards (the gear opens Settings). Set folders, then run.
3. **Self-contained tools** — Icon Editor, Particle Editor, Pack Installer, Menu Maker, Font Maker, Audio, Showcase use dedicated Tauri invokes (not the shared operation rail). Geode Sprites is hybrid: panel owns preview/index; generation still uses shared Run → `run_operation`.
3. **Self-contained tools** — Icon Editor, Particle Editor, Pack Installer, Menu Maker use dedicated Tauri invokes (not the shared operation rail). Geode Sprites is hybrid: panel owns preview/index; generation still uses shared Run → `run_operation`.
4. **Batch operation** — App builds the request → `run_operation` → progress overlay → report rail (issues CSV; Android can zip-export output). Porter’s operation kind is `porterSplitter`, not `porter`. A pack of the Library can be sent to a batch tool (**Send to tool**), which sets both folders; it is backed up before the run unless that is turned off.
5. **Settings / About** — theme, language, concurrency, GD path, backgrounds, updates. About is a tool page on both shells (Android: Settings → About; PC: Home → About). The PC copyright dialog (Home → copyright) is separate. Both use `AboutContent`, which on the desktop also names Menu Maker's five symbol sets and their licenses.
6. **Updates** — desktop Tauri updater + `latest.json`; Android APK + `android-latest.json`.

## Platform notes

- Desktop: Steam GD path recommended; Geode + texture-loader for Pack Installer drop-in.
- Android: Geode media folder (`Android/media/com.geode.launcher/game/geode`); grant storage when prompted.
- Browser preview: `?shell=mobile`; fake update with `?simulateUpdate=1` or `localStorage.tmSimulateUpdate=1`.

Screenshots: `docs/screenshots/01-home.png`, `02-icon-editor.png`, `03-glow-maker.png`, `04-settings.png` (captions in root README).

## How systems work

See the consolidated architecture and internal systems guide: [[architecture]].
