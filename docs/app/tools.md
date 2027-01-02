# Tools catalog

Nav IDs from `src/config/toolNavigation.ts`. Panels under `src/components/tools/`. Architecture & system details: [[architecture]].

| Tool id | Panel | Run path | Architecture section |
| --- | --- | --- | --- |
| `iconEditor` | `IconEditorToolPanel.tsx` | Dedicated (`tauriIconEditor`, glow via `tauriIconGlow`, Icon FX via `tauriIconFx`, its patterns via `tauriCustomPatterns`, its saved styles via `tauriMenuMaker`) | [[architecture]] |
| `glowMaker` | `GlowMakerToolPanel.tsx` | Preview dedicated; **Run** → `glowMaker` | [[architecture]] |
| `geodeButtons` | `GeodeButtonsToolPanel.tsx` | Displayed as **Geode Sprites**. Preview dedicated; **Run** → `geodeButtons` | [[architecture]] |
| `menuMaker` | `MenuMakerToolPanel.tsx` | Desktop only. One screen: scopes on the left, the buttons in the middle, the settings of the chosen scope on the right. Dedicated (`tauriMenuMaker`); **Generate** → `menu_maker_generate` + `menu-maker-progress` | [[architecture]] section 11 |
| `fontMaker` | `FontMakerToolPanel.tsx` | Desktop only. Geometry Dash font files (`.fnt` + page at SD, HD, UHD) from a font installed on the computer, with Mass FX effects. One session holds `bigFont`, `goldFont`, `chatFont` and the level fonts the user adds; it is saved as a `.tm2font` config. Dedicated (`tauriFontMaker`), saved styles shared with Mass FX, Icon FX and Menu Maker (`tauriMenuMaker`); **Generate Fonts** → `font_maker_generate` + `font-maker-progress` | [[architecture]] section 12, [[font-maker]] |
| `menuRecolor` | `MenuRecolorToolPanel.tsx` | On open, applies the cached default menu sheets and standalone PNGs the same way Geode Sprites applies its default game folder; grid + graphics/sheet filters; Color Mixer in the right rail; **Run** → `menuRecolor` | [[architecture]] |
| `particleEditor` | `ParticleEditorToolPanel.tsx` | Dedicated (`tauriParticleEditor`) | [[architecture]] |
| `splitter` | `SplitterToolPanel.tsx` | Batch `splitter` | [[architecture]] |
| `merger` | `MergerToolPanel.tsx` | Batch `merger` | [[architecture]] |
| `porter` | `PorterToolPanel.tsx` | Batch **`porterSplitter`** | [[architecture]] |
| `upscaler` | `UpscalerToolPanel.tsx` | Batch `upscaler` (desktop-only) | [[architecture]] |
| `randomizer` | `RandomizerToolPanel.tsx` | Batch `randomizer` | [[architecture]] |
| `massFx` | `MassFxToolPanel.tsx` | Photoshop-style layer effects on every icon sheet of a pack, for the sprite types that are switched on. Preview and the user's own patterns dedicated (`tauriMassFx`, `tauriCustomPatterns`), saved styles shared with Icon FX, Menu Maker and Font Maker (`tauriMenuMaker`); **Run** → `massFx` | [[architecture]] |
| `audio` | `AudioToolPanel.tsx` | Replaces the music and the sounds of the game in a pack, on desktop and Android. The sounds on the left, the editor of the selected one on the right: waveform, selection, trim, cut, fades, volume, silence, loudness, original and result. Dedicated (`tauriAudio`); **Write to pack…** → `audio_write` + `audio-progress` | [[architecture]] section 13, [[audio]] |
| `convertToNewVersion` | `ConvertToNewVersionToolPanel.tsx` | Displayed as **Converter**. Batch `convertToNewVersion` (desktop-only) | [[architecture]] |
| `showcase` | `ShowcaseToolPanel.tsx` | Desktop only. One picture of what a pack changes, to publish with it: player icons by type, menu buttons and sprites, font samples, backgrounds and grounds. Four layouts (full sheet, 1280×720 thumbnail, square, tall), sections on and off, background, icon colors, title, watermark, live preview. Dedicated (`tauriShowcase`), with `showcase-progress` while a pack is read; **Export…** writes a PNG or JPG outside the pack | [[architecture]] section 14 |
| `texturePackInstaller` | `TexturePackInstallerToolPanel.tsx` | Dedicated + `pack-install-progress`. Library: right-click, the context-menu key, Shift+F10 or a long press on a pack opens its menu with **Send to tool**; the search finds packs by name, author or folder; **Browse sprites** saves a sprite as a PNG (`useSavePackSprite`), and its right-click menu has **Open in…** for an image editor (desktop only, `tauriImageEditors`) and **Save as PNG…** | [[architecture]] |

**Send to tool** opens a tool with the pack as input and output folder. `src/config/packTools.ts` lists the tools and the backup choice each one has; a new tool that takes a folder belongs in it (`packTools.test.ts` compares it with the navigation). Every page of such a tool shows `ToolPackBackupField` while its output folder is in a library pack: in Source & Output, for Geode Sprites beside the Run button, for Audio in the window that shows the changes before they are written. Showcase is in the list too, with the pack as its only folder: it writes no pack, so it has no output folder and no such field. Right-click menus use `src/components/ContextMenu.tsx`.

Non-tool surfaces: `home`, `settings`, `about`. `about` is the About page (Android: Settings → About; PC: Home → About). The copyright dialog is separate (Home → copyright). Shell wiring: [[architecture]].
