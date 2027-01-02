/**
 * Pictures of the Font Maker screen, for reviews and release notes. Not a test of anything:
 * it runs only when TM2_FONT_MAKER_SHOTS names the folder to write into.
 *
 *   TM2_FONT_MAKER_SHOTS=/some/folder npx playwright test e2e/font-maker.screenshots.spec.ts
 *
 * Everything on the pictures comes from the stand-in engine (see `fontMaker.ts`): the letters are
 * drawn by the browser with fonts that are free to share, and no art of the game is read or shown.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, type Page } from "@playwright/test";
import { bar, dialog, drawn, fontPane, fxRow, openFontMaker, slotChip, viewTab } from "./fontMaker";

const OUT = process.env.TM2_FONT_MAKER_SHOTS ?? "";

test.describe("Font Maker screenshots", () => {
  test.skip(OUT === "", "set TM2_FONT_MAKER_SHOTS to a folder to take the pictures");
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  test.setTimeout(120_000);

  test.beforeAll(() => {
    mkdirSync(OUT, { recursive: true });
  });

  /** The pointer off the buttons, the pictures drawn, then the picture. */
  const shot = async (page: Page, name: string): Promise<void> => {
    const size = page.viewportSize() ?? { width: 1440, height: 900 };
    await page.mouse.move(Math.round(size.width / 2), size.height - 122);
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
  };

  test("the three fonts of a session, as sample and as atlas", async ({ page }) => {
    await openFontMaker(page);
    await shot(page, "01-bigfont-sample-1440x900");

    await viewTab(page, "atlas").click();
    await drawn(page);
    await shot(page, "02-bigfont-atlas-1440x900");

    await viewTab(page, "sample").click();
    await slotChip(page, "goldFont").locator("button").first().click();
    await drawn(page);
    await fxRow(page, "gradientOverlay").locator(".tm-fx-row-name").first().click();
    await shot(page, "03-goldfont-sample-effects-1440x900");

    await slotChip(page, "chatFont").locator("button").first().click();
    await viewTab(page, "atlas").click();
    await drawn(page);
    await shot(page, "04-chatfont-atlas-1440x900");
  });

  test("the windows of a session", async ({ page }) => {
    await openFontMaker(page);
    await fontPane(page).locator('[data-font-action="choose"]').click();
    await shot(page, "05-choose-font-1440x900");
    await page.keyboard.press("Escape");

    await page.locator('[data-strip="add"]').click();
    await shot(page, "06-add-font-slot-1440x900");
    await dialog(page, "font-maker-add-slot").locator('[data-slot="gjFont05"]').click();
    await dialog(page, "font-maker-add-slot").locator('[data-add-slot="add"]').click();
    await drawn(page);
    await shot(page, "07-level-font-added-1440x900");

    await bar(page, "save-as").click();
    await shot(page, "08-save-as-1440x900");
    await page.keyboard.press("Escape");

    await bar(page, "generate").click();
    await shot(page, "09-generate-confirm-1440x900");
    await dialog(page, "font-maker-generate").locator('[data-generate="start"]').click();
    await dialog(page, "font-maker-generate").locator('[data-generate="report"]').waitFor();
    await shot(page, "10-generate-done-1440x900");
    await dialog(page, "font-maker-generate").locator('[data-generate="done"]').click();

    await bar(page, "new").click();
    await shot(page, "11-unsaved-changes-1440x900");
    await dialog(page, "font-maker-unsaved").locator('[data-unsaved="discard"]').click();

    await bar(page, "open").click();
    await shot(page, "12-open-config-1440x900");
    await dialog(page, "font-maker-open").getByRole("button", { name: "Choose File…" }).click();
    await dialog(page, "font-maker-missing").waitFor();
    await shot(page, "13-missing-font-1440x900");
    await dialog(page, "font-maker-missing").locator('[data-missing="later"]').click();
    await shot(page, "14-font-not-installed-1440x900");
  });

  test("the saved styles Font Maker shares with Mass FX, Icon FX and Menu Maker", async ({ page }) => {
    // The styles are Menu Maker's commands, so its stand-in engine answers them.
    await openFontMaker(page, { savedStyles: true });
    await slotChip(page, "goldFont").locator("button").first().click();
    await drawn(page);
    await page.locator('[data-effects="styles"]').click();
    const styles = dialog(page, "styles");
    await styles.locator("[data-style]").first().waitFor();
    await styles.getByPlaceholder("Style name").fill("Gold letters");
    await page.keyboard.press("Enter");
    await styles.locator("[data-style]", { hasText: "Gold letters" }).waitFor();
    await shot(page, "15-saved-styles-1440x900");
  });
});
