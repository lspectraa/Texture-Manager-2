/**
 * Drawings for the browser stand-in, all made in code: the sample templates, the "original"
 * buttons of the made-up source, and a button as Menu Maker would make it (template, symbol,
 * text and an approximation of the layer effects with SVG filters). Development only.
 *
 * Nothing here is the game's art. The engine draws the real thing in the app.
 */
import type { MassFxBlendingOptions, MassFxEffect, MassFxGlobalLight, MassFxRgb } from "../../domain/massFx";
import type {
  MenuFxResolved,
  MenuMakerLabelShadow,
  MenuMakerLabelStroke,
  MenuMakerQuality,
  MenuMakerShape,
  MenuMakerShapeSlots,
  MenuMakerSlot,
} from "../../domain/menuMaker";

export type Scheme = { top: string; bottom: string; rim: string; shine: string };

/** The color schemes of the sample templates. `classic` is the look of the made-up source. */
export const SCHEMES: Record<string, Scheme> = {
  aqua: { top: "#6ff5e2", bottom: "#0d8ca8", rim: "#06344c", shine: "#ffffff" },
  ember: { top: "#ffd166", bottom: "#e2541d", rim: "#571505", shine: "#fff3d0" },
  slate: { top: "#5b6787", bottom: "#222a40", rim: "#0a0e1c", shine: "#c9d6f5" },
  violet: { top: "#c3a8ff", bottom: "#5a34c8", rim: "#210f4c", shine: "#ffffff" },
  classic: { top: "#a6ec4d", bottom: "#3a9a1c", rim: "#143d09", shine: "#ffffff" },
  muted: { top: "#8e97a8", bottom: "#555d6e", rim: "#23272f", shine: "#e6e9f0" },
};

export const svgUrl = (svg: string): string => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
const n = (value: number): string => (Math.round(value * 100) / 100).toString();
const rgb = (color: MassFxRgb): string => `rgb(${color[0]},${color[1]},${color[2]})`;
const escapeXml = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

let unique = 0;
const nextId = (name: string): string => `${name}${(unique += 1)}`;

/** A sample template of `shape` filling a box of `w` by `h`, as SVG markup. */
export function templateMarkup(shape: MenuMakerShape, scheme: Scheme, w: number, h: number): string {
  const s = Math.max(1, Math.min(w, h) * 0.055);
  const fill = nextId("tf");
  const gloss = nextId("tg");
  const defs =
    `<defs><linearGradient id="${fill}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${scheme.top}"/><stop offset="1" stop-color="${scheme.bottom}"/></linearGradient>` +
    `<linearGradient id="${gloss}" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${scheme.shine}" stop-opacity="0.55"/>` +
    `<stop offset="1" stop-color="${scheme.shine}" stop-opacity="0"/></linearGradient></defs>`;
  const paint = `fill="url(#${fill})" stroke="${scheme.rim}" stroke-width="${n(s)}" stroke-linejoin="round"`;
  const inset = s / 2;
  const iw = w - s;
  const ih = h - s;
  let body = "";
  switch (shape) {
    case "circle":
      body =
        `<ellipse cx="${n(w / 2)}" cy="${n(h / 2)}" rx="${n(iw / 2)}" ry="${n(ih / 2)}" ${paint}/>` +
        `<ellipse cx="${n(w / 2)}" cy="${n(h * 0.3)}" rx="${n(iw * 0.36)}" ry="${n(ih * 0.18)}" fill="url(#${gloss})"/>`;
      break;
    case "long": {
      const r = ih / 2;
      body =
        `<rect x="${n(inset)}" y="${n(inset)}" width="${n(iw)}" height="${n(ih)}" rx="${n(r)}" ${paint}/>` +
        `<rect x="${n(inset + r * 0.6)}" y="${n(inset + s)}" width="${n(iw - r * 1.2)}" height="${n(ih * 0.36)}" rx="${n(ih * 0.18)}" fill="url(#${gloss})"/>`;
      break;
    }
    case "tab": {
      const r = Math.min(iw, ih) * 0.32;
      body =
        `<path d="M${n(inset)} ${n(h)} V${n(inset + r)} Q${n(inset)} ${n(inset)} ${n(inset + r)} ${n(inset)} ` +
        `H${n(w - inset - r)} Q${n(w - inset)} ${n(inset)} ${n(w - inset)} ${n(inset + r)} V${n(h)} Z" ${paint}/>` +
        `<rect x="${n(inset + r * 0.7)}" y="${n(inset + s)}" width="${n(iw - r * 1.4)}" height="${n(ih * 0.28)}" rx="${n(ih * 0.14)}" fill="url(#${gloss})"/>`;
      break;
    }
    case "card": {
      const r = Math.min(iw, ih) * 0.12;
      body =
        `<rect x="${n(inset)}" y="${n(inset)}" width="${n(iw)}" height="${n(ih)}" rx="${n(r)}" ${paint}/>` +
        `<rect x="${n(inset + s)}" y="${n(inset + s)}" width="${n(iw - 2 * s)}" height="${n(ih * 0.22)}" rx="${n(r * 0.7)}" fill="${scheme.rim}" fill-opacity="0.28"/>` +
        `<rect x="${n(inset + s * 2)}" y="${n(inset + ih * 0.3)}" width="${n(iw - 4 * s)}" height="${n(ih * 0.2)}" rx="${n(r * 0.6)}" fill="url(#${gloss})"/>`;
      break;
    }
    case "cross": {
      // A diamond with soft corners: the shape of the big buttons of a main menu.
      const r = Math.min(iw, ih) * 0.16;
      const side = Math.min(iw, ih) / Math.SQRT2;
      body =
        `<g transform="translate(${n(w / 2)} ${n(h / 2)}) scale(${n(iw / Math.min(iw, ih))} ${n(ih / Math.min(iw, ih))}) rotate(45)">` +
        `<rect x="${n(-side / 2)}" y="${n(-side / 2)}" width="${n(side)}" height="${n(side)}" rx="${n(r)}" ${paint}/>` +
        `</g>` +
        `<ellipse cx="${n(w / 2)}" cy="${n(h * 0.34)}" rx="${n(iw * 0.2)}" ry="${n(ih * 0.1)}" fill="url(#${gloss})"/>`;
      break;
    }
    case "roundedSquare": {
      const r = Math.min(iw, ih) * 0.22;
      body =
        `<rect x="${n(inset)}" y="${n(inset)}" width="${n(iw)}" height="${n(ih)}" rx="${n(r)}" ${paint}/>` +
        `<rect x="${n(inset + r * 0.6)}" y="${n(inset + s)}" width="${n(iw - r * 1.2)}" height="${n(ih * 0.3)}" rx="${n(r * 0.6)}" fill="url(#${gloss})"/>`;
      break;
    }
    default:
      return "";
  }
  return defs + body;
}

