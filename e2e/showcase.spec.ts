/**
 * Showcase in a real browser: the way in from the Library, what its controls send to the engine,
 * and that menus and buttons are inside the window. The engine is the stand-in of
 * `scripts/perf/ui-mock.mjs` with Showcase's own commands added; its pictures are drawn on a
 * canvas here. What the real engine draws is covered by the tests in `src-tauri/src/core/showcase`.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { installMock, mockData } from "../scripts/perf/ui-mock.mjs";

const PACKS_DIR = "/fixture/packs";
const PACK_NAMES = ["Neon Night", "Paper Cut", "Ocean Glass"];
const PACK_DIR = `${PACKS_DIR}/Ocean Glass`;
const SAVED = "/home/player/Pictures/ocean.jpg";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36";

type Call = { command: string; args: Record<string, unknown> };
type TestWindow = Window & {
  __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
  __perf: { emit: (event: string, payload: unknown) => void };
  __calls: Call[];
};
type Scene = {
  packsDir: string;
  saved: string;
  /** False: no Geometry Dash on this computer. */
  compared: boolean;
  /** The first scan sends its progress and then waits until it is stopped. */
  waits: boolean;
  language: string;
};

function addShowcase({ packsDir, saved, compared, waits, language }: Scene): void {
  const page = window as unknown as TestWindow;
  const engine = page.__TAURI_INTERNALS__;
  const invoke = engine.invoke.bind(engine);
  const SIZES: Record<string, [number, number]> = {
    fullSheet: [1920, 2400],
    thumbnail: [1280, 720],
    square: [1080, 1080],
    tall: [1080, 1920],
  };
  let stop: ((reason: string) => void) | null = null;
  let wait = waits;
  let turn = 0;
  const draw = (width: number, height: number, color: string, title: string): string => {
    const canvas = document.createElement("canvas");
    canvas.width = width / 4;
    canvas.height = height / 4;
    const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
    pen.fillStyle = color;
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.fillStyle = "#fff";
    pen.font = "24px sans-serif";
    pen.fillText(title, 16, 40);
    return canvas.toDataURL("image/png");
  };
  const own: Record<string, (args: Record<string, unknown>) => unknown> = {
    library_pack_of_folder: ({ dir }) =>
      String(dir).startsWith(`${packsDir}/`) ? String(dir).split("/").slice(0, 4).join("/") : null,
    android_check_all_files_access: () => true,
    "plugin:dialog|save": () => saved,
    showcase_begin: () => (turn += 1),
    showcase_scan: async ({ packDir }) => {
      if (wait) {
        wait = false;
        page.__perf.emit("showcase-progress", { stage: "reading", done: 120, total: 480 });
        await new Promise((_, reject) => (stop = reject));
      }
      return {
        packDir,
        name: String(packDir).split("/").pop(),
        author: "Demo",
        hasPackImage: false,
        compared,
        icons: [{ kind: "cube", count: 4 }],
        buttons: 12,
        sprites: 6,
        fonts: ["bigFont"],
        backgrounds: 0,
        grounds: 0,
        unchanged: compared ? 31 : 0,
        unreadable: [],
      };
    },
    showcase_cancel: () => {
      stop?.("operation cancelled");
      return null;
    },
    showcase_close: () => null,
    showcase_open_folder: () => null,
    get_app_settings: async () => ({ ...((await invoke("get_app_settings")) as object), language }),
    showcase_preview: ({ options }) => {
      const { preset, background, title } = options as {
        preset: string;
        background: { color: string };
        title: string;
      };
      const [width, height] = SIZES[preset];
      return {
        dataUrl: draw(width, height, background.color, title),
        sizes: [100, 150, 200].map((scale) => ({
          scale,
          width: (width * scale) / 100,
          height: (height * scale) / 100,
        })),
        lacksPackBackground: false,
      };
    },
    showcase_export: ({ request }) => ({
      path: (request as { dest: string }).dest,
      width: 1920,
      height: 1080,
      bytes: 700_000,
    }),
  };
  page.__calls = [];
  engine.invoke = async (command, args = {}) => {
    page.__calls.push({ command, args });
    return own[command] ? structuredClone(await own[command](args)) : invoke(command, args);
  };
}

