# Architecture and Systems

Single systems guide for Texture Manager 2. Keep new subsystem detail in this file. Do not add `docs/app/systems/*.md`.

Product shape, screen layout, and the tool catalog stay in [[purpose-and-flows]], [[layout]], and [[tools]] until a human asks to fold them here. IPC: [[invoke-surface]]. Env names: [[config-env]]. Release: [[publish]].

```mermaid
flowchart TB
  subgraph ui [React src/]
    App[App.tsx shell]
    Panels[Tool panels]
    Services[services/* invoke wrappers]
    App --> Panels
    Panels --> Services
    App --> Services
  end
  subgraph tauri [Tauri src-tauri/]
    Lib[lib.rs commands]
    Ops[operations + executor]
    Core[core/*]
    Lib --> Ops --> Core
    Lib --> Core
  end
  Services -->|invoke / events| Lib
```

---

## 1. System Layers & Execution Styles

Texture Manager 2 uses two distinct execution patterns:

1. **Batch Pipeline (`run_operation`)**:
   - Shared folder-in / folder-out jobs.
   - App builds an `OperationRequest` DTO $\rightarrow$ `run_operation` $\rightarrow$ emits `operation-progress` events $\rightarrow$ returns `OperationReport` displayed in the report rail.
   - Used by Splitter, Merger, Porter, Upscaler (desktop-only), Randomizer, Converter (`convertToNewVersion`, desktop-only), and Glow Maker batch mode.
2. **Dedicated Commands**:
   - Interactive or specialized panels invoke dedicated Tauri commands directly (e.g., Icon Editor, Particle Editor, Pack Installer).
   - Pack Installer emits its own `pack-install-progress` event and manages its own right-rail metadata/library state.
3. **Hybrid**:
   - Geode Sprites (`geodeButtons`): panel owns template indexing and preview generation via dedicated commands; final texture generation delegates to the shared batch `run_operation` engine (with `showOperationAndReport` hidden in the UI).

### Desktop vs. Android Runtime

| Concern | Desktop (macOS/Win/Linux) | Android |
| --- | --- | --- |
| Heavy AI tools (Upscaler, Convert) | Enabled (Vulkan sidecars / Resources) | Rejected in executor; omitted from UI |
| App Updater | Tauri updater plugin + `latest.json` | APK download + `android-latest.json` |
| Geometry Dash path | Steam install + vanilla `Resources` | Geode media (`.../com.geode.launcher/game`) |
| File Pickers | Native dialog plugin (`tauriPicker.ts`) | Android SAF (`android_pick_*`) |
| Upscaler Sidecars | Bundled Vulkan binaries (`ncnn`) | Not shipped or executed |
| Menu Maker engine (section 11) | Built in (`core::menu_maker`, resvg) | Not compiled; every `menu_maker_*` command answers that it is desktop only ([[004-menu-maker-desktop-only-engine]]) |
| Font Maker engine (section 12) | Built in (`core::font_maker`, the same crates) | Not compiled; every `font_maker_*` command answers that it is desktop only ([[004-menu-maker-desktop-only-engine]]) |
| Audio engine (section 13) | Built in (`core::audio`, pure Rust) | The same ([[005-audio-engine-pure-rust]]); there are no files to drop |
| Showcase engine (section 14) | Built in (`core::showcase`, the same crates) | Not compiled; every `showcase_*` command answers that it is desktop only ([[004-menu-maker-desktop-only-engine]]) |

### Core Frontend Events

| Event | Payload | Purpose |
| --- | --- | --- |
| `operation-progress` | `OperationProgress` | Batch operation progress overlay |
| `pack-install-progress` | `PackInstallProgress` | Pack installer and library operation tracking |
| `android-update-download-progress` | Download stats | Android APK download indicator |
| `menu-maker-progress` | `MenuMakerGenerateProgress` | Sheets done of a Menu Maker run, shown in its Generate window |
| `font-maker-progress` | `FontMakerGenerateProgress` | Font files done of a Font Maker run, shown in its Generate window |
| `audio-progress` | `AudioWriteProgress` | Sounds done of a write of the Audio tool, shown in its window |
| `showcase-progress` | `ScanProgress` | How far Showcase is with the pack it opens: `planning` (names in the sheets), then `reading` (pictures), each with its own total |

`operation-progress` and `pack-install-progress` are rate-limited in the backend (`src-tauri/src/core/progress_throttle.rs`): at most one ordinary event per 50 ms. The first event, every finished sheet or unit, the point where the count reaches its total, and the final value are always sent. Listeners must use the payload values, not count events.

---

## 2. Frontend Shell & Navigation

`src/App.tsx` owns the application lifecycle: tool selection, batch execution, progress overlay, report rail, settings hydration, onboarding gate, update banner, and mobile history.

### Boot Sequence

```mermaid
sequenceDiagram
  participant main as main.tsx
  participant plat as platform.ts
  participant theme as theme.ts
  participant settings as tauriSettings
  participant i18n as i18n
  participant App as App.tsx
  participant bar as TitleBar
  main->>plat: applyShellDataset
  main->>bar: mountTitleBar (own React root, desktop only)
  main->>theme: initTheme
  main->>settings: getAppSettings (8s timeout)
  main->>theme: applyTheme from settings
  main->>i18n: resolve language + initAppI18n (loads that catalog)
  main->>App: render with the same settings request
```

- `main.tsx` asks for the settings once; `App` gets the same promise as `initialSettings` and requests the app version and the tool defaults side by side.
- The larger tool panels are separate files (`src/components/tools/lazyPanels.ts`, `src/utils/lazyPanel.tsx`). `preloadToolPanels` reads them one by one after the first screen, so opening a tool does not wait for a file. A panel that is opened before that shows as soon as its file is read.

- `isMobileShell()` returns true when running in Android WebView UA or when `?shell=mobile` query param is present. Applies `document.documentElement.dataset.shell = "mobile"`.
- **Render Phases**:
  1. Boot: Background only until `settingsHydrated`.
  2. Onboarding: Full-screen `OnboardingFlow` displayed if stored onboarding version is lower than required (desktop 1, mobile 2).
  3. Main Shell: Background (`ShellBackdrop`: `.tm-bg` with `AppGameBackground`, or the procedural Path scene when no art loads), optional update banner, PC dock (desktop only), and active tool view (PC Home is `PathHome`, Android Home is `MobileHome`).

### Window Chrome (custom title bar, tm2-003)

- Design: locked FINAL B2-b, 36 px bar. `src/components/titlebar/TitleBar.tsx`, `src/styles/titlebar.css`, platform/state helpers in `src/utils/titlebar.ts`, window API adapter `src/services/tauriWindowControls.ts`.
- Windows / Linux: `decorations: false` (`tauri.windows.conf.json`, `tauri.linux.conf.json`); the bar draws minimize, maximize/restore and close. macOS: Overlay title bar with native traffic lights (`tauri.macos.conf.json`); no HTML controls; the bar hides in full screen. Android: no bar (base config unchanged).
- Mounted by `main.tsx` before settings/i18n load, in its own React root (`#tm-titlebar-root`, ahead of `#root`), so the controls exist during boot and after a boot error. Labels start in English and switch when i18n initializes.
- `html[data-titlebar]` sets `--tm-titlebar-h: 36px` (0 without a bar or with `html[data-titlebar-hidden]`); `#root` padding, `.tm-shell` height, onboarding and the full-window dialog overlays subtract it. Bar z-index 2000: above dialogs, below select menus and tooltips.
- Drag: bare `data-tauri-drag-region` on the bar and each non-interactive child, never on the buttons. Tauri's drag script toggles maximize on double-click. State: `isMaximized` / `isFullscreen` on `onResized`, `onFocusChanged` for the inactive style.
- Dev preview in a plain browser: `?titlebar=windows|linux|macos` (ignored inside Tauri).

### Navigation and History

- Navigation catalog: `src/config/toolNavigation.ts` (`TOOL_NAV_SECTIONS`, `AppToolId`).
- Surfaces: Desktop `path/PathHome.tsx` + `path/PathDock.tsx` (section slots and dock order in `src/config/pathHome.ts`), Mobile `mobile/MobileHome.tsx` + `mobile/MobileToolTop.tsx` + `mobile/MobileSheet.tsx` (no dock or drawer on Android).
- Mobile history states actually pushed as `history.state.tm`: `tool` (a tool is open), `drawer` (the report or pack-details sheet opened by `openMobileSideRail` — not a navigation drawer), `icon-sheet` (an Icon Editor sheet, including File and export), and `sheet` (Menu Recolor, Geode Sprites, and Settings bottom sheets, and the pack sprite browser; `src/hooks/useMobileBackLayer.ts`). Home is the document root. Nothing pushes `shell` or `grid`. `popstate` handlers never call `pushState`. Home and Escape use `history.back()` / `history.go` onto that root. `src/utils/mobileHistory.ts` suppresses the `popstate` from a programmatic back. Browsers call `popstate` listeners on `window` in the order they were added, even capture ones (jsdom calls capture ones first), so the shell can run before the sheet that owns the popped entry: it goes Home only when no entry above Home is left.

### Internationalization (i18n)

- Namespaces: `common`, `navigation`, `onboarding`, `settings`, `tools`, `iconEditor`, `reports`, `errors`.
- Supported languages: `en` (source) + `es`, `ru`, `pt`, `de`, `fr`, `zh`, `ko`, `ja`, `vi`.
- English is in the main bundle, because it is the fallback for missing keys. The other languages are one file each and load when they are selected (`LOCALE_LOADERS` in `src/i18n/index.ts`). If a file cannot be read, the app stays in English and logs the error.
- Rust `SUPPORTED_LANGUAGES` in `src-tauri/src/core/settings.rs` must stay in sync with frontend catalogs.

---

## 3. Batch Pipeline

All batch folder operations follow a unified request $\rightarrow$ plan $\rightarrow$ execute lifecycle:

