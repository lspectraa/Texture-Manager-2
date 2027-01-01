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
    await hue.locator('input[type="number"]').fill("120");
    await hue.locator('input[type="number"]').press("Enter");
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
