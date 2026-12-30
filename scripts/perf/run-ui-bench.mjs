// Measures the production frontend (`dist/`) in headless Chromium with a mocked Tauri backend.
// Usage: node scripts/perf/run-ui-bench.mjs --out <results.json> [--dist dist] [--runs 7]
//        [--only substring,substring] [--shots <folder>] [--browser <chromium executable>]
//        [--profile]  prints where the script time of each case goes (build with --minify false)
//        [--icon <plist>]  a real icon sheet for the Icon FX and secondary color cases (only read)
// Every run uses a new browser context. Main-thread time comes from the Chromium
// `Performance.getMetrics` counters, so it excludes the raster and GPU work of other threads.
// See docs/processes/performance-benchmarks.md.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { installMock, mockData } from "./ui-mock.mjs";

const { values: args } = parseArgs({
  options: {
    dist: { type: "string", default: "dist" },
    out: { type: "string" },
    runs: { type: "string", default: "7" },
    only: { type: "string", default: "" },
    shots: { type: "string" },
    browser: { type: "string" },
    profile: { type: "boolean", default: false },
    icon: { type: "string" },
  },
});

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};
const VIEWPORT = { width: 1440, height: 900 };
/** Layers a robot icon draws: four parts with a glow, a secondary and a primary layer each. */
const EDITOR_LAYERS = 12;