/** A user's own symbol of the sample library: a four-point spark or a heart. */
export function userSymbolMarkup(design: "spark" | "heart" | "logo", x: number, y: number, side: number, color: string | null): string {
  const at = `transform="translate(${n(x)} ${n(y)}) scale(${n(side / 100)})"`;
  if (design === "heart") {
    return `<path ${at} fill="${color ?? "#ff5d8f"}" d="M50 88 C10 58 6 34 22 20 C34 10 46 16 50 28 C54 16 66 10 78 20 C94 34 90 58 50 88 Z"/>`;
  }
  if (design === "logo") {
    return (
      `<g ${at}><rect x="6" y="6" width="88" height="88" rx="22" fill="#20263c"/>` +
      `<path d="M28 70 V30 H44 L50 44 L56 30 H72 V70 H60 V48 L50 66 L40 48 V70 Z" fill="${color ?? "#ffd166"}"/></g>`
    );
  }
  return `<path ${at} fill="${color ?? "#ffe066"}" d="M50 4 C54 34 66 46 96 50 C66 54 54 66 50 96 C46 66 34 54 4 50 C34 46 46 34 50 4 Z"/>`;
}

/** A bundled symbol's SVG placed in a square, in one color. */
export function symbolMarkup(
  svg: string,
  background: "none" | "firstPath",
  x: number,
  y: number,
  side: number,
  color: string,
): string {
  let text = svg.replace(/<!--.*?-->/gs, "").trim();
  if (background === "firstPath") {
    // The set draws each symbol in white on a filled square: the square goes, the white is the symbol.
    text = text.replace(/<path\b[^>]*\/>|<path\b[^>]*>.*?<\/path>/s, "").replace(/fill="#fff(?:fff)?"/gi, 'fill="currentColor"');
  }
  const open = /<svg\b([^>]*)>/s.exec(text);
  if (!open) {
    return "";
  }
  const attributes = open[1]
    .replace(/\s(?:width|height|class|x|y|xmlns)="[^"]*"/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const inner = text.slice(open.index + open[0].length).replace(/<\/svg>\s*$/, "");
  return `<svg x="${n(x)}" y="${n(y)}" width="${n(side)}" height="${n(side)}" color="${color}" ${attributes}>${inner}</svg>`;
}

