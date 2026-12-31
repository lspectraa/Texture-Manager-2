// Deterministic stand-in for the Tauri backend, used by run-ui-bench.mjs.
import { deflateSync } from "node:zlib";
import { pngDataUrl, readSheetFrames, syntheticIcon } from "./pack-icons.mjs";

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

/** Pictures an effect can turn a sprite into: a slider that is dragged asks for another each time. */
const FX_VARIANTS = 12;
/** Icon types a Mass FX preview shows for the generated pack. */
const FX_PREVIEW_SHEETS = ["player_01-uhd", "ship_01-uhd", "player_ball_01-uhd", "bird_01-uhd", "dart_01-uhd"];
const FX_ICON_SIZE = 200;

/**
 * `pixels` as an effect would leave them: larger by `pad` on every side, with a flat rim around
 * the drawing. Not what the engine draws, but a PNG of the size and kind it sends back.
 */
function styledPixels({ width, height, data }, pad, tint) {
  const out = {
    width: width + 2 * pad,
    height: height + 2 * pad,
    data: new Uint8ClampedArray((width + 2 * pad) * (height + 2 * pad) * 4),
  };
  const alphaAt = (x, y) =>
    x < 0 || y < 0 || x >= width || y >= height ? 0 : data[(y * width + x) * 4 + 3];
  for (let y = 0; y < out.height; y += 1) {
    for (let x = 0; x < out.width; x += 1) {
      const [sx, sy] = [x - pad, y - pad];
      const at = (y * out.width + x) * 4;
      const own = alphaAt(sx, sy);
      if (own === 255) {
        out.data.set(data.subarray((sy * width + sx) * 4, (sy * width + sx) * 4 + 4), at);
        continue;
      }
      // A rim wherever the drawing is at most `pad` pixels away, straight or diagonal.
      let near = own;
      for (let reach = 1; reach <= pad && near < 255; reach += 1) {
        near = Math.max(
          near,
          alphaAt(sx - reach, sy),
          alphaAt(sx + reach, sy),
          alphaAt(sx, sy - reach),
          alphaAt(sx, sy + reach),
          alphaAt(sx - reach, sy - reach),
          alphaAt(sx + reach, sy + reach),
        );
      }
      if (near > 0) {
        out.data.set([tint[0], tint[1], tint[2], near], at);
      }
    }
  }
  return out;
}

const fxTint = (variant) => [255 - variant * 14, 120 + variant * 9, 40 + variant * 17];

/** The rows and columns at each edge of `pixels` with nothing on them, as the engine counts them. */
function emptyEdges({ width, height, data }) {
  let [minX, minY, maxX, maxY] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] !== 0) {
        [minX, minY, maxX, maxY] = [Math.min(minX, x), Math.min(minY, y), Math.max(maxX, x), Math.max(maxY, y)];
      }
    }
  }
  return maxX < 0
    ? { left: 0, top: 0, right: Math.max(0, width - 1), bottom: Math.max(0, height - 1) }
    : { left: minX, top: minY, right: width - (maxX + 1), bottom: height - (maxY + 1) };
}

/** The frames of the icon the Icon FX and secondary color cases open, with their styled pictures. */
function editorIcon(frames, plistPath) {
  return {
    plistPath,
    atlasSize: frames[0].atlasSize,
    frames: frames.map(({ pixels: _pixels, atlasSize: _atlasSize, ...frame }) => frame),
    pngs: Object.fromEntries(frames.map((frame) => [frame.name, pngDataUrl(frame.pixels)])),
    styled: Object.fromEntries(
      frames.map((frame) => [
        frame.name,
        Array.from({ length: FX_VARIANTS }, (_, variant) => {
          const pixels = styledPixels(frame.pixels, 3 + variant, fxTint(variant));
          return {
            pngDataUrl: pngDataUrl(pixels),
            width: pixels.width,
            height: pixels.height,
            trim: emptyEdges(pixels),
          };
        }),
      ]),
    ),
  };
}

/**
 * `realIconPlist` puts a real icon sheet in the Icon Editor cases instead of the generated one.
 * The file is only read.
 */