const dist = resolve(args.dist);
const server = createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname));
  const file = join(dist, path === "/" ? "index.html" : path);
  try {
    const body = readFileSync(file);
    response.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}/`;

const data = mockData({ realIconPlist: args.icon ? resolve(args.icon) : undefined });
/** Frames of one slider drag, and the single changes a latency is the median of. */
const FX_DRAG_FRAMES = 40;
const FX_CHANGES = 5;
const browser = await chromium.launch({
  args: ["--js-flags=--expose-gc"],
  executablePath: args.browser,
});

const version = browser.version();

async function openPage({ reducedMotion = "reduce" } = {}) {
  const context = await browser.newContext({ viewport: VIEWPORT, reducedMotion });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.addInitScript(installMock, data);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  const transferred = { js: 0, css: 0, font: 0, requests: 0 };
  page.on("response", async (response) => {
    if (!response.url().startsWith(origin)) {
      return;
    }
    transferred.requests += 1;
    const extension = extname(new URL(response.url()).pathname);
    const size = Number((await response.body().catch(() => Buffer.alloc(0))).length);
    if (extension === ".js") transferred.js += size;
    if (extension === ".css") transferred.css += size;
    if (extension.startsWith(".woff")) transferred.font += size;
  });
  return { context, page, cdp, errors, transferred };
}

async function metrics(cdp) {
  const { metrics: list } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(list.map(({ name, value }) => [name, value]));
}

/** Lets pending effects, timers of up to 50 ms and one paint finish. */
async function settle(page) {
  await page.evaluate(
    () =>
      new Promise((done) => {
        setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => done())), 60);
      }),
  );
}

/** Main-thread cost of `action`, up to the moment the page is idle again. */
async function cost(session, action) {
  if (args.profile) {
    await session.cdp.send("Profiler.enable");
    await session.cdp.send("Profiler.start");
  }
  const before = await metrics(session.cdp);
  const started = performance.now();
  await action();
  const elapsedMs = performance.now() - started;
  await settle(session.page);
  if (args.profile) {
    printProfile((await session.cdp.send("Profiler.stop")).profile);
  }
  const after = await metrics(session.cdp);
  return {
    elapsedMs,
    mainThreadMs: (after.TaskDuration - before.TaskDuration) * 1000,
    scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000,
    styleLayoutMs:
      (after.LayoutDuration +
        after.RecalcStyleDuration -
        before.LayoutDuration -
        before.RecalcStyleDuration) *
      1000,
  };
}

/** Functions with the most time of their own, and with the most time including their callees. */
function printProfile({ nodes, samples, timeDeltas }) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parents = new Map(nodes.flatMap((node) => (node.children ?? []).map((id) => [id, node.id])));
  const own = new Map();
  const total = new Map();
  const add = (map, key, ms) => map.set(key, (map.get(key) ?? 0) + ms);
  const nameOf = ({ callFrame: { functionName, url, lineNumber } }) =>
    `${functionName || "(anonymous)"} ${url.split("/").pop()}:${lineNumber + 1}`;
  samples.forEach((id, index) => {
    const ms = timeDeltas[index] / 1000;
    add(own, nameOf(byId.get(id)), ms);
    const seen = new Set();
    for (let at = id; at !== undefined; at = parents.get(at)) {
      seen.add(nameOf(byId.get(at)));
    }
    seen.forEach((name) => add(total, name, ms));
  });
  for (const [title, map] of [["own", own], ["total", total]]) {
    const top = [...map].sort((a, b) => b[1] - a[1]).slice(0, 25);
    console.log(`  ${title} ms`);
    top.forEach(([name, ms]) => console.log(`  ${ms.toFixed(1).padStart(8)}  ${name}`));
  }
}

async function heapMb(session) {
  await session.page.evaluate(() => globalThis.gc?.());
  return (await metrics(session.cdp)).JSHeapUsedSize / 2 ** 20;
}

async function openHome(session) {
  await session.page.goto(origin);
  await session.page.waitForSelector(".tm-path-home");
}

async function openTool(page, id) {
  await page.click(`[data-tool-id="${id}"]`);
}

/** Runs `step` once per animation frame inside the page. */
function everyFrame(page, count, step, argument) {
  return page.evaluate(
    async ([total, source, value]) => {
      const run = new Function(`return (${source})`)();
      for (let index = 0; index < total; index += 1) {
        run(index, value);
        await new Promise((done) => requestAnimationFrame(done));
      }
    },
    [count, step.toString(), argument],
  );
}

const cases = [
  {
    name: "ui_startup",
    workload: "load the app to the first Home screen",
    async run() {
      const session = await openPage();
      const started = performance.now();
      await openHome(session);
      const readyMs = performance.now() - started;
      const paint = await session.page.evaluate(
        () =>
          new Promise((done) => {
            const read = () => {
              const entry = performance
                .getEntriesByType("paint")
                .find(({ name }) => name === "first-contentful-paint");
              if (entry) done(entry.startTime);
              else requestAnimationFrame(read);
            };
            read();
          }),
      );
      const now = await metrics(session.cdp);
      const loaded = { ...session.transferred };
      await settle(session.page);
      return {
        session,
        values: {
          homeReadyMs: readyMs,
          firstPaintMs: paint,
          mainThreadMs: now.TaskDuration * 1000,
          scriptMs: now.ScriptDuration * 1000,
          jsKb: loaded.js / 1024,
          cssKb: loaded.css / 1024,
          heapMb: await heapMb(session),
        },
      };
    },
  },
  {
    name: "ui_idle_home",
    workload: "Home screen left open for 3 s with animations on",
    async run() {
      const session = await openPage({ reducedMotion: "no-preference" });
      await openHome(session);
      await session.page.waitForTimeout(2500);
      return {
        session,
        values: await cost(session, () => session.page.waitForTimeout(3000)),
      };
    },
  },
  {
    name: "ui_switch_tools",
    workload: "open each of the 12 tools once from the dock",
    async run() {
      const session = await openPage();
      await openHome(session);
      await settle(session.page);
      const ids = await session.page.$$eval("[data-tool-id]", (nodes) => [
        ...new Set(nodes.filter((node) => !node.disabled).map((node) => node.dataset.toolId)),
      ]);
      const values = await cost(session, async () => {
        for (const id of ids) {
          await openTool(session.page, id);
          await session.page.waitForSelector(`[data-tool-id="${id}"].is-on`);
        }
      });
      return { session, values };
    },
  },
  {
    name: "ui_recolor_open",
    workload: "open Menu Recolor with 3,000 sprites until the visible thumbnails are drawn",
    async run() {
      const session = await openPage();
      await openHome(session);
      await settle(session.page);
      const values = await cost(session, () => openRecolor(session.page));
      return { session, values };
    },
  },
  {
    name: "ui_recolor_scroll",
    workload: "scroll the Menu Recolor grid for 60 frames, 90 px each",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openRecolor(session.page);
      await settle(session.page);
      const values = await cost(session, () =>
        everyFrame(session.page, 60, () => {
          document.querySelector(".tm-menu-recolor-grid").scrollTop += 90;
        }),
      );
      return { session, values };
    },
  },
  {
    name: "ui_recolor_slider",
    workload: "drag a Menu Recolor hue slider for 40 frames with the grid visible",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openRecolor(session.page);
      await settle(session.page);
      const values = await cost(session, () => dragRecolorSlider(session.page, 40));
      return { session, values };
    },
  },
  {
    name: "ui_library_open",
    workload: "open the pack library with 200 installed packs",
    async run() {
      const session = await openPage();
      await openHome(session);
      await settle(session.page);
      const values = await cost(session, () => openLibrary(session.page));
      return { session, values: { ...values, heapMb: await heapMb(session) } };
    },
  },
  {
    name: "ui_progress",
    workload: "a Splitter run that reports progress on 120 frames",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openTool(session.page, "splitter");
      await startOperation(session.page);
      await settle(session.page);
      const values = await cost(session, () =>
        everyFrame(session.page, 120, (index) => {
          window.__perf.emit("operation-progress", {
            gamesheetName: `GJ_GameSheet0${(index % 4) + 1}-uhd`,
            spritesCompleted: index * 10,
            spritesTotal: 1200,
            plistsCompleted: Math.floor(index / 4),
            plistsTotal: 30,
          });
        }),
      );
      return { session, values };
    },
  },
  {
    name: "ui_editor_open",
    workload: "open a robot icon (4 parts, 12 layers) in the Icon Editor",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openTool(session.page, "iconEditor");
      await settle(session.page);
      const values = await cost(session, () => openIcon(session.page));
      return { session, values };
    },
  },
  {
    name: "ui_editor_drag",
    workload: "drag a layer in the Icon Editor for 60 frames",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openTool(session.page, "iconEditor");
      await openIcon(session.page);
      await settle(session.page);
      const values = await cost(session, () => dragLayer(session.page, 60));
      return { session, values };
    },
  },
  {
    name: "ui_particles",
    workload: "Particle Editor preview running for 3 s",
    async run() {
      const session = await openPage({ reducedMotion: "no-preference" });
      await openHome(session);
      await openTool(session.page, "particleEditor");
      await session.page.waitForTimeout(1500);
      return {
        session,
        values: await cost(session, () => session.page.waitForTimeout(3000)),
      };
    },
  },
  {
    name: "ui_massfx_open",
    workload: "open Mass FX and pick a pack, until the preview of 5 icons is drawn",
    async run() {
      const session = await openPage();
      await openHome(session);
      await settle(session.page);
      const values = await cost(session, () => openMassFx(session.page));
      return { session, values: { ...values, ...(await traffic(session.page, "mass_fx_preview_cmd")) } };
    },
  },
  {
    name: "ui_massfx_change",
    workload:
      "Mass FX: one step of the stroke size, from the change to the 5 new preview pictures on screen (5 changes)",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openMassFx(session.page);
      await addStroke(session.page, ".tm-fx-style-sec");
      await previewSettled(session.page);
      const before = await traffic(session.page, "mass_fx_preview_cmd");
      const latencies = [];
      for (let change = 0; change < FX_CHANGES; change += 1) {
        latencies.push(await massFxChange(session.page, 4 + change));
        await session.page.waitForTimeout(350);
      }
      const after = await traffic(session.page, "mass_fx_preview_cmd");
      return {
        session,
        values: {
          latencyMs: median(latencies),
          worstLatencyMs: Math.max(...latencies),
          previewCalls: after.calls - before.calls,
          responseKbPerCall: (after.responseKb - before.responseKb) / (after.calls - before.calls),
        },
      };
    },
  },
  {
    name: "ui_massfx_drag",
    workload: `Mass FX: drag the stroke size slider for ${FX_DRAG_FRAMES} frames with the preview visible`,
    async run() {
      const session = await openPage();
      await openHome(session);
      await openMassFx(session.page);
      await addStroke(session.page, ".tm-fx-style-sec");
      await previewSettled(session.page);
      const before = await traffic(session.page, "mass_fx_preview_cmd");
      await watchPictures(session.page, ".tm-fx-preview-tile img");
      const values = await cost(session, async () => {
        await dragFxSlider(session.page, ".tm-fx-style-sec", FX_DRAG_FRAMES);
        await previewSettled(session.page);
      });
      const after = await traffic(session.page, "mass_fx_preview_cmd");
      const shown = await picturesShown(session.page);
      return {
        session,
        values: {
          ...values,
          previewCalls: after.calls - before.calls,
          dragMs: shown.dragMs,
          msPerDragFrame: shown.dragMs / FX_DRAG_FRAMES,
          picturesShownDuringDrag: shown.duringDrag,
          lastPictureAfterDragMs: shown.lastAfterDragMs,
          responseKb: after.responseKb - before.responseKb,
        },
      };
    },
  },
  {
    name: "ui_massfx_view_both",
    workload:
      "Mass FX: switch the preview from After to Both, until the 10 pictures of the 5 icons are on screen",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openMassFx(session.page);
      await addStroke(session.page, ".tm-fx-style-sec");
      await previewSettled(session.page);
      const before = await traffic(session.page, "mass_fx_preview_cmd");
      const latencyMs = await session.page.evaluate(
        () =>
          new Promise((done) => {
            const pictures = () => [...document.querySelectorAll(".tm-fx-preview-tile img")];
            const wanted = 2 * document.querySelectorAll(".tm-fx-preview-tile").length;
            const started = performance.now();
            const check = async () => {
              const now = pictures();
              if (now.length !== wanted) {
                return;
              }
              observer.disconnect();
              await Promise.all(now.map((img) => img.decode().catch(() => undefined)));
              requestAnimationFrame(() => done(performance.now() - started));
            };
            const observer = new MutationObserver(check);
            observer.observe(document.querySelector(".tm-fx-preview"), { subtree: true, childList: true });
            [...document.querySelectorAll(".tm-fx-preview-bar button")]
              .find((button) => button.textContent.trim() === "Both")
              .click();
          }),
      );
      await previewSettled(session.page);
      const after = await traffic(session.page, "mass_fx_preview_cmd");
      return {
        session,
        values: {
          latencyMs,
          previewCalls: after.calls - before.calls,
          responseKb: after.responseKb - before.responseKb,
        },
      };
    },
  },
  {
    name: "ui_iconfx_change",
    workload:
      "Icon FX: one step of the stroke size, from the change to the styled sprite on the stage (5 changes)",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openIconFx(session.page);
      const before = await iconFxTraffic(session.page);
      const latencies = [];
      for (let change = 0; change < FX_CHANGES; change += 1) {
        latencies.push(await iconFxChange(session.page, 4 + change));
        await session.page.waitForTimeout(350);
      }
      const after = await iconFxTraffic(session.page);
      const calls = after.calls - before.calls;
      return {
        session,
        values: {
          latencyMs: median(latencies),
          worstLatencyMs: Math.max(...latencies),
          renderCalls: calls,
          requestKbPerCall: (after.requestKb - before.requestKb) / calls,
          responseKbPerCall: (after.responseKb - before.responseKb) / calls,
        },
      };
    },
  },
  {
    name: "ui_iconfx_drag",
    workload: `Icon FX: drag the stroke size slider for ${FX_DRAG_FRAMES} frames with the preview on the stage`,
    async run() {
      const session = await openPage();
      await openHome(session);
      await openIconFx(session.page);
      const before = await iconFxTraffic(session.page);
      await watchPictures(session.page, ".tm-icon-editor-layer-primary canvas");
      const values = await cost(session, async () => {
        await dragFxSlider(session.page, ".tm-icon-fx", FX_DRAG_FRAMES);
        await iconFxSettled(session.page);
      });
      const after = await iconFxTraffic(session.page);
      const shown = await picturesShown(session.page);
      return {
        session,
        values: {
          ...values,
          renderCalls: after.calls - before.calls,
          dragMs: shown.dragMs,
          msPerDragFrame: shown.dragMs / FX_DRAG_FRAMES,
          picturesShownDuringDrag: shown.duringDrag,
          lastPictureAfterDragMs: shown.lastAfterDragMs,
          requestKb: after.requestKb - before.requestKb,
          responseKb: after.responseKb - before.responseKb,
        },
      };
    },
  },
  {
    name: "ui_iconfx_apply",
    workload: "Icon FX: Apply with the preview up, until the effects are an edit of the icon",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openIconFx(session.page);
      const before = await iconFxTraffic(session.page);
      let latencyMs = 0;
      const values = await cost(session, async () => {
        latencyMs = await session.page.evaluate(
          () =>
            new Promise((done) => {
              const started = performance.now();
              const notice = document.querySelector(".tm-icon-fx-notice");
              const check = () => {
                if (notice.textContent.startsWith("Effects applied")) {
                  observer.disconnect();
                  requestAnimationFrame(() => done(performance.now() - started));
                }
              };
              const observer = new MutationObserver(check);
              observer.observe(notice, { subtree: true, childList: true, characterData: true });
              document.querySelector(".tm-icon-fx-apply").click();
            }),
        );
      });
      const after = await iconFxTraffic(session.page);
      return {
        session,
        values: {
          ...values,
          latencyMs,
          renderCalls: after.calls - before.calls,
          requestKb: after.requestKb - before.requestKb,
          responseKb: after.responseKb - before.responseKb,
        },
      };
    },
  },
  {
    name: "ui_editor_secondary",
    workload: "Icon Editor: Generate secondary for the open icon, until the new sprite is on the stage",
    async run() {
      const session = await openPage();
      await openHome(session);
      await openTool(session.page, "iconEditor");
      await openFxIcon(session.page);
      await session.page.click(".tm-icon-editor-side-panel-tab-secondary");
      await session.page.waitForSelector(".tm-icon-editor-generate-secondary-btn:not([disabled])");
      await settle(session.page);
      let clickMs = 0;
      const values = await cost(session, async () => {
        // The click handler generates the sprite before it returns.
        clickMs = await session.page.evaluate(() => {
          const started = performance.now();
          document.querySelector(".tm-icon-editor-generate-secondary-btn").click();
          return performance.now() - started;
        });
        // The new sprite is an edit of the icon: Undo becomes available with it.
        await session.page.waitForFunction(
          () => document.querySelector('button[aria-label="Undo (Ctrl+Z)"]')?.disabled === false,
        );
      });
      return { session, values: { ...values, clickMs } };
    },
  },
];

/** Calls of one backend command so far, and the JSON that crossed the boundary for it. */
async function traffic(page, command) {
  const sent = await page.evaluate((name) => window.__perf.traffic[name] ?? null, command);
  return {
    calls: sent?.calls ?? 0,
    requestKb: (sent?.requestBytes ?? 0) / 1024,
    responseKb: (sent?.responseBytes ?? 0) / 1024,
  };
}

/**
 * What Icon FX sent to the engine and got back. The app before tm2-022 used `icon_fx_render_cmd`
 * and the one since uses `icon_fx_draw_cmd`, so the same case measures both.
 */
async function iconFxTraffic(page) {
  const sent = await Promise.all(
    ["icon_fx_render_cmd", "icon_fx_draw_cmd"].map((command) => traffic(page, command)),
  );
  return {
    calls: sent[0].calls + sent[1].calls,
    requestKb: sent[0].requestKb + sent[1].requestKb,
    responseKb: sent[0].responseKb + sent[1].responseKb,
  };
}

async function openMassFx(page) {
  await openTool(page, "massFx");
  await page.locator(".tm-fx-page .tm-fld-path input.tm-inp").first().fill("/fixture/pack");
  await page.waitForFunction(
    () => document.querySelectorAll(".tm-fx-preview-tile img").length >= 5,
  );
}

/** Switches the Stroke effect on, which opens its page with the Size slider. */
async function addStroke(page, scope) {
  await page.locator(`${scope} .tm-fx-row-name`, { hasText: /^Stroke$/ }).click();
  await page.waitForSelector(`${scope} .tm-fx-editor input[type=range][aria-label="Size"]`);
}

/** Waits until no preview is on its way: the pane is not loading and a pause has passed. */
async function previewSettled(page) {
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !document.querySelector(".tm-fx-preview.is-loading"));
  await settle(page);
}

async function openFxIcon(page) {
  await page.evaluate((path) => {
    window.__perf.pickedPath = path;
  }, data.fxIcon.plistPath);
  await page.click('button[aria-label="Open sheet"]');
  await page.waitForSelector(".tm-icon-editor-layer-primary canvas.tm-icon-editor-layer-canvas");
  await settle(page);
}

/** The Icon Editor with the icon open, the Icon FX tab up and a stroke previewed on the stage. */
async function openIconFx(page) {
  await openTool(page, "iconEditor");
  await openFxIcon(page);
  await page.click("#tm-icon-editor-side-tab-iconFx");
  await addStroke(page, ".tm-icon-fx");
  await iconFxSettled(page);
}

async function iconFxSettled(page) {
  await page.waitForTimeout(300);
  await page.waitForFunction(() =>
    document.querySelector(".tm-icon-fx-notice")?.textContent.startsWith("This is a preview"),
  );
  await settle(page);
}

/** Sets the Size slider of the open effect page to `value`, as a drag to that value does. */
const setFxSlider = (scope, value) => {
  const input = document.querySelector(`${scope} .tm-fx-editor input[type=range][aria-label="Size"]`);
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setValue.call(input, String(value));
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

/** Milliseconds from one change of the stroke size to all preview pictures being new and decoded. */
function massFxChange(page, value) {
  return page.evaluate(
    ([source, size]) =>
      new Promise((done) => {
        const pictures = () => [...document.querySelectorAll(".tm-fx-preview-tile img")];
        const before = pictures().map((img) => img.src);
        const started = performance.now();
        const check = async () => {
          const now = pictures();
          if (now.length !== before.length || now.some((img, index) => img.src === before[index])) {
            return;
          }
          observer.disconnect();
          await Promise.all(now.map((img) => img.decode().catch(() => undefined)));
          requestAnimationFrame(() => done(performance.now() - started));
        };
        const observer = new MutationObserver(check);
        observer.observe(document.querySelector(".tm-fx-preview"), {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["src"],
        });
        new Function(`return (${source})`)()(".tm-fx-style-sec", size);
      }),
    [setFxSlider.toString(), value],
  );
}

/** Milliseconds from one change of the stroke size to the styled primary sprite on the stage. */
function iconFxChange(page, value) {
  return page.evaluate(
    ([source, size]) =>
      new Promise((done) => {
        const canvas = () => document.querySelector(".tm-icon-editor-layer-primary canvas");
        const sizeOf = (node) => `${node.width}x${node.height}`;
        const before = sizeOf(canvas());
        const started = performance.now();
        const observer = new MutationObserver(() => {
          const now = canvas();
          if (now && sizeOf(now) !== before) {
            observer.disconnect();
            requestAnimationFrame(() => done(performance.now() - started));
          }
        });
        observer.observe(document.querySelector(".tm-icon-editor-layer-primary").parentElement, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["width", "height"],
        });
        new Function(`return (${source})`)()(".tm-icon-fx", size);
      }),
    [setFxSlider.toString(), value],
  );
}

/** Starts counting how often the pictures matched by `selector` change. */
async function watchPictures(page, selector) {
  await page.evaluate((watched) => {
    const stateOf = () =>
      [...document.querySelectorAll(watched)]
        .map((node) => (node instanceof HTMLImageElement ? node.src.length + node.src.slice(-24) : `${node.width}x${node.height}`))
        .join("|");
    const record = { last: stateOf(), changes: [], dragEnd: null };
    const observer = new MutationObserver(() => {
      const now = stateOf();
      if (now !== record.last) {
        record.last = now;
        record.changes.push(performance.now());
      }
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["src", "width", "height"],
    });
    window.__perf.pictures = record;
  }, selector);
}

/** One step of the stroke size per animation frame, up and down between 2 and 21 px. */
async function dragFxSlider(page, scope, frames) {
  await page.evaluate(() => {
    window.__perf.pictures.dragStart = performance.now();
  });
  await everyFrame(
    page,
    frames,
    (index, [source, target]) => {
      new Function(`return (${source})`)()(target, 2 + (index % 20));
    },
    [setFxSlider.toString(), scope],
  );
  await page.evaluate(() => {
    window.__perf.pictures.dragEnd = performance.now();
  });
}

async function picturesShown(page) {
  return page.evaluate(() => {
    const { changes, dragStart, dragEnd } = window.__perf.pictures;
    const last = changes.at(-1);
    return {
      // How long the frames of the drag took, without the wait for the last picture after it.
      dragMs: dragEnd - dragStart,
      duringDrag: changes.filter((at) => at <= dragEnd).length,
      lastAfterDragMs: last === undefined ? 0 : Math.max(0, last - dragEnd),
    };
  });
}

async function openRecolor(page) {
  await openTool(page, "menuRecolor");
  await page.waitForFunction(() => {
    const tiles = document.querySelectorAll(".tm-menu-recolor-tile");
    return (
      tiles.length > 0 && [...tiles].every((tile) => tile.querySelector("img.tm-menu-recolor-thumb"))
    );
  });
}

async function dragRecolorSlider(page, frames) {
  await everyFrame(
    page,
    frames,
    (index) => {
      const input = document.querySelector("#tm-menu-recolor-channels input[type=range]");
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const low = Number(input.min);
      const high = Number(input.max);
      setValue.call(input, String(Math.round(low + ((high - low) * (index + 1)) / 60)));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    null,
  );
}

async function openLibrary(page) {
  await openTool(page, "texturePackInstaller");
  await page.click(".tm-pack-mode-btn:has-text('Library')");
  await page.waitForFunction(() => document.body.innerText.includes("Fixture Pack 199"));
}

async function startOperation(page) {
  for (const field of await page.locator(".tm-fld-path input.tm-inp").all()) {
    await field.fill("/fixture/input");
  }
  await page.click(".tm-tool-runbar .tm-btn-primary");
  await page.waitForFunction(() => window.__perf.pending !== null);
}

async function openIcon(page) {
  await page.evaluate(() => {
    window.__perf.pickedPath = "/fixture/icons/robot_01-uhd.plist";
  });
  await page.click('button[aria-label="Open sheet"]');
  await page.waitForFunction(
    (layers) =>
      document.querySelectorAll(".tm-icon-editor-layer canvas.tm-icon-editor-layer-canvas").length >=
      layers,
    EDITOR_LAYERS,
  );
}

async function dragLayer(page, frames) {
  const layer = page.locator(".tm-icon-editor-layer-primary").first();
  const box = await layer.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let index = 1; index <= frames; index += 1) {
    await page.mouse.move(x + index, y + (index % 20));
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
  }
  await page.mouse.up();
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const wanted = args.only.split(",").filter(Boolean);
const results = [];
try {
  if (args.shots) {
    mkdirSync(resolve(args.shots), { recursive: true });
  }
  for (const { name, workload, run } of cases) {
    if (wanted.length > 0 && !wanted.some((part) => name.includes(part))) {
      continue;
    }
    const samples = [];
    for (let index = 0; index < Number(args.runs); index += 1) {
      const { session, values } = await run();
      if (args.shots && index === 0) {
        await session.page.screenshot({ path: join(resolve(args.shots), `${name}.png`) });
      }
      if (session.errors.length > 0) {
        throw new Error(`${name}: page errors ${session.errors.join("; ")}`);
      }
      samples.push(values);
      await session.context.close();
    }
    const medians = Object.fromEntries(
      Object.keys(samples[0]).map((key) => [key, median(samples.map((sample) => sample[key]))]),
    );
    results.push({ name, workload, medians, samples });
    const line = Object.entries(medians).map(([key, value]) => `${key}=${value.toFixed(1)}`);
    console.log(`${name.padEnd(22)} ${line.join("  ")}  n=${samples.length}`);
  }
} finally {
  await browser.close();
  server.close();
}

if (args.out) {
  writeFileSync(
    resolve(args.out),
    `${JSON.stringify(
      { date: new Date().toISOString(), browser: version, runs: Number(args.runs), results },
      null,
      2,
    )}\n`,
  );
}
