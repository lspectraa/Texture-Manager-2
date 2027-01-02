# Invoke surface

Frontend wrappers: `src/services/`. Commands: `src-tauri/src/lib.rs`. Architecture: [[architecture]].

## Batch path

`tauriOperations.ts` → `get_phase_defaults` / `run_operation` / `cancel_operation` (see [[architecture]] section 3).

Used by: Splitter, Merger, Porter (`porterSplitter`), Randomizer, Convert, Upscaler, Glow Maker (run), Geode Buttons (run), Menu Recolor (run), Mass FX (run).

When the output folder is in a library pack, `run_operation` saves the pack first, as `packBackupModes` and `backupBeforePackChanges` in the settings say ([[architecture]]).

## Dedicated paths

| Service | Role | Architecture Reference |
| --- | --- | --- |
| `tauriSettings.ts` | Settings, GD dir, backgrounds, sprite index, `open_path_in_os` | [[architecture]] |
| `tauriPackInstaller.ts` | Discover/install, library (list, export zip, duplicate, delete), applied order, pack ops, restore previous version | [[architecture]] |
| `tauriPackSprites.ts` | Sprite browser of a library pack: `browse_pack_sprites`, `pack_sprite_thumbs`, `save_pack_sprite` (one sprite to the PNG the user picked), `close_pack_browser`, `refresh_pack_browser` (the listing when a file changed since the last one, otherwise `null`). The pack is only read | [[architecture]] |
| `tauriImageEditors.ts` | "Open in…" of the sprite browser, desktop only, commands in `src-tauri/src/image_editor_commands.rs`: `list_image_editors` (found ones and the picked one, id and name only), `open_pack_image` (pack, sprite, editor id; `default` is the system's app), `choose_image_editor` (native dialog, saved as `imageEditorApp`) | [[architecture]] |
| `tauriLibraryPacks.ts` | `library_pack_of_folder`: the library pack a folder is or lies in, which is what `run_operation` backs up | [[architecture]] |
| `tauriIconEditor.ts` | Icon sheet edit | [[architecture]] |
| `tauriIconGlow.ts` / `tauriGlowMaker.ts` | Glow previews | [[architecture]] |
| `tauriGeodeButtons.ts` | Template index/preview + `get_game_files_layout` | [[architecture]] |
| `tauriMenuRecolor.ts` | `menu_recolor_default_input_cmd` (cached menu sheets and standalone PNGs; reuses that cache on open, including when Geometry Dash is not detected), discover, thumbs. Run uses `run_operation` | [[architecture]] |
| `tauriMassFx.ts` | `mass_fx_preview_cmd`: the first icon of every type in the pack before and after the style, drawn by the code a run uses. `includeBefore: false` leaves the pictures before the style out (`before` is then empty); the tool asks for them only in a view that shows them. Read-only. Run uses `run_operation` | [[architecture]] |
| `tauriIconFx.ts` | `icon_fx_draw_cmd`: the sprites of the icon open in the Icon Editor with a Mass FX style applied. Gets the sprites as PNG data once and answers with a `token` for them; later requests send only the token, and `result: null` asks for the sprites again. Returns PNG data with each picture's empty edges (`trim`); opens no file of the icon and writes none | [[architecture]] |
| `tauriCustomPatterns.ts` | The user's own patterns for Mass FX and Icon FX: `custom_patterns_list_cmd` (with a small picture of each), `custom_pattern_add_cmd` (copies the picked picture into `{game-files}/custom-patterns`), `custom_pattern_remove_cmd` | [[architecture]] |
| `tauriMenuMaker.ts` | Menu Maker (desktop only, except the saved styles), commands in `src-tauri/src/menu_maker_commands.rs`. Built-in data: `menu_maker_catalog`, `_geode_kinds`, `_symbol_library`, `_preset_data`, `_preset_symbols`, `_symbol_svgs`, `_symbol_license`, `_fonts`. Projects and presets: `_new_project`, `_list_projects`, `_load_project`, `_save_project`, `_delete_project`, `_apply_preset`, `_reset_symbols`. Buttons: `_resolve` (every setting with the layer it comes from), `_preview` (PNG data drawn by the code a run uses), `_original_sprites` (a button's art in the source, for before and after; at most 96 a call, an empty list lets go of the kept sheets). Library: `_library_list`, `_library_import`, `_library_update`, `_library_remove`, `_library_preview`. Menu FX styles: `_styles_list`, `_style_save`, `_style_delete`, `_style_export`, `_style_import`, `_style_to_stack`. Mass FX, Icon FX and Font Maker use all of these but the last, and those five also work on Android. Sources and run: `_describe_source`, `_discover_geode`, `_generate` (one run at a time, `menu-maker-progress`), `_cancel`, `_credits_preview` (what `CREDITS.txt` and the notes of a run would say; writes nothing). Every wrapper answers `{ ok, value }` or `{ ok: false, unavailable, error }` | [[architecture]] section 11 |
| `tauriFontMaker.ts` | Font Maker (desktop only), commands in `src-tauri/src/font_maker_commands.rs`: `font_maker_info` (installed fonts, slots, presets, limits), `_new_session`, `_slot_entry`, `_preview` (a Sample or Atlas picture drawn by the code a run uses, for a named place of the screen), `_recent_configs`, `_forget_recent`, `_open_config`, `_save_config` (replaces a file only with `replace`), `_generate` (one run at a time, `font-maker-progress`), `_cancel`. Also the file and folder dialogs of the tool. Its saved styles are the Menu FX styles of `tauriMenuMaker.ts`. Every wrapper answers `{ ok, value }` or `{ ok: false, unavailable, error }` | [[architecture]] section 12, [[font-maker]] |
| `tauriAudio.ts` | Audio, commands in `src-tauri/src/audio_commands.rs`: `audio_scan_pack` (the sounds of a pack and the audio files the game ignores), `audio_measure_file` (loudness of one of them), `audio_analyze` (a sound before and after its edits and its gain), `audio_waveform` (the peaks of a range, for a number of columns), `audio_pcm` (samples of a range as raw bytes, for the preview), `audio_write` (all changes or none, one at a time, `audio-progress`), `audio_cancel_write`, `audio_release` (forgets the decoded sounds). Only `audio_write` writes. Also the file dialog and the files dropped on the window. A wrapper throws an `Error` with the engine's sentence | [[architecture]] section 13, [[audio]] |
| `tauriShowcase.ts` | Showcase (desktop only), commands in `src-tauri/src/showcase_commands.rs`: `showcase_begin` (the number of the next scan, which gives up the one before), `_scan` (takes that number; reads a pack, compares it with the installed game and keeps its art; sends `showcase-progress`; answers with the counts, the name and author, whether there was a game to compare with, and the files that could not be read), `_preview` (a PNG data URL drawn by the code an export uses, and the sizes the picture can be exported in), `_export` (PNG or JPG to the picked file, refused inside the pack), `_open_folder` (the folder of the last export, without a path), `_cancel` (stops a scan), `_close` (lets the art go). One pack is open at a time. Every wrapper answers `{ ok, value }` or `{ ok: false, error }` | [[architecture]] section 14 |
| `tauriParticleEditor.ts` | Particle open/save/texture/preview | [[architecture]] |
| `tauriPicker.ts` | Android SAF / desktop dialogs | [[architecture]] |
| `tauriMobileFs.ts` | Import, allocate output, zip export | [[architecture]] |
| `tauriAndroidStorage.ts` | All-files / Geode probe | [[architecture]] |
| `tauriUpdater.ts` | Desktop plugin / Android APK | [[architecture]] |
| `appBackgroundImages.ts` | Background PNG data URLs | [[architecture]] |
| `iconEditorHistory.ts` / `particleEditorHistory.ts` | In-memory undo | [[architecture]] |
| `particleConfig.ts` | Legacy re-export — prefer `domain/particleConfig` | [[architecture]] |

## Domain contracts

`src/domain/operations.ts`, `massFx.ts` (style, defaults from `massFxDefaults.json`, undo history), `menuMaker.ts` (catalog, symbols, presets, layer settings, Menu FX stacks, project, resolved button, library, preview, generate; written by hand from the Rust types), `fontMaker.ts` (session, fonts, presets, preview, config files, generate, undo history; written by hand from the Rust types), `audio.ts` (sounds from `audioSlots.json`, which the engine reads too, changes with undo, write request; written by hand from the Rust types), `showcase.ts` (options, summary of a pack, preview, export; written by hand from the Rust types, and `showcase.test.ts` compares the choices with them), `settings.ts`, `packInstaller.ts`, `packSprites.ts`, `packMetadataValidation.ts`, `particleConfig.ts`, `gdParticleEffects.ts`.

## Events

| Event | Listeners |
| --- | --- |
| `operation-progress` | Batch overlay in App |
| `pack-install-progress` | Pack Installer |
| `android-update-download-progress` | Android updater |
| `menu-maker-progress` | Menu Maker's Generate window (`generateMenuMakerPack` in `tauriMenuMaker.ts` listens for the length of one run) |
| `font-maker-progress` | Font Maker's Generate window (`generateFontMakerFonts` in `tauriFontMaker.ts` listens for the length of one run) |
| `audio-progress` | Audio's write window (`writeAudio` in `tauriAudio.ts` listens for the length of one write) |
| `showcase-progress` | The Pack section of Showcase (`scanShowcasePack` in `tauriShowcase.ts` listens for the length of one scan) |
