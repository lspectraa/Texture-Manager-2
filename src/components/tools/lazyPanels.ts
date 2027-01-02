import { lazyPanel } from "../../utils/lazyPanel";

/**
 * Tool panels that are not on the first screen and are large enough to matter for the start of
 * the app. Each one is a separate file; see `preloadToolPanels`.
 */
export const AudioToolPanel = lazyPanel(() =>
  import("./AudioToolPanel").then((module) => module.AudioToolPanel),
);
export const FontMakerToolPanel = lazyPanel(() =>
  import("./FontMakerToolPanel").then((module) => module.FontMakerToolPanel),
);
export const GeodeButtonsToolPanel = lazyPanel(() =>
  import("./GeodeButtonsToolPanel").then((module) => module.GeodeButtonsToolPanel),
);
export const GlowMakerToolPanel = lazyPanel(() =>
  import("./GlowMakerToolPanel").then((module) => module.GlowMakerToolPanel),
);
export const IconEditorToolPanel = lazyPanel(() =>
  import("./IconEditorToolPanel").then((module) => module.IconEditorToolPanel),
);
export const MassFxToolPanel = lazyPanel(() =>
  import("./MassFxToolPanel").then((module) => module.MassFxToolPanel),
);
export const MenuMakerToolPanel = lazyPanel(() =>
  import("./MenuMakerToolPanel").then((module) => module.MenuMakerToolPanel),
);
export const MenuRecolorToolPanel = lazyPanel(() =>
  import("./MenuRecolorToolPanel").then((module) => module.MenuRecolorToolPanel),
);
export const PackInstallerMetadataSidebar = lazyPanel(() =>
  import("./PackInstallerMetadataSidebar").then((module) => module.PackInstallerMetadataSidebar),
);
export const ParticleEditorToolPanel = lazyPanel(() =>
  import("./ParticleEditorToolPanel").then((module) => module.ParticleEditorToolPanel),
);
export const SettingsToolPanel = lazyPanel(() =>
  import("./SettingsToolPanel").then((module) => module.SettingsToolPanel),
);
export const ShowcaseToolPanel = lazyPanel(() =>
  import("./ShowcaseToolPanel").then((module) => module.ShowcaseToolPanel),
);
export const TexturePackInstallerToolPanel = lazyPanel(() =>
  import("./TexturePackInstallerToolPanel").then((module) => module.TexturePackInstallerToolPanel),
);

const LAZY_PANELS = [
  SettingsToolPanel,
  TexturePackInstallerToolPanel,
  PackInstallerMetadataSidebar,
  IconEditorToolPanel,
  MenuRecolorToolPanel,
  ParticleEditorToolPanel,
  GeodeButtonsToolPanel,
  GlowMakerToolPanel,
  MassFxToolPanel,
  AudioToolPanel,
  MenuMakerToolPanel,
  FontMakerToolPanel,
  ShowcaseToolPanel,
];

/** Wait after the first screen before the panels are read, so they do not compete with it. */
const PRELOAD_DELAY_MS = 400;
/** WebKit has no `requestIdleCallback`; a pause between files keeps the first screen smooth. */
const PRELOAD_PAUSE_MS = 30;

/** Reads the panels one by one while the first screen is open. Returns a function that stops it. */
export function preloadToolPanels(): () => void {
  let stopped = false;
  let timer = 0;
  const preloadFrom = (index: number, delayMs: number) => {
    if (stopped || index >= LAZY_PANELS.length) {
      return;
    }
    timer = window.setTimeout(() => {
      void LAZY_PANELS[index].preload().then(() => preloadFrom(index + 1, PRELOAD_PAUSE_MS));
    }, delayMs);
  };
  preloadFrom(0, PRELOAD_DELAY_MS);
  return () => {
    stopped = true;
    window.clearTimeout(timer);
  };
}