const QUALITY_FACTOR: Record<MenuMakerQuality, number> = { sd: 0.25, hd: 0.5, uhd: 1 };

/** The effects of a layer that are on. Font Maker's stand-in draws its letters with them too. */
export type Fx = { blending: MassFxBlendingOptions | null; globalLight: MassFxGlobalLight | null; effects: MassFxEffect[] };

export function fxOf(resolved: MenuFxResolved): Fx {
  return {
    blending: resolved.blending.value,
    globalLight: resolved.globalLight.value,
    effects: resolved.effects.flatMap((effect) => (effect.value?.enabled ? [effect.value] : [])),
  };
}

/** How far the effects reach past the layer, in pixels at `quality`. */
export function fxReach(fx: Fx, quality: MenuMakerQuality): number {
  const k = QUALITY_FACTOR[quality];
  let reach = 0;
  for (const effect of fx.effects) {
    if (effect.type === "stroke" && effect.position !== "inside") {
      reach = Math.max(reach, effect.size * k);
    } else if (effect.type === "dropShadow") {
      reach = Math.max(reach, (effect.distance + effect.size * 1.5) * k);
    } else if (effect.type === "outerGlow") {
      reach = Math.max(reach, effect.size * 1.6 * k);
    }
  }
  return Math.ceil(reach);
}

/**
 * The layer effects as an SVG filter. An approximation for the browser: stroke, shadows, glows,
 * a color overlay and a simple bevel. Satin and pattern overlay are not drawn, and a gradient
 * overlay is drawn by `gradientOverlayMarkup`.
 */
function fxFilter(id: string, fx: Fx, quality: MenuMakerQuality): string {
  const k = QUALITY_FACTOR[quality];
  const light = fx.globalLight ?? { angle: 90, altitude: 30 };
  const under: string[] = [];
  const over: string[] = [];
  let parts = "";
  let count = 0;
  const name = (): string => `${id}r${(count += 1)}`;
  const flooded = (alpha: string, color: MassFxRgb, opacity: number): string => {
    const flood = name();
    const result = name();
    parts +=
      `<feFlood flood-color="${rgb(color)}" flood-opacity="${n(opacity / 100)}" result="${flood}"/>` +
      `<feComposite in="${flood}" in2="${alpha}" operator="in" result="${result}"/>`;
    return result;
  };
  const offsetOf = (effect: { angle: number; useGlobalLight: boolean; distance: number }): [number, number] => {
    const angle = ((effect.useGlobalLight ? light.angle : effect.angle) * Math.PI) / 180;
    return [-Math.cos(angle) * effect.distance * k, Math.sin(angle) * effect.distance * k];
  };

  for (const effect of fx.effects) {
    switch (effect.type) {
      case "dropShadow": {
        const [dx, dy] = offsetOf(effect);
        const blur = name();
        const moved = name();
        parts +=
          `<feGaussianBlur in="SourceAlpha" stdDeviation="${n(Math.max(0.01, (effect.size * k) / 2))}" result="${blur}"/>` +
          `<feOffset in="${blur}" dx="${n(dx)}" dy="${n(dy)}" result="${moved}"/>`;
        under.unshift(flooded(moved, effect.color, effect.opacity));
        break;
      }
      case "outerGlow": {
        const blur = name();
        const strong = name();
        parts +=
          `<feGaussianBlur in="SourceAlpha" stdDeviation="${n(Math.max(0.01, (effect.size * k) / 1.6))}" result="${blur}"/>` +
          `<feComponentTransfer in="${blur}" result="${strong}"><feFuncA type="linear" slope="1.8"/></feComponentTransfer>`;
        under.push(flooded(strong, effect.color, effect.opacity));
        break;
      }
      case "stroke": {
        const size = Math.max(0.01, effect.size * k);
        if (effect.position === "inside") {
          const small = name();
          const ring = name();
          parts +=
            `<feMorphology in="SourceAlpha" operator="erode" radius="${n(size)}" result="${small}"/>` +
            `<feComposite in="SourceAlpha" in2="${small}" operator="out" result="${ring}"/>`;
          over.push(flooded(ring, effect.color, effect.opacity));
        } else {
          const big = name();
          parts += `<feMorphology in="SourceAlpha" operator="dilate" radius="${n(effect.position === "center" ? size / 2 : size)}" result="${big}"/>`;
          under.push(flooded(big, effect.color, effect.opacity));
        }
        break;
      }
      case "colorOverlay":
        over.push(flooded("SourceAlpha", effect.color, effect.opacity));
        break;
      case "innerShadow":
      case "innerGlow": {
        const outside = name();
        const blur = name();
        const moved = name();
        const inside = name();
        const [dx, dy] = effect.type === "innerShadow" ? offsetOf(effect) : [0, 0];
        parts +=
          `<feComponentTransfer in="SourceAlpha" result="${outside}"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer>` +
          `<feGaussianBlur in="${outside}" stdDeviation="${n(Math.max(0.01, (effect.size * k) / 2))}" result="${blur}"/>` +
          `<feOffset in="${blur}" dx="${n(dx)}" dy="${n(dy)}" result="${moved}"/>` +
          `<feComposite in="${moved}" in2="SourceAlpha" operator="in" result="${inside}"/>`;
        over.push(flooded(inside, effect.color, effect.opacity));
        break;
      }
      case "bevelEmboss": {
        const blur = name();
        const azimuth = effect.useGlobalLight ? light.angle : effect.angle;
        const elevation = effect.useGlobalLight ? light.altitude : effect.altitude;
        parts += `<feGaussianBlur in="SourceAlpha" stdDeviation="${n(Math.max(0.3, (effect.size * k) / 2.5))}" result="${blur}"/>`;
        const lit = (towards: number, color: MassFxRgb, opacity: number): string => {
          const spec = name();
          const inside = name();
          const faded = name();
          parts +=
            `<feSpecularLighting in="${blur}" surfaceScale="${n(2 + effect.depth / 40)}" specularConstant="1" specularExponent="14" lighting-color="${rgb(color)}" result="${spec}">` +
            `<feDistantLight azimuth="${n(-towards)}" elevation="${n(elevation)}"/></feSpecularLighting>` +
            `<feComposite in="${spec}" in2="SourceAlpha" operator="in" result="${inside}"/>` +
            `<feComponentTransfer in="${inside}" result="${faded}"><feFuncA type="linear" slope="${n(opacity / 100)}"/></feComponentTransfer>`;
          return faded;
        };
        over.push(lit(azimuth, effect.highlightColor, effect.highlightOpacity));
        over.push(lit(azimuth + 180, effect.shadowColor, effect.shadowOpacity));
        break;
      }
      default:
        break;
    }
  }
  const merge = [...under, "SourceGraphic", ...over].map((result) => `<feMergeNode in="${result}"/>`).join("");
  return (
    `<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%" color-interpolation-filters="sRGB">` +
    `${parts}<feMerge>${merge}</feMerge></filter>`
  );
}

