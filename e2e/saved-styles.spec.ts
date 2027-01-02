/** One library of saved styles for Mass FX and Menu Maker, in a real browser. */
import { expect, test } from "@playwright/test";
import { dialog, inspectorTab, openApp, openMenuMaker, toolButton } from "./menuMaker";

const effectSwitch = (name: string): string => `Switch ${name} on or off`;

test("a style saved in Mass FX is applied with the keyboard, undone, and there in Menu Maker", async ({ page }) => {
  await openMenuMaker(page);
  await toolButton(page, "massFx").click();
  const editor = page.locator(".tm-fx-style");
  const stroke = editor.getByRole("checkbox", { name: effectSwitch("Stroke") });
  const bevel = editor.getByRole("checkbox", { name: effectSwitch("Bevel & Emboss") });
  // The checkbox itself is hidden behind its drawing.
  await stroke.check({ force: true });

  const open = editor.getByRole("button", { name: "Saved Styles…" });
  await open.click();
  const styles = dialog(page, "styles");
  await expect(styles.locator("[data-style]")).toHaveCount(3);
  await styles.getByPlaceholder("Style name").fill("My outline");
  await page.keyboard.press("Enter");
  await expect(styles.locator("[data-style]")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await expect(styles).toHaveCount(0);
  await expect(open).toBeFocused();

  // One of Menu Maker's own styles, with the keyboard only.
  await page.keyboard.press("Enter");
  const gold = styles.locator('[data-style="style-gold"]').getByRole("button", { name: "Apply" });
  for (let step = 0; step < 20 && !(await gold.evaluate((node) => node === document.activeElement)); step += 1) {
    await page.keyboard.press("Tab");
  }
  await expect(gold).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(styles).toHaveCount(0);
  await expect(bevel).toBeChecked();
  await page.keyboard.press("Control+z");
  await expect(bevel).not.toBeChecked();
  await expect(stroke).toBeChecked();

  await toolButton(page, "menuMaker").click();
  await inspectorTab(page, "Menu FX").click();
  await page.getByRole("button", { name: "Saved Styles…" }).click();
  await expect(styles.locator("[data-style]", { hasText: "My outline" })).toBeVisible();
});

test("the last style of Mass FX is there after a restart, and no saved style takes its place", async ({ page }) => {
  await openApp(page);
  await toolButton(page, "massFx").click();
  await page.getByRole("checkbox", { name: effectSwitch("Satin") }).check({ force: true });
  await page.getByRole("button", { name: "Saved Styles…" }).click();
  await dialog(page, "styles").getByPlaceholder("Style name").fill("Satin look");
  await page.keyboard.press("Enter");
  await expect(dialog(page, "styles").locator("[data-style]")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await page.getByRole("checkbox", { name: effectSwitch("Inner Glow") }).check({ force: true });

  await openApp(page);
  await toolButton(page, "massFx").click();
  await expect(page.getByRole("checkbox", { name: effectSwitch("Satin") })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: effectSwitch("Inner Glow") })).toBeChecked();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});