```mermaid
flowchart LR
  FE[App OperationRequest] --> Val[operations::build_operation_plan]
  Val --> Plan[OperationPlan]
  Plan --> Exec[executor::execute_operation_plan]
  Exec --> Tool[splitter / porter / merger / ...]
  Exec --> Prog[operation-progress]
  Exec --> Report[OperationReport]
```

### Operation Kinds (`OperationKind`, camelCase on wire)

| Kind | UI Tool ID | Handler / Purpose | Default Output |
| --- | --- | --- | --- |
| `splitter` | `splitter` | Splits atlas sheets into individual frame PNGs + plist | `Split/` |
| `porterSplitter` | `porter` | Scales and renames sheets across graphics tiers (UHD/HD/Low) | `Ported/` |
| `merger` | `merger` | Packs individual frames into a compact atlas + plist | `Merged/` |
| `convertToNewVersion` | `convertToNewVersion` | Aligns legacy packs to current game frames using Resources | `ConvertedToLatestVersion/` |
| `randomizer` | `randomizer` | Seeded icon sheet shuffle | `Randomized/` |
| `glowMaker` | `glowMaker` | Batch generates missing `_glow_*` frames | `GeneratedGlow/` |
| `massFx` | `massFx` | Applies a Photoshop-style layer style to the chosen sprite types of every icon sheet | `icons/MassFX/` |
| `geodeButtons` | `geodeButtons` | Recolor Geode button sprite families with HSV adjustments | Tool output dir |
| `menuRecolor` | `menuRecolor` | Hue-band recolor of discovered menu sprites, with per-sprite overrides | Tool output dir |
| `upscaler` | `upscaler` | AI upscale pipeline with sidecars (desktop only) | `Upscaled/` |

- **Concurrency**: Upscaler concurrency is strictly clamped to `1`. Other operations, including Menu Recolor, clamp sheet concurrency between 1 and 64 (default `5` from settings). Splitter, Merger, Porter, Converter, Glow Maker, Menu Recolor, and Mass FX share one scheduler (`src-tauri/src/core/sheet_jobs.rs`): the setting limits how many sheets are open at once, not the number of threads. Sheets of up to 512 x 512 pixels are grouped, and a group counts as one sheet. Within a sheet, the work per sprite runs on the shared rayon pool. Never wait for a lock in a pool job while the thread that holds the lock waits for the pool. Splitter skips a plist that has no `frames` key and records a warning; the rest of the folder still splits. Porter's medium pass drops its sheet before the low pass starts, and an in-memory merge takes each sprite out of the map instead of cloning it. With Port to Low Graphics, `X-uhd` and `X-hd` would write the same files: the `-uhd` result is used, and `X-hd` is only processed when `X-uhd` fails.
- **Cancellation**: Managed via `OperationCancel(AtomicBool)`. `cancel_operation` triggers the flag; workers check the flag and abort with `AppError::Cancelled`.

---

## 4. Interactive Editors

### Icon Editor
- **Files**: `src/components/tools/IconEditorToolPanel.tsx`, `src/components/tools/IconEditorIconFx.tsx`, `src/utils/iconEditorCanvas.ts`, `src/services/tauriIconEditor.ts`, `src-tauri/src/core/icon_editor.rs`.
- **Capabilities**: Sheet inspector, frame add/import/rotate, frame extraction, stem renaming, swap renames, in-memory history undo/redo (`iconEditorHistory.ts`), and real-time glow generation via `generate_icon_glow_cmd`. Rotate remerges the atlas in memory and writes the PNG once. Saves with new textures store every sprite upright (`textureRotated` false), because the merge packs upright slots. Texture names in a plist are untrusted: an atlas is only looked up inside the plist's folder (subfolders such as `icons/` included), and every atlas write or rename first checks the resolved path with `ensure_canonical_under_root`.
- **Generated secondary** (`src/utils/iconEditorGeneratedSecondary.ts`): Generate secondary in the inspector fills one component the way hand-made secondaries do, in flat white tinted by the game. It draws the extra sprite over the primary (many packs keep the outline in the extra), finds the outside by flooding in from the edges, and fills every enclosed region that is still see-through, following color 1 art that fades into it until that art is fully opaque. Opaque color 1 art gets nothing behind it, because color 2 cannot show there. See-through specks under four pixels at the edge of the icon are skipped, unless they are much clearer than the art beside them. A one-pixel stroke on all eight sides then runs under the outline and the art, also where the outline is only one pixel wide, so no background shows between them when the icon is scaled. The secondary is always drawn behind the primary and extra (editor stage, PNG export, `glow_composite.rs`, the game), so the stroke stays hidden and the outline looks the same. Pixels outside the icon are never filled. The result is a normal pending texture edit, so undo, save, save copy, rotate, and PNG export need no special case. It runs once per click: later edits to the primary do not update it. `iconEditorGeneratedSecondary.packs.test.ts` compares it with the artists' own secondaries on the bundled preview icons, and on whole packs when `TM_PERF_PACKS_DIR` is set.

- **Icon FX** (`IconEditorIconFx.tsx`, `src/utils/iconEditorIconFx.ts`, `src/hooks/useIconFxDrawing.ts`, `src/services/iconEditorHistory.ts`, `src/services/tauriIconFx.ts`, `src-tauri/src/core/mass_fx/icon.rs`): the layer style of Mass FX on the icon that is open. It is a tab of the right panel on desktop and a sheet of its own on Android. Every change of the style is on the icon at once; there is no Apply button (Mass FX, which writes a whole pack, keeps Run).
  - **Shared with Mass FX**: the engine (`draw_icon_fx` draws through `KeptSheet::styled`, which draws what `style_shown_sprites` draws for a run, so loose pixels are cleared before the effects, and padding, the `spriteOffset` shift, pixel art and the memory limits are the same), the style editor (`massFx/LayerStyleEditor.tsx`), the sprite-type toggles and the pixel-art option (`massFx/StyleOptions.tsx`), the user's own patterns, and `src/domain/massFx.ts`. The style that was used last is kept apart (`lastIconFxOptions`, `useKeptIconFxOptions`, `ICON_FX_STORAGE_KEY`).
  - **What differs from Mass FX**: the style is drawn at the icon's own size, so a pixel value is a pixel of the icon whatever the quality of its sheet; there is no "Scale sizes with the sheet quality", and the engine does not read `scaleWithQuality` here. Values in pixels end at 50 (`ICON_FX_MAX_PX`: Size, Distance, the offsets of a pattern, in `FX_LIMITS.iconFx` and `normalize_icon_fx_options`; Soften keeps its 16), while percent, angles and contour values keep their ranges. A style saved before these limits is brought to them when it is loaded (`fitIconFxOptions`), and the engine does the same with what it is sent. Every slider has a − and a + button for one step (`FxToolContext` tells the shared controls which tool they are in).
  - **Which sprites**: the frames this icon itself uses, as the editor holds them, unsaved edits included. A frame that belongs to another icon in the sheet is left out even when a role points at it, and so is a glow Glow Maker generates, because it is drawn again whenever the icon changes. `icon_fx_draw_cmd` gets the sprites; of the icon it opens no file. The sprites are sent once: the answer has a token for them, the engine keeps them decoded and cleared of loose pixels (`KEPT_ICONS_MAX` icons), and while only the style changes a request names them by the token. When the engine no longer holds them it answers `result: null` and `tauriIconFx.ts` sends them again.
  - **A layer over the edits**: the effects are `iconFx` (`{ options, on }`) in each step of the icon's history, and the styled pictures are only derived from it. They are never written into `pendingTextureEdits`, so the engine always draws from the sprites without effects and effects cannot stack. `iconFxEdits` lays the pictures over the edits, and the stage, the layer thumbnails, a generated glow, save, save copy and PNG export all use the result. The inspector's values, dragging, import, rotate and Generate secondary work on the sprites below.
  - **When it is on**: an icon that is opened has `on: false`, with the last style in the controls, so opening Icon FX changes nothing. Changing any value switches the effects on. "Effects on this icon" switches them off and on and keeps the style; Reset style puts the style back and the effects off. Each of these is one step.
  - **Drawing in the background**: `useIconFxDrawing` asks at once after every change with one question out at a time (`src/utils/latestOnly.ts`). Of the changes made while the engine draws, only the last is asked about, so a dragged slider gets a picture per answer and ends on the style that is set. Between two questions the page paints (`useLatestOnly`). It says it is drawing only when one answer takes longer than `MASS_FX_PREVIEW_BUSY_AFTER_MS`. The engine sends each picture's empty edges, so the editor does not read a styled canvas back to find them.
  - **Late answers**: an answer counts only for the same sprites, and only while its style is still set or the gesture it was asked in is still going on. After an undo, a redo, a reset or another icon, it is dropped. `iconFxFramesOf` also leaves out each picture whose sprite has changed since it was drawn.
  - **Undo**: moves, imports and effects share one history per icon, so Ctrl+Z, the editor's Undo and the Undo in the style controls are the same. A drag of a slider or in the color picker is one step (`setIconEditorIconFx` groups by control until `settle`). A gesture that ends where it began leaves no step. A step that only changes the effects does not decode the sprites again.
  - **Saving**: save, save copy and PNG export first wait for the effects and the generated glow of the last change (`prepareSheetWrite`, `useWhenSettled`). If the engine refuses the style, nothing is written and the editor shows why. After a save the file has the styled sprites, and `iconFxInFile` keeps the ones below them, so later changes still start from the original and switching the effects off brings it back. Reload and Rename keep this when the file still has the same pictures.
  - **Limits**: the originals are known only while the sheet stays open. Once it is opened again, the effects in the file are part of its sprites. Effects that were not saved are gone when another icon is opened or the app is closed (moves are kept in `localStorage`, pictures and effects are not). As before, undo does not go back past a save.
  - `iconEditorCanvas.ts` keeps the PNG each sprite came with, so a sprite is saved byte for byte as the engine drew it instead of going through the canvas's premultiplied colors.
  - **Android**: while the Icon FX sheet is open, `useStageFitAboveSheet` moves the stage, and shrinks it when needed, so the icon stays visible above the sheet.