export function mockData({ realIconPlist } = {}) {
  const fxIcon = realIconPlist
    ? editorIcon(readSheetFrames(realIconPlist), realIconPlist)
    : editorIcon(syntheticIcon("player_01", FX_ICON_SIZE, 1), "/fixture/icons/player_01-uhd.plist");
  const fxPreview = FX_PREVIEW_SHEETS.map((sheet, index) => {
    const [primary] = syntheticIcon(sheet.replace(/-uhd$/, ""), FX_ICON_SIZE, index + 2);
    const pad = 3 + FX_VARIANTS;
    // Both pictures of an icon have one size, as the engine sends them.
    const before = styledPixels(primary.pixels, pad, [0, 0, 0]);
    for (let at = 3; at < before.data.length; at += 4) {
      const [x, y] = [((at - 3) / 4) % before.width, Math.floor((at - 3) / 4 / before.width)];
      const inside = x >= pad && y >= pad && x < before.width - pad && y < before.height - pad;
      before.data[at] = inside ? primary.pixels.data[((y - pad) * primary.pixels.width + x - pad) * 4 + 3] : 0;
    }
    return {
      sheet,
      frame: primary.name,
      width: before.width,
      height: before.height,
      before: pngDataUrl(before),
      after: Array.from({ length: FX_VARIANTS }, (_, variant) =>
        pngDataUrl(styledPixels(primary.pixels, pad, fxTint(variant))),
      ),
    };
  });
  const thumbs = Array.from({ length: 48 }, (_, index) => spritePng(72, index + 1));
  const kinds = ["btn", "square01", "difficulty", "label", "portal", "block"];
  return {
    fxIcon,
    fxPreview,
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
  /** Per command: how often it was called and the bytes of its arguments and answers as JSON. */
  const traffic = {};
  window.__perf = {
    calls,
    traffic,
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
  /**
   * Which of the prepared pictures a style gets: the same one for the same options, and another
   * one for the options asked for next, so every change of the style changes the picture.
   */
  const variants = new Map();
  const variantOf = (options) => {
    const key = JSON.stringify(options);
    if (!variants.has(key)) {
      variants.set(key, variants.size % data.fxPreview[0].after.length);
    }
    return variants.get(key);
  };
  const spriteTypeOf = (name) => {
    const base = name.toLowerCase().replace(/\.png$/, "");
    if (base.includes("_glow_")) return "glow";
    if (base.endsWith("_extra_001") || base.endsWith("_3_001")) return "extra";
    return base.endsWith("_2_001") ? "secondary" : "primary";
  };
  const isFxIcon = (plistPath) => plistPath === data.fxIcon.plistPath;
  const iconFxResult = (sprites, options) => ({
    sprites: sprites
      .filter(({ name }) => options.spriteTypes[spriteTypeOf(name)] && data.fxIcon.styled[name])
      .map(({ name }) => {
        const { pngDataUrl, width, height, trim } = data.fxIcon.styled[name][variantOf(options)];
        // The app before tm2-022 read the empty edges from the picture and ignores `trim`.
        return { name, pngDataUrl, size: { width, height }, offsetShift: { x: 0, y: 0 }, trim };
      }),
    pixelArt: false,
    block: 1,
  });
  /** The sprites the engine holds for Icon FX, by the token it gave for them. */
  const keptIcons = new Map();
  const handlers = {
    // As the engine does: without the pictures before the style only when told to leave them out.
    mass_fx_preview_cmd: ({ options, includeBefore }) => ({
      icons: data.fxPreview.map(({ after, before, ...icon }) => ({
        ...icon,
        before: includeBefore === false ? "" : before,
        after: after[variantOf(options)],
        pixelArt: false,
        block: 1,
        quality: "uhd",
      })),
    }),
    // The command of the app before tm2-022, which got all the sprites with every request.
    icon_fx_render_cmd: ({ sprites, options }) => iconFxResult(sprites, options),
    icon_fx_draw_cmd: ({ sprites, token, options }) => {
      const known = sprites ?? keptIcons.get(token);
      if (!known) {
        return { token, result: null };
      }
      const name =
        token ?? known.map(({ name, pngDataUrl }) => `${name}:${pngDataUrl.length}`).join("|");
      keptIcons.set(name, known);
      return { token: name, result: iconFxResult(known, options) };
    },
    custom_patterns_list_cmd: () => [],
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
      atlasSize: isFxIcon(plistPath) ? data.fxIcon.atlasSize : { width: 600, height: 600 },
      frames: isFxIcon(plistPath) ? data.fxIcon.frames : data.frames,
    }),
    icon_editor_extract_frames: ({ plistPath }) =>
      isFxIcon(plistPath)
        ? data.fxIcon.frames.map(({ name }) => ({ name, pngDataUrl: data.fxIcon.pngs[name] }))
        : data.frames.map((frame) => ({ name: frame.name, pngDataUrl: thumbFor(frame.name) })),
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
      const sent = traffic[command] ?? (traffic[command] = { calls: 0, requestBytes: 0, responseBytes: 0 });
      sent.calls += 1;
      // The arguments cross the IPC boundary as JSON too.
      sent.requestBytes += JSON.stringify(args).length;
      const result = await handler(args);
      if (result === undefined) {
        return null;
      }
      const answer = JSON.stringify(result);
      sent.responseBytes += answer.length;
      // A real reply crosses the IPC boundary as JSON, so the page parses a fresh copy.
      return JSON.parse(answer);
    },
  };
}
