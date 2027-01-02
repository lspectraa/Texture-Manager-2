import { expect, test, type Page } from "@playwright/test";
import {
  bar,
  configPill,
  dialog,
  drawn,
  effectsPane,
  fontMaker,
  fontPane,
  fxRow,
  openFontMaker,
  slotChip,
  stage,
  toolButton,
  viewTab,
} from "./fontMaker";

/**
 * What a picture of the stand-in engine shows. The stand-in numbers the parts of every drawing
 * afresh, so two drawings of the same font differ in those numbers and in nothing else.
 */
const drawingOf = async (page: Page): Promise<string> =>
  decodeURIComponent((await stage(page).locator("img").getAttribute("src")) ?? "").replace(
    /\b(go|gm|ly|fx)\d+/g,
    "$1",
  );

const sizeField = (page: Page) => fontPane(page).locator('[data-font-field="size"] .tm-sld-val input');

/** Types a number into the field beside the size slider, as the user does. */
async function setSize(page: Page, size: number): Promise<void> {
  await sizeField(page).fill(String(size));
  await sizeField(page).blur();
}

async function pickFont(page: Page, slot: string): Promise<void> {
  await slotChip(page, slot).locator(".tm-fm-slot-main").click();
  await expect(fontPane(page)).toHaveAttribute("data-font-pane", slot);
}

async function saveAs(page: Page, name: string): Promise<void> {
  await bar(page, "save-as").click();
  const window = dialog(page, "font-maker-save-as");
  await expect(window.locator("[data-save-folder]")).toContainText("/");
  await window.locator("input").first().fill(name);
  await window.locator('[data-save-as="save"]').click();
  await expect(window).toHaveCount(0);
}

