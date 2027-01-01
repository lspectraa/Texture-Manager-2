# Lessons learned

Newest entry at the top. Written after a session via [[compounding-knowledge]].

### 2026-12-31 — zbus 5.19.3 clears a new advisory; keep the lockfile change to the crate that moves

- Context: `npm run check:deps` on the Menu Maker branch, which changed no dependency. It had passed that morning.
- Mistake or surprise: [RUSTSEC-2026-0752](https://rustsec.org/advisories/RUSTSEC-2026-0752.html) (a deadlock in `zbus` 5.19.2, medium) was published that day, so the check failed on a crate the base already locked. `cargo update -p zbus --precise 5.19.3` fixed it, but it also moved edges nobody asked for: the `windows-sys` edge of `errno`, `gio-sys`, `quinn-udp`, `rustix`, `rustls-platform-verifier`, `tempfile` and `winapi-util` went from 0.61.2 (one from 0.101.0) to 0.52.0, and the `getrandom` edge of `tempfile` from 0.4.4 to 0.3.4. Those are Windows builds this Linux box cannot test.
- What to do next time: the fix is a compatible bump, so bump and do not add an ignore. After a `--precise` update, read the whole `Cargo.lock` diff. Keep only the `version` and `checksum` lines of the crates that were meant to move (here `zbus` and `zbus_macros`), then prove the file with `cargo metadata --locked` and `npm run check:deps`.
- Files involved: `src-tauri/Cargo.lock`

### 2026-12-28 — Parallel writers must create the folder themselves

- Context: writing many sprites or files into a tree from several threads
- Mistake or surprise: a "does this folder exist" check in front of `create_dir_all` let one worker write before another had finished creating the folder. One sprite was lost in 29 of 75 runs on one large pack, with only a warning.
- What to do next time: create the folders before the parallel part, or create and retry per file (`write_creating_folder`). Repeat a parallel case at least 25 times and compare the output digests; a single run does not show a race.
- Files involved: `src-tauri/src/core/splitter.rs`, `src-tauri/src/core/perf_bench/`

### 2026-12-28 — Sheets with the same name in different sub-packs

- Context: Menu Recolor on a folder that holds several packs
- Mistake or surprise: the sheets were listed twice and sorted by name only, so sheets of the same name came in a different order each time and sprites were cut from another sub-pack's sheet
- What to do next time: list files once and pass the list on, and make every sort total (name, then path). Test with two sheets of the same name in different folders.
- Files involved: `src-tauri/src/core/menu_recolor.rs`

### 2026-12-28 — `plist::to_file_xml` waits for the disk

- Context: operations that write one plist per sheet
- Mistake or surprise: `to_file_xml` calls `sync_all` on every file, which took longer than the image work on packs with many small sheets
- What to do next time: use `sheet_output::write_plist_xml` for generated output. Keep the sync for editor saves that overwrite a user's file.
- Files involved: `src-tauri/src/core/sheet_output.rs`, `src-tauri/src/core/icon_editor.rs`, `src-tauri/src/core/particle_editor.rs`

### 2026-12-27 — Weekly compatible bumps; four unmaintained advisories stay

- Context: weekly maintenance on `release/0.5.1` (app version still 0.5.0), starting from `c3ce272`.
- Mistake or surprise: `cargo update` moved 23 lockfile crates, including `plist` 1.10.5 → 1.11.0, `zip` 9.10.0 → 9.10.1, `tokio` 1.54.2 → 1.55.0, and `thiserror` / `thiserror-impl` 2.0.21 → 2.0.24, so the duplicate allowlist needed the new 2.0.24 pair. `cfg-expr` 0.20.11 still pins `target-lexicon = "=0.13.5"`. `cargo-platform` 0.3.5 still needs Rust 1.97. Fontsource 6.0.0 dropped WOFF and rebuilt the faces from source. The four OSV/RustSec unmaintained IDs are unchanged: `chrono` 0.4.46, `zbus_names` 4.3.5, `zvariant` 5.15.1, `zvariant_derive` 5.15.1, all with empty patched sets. `tauri-plugin-opener` 2.7.3 still depends on `zbus` ^5.9.
- What to do next time: keep Tauri 2.13.1 / `tauri-build` 2.8.1 / dialog 2.9 / opener 2.7.3 while those are latest stable 2.x. Do not jump to Tauri 3 alphas, zbus 6, i18next 27, react-i18next 18, Fontsource 6, or `@types/node` 26. Keep `serde_with = "=3.24.0"`. After a `thiserror` bump, re-read `cargo tree -d` before editing `allowed-duplicate-crates.txt`. Do not add a `pull_request` or `push` workflow.
- Files involved: `package.json`, `package-lock.json`, `src-tauri/Cargo.lock`, `src-tauri/.cargo/audit.toml`, `src-tauri/allowed-duplicate-crates.txt`, `docs/lessons-learned.md`

### 2026-12-13 — Audit fixes: image decoders trimmed, advisory ignores re-verified

- Context: fixes for the 2026-12-12 nightly audit of `release/0.5.1` (findings T1–T6).
- Mistake or surprise: `image` was declared without `default-features = false`, so `default-formats` compiled the AVIF encoder (`ravif` → `rav1e` → `paste`) and every bundled decoder (EXR, DDS, HDR, TGA, PNM, ICO, QOI, farbfeld) into the app, all reachable from untrusted packs through `image::open` / `load_from_memory`. The feature was never off. Turning off only `avif` is not enough either: image's `rayon` feature is `["dep:rayon", "ravif?/threading", "exr?/rayon"]`, and Cargo still records weak `dep?/feature` targets in `Cargo.lock` (checked with a scratch re-resolve: with `rayon` on, `ravif`, `rav1e`, `paste` and `exr` stay; with it off, all four go). `cargo audit` scans `Cargo.lock`, not the built graph, so that is why the 2026-12-05 entry saw `paste` survive.
- What to do next time: keep `image` on `default-features = false` with only `png`, `jpeg`, `tiff`, `bmp`, `webp`, `gif` and leave image's `rayon` feature off (the app calls rayon directly and never uses `par_pixels`). If the app starts accepting another image extension, add its feature and update `ENABLED_DECODERS` in `src-tauri/src/core/image_decode_tests.rs`. `RUSTSEC-2024-0436` (paste) is no longer ignored; do not re-add it. A security fix that lives only in `Cargo.lock` is not pinned: put the patched version in `Cargo.toml` as the requirement floor (`serde_json = "1.0.157"` for RUSTSEC-2026-0649 / -0650 / -0659). Cargo then refuses `cargo update -p serde_json --precise 1.0.154`, and every `--locked` command (including `npm run check:deps` and the publish builds) fails on an older lockfile. Reading `Cargo.lock` does not show whether an optional crate is built: chrono (RUSTSEC-2026-0543) is in the lockfile only through serde_with's weak `chrono_0_4?/…` edges, and `cargo tree -i chrono -e all --target all --locked` prints nothing. Use `cargo tree`, not the lockfile, as evidence. Each `audit.toml` ignore now carries its rustsec.org URL and a "Re-checked" date, and `npm run check:deps` fails without them. To re-check, run `cargo audit update-db` (cargo-audit 0.23 has no `fetch` subcommand), then drop one ID at a time from a scratch copy of `audit.toml`: cargo audit must flag exactly that crate and version.
- Proxy lookup rewrite (hyper-util 0.1.21 → 0.1.22, a patch bump in the 2026-12-13 weekly deps): system proxy detection moved out of `client/proxy/matcher.rs` into new `client/proxy/win.rs` and `client/proxy/mac.rs`. On Windows it reads `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` (`ProxyEnable`, `ProxyServer` with wininet per-scheme `http=…;https=…` parsing, `ProxyOverride` normalized, IPv4 wildcards turned into CIDR) through `windows-registry` 0.101 (was 0.6.1). On macOS it reads `SCDynamicStore` proxies through `system-configuration` 0.8 (was 0.7). reqwest uses this for `tauri-plugin-updater` (its default `system-proxy` feature). `windows-registry` 0.101 is the only source of the new `windows-result` / `windows-strings` 0.101.0 duplicate pairs. hyper-util 0.1.22 stays: its changelog fixes `Matcher::from_system()` for the wininet format and a pool-singleton cancellation bug, which a downgrade to 0.1.21 would lose. After any hyper-util or reqwest bump, run the updater check on Windows and macOS with a system proxy set (`docs/app/verify.md`).
- Publish gate: `check:deps` only ran when someone remembered to run it, while `publish.yml` built and signed releases with the updater and Android signing secrets. Every publish job (all three `publish-tauri` legs and `publish-android`) now installs `cargo-audit` and runs `npm run check:deps` before `npm ci` and before any build or signing step. The `on:` block is unchanged (tag `v*` and `workflow_dispatch` only); still do not add a `pull_request` or `push` workflow. `check:deps` also audits dev dependencies now (`npm audit --include=dev --audit-level=high`), because `@tauri-apps/cli`, vite and playwright run in the job that holds the signing keys. The script starts npm through `npm_execpath`, because Node cannot spawn `npm.cmd` without a shell on the Windows runner. Keep `check:deps` free of `node_modules` so it can stay ahead of `npm ci`.
- Transitive upgrades the 2026-12-13 weekly bump did not mention (it named only Tauri 2.13.1 / tauri-build 2.8.1): `tauri-runtime-wry` 2.13.0 → 2.14.0 (drops `softbuffer`; under every desktop window), `pxfm` 0.1.30 → 0.2.1 (0.x minor, so breaking; math kernels for `moxcms` 0.8.2, image's colour-management crate), and `system-configuration` 0.7 → 0.8 (macOS proxy and network settings via hyper-util). `src-tauri/src/core/golden_output_tests.rs` now pins SHA-256 hashes of decoded RGBA for a plain RGBA PNG, a PNG with an embedded ICC profile, and an RGBA16 PNG with gAMA + sRGB chunks, plus a Merger → Splitter round trip and one Menu Recolor output. image 0.25.10 does not colour-manage on decode, and the tests also assert that directly. Merger → Splitter is not bit-exact for semi-transparent pixels: the merger composites with `imageops::overlay`, whose float blend can move a colour channel by 1 (alpha stays exact). The round-trip test allows ±1 and pins the exact bytes by hash. The window and proxy checks are manual; see "Release smoke test" in `docs/app/verify.md`. When a weekly bump moves a 0.x minor or a runtime crate, list it in the commit and the lessons entry.
- Files involved: `src-tauri/src/core/golden_output_tests.rs`, `docs/app/verify.md`, `.github/workflows/publish.yml`, `docs/app/publish.md`, `docs/app/run-test-lint.md`, `scripts/check-deps.mjs`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/.cargo/audit.toml`, `src-tauri/allowed-duplicate-crates.txt`, `src-tauri/src/core/image_decode_tests.rs`, `src-tauri/src/core/plist_assets.rs`

### 2026-12-20 — Weekly compatible bumps; four unmaintained advisories stay

- Context: weekly maintenance on `release/0.5.1` (app version still 0.5.0).
- Mistake or surprise: `jni` 0.22.5 (via `rustls-platform-verifier` / reqwest) now pulls `windows-link` 0.100.0, so the duplicate allowlist needs a third `windows-link` version beside 0.2.1 and 0.101.0. `cfg-expr` 0.20.11 pins `target-lexicon = "=0.13.5"`, so 0.13.6 cannot land until that crate moves. TypeScript 7.1.2 typechecks this tree with the existing `strict` / unused-locals settings. The four OSV/RustSec unmaintained IDs are unchanged: `chrono` 0.4.46, `zbus_names` 4.3.5, `zvariant` 5.15.1, `zvariant_derive` 5.15.1, all with empty patched sets.
- What to do next time: keep Tauri 2.13.1 / `tauri-build` 2.8.1 / dialog 2.9 / opener 2.7.3 while those are latest stable 2.x. Do not jump to Tauri 3 alphas, zbus 6, i18next 27, or `@types/node` 26. Keep `serde_with = "=3.24.0"`. After a `jni` bump, re-read `cargo tree -d` before editing `allowed-duplicate-crates.txt`. Do not add a `pull_request` or `push` workflow.
- Files involved: `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/.cargo/audit.toml`, `src-tauri/allowed-duplicate-crates.txt`

### 2026-12-13 — serde_json 1.0.157 clears the RawValue advisories; zbus 5 stays

- Context: weekly maintenance on `release/0.5.1` (app version still 0.5.0).
- Mistake or surprise: `serde_json` 1.0.154 matches [RUSTSEC-2026-0649](https://rustsec.org/advisories/RUSTSEC-2026-0649.html), [RUSTSEC-2026-0650](https://rustsec.org/advisories/RUSTSEC-2026-0650.html), and [RUSTSEC-2026-0659](https://rustsec.org/advisories/RUSTSEC-2026-0659.html). 1.0.157 patches all three (0659 is fixed from 1.0.156) and `cargo update` selects it under `serde_json = "1"`; the manifest now pins the floor (see the audit-fix entry above). `chrono` 0.4.46 does not clear RUSTSEC-2026-0543 (unmaintained, empty patched set). `paste` 1.0.15 is still the only release. It came from `rav1e` because image's default AVIF encoder was compiled in (corrected by the audit-fix entry above: the feature was not off, and `paste` is now gone). `tauri-plugin-opener` 2.7.3 is still latest and still depends on `zbus` ^5.9, so `zvariant` / `zvariant_derive` / `zbus_names` stay. zbus 6 folded those crates in, but opener does not accept it. `serde_with` 3.25 still declares both `jiff` 0.2 and `jiff` 1.
- What to do next time: keep Tauri 2.13.1 / `tauri-build` 2.8.1 / dialog 2.9 / `rust-version = "1.94"` while those are the latest stable 2.x. Do not jump to Tauri 3 alphas or zbus 6. Keep `serde_with = "=3.24.0"`. Leave the unmaintained chrono and zbus 5 IDs in `audit.toml` (four since the paste ignore was removed). Do not add a `pull_request` or `push` workflow.
- Files involved: `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/.cargo/audit.toml`, `src-tauri/allowed-duplicate-crates.txt`, `package.json`, `docs/app/run-test-lint.md`

### 2026-12-05 — Tauri 2.13 links once dialog is 2.9

- Context: weekly maintenance on `release/0.5.0`. The 2026-11-29 entry blocked Tauri 2.13 because dialog 2.8.4 pulled `rfd` 0.17 / `gtk-sys` 0.18.
- Mistake or surprise: `tauri-plugin-dialog` 2.9.0 now depends on `rfd` 0.18 (`gtk-sys` 0.19, `glib-sys` 0.22) and declares rust-version 1.94, same gtk 0.19 stack as `tauri` 2.13.0. That drops glib 0.18 (RUSTSEC-2024-0429) and `proc-macro-error` (RUSTSEC-2024-0370). `paste`, `chrono`, and the zbus 5 crates (`zvariant`, `zvariant_derive`, `zbus_names`) stay: no patched release, and Cargo.lock v4 still records optional deps (`chrono` via pinned `serde_with` 3.24, `paste` via image/rav1e). Turning image's avif feature off does not remove `paste` from the lockfile. `tauri-plugin-opener` 2.7.3 is still the latest and still depends on zbus 5.
- What to do next time: keep Tauri 2.13 / dialog 2.9 / `rust-version = "1.94"` while those are the latest stable 2.x. Do not jump to Tauri 3 alphas. Keep `serde_with = "=3.24.0"`. Leave zip `default-features = false` and `deflate` on. Do not add a `pull_request` or `push` workflow.
- Files involved: `src-tauri/Cargo.toml`, `src-tauri/.cargo/audit.toml`, `src-tauri/allowed-duplicate-crates.txt`, `package.json`, `docs/app/run-test-lint.md`

### 2026-11-29 — Tauri 2.13 cannot link beside the dialog plugin

- Context: weekly lockfile bump on `release/0.5.0` (zip 9.9.0, Tauri still 2.12.7)
- Mistake or surprise: `tauri` 2.13.0 and `tauri-build` 2.8.0 require Rust 1.92 and `gtk-sys` 0.19. `tauri-plugin-dialog` 2.8.4 still depends on `rfd` ^0.17, and `rfd` 0.17.2 links `gtk-sys` 0.18. Cargo allows only one crate to set `links = "gtk-3"`. `rfd` 0.18.0 uses `gtk-sys` 0.19, but the dialog plugin does not accept it. `serde_with` 3.25 still declares both `jiff` 0.2 and `jiff` 1. `zip` 9.9.0 only adds an optional `jiff-1` feature.
- What to do next time: this block lifted on 2026-12-05, when dialog 2.9.0 moved to `rfd` 0.18. Follow the 2026-12-05 entry. Keep `serde_with = "=3.24.0"`. Leave zip `default-features = false` and `deflate` on so the pack-installer limits stay the extraction policy. Do not add a `pull_request` or `push` workflow.
- Files involved: `src-tauri/Cargo.toml`, `package.json`, `src-tauri/allowed-duplicate-crates.txt`, `src-tauri/src/core/pack_installer.rs`

### 2026-11-29 — Deferred select() refocuses a field that Enter just blurred

- Context: inputs that select their text on focus and commit on blur (PC live-HSV readout in `hsvSlider.tsx`)
- Mistake or surprise: `requestAnimationFrame(() => input.select())` in `onFocus` can run after a fast Enter has already blurred the field, and `select()` puts focus back, so the draft never commits. Playwright's `locator.press("Enter")` also refocuses the element, which hides or fakes the same bug in captures.
- What to do next time: call `select()` synchronously in `onFocus` (prevent the first `mouseup` so a click keeps the selection), and drive commit-on-Enter checks with `page.keyboard.press`, not `locator.press`.
- Files involved: `src/components/tools/hsvSlider.tsx`

### 2026-11-27 — Redesign tokens: one palette, bundled fonts, legacy light bridge

- Context: PC Path home + dock redesign (theme token layer in `src/styles/tokens.css`)
- Mistake or surprise: the mockups load Figtree / Outfit / IBM Plex Mono / Cinzel from Google Fonts, but the Tauri CSP (`default-src 'self' customprotocol:`, `style-src 'unsafe-inline' 'self'`) blocks that stylesheet and font host, so copying the `<link>` would fall back to system fonts in the app. Legacy `--tm-*` rules in `App.css` hardcode navy wells and pale text, and those became unreadable once `[data-theme="light"]` switched to frost + ink tokens.
- What to do next time: bundle fonts via `@fontsource` imports in `main.tsx`. Add new colors as tokens in `tokens.css` (dark `:root`, light `[data-theme="light"]`) and map legacy `--tm-*` vars onto them rather than adding a second palette. When restyling a tool page, delete its entries from the light bridge block in `App.css` instead of layering over it. New CSS files in `src/styles/` are covered by the backdrop-filter order test.
- Files involved: `src/styles/tokens.css`, `src/main.tsx`, `src/App.css`, `src/utils/cssBackdropFilter.test.ts`

### 2026-11-25 — MSRV is 1.90; dependency checks stay off Actions

- Context: audit of the 2026-11-22 lockfile bump (zip 9.8, Tauri 2.12.7)
- Mistake or surprise: `rust-version = "1.88"` was already false — `tauri` 2.12.7 declares 1.90. `serde_with` 3.25 records both `jiff` 0.2 and `jiff` 1.0 even though tauri-utils enables neither jiff feature. The only Actions trigger is the `v*` tag publish.
- What to do next time: keep `resolver = "3"` and raise `rust-version` when a locked crate's rust-version rises. Do not add `rust-toolchain.toml` or a `pull_request` / `push` workflow; a toolchain file would override the stable toolchain (and its Android/macOS targets) that `publish.yml` installs. Run `npm run check:deps` by hand (since 2026-12-13 every publish job also runs it; see the audit-fix entry). Keep the `serde_with = "=3.24.0"` pin until one jiff major is enough. Pass `-- --locked` on publish Cargo builds. Name every ignored RustSec ID in `src-tauri/.cargo/audit.toml`.
- Files involved: `src-tauri/Cargo.toml`, `src-tauri/.cargo/audit.toml`, `.github/workflows/publish.yml`, `scripts/check-deps.mjs`, `src-tauri/src/core/pack_installer.rs`

### 2026-10-09 — Large features end with QA; parallel by default; hardcoded values warned

- Context: agents finished large features without the pre-review checklist, walked independent work serially, and left inline copy and lookup maps unremarked
- Mistake: "review when asked" let large work skip [[pre-review-qa]]; sub-agents stayed unused; hardcoded strings had no WARNING variant
- What to do next time: run pre-review QA before reporting a large change done; launch sub-agents and parallel tool calls unless steps depend or share mutable state ([[parallel-operations]]); report new inline strings and mappings with the [[report-hardcoded-strings]] block
- Files involved: `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/agent-knowledge-base.mdc`, `docs/processes/pre-review-qa.md`, `docs/rules/parallel-operations.md`, `docs/rules/report-hardcoded-strings.md`

### 2026-10-05 — Unsigned macOS bundles show as damaged on Apple Silicon

- Context: GitHub release DMGs built by `publish.yml` with no Apple signing identity
- Mistake or surprise: Tauri 2 skips `.app` signing when neither `bundle.macOS.signingIdentity` nor `APPLE_SIGNING_IDENTITY` is set. The binary stays linker-signed only, with no sealed `CodeResources`. Quarantined Apple Silicon installs then fail with "damaged" until `xattr -cr`.
- What to do next time: keep `signingIdentity` set to `-` for ad-hoc signing, and keep the macOS `codesign --verify --deep --strict` step. Ad-hoc is not notarization; document the unidentified-developer prompt and the `xattr` fallback. Do not treat updater `TAURI_SIGNING_PRIVATE_KEY` as macOS code signing.
- Files involved: `src-tauri/tauri.conf.json`, `.github/workflows/publish.yml`, `README.md`, `docs/app/publish.md`

### 2026-10-05 — Menu Recolor color math is duplicated on purpose

- Context: first-pass Menu Recolor (hue-band mixer, grid preview, batch write)
- Mistake or surprise: the write path lives in `src-tauri/src/core/color.rs` and the tile preview lives in `src/domain/menuRecolorColor.ts`. They are two copies of the same mixer. Create Geode Buttons now calls `apply_hsv_delta` from `color.rs`; that function has to stay behavior-identical to the old in-file version.
- What to do next time: change band centers, neutral/gold thresholds, and Value application in both files together and keep the gray-lock, gold-lock, hue-wrap, and alpha tests. Menu chrome excludes `font` (Fonts is its own rule set). `points` stays `[]`. Do not add a sprite catalog or HD/UHD grouping.
- Files involved: `src-tauri/src/core/color.rs`, `src-tauri/src/core/menu_recolor.rs`, `src/domain/menuRecolorColor.ts`, `src/components/tools/MenuRecolorToolPanel.tsx`

### 2026-09-06 — Declare vendor-prefixed CSS before standard properties to avoid minifier stripping

- Context: frosted glass styling and backdrop-filter in Tauri / WebView2
- Mistake or surprise: declaring `backdrop-filter` followed by `-webkit-backdrop-filter` worked in dev mode, but LightningCSS (used by Vite in production builds) treated `-webkit-backdrop-filter` as overriding the preceding `backdrop-filter` and dropped the standard property. Because Chromium / WebView2 does not support `-webkit-backdrop-filter` (only standard `backdrop-filter`), all frost blur effects disappeared in the compiled application.
- What to do next time: always follow the CSS vendor prefix convention by declaring `-webkit-backdrop-filter` first and standard `backdrop-filter` second; ensure unit tests verify declaration ordering so minification preserves standard properties.
- Files involved: `src/App.css`, `vite.config.ts`, `src/utils/cssBackdropFilter.test.ts`

### 2026-09-06 — Never place standalone helper binaries in `src-tauri/src/bin/`

- Context: adding utility / developer tooling binaries to a Tauri v2 project
- Mistake or surprise: Tauri CLI automatically scans `src-tauri/src/bin/` for binaries and bundles every discovered binary into desktop release packages (MSI, DMG, etc.). Without an explicit `default-run` in `Cargo.toml`, alphabetical ordering can cause a helper binary to hijack the primary application executable (`File Id="Path"` in WiX/MSI), completely omitting the real app and causing installed shortcuts to fail or crash on startup.
- What to do next time: keep dev-tools/scripts outside `src-tauri/src/bin/` (e.g. in `src-tauri/dev-tools/`), always specify `default-run = "texture-manager-2"` under `[package]` in `Cargo.toml`, gate helper binaries behind optional Cargo features with `required-features`, and explicitly set `mainBinaryName: "texture-manager-2"` in `tauri.conf.json`.
- Files involved: `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/dev-tools/generate_android_icons.rs`, `package.json`

### 2026-09-06 — Knowledge base efficiency: strict on-demand consultation and single source of truth

- Context: agent latency, token bloat, and file read loops caused by vault fragmentation and mandatory pre-flight checklists
- Mistake or surprise: prompting agents to pre-read multiple vault files before starting work added 15k–25k tokens of context and 15–30s of turn latency on every task; redundant alwaysApply rules and duplicate skill trees compounded the problem
- What to do next time: enforce strict just-in-time doc lookups; keep rules concise and non-redundant; scope browser/node rules to UI globs; consolidate micro-notes into unified architecture guides; keep one skill tree at `skills/` (do not copy bodies under `.cursor/skills/`)
- Files involved: `AGENTS.md`, `.cursor/rules/agent-knowledge-base.mdc`, `.cursor/rules/ironbee-devtools-use.mdc`, `.cursor/hooks/session-start.cjs`, `docs/app/architecture.md`, `skills/`

### 2026-09-06 — Reviews only on major changes; no git checks by default

- Context: finishing agent tasks and pre-review workflows
- Mistake or surprise: running review checklists (e.g. Pre-Review QA) and git commands (`git status`, `git diff`) by default on minor or routine tasks adds unnecessary overhead and friction
- What to do next time: reserve review audits for the end of major changes only; execute git checks only if there is a specific need to inspect earlier versions or history, never by default
- Files involved: `AGENTS.md`, `docs/playbook.md`, `docs/processes/pre-review-qa.md`, `docs/processes/definition-of-done.md`, `.cursor/rules/agent-knowledge-base.mdc`

### 2026-09-04 — Project hooks need `.cjs`; do not trust sessionStart context alone

- Context: adding Cursor `sessionStart` hooks in a repo whose `package.json` has `"type": "module"`
- Mistake or surprise: plain `.js` hook scripts fail with `require is not defined`; even when hooks return valid JSON, `sessionStart` `additional_context` can be dropped by a Cursor IDE race. An automatic `stop` vault nudge also fired on trivial chats.
- What to do next time: use `node .cursor/hooks/*.cjs`; put durable guidance in `.cursor/rules/agent-knowledge-base.mdc` (alwaysApply); keep hooks to `sessionStart` env only; run [[compounding-knowledge]] only when the human asks or after meaningful feature work
- Files involved: `.cursor/hooks.json`, `.cursor/hooks/session-start.cjs`, `.cursor/rules/agent-knowledge-base.mdc`

### 2026-09-04 — Porter kind is `porterSplitter`

- Context: building or matching operation requests for Porter
- Mistake or surprise: UI tool id is `porter`, but `OperationKind` / request `type` is `porterSplitter`
- What to do next time: search `porterSplitter` in `domain/operations.ts` and App request builders before inventing a `porter` kind
- Files involved: `src/domain/operations.ts`, `src/App.tsx`, `src/domain/packInstaller.ts`

### 2026-09-04 — Mobile history: replaceState when leaving tool grid

- Context: Android back button / `popstate` while mobile shell grid is open
- Mistake or surprise: pushing a new tool history entry from an open grid makes Back reopen the grid
- What to do next time: when navigating from an open grid, `history.replaceState` the tool entry (see `navigateTool` in `App.tsx`)
- Files involved: `src/App.tsx`

### 2026-09-04 — Background opacity: debounce and skip applyResult

- Context: Settings background opacity slider fires many times per drag
- Mistake or surprise: applying every save response snaps the slider backward when responses reorder
- What to do next time: debounce (~180ms), keep optimistic opacity in a ref, call `runSettingsAction` with `applyResult: false`
- Files involved: `src/App.tsx`

### 2026-09-04 — `npm run tauri` fetches missing upscaler binaries

- Context: first desktop run / Upscaler work without prior fetch
- Mistake or surprise: Upscaler sidecars are not npm packages; builds need the fetch script
- What to do next time: rely on `tauri` script’s `--if-missing` fetch, or run `npm run fetch:upscaler-binaries` explicitly
- Files involved: `package.json`, `scripts/fetch-upscaler-binaries.mjs`

### 2026-09-04 — Release assets that are not installers

- Context: users grabbing GitHub Release files
- Mistake or surprise: `.sig`, desktop `latest.json`, and `android-latest.json` are updater metadata, not the app
- What to do next time: install `.msi` / `.dmg` / `.apk` only; point support answers at README Get started
- Files involved: `README.md`

### 2026-09-04 — Android path is Geode media, not Steam GD

- Context: onboarding / Settings path on Android
- Mistake or surprise: desktop Steam Geometry Dash path does not apply; tools need Geode’s media folder
- What to do next time: use / document `Android/media/com.geode.launcher/game/geode` and All files access
- Files involved: `README.md`, `src/utils/platform.ts`

### 2026-09-04 — android:dev is a PowerShell helper

- Context: running on device/emulator from non-Windows hosts
- Mistake or surprise: `npm run android:dev` invokes `scripts/android-dev.ps1` (Windows-oriented; needs PowerShell Core on macOS)
- What to do next time: do not assume a cross-platform npm android script; check the ps1 and adb reverse for ports 1420/1421
- Files involved: `package.json`, `scripts/android-dev.ps1`, `README.md`

### 2026-09-04 — i18n TS shape and Rust allowlist must both change

- Context: adding a language or settings language value
- Mistake or surprise: frontend catalogs alone are not enough; Rust `SUPPORTED_LANGUAGES` must stay in sync
- What to do next time: follow `src/i18n/CONTRIBUTING.md` end-to-end including `settings.rs` tests
- Files involved: `src/i18n/CONTRIBUTING.md`, `src-tauri/src/core/settings.rs`

### 2026-09-06 — Android reqwest TLS requires webpki roots or rustls-platform-verifier panics

- Context: Android in-app update checking and APK downloading
- Mistake or surprise: `reqwest` 0.13 with `rustls` uses `rustls-platform-verifier` by default, which panics on Android if not initialized with JVM/JNI handles. An unhandled panic in a Tauri async command aborts the Tokio task and drops the IPC response channel, leaving the frontend `invoke()` promise permanently hung.
- What to do next time: configure `reqwest::ClientBuilder` with `webpki-root-certs` via `tls_certs_only` and explicit timeouts, catch panics in command handlers, and add timeout safeguards to frontend updater calls.
- Files involved: `src-tauri/Cargo.toml`, `src-tauri/src/android_apk_update.rs`, `src/services/tauriUpdater.ts`, `src/App.tsx`

### YYYY-MM-DD — short title

- Context: when this applies
- Mistake or surprise
- What to do next time
- Files involved
