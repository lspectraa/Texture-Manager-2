# Layout

Single app (not a monorepo). One npm package + one Rust crate. No `packages/`, `apps/`, or workspace tooling.

## Repo tree

```text
src/                 React UI, tools, i18n, services, mobile shell
src-tauri/           Rust backend, Tauri config, capabilities, upscaler and menu-maker resources, gen/android
scripts/             Prerequisites, version sync, Android helpers, updater key helper, menu-maker/ (vendors the symbol sets)
public/              Static assets (icon-editor backgrounds, icons)
.github/workflows/   Publish / release only ([[publish]])
docs/                Agent vault + README screenshots
branding/            Product icon SVG
.vscode/             launch.json / tasks.json
```

## Frontend (`src/`)

| Path | Owns |
| --- | --- |
| `main.tsx` | Theme, settings hydrate, i18n, shell dataset, mount the desktop title bar (own root) and `App` |
| `App.tsx` | Shell state: tool selection, batch `runOperation`, progress/report, onboarding, mobile history |
| `components/` | `path/` (PC Path home + dock), `mobile/` (Android home, tool cap, sheets), `titlebar/` (desktop custom title bar), `ShellBackdrop`, onboarding, About, update banner, tool panels |
| `styles/` | `tokens.css` (theme tokens: dark `:root`, light `[data-theme="light"]`), `backdrop.css`, `path-shell.css`, `titlebar.css` (B2-b bar + `--tm-titlebar-h`), shared `tool-*.css` (both shells), `mobile-shell.css` (Android layer, imported last) |
| `components/tools/` | One panel per tool + Pack Installer subpanels |
| `config/` | `toolNavigation`, `appMeta`, backgrounds, convert version map |
| `domain/` | TS contracts: operations, settings, pack installer, particles |
| `services/` | Tauri `invoke` wrappers + in-memory editor history |
| `hooks/` | Shell transition, swipe, Android storage, icon glow, pack drag, pinch zoom |
| `utils/` | Platform/shell, theme, path redaction, splash, report CSV |
| `i18n/` | i18next setup + locale catalogs (`src/i18n/CONTRIBUTING.md`) |

## Backend (`src-tauri/`)

- Commands registered in `src/lib.rs` (`generate_handler!`).
- Core modules under `src/core/` (operations, executor, settings, pack installer, icon/particle/glow, upscaler, mobile_fs, …).
- Config: `tauri.conf.json`, `tauri.android.conf.json`, `tauri.{windows,linux,macos}.conf.json` (custom title bar window keys), `capabilities/{default,desktop,mobile}.json`.

## Shell modes

- **Window chrome (desktop)** — custom 36 px title bar (design B2-b) fixed at the top; content starts below it. Windows/Linux draw their own window controls (no native decorations); macOS keeps native traffic lights and hides the bar in full screen; Android has no bar. See [[architecture]] § Window Chrome.
- **Desktop** — `PathHome` on Home (three section cards on a rail), else the tool panel + optional right rail; `PathDock` at the bottom on every page (Home left, scrolling tools, Settings right). No sidebar.
- **Mobile** — `MobileHome` (three stacked Path cards; the gear is the only way into Settings) or a tool view: `MobileToolTop` cap, then the `#toolScroll` scroller with the panel and the in-flow `#runbar` as its last child. No dock, no drawer, no page animation. Report and option panels are `MobileSheet` bottom sheets. `isMobileShell()` from Android UA or `?shell=mobile` (`src/utils/platform.ts`) sets `html[data-shell]`; shared component CSS is scoped `[data-shell]` and Android sizes live in `styles/mobile-shell.css`.

Theme: saved preference is `dark` | `light` | `system`. `system` follows `prefers-color-scheme` and paints `html[data-theme]` as `dark` or `light`. Tokens in `src/styles/tokens.css`; legacy `--tm-*` vars in `App.css` map onto them. Fonts are bundled via `@fontsource` (CSP blocks font CDNs).

Backdrop: game art when available, else the procedural Path landscape. Dev-only review override `?bg=placeholder|procedural`.

Local UI keys: `texture-manager-2.report-collapsed`.

Entrypoints: `src/main.tsx` → `src/App.tsx`; tool list `src/config/toolNavigation.ts`; invoke registry `src-tauri/src/lib.rs`; batch dispatch `src-tauri/src/core/executor.rs`.

Invoke mapping: [[invoke-surface]]. Systems and architecture: [[architecture]].
