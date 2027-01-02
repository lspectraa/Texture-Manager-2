/**
 * Helpers for the Font Maker specs.
 *
 * The specs run against the development build in a plain browser, where there is no engine.
 * `?fontMakerMock` switches on the stand-in engine of `src/dev/fontMakerMock` (development
 * builds only): the engine's slots, presets and messages, a made-up list of installed fonts that
 * are free to share, and letters drawn by the browser. It holds its state in memory, so every
 * page load starts the same.
 */
import { expect, type Locator, type Page } from "@playwright/test";

type OpenOptions = {
  /** The language to choose in the welcome steps, by the name it has there ("Deutsch"). */
  language?: string;
  /**
   * Switches on Menu Maker's stand-in engine too. The saved styles are its commands, for every
   * tool that shows them, so a browser has a library of styles only with it.
   */
  savedStyles?: boolean;
};

/** Opens the app with the stand-in engine and passes the welcome steps. Ends on the home screen. */
export async function openApp(page: Page, { language, savedStyles }: OpenOptions = {}): Promise<void> {
  await page.goto(savedStyles ? "/?fontMakerMock=1&menuMakerMock=1" : "/?fontMakerMock=1");
  // A browser keeps no settings, so the welcome steps show on every load.
  const dock = toolButton(page, "fontMaker");
  if (language) {
    await page.locator(".tm-onboarding-language-card", { hasText: language }).first().click();
  }
  for (let step = 0; step < 6 && !(await dock.isVisible()); step += 1) {
    const next = page.locator(".tm-onboarding-nav-btn--primary");
    if (await next.isVisible()) {
      await next.click();
    }
    await page.waitForTimeout(250);
  }
  await expect(dock).toBeVisible();
}

/** Opens the app and goes to Font Maker. Ends with a new session drawn on the stage. */
export async function openFontMaker(page: Page, options: OpenOptions = {}): Promise<void> {
  await openApp(page, options);
  await toolButton(page, "fontMaker").click();
  await expect(fontMaker(page)).toHaveAttribute("data-status", "ready");
  await drawn(page);
}

/** A tool's button in the dock. */
export const toolButton = (page: Page, id: string): Locator => page.locator(`[data-tool-id="${id}"]`);
export const fontMaker = (page: Page): Locator => page.getByTestId("font-maker");
/** A button of the toolbar: `new`, `open`, `save`, `save-as`, `generate`. */
export const bar = (page: Page, name: string): Locator => fontMaker(page).locator(`[data-bar="${name}"]`);
/** A font of the session in the strip over the stage. */
export const slotChip = (page: Page, slot: string): Locator =>
  fontMaker(page).locator(`.tm-fm-chips [data-slot="${slot}"]`);
/** The Sample or the Atlas tab. */
export const viewTab = (page: Page, view: "sample" | "atlas"): Locator =>
  fontMaker(page).locator(`[role="tab"][data-view="${view}"]`);
export const stage = (page: Page): Locator => fontMaker(page).locator("[data-stage]");
export const fontPane = (page: Page): Locator => fontMaker(page).locator("[data-font-pane]");
export const effectsPane = (page: Page): Locator => fontMaker(page).locator("[data-effects-of]");
export const fxRow = (page: Page, kind: string): Locator => effectsPane(page).locator(`[data-fx-row="${kind}"]`);
/** A window of Font Maker, by its name: `font-maker-open`, `font-maker-generate`, and so on. */
export const dialog = (page: Page, name: string): Locator => page.locator(`[data-menu-maker-dialog="${name}"]`);
/** The config file and its state in the tool's header. */
export const configPill = (page: Page): Locator => page.locator(".tm-fm-config");

/** Waits until the stage shows the picture of what is chosen now. */
export async function drawn(page: Page): Promise<void> {
  await expect(stage(page).locator("img").first()).toBeVisible();
  await expect(fontMaker(page).locator(".tm-fm-stage.is-busy, .tm-fm-atlas.is-busy")).toHaveCount(0);
}
