/**
 * Helpers for the Menu Maker specs.
 *
 * The specs run against the development build in a plain browser, where there is no engine.
 * `?menuMakerMock` switches on the stand-in engine of `src/dev/menuMakerMock` (development
 * builds only): the app's real catalog and symbols, a sample library and a sample project, and
 * pictures drawn in code. It holds its state in memory, so every page load starts the same.
 */
import { expect, type Locator, type Page } from "@playwright/test";

export const SAMPLE_PROJECT = "sample-aqua";
const LAST_PROJECT_KEY = "texture-manager:menu-maker:last-project:v1";

type OpenOptions = {
  /** The project to come back to, as if it was open the last time. `null`: the start screen. */
  project?: string | null;
};

/** Opens the app with the stand-in engine, passes the welcome steps and goes to Menu Maker. */
export async function openMenuMaker(page: Page, { project = SAMPLE_PROJECT }: OpenOptions = {}): Promise<void> {
  if (project) {
    await page.addInitScript(([key, id]) => window.localStorage.setItem(key, id), [LAST_PROJECT_KEY, project]);
  }
  await page.goto("/?menuMakerMock=1");
  // A browser keeps no settings, so the welcome steps show on every load.
  const dock = page.locator('[data-tool-id="menuMaker"]');
  for (let step = 0; step < 6 && !(await dock.isVisible()); step += 1) {
    const next = page.getByRole("button", { name: /^(Next|Finish)$/ }).last();
    if (await next.isVisible()) {
      await next.click();
    }
    await page.waitForTimeout(250);
  }
  await dock.click();
  await expect(page.getByTestId("menu-maker")).toHaveAttribute("data-status", "ready");
  if (project) {
    await expect(tile(page, "GJ_playBtn_001.png")).toBeVisible();
  }
}

export const menuMaker = (page: Page): Locator => page.getByTestId("menu-maker");
export const scopeRow = (page: Page, key: string): Locator => page.locator(`.tm-mm-tree [data-scope="${key}"]`);
export const tile = (page: Page, name: string): Locator => page.locator(`.tm-mm-tile[data-button="${name}"]`);
export const inspector = (page: Page): Locator => page.locator(".tm-mm-inspector");
export const inspectorTab = (page: Page, name: string): Locator =>
  page.locator(".tm-mm-tabs").getByRole("tab", { name: new RegExp(`^${name}`) });
export const setting = (page: Page, path: string): Locator => inspector(page).locator(`[data-setting="${path}"]`);
export const fxRow = (page: Page, slot: string): Locator => inspector(page).locator(`[data-fx-slot="${slot}"]`);
export const dialog = (page: Page, name: string): Locator => page.locator(`[data-menu-maker-dialog="${name}"]`);
export const bar = (page: Page): Locator => page.locator(".tm-mm-bar");

/** Waits until every button on the page of the grid has its picture. */
export async function previewsDrawn(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const tiles = [...document.querySelectorAll(".tm-mm-tile-art")];
          return tiles.length > 0 && tiles.every((art) => art.querySelector("img") !== null);
        }),
      { timeout: 15_000 },
    )
    .toBe(true);
}
