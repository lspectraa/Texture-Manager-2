/**
 * The Audio tool in a real browser: a pack sent from the Library, a selection dragged on the
 * waveform, the sound played by the browser, and the request that reaches the engine. The engine
 * is the stand-in of `scripts/perf/ui-mock.mjs` with the commands of the tool added; every sound
 * is a tone that is made here.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { installMock, mockData } from "../scripts/perf/ui-mock.mjs";

const PACK_DIR = "/fixture/packs/Ocean Glass";
const PICKED = "/home/player/win.wav";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36";

type Call = { command: string; args: Record<string, unknown> };
type TestWindow = Window & {
  __TAURI_INTERNALS__: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
  __calls: Call[];
};
type Edit = { type: string; start: number; end: number };
type Recipe = { edits: Edit[]; normalize: { enabled: boolean; targetLufs: number } };

/** Runs in the page before the app. Each sound has 0.4 seconds at 44.1 kHz. */
function addEngine({ packDir, picked }: { packDir: string; picked: string }): void {
  const page = window as unknown as TestWindow;
  const engine = page.__TAURI_INTERNALS__;
  const invoke = engine.invoke.bind(engine);
  const rate = 44_100;
  const whole = 17_640;
  const length = (edits: Edit[]): number =>
    edits.reduce((frames, edit) => (edit.type === "trim" ? edit.end - edit.start : frames), whole);
  const sound = {
    slot: "menuLoop",
    name: "menuLoop.mp3",
    path: `${packDir}/menuLoop.mp3`,
    relative: "menuLoop.mp3",
    bytes: 9000,
    modifiedMs: 7,
    header: { format: "mp3", rate, channels: 2, seconds: 0.4 },
    caseDiffers: false,
    formatDiffers: false,
  };
  const pack = { packDir, gameFolder: "", replacements: [sound], unused: [], incomplete: false };
  const own: Record<string, (args: Record<string, unknown>) => unknown> = {
    library_pack_of_folder: () => packDir,
    "plugin:dialog|open": () => picked,
    audio_scan_pack: () => pack,
    audio_measure_file: () => ({ lufs: -9, truePeak: -0.5, seconds: 0.4 }),
    audio_analyze: ({ recipe }) => {
      const { edits, normalize } = recipe as Recipe;
      const now = { lufs: -20, truePeak: -8 };
      const gainDb = normalize.enabled ? normalize.targetLufs + 20 : 0;
      return {
        format: "wav",
        rate,
        channels: 2,
        sourceFrames: whole,
        source: now,
        frames: length(edits),
        edited: now,
        result: { lufs: -20 + gainDb, truePeak: -8 + gainDb },
        gainDb,
        peakLimited: false,
        copied: false,
      };
    },
    audio_waveform: ({ edits, columns }) => ({
      frames: length(edits as Edit[]),
      rate,
      channels: 2,
      start: 0,
      end: length(edits as Edit[]),
      peaks: Array.from({ length: Number(columns) }, () => [-600, 600]).flat(),
    }),
    audio_pcm: ({ start, end }) =>
      Int16Array.from({ length: (Number(end) - Number(start)) * 2 }, (_, index) => Math.sin(index / 30) * 300).buffer,
    audio_write: () => ({
      backedUp: true,
      pack,
      sounds: [{ slot: "endStart_02", outcome: "written", loudness: { lufs: -14, truePeak: -2 }, peakLimited: false }],
    }),
  };
  page.__calls = [];
  engine.invoke = async (command, args = {}) => {
    page.__calls.push({ command, args: structuredClone(args) });
    return own[command] ? structuredClone(own[command](args)) : invoke(command, args);
  };
}

async function openWithPack(page: Page): Promise<void> {
  const data = mockData();
  const [sample] = data.packs;
  data.packs = [
    { ...sample, folderName: "Ocean Glass", path: PACK_DIR, metadata: { ...sample.metadata, name: "Ocean Glass" } },
  ];
  await page.addInitScript(installMock, data);
  await page.addInitScript(addEngine, { packDir: PACK_DIR, picked: PICKED });
  await page.goto("/");
  const phone = page.getByText("Texture Pack Installer", { exact: true }).first();
  await page.locator('[data-tool-id="texturePackInstaller"]').or(phone).first().click();
  await page.getByRole("tab", { name: "Library" }).click();
  await page.locator(".tm-pack-library-card-main").first().waitFor();
}

const item = (page: Page, name: string): Locator => page.getByRole("menuitem", { name, exact: true });
const row = (page: Page, slot: string): Locator => page.locator(`.tm-au-row[data-audio-slot="${slot}"]`);
const play = (page: Page): Locator => page.locator("[data-audio-play]");
const lastArgs = (page: Page, command: string): Promise<Record<string, unknown> | undefined> =>
  page.evaluate(
    (wanted) => (window as unknown as TestWindow).__calls.filter((call) => call.command === wanted).pop()?.args,
    command,
  );