/** A gradient overlay over a layer: the gradient, shown where the layer is. */
function gradientOverlayMarkup(layerId: string, fx: Fx, x: number, y: number, w: number, h: number): string {
  let out = "";
  for (const effect of fx.effects) {
    if (effect.type !== "gradientOverlay") {
      continue;
    }
    const gradient = nextId("go");
    const mask = nextId("gm");
    const stops = [...effect.fill.gradient.colorStops]
      .sort((a, b) => a.location - b.location)
      .map((stop) => `<stop offset="${n(stop.location / 100)}" stop-color="${rgb(stop.color)}"/>`)
      .join("");
    const angle = ((effect.fill.reverse ? effect.fill.angle + 180 : effect.fill.angle) * Math.PI) / 180;
    const dx = Math.cos(angle) / 2;
    const dy = -Math.sin(angle) / 2;
    out +=
      `<defs><linearGradient id="${gradient}" x1="${n(0.5 - dx)}" y1="${n(0.5 - dy)}" x2="${n(0.5 + dx)}" y2="${n(0.5 + dy)}">${stops}</linearGradient>` +
      `<mask id="${mask}" style="mask-type:alpha"><use href="#${layerId}"/></mask></defs>` +
      `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="url(#${gradient})" opacity="${n(effect.opacity / 100)}" mask="url(#${mask})"/>`;
  }
  return out;
}

/** A layer with its effects on it. */
export function withFx(markup: string, fx: Fx, quality: MenuMakerQuality, box: [number, number, number, number]): string {
  if (!markup) {
    return "";
  }
  const opacity = fx.blending ? fx.blending.opacity / 100 : 1;
  if (fx.effects.length === 0) {
    return opacity < 1 ? `<g opacity="${n(opacity)}">${markup}</g>` : markup;
  }
  const layer = nextId("ly");
  const filter = nextId("fx");
  return (
    `<defs>${fxFilter(filter, fx, quality)}</defs>` +
    `<g filter="url(#${filter})" opacity="${n(opacity)}">` +
    `<g id="${layer}">${markup}</g>${gradientOverlayMarkup(layer, fx, ...box)}</g>`
  );
}

