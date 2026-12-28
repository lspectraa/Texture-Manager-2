// Deterministic stand-in for the Tauri backend, used by run-ui-bench.mjs.
import { deflateSync } from "node:zlib";

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return ~crc >>> 0;
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** A shaded disc with some grain, as a PNG data URL. */
export function spritePng(size, seed) {
  let state = (seed * 2654435761) >>> 0 || 1;
  const random = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 2 ** 32;
  };
  const base = [random() * 200 + 55, random() * 200 + 55, random() * 200 + 55];
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      const distance = Math.hypot(x - size / 2, y - size / 2) / (size / 2);
      if (distance >= 1) {
        continue;
      }
      const shade = 1.1 - (y / size) * 0.6;
      for (let channel = 0; channel < 3; channel += 1) {
        raw[offset + channel] = Math.min(255, base[channel] * shade + random() * 6);
      }
      raw[offset + 3] = distance > 0.95 ? 128 : 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

export const MENU_SPRITES = 3000;
export const LIBRARY_PACKS = 200;
/** A robot: four parts with three layers each, the most layers any icon draws at once. */
const EDITOR_FRAMES = ["01", "02", "03", "04"].flatMap((part) =>
  ["", "_2", "_glow"].map((layer) => `robot_01_${part}${layer}_001.png`),
);

export function mockData() {
  const thumbs = Array.from({ length: 48 }, (_, index) => spritePng(72, index + 1));
  const kinds = ["btn", "square01", "difficulty", "label", "portal", "block"];
  return {
    background: spritePng(1024, 99),
    icon: spritePng(256, 7),
    packPng: spritePng(256, 11),
    thumbs,
    sprites: Array.from({ length: MENU_SPRITES }, (_, index) => {
      const stem = `GJ_GameSheet0${(index % 4) + 1}-uhd`;
      const name = `GJ_${kinds[index % kinds.length]}_${String(index).padStart(4, "0")}_001.png`;
      return {
        id: `${stem}/${name}`,
        name,
        relativePath: `${stem}/${name}`,
        tags: ["chrome", `sheet:${stem}`],
        sheetStem: stem,
      };
    }),
    packs: Array.from({ length: LIBRARY_PACKS }, (_, index) => ({
      id: `fixture.pack-${index}`,
      folderName: `fixture.pack-${index}`,
      path: `/fixture/packs/fixture.pack-${index}`,
      metadata: {
        textureldr: "1.10.0",
        name: `Fixture Pack ${index}`,
        id: `fixture.pack-${index}`,
        version: `1.0.${index}`,
        author: "Fixture",
      },
      packPngPath: `/fixture/packs/fixture.pack-${index}/pack.png`,
      fileCount: 250 + index,
    })),
    frames: EDITOR_FRAMES.map((name, index) => ({
      name,
      textureRect: { x: (index % 8) * 74 + 2, y: Math.floor(index / 8) * 74 + 2, width: 72, height: 72 },
      spriteSize: { width: 72, height: 72 },
      spriteSourceSize: { width: 72, height: 72 },
      spriteOffset: { x: (index % 5) * 4 - 8, y: (index % 7) * 4 - 12 },
      textureRotated: false,
    })),
  };
}

