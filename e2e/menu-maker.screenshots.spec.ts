/**
 * Pictures of the Menu Maker screen, for reviews and release notes. Not a test of anything:
 * it runs only when TM2_MENU_MAKER_SHOTS names the folder to write into.
 *
 *   TM2_MENU_MAKER_SHOTS=/some/folder npx playwright test e2e/menu-maker.screenshots.spec.ts
 *
 * Everything on the pictures comes from the stand-in engine (see `menuMaker.ts`): templates and
 * "original" buttons are drawn in code, and no art of the game is read or shown.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, type Page } from "@playwright/test";
import {
  bar,
  dialog,
  fxRow,
  inspector,
  inspectorTab,
  openApp,
  openMenuMaker,
  previewsDrawn,
  scopeRow,
  setting,
  tile,
  toolButton,
} from "./menuMaker";

const OUT = process.env.TM2_MENU_MAKER_SHOTS ?? "";

test.describe("Menu Maker screenshots", () => {
  test.skip(OUT === "", "set TM2_MENU_MAKER_SHOTS to a folder to take the pictures");
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  test.setTimeout(120_000);

  test.beforeAll(() => {
    mkdirSync(OUT, { recursive: true });
  });

  /** The pointer off the buttons, the pictures drawn, then the picture. */
  const shot = async (page: Page, name: string): Promise<void> => {
    const size = page.viewportSize() ?? { width: 1440, height: 900 };
    await page.mouse.move(Math.round(size.width / 2), size.height - 122);
    const dialogs = await page.locator("[data-menu-maker-dialog]").count();
    if (dialogs === 0 && (await page.locator(".tm-mm-tile").count()) > 0) {
      await previewsDrawn(page);
    }
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
  };

  const pickButton = async (page: Page, family: string, name: string): Promise<void> => {
    await scopeRow(page, `family:${family}`).click();
    await tile(page, name).click();
  };

  test("the main screen and its scopes", async ({ page }) => {
    await openMenuMaker(page);
    await shot(page, "01-main-global-1440x900");

    await page.getByRole("button", { name: "Show the kinds of Round" }).click();
    await scopeRow(page, "family:round").click();
    await shot(page, "02-family-scope");
    await scopeRow(page, "kind:round.symbol").click();
    await shot(page, "03-kind-scope");
    await scopeRow(page, "group:group-1").click();
    await shot(page, "04-group-scope");
  });

  test("one button with its own settings", async ({ page }) => {
    await openMenuMaker(page);
    await pickButton(page, "main", "GJ_playBtn_001.png");
    await inspectorTab(page, "Symbol").click();
    await shot(page, "05-button-overrides-symbol-tab");
    await inspectorTab(page, "Template").click();
    await shot(page, "06-button-provenance-template-tab");

    // Several buttons at once: what differs between them says "mixed".
    await tile(page, "GJ_garageBtn_001.png").click({ modifiers: ["Control"] });
    await tile(page, "GJ_creatorBtn_001.png").click({ modifiers: ["Control"] });
    await inspectorTab(page, "Symbol").click();
    await shot(page, "07-several-buttons-mixed");
  });

  test("Menu FX for the template and for the symbol", async ({ page }) => {
    await openMenuMaker(page);
    await pickButton(page, "main", "GJ_playBtn_001.png");
    await inspectorTab(page, "Menu FX").click();
    await shot(page, "08-menu-fx-template-stack");
    await fxRow(page, "stroke").locator(".tm-fx-row-name").click();
    await shot(page, "09-menu-fx-template-effect-open");

    await inspector(page).getByRole("radio", { name: /^Symbol/ }).click();
    await shot(page, "10-menu-fx-symbol-stack");
    await fxRow(page, "dropShadow").locator(".tm-fx-row-name").click();
    await shot(page, "11-menu-fx-symbol-effect-open");

    await inspector(page).getByRole("button", { name: /Saved Styles/ }).click();
    await dialog(page, "styles").waitFor();
    await shot(page, "12-saved-styles-library");
  });

  test("the symbol picker", async ({ page }) => {
    await openMenuMaker(page);
    await pickButton(page, "main", "GJ_playBtn_001.png");
    await inspectorTab(page, "Symbol").click();
    await setting(page, "symbol.ref").getByRole("button", { name: /^Choose/ }).click();
    const picker = dialog(page, "symbols");
    await picker.locator("[data-symbol]").first().waitFor();
    await shot(page, "13-symbol-picker");

    await picker.locator('[data-set="tabler"]').click();
    await picker.getByPlaceholder("Search symbols").fill("star");
    await picker.locator("[data-symbol]").first().click();
    await shot(page, "14-symbol-picker-search-in-one-set");

    await picker.locator('[data-set="mine"]').click();
    await shot(page, "15-symbol-picker-my-symbols");
  });

  test("the template library", async ({ page }) => {
    await openMenuMaker(page);
    await bar(page).getByRole("button", { name: /^Library/ }).click();
    const library = dialog(page, "library");
    await library.locator("[data-asset]").first().waitFor();
    await shot(page, "16-template-library");
    await library.locator('[data-asset="tpl-aqua-circle"]').click();
    await shot(page, "17-template-library-edit-template");
    await library.locator('[data-asset="tpl-found-circle"]').click();
    await library.locator(".tm-mm-credit").scrollIntoViewIfNeeded();
    await shot(page, "18-template-library-who-made-it");

    await library.getByRole("button", { name: /^Add Pictures/ }).click();
    await shot(page, "19-template-library-import");
  });

  test("text on a button and the fonts", async ({ page }) => {
    await openMenuMaker(page);
    await pickButton(page, "main", "GJ_dailyBtn_001.png");
    await inspectorTab(page, "Text").click();
    await shot(page, "20-text-label-controls");
    await inspector(page).locator(".tm-mm-inspector-body").evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await shot(page, "21-text-label-outline-and-shadow");
    await setting(page, "label.font").getByRole("button", { name: /^Choose/ }).click();
    await dialog(page, "fonts").waitFor();
    await shot(page, "22-font-picker");
  });

  test("Geode mods as a source", async ({ page }) => {
    await openMenuMaker(page);
    await bar(page).getByRole("button", { name: /Game Menu/ }).click();
    const source = dialog(page, "source");
    await source.locator('[data-section="geode"] input[type="checkbox"]').check({ force: true });
    await source.getByText("geode.loader").waitFor();
    await shot(page, "23-geode-source-mode");
    await source.getByRole("button", { name: "Done" }).click();
    await scopeRow(page, "family:geode").click();
    await shot(page, "24-geode-buttons");
  });

  test("a run, its result and the credits", async ({ page }) => {
    await openMenuMaker(page);
    await bar(page).getByRole("button", { name: /^Credits/ }).click();
    const credits = dialog(page, "credits");
    await credits.getByText("CREDITS.txt").first().waitFor();
    await shot(page, "25-credits-this-pack");
    await credits.getByRole("tab", { name: "Symbol Sets" }).click();
    await shot(page, "26-credits-symbol-sets");
    await page.keyboard.press("Escape");

    await bar(page).getByRole("button", { name: /^Generate/ }).click();
    const run = dialog(page, "generate");
    await shot(page, "27-generate-options");
    await run.getByRole("button", { name: "Generate", exact: true }).click();
    await run.getByRole("progressbar").waitFor();
    await page.waitForTimeout(700);
    await shot(page, "28-generate-progress");
    await run.getByRole("button", { name: "Open Folder" }).waitFor({ timeout: 60_000 });
    await shot(page, "29-generate-result-with-warnings");
  });

  test("projects and the start screen", async ({ page }) => {
    await openMenuMaker(page, { project: null });
    await shot(page, "30-start-screen");
    await page.getByTestId("menu-maker").getByRole("button", { name: "Start a Project" }).click();
    const projects = dialog(page, "projects");
    await projects.getByPlaceholder("My menu").fill("Neon Menu");
    // The stand-in's folder dialog answers with a pack folder.
    await projects.getByRole("button", { name: /^Choose Folder/ }).click();
    await projects.getByText(/menu sheets found/).waitFor();
    await shot(page, "31-new-project");
    await projects.getByRole("tab", { name: "Open" }).click();
    await projects.locator("[data-project]").first().waitFor();
    await shot(page, "32-open-project");
    await projects.getByRole("tab", { name: "Presets" }).click();
    await shot(page, "33-presets");
  });

  /** Types a number into the field beside a slider of the inspector. */
  const typeNumber = async (page: Page, path: string, value: number): Promise<void> => {
    const field = setting(page, path).locator(".tm-sld-val input");
    await field.fill(String(value));
    await field.press("Enter");
  };

  /** Opens the color picker of a setting and types a hex into it. The picker stays open. */
  const typeHex = async (page: Page, path: string, hex: string): Promise<void> => {
    await setting(page, path).locator(".tm-cp-trigger").click();
    const field = page.locator(".tm-cp-hex-input");
    await field.fill(hex);
    await field.press("Enter");
  };

  const closePicker = async (page: Page, path: string): Promise<void> => {
    await setting(page, path).locator(".tm-cp-trigger").click();
    await page.locator(".tm-cp-hex-input").waitFor({ state: "detached" });
  };

  /** Brings the colors of the template to the top of the inspector. */
  const showTemplateColors = async (page: Page): Promise<void> => {
    await page.locator('[data-colors="template"]').evaluate((node) => node.scrollIntoView({ block: "start" }));
  };

  test("the colors of a template and of a symbol", async ({ page }) => {
    await openMenuMaker(page);
    // The whole menu: every template a third of the color wheel on, and a little darker.
    await typeNumber(page, "template.hue", 120);
    await typeNumber(page, "template.brightness", -12);
    await showTemplateColors(page);
    await shot(page, "54-template-colors-global-1440x900");

    // The group of the danger buttons keeps its own hue and gets a tint.
    await scopeRow(page, "group:group-1").click();
    await typeNumber(page, "template.hue", 0);
    await showTemplateColors(page);
    await typeHex(page, "template.tint", "#ff9d5c");
    await shot(page, "55-template-tint-color-picker");
    await closePicker(page, "template.tint");
    await shot(page, "56-template-colors-group-scope");

    // One of its buttons: tint and hue from the group, brightness from the whole menu, its own saturation.
    await tile(page, "GJ_deleteBtn_001.png").click();
    await typeNumber(page, "template.saturation", -45);
    await showTemplateColors(page);
    await shot(page, "57-template-colors-button-provenance");

    // Two buttons that differ.
    await tile(page, "GJ_trashBtn_001.png").click({ modifiers: ["Control"] });
    await showTemplateColors(page);
    await shot(page, "58-template-colors-several-buttons-mixed");

    // The color of the symbol, at a kind.
    await page.getByRole("button", { name: "Clear Selection" }).click();
    await page.getByRole("button", { name: "Show the kinds of Round" }).click();
    await scopeRow(page, "kind:round.symbol").click();
    await inspectorTab(page, "Symbol").click();
    await typeHex(page, "tint", "#ffe45c");
    await shot(page, "59-symbol-color-picker");
  });

  test("the colored slider of a template's hue", async ({ page }) => {
    await openMenuMaker(page);
    await showTemplateColors(page);
    await shot(page, "89-hue-slider-global");
    await typeNumber(page, "template.hue", 120);
    await shot(page, "90-hue-slider-turned");

    await scopeRow(page, "group:group-1").click();
    await showTemplateColors(page);
    await shot(page, "91-hue-slider-of-a-red-template");

    await tile(page, "GJ_deleteBtn_001.png").click();
    await typeNumber(page, "template.hue", -60);
    await tile(page, "GJ_trashBtn_001.png").click({ modifiers: ["Control"] });
    await page.locator('[data-setting="template.hue"][data-provenance="mixed"]').waitFor();
    await showTemplateColors(page);
    await shot(page, "92-hue-slider-mixed");

    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await shot(page, "93-hue-slider-mixed-light-theme");
    await page.getByRole("button", { name: "Clear Selection" }).click();
    await showTemplateColors(page);
    await shot(page, "94-hue-slider-light-theme");
  });

  /** Saturation and brightness in view, with the hue above them. */
  const showColorSliders = async (page: Page): Promise<void> => {
    await setting(page, "template.hue").evaluate((node) => node.scrollIntoView({ block: "start" }));
  };

  test("the colored sliders of a template's saturation and brightness", async ({ page }) => {
    await openMenuMaker(page);
    await showColorSliders(page);
    await shot(page, "95-saturation-brightness-global");
    await typeNumber(page, "template.saturation", -40);
    await typeNumber(page, "template.brightness", 25);
    await showColorSliders(page);
    await shot(page, "96-saturation-brightness-changed");

    await scopeRow(page, "group:group-1").click();
    await showColorSliders(page);
    await shot(page, "97-saturation-brightness-inherited-red-template");

    await tile(page, "GJ_deleteBtn_001.png").click();
    await typeNumber(page, "template.saturation", 60);
    await typeNumber(page, "template.brightness", -35);
    await tile(page, "GJ_trashBtn_001.png").click({ modifiers: ["Control"] });
    await page.locator('[data-setting="template.brightness"][data-provenance="mixed"]').waitFor();
    await showColorSliders(page);
    await shot(page, "98-saturation-brightness-mixed");

    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await shot(page, "99-saturation-brightness-mixed-light-theme");
    await page.getByRole("button", { name: "Clear Selection" }).click();
    await showColorSliders(page);
    await shot(page, "100-saturation-brightness-light-theme");
    // By the keyboard, with the thumb near the dark end.
    await typeNumber(page, "template.brightness", -85);
    await setting(page, "template.brightness").getByRole("slider").press("ArrowLeft");
    await shot(page, "107-brightness-by-keyboard-light-theme");
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await shot(page, "108-brightness-by-keyboard");
  });

  test("the colored sliders of a gray template", async ({ page }) => {
    await openMenuMaker(page);
    await scopeRow(page, "family:tabs").click();
    await setting(page, "template.shapes.tab").getByRole("button", { name: /^Choose/ }).click();
    await dialog(page, "library").locator('[data-asset="tpl-slate-tab"]').dblclick();
    await showColorSliders(page);
    await shot(page, "101-saturation-brightness-of-a-slate-template");
  });

  /** Two buttons that differ in most of what the inspector shows. */
  const pickTwoThatDiffer = async (page: Page): Promise<void> => {
    await pickButton(page, "main", "GJ_playBtn_001.png");
    await typeNumber(page, "template.saturation", -45);
    await page.locator("#tm-mm-inspector-tab-label").click();
    await setting(page, "label.stroke").locator('input[type="number"]').fill("25");
    await setting(page, "label.italic").locator(".tm-chk-ui").click();
    await tile(page, "GJ_garageBtn_001.png").click({ modifiers: ["Control"] });
    await page.locator('[data-setting="label.stroke"][data-provenance="mixed"]').waitFor();
  };
  const scrollToSetting = async (page: Page, path: string): Promise<void> => {
    await setting(page, path).evaluate((node) => node.scrollIntoView({ block: "start" }));
  };

  test("several buttons that differ, in every tab", async ({ page }) => {
    await openMenuMaker(page);
    await pickTwoThatDiffer(page);
    await scrollToSetting(page, "label.italic");
    await shot(page, "64-mixed-text-tab");
    await inspectorTab(page, "Template").click();
    await showTemplateColors(page);
    await shot(page, "65-mixed-template-colors");

    await inspectorTab(page, "Symbol").click();
    await scrollToSetting(page, "symbol.ref");
    await shot(page, "66-mixed-symbol-tab");
    await scrollToSetting(page, "tint");
    await setting(page, "tint").locator(".tm-cp-trigger").click();
    await shot(page, "67-mixed-color-picker");

    await inspectorTab(page, "Menu FX").click();
    await shot(page, "68-mixed-menu-fx");
    await fxRow(page, "stroke").locator(".tm-fx-row-name").click();
    await shot(page, "69-mixed-menu-fx-effect-open");
  });

  test("the questions about unsaved changes", async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("tmSimulateUpdate", "1"));
    await openMenuMaker(page);
    await bar(page).getByRole("textbox").fill("Aqua Menu 2");
    await toolButton(page, "massFx").click();
    // In the desktop app the same question comes up when the window is closed.
    await page.locator(".tm-update-banner-install").click();
    await dialog(page, "unsaved").waitFor();
    await shot(page, "70-unsaved-question-over-another-tool");
    await page.keyboard.press("Escape");
    await page.locator(".tm-update-banner-later").click();

    await toolButton(page, "menuMaker").click();
    await scopeRow(page, "family:round").click();
    await setting(page, "template.shapes.circle").getByRole("button", { name: /^Choose/ }).click();
    const library = dialog(page, "library");
    await library.locator('[data-asset="tpl-aqua-circle"]').click();
    await library.getByRole("textbox", { name: "Name" }).fill("Aqua ring");
    await library.locator('[data-asset="tpl-ember-circle"]').dblclick();
    await shot(page, "71-library-question-after-a-double-click");
    await library.getByRole("button", { name: "Cancel" }).click();
    await toolButton(page, "massFx").press("Enter");
    await dialog(page, "unsaved").waitFor();
    await shot(page, "72-unsaved-question-over-the-library");
  });

  test("a button found by search, and a symbol without a template", async ({ page }) => {
    await openMenuMaker(page);
    await page.getByRole("button", { name: "Show the kinds of Editor" }).click();
    await scopeRow(page, "kind:editor.object").click();
    await page.getByRole("button", { name: "Next page" }).click();
    await page.getByRole("button", { name: "Next page" }).click();
    const last = (await page.locator(".tm-mm-tile").last().getAttribute("data-button")) ?? "";
    await scopeRow(page, "global").click();
    await page.locator(".tm-mm-tree input").fill(last.replace(/\.png$/, ""));
    await page.locator(`.tm-mm-tree [data-button="${last}"]`).click();
    await shot(page, "73-search-result-beyond-the-first-page");

    await page.locator(".tm-mm-tree input").fill("");
    await pickButton(page, "main", "GJ_creatorBtn_001.png");
    await setting(page, "mode").locator(".tm-app-select-trigger").click();
    await page.getByRole("option", { name: "Symbol or text only" }).click();
    await shot(page, "74-symbol-only-without-template-colors");
  });

  test.describe("at 1280 by 800", () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test("the colors of a template", async ({ page }) => {
      await openMenuMaker(page);
      await typeHex(page, "template.tint", "#ffd27a");
      await closePicker(page, "template.tint");
      await typeNumber(page, "template.hue", -60);
      await showTemplateColors(page);
      await shot(page, "60-template-colors-1280x800");
    });

    test("the colored sliders of a template", async ({ page }) => {
      await openMenuMaker(page);
      await pickButton(page, "main", "GJ_playBtn_001.png");
      await typeNumber(page, "template.saturation", 35);
      await typeNumber(page, "template.brightness", -20);
      await showColorSliders(page);
      await shot(page, "102-saturation-brightness-1280x800");
      await tile(page, "GJ_garageBtn_001.png").click({ modifiers: ["Control"] });
      await page.locator('[data-setting="template.brightness"][data-provenance="mixed"]').waitFor();
      await showColorSliders(page);
      await shot(page, "103-saturation-brightness-mixed-1280x800");
    });

    test("the main screen and one button", async ({ page }) => {
      await openMenuMaker(page);
      await shot(page, "34-main-global-1280x800");
      await pickButton(page, "main", "GJ_playBtn_001.png");
      await inspectorTab(page, "Menu FX").click();
      await fxRow(page, "stroke").locator(".tm-fx-row-name").click();
      await shot(page, "35-button-menu-fx-1280x800");
      await bar(page).getByRole("button", { name: /^Library/ }).click();
      await dialog(page, "library").locator('[data-asset="tpl-aqua-circle"]').click();
      await shot(page, "36-template-library-1280x800");
    });
  });

  test.describe("in other languages, on a 1280 x 800 window", () => {
    test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

    const languages = [
      ["de", "Deutsch", 38],
      ["ru", "Русский", 43],
      ["ja", "日本語", 48],
    ] as const;

    for (const [code, name, first] of languages) {
      test(`the screen in ${code}`, async ({ page }) => {
        const numbered = (offset: number, what: string): string => `${first + offset}-${code}-${what}-1280x800`;
        await openMenuMaker(page, { language: name });
        await shot(page, numbered(0, "main-global"));

        await scopeRow(page, "family:main").click();
        await tile(page, "GJ_playBtn_001.png").click();
        await page.locator("#tm-mm-inspector-tab-symbol").click();
        await shot(page, numbered(1, "button-symbol-tab"));

        await page.locator("#tm-mm-inspector-tab-menuFx").click();
        await fxRow(page, "stroke").locator(".tm-fx-row-name").click();
        await shot(page, numbered(2, "button-menu-fx"));

        await bar(page).locator('[data-bar="source"]').click();
        await dialog(page, "source").waitFor();
        await shot(page, numbered(3, "source-and-geode"));
        await page.keyboard.press("Escape");

        await bar(page).locator('[data-bar="generate"]').click();
        await dialog(page, "generate").waitFor();
        await shot(page, numbered(4, "generate"));
      });
    }
  });

  test.describe("the colors of a template in other languages, on a 1280 x 800 window", () => {
    test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

    const languages = [
      ["de", "Deutsch", 61],
      ["ru", "Русский", 62],
      ["ja", "日本語", 63],
    ] as const;

    for (const [code, name, number] of languages) {
      test(`the template colors in ${code}`, async ({ page }) => {
        await openMenuMaker(page, { language: name });
        await scopeRow(page, "family:main").click();
        await tile(page, "GJ_playBtn_001.png").click();
        await typeNumber(page, "template.hue", 120);
        await setting(page, "template.hue").and(page.locator('[data-provenance="set"]')).waitFor({ timeout: 5000 });
        await showTemplateColors(page);
        await shot(page, `${number}-${code}-template-colors-1280x800`);

        // The longest words for "mixed" beside the longest names.
        await typeNumber(page, "template.saturation", 40);
        await typeNumber(page, "template.brightness", -20);
        await tile(page, "GJ_garageBtn_001.png").click({ modifiers: ["Control"] });
        await page.locator('[data-setting="template.brightness"][data-provenance="mixed"]').waitFor();
        await showColorSliders(page);
        await shot(page, `${number + 43}-${code}-saturation-brightness-mixed-1280x800`);
      });
    }
  });

  test.describe("mixed values and the questions in other languages, on a 1280 x 800 window", () => {
    test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

    const languages = [
      ["de", "Deutsch", 75],
      ["ru", "Русский", 79],
      ["ja", "日本語", 83],
    ] as const;

    for (const [code, name, first] of languages) {
      test(`mixed values in ${code}`, async ({ page }) => {
        const numbered = (offset: number, what: string): string => `${first + offset}-${code}-${what}-1280x800`;
        await openMenuMaker(page, { language: name });
        await pickTwoThatDiffer(page);
        await scrollToSetting(page, "label.italic");
        await shot(page, numbered(0, "mixed-text-tab"));
        await page.locator("#tm-mm-inspector-tab-menuFx").click();
        await fxRow(page, "stroke").locator(".tm-fx-row-name").click();
        await shot(page, numbered(1, "mixed-menu-fx"));

        await scopeRow(page, "family:round").click();
        await page.locator("#tm-mm-inspector-tab-template").click();
        await setting(page, "template.shapes.circle").locator(".tm-mm-pick .tm-btn").click();
        const library = dialog(page, "library");
        await library.locator('[data-asset="tpl-aqua-circle"]').click();
        await library.locator(".tm-mm-asset-detail input").first().fill("Aqua ring");
        await library.locator('[data-asset="tpl-ember-circle"]').dblclick();
        await shot(page, numbered(2, "library-question"));
        await page.keyboard.press("Escape");
        await toolButton(page, "massFx").press("Enter");
        await dialog(page, "unsaved").waitFor();
        await shot(page, numbered(3, "unsaved-question"));
      });
    }
  });

  test("the About page names the symbol sets", async ({ page }) => {
    await openApp(page);
    await page.locator(".tm-path-wordmark-copy").click();
    const sets = page.locator('[data-about-list="symbol-sets"]');
    await sets.waitFor();
    await sets.scrollIntoViewIfNeeded();
    await shot(page, "53-about-symbol-sets");
  });

  test("the light theme", async ({ page }) => {
    await openMenuMaker(page);
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
    await pickButton(page, "main", "GJ_playBtn_001.png");
    await inspectorTab(page, "Symbol").click();
    await shot(page, "37-light-theme");

    await tile(page, "GJ_garageBtn_001.png").click({ modifiers: ["Control"] });
    await shot(page, "87-light-theme-mixed");

    await bar(page).getByRole("button", { name: /^Library/ }).click();
    const library = dialog(page, "library");
    await library.locator('[data-asset="tpl-aqua-circle"]').click();
    await library.getByRole("textbox", { name: "Name" }).fill("Aqua ring");
    await toolButton(page, "massFx").press("Enter");
    await dialog(page, "unsaved").waitFor();
    await shot(page, "88-light-theme-unsaved-question");
  });
});