async function openApp(page: Page, scene: Partial<Scene> = {}): Promise<void> {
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
  await page.addInitScript(addShowcase, {
    packsDir: PACKS_DIR,
    saved: SAVED,
    compared: true,
    waits: false,
    language: "en",
    ...scene,
  });
  await page.goto("/");
}

const item = (page: Page, name: string): Locator => page.getByRole("menuitem", { name, exact: true });
const picture = (page: Page): Locator => page.getByTestId("showcase").getByRole("img");
const callsTo = (page: Page, command: string): Promise<Record<string, unknown>[]> =>
  page.evaluate(
    (wanted) =>
      (window as unknown as TestWindow).__calls
        .filter((call) => call.command === wanted)
        .map(({ args }) => args),
    command,
  );

async function openShowcase(page: Page): Promise<void> {
  await page.locator('.tm-dock [data-tool-id="showcase"]').click();
  await expect(page.getByTestId("showcase")).toBeVisible();
}

async function choosePack(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "From the library" }).click();
  await page.getByRole("option", { name }).click();
}

/** The whole of it is inside the window, and nothing lies over its middle. */
async function expectReachable(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeInViewport({ ratio: 1 });
  const onTop = await target.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return hit !== null && (node.contains(hit) || hit.contains(node));
  });
  expect(onTop).toBe(true);
}

test("a pack sent from the Library is drawn at once, changed, and saved as a picture", async ({ page }) => {
  await openApp(page);
  await page.locator('[data-tool-id="texturePackInstaller"]').first().click();
  await page.getByRole("tab", { name: "Library" }).click();
  await page
    .locator(".tm-pack-library-card", { hasText: "Ocean Glass" })
    .locator(".tm-pack-library-card-main")
    .click({ button: "right" });
  await item(page, "Send to tool").hover();
  await item(page, "Showcase").click();

  await expect(picture(page)).toBeVisible();
  await expect(picture(page)).toHaveAttribute("alt", "Showcase of Ocean Glass");
  expect(await callsTo(page, "showcase_scan")).toEqual([{ turn: 1, packDir: PACK_DIR }]);
  await expect(page.getByText("31 pieces look the same as in your Geometry Dash")).toBeVisible();
  // Showcase changes no pack, so it has no backup choice.
  await expect(page.getByRole("radiogroup", { name: "Back up the pack first" })).toHaveCount(0);

  await page.getByRole("radio", { name: "Thumbnail" }).click();
  await page.getByText("Buttons (12)").click();
  await page.getByText("Watermark", { exact: true }).click();
  await expect
    .poll(async () => (await callsTo(page, "showcase_preview")).pop())
    .toMatchObject({
      options: {
        preset: "thumbnail",
        sections: ["icons", "sprites", "fonts", "backgrounds", "grounds"],
        title: "Ocean Glass",
        watermark: false,
      },
    });

  await page.getByRole("radio", { name: "JPG" }).click();
  await page.getByRole("button", { name: "Size in pixels" }).click();
  await page.getByRole("option", { name: "1920 × 1080" }).click();
  await page.getByRole("button", { name: "Export…" }).click();
  await expect(page.getByText("Saved ocean.jpg (1920 × 1080, 0.7 MB)")).toBeVisible();
  const [{ request }] = await callsTo(page, "showcase_export");
  expect(request).toMatchObject({
    dest: SAVED,
    format: "jpg",
    scale: 150,
    options: { preset: "thumbnail", watermark: false },
  });
});

test("the options and the pack are still there after a look at another tool", async ({ page }) => {
  await openApp(page);
  await openShowcase(page);
  await expect(page.getByText("Choose a pack to make a picture of what it changes.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Export…" })).toBeDisabled();
  await choosePack(page, "Paper Cut");
  await expect(picture(page)).toBeVisible();
  await page.getByRole("radio", { name: "Square" }).click();
  await page.getByRole("textbox").nth(1).fill("My title");

  await page.locator('.tm-dock [data-tool-id="massFx"]').click();
  await expect(page.getByTestId("showcase")).toHaveCount(0);
  await openShowcase(page);
  await expect(picture(page)).toHaveAttribute("alt", "Showcase of My title");
  await expect(page.getByRole("radio", { name: "Square" })).toBeChecked();
});

test("a long scan shows how far it is and can be stopped", async ({ page }) => {
  await openApp(page, { waits: true });
  await openShowcase(page);
  await choosePack(page, "Neon Night");
  await expect(page.getByText("Reading the pack: 120 of 480")).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("Reading was stopped.")).toBeVisible();
  await page.getByRole("button", { name: "Read again" }).click();
  await expect(picture(page)).toBeVisible();
});

