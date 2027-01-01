import { expect, test, type Locator } from "@playwright/test";
import {
  bar,
  dialog,
  fxRow,
  inspector,
  inspectorTab,
  menuMaker,
  openMenuMaker,
  previewsDrawn,
  scopeRow,
  setting,
  tile,
  toolButton,
} from "./menuMaker";

/**
 * What a picture of the stand-in engine shows. The stand-in numbers the parts of every drawing
 * afresh, so two drawings of the same button differ in those numbers and in nothing else.
 */
const drawingOf = async (picture: Locator): Promise<string> =>
  decodeURIComponent((await picture.getAttribute("src")) ?? "").replace(/\b(tf|tg|go|gm|ly|fx|ls|color)\d+/g, "$1");

test.describe("Menu Maker", () => {
  test("starts on its own screen and opens a project from there", async ({ page }) => {
    await openMenuMaker(page, { project: null });
    await expect(menuMaker(page).getByRole("heading", { name: "Make your own menu buttons" })).toBeVisible();

    await menuMaker(page).getByRole("button", { name: "Start a Project" }).click();
    const projects = dialog(page, "projects");
    await projects.getByRole("tab", { name: "Open" }).click();
    await projects.locator('[data-project="sample-aqua"]').getByRole("button", { name: "Open" }).click();

    await expect(projects).toHaveCount(0);
    await expect(page.getByTestId("menu-maker-scope-title")).toHaveText("All Buttons");
    await expect(scopeRow(page, "global")).toBeVisible();
    await previewsDrawn(page);
    await expect(page.locator(".tm-mm-tile")).toHaveCount(60);
  });

  test("the row chosen in the tree is what the grid lists and the inspector edits", async ({ page }) => {
    await openMenuMaker(page);

    await scopeRow(page, "family:main").click();
    await expect(page.getByTestId("menu-maker-scope-title")).toHaveText("Main Menu");
    await expect(page.locator(".tm-mm-tile")).toHaveCount(22);

    // A kind under its family.
    await page.getByRole("button", { name: "Show the kinds of Round" }).click();
    await scopeRow(page, "kind:round.symbol").click();
    await expect(page.getByTestId("menu-maker-scope-title")).toHaveText("Circle with a symbol");
    await expect(page.locator(".tm-mm-stage-count")).toContainText("60 buttons");

    // A button picked in the grid: the inspector edits that button, the grid stays.
    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_playBtn_001.png").click();
    await expect(page.getByTestId("menu-maker-scope-title")).toHaveText("GJ_playBtn_001");
    await expect(page.locator(".tm-mm-tile")).toHaveCount(22);
  });

  test("a setting says where it comes from, and Reset gives it back to the weaker scope", async ({ page }) => {
    await openMenuMaker(page);
    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_playBtn_001.png").click();
    await inspectorTab(page, "Symbol").click();

    // The sample project gives this button a symbol and a color of its own.
    const symbol = setting(page, "symbol.ref");
    await expect(symbol).toHaveAttribute("data-provenance", "set");
    await expect(symbol).toContainText("Set here");
    // Its symbol set is not set anywhere.
    await expect(setting(page, "symbol.set")).toHaveAttribute("data-provenance", "inherit");

    await symbol.getByRole("button", { name: /Reset$/ }).click();
    await expect(symbol).toHaveAttribute("data-provenance", "inherit");
    await expect(symbol).toContainText("Preset: play");

    // One step back and forth.
    await bar(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(symbol).toHaveAttribute("data-provenance", "set");
    await bar(page).getByRole("button", { name: /^Redo/ }).click();
    await expect(symbol).toHaveAttribute("data-provenance", "inherit");
  });

  test("the colors of a template change its picture, and each goes back on its own", async ({ page }) => {
    await openMenuMaker(page);
    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_playBtn_001.png").click();
    await previewsDrawn(page);
    const picture = tile(page, "GJ_playBtn_001.png").locator(".tm-mm-tile-art img");
    const other = tile(page, "GJ_garageBtn_001.png").locator(".tm-mm-tile-art img");
    const plain = await drawingOf(picture);
    const otherPlain = await drawingOf(other);

    // A tint, by its hex, in the app's color picker.
    const tint = setting(page, "template.tint");
    await expect(tint).toHaveAttribute("data-provenance", "inherit");
    await tint.locator(".tm-cp-trigger").click();
    const hex = page.locator(".tm-cp-hex-input");
    await hex.fill("#ff8000");
    await hex.press("Enter");
    await expect(tint).toHaveAttribute("data-provenance", "set");
    await expect(tint.locator(".tm-cp-trigger-hex")).toHaveText("#FF8000");
    await expect.poll(() => drawingOf(picture)).not.toBe(plain);
    const tinted = await drawingOf(picture);
    await tint.locator(".tm-cp-trigger").click();
    await expect(hex).toHaveCount(0);

    // A turn of the hue, typed beside its slider.
    const hue = setting(page, "template.hue");
    await hue.locator(".tm-sld-val input").fill("120");
    await hue.locator(".tm-sld-val input").press("Enter");
    await expect(hue).toHaveAttribute("data-provenance", "set");
    await expect.poll(() => drawingOf(picture)).not.toBe(tinted);

    // Another button of the family keeps its picture: the colors are this button's.
    await previewsDrawn(page);
    expect(await drawingOf(other)).toBe(otherPlain);

    // The tint goes, the hue stays; then the hue goes and the picture is the first one again.
    await tint.getByRole("button", { name: /Reset$/ }).click();
    await expect(tint).toHaveAttribute("data-provenance", "inherit");
    await expect(hue).toHaveAttribute("data-provenance", "set");
    await hue.getByRole("button", { name: /Reset$/ }).click();
    await expect(hue).toHaveAttribute("data-provenance", "inherit");
    await expect.poll(() => drawingOf(picture)).toBe(plain);

    // Undo brings the hue back.
    await bar(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(hue).toHaveAttribute("data-provenance", "set");
    await expect.poll(() => drawingOf(picture)).not.toBe(plain);
  });

  test("the hue has the colored slider of Geode Sprites, painted with the template's colors", async ({ page }) => {
    await openMenuMaker(page);
    const slider = setting(page, "template.hue").locator(".tm-sld-hsv");
    const range = slider.getByRole("slider", { name: "Hue" });
    const paint = (name: string): Promise<string> =>
      slider.evaluate((node, property) => (node as HTMLElement).style.getPropertyValue(property), name);
    /** The hue of an `rgb(r g b)`, in degrees. */
    const hueOf = (css: string): number => {
      const [r, g, b] = (css.match(/\d+/g) ?? []).map(Number);
      const [top, low] = [Math.max(r, g, b), Math.min(r, g, b)];
      const turn = top === r ? (g - b) / (top - low) : top === g ? 2 + (b - r) / (top - low) : 4 + (r - g) / (top - low);
      return (turn * 60 + 360) % 360;
    };
    // The templates of the sample menu are aqua.
    await expect.poll(async () => hueOf(await paint("--hsv-thumb"))).toBeGreaterThan(165);
    expect(hueOf(await paint("--hsv-thumb"))).toBeLessThan(200);
    await expect(slider.locator(".tm-meter")).toHaveCSS("background-image", /^linear-gradient\(90deg, rgb/);

    // By the keyboard, one degree at a time.
    await range.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(range).toHaveAttribute("aria-valuetext", "+2°");
    await expect(setting(page, "template.hue")).toHaveAttribute("data-provenance", "set");
    await range.dblclick();
    await expect(range).toHaveAttribute("aria-valuetext", "0°");

    // The red circle one group uses paints the track of that group.
    await scopeRow(page, "group:group-1").click();
    await expect.poll(async () => hueOf(await paint("--hsv-thumb"))).toBeLessThan(45);
  });

  test("saturation and brightness have the same colored slider, by mouse and by keyboard", async ({ page }) => {
    await openMenuMaker(page);
    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_playBtn_001.png").click();
    const picture = tile(page, "GJ_playBtn_001.png").locator(".tm-mm-tile-art img");
    const plain = await drawingOf(picture);

    for (const [key, name, last] of [
      ["saturation", "Saturation", /^rgb\(0 /],
      ["brightness", "Brightness", /^rgb\(255 255 255\)$/],
    ] as const) {
      const row = setting(page, `template.${key}`);
      const slider = row.locator(".tm-sld-hsv");
      const range = slider.getByRole("slider", { name });
      const field = row.getByRole("textbox", { name });
      const colors = (): Promise<string[]> =>
        slider.evaluate((node) => node.style.getPropertyValue("--hsv-track").match(/rgb\([^)]*\)/g) ?? []);
      await range.scrollIntoViewIfNeeded();
      await expect(slider.locator(".tm-meter")).toHaveCSS("background-image", /^linear-gradient\(90deg, rgb/);
      // Gray on the left of both: black for the brightness. Then the vivid color, or white.
      expect((await colors())[0]).toMatch(/^rgb\((\d+) \1 \1\)$/);
      expect((await colors())[12]).toMatch(last);

      // One percent for each press of a key.
      await range.focus();
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      await expect(range).toHaveAttribute("aria-valuetext", "-2%");
      // Where the keyboard is can be seen in both themes.
      for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => document.documentElement.setAttribute("data-theme", value), theme);
        await expect(slider.locator(".tm-meter")).toHaveCSS("outline-style", "solid");
      }
      await expect(row).toHaveAttribute("data-provenance", "set");

      // The mouse at the right end, and what is typed.
      const box = await range.boundingBox();
      if (!box) {
        throw new Error(`${name} is not on the screen`);
      }
      await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
      await expect(field).toHaveValue("+100%");
      await field.fill("-60");
      await field.press("Enter");
      await expect(field).toHaveValue("-60%");
      await expect.poll(() => drawingOf(picture)).not.toBe(plain);

      // A double-click is zero, set here; Reset takes the setting away; Undo brings it back.
      await range.dblclick();
      await expect(field).toHaveValue("0%");
      await expect(row).toHaveAttribute("data-provenance", "set");
      await row.getByRole("button", { name: /Reset$/ }).click();
      await expect(row).toHaveAttribute("data-provenance", "inherit");
      await bar(page).getByRole("button", { name: /^Undo/ }).click();
      await expect(row).toHaveAttribute("data-provenance", "set");
      await row.getByRole("button", { name: /Reset$/ }).click();
      await expect.poll(() => drawingOf(picture)).toBe(plain);
    }
  });

  test("Menu FX keeps a stack for the template and one for the symbol, each effect on its own", async ({
    page,
  }) => {
    await openMenuMaker(page);
    await inspectorTab(page, "Menu FX").click();
    const target = inspector(page).locator(".tm-mm-fx");

    // At the global scope the template has a drop shadow, the symbol a stroke.
    await expect(target).toHaveAttribute("data-fx-target", "template");
    await expect(fxRow(page, "dropShadow")).toHaveAttribute("data-provenance", "set");
    await inspector(page).getByRole("radio", { name: /^Symbol/ }).click();
    await expect(target).toHaveAttribute("data-fx-target", "symbol");
    await expect(fxRow(page, "stroke")).toHaveAttribute("data-provenance", "set");
    await expect(fxRow(page, "dropShadow")).not.toHaveAttribute("data-provenance", "set");

    // One button: the stroke is inherited, switched off here, and given back.
    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_creatorBtn_001.png").click();
    await inspectorTab(page, "Menu FX").click();
    await inspector(page).getByRole("radio", { name: /^Symbol/ }).click();
    const stroke = fxRow(page, "stroke");
    await expect(stroke).toHaveAttribute("data-provenance", "inherit");
    await expect(stroke).toContainText("All Buttons");

    await stroke.getByRole("checkbox").uncheck({ force: true });
    await expect(stroke).toHaveAttribute("data-provenance", "none");
    await stroke.getByRole("button", { name: /Reset$/ }).click();
    await expect(stroke).toHaveAttribute("data-provenance", "inherit");
    await expect(stroke.getByRole("checkbox")).toBeChecked();

    // Another effect set here only, with its settings open under its row.
    const glow = fxRow(page, "outerGlow");
    await glow.getByRole("checkbox").check({ force: true });
    await expect(fxRow(page, "outerGlow")).toHaveAttribute("data-provenance", "set");
    await expect(inspector(page).locator(".tm-mm-fx-open")).toBeVisible();
  });

  test("the symbol picker finds a symbol and gives it to the button", async ({ page }) => {
    await openMenuMaker(page);
    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_creatorBtn_001.png").click();
    await inspectorTab(page, "Symbol").click();
    await setting(page, "symbol.ref").getByRole("button", { name: /^Choose/ }).click();

    const picker = dialog(page, "symbols");
    await expect(picker.locator("[data-symbol]").first()).toBeVisible();
    await picker.locator('[data-set="lucide"]').click();
    await picker.getByPlaceholder("Search symbols").fill("rocket");
    await picker.locator('[data-symbol="lucide:rocket"]').click();
    await picker.getByRole("button", { name: "Use Symbol" }).click();

    await expect(picker).toHaveCount(0);
    const symbol = setting(page, "symbol.ref");
    await expect(symbol).toHaveAttribute("data-provenance", "set");
    await expect(symbol).toContainText("rocket");
  });

  test("a run ends with the pack's folder and the notes about it", async ({ page }) => {
    await openMenuMaker(page);
    await bar(page).getByRole("button", { name: /^Generate/ }).click();
    const run = dialog(page, "generate");
    await run.getByRole("button", { name: "Generate", exact: true }).click();

    await expect(run.getByRole("button", { name: "Open Folder" })).toBeVisible({ timeout: 30_000 });
    // Unknown source and a replaced logo are warnings: the pack is made all the same.
    await expect(run.locator('[data-note="unknownSource"]')).toBeVisible();
    await expect(run.locator('[data-note="trademark"]')).toBeVisible();
    await expect(run.locator('[data-note="fontNotInstalled"]')).toBeVisible();
    await expect(run.locator('[data-note="symbolSetFallback"]')).toBeVisible();
  });

  test("a run can be stopped", async ({ page }) => {
    await openMenuMaker(page);
    await bar(page).getByRole("button", { name: /^Generate/ }).click();
    const run = dialog(page, "generate");
    await run.getByRole("button", { name: "Generate", exact: true }).click();
    await run.getByRole("button", { name: "Cancel" }).click();

    await expect(run.getByText("Cancelled. Nothing was written.")).toBeVisible({ timeout: 15_000 });
    await expect(run.getByRole("button", { name: "Open Folder" })).toHaveCount(0);
  });

  test("another tool and back keeps the changes, and loading the page again asks", async ({ page }) => {
    await openMenuMaker(page);
    const name = bar(page).getByRole("textbox");
    await name.fill("Aqua Menu 2");
    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_playBtn_001.png").click();
    await inspectorTab(page, "Symbol").click();
    await setting(page, "symbol.ref").getByRole("button", { name: /Reset$/ }).click();

    await toolButton(page, "massFx").click();
    await expect(menuMaker(page)).toHaveCount(0);
    await expect(dialog(page, "unsaved")).toHaveCount(0);
    await toolButton(page, "menuMaker").click();
    await expect(name).toHaveValue("Aqua Menu 2");
    await expect(bar(page).getByRole("button", { name: "Save", exact: true })).toBeEnabled();

    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_playBtn_001.png").click();
    await inspectorTab(page, "Symbol").click();
    await expect(setting(page, "symbol.ref")).toHaveAttribute("data-provenance", "inherit");
    await bar(page).getByRole("button", { name: /^Undo/ }).click();
    await expect(setting(page, "symbol.ref")).toHaveAttribute("data-provenance", "set");

    // The browser's own question. "Stay" keeps the page.
    const asked = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const question = await asked;
    expect(question.type()).toBe("beforeunload");
    await question.dismiss();
    await expect(name).toHaveValue("Aqua Menu 2");
  });

  test("an update that restarts the app asks about the open menu first", async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem("tmSimulateUpdate", "1"));
    await openMenuMaker(page);
    await bar(page).getByRole("textbox").fill("Aqua Menu 2");
    await toolButton(page, "massFx").click();
    const banner = page.locator(".tm-update-banner");
    await banner.getByRole("button", { name: "Install" }).click();

    const question = dialog(page, "unsaved");
    await expect(question).toContainText("“Aqua Menu 2” has changes that are not saved.");
    // A window can be closed while a tool runs: the question is not under the card of the run.
    await page.evaluate(() => {
      const run = document.createElement("div");
      run.className = "tm-progress-overlay";
      run.id = "a-run";
      document.body.append(run);
    });
    await question.getByRole("button", { name: "Cancel" }).click({ timeout: 3000 });
    await page.evaluate(() => document.getElementById("a-run")?.remove());
    await expect(question).toHaveCount(0);
    await expect(banner.locator(".tm-update-banner-progress")).toHaveCount(0);

    await banner.getByRole("button", { name: "Install" }).click();
    await question.getByRole("button", { name: "Save and Continue" }).click();
    await expect(question).toHaveCount(0);
    await expect(banner.locator(".tm-update-banner-progress")).toBeVisible();
    // It is saved: nothing is left to ask about.
    await toolButton(page, "menuMaker").click();
    await expect(bar(page).getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  });

  test("the library asks about unsaved changes on a double-click, and when another tool is opened", async ({
    page,
  }) => {
    await openMenuMaker(page);
    await scopeRow(page, "family:round").click();
    const circle = setting(page, "template.shapes.circle");
    await circle.getByRole("button", { name: /^Choose/ }).click();
    const library = dialog(page, "library");
    await library.locator('[data-asset="tpl-aqua-circle"]').click();
    const name = library.getByRole("textbox", { name: "Name" });
    await name.fill("Aqua ring");

    await library.locator('[data-asset="tpl-ember-circle"]').dblclick();
    const question = library.locator('[data-unsaved="library"]');
    await expect(question).toHaveText("“Aqua ring” has changes that are not saved.");
    await library.getByRole("button", { name: "Cancel" }).click();
    await expect(name).toHaveValue("Aqua ring");

    // The keyboard reaches the dock behind the window.
    await toolButton(page, "massFx").press("Enter");
    const leave = dialog(page, "unsaved");
    await expect(leave).toContainText("“Aqua ring” has changes that are not saved.");
    await page.keyboard.press("Escape");
    await expect(leave).toHaveCount(0);
    await expect(name).toHaveValue("Aqua ring");

    await library.locator('[data-asset="tpl-ember-circle"]').dblclick();
    await library.getByRole("button", { name: "Discard Changes" }).click();
    await expect(library).toHaveCount(0);
    await expect(circle).toHaveAttribute("data-provenance", "set");
    await expect(circle).toContainText("Ember circle");
  });

  test("several buttons that differ show no value as if it were the one", async ({ page }) => {
    await openMenuMaker(page);
    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_playBtn_001.png").click();
    const saturation = setting(page, "template.saturation");
    const field = saturation.getByRole("textbox", { name: "Saturation" });
    await field.fill("-45");
    await field.press("Enter");
    await tile(page, "GJ_creatorBtn_001.png").click({ modifiers: ["Control"] });
    await expect(saturation).toHaveAttribute("data-provenance", "mixed");
    await expect(field).toHaveValue("Mixed");
    await expect(saturation.getByRole("slider")).toHaveAttribute("aria-valuetext", "Mixed");
    await expect(saturation.locator(".tm-meter-thumb")).toBeHidden();

    await inspectorTab(page, "Symbol").click();
    await expect(setting(page, "tint").locator(".tm-cp-trigger-hex")).toHaveText("Mixed");
    // A plain slider leaves its field empty.
    const size = setting(page, "symbol.scale").locator('input[type="number"]');
    await expect(size).toHaveValue("");
    await expect(size).toHaveAttribute("placeholder", "Mixed");

    // A double-click on the slider gives all of them the default, as it does for one button.
    await inspectorTab(page, "Template").click();
    await saturation.locator('input[type="range"]').dblclick();
    await expect(saturation).toHaveAttribute("data-provenance", "set");
    await expect(field).toHaveValue("0%");
  });

  test("a button found by search is shown on its page, with its before and after", async ({ page }) => {
    await openMenuMaker(page);
    await page.getByRole("button", { name: "Show the kinds of Editor" }).click();
    await scopeRow(page, "kind:editor.object").click();
    await page.getByRole("button", { name: "Next page" }).click();
    await page.getByRole("button", { name: "Next page" }).click();
    const last = await page.locator(".tm-mm-tile").last().getAttribute("data-button");
    await scopeRow(page, "global").click();

    await page.locator(".tm-mm-tree input").fill((last ?? "").replace(/\.png$/, ""));
    await page.locator(`.tm-mm-tree [data-button="${last}"]`).click();
    await expect(tile(page, last ?? "")).toBeInViewport();
    await expect(tile(page, last ?? "")).toHaveAttribute("aria-pressed", "true");
    const pictures = page.locator(".tm-mm-focus figure");
    await expect(pictures.nth(0).locator("img")).toBeVisible();
    await expect(pictures.nth(1).locator("img")).toBeVisible();

    // A button that is drawn anew stays picked on another page, and so do its pictures.
    await page.locator(".tm-mm-tree input").fill("");
    await scopeRow(page, "family:round").click();
    await page.getByRole("button", { name: "Next page" }).click();
    const drawn = await page.locator(".tm-mm-tile:not(.is-kept)").first().getAttribute("data-button");
    await tile(page, drawn ?? "").click();
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(tile(page, drawn ?? "")).toHaveCount(0);
    await previewsDrawn(page);
    await expect(pictures.nth(0).locator("img")).toBeVisible();
    await expect(pictures.nth(1).locator("img")).toBeVisible();
  });

  test("the screen says symbols, never icons", async ({ page }) => {
    await openMenuMaker(page);
    await scopeRow(page, "family:main").click();
    await tile(page, "GJ_creatorBtn_001.png").click();
    for (const tab of ["Template", "Symbol", "Text", "Menu FX"]) {
      await inspectorTab(page, tab).click();
      await expect(menuMaker(page)).not.toContainText(/\bicons?\b/i);
    }
  });
});