/** Every slider shows its value beside the label: whole, and not on the filled part of the track. */
async function expectReadableSliders(page: Page, count: number): Promise<void> {
  const sliders = page.locator(".tm-au .tm-sld-c");
  await expect(sliders).toHaveCount(count);
  const problems = await sliders.evaluateAll((nodes) =>
    nodes.flatMap((node) => {
      const box = (selector: string): DOMRect => (node.querySelector(selector) as HTMLElement).getBoundingClientRect();
      const [slider, label, value, track] = [node.getBoundingClientRect(), box(".tm-sld-lab"), box(".tm-sld-val"), box(".tm-meter")];
      const name = `${node.querySelector(".tm-sld-lab")?.textContent}: ${node.querySelector(".tm-sld-val")?.textContent}`;
      const readable =
        value.width > 20 && value.left >= label.right && value.right <= slider.right + 0.5 && value.bottom <= track.top;
      const doubled = getComputedStyle(node.querySelector(".tm-meter-badge") as HTMLElement).display !== "none";
      return readable && !doubled ? [] : [name];
    }),
  );
  expect(problems).toEqual([]);
}

test("edits a sound for a pack of the Library, plays it and writes it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openWithPack(page);
  await page.locator(".tm-pack-library-card-main").first().click({ button: "right" });
  await item(page, "Send to tool").hover();
  await item(page, "Audio").click();
  await expect(row(page, "menuLoop")).toContainText("−9.0 LUFS");

  await row(page, "endStart_02").click();
  await page.getByRole("button", { name: "Choose file…" }).click();
  await expect(page.locator('[data-audio-reading="result"]')).toContainText("−14.0 LUFS");
  await expect(page.locator('[data-audio-waveform="ready"]')).toBeVisible();

  await expectReadableSliders(page, 5);

  // The browser's own audio plays it to the end.
  await play(page).click();
  await expect(play(page)).toHaveAttribute("data-audio-play", "playing");
  await expect(play(page)).toHaveAttribute("data-audio-play", "stopped");
  expect(await lastArgs(page, "audio_pcm")).toMatchObject({ path: PICKED, start: 0, end: 17_640, gainDb: 6 });

  const stage = await page.locator(".tm-au-stage").boundingBox();
  if (!stage) {
    throw new Error("no waveform");
  }
  await page.mouse.move(stage.x + stage.width / 4, stage.y + 20);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width / 2, stage.y + 25, { steps: 4 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Keep selection" }).click();
  await expect(page.locator('[data-audio-reading="result"]')).toContainText("0.100 s");
  await page.keyboard.press("Control+z");
  await expect(page.locator('[data-audio-reading="result"]')).toContainText("0.400 s");
  await page.keyboard.press("Control+y");
  await expect(page.locator('[data-audio-reading="result"]')).toContainText("0.100 s");

  await page.locator('[data-audio-write="open"]').click();
  await expect(page.locator("[data-audio-change]")).toHaveCount(1);
  await expect(page.getByRole("radiogroup", { name: "Back up the pack first" })).toBeVisible();
  expect(await lastArgs(page, "audio_write")).toBeUndefined();
  await page.locator('[data-audio-write="start"]').click();
  await expect(page.locator('[data-audio-write="report"]')).toBeVisible();
  const { request } = (await lastArgs(page, "audio_write")) as {
    request: { packDir: string; changes: { slot: string; seen: unknown; action: { source: string; recipe: Recipe } }[] };
  };
  expect(request.packDir).toBe(PACK_DIR);
  expect(request.changes).toHaveLength(1);
  expect(request.changes[0]).toMatchObject({ slot: "endStart_02", seen: null, action: { source: PICKED } });
  const [trim] = request.changes[0].action.recipe.edits;
  expect(Math.abs(trim.start - 4410)).toBeLessThan(40);
  expect(Math.abs(trim.end - 8820)).toBeLessThan(40);
  expect(errors).toEqual([]);
});

test.describe("on a phone", () => {
  test.use({ userAgent: ANDROID, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("fits the screen, and a tap in the list opens the editor above it", async ({ page }) => {
    await openWithPack(page);
    await page.locator(".tm-pack-library-card-more").first().click();
    await item(page, "Send to tool").click();
    await item(page, "Audio").click();
    await row(page, "chest08").scrollIntoViewIfNeeded();
    await row(page, "chest08").click();
    await expect(page.getByTestId("audio-editor")).toBeInViewport();
    await expect(page.getByTestId("audio-editor")).toContainText("chest08.ogg");
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(wide).toBeLessThanOrEqual(0);
    await expect(page.locator('[data-audio-write="open"]')).toBeInViewport();
  });

  test("shows the values of the sliders, and the last sound above the bar that writes", async ({ page }) => {
    await openWithPack(page);
    await page.locator(".tm-pack-library-card-more").first().click();
    await item(page, "Send to tool").click();
    await item(page, "Audio").click();
    await expectReadableSliders(page, 2);
    await row(page, "menuLoop").click();
    await expect(page.locator('[data-audio-reading="result"]')).toBeVisible();
    await expectReadableSliders(page, 5);

    // The bar stays at the bottom while the list goes by behind it. At the end nothing is left there.
    const last = page.locator(".tm-au-list .tm-au-row").last();
    const bar = page.locator(".tm-au-foot");
    await bar.evaluate((node) => {
      for (let box = node.parentElement; box; box = box.parentElement) {
        box.scrollTop = box.scrollHeight;
      }
    });
    await expect(last).toBeInViewport({ ratio: 1 });
    const [sound, foot] = [await last.boundingBox(), await bar.boundingBox()];
    expect((sound?.y ?? Infinity) + (sound?.height ?? 0)).toBeLessThanOrEqual(foot?.y ?? 0);
  });
});