- **Undo base**: the history of a freshly opened sheet starts with the sheet's own extra sprite. An empty `roleMapExtra` in a snapshot means the extra was removed, and saving then deletes the frame.

### Color picker (shared)
- **Files**: `src/components/colorPicker/` (`ColorInspector.tsx`, `ColorTrigger.tsx`, `useColorPicker.ts`, `recentColors.ts`), `src/domain/color.ts`, `src/styles/color-picker.css`. Locked design: tm2-024, C3 "Docked Inspector".
- **Used by**: `FxColor` and the color stops of `FxGradient` (Mass FX and Icon FX), `ColorField` (Particle Editor, with alpha), and the Custom tile of the Icon Editor's Colors panel (`IconEditorColorControls.tsx`). Nothing else may use `<input type="color">`: a test looks for it in every component.
- **Contract**: the picker is controlled. `onChange` gets every change live as uppercase `#RRGGBB` (plus alpha 0–1 where the picker has it), and `onCommit` marks the end of a drag, a key press or an entry, which is where a tool ends its undo step. Opening it changes nothing. One picker is open at a time in the whole app (`openPicker.ts`).
- **Hue of a gray**: the inspector keeps hue and saturation while the color passes through gray or black. That HSV counts only while it stands for the color that is set, so undo and other outside changes win.
- **Layout**: on desktop the inspector is a row of its own below the row of its field (`useDockBelow` gives it an explicit grid row, so the other fields stay where they are). On Android it is a sheet over the page or over the sheet it was opened from. It owns a `sheet` history entry, so Back closes only the picker.
- **RGB / HSV**: RGB shows the H, S, V and the R, G, B rows. HSV leaves the R, G, B rows out. The choice holds until the app closes.
- **Recent colors**: the last 12 for all tools, in `localStorage` under `tm2.recentColors`, without alpha. A color is recorded when it is finished (the picker closes, or a color is entered or chosen), not for each step of a drag, and not when it was undone.
- **Platforms**: the eyedropper shows where the `EyeDropper` API exists. macOS has none in WKWebView, so there "System picker…" opens the panel of the system through a hidden color input.
- **Icon Editor**: a custom color is a tint of the preview, like the colors of the palette. It is not written to the sheet and it is not an undo step.

### Particle Editor
- **Files**: `src/components/tools/ParticleEditorToolPanel.tsx`, `src/services/tauriParticleEditor.ts`, `src-tauri/src/core/particle_editor.rs`.
- **Capabilities**: Opens/saves Cocos particle `.plist` files, canvas simulator in JS, loads GD particle presets (`gdParticleEffects.ts`), in-memory undo/redo (`particleEditorHistory.ts`), and texture previews from Rust. A preview decodes only the requested frame rectangle from the gamesheet PNG (interlaced and non-PNG images still decode the whole file). `textureFileName` must be a bare file name (`ensure_sibling_file_name` in `safe_fs.rs`): Open reduces it to its basename with a warning, and Save rejects anything else before writing. The sibling texture is always a PNG, so Save changes another extension to `.png` in the plist too.

### Geode Sprites (`geodeButtons`, Hybrid)
- **Files**: `src/components/tools/GeodeButtonsToolPanel.tsx`, `src/services/tauriGeodeButtons.ts`, `src-tauri/src/core/geode_buttons.rs`.
- Resolves BlankSheet templates from GD `Resources` or Android Geode media. Generates HSV family variations. On Android, prefers Geode media over split-cache.
- Whole-sprite HSV lives in `src-tauri/src/core/color.rs` (`apply_hsv_delta`). Geode Buttons behavior is unchanged.

### Menu Recolor
- **Files**: `src/components/tools/MenuRecolorToolPanel.tsx`, `src/services/tauriMenuRecolor.ts`, `src-tauri/src/core/menu_recolor.rs`, `src-tauri/src/core/color.rs`.
- Opening the tool applies the cached default menu folder the same way Geode Buttons applies its default input directory (`menu_recolor_default_input_cmd`). Sheets are resolved with `find_current_sheet_for_input` (Resources, then `geode.loader`) and split with `ensure_sheet_split_cached`. That cache holds only the default gamesheets (GJ_GameSheet03 and 04, Launch Sheet, Gauntlet, shop sheets, and Geode loader sheets when present). The unnumbered `GJ_GameSheet` and `GJ_GameSheet02` are exempt and are not discovered or recolored. Matching standalone PNGs are included (`GJ_button_*`, squares including `GJ_squareB_01`, fonts, sliders, `edit_barBG_001`, `loadingCircle`, `smallDot`, Geode buttons). The Menus rule set also covers the menu labels, ropes, corners, completion banners, and mode buttons that menu packs recolor; stars, coins, and the other symbol sprites stay in their own set. High (`-uhd`) is preferred, then medium (`-hd`), then low. A manifest skips the rebuild when those vanilla files are unchanged, and an existing cache is reused even when Geometry Dash is not detected on that open. A custom folder replaces that default for the visit and is not copied into the cache. Split-cache folders keep an orphan plist so loose frames still get a `sheet:<stem>` tag.
- Discovers plist frames and loose PNGs, tags them (`chrome`, `symbols`, `faces`, `font`, `editor`, `shop`, `gauntlet`, `objects`, `fx`, `icons`, `geode`, `logos`, `sheet:<stem>`), and applies a rule set plus per-sprite overrides. Menus is structural buttons, panels, squares, sliders, labels, ropes, corners, completion banners, the green/cyan/pink menu arrows, the info icon, the pause-menu Build/Delete/Edit buttons, the Geometry Dash wordmark, the Lost Gauntlets label, Geode's Blank Sheet, and the API sheet mod-list frames and update circles. GameSheet03 controller buttons, shard title plates, the name prompt, the ad rope, the white achievement glow, and the video, NCS, paint, clean-pause, folder, checkpoint, remove-checkpoint, and level-leaderboard buttons stay out of that set. Stars, coins, locks, and other symbol sprites stay in their own set.
- Grid filters: search, sheet (including Standalone PNGs), graphics level (low / medium `-hd` / high `-uhd`; default high), included-only.
- Color is a weighted HSV band mixer with Lightroom hue centers (Neutral and Gold locks on by default). Each band has separate lower-hue and higher-hue falloff. Green starts at 56° on both sides; the other bands start at 40°. Value uses `apply_value_delta_rgb`. `points` stays empty. TS (`menuRecolorColor.ts`) and Rust (`color.rs`) stay aligned.
- An excluded sprite is left unchanged, including any custom override. Unchecking include, switching rule sets, and loading a recipe drop overrides for sprites that are not included.
- The right-rail Color Mixer edits the eight Lightroom bands (red through magenta). Each band's falloff is two widths, lower hues and higher hues (8°–90°, green starting at 56° and the others at 40°), drawn on a hue-colored track. Neutral and gold stay in the recipe as locks, not as mixer channels. Channels is the tab shown when the tool opens. Clicking a sprite writes a custom override seeded from its existing custom recipe, or from the global recipe, and the mixer edits that override. With no sprite selected the mixer edits the global recipe. Clicking outside the grid and mixer clears the selection.
- Thumb batches reuse a per-input discover/decode session and prefer direct PNG reads from the split cache. The session keeps at most 4 decoded sheets (least recently used is dropped), and the sprites of a batch are cut, recolored, and encoded in parallel. Writes split PNGs that are in the apply set and differ from the source. A run recolors sheets in parallel, bounded by `sheetConcurrency` (one group per sheet; sources that write the same file, ignoring case, share a group so the last write still wins), recolors the sprites of a sheet on the shared pool, decodes each sheet once and only if one of its sprites changes, frees it when its group is done, and reports issues in source order (PERF-12). A plist with no `frames` section is skipped with a warning so the rest of the folder still runs.

```mermaid
flowchart LR
  Input[input dir] --> Discover[menu_recolor discover]
  Discover --> Tags[tag and rule set]
  Tags --> Recipe[ColorRecipe plus overrides]
  Recipe --> Apply[apply_color_recipe]
  Apply --> Write[changed PNGs]
```