/** Runs in the page before any app code. Must not reference anything outside itself. */
export function installMock(data) {
  // One fixed pick wherever the app chooses at random, so runs and screenshots are comparable.
  Math.random = () => 0.25;
  const callbacks = new Map();
  const listeners = new Map();
  let nextId = 1;
  const calls = [];
  window.__perf = {
    calls,
    emit(event, payload) {
      for (const id of listeners.get(event) ?? []) {
        callbacks.get(id)?.({ event, id, payload });
      }
    },
    pending: null,
    pickedPath: "/fixture/input",
  };

  const settings = {
    geometryDashDir: null,
    geometryDashResolved: "/fixture/Geometry Dash",
    geometryDashDetected: "/fixture/Geometry Dash",
    geometryDashFound: true,
    geometryDashOverrideActive: false,
    defaultSheetConcurrency: 5,
    theme: "dark",
    language: "en",
    appBackground: "random",
    appBackgroundOpacity: 0.75,
    onboardingVersion: 9,
    availableAppBackgrounds: Array.from({ length: 20 }, (_, index) => {
      const id = `game_bg_${String(index + 1).padStart(2, "0")}_001-uhd.png`;
      return { id, label: `Background ${index + 1}`, path: `/fixture/${id}`, kind: "game" };
    }),
    availableCustomAppBackgrounds: [],
    gameFilesRoot: "/fixture/appdata",
    splitCacheDir: "/fixture/appdata/split-cache",
  };
  const thumbFor = (id) => {
    let hash = 0;
    for (let index = 0; index < id.length; index += 1) {
      hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
    }
    return data.thumbs[hash % data.thumbs.length];
  };
  const handlers = {
    get_app_settings: () => settings,
    save_app_settings: ({ request }) => Object.assign(settings, request),
    get_phase_defaults: () => ({
      splitter: { sheetConcurrency: 5, skipIcons: false },
      porter: { lowPort: false, dimensions: null, sheetConcurrency: 5 },
      merger: { includeOutsidePlistFiles: false, dimensions: null, sheetConcurrency: 5 },
      convertToNewVersion: { gameVersion: "", sheetConcurrency: 5 },
      upscaler: {
        model: "waifu2x",
        targetGraphics: "uhd",
        convertToLatest: false,
        gameVersion: "",
        sheetConcurrency: 1,
        glowThickness: 4,
        glowTolerance: 32,
      },
    }),
    get_game_files_layout: () => ({
      rootDir: "/fixture/appdata",
      currentDir: "/fixture/Resources",
      splitDir: "/fixture/appdata/split-cache",
      legacyDir: "/fixture/appdata/legacy",
      geometryDashDir: "/fixture/Geometry Dash",
      resourcesDir: "/fixture/Resources",
      geodeResourcesDir: "/fixture/geode/resources",
      geodeUnzippedDir: "/fixture/geode/unzipped",
      geodeConfigDir: "/fixture/geode/config",
      geodeModsDir: "/fixture/geode/mods",
      textureLoaderPacksDir: "/fixture/packs",
      geometryDashSaveDir: "/fixture/save",
      geometryDashFound: true,
    }),
    app_background_png_data_url: () => data.background,
    menu_recolor_default_input_cmd: () => ({
      inputDir: "/fixture/menu",
      sheetStem: "GJ_GameSheet03-uhd",
    }),
    menu_recolor_discover_cmd: () => data.sprites,
    menu_recolor_thumbs_cmd: ({ spriteIds }) =>
      spriteIds.map((id) => ({ id, dataUrl: thumbFor(id) })),
    list_installed_packs: () => data.packs,
    read_texture_loader_applied: () => ({
      savedJsonPath: "/fixture/save/saved.json",
      modSaveDir: "/fixture/save",
      supported: true,
      entries: data.packs.slice(0, 12).map((pack) => ({
        folderName: pack.folderName,
        path: pack.path,
        displayName: pack.metadata.name,
        packPngPath: pack.packPngPath,
        missing: false,
      })),
    }),
    write_texture_loader_applied: () => null,
    pack_png_data_url_from_dir: () => data.packPng,
    read_pack_metadata: () => ({ metadata: data.packs[0].metadata, packPngPath: null }),
    icon_editor_png_data_url: () => data.icon,
    icon_editor_sheet_info: ({ plistPath }) => ({
      plistPath,
      atlasPath: plistPath.replace(/\.plist$/, ".png"),
      atlasSize: { width: 600, height: 600 },
      frames: data.frames,
    }),
    icon_editor_extract_frames: () =>
      data.frames.map((frame) => ({ name: frame.name, pngDataUrl: thumbFor(frame.name) })),
    glow_maker_preview_cmd: () => data.icon,
    generate_icon_glow_cmd: () => data.icon,
    particle_editor_preview_icon_cmd: () => ({ dataUrl: data.icon, anchorX: 128, anchorY: 128 }),
    particle_editor_sheet_frame_cmd: () => ({ dataUrl: data.icon, anchorX: 128, anchorY: 128 }),
    geode_buttons_default_input_dir_cmd: () => "/fixture/geode.loader",
    geode_buttons_autoselect_plist_cmd: () => "/fixture/geode.loader/BlankSheet-uhd.plist",
    geode_buttons_target_index_cmd: () =>
      Array.from({ length: 40 }, (_, index) => ({
        id: `circle:${index}`,
        label: `Circle ${index}`,
        frames: [
          { name: `geode.loader/baseCircle_Big_${index}.png`, spriteSize: { width: 72, height: 72 } },
        ],
        previewPngDataUrl: data.thumbs[index % data.thumbs.length],
      })),
    run_operation: () =>
      new Promise((resolve) => {
        window.__perf.pending = resolve;
      }),
    "plugin:dialog|open": () => window.__perf.pickedPath,
    "plugin:app|version": () => "0.5.0",
    "plugin:updater|check": () => null,
    "plugin:event|unlisten": ({ event, eventId }) => {
      listeners.get(event)?.delete(eventId);
      return null;
    },
    "plugin:event|listen": ({ event, handler }) => {
      if (!listeners.has(event)) {
        listeners.set(event, new Set());
      }
      listeners.get(event).add(handler);
      return handler;
    },
  };

  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (event, id) => listeners.get(event)?.delete(id),
  };
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main", windowLabel: "main" },
    },
    transformCallback(callback, once = false) {
      const id = nextId;
      nextId += 1;
      callbacks.set(id, (payload) => {
        if (once) {
          callbacks.delete(id);
        }
        callback?.(payload);
      });
      return id;
    },
    unregisterCallback: (id) => callbacks.delete(id),
    convertFileSrc: (path) => path,
    async invoke(command, args = {}) {
      calls.push(command);
      const handler = handlers[command];
      if (!handler) {
        return null;
      }
      const result = await handler(args);
      // A real reply crosses the IPC boundary as JSON, so the page parses a fresh copy.
      return result === undefined ? null : JSON.parse(JSON.stringify(result));
    },
  };
}
