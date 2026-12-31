# Tools catalog

Nav IDs from `src/config/toolNavigation.ts`. Panels under `src/components/tools/`. Architecture & system details: [[architecture]].

| Tool id | Panel | Run path | Architecture section |
| --- | --- | --- | --- |
| `iconEditor` | `IconEditorToolPanel.tsx` | Dedicated (`tauriIconEditor`, glow via `tauriIconGlow`, Icon FX via `tauriIconFx`, its patterns via `tauriCustomPatterns`) | [[architecture]] |
| `glowMaker` | `GlowMakerToolPanel.tsx` | Preview dedicated; **Run** → `glowMaker` | [[architecture]] |
| `geodeButtons` | `GeodeButtonsToolPanel.tsx` | Displayed as **Geode Sprites**. Preview dedicated; **Run** → `geodeButtons` | [[architecture]] |
| `menuRecolor` | `MenuRecolorToolPanel.tsx` | On open, applies the cached default menu sheets and standalone PNGs the same way Geode Sprites applies its default game folder; grid + graphics/sheet filters; Color Mixer in the right rail; **Run** → `menuRecolor` | [[architecture]] |
| `particleEditor` | `ParticleEditorToolPanel.tsx` | Dedicated (`tauriParticleEditor`) | [[architecture]] |
| `splitter` | `SplitterToolPanel.tsx` | Batch `splitter` | [[architecture]] |
| `merger` | `MergerToolPanel.tsx` | Batch `merger` | [[architecture]] |
| `porter` | `PorterToolPanel.tsx` | Batch **`porterSplitter`** | [[architecture]] |
| `upscaler` | `UpscalerToolPanel.tsx` | Batch `upscaler` (desktop-only) | [[architecture]] |
| `randomizer` | `RandomizerToolPanel.tsx` | Batch `randomizer` | [[architecture]] |
| `massFx` | `MassFxToolPanel.tsx` | Photoshop-style layer effects on every icon sheet of a pack, for the sprite types that are switched on. Preview and the user's own patterns dedicated (`tauriMassFx`, `tauriCustomPatterns`); **Run** → `massFx` | [[architecture]] |
| `convertToNewVersion` | `ConvertToNewVersionToolPanel.tsx` | Displayed as **Converter**. Batch `convertToNewVersion` (desktop-only) | [[architecture]] |
| `texturePackInstaller` | `TexturePackInstallerToolPanel.tsx` | Dedicated + `pack-install-progress` | [[architecture]] |

Engine without a panel: **Menu Maker** (`src-tauri/src/core/menu_maker/`, `tauriMenuMaker.ts`, desktop only). It has no nav id yet; when its panel is added, give it one and add it to `DESKTOP_ONLY_TOOLS`. See [[architecture]] section 11.

Non-tool surfaces: `home`, `settings`, `about`. `about` is the About page (Android: Settings → About; PC: Home → About). The copyright dialog is separate (Home → copyright). Shell wiring: [[architecture]].
