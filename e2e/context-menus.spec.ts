/**
 * The right-click menus of the Library and of a pack's sprites, in a real browser: where the menus
 * are, what the keys do, and what reaches the engine. The engine is the stand-in of
 * `scripts/perf/ui-mock.mjs` with a few packs, and no other app is ever started.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { installMock, mockData } from "../scripts/perf/ui-mock.mjs";

const PACKS_DIR = "/fixture/packs";
const PACK_NAMES = ["Neon Night", "Paper Cut", "Ocean Glass"];
const PACK_DIR = `${PACKS_DIR}/Ocean Glass`;
const SHEET = { path: "GJ_GameSheet03-uhd.plist", image: "GJ_GameSheet03-uhd.png" };
const SAVED = "/home/player/sprites/picked.png";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36";

type Call = { command: string; args: Record<string, unknown> };
type TestWindow = Window & {
  __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
  __calls: Call[];
};

/** The commands that the stand-in engine does not have, and a list of every call. */
type StandInData = { packsDir: string; sheet: typeof SHEET; saved: string };

function addCommands({ packsDir, sheet, saved }: StandInData): void {
  const page = window as unknown as TestWindow;
  const engine = page.__TAURI_INTERNALS__;
  const invoke = engine.invoke.bind(engine);
  const own: Record<string, (args: Record<string, unknown>) => unknown> = {
    browse_pack_sprites: () => ({
      sheets: [
        { ...sheet, name: "GJ_GameSheet03-uhd", folder: "", spriteNames: ["GJ_playBtn_001.png", "GJ_lock_001.png"] },
      ],
      images: ["GJ_gradientBG-uhd.png"],
      unreadable: [],
    }),
    pack_sprite_thumbs: ({ sprites }) => (sprites as unknown[]).map(() => null),
    library_pack_of_folder: ({ dir }) =>
      String(dir).startsWith(`${packsDir}/`) ? String(dir).split("/").slice(0, 4).join("/") : null,
    list_image_editors: () => ({
      detected: [
        { id: "photoshop", name: "Photoshop" },
        { id: "gimp", name: "GIMP" },
      ],
      custom: null,
    }),
    "plugin:dialog|save": () => saved,
    save_pack_sprite: ({ outputPath }) => outputPath,
    android_save_file: () => ({ path: saved, needsCommit: true }),
    android_commit_save: () => null,
    android_check_all_files_access: () => true,
  };
  page.__calls = [];
  engine.invoke = async (command, args = {}) => {
    page.__calls.push({ command, args });
    return own[command] ? structuredClone(own[command](args)) : invoke(command, args);
  };
}

async function openLibrary(page: Page): Promise<void> {
  const data = mockData();
  const [sample] = data.packs;
  data.packs = PACK_NAMES.map((name, index) => ({
    ...sample,
    id: `demo.pack-${index}`,
    folderName: name,
    path: `${PACKS_DIR}/${name}`,
    metadata: { ...sample.metadata, id: `demo.pack-${index}`, name },
  }));
  await page.addInitScript(installMock, data);
  await page.addInitScript(addCommands, { packsDir: PACKS_DIR, sheet: SHEET, saved: SAVED });
  await page.goto("/");
  const phone = page.getByText("Texture Pack Installer", { exact: true }).first();
  await page.locator('[data-tool-id="texturePackInstaller"]').or(phone).first().click();
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(card(page, "Ocean Glass")).toBeVisible();
}

const card = (page: Page, name: string): Locator =>
  page.locator(".tm-pack-library-card", { hasText: name }).locator(".tm-pack-library-card-main");
const sprite = (page: Page, name: string): Locator =>
  page.locator(".tm-pack-sprite-cell", { hasText: name });
const item = (page: Page, name: string): Locator => page.getByRole("menuitem", { name, exact: true });
const callsTo = (page: Page, command: string): Promise<Record<string, unknown>[]> =>
  page.evaluate(
    (wanted) =>
      (window as unknown as TestWindow).__calls
        .filter((call) => call.command === wanted)
        .map(({ args }) => args),
    command,
  );