test("without Geometry Dash the page says so and leads to the settings", async ({ page }) => {
  await openApp(page, { compared: false });
  await openShowcase(page);
  await choosePack(page, "Neon Night");
  await expect(page.getByText("Geometry Dash was not found")).toBeVisible();
  await expect(picture(page)).toBeVisible();
  await page.getByRole("button", { name: "Open Settings" }).click();
  await expect(page.getByTestId("showcase")).toHaveCount(0);
});

test("Stop works in the pause before the scan, and no scan follows", async ({ page }) => {
  await openApp(page);
  await openShowcase(page);
  // The page waits for a pause in the typing. The clock stands still, so the pause does not end.
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await page.getByPlaceholder("C:/path/to/texturepack").fill(PACK_DIR);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("Reading was stopped.")).toBeVisible();
  await page.clock.runFor(1000);
  expect(await callsTo(page, "showcase_scan")).toEqual([]);
});

test("the message about a saved picture goes when the picture changes", async ({ page }) => {
  await openApp(page);
  await openShowcase(page);
  await choosePack(page, "Ocean Glass");
  await expect(picture(page)).toBeVisible();
  await page.getByRole("button", { name: "Export…" }).click();
  await expect(page.getByText("Saved ocean.jpg")).toBeVisible();
  await page.getByRole("button", { name: "Open folder" }).click();
  await expect.poll(() => callsTo(page, "showcase_open_folder")).toHaveLength(1);
  await page.getByRole("radio", { name: "Square" }).click();
  await expect(page.getByText("Saved ocean.jpg")).toHaveCount(0);
});

for (const language of ["en", "de", "fr", "ja", "ko", "ru", "zh"]) {
  test(`the names of the contents break between words only (${language})`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 640 });
    await openApp(page, { language });
    await openShowcase(page);
    await page.locator(".tm-sc .tm-app-select button, .tm-sc button[aria-haspopup]").first().click();
    await page.getByRole("option", { name: "Ocean Glass" }).click();
    await expect(picture(page)).toBeVisible();
    // Each word, and the count after it, is on one line.
    const broken = await page.locator(".tm-sc-checks .tm-chk-lab").evaluateAll((labels) =>
      labels.flatMap((label) => {
        const node = label.firstChild as Text;
        return [...node.data.matchAll(/[^\s（(]+/g)]
          .filter((word) => {
            const range = document.createRange();
            range.setStart(node, word.index);
            range.setEnd(node, word.index + word[0].length);
            return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1;
          })
          .map((word) => word[0]);
      }),
    );
    expect(broken).toEqual([]);
  });
}

test("every menu and button can be reached in the smallest window", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await openApp(page);
  await openShowcase(page);
  await page.getByRole("button", { name: "From the library" }).click();
  for (const name of PACK_NAMES) {
    await expectReachable(page, page.getByRole("option", { name }));
  }
  await page.getByRole("option", { name: "Neon Night" }).click();
  await expect(picture(page)).toBeVisible();
  await expectReachable(page, page.getByRole("button", { name: "Export…" }));
  await page.getByRole("button", { name: "Size in pixels" }).click();
  for (const option of await page.getByRole("option").all()) {
    await expectReachable(page, option);
  }
  await page.keyboard.press("Escape");

  // The options scroll in their own column, and the page itself is not wider than the window.
  await page.getByText("Glow", { exact: true }).scrollIntoViewIfNeeded();
  await expectReachable(page, page.getByText("Glow", { exact: true }));
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test.describe("on a phone", () => {
  test.use({ userAgent: ANDROID, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("there is no Showcase, in the list of tools or in the menu of a pack", async ({ page }) => {
    await openApp(page);
    const installer = page.getByText("Texture Pack Installer", { exact: true }).first();
    await expect(installer).toBeVisible();
    await expect(page.getByText("Showcase", { exact: true })).toHaveCount(0);
    await installer.click();
    await page.getByRole("tab", { name: "Library" }).click();
    await page.locator(".tm-pack-library-card-more").last().tap();
    await item(page, "Send to tool").tap();
    await expect(item(page, "Porter")).toBeVisible();
    await expect(item(page, "Showcase")).toHaveCount(0);
  });
});
