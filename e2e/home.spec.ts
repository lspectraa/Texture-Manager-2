/**
 * The cards of the home screen in a real browser: every tool is inside its card, and below the
 * name and the description, in each window size, language and theme. 1024 x 640 is the smallest
 * window the app has (`tauri.conf.json`).
 */
import { expect, test, type Page } from "@playwright/test";
import { installMock, mockData } from "../scripts/perf/ui-mock.mjs";

type Engine = { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };

const SIZES = [
  [1024, 640],
  [1100, 720],
  [1280, 720],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
] as const;
/** The ring around the chosen tool is 2 pixels wide. */
const ROOM = 4;

async function openHome(page: Page, settings: { theme: string; language: string }): Promise<void> {
  await page.addInitScript(installMock, mockData());
  await page.addInitScript((own) => {
    const engine = (window as unknown as { __TAURI_INTERNALS__: Engine }).__TAURI_INTERNALS__;
    const invoke = engine.invoke.bind(engine);
    engine.invoke = async (command, args) => {
      const answer = await invoke(command, args);
      return command === "get_app_settings" ? { ...(answer as object), ...own } : answer;
    };
  }, settings);
  await page.goto("/");
  await expect(page.locator(".tm-chamber-wrap.packs .tm-tcard")).toHaveCount(6);
}

// German has the longest texts and a notice about the translation above them.
for (const [language, theme] of [
  ["en", "dark"],
  ["en", "light"],
  ["de", "dark"],
  ["de", "light"],
]) {
  test(`every tool is inside its card, below the texts (${language}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 720 });
    await openHome(page, { language, theme });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      for (const slot of ["design", "sheets", "packs"]) {
        const room = (): Promise<{ above: number; below: number }> =>
          page.locator(`.tm-chamber-wrap.${slot}`).evaluate((card) => {
            const tools = [...card.querySelectorAll(".tm-tcard")].map((tool) => tool.getBoundingClientRect());
            const text = card.querySelector(".tm-ch-lead-desc") as Element;
            return {
              above: Math.min(...tools.map(({ top }) => top)) - text.getBoundingClientRect().bottom,
              below: card.getBoundingClientRect().bottom - Math.max(...tools.map(({ bottom }) => bottom)),
            };
          });
        const where = `${slot} at ${width}x${height}`;
        await expect.poll(async () => (await room()).below, { message: where }).toBeGreaterThanOrEqual(ROOM);
        expect((await room()).above, where).toBeGreaterThanOrEqual(ROOM);
      }
    }
  });
}

test("the picture in the Pack tools card stands beside its texts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await openHome(page, { language: "en", theme: "dark" });
  await page.locator(".tm-tcard", { hasText: "Mass FX" }).hover();
  const covered = await page.locator(".tm-chamber-wrap.packs").evaluate((card) => {
    const emblem = card.querySelector(".tm-ch-orn svg") as Element;
    const { left, width } = emblem.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(card.querySelector(".tm-ch-lead-desc") as Element);
    // The left part of the picture is faded out: see `.tm-ch-orn svg` in path-shell.css.
    return range.getBoundingClientRect().right - (left + width * 0.42);
  });
  expect(covered).toBeLessThanOrEqual(0);
});