async function expectInsideWindow(page: Page, menu: Locator): Promise<void> {
  const box = await menu.boundingBox();
  const size = page.viewportSize();
  expect(box && size).toBeTruthy();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(size!.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(size!.height);
}

test("a pack is sent to a tool with the keyboard only, and its run gets the folder twice", async ({ page }) => {
  await openLibrary(page);
  await card(page, "Ocean Glass").focus();
  await page.keyboard.press("Shift+F10");
  await expect(item(page, "Browse sprites")).toBeFocused();
  await page.keyboard.press("s");
  await expect(item(page, "Send to tool")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(item(page, "Glow Maker")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(item(page, "Glow Maker")).toHaveCount(0);
  await expect(item(page, "Send to tool")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("m");
  await page.keyboard.press("m");
  await expect(item(page, "Merger")).toBeFocused();
  await page.keyboard.press("Enter");

  const paths = page.locator(".tm-tool-main .tm-fld-path input");
  await expect(paths).toHaveCount(2);
  await expect(paths.nth(0)).toHaveValue(PACK_DIR);
  await expect(paths.nth(1)).toHaveValue(PACK_DIR);
  const backup = page.getByRole("radiogroup", { name: "Back up the pack first" });
  await expect(backup).toBeInViewport();
  await expect(backup.getByRole("radio", { name: "Default (on)" })).toBeChecked();

  await page.getByRole("button", { name: "Run Operation" }).click();
  await expect.poll(async () => (await callsTo(page, "run_operation")).length).toBe(1);
  const [{ request }] = await callsTo(page, "run_operation");
  expect(request).toMatchObject({ kind: "merger", inputDir: PACK_DIR, outputDir: PACK_DIR });
});

test("a sprite's sheet opens in a chosen editor, and the page names no file or program path", async ({ page }) => {
  await openLibrary(page);
  await card(page, "Ocean Glass").click({ button: "right" });
  await item(page, "Browse sprites").click();
  const sprite = page.locator(".tm-pack-sprite-tile", { hasText: "GJ_lock_001.png" });
  await sprite.click({ button: "right" });
  const menu = page.getByRole("menu").first();
  await expect(menu).toContainText(SHEET.image);
  await item(page, "Open in…").hover();
  await item(page, "GIMP").click();
  await expect(page.getByRole("status").filter({ hasText: "GIMP" })).toContainText(SHEET.image);
  expect(await callsTo(page, "open_pack_image")).toEqual([
    { packDir: PACK_DIR, sprite: { sheet: SHEET.path, name: "GJ_lock_001.png" }, editor: "gimp" },
  ]);

  // The last used editor is the first item now.
  await page.keyboard.press("Shift+F10");
  await expect(item(page, "Open in GIMP")).toBeFocused();
});

test("one menu opens a sprite in an editor or saves it, and the button on it saves too", async ({ page }) => {
  await openLibrary(page);
  await card(page, "Ocean Glass").click({ button: "right" });
  await item(page, "Browse sprites").click();
  const play = sprite(page, "GJ_playBtn_001.png");
  await play.click({ button: "right" });
  await expect(page.getByRole("menu")).toHaveCount(1);
  await expect(page.getByRole("menuitem")).toHaveText(["Open in Photoshop", "Open in…", "Save as PNG…"]);
  await item(page, "Save as PNG…").click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByText("Saved picked.png")).toBeVisible();

  const lock = sprite(page, "GJ_lock_001.png");
  const button = lock.getByRole("button", { name: "Save GJ_lock_001.png as PNG…" });
  await expect(button).toHaveCSS("opacity", "0");
  await lock.hover();
  await expect(button).toHaveCSS("opacity", "1");
  await button.click();
  await expect.poll(async () => (await callsTo(page, "save_pack_sprite")).length).toBe(2);

  // With the keyboard: the arrows choose the sprite, and Tab goes on to its button.
  await play.locator(".tm-pack-sprite-tile").focus();
  await page.mouse.move(0, 0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await callsTo(page, "save_pack_sprite")).length).toBe(3);
  await page.keyboard.press("Shift+F10");
  await page.keyboard.press("End");
  await expect(item(page, "Save as PNG…")).toBeFocused();

  const args = (name: string) => ({ packDir: PACK_DIR, sprite: { sheet: SHEET.path, name }, outputPath: SAVED });
  expect(await callsTo(page, "save_pack_sprite")).toEqual(
    ["GJ_playBtn_001.png", "GJ_lock_001.png", "GJ_lock_001.png"].map(args),
  );
  expect(await callsTo(page, "open_pack_image")).toEqual([]);
});

test("a pack found by its name has the whole menu, and is the one that is sent", async ({ page }) => {
  await openLibrary(page);
  await card(page, "Neon Night").click();
  await page.getByLabel("Search packs").fill("ocean");
  await expect(page.locator(".tm-pack-library-card")).toHaveCount(1);
  await card(page, "Ocean Glass").click({ button: "right" });
  await expectInsideWindow(page, page.getByRole("menu").first());
  await item(page, "Send to tool").hover();
  await item(page, "Porter").click();
  const paths = page.locator(".tm-tool-main .tm-fld-path input");
  await expect(paths.nth(0)).toHaveValue(PACK_DIR);
  await expect(paths.nth(1)).toHaveValue(PACK_DIR);
});

test("a menu opened with a key keeps the focus where a mouse rests on it", async ({ page }) => {
  await openLibrary(page);
  const box = await card(page, "Neon Night").boundingBox();
  // Inside the menu that opens for this card, on an item further down.
  await page.mouse.move(box!.x + 60, box!.y + 160);
  await card(page, "Neon Night").focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.waitForTimeout(300);
  await expect(item(page, "Browse sprites")).toBeFocused();
  await page.mouse.move(box!.x + 62, box!.y + 162);
  await expect(item(page, "Browse sprites")).not.toBeFocused();
});

test("both menus stay inside a small window", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await openLibrary(page);
  await card(page, "Ocean Glass").scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const target = [...document.querySelectorAll(".tm-pack-library-card-main")].pop();
    const event = { bubbles: true, cancelable: true, clientX: 1018, clientY: 634 };
    target?.dispatchEvent(new MouseEvent("contextmenu", event));
  });
  const menus = page.getByRole("menu");
  await expectInsideWindow(page, menus.first());
  await item(page, "Send to tool").hover();
  await expect(menus).toHaveCount(2);
  await expectInsideWindow(page, menus.nth(1));
});