export type LabelStyle = {
  text: string;
  font: string | null;
  weight: number;
  italic: boolean;
  color: string;
  scale: number;
  stroke: MenuMakerLabelStroke | null;
  shadow: MenuMakerLabelShadow | null;
};

function labelMarkup(label: LabelStyle, slot: MenuMakerSlot, w: number, h: number): string {
  const lines = label.text.split("\n").slice(0, 4);
  const longest = Math.max(1, ...lines.map((line) => line.length));
  const boxW = slot.w * w;
  const boxH = slot.h * h;
  const size = Math.max(3, Math.min((boxH / lines.length) * 0.82, boxW / (longest * 0.6))) * label.scale;
  const cx = slot.cx * w;
  const top = slot.cy * h - ((lines.length - 1) * size * 1.08) / 2;
  const family = label.font ? `'${label.font.replace(/['"\\<>&]/g, "")}', ` : "";
  let filter = "";
  let defs = "";
  if (label.shadow) {
    const id = nextId("ls");
    defs =
      `<defs><filter id="${id}" x="-40%" y="-40%" width="180%" height="180%"><feDropShadow dx="${n(label.shadow.offset[0] * size)}" dy="${n(label.shadow.offset[1] * size)}" ` +
      `stdDeviation="${n(label.shadow.blur * size)}" flood-color="${label.shadow.color}" flood-opacity="${n(label.shadow.opacity)}"/></filter></defs>`;
    filter = ` filter="url(#${id})"`;
  }
  const stroke = label.stroke
    ? ` stroke="${label.stroke.color}" stroke-width="${n(label.stroke.width * size * 2)}" stroke-linejoin="round" paint-order="stroke"`
    : "";
  const spans = lines
    .map((line, index) => `<tspan x="${n(cx)}" y="${n(top + index * size * 1.08)}">${escapeXml(line)}</tspan>`)
    .join("");
  return (
    `${defs}<text text-anchor="middle" dominant-baseline="central" font-family="${family}'DejaVu Sans', Arial, sans-serif" ` +
    `font-size="${n(size)}" font-weight="${label.weight}"${label.italic ? ' font-style="italic"' : ""} fill="${label.color}"${stroke}${filter}>${spans}</text>`
  );
}

/** The colors of a template as the engine changes them: a tint, then hue, saturation, brightness. */
export type TemplateColor = {
  /** `#rrggbb`, or `null` for no tint. */
  tint: string | null;
  /** Degrees. */
  hue: number;
  /** -1 to 1. */
  saturation: number;
  /** -1 to 1. */
  brightness: number;
};

/** `color` when it changes anything, else `null`. */
export function templateColorOf(color: TemplateColor): TemplateColor | null {
  const tinted = color.tint !== null && color.tint.toLowerCase() !== "#ffffff";
  return tinted || color.hue !== 0 || color.saturation !== 0 || color.brightness !== 0 ? color : null;
}

/**
 * The template in its changed colors, as an SVG filter. The tint and the brightness are what the
 * engine does; the turn of the hue and the saturation are the browser's own, which is close.
 */
function withTemplateColor(markup: string, color: TemplateColor | null): string {
  if (!color || markup === "") {
    return markup;
  }
  let parts = "";
  if (color.tint !== null) {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.tint!.slice(at, at + 2), 16) / 255);
    parts += `<feColorMatrix type="matrix" values="${n(r)} 0 0 0 0  0 ${n(g)} 0 0 0  0 0 ${n(b)} 0 0  0 0 0 1 0"/>`;
  }
  if (color.hue !== 0) {
    parts += `<feColorMatrix type="hueRotate" values="${n(color.hue)}"/>`;
  }
  if (color.saturation !== 0) {
    parts += `<feColorMatrix type="saturate" values="${n(1 + color.saturation)}"/>`;
  }
  if (color.brightness !== 0) {
    // Toward white keeps the slope below one and lifts every channel; toward black only scales.
    const slope = 1 - Math.abs(color.brightness);
    const lift = Math.max(color.brightness, 0);
    const channel = `type="linear" slope="${n(slope)}" intercept="${n(lift)}"`;
    parts += `<feComponentTransfer><feFuncR ${channel}/><feFuncG ${channel}/><feFuncB ${channel}/></feComponentTransfer>`;
  }
  const id = nextId("color");
  return (
    `<defs><filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">${parts}</filter></defs>` +
    `<g filter="url(#${id})">${markup}</g>`
  );
}