### Mass FX (`massFx`, Hybrid)
- **Files**: `src/components/tools/MassFxToolPanel.tsx`, `src/components/tools/massFx/` (`LayerStyleEditor.tsx` and `StyleOptions.tsx` are shared with Icon FX), `src/domain/massFx.ts`, `src/hooks/useMassFxHistory.ts`, `src/hooks/useCustomPatterns.ts`, `src/services/tauriMassFx.ts`, `src/services/tauriCustomPatterns.ts`, `src-tauri/src/core/mass_fx/`.
- **What it does**: applies one Photoshop-style layer style (Blending Options plus Bevel & Emboss, Stroke, Inner Shadow, Inner Glow, Satin, Color / Gradient / Pattern Overlay, Outer Glow, Drop Shadow) to the frames of every icon sheet under the input's `icons` folder. Which frames is up to the four sprite-type toggles below. Each frame is treated as its own layer, the way the same style pasted onto every layer behaves in Photoshop. The read pack is never written to: styled sheets go to `icons/MassFX` in the output folder, each in the subfolder it has below the pack's `icons` (so two sheets of one name in different folders stay two sheets), and discovery skips `icons/MassFX` so a run never styles its own output.
- **Engine** (`mass_fx/`): `style.rs` holds the options, Photoshop's ranges and defaults; `render.rs` draws a frame; `blend.rs` the blend modes; `contour.rs`, `gradient.rs`, `pattern.rs`, `raster.rs` the pieces; `pixel_art.rs` prepares and styles the frames of a sheet, finds its block size and draws pixel art on its own grid; `memory.rs` holds the memory limits; `batch.rs` is the run (split in memory → clear loose pixels → style each frame → pack → `save_sheet`, on the shared sheet scheduler); `sprite_types.rs` tells what a frame is to its icon; `preview.rs` is `mass_fx_preview_cmd`; `icon.rs` is `icon_fx_draw_cmd`, the style on the one icon of the Icon Editor (Icon FX, above); `recent.rs` keeps the gradient and contour tables of the styles drawn last; `custom_patterns.rs` keeps the patterns the user added (below). The preview keeps the decoded sheets of its last request, as they are in the pack, and draws them again for every change of the options, one sheet per thread. With each sheet it keeps what no style changes (`KeptSheet`: the frames cleared of loose pixels, the sheet's grid, and the picture before the style). It reads the sheets again for another pack, Reload, or a change of the game-files layout (a sheet without a plist takes the game's). The pane (`massFx/PreviewPane.tsx`) asks at once after every change with one question out at a time, like Icon FX, and asks for the pictures before the style only in the Both and Before views.
- **Sprite types** (`sprite_types.rs`): a frame is `glow` (`_glow_` in its name), `extra` (`_extra_001`, and a UFO's capsule `_3_001`, which the game does not tint either), `secondary` (`_2_001`) or else `primary`. `MassFxOptions.spriteTypes` holds one toggle for each; only `primary` is on by default. Frames of a type that is off get no effects and are not touched before they are packed; packing clears single loose pixels in every frame, as it does in every tool. With every toggle off a run is refused and the preview shows the icons unchanged. The toggles took the place of `skipGlowFrames`, which is ignored in saved data.
- **Preview icons** (`preview_candidates`): one icon per type (`player`, `ship`, `player_ball`, `bird`, `dart`, `robot`, `spider`, `swing`, `jetpack`). Of a type's sheets the best quality goes first (UHD, HD, low), then sheets directly in `icons` before those in subfolders, then the lowest number from 01 (`_00` last); a sheet that cannot be read gives way to the next. A pack with no sheet named like that shows its first sheet. Only the frames that are shown are drawn. The picture stacks the icon's layers with the capsule, and with the glow while its toggle is on. A robot or a spider is shown by its first part, the head. A run is not limited by any of this.
- **Order**: effects are composited in Photoshop's fixed order, top to bottom: Stroke, Bevel & Emboss, Inner Shadow, Inner Glow, Satin, Color Overlay, Gradient Overlay, Pattern Overlay, the icon, Outer Glow, Drop Shadow. Stroke, Inner Shadow, Color Overlay, Gradient Overlay and Drop Shadow can be added up to 10 times each; of one kind, the row higher in the list is drawn on top.
- **Stroke**: as in Photoshop, a stroke without Overprint takes the place of the icon's pixels it covers and is blended with what lies behind the icon, so a see-through Inside stroke makes that part of a frame see-through; with Overprint it is blended with the icon. Beside the icon a stroke knocks the drop shadow out where its fill is opaque; a gradient's opacity stops let the shadow through.
- **Defaults are single-sourced**: `mass_fx::style` owns every default and range. `src/domain/massFxDefaults.json` is written from them by a Rust test (`TM_MASS_FX_WRITE_DEFAULTS=1 cargo test --lib mass_fx::defaults_tests`), and the same test fails when the file is out of date.
- **Reset**: a double-click or a double-tap on any slider of the style goes back to the default of that value (`useRangeDoubleReset`, as the app's other sliders). Effects and blending go back to the engine's defaults in `massFxDefaults.json`; the points of a custom contour and the stops of a gradient spread evenly (`defaultMassFxContourPoint`, `defaultMassFxGradientStop`). It is a change like any other, so the preview is drawn again and undo brings the value back.
- **Custom patterns** (`custom_patterns.rs`, `massFx/PatternPicker.tsx`): wherever an effect takes a pattern (Pattern Overlay, a stroke's pattern fill, a bevel's Texture), in Mass FX and in Icon FX, the user can add a picture and choose it beside the built-in ones.
  - **Kept as** one PNG each in `{game-files}/custom-patterns`, written by the app from the decoded picture, with `names.json` for the names and the order. The id is a hash of the size and pixels, so the same picture is the same pattern however often it is added. A style only holds `pattern: "custom"` and `customId`.
  - **Checked**: the picture is read by its content, at most 1024 x 1024 pixels (looked at before anything is decoded) and 100 patterns; a picture that is empty or cannot be decoded is refused. An id is 32 hex digits, and only a plain file inside the game-files root is read or removed, so an id cannot name another file and a link is not followed.
  - **Drawn**: `resolve` gives the options their images before anything is drawn, for a run, the preview and Icon FX alike. At a scale below 100% a picture is averaged down once (`PatternImage`) instead of being sampled with gaps. Decoded patterns are kept between pictures up to 32 MB, by path, length and time of the file, and the planes they need count in `drawing_bytes`.
  - **Removed**: a style that names a pattern the user removed keeps the name. The effect is left out (of a bevel only its texture), the editor says so, a run adds a warning to its report, and a style with nothing else to draw is refused with a message. Adding the same picture again repairs the style. `useDrawnOptions` hands the preview, Icon FX and Apply another options object when a pattern in use is removed or added, so a kept drawing of the old picture is not used.
- **Sizes and quality**: pixel values are meant for UHD sheets. With "Scale sizes with the sheet quality" on, `-hd` sheets use half and low sheets a quarter. A frame grows by what the style needs beside it (stroke, glow, shadow, a bevel around the icon with its Soften), on each side on its own (`style_padding`): a shadow's distance only counts on the side it falls on. `style_sheet_sprites` moves the frame's `spriteOffset` along, so the icon keeps its place in the game; anything else that places a styled frame has to use its `Padding`. Every side keeps the room the blurs read, and grain (Noise, Jitter, Dither, Dissolve) is counted from a fixed corner (`Canvas::grain_origin`), so the padding never changes the picture.
- **Loose pixels**: `style_sheet_sprites` runs `clear_orthogonally_isolated_pixels_in_place` on every frame it styles, one frame at a time, before the pixel-art grid is looked for and before any effect is drawn, so a stray pixel gets no stroke, glow or shadow. The preview and a run share this code; the frontend draws no effects of its own. It works at full size: on the pixel-art grid a detail of one block would look like a loose pixel.
- **Memory** (`memory.rs`): the frames drawn at the same time share a budget of 512 MB across the whole app (`DRAWING_MEMORY`, first come first served; `drawing_bytes` is the estimate, so an effect that keeps more planes has to raise it). The styled frames of a sheet, and of all sheets styled at once, stay within 8192 x 8192 pixels. Both are checked before anything is drawn. A run leaves a sheet that is over a limit out and reports a warning; the run and the preview fail with a message only when no sheet is left.
- **Pixel art**: `Auto` treats a sheet as pixel art when all its frames are made of same-size square blocks; such a sheet is styled at one pixel per block with hard edges and scaled back up, so effects stay on the block grid.
- **Undo**: the style has in-memory undo/redo (`massFxHistoryReducer`, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y on the tool page) and the last style is kept in `localStorage`. Styles the user saved by name are another thing (next item): the app never applies one by itself. A run never writes to the pack it reads, so there is nothing on disk to roll back. To style one icon in place, use Icon FX in the Icon Editor.
- **Saved styles**: "Saved Styles…" beside Undo, Redo and Reset style opens the library of Menu Maker (`{root}/menu-maker/styles`, `menu_maker/styles.rs`, the format `tm2-menu-fx-style`) in Mass FX and Icon FX, so a style saved in one of the three tools is there in the others. Font Maker's Effects pane opens the same window over the same library for the font being edited (section 12). `menuMaker/SavedStylesPanel.tsx` is the list with its save, apply, export, import and delete; `massFx/SavedStylesDialog.tsx` and `menuMaker/StylesDialog.tsx` put it in a window.
  - A style is the effects, the blending options and the global light. Sprite types, pixel art and "Scale sizes with the sheet quality" are not part of it and stay as they are (`massFxOptionsWithStyle`).
  - Applying copies the style into the tool as one undo step. In Icon FX it also switches the effects on, and values over 50 px are lowered on the icon; the list says so before, and the saved file never changes.
  - A name that is taken is asked about: Replace, Keep Both or Cancel. The engine itself allows two styles of one name.
  - On Android the library works too, without export and import. It is the one part of `menu_maker` in the phone build (`phone.rs`, `store.rs`; ADR 004).
- **Accuracy**: `reference_tests.rs` compares the engine with Photoshop's own flattened pictures of layer-style documents when `TM_MASS_FX_REFERENCE_DIR` points at an exported set; it skips when the variable is not set. No Adobe file is in the repo.

---

## 5. Glow Generation Pipeline

Glow Maker generates Photoshop-style outside stroke glows from primary icon silhouettes:

```mermaid
flowchart TB
  P[Primary / composite RGBA] --> Clean[clear_orthogonally_isolated_pixels]
  Clean --> Pad[Pad canvas by thickness radius]
  Pad --> Interior[Interior alpha field + 1px close]
  Pad --> Seed[Outline seed: alpha >= tolerance]
  Seed --> Dilate[Grayscale max-filter dilate by thickness]
  Dilate --> Stroke[Outside stroke = dilated − source]
  Stroke --> Soft[Exterior-only multi-pass blur AA]
  Interior --> Max[alpha = max interior, stroke]
  Soft --> Max
  Max --> White[RGB white + glow alpha]
  White --> Rain{rainbowGlow?}
  Rain -->|yes| Grad[Horizontal rainbow on RGB only]
  Rain -->|no| Done[Output glow sprite]
  Grad --> Done
```

- **Composite Silhouettes (`glow_composite`)**: Stacks secondary (`{stem}_2_001`), primary (`{stem}_001`), and extra (`{stem}_extra_001`) layers according to plist offsets before stroking.
- **Outside Stroke Rendering**: Interior is filled solid white (RGB 255) with existing alpha; dilation produces outside stroke without bleeding onto inner edges.
- **Tier Scaling**: UI thickness represents UHD scale; automatically scaled to ~½ for HD and ~¼ for Low.

---

## 6. Upscaler Architecture (Desktop-Only)

Dual-engine AI pipeline tailored for Geometry Dash sprite assets:

```mermaid
flowchart LR
  Split[Split sheets] --> Route{Icon sprite?}
  Route -->|no: gamesheet| Waifu[Waifu2x + sharpen 1.0]
  Route -->|yes: primary| ESRGAN[Real-ESRGAN + sharpen 0.4 + contour]
  Route -->|yes: glow frame| SkipAI[Skip AI]
  Waifu --> OptConvert[Optional convert to latest]
  ESRGAN --> OptConvert
  SkipAI --> OptConvert
  OptConvert --> Glow[Generate icon glows via Glow Maker]
  Glow --> Merge[Merge once]
  Merge --> Out[Upscaled/]
```

- **Dual-Engine Routing**:
  - Gamesheets/non-icons: Waifu2x (CUNet). Full unsharp sharpen (1.0), no contour smoothing.
  - Icon primaries/parts: Real-ESRGAN (AnimeVideo v3). Gentle sharpen (0.4) + Laplacian contour smoothing with 1px antialiasing.
  - Icon glow frames (`*_glow_*`): **Never AI upscaled**. Completely regenerated from upscaled primaries using the Glow Maker algorithm.
- **Post-AI Finish (`image_finish.rs`)**:
  1. Isolated pixel cleanup: removes 4-disconnected single pixels and noise.
  2. Sharpening: edge-weighted 2-pass RGB unsharp; true black is darken-only to preserve crisp ink outlines.
  3. Contour smoothing (`smooth_ink_contour`): Laplacian polygon smoothing with locked sharp corners (~55°) to eliminate pixelation steps.
- **Binaries & Resources**: `waifu2x-ncnn-vulkan` and `realesrgan-ncnn-vulkan` fetched via `npm run fetch:upscaler-binaries`. Clamped to concurrency 1.
- **Sprite Index Reuse**: Exact SHA-256 and perceptual similarity caching (`sprite_index.rs`) prevents re-upscaling previously processed sprites.

---

## 7. Pack Installer & Geode Integration

Dedicated texture pack discovery, installation, and order manager:

- **Flow**: `discover_pack_install` $\rightarrow$ `InstallPlan` $\rightarrow$ `install_pack_plan`. A zip extract that is not nested inside another selected unit is renamed into the install folder only when `temp_dir` canonicalizes to a direct `extract-*` child of the app `pack-install-temp` root and the source canonicalizes inside that directory. Nested zips are deleted only on that path. Any other plan, including a folder install or a `temp_dir` outside that root, is copied and the source is left in place. If the rename fails and the source is still there, the install copies. After a rename, installing the same plan again reapplies metadata, convert, and port onto the destination. If those installed files are gone, the result uses code `packInstallReselectArchive` so the UI tells the user to select the archive again.
- **Destination Roots**:
  - Packs $\rightarrow$ `{GD}/geode/config/geode.texture-loader/packs/{folder}`
  - Mod configs $\rightarrow$ `{GD}/geode/config/{name}`
  - Mods $\rightarrow$ `{GD}/geode/mods/{file}.geode`
- **Applied Order Management**:
  - Reads and writes `{save_dir}/geode/mods/geode.texture-loader/saved.json` (`applied[].path`).
  - Save directories: Windows `%LOCALAPPDATA%/GeometryDash`, macOS `~/Library/Application Support/GeometryDash`, Linux `~/.local/share/GeometryDash`, Android `/storage/emulated/0/Android/media/com.geode.launcher/save`.
- **Library CRUD**: `list_installed_packs`, `create_texture_pack`, `read_pack_metadata`, `update_installed_pack_metadata`, `delete_installed_pack`.
- **Library pack access (`core/pack_tree.rs`)**: the library actions below resolve the pack with `resolve_unlinked_pack_dir` (a direct child of the packs folder that is not a link) and walk it with `PackTree`, which never follows links.
- **Sprite browser (`core/pack_browser.rs`)**: `browse_pack_sprites` lists the pack's sheets, their frame names, and the PNG files that belong to no sheet. `pack_sprite_thumbs` returns thumbnails for at most 160 sprites per call and looks every name up in that listing, so names from the UI are never used as paths. Sheets are decoded in memory (at most 4 at a time) and nothing is written in the pack. The grid asks only for the sprites on screen. The listing keeps the size and change time of every file it read, and `refresh_pack_browser` lists the pack again only when one of them is different: the browser asks when its window gets the focus back, because an image editor saves while the app is in the background. File times move in steps (2 s on FAT drives), so a file written within 2 s of the listing (`RECENT_WRITE_GUARD`) counts as changed: the pack is listed again, and a saved sprite is read from its sheet again. The **Refresh** button always lists again. There is no file watcher.
- **Menu of a sprite (`PackSpriteMenu.tsx`, desktop only)**: right-click, Enter, Space, the context-menu key or Shift+F10 on a sprite opens the shared `ContextMenu.tsx` with "Open in {editor}", "Open in…" and "Save as PNG…". The grid is one Tab stop: the arrow keys choose the sprite, and Tab goes on to the save button of that sprite. A phone has no sprite menu, because saving is its only action and the button is always there.
- **Open in an image editor (`core/image_editors.rs`, `image_editor_commands.rs`, desktop only)**: the first two items of that menu. A sprite of a sheet opens the **whole sheet PNG**, because the plist refers to that file; an image without a sheet opens itself. `open_pack_image` gets the pack, the sprite and the id of an editor, never a path: the file comes from the listing (`pack_image_file`; a link, or a file whose real path is outside the pack, is refused) and the program from the search below.
  - Found editors, in the order of the menu: Windows Photoshop, GIMP, Paint.NET (App Paths in the registry, then the program folders, then the start files of Store apps); macOS Photoshop, GIMP, Pixelmator Pro, Pixelmator, Preview (`/Applications`, `~/Applications`, `/System/Applications` and one folder deeper); Linux GIMP, Krita (`PATH`, Snap and Flatpak start files). Of several versions the newest counts, and a beta only when it is the only one.
  - "Choose another app…" opens a file dialog from Rust and saves the program as `imageEditorApp` in `settings.json`. Windows takes only `.exe`, because a `.bat` or `.cmd` would run in a shell. "Default app for PNG files" uses the opener plugin.
  - The program is started with `std::process::Command` and the file as an argument of its own (macOS: `/usr/bin/open -a {bundle} {file}`); there is no shell. On macOS and Linux an error exit in the first 1.5 seconds is reported. On Windows only a failed start is, because a second Photoshop hands the file to the running one and its exit code means nothing.
- **Save a sprite as PNG**: the button on a sprite (on a computer it shows on hover and keyboard focus, on a phone always) and **Save as PNG…** in its right-click menu. `save_pack_sprite` writes one sprite to the PNG the user picked: a frame of a sheet has the same pixels as Split writes (full size, upright, padded to keep its trim offset), and an image without a sheet is copied byte for byte. The suggested name of a frame ends in the quality of its sheet (`GJ_playBtn_001-uhd.png`), because frames have the same name in every quality. A sheet whose files changed since the listing is read again first, so a save never has older pixels than an image editor left in the pack.
- **Writing a picked file (`core/export_file.rs`)**: saving a sprite and exporting a zip both write to a hidden `.partial` file beside the target and then rename it, and refuse a target inside the pack. A missing extension is added, but never onto a file that exists.
- **Library search**: filters the listed packs in the UI by name, author, and folder (`filterInstalledPacks`), against the saved metadata. The selected pack stays selected while the search hides it, without its row of actions. A pack that was just duplicated or renamed is always shown; if it does not match, the search is cleared.
- **Export zip (`core/pack_export.rs`)**: `export_installed_pack_zip` writes the pack to the one local file the user picked: first to a hidden `.partial` file beside it, then renamed. The pack's files are at the top of the zip, as Texture Loader expects. The zip comment is `Texture Manager 2 pack: {folder name}`; `discover_pack_install` reads it, accepts only a plain folder name, and then treats the whole zip as that one pack. Zips without the comment are discovered as before. A pack that contains links is refused.
- **Duplicate (`core/pack_duplicate.rs`)**: `duplicate_installed_pack` copies the pack to a staging folder beside `packs/` (`core/pack_copy.rs`), gives the copy its own `name` and `id` in `pack.json` (other fields stay), and renames it into `packs/`. A number is added while the name, folder, or id is taken. The original is only read.
- **Send to tool (`config/packTools.ts`, `App.tsx` `sendPackToTool`)**: the library's menu (`PackLibraryContextMenu.tsx`) and the button of the selected pack open a tool with the pack as input and output. The list has every tool whose run takes a folder: Glow Maker, Geode Sprites, Menu Recolor, Splitter, Merger, Porter, Upscaler, Randomizer, Mass FX, Audio, Converter, and Showcase, which only reads the pack (section 14), without the desktop-only ones on a phone. Audio has one folder, the pack it changes, and asks first when the pack open there has changes that are not written. Not in it: Icon Editor and Particle Editor (they open one file), Menu Maker (its own projects) and the Pack Installer itself.
  - Menu Recolor and Geode Sprites normally replace their input with the game's sheets when they open. With a sent pack (`keepInputDir`) they keep it. A pack without a BlankSheet of its own cannot be the input of Geode Sprites: then the game's sheet is the input, the output is the pack's `geode.loader` folder, and the page says so.
- **Backup before a tool page writes into a pack (`run_plan_with_pack_backup`)**: when the output folder of `run_operation` is a library pack or lies in one (`installed_pack_containing`), the pack is copied before the tool starts, under the same rules and into the same place as below. `library_pack_of_folder` answers the page with the same function, so the choice "Back up the pack first" shows exactly when it counts. A copy is removed again when the run changed no file, so that failed runs do not push out older versions. Splitter writes only into its own new folder and makes no backup; its page says so. Any other output folder behaves as before.
- **Backup before Convert or Port (`core/pack_backup.rs`)**: `run_pack_operation` still writes the Convert or Port output to a temp folder. When the operation backs up (`AppSettings::backs_up_before`: the tool's own choice in `packBackupModes`, `on` or `off`, or else the setting `backupBeforePackChanges`, **on by default**), it then saves a complete copy of the pack and only after that writes the output into the pack. If the copy fails, the operation stops and the pack is unchanged; a pack that contains links is refused before the operation starts. When it does not back up, nothing is saved and Convert and Port behave as before. The choice of each tool is in its options in the library, on its tool page and in **Settings → Pack backups**; the library waits until a new choice is in `settings.json` before it starts the operation, and does not start it when the choice could not be saved. Split does not change the pack and never makes a backup, and neither does the install flow.
  - Location: `{game-files}/pack-backups/{pack folder}/{time}/pack`, with `backup.json` beside it (written last). It is outside `packs/`, so backups are never listed as packs. The newest 3 per pack are kept, and deleting a pack in the library deletes its backups.
  - Restore: `list_installed_packs` sets `previousVersion` on a pack that has a backup. `restore_previous_pack_version` copies the newest backup beside `packs/`, swaps it with the pack folder, and puts the pack back if that fails. The whole folder is replaced, so files added by the tool are gone. The backup is then used up; restoring again goes one more version back. It works with the setting on or off.

---

## 8. Mobile & Android Subsystem

- **Storage Architecture**: Android requires All-Files access (`MANAGE_EXTERNAL_STORAGE`) to read the Geode media folder: `/storage/emulated/0/Android/media/com.geode.launcher/game`.
- **SAF & Sandbox FS (`core/mobile_fs.rs`)**:
  - File picker returns SAF URIs which are resolved to real paths or imported into app-scoped sandbox: `{game-files}/imports/{timestamp}-{name}`. A folder import that has to copy the tree does that copy off the UI thread, then resolves the path on the UI thread.
  - Output directories allocated dynamically: `{game-files}/outputs/{toolId}/{timestamp}`.
  - Export: Zip compression service allows sharing/exporting outputs directly from the report rail. Files are compressed in parallel (up to 8 threads, at most 32 MiB of uncompressed bytes in flight) and written in `read_dir` order. Prepared entries store sizes in the local header, so the zip container bytes differ from the old single-threaded writer. Extracted names, order, and uncompressed bytes do not.

---

## 9. Dual-Channel App Updater

```mermaid
flowchart LR
  subgraph desk [Desktop]
    Plugin[Tauri updater plugin]
    Latest[latest.json on GitHub Release]
    Plugin --> Latest
  end
  subgraph and [Android]
    Check[android_check_app_update]
    Manifest[android-latest.json]
    Apk[Download APK + verify sha256]
    Install[android_install_app_update]
    Check --> Manifest --> Apk --> Install
  end
```

- **Desktop**: Managed by `@tauri-apps/plugin-updater`. Manifest: `latest.json`. Signed with `TAURI_SIGNING_PRIVATE_KEY`.
- **Android**: Managed in Rust by `android_apk_update.rs` + Kotlin plugin. Manifest: `android-latest.json`. Downloads APK with hash verification and hands off to OS package installer.
- **Simulation**: `?simulateUpdate=1` or `localStorage.tmSimulateUpdate = "1"` triggers fake update workflow for UI verification.

---

## 10. Game Files Layout, Settings & Capabilities

### Layout Structure
- `root`: App data directory (`~/TextureManager2/game-files` or Android app files; configurable via `TM_GAME_FILES_DIR`).
- `geometry_dash_dir`: Steam GD install or Android Geode `game/`.
- `resources`: Vanilla game resources (`Resources/`).
- `geode_*`: `{GD}/geode/{resources,unzipped,config,mods}`.
- `texture_loader_packs`: `{GD}/geode/config/geode.texture-loader/packs`.
- `current_split`: `{root}/split-cache`.
- Custom patterns of Mass FX and Icon FX: `{root}/custom-patterns` (one PNG each and `names.json`).
- Menu Maker: `{root}/menu-maker/{projects,presets,library,styles,output}` (section 11).
- Font Maker: `{root}/font-maker/{configs,output}` and `{root}/font-maker/recent.json` (section 12).
- `settings.json`: Persisted via `core/settings.rs` (`geometryDashDir`, `defaultSheetConcurrency`, `theme`, `language`, `appBackground`, `appBackgroundOpacity`, `onboardingVersion`, `backupBeforePackChanges`, `packBackupModes`, `imageEditorApp`). `backupBeforePackChanges` is `true` when the key is missing, and **Reset defaults** turns it on again. `packBackupModes` holds `default`, `on` or `off` for every tool that writes into a pack (`convertToNewVersion`, `porterSplitter`, `merger`, `upscaler`, `randomizer`, `massFx`, `audio`, `glowMaker`, `geodeButtons`, `menuRecolor`); a tool without a choice follows `backupBeforePackChanges`, and **Reset defaults** sets all of them back to `default` and forgets `imageEditorApp`.
- `sprite-index.json`: Sprite hash index for Upscaler deduplication. The parsed index stays in memory while the file keeps its length and modification time, and sheet-file SHA-256s are cached per app session the same way (`core/file_hash_cache.rs`; never cached on Android). Discovery indexes all sheets it finds with one save (PERF-06).

### Tauri Capabilities and Permissions
- `capabilities/default.json`: Core commands, dialog, opener restricted to official links (GitHub/YouTube/Discord).
- `capabilities/desktop.json`: Desktop updater and process execution permissions, plus the custom title bar's window permissions (`core:window:allow-minimize`, `-toggle-maximize`, `-close`, `-start-dragging`, and the maximize/fullscreen/focus reads) and `core:window:allow-destroy`, which closes the window after Menu Maker's question about unsaved changes (section 11).
- `capabilities/mobile.json`: Android-specific scoped permissions.

---

## 11. Menu Maker (Desktop-Only)

Menu Maker makes a pack's menu buttons: a **template** the user supplies, a **symbol** or a label put on it, and layer effects on each (**Menu FX**). tm2-026 built the engine, its commands, its TypeScript types and the screen (nav id `menuMaker`, Design section of the dock, read when it is opened).

- **Files**: `src-tauri/src/core/menu_maker/` (engine), `src-tauri/src/menu_maker_commands.rs` (commands), `src/domain/menuMaker.ts` (types), `src/services/tauriMenuMaker.ts` (one wrapper per command), `src-tauri/resources/menu-maker/` (data built into the program), `scripts/menu-maker/vendor-icons.mjs` (vendors the symbol sets). The screen: `src/components/tools/MenuMakerToolPanel.tsx`, `src/components/tools/menuMaker/`, `src/domain/menuMakerScopes.ts`, `src/hooks/useMenuMakerSession.ts`, `src/hooks/useMenuMakerLeaveGuard.ts`, `src/styles/tool-page-menu-maker.css`.
- **Desktop only** ([[004-menu-maker-desktop-only-engine]]): the module and resvg are compiled for desktop targets. Commands are dedicated invokes ([[003-batch-vs-dedicated-invokes]]).
- **Words**: what goes on a template is a *symbol*. The sets they come from are third-party icon sets and keep their names and their folder (`resources/menu-maker/icons/<set>/`). The Icon Editor and Icon FX (the player's icons) are another thing. Files written when symbols were still called icons are read: the `icon` key of a layer and of `menuFx`, the `iconOnly` mode, six kind ids, a template's `icon` slots, a library record of kind `icon`.

### Data built into the program

| File | What |
| --- | --- |
| `resources/menu-maker/catalog.json` | The game's menu buttons: 13 families, 52 kinds, 732 sprites, each with its sheet, state, canvas size per quality and, for a text button, its words. Kinds with `enabledInV1: false` (editor glyphs, game-mode buttons) are listed and never generated. Brand logos (`brand`) keep the original art unless a layer asks otherwise |
| `resources/menu-maker/preset-symbols.json` | What each button means and the symbol of each set for that meaning. Sprite, then kind, then family: every sprite has a preset symbol. `match` says how sure a meaning's symbols are (`strong`, `fair`, `weak`) |
| `resources/menu-maker/icons/` | Five sets, each SVG and license file unchanged: Phosphor (Fill, MIT), Lucide (ISC), Tabler (MIT), Font Awesome Free (CC BY 4.0), game-icons.net (CC BY 3.0). `manifest.json` has one record per symbol (source, license, author, SHA-256); `sources.json` pins each set by version and archive hash; `extras.json` names symbols to bundle beyond the presets. Written by `node scripts/menu-maker/vendor-icons.mjs` |

`build.rs` puts every file of `icons/` into the program (`ICON_FILES`), so a symbol never depends on a path at run time. The About page names the five sets with license and author from the same `sources.json` (`src/config/menuMakerSymbolSets.ts`), on the desktop only.

### Settings and layers

A project (`project.rs`) is one JSON file with a `schema` number. Every layer holds the same settings (`settings.rs`), and each setting is inherited (absent), set, or cleared (`{ "none": true }`). The resolver (`resolver.rs`) decides every setting on its own and says which layer it came from. Strongest first: the button, the user's groups (higher in the list wins), the kind, the family, the catalog's defaults, the whole menu, what is built in (the preset symbol). A layer's `states.<state>` block beats the same layer's plain value. Unknown keys are kept and written back.

**Colors** are settings like the others, so each is inherited, set, cleared and reset on its own at every layer. The symbol has `tint` (built in: white; cleared: the symbol keeps its own colors). The template has `template.tint`, `template.hue` (degrees, -180 to 180), `template.saturation` and `template.brightness` (-1 to 1). `raster::recolor` applies them to the template, or to the user's artwork in its place, before the template's Menu FX: the tint is multiplied in the way the game tints a sprite (`mass_fx::blend`, so white takes the color exactly), then hue, saturation and brightness change the colors that are there (`core::color::apply_hsv_delta`, the same change Geode Sprites makes to a whole sprite). With no template color set, or only neutral values, the step is skipped and the pack is byte for byte what it was; a project saved before the settings existed reads and writes unchanged.

**Menu FX** (`menu_fx.rs`) is the layer-effects feature of Mass FX and Icon FX with the same effects and the same drawing code (`core::mass_fx`). A button has two stacks, `menuFx.template` and `menuFx.symbol`, and **each effect is a setting of its own**: `effects.stroke`, `effects.stroke#2`, `effects.dropShadow`, plus `blending` and `globalLight`. The symbol's stack is drawn on the symbol and the label together. Saved styles (`styles.rs`) are files in `{root}/menu-maker/styles`, with JSON export and import; putting a style on a layer copies it. Mass FX and Icon FX use the same files.

### Drawing and generating

- `compose.rs` draws one button for the preview and for a run: template (face centered on the game's canvas), the template's colors, its Menu FX, symbol (fitted by what it draws, then tinted), label (`text.rs`, any installed font), the symbol's Menu FX. The result is the canvas plus what was drawn outside it.
- `template.rs`: a template is a picture of the user's library with a manifest (shape, face, `contain` / `stretch` / `nineSlice`, slots, art per state, pictures per quality). No template is bundled. `library.rs` stores templates, symbols and finished art by content hash with a credit record; art of unknown source is used and reported, never blocked. The art for a state and the pictures for a quality are library pictures too: each that is drawn is credited and reported like the template, and one that is gone is replaced by the template's own picture with a note. Of a PNG only the part that is not clear is scaled (`raster::resize_part`), so a small button in a large clear picture needs little memory; a template that would still be over 4096 pixels a side on a button keeps the button as it is, with a note.
- `svg.rs` reads SVG within byte, element and depth limits, refuses `<!ENTITY` and every `<image>` link; resvg is built without picture decoders. usvg follows links by recursion, so a flat file with a long chain of them would overflow the stack and end the app: `svg_limits.rs` walks every kind of link (`use`, clip path, mask, filter, pattern, marker, also from a style sheet) before usvg sees the file and counts it into the depth and element limits. A link that leads back to itself is refused, and so is a file whose elements have more than two million links together.
- `source.rs`: a project starts from the game's own sheets (the detected install, or a resources folder the user names) or from a pack folder. `geode.rs` finds the sheets of Geode and its mods the way Geode Sprites does and gives each frame the family `geode` and a kind per base type.
- `generate.rs`: for every source sheet with a button to generate, split in memory, draw, repack with `merge_plist_from_memory_keeping`, write. Other sprites go back pixel for pixel. The pack goes to `{root}/menu-maker/output/<project id>-<stamp>` or a folder the user names that is new, empty or an earlier output of the same project; the source, the game install, the mods' folders and the app's own Menu Maker folders are refused. A sheet stops drawing once its buttons are more pixels than a sheet may have.
- `staging.rs`: a pack is put into its folder as a whole or not at all. The run writes into a hidden folder inside the output folder (`.tm2-menu-maker-*.partial`), then moves the files of the project's earlier pack out and the new ones in, and undoes that when a step fails. A cancelled or failed run leaves the folder as it was, and removes it when the run made it. Old files are deleted only once the whole new pack is in place: until then they are in `replaced` in the hidden folder, and nothing deletes them there. When some cannot be put back, or the app ends in the middle, the hidden folder stays and every later run into that output folder is refused with the path of it, until the files are moved out. A run holds a lock on a file in its hidden folder, so a later run clears only what a run that ended left behind, never the folder of one that goes on. Links are not followed: the output folder is used by its real path, and right before each move (old files out, new files in, and back again when a step fails), each folder that is removed and each file that is written, the whole way to it is looked at again (`Root::at`). The standard library cannot look and move in one step, so a link made in the instant between the two is not caught. The provenance lists the files of a pack with their hashes (`files`), and a later run takes away those and no others: a file the app did not write stays, and one that was changed, or that is where a new file goes, stops the run before it begins. A provenance file that is a link is not read, and a list the app cannot have written (a path out of the folder, the provenance file itself) is refused.
- `credits.rs`: every pack gets `CREDITS.txt` (sets, authors, licenses with full texts, the user's art, notices) and `menu-maker-provenance.json` (one record per generated sprite with its parts and output hashes, `templateRecolored` when the template's colors were changed and `template.pictures` when the template's art for a state or a quality was drawn; and the files of the pack with their hashes). Both cover every quality of the run. Neither holds a local path. `credits_preview` gives the same credits before a run: it draws each button at its best quality, and again at another one only when the template has a picture for that.

### The screen

One screen, no steps. `App.tsx` holds the open project with its undo and redo steps (`useMenuMakerSession`, as it does for the style of Mass FX), so going to another tool and back loses nothing. `studio.tsx` holds the selection and the answers of the engine; the other files of `components/tools/menuMaker/` draw parts of it.

- **Unsaved changes** (`useMenuMakerLeaveGuard.ts`, `UnsavedChanges.tsx`): what would lose them asks first, with Cancel, Discard Changes and Save and Continue. The app asks when the window is closed from any tool and when an update restarts the app; the browser asks when the page is loaded again. The window's `onCloseRequested` is listened to only while something is unsaved, because with a listener the window stays open until the page calls `destroy`. In the library, the form of a picture is a draft of its own: choosing another picture (also by a double-click), another kind, adding pictures, closing the library and opening another tool ask about it.

- **Scopes** (`ScopeTree.tsx`): All Buttons, the user's groups, then families and their kinds. A row shows how many settings are made at it and how many buttons inside have settings of their own. Buttons picked in the grid (`PreviewPane.tsx`) become the scope the inspector edits.
- **Where a setting comes from** (`menuMakerScopes.ts`, `Inspector.tsx`): what is set at the scope is read from the project's layer. What the buttons of the scope inherit, from which layer, whether they differ (`mixed`) and how many get the setting from a stronger scope is summed up from `menu_maker_resolve`, asked again 140 ms after the last change. The screen does not work out precedence itself. A setting that is set here is shown at once, before the engine answers.
- **Several buttons that differ**: a control shows "Mixed" and no value: an empty number field and a hatched track (the colored sliders have the word in the field, and no thumb), a hatched swatch, a select on "Mixed", a checkbox that is neither on nor off. Giving it a value sets that for all of them. An offset, an outline, a shadow and the global light hold several values: only the parts that differ are mixed, and changing one part keeps the others of each button (`editEach`). An effect or blending options that differ show no settings; a button gives all of them those of the first button that has any. Buttons that have the same value from different scopes are not mixed.
- **Search** goes to the kind and the page of the button that was clicked, and drops a filter that hides it. The strip under the grid asks for the pictures of the picked button on its own when it is not on the page.
- **Colors** (`Inspector.tsx`): each part keeps its colors on its own tab. Template: tint, hue, saturation, brightness. Symbol: symbol color. Text: the label's colors. A color is the app's color picker (`ColorPicker`, with its hex field) and a number is a slider with a field to type in. A template's hue, saturation and brightness have the colored slider of Geode Sprites and Menu Recolor (`HsvSliderRow`, through `TemplateColorSetting`): each track is painted with the template of the scope's first button after the tint and the other two changes (`templateColorTracks`), so each place on it has the color the template gets there. Hue and saturation do nothing to a gray template, so their tracks then show the tint's color or a plain one; the brightness track shows the gray. Ctrl+S leaves the field that is being typed in first, because these fields count when they are left. All of them show where the value comes from like any other setting. The colors of the template are not offered where only symbols or labels are drawn.
- **Menu FX** (`MenuFxSection.tsx`): Template or Symbol, each its own stack, with the effect editors of Mass FX. Ticking an effect sets it here, unticking sets "none" here, Reset removes what is said here, and changing an inherited effect copies it here first.
- **Windows** over the screen: projects and presets, source and Geode mods, library (templates, the user's symbols, artwork, with who made each), symbol picker, font picker, saved styles, generate (progress, cancel, notes, open folder), credits.
- **Texts**: `messages.ts` gives an engine note its text by its `code` and an engine refusal by its sentence (`MENU_MAKER_ERROR_KEYS`, checked against the Rust source by `messages.test.ts`). The screen says "symbols", never "icons", in every language; the same test enforces it.
- **Original art**: `menu_maker_original_sprites` cuts buttons out of the source's sheets for "Compare with original". The engine keeps the last two decoded sheets, reads one again when its PNG or its plist was written again, and lets go of them when the screen sends an empty list (it does when it closes).
- **In a browser** there is no engine and the screen says so. A development build opened with `?menuMakerMock` reads a stand-in engine (`src/dev/menuMakerMock/`, through `src/services/menuMakerDevMock.ts`): the real catalog and symbol sets, a sample library, pictures drawn in code. It is not in a production build and is never asked for inside the app; `menuMakerDevMock.test.ts` holds both. The Playwright specs in `e2e/` use it ([[run-test-lint]]).

### Canvas (shared with Splitter, Merger, Porter, Upscaler, Mass FX)

A menu button is as large in the game as its sprite's canvas (`spriteSourceSize`). Since tm2-026 the splitter and the merger keep a frame's canvas through a repack (`core/plist.rs` `frame_canvas_size` / `set_frame_canvas_size`, `core/canvas_tests.rs`); a frame without a usable one gets the sprite's size as before. A sprite may be larger than its canvas, which is how an effect that reaches past the canvas is stored. Porter and Upscaler round a scaled canvas half up, as the game's own sheets are.

### Tests that read outside the repository

All return at once without their variable; the folders are only read.

| Variable | Test |
| --- | --- |
| `TM2_VANILLA_RESOURCES_DIR` | Catalog sizes against the game's plists; a whole run from the game's sheets; a repack of the game's sheets |
| `TM2_GEODE_SHEETS_DIR` | A run from real Geode sheets (a folder with `geode.loader/` in it) |
| `TM2_MENU_MAKER_SAMPLES_DIR`, `TM2_MENU_MAKER_SAMPLE_PACK_DIR` | `menu_maker::sample_tests` writes sample pictures and one small pack, with templates made in code |

---

## 12. Font Maker (Desktop-Only)

Font Maker makes Geometry Dash bitmap fonts from a font installed on the computer: a `.fnt` and its page at SD, HD and UHD, with layer effects drawn by Mass FX's code. What the game expects of those files, what the engine does and the config file are in [[font-maker]]; this section is where it sits in the app.

- **Files**: `src-tauri/src/core/font_maker/` (engine), `src-tauri/src/font_maker_commands.rs` (commands), `src/domain/fontMaker.ts` (types and the session's reducer), `src/services/tauriFontMaker.ts` (one wrapper per command), `src/components/tools/FontMakerToolPanel.tsx` and `src/components/tools/fontMaker/` (the screen).
- **Desktop only** ([[004-menu-maker-desktop-only-engine]]): the module is `#[cfg(desktop)]` and uses `resvg`, `usvg` and `fontdb` as Menu Maker does. Commands are dedicated invokes ([[003-batch-vs-dedicated-invokes]]). `fontMaker` is in `DESKTOP_ONLY_TOOLS` and comes right after `menuMaker` in the navigation.
- **A session** is `bigFont`, `goldFont` and `chatFont`, plus the level fonts (`gjFont01` to `gjFont59`) the user adds. Each font has its own installed font, size, starter preset, effects and sample text. One run writes six files for each font of the session and nothing else.
- **Shared with other tools**, unchanged in behavior: the effects and their drawing (`core::mass_fx`, the editors `EffectEditor` and `BlendingEditor`), Menu Maker's list of installed fonts (`menu_maker::text::system_fonts`), its all-or-nothing staging (`menu_maker::staging`, which takes the name of the record file as a value), the saved styles (the library `menu_maker::styles` and the window `massFx/SavedStylesDialog.tsx`, which takes an optional subtitle and accent; Font Maker stores no style of its own), its window and unsaved-changes parts (`MenuMakerDialog`, `UnsavedChanges`), and `ToolTop` (an optional `aside` at the right of the header).
- **State**: `App.tsx` holds the session with its undo and redo steps (`useFontMakerSession`), so going to another tool and back loses nothing. `useFontMakerLeaveGuard` asks before unsaved changes are lost; when the window closes it is asked after Menu Maker's own question.
- **Where it writes**: a folder the user chooses or a new one under `{root}/font-maker/output`. Never the game: the Geometry Dash folder, its `Resources`, and the app's own folders are refused. Config files (`.tm2font`) go where the user saves them; `{root}/font-maker/configs` is only the folder first offered.
- **In a browser** there is no engine. A development build opened with `?fontMakerMock` reads a stand-in (`src/dev/fontMakerMock/`), which is not in a production build ([[font-maker]] 4.5).
- **Tests that read outside the repository** run only with their variable: `TM2_GD_VANILLA_FONTS`, `TM2_FONT_MAKER_COMPARISON`, `TM2_FONT_MAKER_SAMPLES_DIR`, `TM2_FONT_MAKER_SAMPLE_FONT` ([[font-maker]] 4.6).

---

## 13. Audio

Audio replaces the sounds of Geometry Dash in a pack. Which files the game has, where the facts come from, and what happens to a sound are in [[audio]]; this section is where it sits in the app.

- **Files**: `src-tauri/src/core/audio/` (engine), `src-tauri/src/audio_commands.rs` (commands), `src/domain/audioSlots.json` (the sounds, read by both sides), `src/domain/audio.ts` (types, changes with undo), `src/services/tauriAudio.ts` (one wrapper per command), `src/services/audioPlayer.ts` (WebAudio), `src/components/tools/AudioToolPanel.tsx` and `src/components/tools/audio/` (the screen).
- **On every platform** ([[005-audio-engine-pure-rust]]), with dedicated invokes ([[003-batch-vs-dedicated-invokes]]). `OperationKind::Audio` exists for the backup choice and the name of the backup only; `run_operation` refuses it.
- **State**: `App.tsx` holds the changes (`useAudioSession`), so going to another tool and back loses nothing. Opening another pack, **Send to tool** with another pack, the window closing and an app update ask before changes are lost. The engine keeps the last decoded sounds (`AudioSession`) and lets go of them when the screen closes.
- **Shared with other tools**: the pack backup (`core/pack_backup.rs`, `ToolPackBackupField`), the staging folder (`core/pack_copy.rs`), Font Maker's panes and Menu Maker's windows (`MenuMakerDialog`).

---

## 14. Showcase (Desktop-Only)

Showcase makes one picture of what a texture pack changes, to publish with the pack (tm2-036). It reads the pack and the installed game, and writes only the picture.

- **Files**: `src-tauri/src/core/showcase/` (engine), `src-tauri/src/showcase_commands.rs` (commands), `src/domain/showcase.ts` (types), `src/services/tauriShowcase.ts` (one wrapper per command), `src/components/tools/ShowcaseToolPanel.tsx` and `src/components/tools/showcase/` (the screen), `src-tauri/resources/showcase/` (Outfit as TrueType, with its license).
- **Desktop only** ([[004-menu-maker-desktop-only-engine]]): the words are set with `resvg`, as in Menu Maker. Commands are dedicated invokes ([[003-batch-vs-dedicated-invokes]]). It adds no crate.
- **A scan** (`scan.rs`) lists the pack's files, picks one sheet for each piece (the best quality the pack has) and decodes each chosen sheet once, beside the game's sheet of the same name. It keeps a small copy of every piece it shows, so options are drawn without the pack being read again. `ShowcaseSession` holds one pack; leaving the page or opening another one lets it go. Each scan runs under a number from `begin`; a cancel, a close or a newer `begin` ends it, also when they come before the scan has started.
- **What counts as changed** (`compare.rs`, `game.rs`): sprite by sprite against the game TM2 found (`GameFilesLayout.resources`), at the same quality, by what is seen. A background or ground the game has only in another quality is compared at the size of the smaller one. The clear edge is cut away, and colors may differ as much as a save with 16-bit color moves them (18 of 255 steps, in all but one of 400 pixels; 9 on average). A sheet that was only packed or saved again is therefore unchanged. Fonts are compared by the glyphs of `!` to `~`. Menu frames, backgrounds and grounds the game does not have are left out, because it never draws them. A ground with one layer in the pack is shown with the game's other layer. Icons it does not have are shown, for mods that add icons, and so is the art a pack brings for a mod that is not installed.
- A sprite the creator emptied, but for a faint rest of a shadow, is left out as well: on a picture it would be a hole in a row.
- **Without the game** nothing can be compared: everything in the pack is shown, `compared` is false, and the page says so with a button to the settings.
- **Categories** (`names.rs`): the icon type comes from the sheet or sprite name (`player_`, `ship_`, `player_ball_`, `bird_`, `dart_`, `robot_`, `spider_`, `swing_`, `jetpack_`). Menu frames come from the menu sheets that Menu Recolor works on, the loose menu images and the folders of Geode mods; a name with `Btn`, `button` or an arrow is a button, the rest are menu sprites. Parts that say nothing alone (glows, ropes, shop and chest parts) are left out. Known buttons and faces come first, because a small layout shows only the first ones.
- **Icons** (`icons.rs`) are put together from their layers and colored as the game does it: the layers are multiplied by the two chosen colors. Robots and spiders stand in the Icon Editor's pose.
- **Layouts** (`layout.rs`): `fullSheet` is 1920 wide and as high as it needs, `thumbnail` 1280×720, `square` 1080×1080, `tall` 1080×1920. Art is sized to the room it has; what does not fit is counted in a `+N` tile. A section without art takes no room. `layout.rs` only computes numbers, so the tests check overlaps and edges without drawing.
- **Drawing** (`render.rs`, `draw.rs`, `text.rs`): the same scan and options give the same bytes. Words are in Outfit, which is compiled in; a line with a letter Outfit lacks is set in a system font as a whole, so only such a line can differ between computers. The words come from the app, in its language.
- **Export** (`export.rs`, `core/export_file.rs`): PNG, or JPG at quality 92, at 100, 150, 200 or 300 percent, up to 16,384 pixels a side and 64 megapixels. Written to a `.partial` file first and renamed; a place inside the pack is refused. `showcase_open_folder` opens the folder of the last export and takes no path, because `open_path_in_os` opens the app's and the game's folders alone.
- **Limits for files from anywhere** (`scan.rs`, `fonts.rs`): 60,000 files and 24 folder levels, 8192×8192 pixels a sheet, 32 MB a plist (of the pack and of the game), 4 MB a `.fnt`, 4,000 icons, 6,000 menu pieces, 200 backgrounds and grounds, and a fixed number of kept pixels for each kind: 32 million (128 MB) for all menu pieces together. Links are not followed. A file that cannot be read is named on the page and the scan goes on.
- **Tests that write samples or read outside the repository** run only with their variables:

| Variable | What it does |
| --- | --- |
| `TM2_SHOWCASE_SYNTHETIC_DIR` | Folder for the pictures of the made-up sample pack, in every layout (`samples_of_the_sample_pack`) |
| `TM2_SHOWCASE_PACKS`, `TM2_SHOWCASE_SAMPLES_DIR` | Packs to draw and the folder for their pictures (`samples_of_real_packs`) |
| `TM2_SHOWCASE_VANILLA` | The game's `Resources` folders to compare those packs with, separated as in `PATH` |
