# Run, test, lint

Node **>= 24** (`.nvmrc` / `package.json` engines). Package manager: **npm**. Check: `npm run check:env`.

Rust **>= 1.94** (`src-tauri/Cargo.toml` `rust-version`). `tauri` 2.13.1 and `tauri-build` 2.8.1 declare 1.92. `tauri-plugin-dialog` 2.9.0 and `tauri-plugin-fs` 2.8.0 declare 1.94. `[package] resolver = "3"` makes `cargo update` skip crates that need a newer compiler. `npm run check:deps` fails when `rustc` is older than that floor. There is no `rust-toolchain.toml`: publish still installs stable with `dtolnay/rust-toolchain@stable`, including the Android and macOS targets that step adds.

## Day-to-day

| Command | Purpose |
| --- | --- |
| `npm install` | Deps |
| `npm run fetch:upscaler-binaries` | Waifu2x / Real-ESRGAN sidecars (also via `npm run tauri` `--if-missing`) |
| `npm run tauri dev` | Desktop Tauri + Vite (`localhost:1420`) |
| `npm run android:init` | Once if `gen/android` missing |
| `npm run android:dev` | Android helper (`scripts/android-dev.ps1`; Windows-oriented) |
| `npm run build` | `tsc` + Vite production build |
| `npm test` / `npm run test:watch` | Vitest (`src/**/*.test.ts`) |
| `npm run sync:version` | `package.json` → Cargo / Tauri |
| `npm run tauri build` | Desktop installers (+ updater artifacts if signing env set) |
| `npm run phase0:verify` | `check:env` + `build` |
| `npm run check:deps` | MSRV, Tauri version floors, duplicate crates, `audit.toml` evidence, `cargo audit`, `npm audit` (prod: any severity; dev: high/critical). Run locally after dependency changes; every publish job also runs it before `npm ci` and the build |
| `npm run setup:updater-signing` | Local updater key helper |

Also: `npm run dev` / `preview` (Vite only). VS Code / Cursor: **Tauri: Dev (Desktop)** in `.vscode/launch.json`.

Speed before and after a change: [[performance-benchmarks]].

Rust unit tests: `cargo test --locked` from `src-tauri/` (many `#[cfg(test)]` modules). Not wired into npm or CI. `cargo audit` must be installed (`cargo install cargo-audit --locked`) before `npm run check:deps`. Refresh the advisory DB with `cargo audit update-db` (cargo-audit 0.23 has no `fetch` subcommand; a plain `cargo audit` also fetches).

Menu Maker's tests that read the game's sheets, a pack with Geode's sheets, or write sample pictures run only with their environment variable (table in [[architecture]] section 11). Example: `TM2_VANILLA_RESOURCES_DIR=/path/to/Resources cargo test --locked --lib menu_maker`.

Menu Maker in a browser: `npm run dev`, then open `/?menuMakerMock=1`. A stand-in engine answers the screen (development builds only, [[architecture]] section 11). `npm run test:e2e` runs the Playwright specs in `e2e/` against it (`menu-maker.spec.ts`); Playwright starts the dev server itself. `TM2_E2E_PORT=<port>` moves it off 1420 when that port is taken. Vite runs one dev server per checkout, so stop yours first when `CI` is set. `TM2_MENU_MAKER_SHOTS=<folder> npx playwright test e2e/menu-maker.screenshots.spec.ts` writes pictures of the screen into that folder. `e2e/context-menus.spec.ts` covers the menus of the Library and the sprite browser with the stand-in of the speed checks (`scripts/perf/ui-mock.mjs`), and `e2e/showcase.spec.ts` covers Showcase with the same one. `e2e/` is ignored by git apart from the files named in `.gitignore`: Menu Maker's three, Font Maker's three, the context menus' one, Audio's one (`e2e/audio.spec.ts`, with its own stand-in engine) and Showcase's one.

Font Maker's tests that read the game's own font files or write sample fonts run only with their environment variable (table in [[font-maker]] 4.6). Example: `TM2_GD_VANILLA_FONTS=/path/to/Resources cargo test --locked --lib font_maker`.

Font Maker in a browser: `npm run dev`, then open `/?fontMakerMock=1` ([[font-maker]] 4.5). `npm run test:e2e` also runs `e2e/font-maker.spec.ts` against it. `TM2_FONT_MAKER_SHOTS=<folder> npx playwright test e2e/font-maker.screenshots.spec.ts` writes pictures of the screen into that folder.

Showcase's tests that draw real packs or write sample pictures run only with their environment variables (table in [[architecture]] section 14). Example: `TM2_SHOWCASE_SYNTHETIC_DIR=/tmp/showcase cargo test --locked --lib samples_of_the_sample_pack`.

`node scripts/menu-maker/vendor-icons.mjs [--cache <folder>]` downloads the five symbol sets at the versions and archive hashes pinned in `src-tauri/resources/menu-maker/icons/sources.json` and rewrites that folder. A run with nothing changed leaves the folder as it is.

## Concurrent execution

Independent commands may run in the same turn as each other and as reads, searches, edits, or sub-agents, as long as they do not write the same file or share a mutating cwd. Examples: `npm test` with `cargo test` in `src-tauri/`; `npm run check:env` with `npm run build`. Full rule: [[parallel-operations]].

Stay serial when the next command needs the previous result (install before test, build before run). Do not overlap `npm install` with edits to `package.json`.

## Lint / format

No ESLint, Prettier, Clippy, or rustfmt scripts in this repo. Typecheck is `tsc` via `npm run build`.

## Release / CI

See [[publish]]. Env secret **names**: [[config-env]].
