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
| `convertToNewVersion` | `ConvertToNewVersionToolPanel.tsx` | Displayed as **Converter**. Batch `convertToNewVersion` (desktop-only) | [[architecture]] |
| `texturePackInstaller` | `TexturePackInstallerToolPanel.tsx` | Dedicated + `pack-install-progress` | [[architecture]] |

Non-tool surfaces: `home`, `settings`, `about`. `about` is the About page (Android: Settings → About; PC: Home → About). The copyright dialog is separate (Home → copyright). Shell wiring: [[architecture]].