test.describe("on a phone", () => {
  test.use({ userAgent: ANDROID, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the tools replace the menu, without the ones that need a computer", async ({ page }) => {
    await openLibrary(page);
    await page.locator(".tm-pack-library-card-more").last().tap();
    await item(page, "Send to tool").tap();
    await expect(page.getByRole("menu")).toHaveCount(1);
    await expect(item(page, "Porter")).toBeVisible();
    await expect(item(page, "Upscaler")).toHaveCount(0);
    await expect(item(page, "Converter")).toHaveCount(0);
    await item(page, "Porter").tap();
    await expect(page.getByRole("radiogroup", { name: "Back up the pack first" })).toBeVisible();
    await expect.poll(async () => (await callsTo(page, "library_pack_of_folder")).pop()).toEqual({ dir: PACK_DIR });
    expect(await callsTo(page, "list_image_editors")).toEqual([]);
  });

  test("a sprite has a save button that is always there, and no menu", async ({ page }) => {
    await openLibrary(page);
    await page.locator(".tm-pack-library-card-more").last().tap();
    await item(page, "Browse sprites").tap();
    const button = page.getByRole("button", { name: "Save GJ_lock_001.png as PNG…" });
    await expect(button).toHaveCSS("opacity", "1");
    await sprite(page, "GJ_lock_001.png").dispatchEvent("contextmenu");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await button.tap();
    await expect(page.getByText("Saved picked.png")).toBeVisible();
    expect(await callsTo(page, "save_pack_sprite")).toEqual([
      { packDir: PACK_DIR, sprite: { sheet: SHEET.path, name: "GJ_lock_001.png" }, outputPath: SAVED },
    ]);
  });
});