export type ButtonDrawing = {
  width: number;
  height: number;
  shape: MenuMakerShape;
  slots: MenuMakerShapeSlots | undefined;
  quality: MenuMakerQuality;
  /** The template as markup for the button's box, or `null` for none. */
  template: ((w: number, h: number) => string) | null;
  templateScale: number;
  /** What is done to the template's colors, or `null` for nothing. */
  templateColor: TemplateColor | null;
  /** The symbol in a square at `x`, `y` of `side`, or `null` for none. */
  symbol: ((x: number, y: number, side: number) => string) | null;
  symbolScale: number;
  symbolPadding: number;
  symbolOffset: [number, number];
  symbolRotation: number;
  symbolFlip: "none" | "horizontal" | "vertical" | "both";
  label: LabelStyle | null;
  fxTemplate: Fx;
  fxSymbol: Fx;
};

const FALLBACK_SLOTS: MenuMakerShapeSlots = {
  name: "",
  symbol: { cx: 0.5, cy: 0.5, w: 0.7, h: 0.7 },
  symbolWithLabel: { cx: 0.5, cy: 0.38, w: 0.6, h: 0.5 },
  label: { cx: 0.5, cy: 0.78, w: 0.84, h: 0.24 },
  labelOnly: { cx: 0.5, cy: 0.5, w: 0.82, h: 0.6 },
  symbolBoxFromHeight: false,
};

/** A button as an SVG picture, with how much room was added around it for the effects. */
export function drawButton(drawing: ButtonDrawing): { svg: string; width: number; height: number; reach: number } {
  const { width: w, height: h, quality } = drawing;
  const slots = drawing.slots ?? FALLBACK_SLOTS;
  const reach = Math.max(fxReach(drawing.fxTemplate, quality), fxReach(drawing.fxSymbol, quality));
  const label = drawing.label && drawing.label.text.trim() !== "" ? drawing.label : null;

  let template = "";
  if (drawing.template) {
    const scale = drawing.templateScale;
    const inner = drawing.template(w, h);
    template =
      scale === 1
        ? inner
        : `<g transform="translate(${n((w * (1 - scale)) / 2)} ${n((h * (1 - scale)) / 2)}) scale(${n(scale)})">${inner}</g>`;
    template = withTemplateColor(template, drawing.templateColor);
  }

  let top = "";
  if (drawing.symbol) {
    const slot = label ? slots.symbolWithLabel : slots.symbol;
    const boxH = slot.h * h;
    const boxW = slots.symbolBoxFromHeight ? boxH : slot.w * w;
    const side = Math.min(boxW, boxH) * (1 - 2 * drawing.symbolPadding) * drawing.symbolScale;
    const cx = slot.cx * w + drawing.symbolOffset[0] * w;
    const cy = slot.cy * h + drawing.symbolOffset[1] * h;
    const flipX = drawing.symbolFlip === "horizontal" || drawing.symbolFlip === "both" ? -1 : 1;
    const flipY = drawing.symbolFlip === "vertical" || drawing.symbolFlip === "both" ? -1 : 1;
    const placed = drawing.symbol(cx - side / 2, cy - side / 2, side);
    top +=
      drawing.symbolRotation !== 0 || flipX < 0 || flipY < 0
        ? `<g transform="translate(${n(cx)} ${n(cy)}) rotate(${n(drawing.symbolRotation)}) scale(${flipX} ${flipY}) translate(${n(-cx)} ${n(-cy)})">${placed}</g>`
        : placed;
  }
  if (label) {
    top += labelMarkup(label, drawing.symbol ? slots.label : slots.labelOnly, w, h);
  }

  const box: [number, number, number, number] = [0, 0, w, h];
  const body = withFx(template, drawing.fxTemplate, quality, box) + withFx(top, drawing.fxSymbol, quality, box);
  const fullW = w + reach * 2;
  const fullH = h + reach * 2;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fullW}" height="${fullH}" viewBox="${-reach} ${-reach} ${fullW} ${fullH}">` +
    `${body}</svg>`;
  return { svg, width: fullW, height: fullH, reach };
}

/** A picture of the whole box with `markup` in it. */
export function pictureSvg(markup: string, w: number, h: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${markup}</svg>`;
}