test.describe("Font Maker", () => {
  test("sits right after Menu Maker and starts with the three main fonts", async ({ page }) => {
    await openFontMaker(page);
    const tools = await page.locator("[data-tool-id]").evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("data-tool-id")),
    );
    expect(tools.indexOf("fontMaker")).toBe(tools.indexOf("menuMaker") + 1);

    await expect(fontMaker(page).locator(".tm-fm-chips [data-slot]")).toHaveCount(3);
    await expect(slotChip(page, "bigFont")).toBeVisible();
    await expect(slotChip(page, "goldFont")).toBeVisible();
    await expect(slotChip(page, "chatFont")).toBeVisible();
    await expect(fontMaker(page).locator('[data-strip="untouched"]')).toHaveText("gjFont01–gjFont59 untouched");
    await expect(bar(page, "summary")).toHaveText("3 fonts · SD · HD · UHD");
    await expect(configPill(page)).toContainText("Untitled.tm2font");
    await expect(configPill(page)).toContainText("Not saved yet");
    // The header shows the config where other tools have their description, at its right.
    const pill = await configPill(page).boundingBox();
    const title = await page.locator(".tm-tool-top-title").boundingBox();
    expect(pill && title && pill.x > title.x + title.width + 200).toBe(true);
  });

  test("the sample and the atlas of the chosen font are tabs, each at UHD, HD and SD", async ({ page }) => {
    await openFontMaker(page);
    await expect(fontMaker(page).locator('[role="tabpanel"]')).toHaveCount(1);
    await expect(stage(page)).toHaveAttribute("data-stage", "sample");
    const sample = stage(page).locator("img");
    const uhd = await sample.boundingBox();

    // The three qualities take the same room on the stage, as they do in the game.
    await fontMaker(page).locator(".tm-fm-tabs").getByRole("radio", { name: "SD" }).click();
    await expect(stage(page)).toHaveAttribute("data-quality", "sd");
    await expect(fontMaker(page).locator(".tm-fm-stage-tag")).toHaveText("Live preview · GD scale · SD");
    await drawn(page);
    const sd = await sample.boundingBox();
    expect(Math.abs((sd?.width ?? 0) - (uhd?.width ?? 0))).toBeLessThan((uhd?.width ?? 0) * 0.06);

    await viewTab(page, "atlas").click();
    await expect(stage(page)).toHaveAttribute("data-stage", "atlas");
    await expect(fontMaker(page).locator("[data-stage]")).toHaveCount(1);
    await expect(fontMaker(page).locator(".tm-fm-atlas-file")).toContainText("bigFont.png");
    await expect(fontMaker(page).locator(".tm-fm-atlas-foot")).toContainText("Page 1 of 1");
    await expect(fontMaker(page).locator(".tm-fm-center textarea")).toHaveCount(0);

    await pickFont(page, "chatFont");
    await expect(viewTab(page, "atlas")).toHaveAttribute("aria-selected", "true");
    await expect(fontMaker(page).locator(".tm-fm-atlas-file")).toContainText("chatFont.png");
    await expect(fontMaker(page).locator(".tm-fm-atlas-foot")).toContainText("634 characters");
    // The page fits its pane: nothing of the screen scrolls sideways.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("a change to one font is a change to that font only", async ({ page }) => {
    await openFontMaker(page);
    const picture = (): Promise<string> => drawingOf(page);
    const bigBefore = await picture();

    await pickFont(page, "goldFont");
    await drawn(page);
    const goldBefore = await picture();
    await expect(sizeField(page)).toHaveValue("96");
    await setSize(page, 70);
    await fxRow(page, "outerGlow").locator('input[type="checkbox"]').check({ force: true });
    await expect(effectsPane(page).locator("[data-effects-on]")).toHaveText("goldFont · 4 on");
    await expect.poll(picture).not.toBe(goldBefore);
    await expect(slotChip(page, "goldFont").locator(".tm-fm-dot")).toHaveCount(1);
    await expect(slotChip(page, "bigFont").locator(".tm-fm-dot")).toHaveCount(0);
    await expect(configPill(page)).toContainText("Unsaved changes");

    await pickFont(page, "bigFont");
    await expect(sizeField(page)).toHaveValue("128");
    await expect(effectsPane(page).locator("[data-effects-on]")).toHaveText("bigFont · 2 on");
    await expect.poll(picture).toBe(bigBefore);

    // One step back for each change, whatever font is on screen.
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await pickFont(page, "goldFont");
    await expect(sizeField(page)).toHaveValue("96");
    await expect(effectsPane(page).locator("[data-effects-on]")).toHaveText("goldFont · 3 on");
    await expect(configPill(page)).toContainText("Not saved yet");
  });

  test("the saved styles are the ones Mass FX shows: one applied here, one saved here and used there", async ({
    page,
  }) => {
    await openFontMaker(page, { savedStyles: true });
    const picture = (): Promise<string> => drawingOf(page);
    const bigBefore = await picture();
    const effectsOn = effectsPane(page).locator("[data-effects-on]");
    const styles = dialog(page, "styles");
    const open = effectsPane(page).getByRole("button", { name: "Saved Styles…" });

    await pickFont(page, "goldFont");
    await drawn(page);
    const goldBefore = await picture();
    await expect(effectsOn).toHaveText("goldFont · 3 on");

    // The effects of the gold font go to the library the other tools read.
    await open.click();
    await expect(styles).toContainText("For the effects of goldFont.");
    await expect(styles.locator("[data-style]")).toHaveCount(3);
    await styles.getByPlaceholder("Style name").fill("Gold letters");
    await page.keyboard.press("Enter");
    await expect(styles.locator("[data-style]")).toHaveCount(4);
    await expect(styles.locator("[data-style]", { hasText: "Gold letters" })).toContainText("Stroke");
    // Saving a style is no change to the fonts.
    await expect(configPill(page)).toContainText("Not saved yet");

    // A style that came with the library, on the font being edited and on no other.
    await styles.locator('[data-style="style-gold"]').getByRole("button", { name: "Apply" }).click();
    await expect(styles).toHaveCount(0);
    await expect(open).toBeFocused();
    await expect(effectsOn).toHaveText("goldFont · 3 on");
    await expect(fxRow(page, "bevelEmboss").locator('input[type="checkbox"]')).toBeChecked();
    await expect(fxRow(page, "dropShadow").locator('input[type="checkbox"]')).not.toBeChecked();
    await expect.poll(picture).not.toBe(goldBefore);
    await expect(sizeField(page)).toHaveValue("96");
    await expect(slotChip(page, "goldFont").locator(".tm-fm-dot")).toHaveCount(1);
    await expect(slotChip(page, "bigFont").locator(".tm-fm-dot")).toHaveCount(0);
    await pickFont(page, "bigFont");
    await expect(effectsOn).toHaveText("bigFont · 2 on");
    await expect.poll(picture).toBe(bigBefore);

    // One step back and the gold font has its own effects again.
    await page.keyboard.press("Control+z");
    await pickFont(page, "goldFont");
    await expect(fxRow(page, "bevelEmboss").locator('input[type="checkbox"]')).not.toBeChecked();
    await expect(fxRow(page, "dropShadow").locator('input[type="checkbox"]')).toBeChecked();
    await expect.poll(picture).toBe(goldBefore);
    await expect(configPill(page)).toContainText("Not saved yet");

    // Mass FX lists the style that was saved here, and takes it.
    await toolButton(page, "massFx").click();
    const editor = page.locator(".tm-fx-style");
    const gradient = editor.getByRole("checkbox", { name: "Switch Gradient Overlay on or off" });
    await expect(gradient).not.toBeChecked();
    await editor.getByRole("button", { name: "Saved Styles…" }).click();
    await expect(styles).toContainText("Mass FX, Icon FX, Menu Maker and Font Maker share these styles.");
    await styles.locator("[data-style]", { hasText: "Gold letters" }).getByRole("button", { name: "Apply" }).click();
    await expect(styles).toHaveCount(0);
    await expect(gradient).toBeChecked();
    await expect(editor.getByRole("checkbox", { name: "Switch Stroke on or off" })).toBeChecked();
    await expect(editor.getByRole("checkbox", { name: "Switch Drop Shadow on or off" })).toBeChecked();
  });

  test("a run writes the three fonts at the three qualities, and a level font only once it is added", async ({
    page,
  }) => {
    await openFontMaker(page);
    await bar(page, "generate").click();
    const run = dialog(page, "font-maker-generate");
    await expect(run.locator("[data-files]")).toHaveAttribute("data-files", "18");
    await expect(run.locator("[data-files] tbody tr")).toHaveCount(9);
    await expect(run.locator("[data-files]")).not.toContainText("gjFont");
    await expect(run.locator('[data-generate="untouched"]')).toContainText("gjFont01–gjFont59 are not in this session");
    await run.locator('[data-generate="start"]').click();
    await expect(run.locator('[data-generate="report"]')).toBeVisible();
    await expect(run.locator(".tm-mm-stats")).toContainText("18");
    await expect(run.locator('[data-generate="report"]')).toContainText("/font-maker/output/");
    await run.locator('[data-generate="done"]').click();

    await fontMaker(page).locator('[data-strip="add"]').click();
    const add = dialog(page, "font-maker-add-slot");
    await expect(add.locator('[role="radio"]')).toHaveCount(59);
    await expect(add.locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
    await expect(add.locator('[data-add-slot="add"]')).toBeDisabled();
    await add.locator('[data-slot="gjFont05"]').click();
    await add.locator('[data-add-slot="add"]').click();
    await expect(slotChip(page, "gjFont05")).toBeVisible();
    await expect(bar(page, "summary")).toHaveText("4 fonts · SD · HD · UHD");

    await bar(page, "generate").click();
    await expect(run.locator("[data-files]")).toHaveAttribute("data-files", "24");
    await expect(run.locator("[data-files]")).toContainText("gjFont05-uhd.fnt");
  });

  test("a run can be stopped", async ({ page }) => {
    await openFontMaker(page);
    await bar(page, "generate").click();
    const run = dialog(page, "font-maker-generate");
    await run.locator('[data-generate="start"]').click();
    await run.getByRole("button", { name: "Cancel" }).click();
    await expect(run).toContainText("The run was cancelled. Nothing was written.");
    await expect(run.locator('[data-generate="start"]')).toBeEnabled();
  });

  test("a config that is saved and opened again has every font as it was", async ({ page }) => {
    await openFontMaker(page);
    await setSize(page, 100);
    await pickFont(page, "chatFont");
    await fontMaker(page).locator(".tm-fm-center textarea").fill("hello there");
    await fontPane(page).locator('[data-preset="gold"]').click();
    await fontMaker(page).locator('[data-strip="add"]').click();
    await dialog(page, "font-maker-add-slot").locator('[data-slot="gjFont12"]').click();
    await dialog(page, "font-maker-add-slot").locator('[data-add-slot="add"]').click();
    await expect(slotChip(page, "gjFont12")).toBeVisible();

    await saveAs(page, "neon-harbor");
    await expect(configPill(page)).toContainText("neon-harbor.tm2font");
    await expect(configPill(page)).toHaveAttribute("data-config-state", "saved");
    await expect(bar(page, "save")).toBeDisabled();

    // A new session, then the config again.
    await bar(page, "new").click();
    await expect(dialog(page, "font-maker-unsaved")).toHaveCount(0);
    await expect(fontMaker(page).locator(".tm-fm-chips [data-slot]")).toHaveCount(3);
    await expect(sizeField(page)).toHaveValue("128");

    await bar(page, "open").click();
    const open = dialog(page, "font-maker-open");
    await open.locator('[data-recent="neon-harbor.tm2font"] .tm-fm-recent-main').dblclick();
    await expect(open).toHaveCount(0);
    await expect(fontMaker(page).locator(".tm-fm-chips [data-slot]")).toHaveCount(4);
    await expect(sizeField(page)).toHaveValue("100");
    await pickFont(page, "chatFont");
    await expect(fontMaker(page).locator(".tm-fm-center textarea")).toHaveValue("hello there");
    await expect(fontPane(page).locator('[data-preset="gold"]')).toHaveAttribute("aria-pressed", "true");
    await expect(effectsPane(page).locator("[data-effects-on]")).toHaveText("chatFont · 3 on");
    await expect(configPill(page)).toHaveAttribute("data-config-state", "saved");

    // A change and Ctrl+S: the same file, without a window.
    await setSize(page, 60);
    await expect(configPill(page)).toHaveAttribute("data-config-state", "unsaved");
    await page.keyboard.press("Control+s");
    await expect(configPill(page)).toHaveAttribute("data-config-state", "saved");
    await expect(dialog(page, "font-maker-save-as")).toHaveCount(0);
  });

  test("unsaved changes are asked about before a new session takes their place", async ({ page }) => {
    await openFontMaker(page);
    await setSize(page, 100);
    await bar(page, "new").click();
    const ask = dialog(page, "font-maker-unsaved");
    await expect(ask).toContainText("Save changes before starting a new config?");
    await ask.getByRole("button", { name: "Cancel" }).click();
    await expect(sizeField(page)).toHaveValue("100");

    await bar(page, "new").click();
    await ask.locator('[data-unsaved="discard"]').click();
    await expect(sizeField(page)).toHaveValue("128");
    await expect(configPill(page)).toContainText("Not saved yet");
  });

  test("a font that is not installed is asked about, and its slot is not generated without one", async ({ page }) => {
    await openFontMaker(page);
    await bar(page, "open").click();
    await dialog(page, "font-maker-open").getByRole("button", { name: "Choose File…" }).click();
    const missing = dialog(page, "font-maker-missing");
    await expect(missing).toContainText("bigFont uses “Baloo 2”, which is not installed on this computer.");
    await missing.locator('[data-missing="later"]').click();

    await expect(slotChip(page, "bigFont")).toContainText("Not installed");
    await expect(stage(page)).toHaveAttribute("data-stage", "missing");
    await bar(page, "generate").click();
    const run = dialog(page, "font-maker-generate");
    await expect(run.locator('[data-generate-missing="bigFont"]')).toBeVisible();
    await expect(run.locator('[data-generate="start"]')).toBeDisabled();
    await run.getByText("Close", { exact: true }).click();

    // The other fonts of the config are drawn as always.
    await pickFont(page, "goldFont");
    await drawn(page);
    await pickFont(page, "bigFont");
    await stage(page).getByRole("button", { name: "Replace…" }).click();
    await expect(missing.locator('[data-missing="replacement"]')).toHaveText("Lilita One");
    await missing.locator('[data-missing="use"]').click();
    await drawn(page);
    await expect(fontPane(page).locator("[data-font-family]")).toHaveAttribute("data-font-family", "Lilita One");
    // Only the font changed: the size the config had is kept.
    await expect(sizeField(page)).toHaveValue("120");
    await bar(page, "generate").click();
    await expect(run.locator('[data-generate="start"]')).toBeEnabled();
  });

  test("another tool and back keeps the session, and loading the page again asks", async ({ page }) => {
    await openFontMaker(page);
    await setSize(page, 90);
    await viewTab(page, "atlas").click();
    await drawn(page);

    await toolButton(page, "menuMaker").click();
    await expect(fontMaker(page)).toHaveCount(0);
    await toolButton(page, "fontMaker").click();
    await expect(fontMaker(page)).toHaveAttribute("data-status", "ready");
    await expect(viewTab(page, "atlas")).toHaveAttribute("aria-selected", "true");
    await expect(sizeField(page)).toHaveValue("90");

    // The browser's own question while the session has changes. "Stay" keeps the page.
    const asked = page.waitForEvent("dialog");
    await page.close({ runBeforeUnload: true });
    const question = await asked;
    expect(question.type()).toBe("beforeunload");
    await question.dismiss();
    await expect(sizeField(page)).toHaveValue("90");
  });

  test("the screen speaks the language of the app", async ({ page }) => {
    await openFontMaker(page, { language: "Deutsch" });
    await expect(bar(page, "generate")).toContainText("Erzeugen");
    await expect(fontMaker(page).locator('[data-strip="untouched"]')).toContainText("gjFont01–gjFont59");
    await expect(viewTab(page, "atlas")).toHaveText("Atlas");
    await bar(page, "generate").click();
    await expect(dialog(page, "font-maker-generate").locator("[data-files]")).toContainText("bigFont-uhd.fnt");
    // Nothing on the screen or in the window was left in English.
    const english = ["Generate", "Sample text", "Starter presets", "Where to write", "Unsaved changes"];
    const text = (await page.locator("body").innerText()).toLowerCase();
    expect(english.filter((phrase) => text.includes(phrase.toLowerCase()))).toEqual([]);
  });

  test("fits a small window: the panes stay on screen and the stage keeps its picture", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 720 });
    await openFontMaker(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const picture = await stage(page).locator("img").boundingBox();
    const pane = await stage(page).boundingBox();
    expect(picture && pane && picture.x >= pane.x - 1 && picture.x + picture.width <= pane.x + pane.width + 1).toBe(
      true,
    );
    await expect(bar(page, "generate")).toBeVisible();
  });
});
