# Invoke surface

Frontend wrappers: `src/services/`. Commands: `src-tauri/src/lib.rs`. Architecture: [[architecture]].

## Batch path

`tauriOperations.ts` → `get_phase_defaults` / `run_operation` / `cancel_operation` (see [[architecture]] section 3).

Used by: Splitter, Merger, Porter (`porterSplitter`), Randomizer, Convert, Upscaler, Glow Maker (run), Geode Buttons (run), Menu Recolor (run), Mass FX (run).

## Dedicated paths

| Service | Role | Architecture Reference |
| --- | --- | --- |
| `tauriSettings.ts` | Settings, GD dir, backgrounds, sprite index, `open_path_in_os` | [[architecture]] |
| `tauriPackInstaller.ts` | Discover/install, library (list, export zip, duplicate, delete), applied order, pack ops, restore previous version | [[architecture]] |
| `tauriPackSprites.ts` | Sprite browser of a library pack: `browse_pack_sprites`, `pack_sprite_thumbs`, `save_pack_sprite`, `close_pack_browser`. The pack is only read | [[architecture]] |
| `tauriIconEditor.ts` | Icon sheet edit | [[architecture]] |
| `tauriIconGlow.ts` / `tauriGlowMaker.ts` | Glow previews | [[architecture]] |
| `tauriGeodeButtons.ts` | Template index/preview + `get_game_files_layout` | [[architecture]] |
| `tauriMenuRecolor.ts` | `menu_recolor_default_input_cmd` (cached menu sheets and standalone PNGs; reuses that cache on open, including when Geometry Dash is not detected), discover, thumbs. Run uses `run_operation` | [[architecture]] |
| `tauriMassFx.ts` | `mass_fx_preview_cmd`: the first icon of every type in the pack before and after the style, drawn by the code a run uses. `includeBefore: false` leaves the pictures before the style out (`before` is then empty); the tool asks for them only in a view that shows them. Read-only. Run uses `run_operation` | [[architecture]] |
| `tauriIconFx.ts` | `icon_fx_draw_cmd`: the sprites of the icon open in the Icon Editor with a Mass FX style applied. Gets the sprites as PNG data once and answers with a `token` for them; later requests send only the token, and `result: null` asks for the sprites again. Returns PNG data with each picture's empty edges (`trim`); opens no file of the icon and writes none | [[architecture]] |
| `tauriCustomPatterns.ts` | The user's own patterns for Mass FX and Icon FX: `custom_patterns_list_cmd` (with a small picture of each), `custom_pattern_add_cmd` (copies the picked picture into `{game-files}/custom-patterns`), `custom_pattern_remove_cmd` | [[architecture]] |
| `tauriParticleEditor.ts` | Particle open/save/texture/preview | [[architecture]] |
| `tauriPicker.ts` | Android SAF / desktop dialogs | [[architecture]] |
| `tauriMobileFs.ts` | Import, allocate output, zip export | [[architecture]] |
| `tauriAndroidStorage.ts` | All-files / Geode probe | [[architecture]] |
| `tauriUpdater.ts` | Desktop plugin / Android APK | [[architecture]] |
| `appBackgroundImages.ts` | Background PNG data URLs | [[architecture]] |
| `iconEditorHistory.ts` / `particleEditorHistory.ts` | In-memory undo | [[architecture]] |
| `particleConfig.ts` | Legacy re-export — prefer `domain/particleConfig` | [[architecture]] |

## Domain contracts

`src/domain/operations.ts`, `massFx.ts` (style, defaults from `massFxDefaults.json`, undo history), `settings.ts`, `packInstaller.ts`, `packSprites.ts`, `packMetadataValidation.ts`, `particleConfig.ts`, `gdParticleEffects.ts`.

## Events

| Event | Listeners |
| --- | --- |
| `operation-progress` | Batch overlay in App |
| `pack-install-progress` | Pack Installer |
| `android-update-download-progress` | Android updater |
