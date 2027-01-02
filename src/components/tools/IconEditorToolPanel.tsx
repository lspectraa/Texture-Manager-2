import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { basenameForDisplay } from "../../utils/pathDisplay";
import { invoke } from "@tauri-apps/api/core";
import { pickUserFile, pickUserSaveFile, finalizeUserSave } from "../../services/tauriPicker";
import { useTranslation } from "react-i18next";
import { AppTooltip } from "../AppTooltip";
import { OverlayPortal } from "../OverlayPortal";
import { PanelResizeHandle } from "./chrome/PanelResizeHandle";
import { PANEL_LIMITS, useStoredPanelWidth, type PanelLimits } from "./chrome/panelWidth";
import { GlassFrost } from "../GlassFrost";
import {
  FolderOpen,
  Save,
  Download,
  Search,
  PencilLine,
  Copy,
  Upload,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  RotateCw,
  RefreshCw,
  Palette,
  Trash2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  FileCode2,
  Layers3,
  Undo2,
  Redo2,
  AlignJustify,
  Sun,
  FileOutput,
  WandSparkles,
} from "lucide-react";
import iconEditorBackgroundManifest from "../../config/iconEditorBackgroundManifest.json";
import { invokeErrorMessage, summarizeBackendErrorMessage, normalizeBackendErrorMessage } from "../../utils/invokeErrorMessage";
import { isTauriRuntime } from "../../services/tauriOperations";
import { usePinchZoom } from "../../hooks/usePinchZoom";
import { isMobileShell } from "../../utils/platform";
import { TabsB } from "./layout/TabsB";
import { contentScaleForPlistPath } from "../../utils/iconEditorGraphicsTier";
import {
  isDiscardingMobileHistory,
  noteMobileHistoryPop,
  popMobileHistory,
  pushMobileHistory,
} from "../../utils/mobileHistory";
import {
  extractIconEditorFrames,
  getIconEditorPngDataUrl,
  getIconEditorSheetInfo,
  type IconEditorRotateDirection,
  IconEditorExtractedFrame,
  IconEditorFrameInfo,
  IconEditorFrameTextureUpdate,
  IconEditorPoint,
  IconEditorSheetInfo,
  IconEditorSize,
  copyIconEditorSheet,
  createIconEditorSheet,
  isIconEditorRenameTargetConflict,
  renameIconEditorSheet,
  saveIconEditorPlist,
  swapRenameIconEditorSheet,
} from "../../services/tauriIconEditor";
import {
  clearIconEditorHistory,
  cloneIconEditorSpriteEdits,
  commitIconEditorHistory,
  iconEditorSpriteEditsEqual,
  initialIconEditorHistory,
  loadIconEditorHistory,
  redoIconEditorHistory,
  saveIconEditorHistory,
  setIconEditorIconFx,
  settleIconEditorIconFx,
  undoIconEditorHistory,
  type IconEditorHistoryState,
  type IconEditorSerializedTextureEdit,
  type IconEditorSpriteEdits,
} from "../../services/iconEditorHistory";
import { useIconEditorGeneratedGlow } from "../../hooks/useIconEditorGeneratedGlow";
import {
  compositeGlowSourceLayers,
  glowGenBodyLayer,
  glowGenKeyForComponent,
  glowGenSettingsSignature,
  glowGenSourceLayers,
  glowGenSourceToken,
  glowMakerOwnedOffset,
  glowOffsetForCompositeSource,
  isGlowMakerOwnedFrame,
  resolveGlowGenSettings,
  type GeneratedGlowFrame,
  type GlowGenJob,
  type GlowGenNamedLayer,
  type GlowGenSettings,
} from "../../utils/iconEditorGeneratedGlow";
import {
  buildCanvasFromDataUrl,
  buildCanvasFromSpritePng,
  canvasToPngDataUrl,
  cropCanvasByTrimInsets,
  mergeAdjustedSpriteOffset,
  trimTransparentEdgesFromCanvas,
  type PendingFrameTextureEdit,
  type TrimInsets,
} from "../../utils/iconEditorCanvas";
import {
  drawIconFx,
  iconFxEdits,
  iconFxFramesOf,
  iconFxOriginals,
  iconFxStyleOf,
  sameTextureEdit,
  type IconFxDrawing,
  type IconFxFrame,
  type IconFxIcon,
  type SavedIconFx,
} from "../../utils/iconEditorIconFx";
import { useIconFxDrawing, type IconFxProblem } from "../../hooks/useIconFxDrawing";
import { useStageFitAboveSheet } from "../../hooks/useStageFitAboveSheet";
import { useWhenSettled } from "../../hooks/useWhenSettled";
import { useDrawnOptions } from "../../hooks/useCustomPatterns";
import { lastIconFxOptions, useKeptIconFxOptions } from "../../hooks/useMassFxHistory";
import {
  defaultIconFxOptions,
  hasMassFxSpriteType,
  massFxStyleDoesSomething,
  type MassFxHistoryAction,
  type MassFxOptions,
} from "../../domain/massFx";
import { IconEditorColorControls, TINT_TARGETS, type TintTarget } from "./IconEditorColorControls";
import { IconFxControls, IconFxStatus, type IconFxNotice } from "./IconEditorIconFx";
import { generateSecondarySprite } from "../../utils/iconEditorGeneratedSecondary";
import { IconEditorGeneratedGlowControls } from "./IconEditorGeneratedGlowControls";
import { IconEditorGeneratedSecondaryControls } from "./IconEditorGeneratedSecondaryControls";
import { MobileSheet } from "../mobile/MobileSheet";

type IconLayerRole = "primary" | "secondary" | "extra" | "glow" | "capsule";
type RobotPartId = "01" | "02" | "03" | "04";
type IconEditorMobileSurface = "frames" | "inspector" | "colors" | "iconFx" | "export";

type BackgroundLayer = {
  id: string;
  src: string;
  zIndex: number;
  opacity?: number;
  mode?: "cover" | "tile";
  /** Used when mode is cover (CSS object-position). */
  objectPosition?: string;
  tileWidth?: number;
  tileHeight?: number;
  repeatX?: number;
  repeatY?: number;
  anchorBottom?: boolean;
};

type DragState = {
  role: IconLayerRole;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startOffset: IconEditorPoint;
  historyStartSnapshot: IconEditorSpriteEdits;
};

const BASE_ROLES: IconLayerRole[] = ["glow", "secondary", "primary", "extra"];
const BIRD_CAPSULE_ROLES: IconLayerRole[] = ["capsule"];
const BASE_LAYER_ROLES: IconLayerRole[] = ["glow", "secondary", "primary", "extra"];
const BIRD_LAYER_ROLES: IconLayerRole[] = ["glow", "capsule", "secondary", "primary", "extra"];

const ROBOT_PART_DRAW_ORDER: RobotPartId[] = ["02", "03", "04", "01"];
const ROBOT_PART_KEYS: Record<RobotPartId, string> = {
  "01": "robotParts.head",
  "02": "robotParts.body",
  "03": "robotParts.leg",
  "04": "robotParts.foot",
};
/** Stacking between robot parts (each part’s layers live in a wrapper with this z-index). */
const ROBOT_PART_Z_BASE: Record<RobotPartId, number> = {
  "02": 300,
  "01": 200,
  "04": 150,
  /** Above echo back-foot (140); tweak with `ROBOT_ECHO_Z`. */
  "03": 145,
};
/** Robot glow wrappers sit below all part shells (min `ROBOT_PART_Z_BASE` is 100). */
const ROBOT_GLOW_BACK_Z_BASE = 5;
/** Echo (back) limb glows: above main glow, below echo solids (`ROBOT_ECHO_Z` min 125). */
const ROBOT_ECHO_GLOW_Z_BASE = 108;
/** Game duplicate of body/leg/foot: draw after glow, below head (200), same frames, view-only. */
const ROBOT_ECHO_PART_STACK: RobotPartId[] = ["03", "04", "02"];
const ROBOT_ECHO_SHIFT_X = -20;
const ROBOT_ECHO_Z: Partial<Record<RobotPartId, number>> = {
  "03": 125,
  "04": 140,
  "02": 155,
};
/**
 * View-only nudge for the echo (back) body only, in stage px (+X right, +Y down).
 * Applied after `ROBOT_ECHO_SHIFT_X` / main `ROBOT_PART_VIEW_OFFSET` for part 02.
 */
const ROBOT_ECHO_BODY_VIEW_NUDGE: { x: number; y: number } = { x: 15, y: -4 };
/**
 * View-only nudge for the echo (back) leg only, in stage px (+X right, +Y down).
 * Applied after `ROBOT_ECHO_SHIFT_X` / main `ROBOT_PART_VIEW_OFFSET` for part 03.
 */
const ROBOT_ECHO_LEG_VIEW_NUDGE: { x: number; y: number } = { x: 9, y: 0 };
/** View-only pixel nudge per part (applied at primary anchor before plist offsets). */
const ROBOT_PART_VIEW_OFFSET: Record<RobotPartId, { x: number; y: number }> = {
  "01": { x: -9, y: -64 },
  "02": { x: -31, y: -34 },
  "03": { x: -25, y: -15 },
  "04": { x: 0, y: 0 },
};

/** Draw order: back (04) under body (01); legs (03, 02) above. */
const SPIDER_PART_DRAW_ORDER: RobotPartId[] = ["04", "01", "03", "02"];
const SPIDER_PART_KEYS: Record<RobotPartId, string> = {
  "01": "spiderParts.body",
  "02": "spiderParts.frontLegs",
  "03": "spiderParts.backLegs",
  "04": "spiderParts.back",
};
const SPIDER_PART_Z_BASE: Record<RobotPartId, number> = {
  "04": 100,
  "01": 200,
  "03": 280,
  "02": 300,
};
const SPIDER_GLOW_BACK_Z_BASE = 5;
/** Editor-only nudges per part (stage px); tune to match in-game layout. */
const SPIDER_PART_VIEW_OFFSET: Record<RobotPartId, { x: number; y: number }> = {
  "01": { x: 0, y: -18 },
  "02": { x: -12, y: 21 },
  "03": { x: -53, y: 23 },
  "04": { x: -18, y: 0 },
};

/** View-only duplicate front legs (part 02): behind body; same frames as main 02, dimmed like robot echo. */
const SPIDER_FRONT_LEG_ECHO_SHIFT_X = 0;
const SPIDER_FRONT_LEG_ECHO_NUDGE_FLIP: { x: number; y: number } = { x: 65, y: 0 };
const SPIDER_FRONT_LEG_ECHO_NUDGE_COPY: { x: number; y: number } = { x: 31, y: 0 };
const SPIDER_FRONT_LEG_ECHO_GLOW_Z_BASE = 108;
const SPIDER_FRONT_LEG_ECHO_SOLID_Z_FLIPPED = 118;
const SPIDER_FRONT_LEG_ECHO_SOLID_Z_COPY = 122;

type SpiderFrontLegEchoVariant = "flipH" | "copy";

function computeSpiderFrontLegEchoWrapAnchor(
  variant: SpiderFrontLegEchoVariant,
  primaryOffset: IconEditorPoint,
  stageOriginY: number,
  contentScale: number,
): { baseX: number; baseY: number } {
  const viewNudge = SPIDER_PART_VIEW_OFFSET["02"];
  const extra = variant === "flipH" ? SPIDER_FRONT_LEG_ECHO_NUDGE_FLIP : SPIDER_FRONT_LEG_ECHO_NUDGE_COPY;
  return {
    baseX:
      STAGE_ORIGIN_X +
      stageOffset(primaryOffset.x, contentScale) +
      viewNudge.x +
      SPIDER_FRONT_LEG_ECHO_SHIFT_X +
      extra.x,
    baseY:
      stageOriginY - stageOffset(primaryOffset.y, contentScale) + viewNudge.y + extra.y,
  };
}

function computeRobotEchoWrapAnchor(
  partId: RobotPartId,
  primaryOffset: IconEditorPoint,
  stageOriginY: number,
  contentScale: number,
): { baseX: number; baseY: number } {
  const viewNudge = ROBOT_PART_VIEW_OFFSET[partId];
  const extra =
    partId === "02"
      ? ROBOT_ECHO_BODY_VIEW_NUDGE
      : partId === "03"
        ? ROBOT_ECHO_LEG_VIEW_NUDGE
        : { x: 0, y: 0 };
  return {
    baseX:
      STAGE_ORIGIN_X +
      stageOffset(primaryOffset.x, contentScale) +
      viewNudge.x +
      ROBOT_ECHO_SHIFT_X +
      extra.x,
    baseY:
      stageOriginY - stageOffset(primaryOffset.y, contentScale) + viewNudge.y + extra.y,
  };
}
const STAGE_BASE_WIDTH = 980;
const STAGE_BASE_HEIGHT = 620;
/** Anchor center shared by all layers (CSS positions this point; layer uses translate(-50%,-50%)). */
const STAGE_ORIGIN_X = STAGE_BASE_WIDTH / 2;
/** When no sheet is loaded yet, approximate vertical anchor. */
const FALLBACK_STAGE_ORIGIN_Y = STAGE_BASE_HEIGHT / 2 + 120;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const OFFSET_STEP = 0.5;
const OFFSET_BUMP_COARSE = 1;
/** Plist `spriteOffset` units map 1:1 to stage pixels at UHD; lower tiers scale up in preview. */
const OFFSET_SCALE = 1;
/** Nearest-neighbor display scale for stage (icons + backdrop); multiplied by zoom on the stage transform. */
const VIEW_PIXEL_SCALE = 2;
const ICON_VISUAL_SCALE = 1;

function stageOffset(value: number, contentScale: number): number {
  return value * OFFSET_SCALE * contentScale;
}

/** Trim inset px from the atlas — scale with tier like sprite dimensions. */
function stageTrimPx(value: number, contentScale: number): number {
  return value * contentScale;
}

function layerDisplaySize(
  displayCanvas: HTMLCanvasElement | null | undefined,
  spriteSize: IconEditorSize | undefined,
  contentScale: number,
): { width: number; height: number } {
  if (displayCanvas) {
    return {
      width: Math.max(1, displayCanvas.width * contentScale),
      height: Math.max(1, displayCanvas.height * contentScale),
    };
  }
  return {
    width: Math.max(1, (spriteSize?.width ?? 1) * ICON_VISUAL_SCALE * contentScale),
    height: Math.max(1, (spriteSize?.height ?? 1) * ICON_VISUAL_SCALE * contentScale),
  };
}
/** Only this fraction of the floor strip is visible (anchored to bottom). */
const FLOOR_VISIBLE_FRACTION = 0.25;

/** Name offered for a sheet that has none yet. */
const DEFAULT_SHEET_STEM = "player_01-uhd";

const manifestLayers = iconEditorBackgroundManifest as BackgroundLayer[];

function getGameFloorTileSpec(): { tileHeight: number; repeatY: number } | null {
  const floor = manifestLayers.find((layer) => layer.id === "gameFloor" && layer.mode === "tile");
  if (!floor) {
    return null;
  }
  return {
    tileHeight: Math.max(1, floor.tileHeight ?? 256),
    repeatY: Math.max(1, floor.repeatY ?? 1),
  };
}

/** Top edge of the visible floor row (must match `baseY` for `gameFloor` in render). */
function computeFloorTopY(): number {
  const spec = getGameFloorTileSpec();
  if (!spec) {
    return STAGE_BASE_HEIGHT * 0.72;
  }
  return STAGE_BASE_HEIGHT - spec.repeatY * spec.tileHeight * FLOOR_VISIBLE_FRACTION;
}

const quantizeOffset = (value: number): number => Math.round(value / OFFSET_STEP) * OFFSET_STEP;

/** Manual zoom controls snap to 10% steps (0.1). */
const snapZoomToTenth = (value: number): number => Math.round(value * 10) / 10;
const clampZoom = (value: number): number =>
  snapZoomToTenth(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)));
const clampZoomContinuous = (value: number): number =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

/** Scrollport height mapped to 100% auto zoom (typical 1080p-class layout). */
const ZOOM_AUTO_VIEWPORT_HEIGHT_BASE = 1000;
/** Scrollport height mapped to 200% auto zoom — lower values ramp zoom sooner on large windows. */
const ZOOM_AUTO_VIEWPORT_HEIGHT_FULL = 1600;
const ZOOM_AUTO_ZOOM_MIN = 1;
const ZOOM_AUTO_ZOOM_MAX = 2;

/** Linear auto zoom from scrollport height; continuous (not snapped to 10% steps). */
function computeAutoResolutionZoom(cssViewportHeight: number): number {
  const height = Math.max(1, cssViewportHeight);
  const span = Math.max(1, ZOOM_AUTO_VIEWPORT_HEIGHT_FULL - ZOOM_AUTO_VIEWPORT_HEIGHT_BASE);
  const linear = ZOOM_AUTO_ZOOM_MIN + (height - ZOOM_AUTO_VIEWPORT_HEIGHT_BASE) / span;
  return Math.min(ZOOM_AUTO_ZOOM_MAX, Math.max(ZOOM_AUTO_ZOOM_MIN, linear));
}

type IconEditorErrorInfo = { message: string; detail: string };

function toIconEditorErrorInfo(error: unknown, fallback: string): IconEditorErrorInfo {
  if (error instanceof Error) {
    const normalized = normalizeBackendErrorMessage(error.message || fallback);
    const detailParts = [normalized];
    if (error.stack && error.stack.trim() !== "") {
      detailParts.push(error.stack);
    }
    const errorWithCause = error as Error & { cause?: unknown };
    const causeText =
      typeof errorWithCause.cause === "string"
        ? errorWithCause.cause
        : errorWithCause.cause !== undefined
          ? JSON.stringify(errorWithCause.cause, null, 2)
          : "";
    if (causeText) {
      detailParts.push(`Cause: ${causeText}`);
    }
    return {
      message: summarizeBackendErrorMessage(normalized) || fallback,
      detail: detailParts.join("\n\n"),
    };
  }
  if (typeof error === "string" && error.trim() !== "") {
    const normalized = normalizeBackendErrorMessage(error);
    return {
      message: summarizeBackendErrorMessage(normalized),
      detail: normalized,
    };
  }
  if (error && typeof error === "object") {
    try {
      const serialized = JSON.stringify(error, null, 2);
      if (serialized && serialized !== "{}") {
        return { message: fallback, detail: serialized };
      }
    } catch {
      // Keep fallback detail when serialization fails.
    }
  }
  return { message: fallback, detail: fallback };
}

function cropCanvasByRect(
  source: HTMLCanvasElement,
  rect: { x: number; y: number; width: number; height: number },
): HTMLCanvasElement {
  const x = Math.max(0, Math.floor(rect.x));
  const y = Math.max(0, Math.floor(rect.y));
  const maxWidth = Math.max(1, source.width - x);
  const maxHeight = Math.max(1, source.height - y);
  const w = Math.max(1, Math.min(maxWidth, Math.ceil(rect.width)));
  const h = Math.max(1, Math.min(maxHeight, Math.ceil(rect.height)));
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const context = out.getContext("2d");
  if (!context) {
    return source;
  }
  context.imageSmoothingEnabled = false;
  context.drawImage(source, x, y, w, h, 0, 0, w, h);
  return out;
}

function formatPairF32(point: IconEditorPoint): string {
  return `{${point.x.toFixed(3)},${point.y.toFixed(3)}}`;
}

function formatIntPair(width: number, height: number): string {
  return `{${Math.round(width)},${Math.round(height)}}`;
}

function formatTextureRect(rect: { x: number; y: number; width: number; height: number }): string {
  return `{{${Math.round(rect.x)},${Math.round(rect.y)}},{${Math.round(rect.width)},${Math.round(rect.height)}}}`;
}

const makeDefaultRoleMap = (): Record<IconLayerRole, string> => ({
  primary: "",
  secondary: "",
  extra: "",
  glow: "",
  capsule: "",
});

const stripPngExtension = (name: string): string => name.replace(/\.png$/i, "").trim();

const ensurePngExtension = (name: string): string => {
  const trimmed = name.trim();
  if (!trimmed) {
    return trimmed;
  }
  return /\.png$/i.test(trimmed) ? trimmed : `${trimmed}.png`;
};

/**
 * Plist frame naming: `{type}_{number}_001`, `{type}_{number}_2_001`, `{type}_{number}_glow_001`,
 * `{type}_{number}_extra_001` (optional `.png`). Returns `{type}_{number}` stem or null if unknown.
 * Secondary uses `_<digits>_2_001` so `icon_2_001` stays primary (number 2), not secondary.
 */
function parseIconFrameStem(name: string): string | null {
  const base = stripPngExtension(name);
  const capsule = base.match(/^(.+)_(\d+)_3_001$/i);
  if (capsule) {
    return `${capsule[1]}_${capsule[2]}`;
  }
  const secondary = base.match(/^(.+)_(\d+)_2_001$/i);
  if (secondary) {
    return `${secondary[1]}_${secondary[2]}`;
  }
  const lower = base.toLowerCase();
  /** `_extra_001` before `_glow_001` so names are classified by their true suffix only. */
  if (lower.endsWith("_extra_001")) {
    return base.slice(0, -"_extra_001".length);
  }
  if (lower.endsWith("_glow_001")) {
    return base.slice(0, -"_glow_001".length);
  }
  const primary = base.match(/^(.+)_(\d+)_001$/i);
  if (primary) {
    return `${primary[1]}_${primary[2]}`;
  }
  return null;
}

function buildIconFrameNameForRole(stem: string, role: IconLayerRole): string {
  switch (role) {
    case "primary":
      return ensurePngExtension(`${stem}_001`);
    case "secondary":
      return ensurePngExtension(`${stem}_2_001`);
    case "glow":
      return ensurePngExtension(`${stem}_glow_001`);
    case "extra":
      return ensurePngExtension(`${stem}_extra_001`);
    case "capsule":
      return ensurePngExtension(`${stem}_3_001`);
  }
}

function inferStemFromFrames(frames: IconEditorFrameInfo[]): string | null {
  const primaryLike = frames.find((frame) => {
    const base = stripPngExtension(frame.name);
    return (
      /^.+_\d+_001$/i.test(base) &&
      !/^.+_\d+_2_001$/i.test(base) &&
      !/_glow_001$/i.test(base) &&
      !/_extra_001$/i.test(base)
    );
  });
  if (primaryLike) {
    const stem = parseIconFrameStem(primaryLike.name);
    if (stem) {
      return stem;
    }
  }
  for (const frame of frames) {
    const stem = parseIconFrameStem(frame.name);
    if (stem) {
      return stem;
    }
  }
  return null;
}

function stripGraphicsTierSuffix(stem: string): string {
  if (stem.toLowerCase().endsWith("-uhd")) {
    return stem.slice(0, -4);
  }
  if (stem.toLowerCase().endsWith("-hd")) {
    return stem.slice(0, -3);
  }
  return stem;
}

function plistStem(plistPath: string): string {
  return plistPath.split(/[/\\]/).pop()?.replace(/\.plist$/i, "") ?? "";
}

/** The name a frame gets when its sheet is renamed, as `apply_rename_replacements` gives it. */
function renamedFrameName(name: string, oldStem: string, newStem: string): string {
  const replaced = (text: string, from: string, to: string): string =>
    from ? text.split(from).join(to) : text;
  return replaced(
    replaced(name, oldStem, newStem),
    stripGraphicsTierSuffix(oldStem),
    stripGraphicsTierSuffix(newStem),
  );
}

function ensurePlistSavePath(path: string): string {
  const trimmed = path.trim();
  return /\.plist$/i.test(trimmed) ? trimmed : `${trimmed}.plist`;
}

function sameSheetPath(left: string, right: string): boolean {
  return left.replace(/\\/g, "/").toLowerCase() === right.replace(/\\/g, "/").toLowerCase();
}

function resolveFrameNameFromPlist(frames: IconEditorFrameInfo[], canonical: string): string | null {
  const lower = stripPngExtension(canonical).toLowerCase();
  const found = frames.find(
    (frame) => stripPngExtension(frame.name).toLowerCase() === lower,
  );
  return found?.name ?? null;
}

/** Bundled public assets only (e.g. `/icon-editor-bg/...`). No asset-protocol FS reads. */
const resolveImageUrl = (path: string): string => {
  if (!path.trim()) {
    return "";
  }
  if (path.startsWith("/") || path.startsWith("data:")) {
    return path;
  }
  return "";
};

const parseRoleFromFrameName = (name: string): IconLayerRole => {
  const base = stripPngExtension(name);
  /** Bird / UFO capsule slot: `{type}_{n}_3_001` (distinct from secondary `_2_001`). */
  if (/^.+_\d+_3_001$/i.test(base)) {
    return "capsule";
  }
  if (/^.+_\d+_2_001$/i.test(base)) {
    return "secondary";
  }
  const lower = base.toLowerCase();
  if (lower.endsWith("_extra_001")) {
    return "extra";
  }
  if (lower.endsWith("_glow_001")) {
    return "glow";
  }
  return "primary";
};

function parseRobotPartFrame(name: string): { robotStem: string; partId: RobotPartId; role: IconLayerRole } | null {
  const base = stripPngExtension(name).toLowerCase();
  const match = base.match(/^(robot_\d+)_(0[1-4])(?:_(2|glow|extra))?_001$/i);
  if (!match) {
    return null;
  }
  const roleSuffix = match[3]?.toLowerCase();
  const role: IconLayerRole =
    roleSuffix === "2"
      ? "secondary"
      : roleSuffix === "glow"
        ? "glow"
        : roleSuffix === "extra"
          ? "extra"
          : "primary";
  return {
    robotStem: match[1],
    partId: match[2] as RobotPartId,
    role,
  };
}

function parseSpiderPartFrame(name: string): { spiderStem: string; partId: RobotPartId; role: IconLayerRole } | null {
  const base = stripPngExtension(name).toLowerCase();
  const match = base.match(/^(spider_\d+)_(0[1-4])(?:_(2|glow|extra))?_001$/i);
  if (!match) {
    return null;
  }
  const roleSuffix = match[3]?.toLowerCase();
  const role: IconLayerRole =
    roleSuffix === "2"
      ? "secondary"
      : roleSuffix === "glow"
        ? "glow"
        : roleSuffix === "extra"
          ? "extra"
          : "primary";
  return {
    spiderStem: match[1],
    partId: match[2] as RobotPartId,
    role,
  };
}

const buildCanvasFromImagePath = async (imagePath: string): Promise<HTMLCanvasElement> => {
  const pngDataUrl = isTauriRuntime()
    ? await getIconEditorPngDataUrl(imagePath)
    : imagePath;
  return buildCanvasFromDataUrl(pngDataUrl);
};

const swapIconEditorSize = (size: IconEditorSize): IconEditorSize => ({
  width: size.height,
  height: size.width,
});

const rotateSpriteOffset = (
  offset: IconEditorPoint,
  direction: IconEditorRotateDirection,
): IconEditorPoint => {
  if (direction === "clockwise") {
    return { x: offset.y, y: -offset.x };
  }
  return { x: -offset.y, y: offset.x };
};

const rotateCanvas90 = (
  canvas: HTMLCanvasElement,
  direction: IconEditorRotateDirection,
): HTMLCanvasElement => {
  const out = document.createElement("canvas");
  out.width = canvas.height;
  out.height = canvas.width;
  const context = out.getContext("2d");
  if (!context) {
    return canvas;
  }
  context.imageSmoothingEnabled = false;
  if (direction === "clockwise") {
    context.translate(out.width, 0);
    context.rotate(Math.PI / 2);
  } else {
    context.translate(0, out.height);
    context.rotate(-Math.PI / 2);
  }
  context.drawImage(canvas, 0, 0);
  return out;
};

const serializeTextureEdits = (
  edits: Record<string, PendingFrameTextureEdit>,
): Record<string, IconEditorSerializedTextureEdit> =>
  Object.fromEntries(
    Object.entries(edits).map(([name, edit]) => [
      name,
      {
        pngDataUrl: canvasToPngDataUrl(edit.sourceCanvas),
        spriteSize: { ...edit.spriteSize },
        spriteSourceSize: { ...edit.spriteSourceSize },
        spriteOffset: { ...edit.spriteOffset },
        textureRotated: edit.textureRotated,
        isNewFrame: edit.isNewFrame,
      },
    ]),
  );

const deserializeTextureEdits = async (
  edits: Record<string, IconEditorSerializedTextureEdit>,
): Promise<Record<string, PendingFrameTextureEdit>> => {
  const entries = await Promise.all(
    Object.entries(edits).map(async ([name, edit]) => {
      const sourceCanvas = await buildCanvasFromSpritePng(edit.pngDataUrl);
      return [
        name,
        {
          sourceCanvas,
          spriteSize: { ...edit.spriteSize },
          spriteSourceSize: { ...edit.spriteSourceSize },
          spriteOffset: { ...edit.spriteOffset },
          textureRotated: edit.textureRotated,
          isNewFrame: edit.isNewFrame,
        },
      ] as const;
    }),
  );
  return Object.fromEntries(entries);
};

const buildFrameTextureUpdates = (
  pendingTextureEdits: Record<string, PendingFrameTextureEdit>,
): IconEditorFrameTextureUpdate[] =>
  Object.entries(pendingTextureEdits).map(([name, edit]) => ({
    name,
    pngDataUrl: canvasToPngDataUrl(edit.sourceCanvas),
    spriteSize: edit.spriteSize,
    spriteSourceSize: edit.spriteSourceSize,
    spriteOffset: edit.spriteOffset,
    textureRotated: edit.textureRotated,
    isNewFrame: edit.isNewFrame,
  }));

type SplitCanvasBuildResult = {
  canvases: Record<string, HTMLCanvasElement>;
  fullCanvases: Record<string, HTMLCanvasElement>;
  /** Alpha trim on the raw extracted image (before crop); used for merge-style offset math. */
  trimByFrameName: Record<string, TrimInsets>;
};

const buildSplitCanvasMap = async (frames: IconEditorExtractedFrame[]): Promise<SplitCanvasBuildResult> => {
  const canvases: Record<string, HTMLCanvasElement> = {};
  const fullCanvases: Record<string, HTMLCanvasElement> = {};
  const trimByFrameName: Record<string, TrimInsets> = {};
  for (const frame of frames) {
    const full = await buildCanvasFromSpritePng(frame.pngDataUrl);
    fullCanvases[frame.name] = full;
    const trim = trimTransparentEdgesFromCanvas(full);
    trimByFrameName[frame.name] = trim;
    canvases[frame.name] = cropCanvasByTrimInsets(full, trim);
  }
  return { canvases, fullCanvases, trimByFrameName };
};

/** `savedIconFx` for the file that was just read, if that is the file it was put into. */
const iconFxInSheet = (
  options: LoadSheetOptions | undefined,
  frames: readonly IconEditorFrameInfo[],
  fullCanvases: Record<string, HTMLCanvasElement>,
  trimByFrameName: Record<string, TrimInsets>,
): IconFxInFile | null => {
  if (!options?.savedIconFx) {
    return null;
  }
  const { savedIconFx, expectedPngs } = options;
  const originals: IconFxInFile["originals"] = {};
  const offsetShift: IconFxInFile["offsetShift"] = {};
  for (const [name, original] of Object.entries(savedIconFx.originals)) {
    const frame = frames.find((entry) => entry.name === name);
    const canvas = fullCanvases[name];
    if (!frame || !canvas || (expectedPngs && canvasToPngDataUrl(canvas) !== expectedPngs[name])) {
      return null;
    }
    originals[name] = { ...original, textureRotated: frame.textureRotated };
    const inFile = mergeAdjustedSpriteOffset(frame.spriteOffset, trimByFrameName[name]);
    const below = mergeAdjustedSpriteOffset(
      original.spriteOffset,
      trimTransparentEdgesFromCanvas(original.sourceCanvas),
    );
    offsetShift[name] = { x: inFile.x - below.x, y: inFile.y - below.y };
  }
  return { iconFx: savedIconFx.iconFx, originals, offsetShift };
};

const suggestRoleMap = (frames: IconEditorFrameInfo[]): Record<IconLayerRole, string> => {
  const suggested = makeDefaultRoleMap();
  const stem = inferStemFromFrames(frames);
  if (stem) {
    for (const role of [...BASE_ROLES, ...BIRD_CAPSULE_ROLES]) {
      const canonical = buildIconFrameNameForRole(stem, role);
      const actual = resolveFrameNameFromPlist(frames, canonical);
      if (actual) {
        suggested[role] = actual;
      }
    }
  }
  for (const frame of frames) {
    const role = parseRoleFromFrameName(frame.name);
    if (!suggested[role]) {
      suggested[role] = frame.name;
    }
  }
  if (!suggested.primary && frames.length > 0) {
    suggested.primary = frames[0].name;
  }
  if (!suggested.secondary && frames.length > 0) {
    const skip = new Set(
      [suggested.primary, suggested.glow, suggested.extra].filter((name): name is string => Boolean(name)),
    );
    const next = frames.find((frame) => !skip.has(frame.name));
    if (next) {
      suggested.secondary = next.name;
    }
  }

  const suffixGlowFrame = frames.find((frame) =>
    stripPngExtension(frame.name).toLowerCase().endsWith("_glow_001"),
  );
  const suffixExtraFrame = frames.find((frame) =>
    stripPngExtension(frame.name).toLowerCase().endsWith("_extra_001"),
  );
  const suffixCapsuleFrame = frames.find((frame) => /^.+_\d+_3_001$/i.test(stripPngExtension(frame.name)));
  if (suffixGlowFrame) {
    suggested.glow = suffixGlowFrame.name;
  }
  if (suffixExtraFrame) {
    suggested.extra = suffixExtraFrame.name;
  } else if (suggested.extra && suggested.glow && suggested.extra === suggested.glow) {
    suggested.extra = "";
  }
  if (suffixCapsuleFrame) {
    suggested.capsule = suffixCapsuleFrame.name;
  }
  return suggested;
};

type Rgb = { r: number; g: number; b: number };

function parseTintCssToRgb(tint: string): Rgb | null {
  const trimmed = tint.trim();
  const hex6 = /^#([0-9a-f]{6})$/i.exec(trimmed);
  if (hex6) {
    const v = hex6[1];
    return {
      r: parseInt(v.slice(0, 2), 16),
      g: parseInt(v.slice(2, 4), 16),
      b: parseInt(v.slice(4, 6), 16),
    };
  }
  const hex3 = /^#([0-9a-f]{3})$/i.exec(trimmed);
  if (hex3) {
    const [a, b, c] = hex3[1].split("").map((ch) => parseInt(ch + ch, 16));
    return { r: a, g: b, b: c };
  }
  const scratch = document.createElement("canvas");
  scratch.width = 1;
  scratch.height = 1;
  const sctx = scratch.getContext("2d");
  if (!sctx) {
    return null;
  }
  sctx.fillStyle = "#000000";
  sctx.fillStyle = trimmed;
  const resolved = sctx.fillStyle;
  if (typeof resolved !== "string") {
    return null;
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(resolved);
  if (!rgb) {
    return null;
  }
  return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]) };
}

/** Per-pixel multiply; skips rgb (0,0,0) so transparent / opaque black edges are not tinted. */
function multiplyTintSkipPureBlack(imageData: ImageData, tintRgb: Rgb): void {
  const { data } = imageData;
  const { r: tr, g: tg, b: tb } = tintRgb;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r === 0 && g === 0 && b === 0) {
      continue;
    }
    data[i] = Math.round((r * tr) / 255);
    data[i + 1] = Math.round((g * tg) / 255);
    data[i + 2] = Math.round((b * tb) / 255);
  }
}

type LayerCanvasProps = {
  sourceCanvas: HTMLCanvasElement | null;
  tint: string | null;
  /** Upscale low-res tier sheets for in-editor preview (HD 2×, low 4×). */
  contentScale?: number;
};

function LayerCanvas({ sourceCanvas, tint, contentScale = 1 }: LayerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!sourceCanvas) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const width = Math.max(1, Math.round(sourceCanvas.width * contentScale));
    const height = Math.max(1, Math.round(sourceCanvas.height * contentScale));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }
    context.clearRect(0, 0, width, height);
    context.imageSmoothingEnabled = false;

    context.drawImage(sourceCanvas, 0, 0, width, height);

    if (tint) {
      const tintRgb = parseTintCssToRgb(tint);
      if (tintRgb) {
        const imageData = context.getImageData(0, 0, width, height);
        multiplyTintSkipPureBlack(imageData, tintRgb);
        context.putImageData(imageData, 0, 0);
      } else {
        context.save();
        context.globalCompositeOperation = "multiply";
        context.fillStyle = tint;
        context.fillRect(0, 0, width, height);
        context.globalCompositeOperation = "destination-in";
        context.drawImage(sourceCanvas, 0, 0, width, height);
        context.restore();
      }
    }
  }, [sourceCanvas, tint, contentScale]);

  return <canvas ref={canvasRef} className="tm-icon-editor-layer-canvas" />;
}

type IconEditorToolbarTipProps = {
  label: string;
  shortcut?: string;
  children: ReactNode;
  className?: string;
};

function IconEditorToolbarTip({
  label,
  shortcut,
  children,
  className,
}: IconEditorToolbarTipProps) {
  return (
    <AppTooltip
      label={label}
      shortcut={shortcut}
      className={`tm-icon-editor-toolbar-tip${className ? ` ${className}` : ""}`}
      placement="bottom"
    >
      {children}
    </AppTooltip>
  );
}

type SpriteOffsetAxisControlsProps = {
  axis: "x" | "y";
  value: number;
  frameName: string;
  disabled?: boolean;
  onBump: (frameName: string, axis: "x" | "y", sign: number, step?: number) => void;
  onSetAxis: (frameName: string, axis: "x" | "y", value: number) => void;
};

function SpriteOffsetAxisControls({
  axis,
  value,
  frameName,
  disabled = false,
  onBump,
  onSetAxis,
}: SpriteOffsetAxisControlsProps) {
  const { t } = useTranslation("iconEditor");
  const isX = axis === "x";
  const DecreaseIcon = isX ? ChevronLeft : ChevronDown;
  const IncreaseIcon = isX ? ChevronRight : ChevronUp;
  const axisLabel = axis.toUpperCase();
  const [draft, setDraft] = useState(() => value.toFixed(1));
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    if (!isEditing) {
      setDraft(value.toFixed(1));
    }
  }, [isEditing, value]);

  useEffect(() => {
    setIsEditing(false);
    setDraft(value.toFixed(1));
  }, [frameName, value]);

  const commitDraft = () => {
    setIsEditing(false);
    const parsed = Number.parseFloat(draft.trim());
    if (!Number.isFinite(parsed)) {
      setDraft(value.toFixed(1));
      return;
    }
    const quantized = quantizeOffset(parsed);
    setDraft(quantized.toFixed(1));
    if (quantized !== value) {
      onSetAxis(frameName, axis, quantized);
    }
  };

  return (
    <div
      className={`tm-icon-editor-plist-offset-card tm-icon-editor-plist-offset-card-${axis}${
        disabled ? " tm-icon-editor-plist-offset-card-locked" : ""
      }`}
    >
      <span className={`tm-icon-editor-plist-offset-axis tm-icon-editor-plist-offset-axis-${axis}`}>
        {axisLabel}
      </span>
      <div className={`tm-icon-editor-plist-offset-controls tm-icon-editor-plist-offset-controls-${axis}`}>
        <div className="tm-icon-editor-plist-offset-step-group">
          <button
            type="button"
            className="tm-icon-editor-plist-offset-btn tm-icon-editor-plist-offset-btn-coarse"
            aria-label={t("plist.decreaseOffsetByOne", { axis: axisLabel })}
            title="−1"
            disabled={disabled}
            onClick={() => onBump(frameName, axis, -1, OFFSET_BUMP_COARSE)}
          >
            <DecreaseIcon size={15} strokeWidth={2.25} aria-hidden />
            <span className="tm-icon-editor-plist-offset-btn-step">1</span>
          </button>
          <button
            type="button"
            className="tm-icon-editor-plist-offset-btn tm-icon-editor-plist-offset-btn-fine"
            aria-label={t("plist.decreaseOffsetByHalf", { axis: axisLabel })}
            title="−0.5"
            disabled={disabled}
            onClick={() => onBump(frameName, axis, -1)}
          >
            <DecreaseIcon size={12} strokeWidth={2} aria-hidden />
            <span className="tm-icon-editor-plist-offset-btn-step">½</span>
          </button>
        </div>
        <input
          type="text"
          inputMode="decimal"
          className="tm-icon-editor-plist-offset-value"
          aria-label={t("plist.offsetAxis", { axis: axisLabel })}
          value={draft}
          disabled={disabled}
          readOnly={disabled}
          onFocus={() => {
            if (!disabled) {
              setIsEditing(true);
            }
          }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitDraft}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.currentTarget.blur();
              return;
            }
            if (event.key === "Escape") {
              setDraft(value.toFixed(1));
              setIsEditing(false);
              event.currentTarget.blur();
            }
          }}
        />
        <div className="tm-icon-editor-plist-offset-step-group">
          <button
            type="button"
            className="tm-icon-editor-plist-offset-btn tm-icon-editor-plist-offset-btn-fine"
            aria-label={t("plist.increaseOffsetByHalf", { axis: axisLabel })}
            title="+0.5"
            disabled={disabled}
            onClick={() => onBump(frameName, axis, 1)}
          >
            <IncreaseIcon size={12} strokeWidth={2} aria-hidden />
            <span className="tm-icon-editor-plist-offset-btn-step">½</span>
          </button>
          <button
            type="button"
            className="tm-icon-editor-plist-offset-btn tm-icon-editor-plist-offset-btn-coarse"
            aria-label={t("plist.increaseOffsetByOne", { axis: axisLabel })}
            title="+1"
            disabled={disabled}
            onClick={() => onBump(frameName, axis, 1, OFFSET_BUMP_COARSE)}
          >
            <IncreaseIcon size={15} strokeWidth={2.25} aria-hidden />
            <span className="tm-icon-editor-plist-offset-btn-step">1</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** The effects in the file of the open sheet, for as long as the editor knows what is below them. */
type IconFxInFile = SavedIconFx & {
  /** From where a sprite is without the effects to where the file has it. */
  offsetShift: Record<string, IconEditorPoint>;
};

type LoadSheetOptions = {
  omitBusy?: boolean;
  resetHistory?: boolean;
  /** The effects the editor put into the file, and the sprites below them. */
  savedIconFx?: SavedIconFx;
  /** The pictures `savedIconFx` is about. It is dropped when the file has others. */
  expectedPngs?: Record<string, string>;
  /** Keeps a change of the effects that is not in the file, as a step to undo. */
  keepIconFx?: boolean;
};

/** What saving and exporting need of the render that is on the page once they are ready. */
type LatestIcon = {
  whenSettled: () => Promise<void>;
  collect: (frames: Record<string, IconFxFrame>) => SheetWrite;
  icon: IconFxIcon | null;
  style: MassFxOptions | null;
  /** The effects as they are set now, on the icon as it is now. */
  drawing: IconFxDrawing | null;
  problem: IconFxProblem | null;
};

type SheetWrite = {
  updates: { name: string; spriteOffset: IconEditorPoint }[];
  removedFrameNames: string[];
  frameTextureUpdates: IconEditorFrameTextureUpdate[];
  savedIconFx: SavedIconFx;
};

export function IconEditorToolPanel() {
  const { t } = useTranslation("iconEditor");
  const [sheetInfo, setSheetInfo] = useState<IconEditorSheetInfo | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [splitFrameCanvases, setSplitFrameCanvases] = useState<
    Record<string, HTMLCanvasElement>
  >({});
  const [fullFrameCanvases, setFullFrameCanvases] = useState<Record<string, HTMLCanvasElement>>({});
  const [pendingTextureEdits, setPendingTextureEdits] = useState<
    Record<string, PendingFrameTextureEdit>
  >({});
  const [generatedGlowFrames, setGeneratedGlowFrames] = useState<GeneratedGlowFrame[]>([]);
  /** The sprites with the effects, drawn last. */
  const [iconFxDrawing, setIconFxDrawing] = useState<IconFxDrawing | null>(null);
  const [iconFxInFile, setIconFxInFile] = useState<IconFxInFile | null>(null);
  const iconFxInFileRef = useRef(iconFxInFile);
  iconFxInFileRef.current = iconFxInFile;
  const [glowGenByKey, setGlowGenByKey] = useState<Record<string, GlowGenSettings>>({});
  const [committedGlowSignature, setCommittedGlowSignature] = useState("");
  /** Component (`glowGenKeyForComponent`) where Generate secondary found nothing to fill. */
  const [unfillableSecondaryKey, setUnfillableSecondaryKey] = useState<string | null>(null);
  const pendingTextureEditsRef = useRef(pendingTextureEdits);
  pendingTextureEditsRef.current = pendingTextureEdits;
  /** Counts what replaces `pendingTextureEdits`: decoding an older snapshot must not win. */
  const textureEditsGenerationRef = useRef(0);
  const [trimByFrameName, setTrimByFrameName] = useState<Record<string, TrimInsets>>({});
  const [viewportCssHeight, setViewportCssHeight] = useState(() =>
    typeof window !== "undefined" ? window.innerHeight : ZOOM_AUTO_VIEWPORT_HEIGHT_BASE,
  );
  const autoResolutionZoom = useMemo(
    () => computeAutoResolutionZoom(viewportCssHeight),
    [viewportCssHeight],
  );
  const [zoom, setZoom] = useState(() =>
    typeof window !== "undefined"
      ? computeAutoResolutionZoom(window.innerHeight)
      : snapZoomToTenth(1),
  );
  const [renameValue, setRenameValue] = useState("");
  const [roleMap, setRoleMap] = useState<Record<IconLayerRole, string>>(() => makeDefaultRoleMap());
  /** `roleMap.extra` after last successful load/save; used for Save / Unsaved when extra mapping changes only. */
  const [extraMappingBaseline, setExtraMappingBaseline] = useState("");
  const [offsetEdits, setOffsetEdits] = useState<Record<string, IconEditorPoint>>({});
  const [editHistory, setEditHistory] = useState<IconEditorHistoryState>(() =>
    initialIconEditorHistory({ options: lastIconFxOptions(), on: false }),
  );
  const iconFx = editHistory.present.iconFx;
  useKeptIconFxOptions(iconFx.options);
  /** The same object until the style changes, or a pattern of the user's that it draws with. */
  const iconFxOptions = useDrawnOptions(iconFx.options);
  /** `iconFxOptions` while the icon has effects. */
  const iconFxStyle = useMemo(
    () => iconFxStyleOf({ options: iconFxOptions, on: iconFx.on }),
    [iconFx.on, iconFxOptions],
  );
  const offsetEditsRef = useRef(offsetEdits);
  offsetEditsRef.current = offsetEdits;
  const roleMapExtraRef = useRef(roleMap.extra);
  roleMapExtraRef.current = roleMap.extra;
  const editHistoryRef = useRef(editHistory);
  editHistoryRef.current = editHistory;
  const activePlistPathRef = useRef<string | null>(null);
  const latestIconRef = useRef<LatestIcon | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [activeTintTarget, setActiveTintTarget] = useState<TintTarget>("primary");
  const [tintByTarget, setTintByTarget] = useState<Record<TintTarget, string>>(() => ({
    primary: "#FFFFFF",
    secondary: "#FFFFFF",
    glow: "#FFFFFF",
  }));
  const [hideGlow, setHideGlow] = useState(false);
  const [hideLayerBorders, setHideLayerBorders] = useState(false);
  const [inspectorRole, setInspectorRole] = useState<IconLayerRole>("primary");
  const [inspectorFrameOverride, setInspectorFrameOverride] = useState<string | null>(null);
  const [selectedRobotPartId, setSelectedRobotPartId] = useState<RobotPartId>("01");
  const [selectedSpiderPartId, setSelectedSpiderPartId] = useState<RobotPartId>("01");
  const [toolbarError, setToolbarError] = useState<string | null>(null);
  const [toolbarErrorDetail, setToolbarErrorDetail] = useState<string | null>(null);
  const [isErrorDetailOpen, setIsErrorDetailOpen] = useState(false);
  const [renameConflict, setRenameConflict] = useState<{ targetStem: string } | null>(null);
  const [isMiddlePanning, setIsMiddlePanning] = useState(false);
  const [framesPanelCollapsed, setFramesPanelCollapsed] = useState(false);
  const [plistPanelCollapsed, setPlistPanelCollapsed] = useState(false);
  /** PC right panel tab (Inspector | Colors | Icon FX); Android uses its bottom sheets. */
  const [pcSideTab, setPcSideTab] = useState<"inspector" | "colors" | "iconFx">("inspector");
  const [mobileFramesOpen, setMobileFramesOpen] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [mobileColorsOpen, setMobileColorsOpen] = useState(false);
  const [mobileIconFxOpen, setMobileIconFxOpen] = useState(false);
  /** Android "File and export" sheet. Shares the icon-sheet history entry with the other surfaces. */
  const [mobileExportOpen, setMobileExportOpen] = useState(false);
  const mobileShell = isMobileShell();
  const toolbarIconSize = mobileShell ? 20 : 15;
  const sheetHistoryPushedRef = useRef(false);
  const sheetHistoryIdRef = useRef<number | null>(null);
  const [scrollportSize, setScrollportSize] = useState({ w: STAGE_BASE_WIDTH, h: 660 });
  /** Bumped after each successful sheet load so the scrollport can re-center on the icon anchor. */
  const [viewportFocusGeneration, setViewportFocusGeneration] = useState(0);
  const resetZoomAndAlignment = useCallback(() => {
    setZoom(autoResolutionZoom);
    setViewportFocusGeneration((generation) => generation + 1);
  }, [autoResolutionZoom]);
  const glowGenJobsRef = useRef<GlowGenJob[]>([]);
  const isGeneratingGlowRef = useRef(false);
  const generatedGlowFramesRef = useRef(generatedGlowFrames);
  generatedGlowFramesRef.current = generatedGlowFrames;
  const lastObservedScrollportHeightRef = useRef(0);
  const stageScrollPortRef = useRef<HTMLDivElement | null>(null);
  const focusStageAnchorRafRef = useRef<number | null>(null);
  const stageElementRef = useRef<HTMLDivElement | null>(null);
  const stageSlotRef = useRef<HTMLDivElement | null>(null);
  /** The controls in the Android Icon FX sheet, from when they are there until they are gone. */
  const [iconFxSheetContent, setIconFxSheetContent] = useState<HTMLDivElement | null>(null);
  const scrollPanRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startScrollLeft: number;
    startScrollTop: number;
  } | null>(null);

  usePinchZoom(stageScrollPortRef, {
    enabled: mobileShell,
    zoom,
    setZoom,
    clamp: clampZoomContinuous,
    finalize: clampZoom,
  });

  const closeMobileSurface = useCallback(() => {
    setMobileFramesOpen(false);
    setMobileInspectorOpen(false);
    setMobileColorsOpen(false);
    setMobileIconFxOpen(false);
    setMobileExportOpen(false);
    if (sheetHistoryPushedRef.current) {
      sheetHistoryPushedRef.current = false;
      sheetHistoryIdRef.current = null;
      popMobileHistory();
    }
  }, []);

  const openMobileSurface = useCallback((surface: IconEditorMobileSurface) => {
    if (!sheetHistoryPushedRef.current) {
      sheetHistoryIdRef.current = pushMobileHistory("icon-sheet");
      sheetHistoryPushedRef.current = true;
    }
    switch (surface) {
      case "frames":
        setMobileFramesOpen(true);
        setMobileInspectorOpen(false);
        setMobileColorsOpen(false);
        setMobileIconFxOpen(false);
        setMobileExportOpen(false);
        setFramesPanelCollapsed(false);
        break;
      case "inspector":
        setMobileFramesOpen(false);
        setMobileInspectorOpen(true);
        setMobileColorsOpen(false);
        setMobileIconFxOpen(false);
        setMobileExportOpen(false);
        setPlistPanelCollapsed(false);
        break;
      case "colors":
        setMobileFramesOpen(false);
        setMobileInspectorOpen(false);
        setMobileColorsOpen(true);
        setMobileIconFxOpen(false);
        setMobileExportOpen(false);
        break;
      case "iconFx":
        setMobileFramesOpen(false);
        setMobileInspectorOpen(false);
        setMobileColorsOpen(false);
        setMobileIconFxOpen(true);
        setMobileExportOpen(false);
        break;
      case "export":
        setMobileFramesOpen(false);
        setMobileInspectorOpen(false);
        setMobileColorsOpen(false);
        setMobileIconFxOpen(false);
        setMobileExportOpen(true);
        break;
      default: {
        const _exhaustive: never = surface;
        return _exhaustive;
      }
    }
  }, []);

  const toggleMobileSurface = useCallback(
    (surface: IconEditorMobileSurface) => {
      let isOpen = false;
      switch (surface) {
        case "frames":
          isOpen = mobileFramesOpen;
          break;
        case "inspector":
          isOpen = mobileInspectorOpen;
          break;
        case "colors":
          isOpen = mobileColorsOpen;
          break;
        case "iconFx":
          isOpen = mobileIconFxOpen;
          break;
        case "export":
          isOpen = mobileExportOpen;
          break;
        default: {
          const _exhaustive: never = surface;
          return _exhaustive;
        }
      }
      if (isOpen) {
        closeMobileSurface();
        return;
      }
      openMobileSurface(surface);
    },
    [
      closeMobileSurface,
      mobileColorsOpen,
      mobileExportOpen,
      mobileFramesOpen,
      mobileIconFxOpen,
      mobileInspectorOpen,
      openMobileSurface,
    ],
  );

  useEffect(() => {
    if (!mobileShell) {
      return;
    }
    const onPopState = (event: PopStateEvent) => {
      if (!sheetHistoryPushedRef.current) {
        return;
      }
      const landed = window.history.state as { id?: number } | null;
      if (!isDiscardingMobileHistory() && landed?.id === sheetHistoryIdRef.current) {
        return;
      }
      sheetHistoryPushedRef.current = false;
      sheetHistoryIdRef.current = null;
      setMobileFramesOpen(false);
      setMobileInspectorOpen(false);
      setMobileColorsOpen(false);
      setMobileIconFxOpen(false);
      setMobileExportOpen(false);
      if (isDiscardingMobileHistory()) {
        return;
      }
      event.stopImmediatePropagation();
      noteMobileHistoryPop(event);
    };
    window.addEventListener("popstate", onPopState, true);
    return () => window.removeEventListener("popstate", onPopState, true);
  }, [mobileShell]);

  const frameMap = useMemo(() => {
    const map = new Map<string, IconEditorFrameInfo>();
    for (const frame of sheetInfo?.frames ?? []) {
      map.set(frame.name, frame);
    }
    for (const [name, edit] of Object.entries(pendingTextureEdits)) {
      const existing = map.get(name);
      map.set(name, {
        name,
        textureRect: existing?.textureRect ?? {
          x: 0,
          y: 0,
          width: edit.spriteSize.width,
          height: edit.spriteSize.height,
        },
        spriteSize: edit.spriteSize,
        spriteSourceSize: edit.spriteSourceSize,
        spriteOffset: edit.spriteOffset,
        textureRotated: edit.textureRotated,
      });
    }
    for (const generated of generatedGlowFrames) {
      const existing = map.get(generated.frameName);
      map.set(generated.frameName, {
        name: generated.frameName,
        textureRect: existing?.textureRect ?? {
          x: 0,
          y: 0,
          width: generated.spriteSize.width,
          height: generated.spriteSize.height,
        },
        spriteSize: generated.spriteSize,
        spriteSourceSize: generated.spriteSize,
        spriteOffset: generated.spriteOffset,
        textureRotated: false,
      });
    }
    return map;
  }, [generatedGlowFrames, pendingTextureEdits, sheetInfo]);

  const effectiveTrimByFrameName = useMemo(() => {
    const out = { ...trimByFrameName };
    for (const [name, edit] of Object.entries(pendingTextureEdits)) {
      out[name] = trimTransparentEdgesFromCanvas(edit.sourceCanvas);
    }
    for (const generated of generatedGlowFrames) {
      out[generated.frameName] = trimTransparentEdgesFromCanvas(generated.canvas);
    }
    return out;
  }, [generatedGlowFrames, pendingTextureEdits, trimByFrameName]);

  const displayFrameCanvases = useMemo(() => {
    const out = { ...splitFrameCanvases };
    for (const [name, edit] of Object.entries(pendingTextureEdits)) {
      const trim = trimTransparentEdgesFromCanvas(edit.sourceCanvas);
      out[name] = cropCanvasByTrimInsets(edit.sourceCanvas, trim);
    }
    for (const generated of generatedGlowFrames) {
      out[generated.frameName] = generated.canvas;
    }
    return out;
  }, [generatedGlowFrames, pendingTextureEdits, splitFrameCanvases]);

  const contentScale = useMemo(
    () => contentScaleForPlistPath(sheetInfo?.plistPath ?? ""),
    [sheetInfo?.plistPath],
  );

  /** A sprite without the effects, edits included. */
  const spriteCanvas = useCallback(
    (name: string): HTMLCanvasElement | undefined =>
      pendingTextureEdits[name]?.sourceCanvas ?? fullFrameCanvases[name],
    [fullFrameCanvases, pendingTextureEdits],
  );

  /** The sprites with the effects, or `null` without any. The edits below them stay as they are. */
  const hasIconFx = iconFxStyle !== null;
  const styledFrames = useMemo((): Record<string, IconFxFrame> | null => {
    if (!hasIconFx || !iconFxDrawing) {
      return null;
    }
    const frames = iconFxFramesOf(iconFxDrawing, spriteCanvas);
    // Glow Maker has taken these over since they were drawn.
    for (const { frameName } of generatedGlowFrames) {
      delete frames[frameName];
    }
    return frames;
  }, [generatedGlowFrames, hasIconFx, iconFxDrawing, spriteCanvas]);
  const styledEdits = useMemo(
    () =>
      styledFrames &&
      iconFxEdits(styledFrames, {
        frameMap,
        trimByFrameName: effectiveTrimByFrameName,
        pendingTextureEdits,
        offsetEdits,
      }),
    [effectiveTrimByFrameName, frameMap, offsetEdits, pendingTextureEdits, styledFrames],
  );

  /** The sprites as the stage draws them: those of the editor, with the effects on them. */
  const stageSprites = useMemo(() => {
    const sprites = {
      frameMap,
      trimByFrameName: effectiveTrimByFrameName,
      canvases: displayFrameCanvases,
    };
    if (!styledFrames || !styledEdits) {
      return sprites;
    }
    const frames = new Map(frameMap);
    const trims = { ...effectiveTrimByFrameName };
    const canvases = { ...displayFrameCanvases };
    for (const [name, edit] of Object.entries(styledEdits.textureEdits)) {
      const frame = frameMap.get(name);
      if (frame) {
        frames.set(name, {
          ...frame,
          spriteSize: edit.spriteSize,
          spriteSourceSize: edit.spriteSourceSize,
          spriteOffset: edit.spriteOffset,
        });
      }
      trims[name] = styledFrames[name].trim;
      canvases[name] = styledFrames[name].displayCanvas;
    }
    return { frameMap: frames, trimByFrameName: trims, canvases };
  }, [
    displayFrameCanvases,
    effectiveTrimByFrameName,
    frameMap,
    styledEdits,
    styledFrames,
  ]);

  /** Vertical anchor from floor + primary plist geometry (base offset only; ignores unsaved drag edits). */
  const stageOriginY = useMemo(() => {
    const floorTop = computeFloorTopY();
    if (!sheetInfo) {
      return FALLBACK_STAGE_ORIGIN_Y;
    }
    const isRobotSheet = sheetInfo.frames.some((entry) => Boolean(parseRobotPartFrame(entry.name)));
    const isSpiderSheet = sheetInfo.frames.some((entry) => Boolean(parseSpiderPartFrame(entry.name)));
    if (!isRobotSheet && !isSpiderSheet) {
      const snapCandidates = [roleMap.primary, roleMap.secondary, roleMap.extra]
        .map((frameName) => frameName.trim())
        .filter((frameName) => frameName.length > 0)
        .map((frameName) => {
          const frame = stageSprites.frameMap.get(frameName);
          if (!frame) {
            return null;
          }
          const trim = stageSprites.trimByFrameName[frameName] ?? { left: 0, top: 0, right: 0, bottom: 0 };
          const effectiveOffset = mergeAdjustedSpriteOffset(frame.spriteOffset, trim);
          const displayCanvas = stageSprites.canvases[frameName];
          const displayHeight = layerDisplaySize(displayCanvas, frame.spriteSize, contentScale).height;
          // Origin needed for this layer's visual bottom to sit on the floor line.
          return floorTop + stageOffset(effectiveOffset.y, contentScale) - displayHeight / 2;
        })
        .filter((value): value is number => value !== null);
      if (snapCandidates.length === 0) {
        return FALLBACK_STAGE_ORIGIN_Y;
      }
      // Use the lowest visual layer (secondary/extra can extend below primary) for floor snapping.
      return Math.min(...snapCandidates);
    }
    const robotPrimaryFootName = (() => {
      const robotFrames = sheetInfo.frames
        .map((frame) => ({ frame, parsed: parseRobotPartFrame(frame.name) }))
        .filter((entry): entry is { frame: IconEditorFrameInfo; parsed: NonNullable<ReturnType<typeof parseRobotPartFrame>> } =>
          Boolean(entry.parsed),
        );
      if (robotFrames.length === 0) {
        return "";
      }
      const stemFromPrimary = parseRobotPartFrame(roleMap.primary)?.robotStem ?? robotFrames[0].parsed.robotStem;
      const match = robotFrames.find(
        (entry) =>
          entry.parsed.robotStem === stemFromPrimary &&
          entry.parsed.partId === "04" &&
          entry.parsed.role === "primary",
      );
      return match?.frame.name ?? "";
    })();
    const anchorFrameName = robotPrimaryFootName || roleMap.primary;
    if (!anchorFrameName) {
      return FALLBACK_STAGE_ORIGIN_Y;
    }
    const frame = stageSprites.frameMap.get(anchorFrameName);
    if (!frame) {
      return FALLBACK_STAGE_ORIGIN_Y;
    }
    const footCanvas = stageSprites.canvases[anchorFrameName];
    const trimBottom = footCanvas ? 0 : (stageSprites.trimByFrameName[anchorFrameName]?.bottom ?? 0);
    const h = layerDisplaySize(footCanvas, frame.spriteSize, contentScale).height;
    const oy = frame.spriteOffset.y;
    return floorTop + stageOffset(oy, contentScale) - h / 2 + stageTrimPx(trimBottom, contentScale);
  }, [sheetInfo, roleMap.primary, stageSprites, contentScale]);

  const buildEditSnapshot = useCallback(
    (
      offsetEditsValue: Record<string, IconEditorPoint>,
      roleMapExtraValue: string,
      textureEditsValue: Record<string, PendingFrameTextureEdit>,
    ): IconEditorSpriteEdits =>
      cloneIconEditorSpriteEdits({
        offsetEdits: offsetEditsValue,
        roleMapExtra: roleMapExtraValue,
        textureEdits: serializeTextureEdits(textureEditsValue),
      }),
    [],
  );

  const resolveDefaultOffset = useCallback(
    (frameName: string): IconEditorPoint => {
      const frame = frameMap.get(frameName);
      if (!frame) {
        return { x: 0, y: 0 };
      }
      const trim = effectiveTrimByFrameName[frameName] ?? { left: 0, top: 0, right: 0, bottom: 0 };
      return mergeAdjustedSpriteOffset(frame.spriteOffset, trim);
    },
    [effectiveTrimByFrameName, frameMap],
  );

  const applyEditSnapshot = useCallback((snapshot: IconEditorSpriteEdits) => {
    const next = cloneIconEditorSpriteEdits(snapshot);
    setOffsetEdits(next.offsetEdits);
    setRoleMap((previous) => ({ ...previous, extra: next.roleMapExtra }));
    const generation = ++textureEditsGenerationRef.current;
    void deserializeTextureEdits(next.textureEdits).then((edits) => {
      if (generation === textureEditsGenerationRef.current) {
        setPendingTextureEdits(edits);
      }
    });
  }, []);

  const commitEditSnapshot = useCallback(
    (edits: IconEditorSpriteEdits) => {
      const plistPath = activePlistPathRef.current;
      setEditHistory((previous) => {
        const nextHistory = commitIconEditorHistory(previous, edits);
        if (nextHistory !== previous && plistPath) {
          saveIconEditorHistory(plistPath, nextHistory, iconFxInFileRef.current?.offsetShift);
        }
        return nextHistory;
      });
      applyEditSnapshot(edits);
    },
    [applyEditSnapshot],
  );

  const canUndoEdits = editHistory.past.length > 0;
  const canRedoEdits = editHistory.future.length > 0;

  const goToStep = useCallback(
    (step: (history: IconEditorHistoryState) => IconEditorHistoryState | null) => {
      const plistPath = activePlistPathRef.current;
      setEditHistory((previous) => {
        const nextHistory = step(previous);
        if (!nextHistory) {
          return previous;
        }
        // A step that only changed the effects leaves the sprites, and their pictures, alone.
        if (!iconEditorSpriteEditsEqual(previous.present, nextHistory.present)) {
          if (plistPath) {
            saveIconEditorHistory(plistPath, nextHistory, iconFxInFileRef.current?.offsetShift);
          }
          applyEditSnapshot(nextHistory.present);
        }
        return nextHistory;
      });
    },
    [applyEditSnapshot],
  );
  const undoEdits = useCallback(() => goToStep(undoIconEditorHistory), [goToStep]);
  const redoEdits = useCallback(() => goToStep(redoIconEditorHistory), [goToStep]);

  /** The history of Icon FX is the one of the icon: every change of the style is a change of it. */
  const onIconFxHistory = useCallback(
    (action: MassFxHistoryAction): void => {
      switch (action.type) {
        case "set":
          setEditHistory((history) => {
            const { options, on } = history.present.iconFx;
            // A control that reports the value it already has does not switch the effects on.
            const isChange = JSON.stringify(options) !== JSON.stringify(action.options);
            return setIconEditorIconFx(
              history,
              { options: action.options, on: isChange || action.chosen === true || on },
              action.key,
            );
          });
          return;
        case "reset":
          setEditHistory((history) =>
            setIconEditorIconFx(history, { options: defaultIconFxOptions(), on: false }),
          );
          return;
        case "settle":
          setEditHistory(settleIconEditorIconFx);
          return;
        case "undo":
          undoEdits();
          return;
        case "redo":
          redoEdits();
          return;
        default: {
          const _exhaustive: never = action;
          return _exhaustive;
        }
      }
    },
    [redoEdits, undoEdits],
  );
  const switchIconFx = useCallback((on: boolean): void => {
    setEditHistory((history) =>
      setIconEditorIconFx(history, { ...history.present.iconFx, on }),
    );
  }, []);

  const bumpSpriteOffset = useCallback(
    (frameName: string, axis: "x" | "y", sign: number, step: number = OFFSET_STEP) => {
      if (isGlowMakerOwnedFrame(frameName, glowGenJobsRef.current, generatedGlowFrames)) {
        return;
      }
      const previous = offsetEditsRef.current;
      const current = previous[frameName] ?? resolveDefaultOffset(frameName);
      const delta = sign * step;
      const nextPoint =
        axis === "x"
          ? { ...current, x: quantizeOffset(current.x + delta) }
          : { ...current, y: quantizeOffset(current.y + delta) };
      commitEditSnapshot(
        buildEditSnapshot(
          { ...previous, [frameName]: nextPoint },
          roleMapExtraRef.current,
          pendingTextureEditsRef.current,
        ),
      );
    },
    [buildEditSnapshot, commitEditSnapshot, generatedGlowFrames, resolveDefaultOffset],
  );

  const setSpriteOffsetAxis = useCallback(
    (frameName: string, axis: "x" | "y", nextValue: number) => {
      if (isGlowMakerOwnedFrame(frameName, glowGenJobsRef.current, generatedGlowFrames)) {
        return;
      }
      const previous = offsetEditsRef.current;
      const current = previous[frameName] ?? resolveDefaultOffset(frameName);
      const nextPoint =
        axis === "x" ? { ...current, x: nextValue } : { ...current, y: nextValue };
      commitEditSnapshot(
        buildEditSnapshot(
          { ...previous, [frameName]: nextPoint },
          roleMapExtraRef.current,
          pendingTextureEditsRef.current,
        ),
      );
    },
    [buildEditSnapshot, commitEditSnapshot, generatedGlowFrames, resolveDefaultOffset],
  );

  const backgroundLayerEntries = useMemo(
    () =>
      manifestLayers
        .slice()
        .sort((left, right) => left.zIndex - right.zIndex)
        .map((layer) => ({
          ...layer,
          resolvedSrc: resolveImageUrl(layer.src),
        })),
    [],
  );

  const clampScrollPortScroll = useCallback(() => {
    const element = stageScrollPortRef.current;
    if (!element) {
      return;
    }
    const maxLeft = Math.max(0, element.scrollWidth - element.clientWidth);
    const maxTop = Math.max(0, element.scrollHeight - element.clientHeight);
    if (element.scrollLeft > maxLeft) {
      element.scrollLeft = maxLeft;
    }
    if (element.scrollTop > maxTop) {
      element.scrollTop = maxTop;
    }
    if (element.scrollLeft < 0) {
      element.scrollLeft = 0;
    }
    if (element.scrollTop < 0) {
      element.scrollTop = 0;
    }
  }, []);

  const stageRenderWidth = useMemo(
    () =>
      Math.max(
        STAGE_BASE_WIDTH,
        scrollportSize.w / Math.max(0.001, VIEW_PIXEL_SCALE * zoom),
      ),
    [scrollportSize.w, zoom],
  );

  const combinedViewScale = VIEW_PIXEL_SCALE * zoom;
  /** Painted bounds of a uniform scale about `(STAGE_ORIGIN_X, stageOriginY)` (layout box stays `stageRenderWidth` × `STAGE_BASE_HEIGHT`). */
  const stageSlotWidth = stageRenderWidth * combinedViewScale;
  const stageSlotHeight = STAGE_BASE_HEIGHT * combinedViewScale;
  /** Align scaled paint so its axis-aligned bbox starts at (0,0) inside the slot (removes flex “dead zone” to the right). */
  const stagePaintOffsetX = STAGE_ORIGIN_X * (combinedViewScale - 1);
  const stagePaintOffsetY = stageOriginY * (combinedViewScale - 1);
  const zoomTrackLayoutWidth = Math.max(scrollportSize.w, stageSlotWidth);
  const zoomTrackLayoutHeight = Math.max(scrollportSize.h, stageSlotHeight);

  const focusStageAnchorInScrollPort = useCallback(() => {
    const element = stageScrollPortRef.current;
    if (!element || isMiddlePanning) {
      return;
    }
    const anchorX = stagePaintOffsetX + STAGE_ORIGIN_X;
    const anchorY = stagePaintOffsetY + stageOriginY;
    const maxLeft = Math.max(0, element.scrollWidth - element.clientWidth);
    const maxTop = Math.max(0, element.scrollHeight - element.clientHeight);
    const nextLeft = Math.max(0, Math.min(maxLeft, anchorX - element.clientWidth / 2));
    const nextTop = Math.max(0, Math.min(maxTop, anchorY - element.clientHeight / 2));
    if (
      Math.abs(element.scrollLeft - nextLeft) < 0.5 &&
      Math.abs(element.scrollTop - nextTop) < 0.5
    ) {
      return;
    }
    element.scrollLeft = nextLeft;
    element.scrollTop = nextTop;
    clampScrollPortScroll();
  }, [
    clampScrollPortScroll,
    isMiddlePanning,
    stageOriginY,
    stagePaintOffsetX,
    stagePaintOffsetY,
  ]);

  const scheduleFocusStageAnchor = useCallback(() => {
    if (focusStageAnchorRafRef.current !== null) {
      return;
    }
    focusStageAnchorRafRef.current = window.requestAnimationFrame(() => {
      focusStageAnchorRafRef.current = null;
      focusStageAnchorInScrollPort();
    });
  }, [focusStageAnchorInScrollPort]);

  const focusStageAnchorInScrollPortRef = useRef(focusStageAnchorInScrollPort);
  focusStageAnchorInScrollPortRef.current = focusStageAnchorInScrollPort;

  const scheduleFocusStageAnchorRef = useRef(scheduleFocusStageAnchor);
  scheduleFocusStageAnchorRef.current = scheduleFocusStageAnchor;

  useLayoutEffect(() => {
    const element = stageScrollPortRef.current;
    if (!element) {
      return;
    }
    const update = (): void => {
      const w = Math.max(1, element.clientWidth);
      const h = Math.max(1, element.clientHeight);

      setScrollportSize((previous) =>
        previous.w === w && previous.h === h ? previous : { w, h },
      );
      setViewportCssHeight((previous) => (previous === h ? previous : h));

      if (Math.abs(h - lastObservedScrollportHeightRef.current) > 0.5) {
        lastObservedScrollportHeightRef.current = h;
        const nextZoom = computeAutoResolutionZoom(h);
        setZoom((current) =>
          Math.abs(current - nextZoom) < 0.0001 ? current : nextZoom,
        );
      }
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      observer.disconnect();
      if (focusStageAnchorRafRef.current !== null) {
        window.cancelAnimationFrame(focusStageAnchorRafRef.current);
        focusStageAnchorRafRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    scheduleFocusStageAnchorRef.current();
  }, [zoom]);

  useLayoutEffect(() => {
    if (viewportFocusGeneration === 0) {
      return;
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        focusStageAnchorInScrollPortRef.current();
      });
    });
  }, [viewportFocusGeneration]);

  const getEffectiveOffset = useCallback(
    (frameName: string): IconEditorPoint => {
      const ownedGlowOffset = glowMakerOwnedOffset(
        frameName,
        glowGenJobsRef.current,
        generatedGlowFrames,
      );
      if (ownedGlowOffset) {
        return ownedGlowOffset;
      }
      const edited = offsetEdits[frameName];
      if (edited) {
        return edited;
      }
      const frame = frameMap.get(frameName);
      if (!frame) {
        return { x: 0, y: 0 };
      }
      const trim = effectiveTrimByFrameName[frameName] ?? { left: 0, top: 0, right: 0, bottom: 0 };
      // Match merge behavior: start from plist spriteOffset and add trim-derived reduction adjustment.
      return mergeAdjustedSpriteOffset(frame.spriteOffset, trim);
    },
    [effectiveTrimByFrameName, frameMap, generatedGlowFrames, offsetEdits],
  );

  /** Where the stage has a sprite: effects can make it grow more to one side than to the other. */
  const getStageOffset = useCallback(
    (frameName: string): IconEditorPoint =>
      styledEdits?.offsets[frameName] ?? getEffectiveOffset(frameName),
    [getEffectiveOffset, styledEdits],
  );

  /** The sprite is the one below the effects in the file, and not an edit of the user's. */
  const isBelowIconFxInFile = useCallback(
    (name: string): boolean => {
      const [edit, original] = [pendingTextureEdits[name], iconFxInFile?.originals[name]];
      return edit !== undefined && original !== undefined && sameTextureEdit(edit, original);
    },
    [iconFxInFile, pendingTextureEdits],
  );
  const iconFxDirty = useMemo(() => {
    const inFile = iconFxInFile ? iconFxStyleOf(iconFxInFile.iconFx) : null;
    if (!iconFxStyle || inFile) {
      return JSON.stringify(iconFxStyle) !== JSON.stringify(inFile);
    }
    // None of the icon's sprites may be of a type that gets the effects.
    return !(
      iconFxDrawing?.options === iconFxStyle && Object.keys(iconFxDrawing.frames).length === 0
    );
  }, [iconFxDrawing, iconFxInFile, iconFxStyle]);

  const offsetDirty = Object.keys(offsetEdits).length > 0;
  const textureDirty = Object.keys(pendingTextureEdits).some((name) => !isBelowIconFxInFile(name));
  const glowSettingsSignature = glowGenSettingsSignature(glowGenByKey);
  const generatedGlowDirty =
    glowSettingsSignature.length > 0 && glowSettingsSignature !== committedGlowSignature;
  const extraMappingDirty =
    sheetInfo !== null && roleMap.extra.trim() !== extraMappingBaseline.trim();
  const hasIcon = sheetInfo !== null || textureDirty;
  const dirty =
    offsetDirty ||
    extraMappingDirty ||
    textureDirty ||
    generatedGlowDirty ||
    (hasIcon && iconFxDirty);
  const canWriteSheet = Boolean(sheetInfo) || dirty;
  const saveStatusLabel = !sheetInfo && !dirty
    ? t("saveStatus.save")
    : dirty
      ? t("saveStatus.unsaved")
      : t("saveStatus.saved");
  const saveTooltip = useMemo(() => {
    if (isBusy) {
      return t("saveStatus.savingChanges");
    }
    if (!sheetInfo) {
      return dirty ? t("saveStatus.saveUnsaved") : t("saveStatus.saveOffsets");
    }
    if (dirty) {
      return t("saveStatus.saveUnsaved");
    }
    return t("saveStatus.allSaved");
  }, [dirty, isBusy, sheetInfo]);
  const saveStatusClass = !sheetInfo && !dirty
    ? "tm-icon-editor-viewport-hud-save--idle"
    : dirty
      ? "tm-icon-editor-viewport-hud-save--unsaved"
      : "tm-icon-editor-viewport-hud-save--saved";

  const loadSheet = useCallback(
    async (plistPath: string, options?: LoadSheetOptions) => {
      if (!plistPath.trim()) {
        return;
      }
      const omitBusy = options?.omitBusy === true;
      const resetHistory = options?.resetHistory === true;
      if (!omitBusy) {
        setIsBusy(true);
      }
      setToolbarError(null);
      setToolbarErrorDetail(null);
      setIsErrorDetailOpen(false);
      try {
        if (resetHistory) {
          clearIconEditorHistory(plistPath);
        }
        const info = await getIconEditorSheetInfo(plistPath);
        const extracted = await extractIconEditorFrames(plistPath);
        const { canvases, fullCanvases, trimByFrameName: trims } = await buildSplitCanvasMap(extracted);
        const nextRoleMap = suggestRoleMap(info.frames);
        // An icon that is opened has no effects until something is done in Icon FX. The style of
        // the last icon is only there to start from.
        const { options: lastOptions } = editHistoryRef.current.present.iconFx;
        const persistedHistory = resetHistory
          ? null
          : loadIconEditorHistory(plistPath, { options: lastOptions, on: false });
        const inFile = persistedHistory
          ? null
          : iconFxInSheet(options, info.frames, fullCanvases, trims);
        // With the sheet's own extra sprite: undoing the first edit goes back to this, and an empty
        // name would delete the sprite from the sheet.
        const nextHistory =
          persistedHistory ??
          initialIconEditorHistory(inFile?.iconFx ?? { options: lastOptions, on: false }, {
            roleMapExtra: nextRoleMap.extra,
            textureEdits: serializeTextureEdits(inFile?.originals ?? {}),
          });

        if (persistedHistory) {
          nextRoleMap.extra = persistedHistory.present.roleMapExtra;
        }

        activePlistPathRef.current = plistPath;
        setSheetInfo(info);
        setRenameValue(
          info.plistPath.split(/[/\\]/).pop()?.replace(/\.plist$/i, "") ?? "",
        );
        setRoleMap(nextRoleMap);
        setExtraMappingBaseline(nextRoleMap.extra.trim());
        const restored = cloneIconEditorSpriteEdits(nextHistory.present);
        setOffsetEdits(restored.offsetEdits);
        setIconFxInFile(inFile);
        // Without the sprites below the effects in the file, the effects would be put on twice.
        const keepIconFx = options?.keepIconFx && (inFile !== null || !options.savedIconFx);
        setEditHistory((previous) =>
          keepIconFx
            ? setIconEditorIconFx(nextHistory, previous.present.iconFx, previous.iconFxKey)
            : nextHistory,
        );
        setInspectorRole("primary");
        setTrimByFrameName(trims);
        setSplitFrameCanvases(canvases);
        setFullFrameCanvases(fullCanvases);
        const generation = ++textureEditsGenerationRef.current;
        if (!persistedHistory) {
          setPendingTextureEdits(inFile?.originals ?? {});
        } else {
          void deserializeTextureEdits(restored.textureEdits).then((edits) => {
            if (generation === textureEditsGenerationRef.current) {
              setPendingTextureEdits(edits);
            }
          });
        }
        setViewportFocusGeneration((generation) => generation + 1);
      } catch (error) {
        const parsed = toIconEditorErrorInfo(
          error,
          t("errors:iconEditor.loadSheetFailed"),
        );
        setToolbarError(parsed.message);
        setToolbarErrorDetail(parsed.detail);
      } finally {
        if (!omitBusy) {
          setIsBusy(false);
        }
      }
    },
    [setSplitFrameCanvases],
  );

  const openSheet = useCallback(async () => {
    if (!isTauriRuntime()) {
      setToolbarError(t("errors:iconEditor.runtimeUnavailable"));
      setToolbarErrorDetail(t("errors:iconEditor.runtimeUnavailable"));
      return;
    }
    setToolbarError(null);
    setToolbarErrorDetail(null);
    try {
      const selected = await pickUserFile({
        title: t("dialogs.selectPlistSheet"),
        extensions: ["plist"],
        filterName: "Plist",
      });
      if (!selected?.trim()) {
        return;
      }
      await loadSheet(selected);
    } catch (error) {
      const message = invokeErrorMessage(error, t("errors:iconEditor.loadSheetFailed"));
      const parsed = toIconEditorErrorInfo(error, message);
      setToolbarError(parsed.message);
      setToolbarErrorDetail(parsed.detail);
    }
  }, [loadSheet, t]);

  /**
   * For reading the file of the open sheet again: the effects it has, unless somebody else has
   * changed their sprites by then. `nameOf` gives the names its frames will have.
   */
  const carryIconFx = useCallback(
    (
      nameOf: (frameName: string) => string = (name) => name,
    ): Pick<LoadSheetOptions, "savedIconFx" | "expectedPngs"> => {
      if (!iconFxInFile) {
        return {};
      }
      const { iconFx: savedStyle, originals } = iconFxInFile;
      const expectedPngs: Record<string, string> = {};
      const renamed: SavedIconFx["originals"] = {};
      for (const [name, original] of Object.entries(originals)) {
        const canvas = fullFrameCanvases[name];
        renamed[nameOf(name)] = original;
        expectedPngs[nameOf(name)] = canvas ? canvasToPngDataUrl(canvas) : "";
      }
      return { savedIconFx: { iconFx: savedStyle, originals: renamed }, expectedPngs };
    },
    [fullFrameCanvases, iconFxInFile],
  );

  const reloadSheet = useCallback(async () => {
    if (!sheetInfo?.plistPath?.trim()) {
      return;
    }
    await loadSheet(sheetInfo.plistPath, {
      omitBusy: true,
      resetHistory: true,
      ...carryIconFx(),
    });
  }, [carryIconFx, loadSheet, sheetInfo?.plistPath]);

  /** What to write for the icon with the effects in `frames`, and what to go on from after that. */
  const collectSheetWrite = useCallback((frames: Record<string, IconFxFrame>): SheetWrite => {
    const known = {
      frameMap,
      trimByFrameName: effectiveTrimByFrameName,
      pendingTextureEdits,
      offsetEdits,
    };
    const styled = iconFxEdits(frames, known);
    const lockedGlowNames = new Set([
      ...generatedGlowFrames.map((frame) => frame.frameName),
      ...glowGenJobsRef.current
        .filter((job) => job.enabled)
        .map((job) => job.glowFrameName),
    ]);
    const updates = Object.entries(styled.offsetEdits)
      .filter(([name]) => !lockedGlowNames.has(name))
      .map(([name, spriteOffset]) => ({
        name,
        spriteOffset,
      }));
    const removedFrameNames: string[] = [];
    if (roleMap.extra.trim() === "" && extraMappingBaseline.trim() !== "") {
      removedFrameNames.push(extraMappingBaseline.trim());
    }
    const frameTextureUpdates = [
      ...buildFrameTextureUpdates({ ...pendingTextureEdits, ...styled.textureEdits }).filter(
        ({ name }) =>
          !lockedGlowNames.has(name) &&
          // The engine refuses a picture for a frame that is removed.
          !removedFrameNames.includes(name) &&
          // The file has this sprite with these effects already.
          (iconFxDirty || !isBelowIconFxInFile(name)),
      ),
      ...generatedGlowFrames.map((frame) => ({
        name: frame.frameName,
        pngDataUrl: canvasToPngDataUrl(frame.canvas),
        spriteSize: frame.spriteSize,
        spriteSourceSize: frame.spriteSize,
        spriteOffset:
          glowMakerOwnedOffset(frame.frameName, glowGenJobsRef.current, generatedGlowFrames) ??
          frame.spriteOffset,
        textureRotated: false,
        isNewFrame: frame.isNewFrame,
      })),
    ];
    return {
      updates,
      removedFrameNames,
      frameTextureUpdates,
      savedIconFx: { iconFx, originals: iconFxOriginals(frames, spriteCanvas, known) },
    };
  }, [
    effectiveTrimByFrameName,
    extraMappingBaseline,
    frameMap,
    generatedGlowFrames,
    iconFx,
    iconFxDirty,
    isBelowIconFxInFile,
    offsetEdits,
    pendingTextureEdits,
    roleMap.extra,
    spriteCanvas,
  ]);

  /**
   * Waits for the effects and the generated glow of the last change, so that a save has them and
   * not an older picture. `null` when another icon has been opened by then. Throws what the engine
   * says when it refuses the style: nothing is written without the effects that are set.
   */
  const prepareSheetWrite = useCallback(async (): Promise<SheetWrite | null> => {
    const plistPath = activePlistPathRef.current;
    await latestIconRef.current?.whenSettled();
    const latest = latestIconRef.current;
    if (!latest || activePlistPathRef.current !== plistPath) {
      return null;
    }
    const { collect, icon, style, drawing } = latest;
    if (!icon || !style) {
      return collect({});
    }
    const answer = drawing ? { drawing } : await drawIconFx(icon, style);
    if (answer === null || "error" in answer) {
      throw new Error(answer?.error ?? t("errors:iconEditor.runtimeUnavailable"));
    }
    return collect(answer.drawing.frames);
  }, [t]);

  const pickPlistSavePath = useCallback(
    async (title: string, defaultFileName: string): Promise<{ path: string; needsCommit: boolean } | null> => {
      const picked = await pickUserSaveFile({
        title,
        defaultName: defaultFileName,
        extensions: ["plist"],
        filterName: "Plist",
      });
      if (!picked) {
        return null;
      }
      return { path: ensurePlistSavePath(picked.path), needsCommit: picked.needsCommit };
    },
    [],
  );

  const saveOffsets = useCallback(async () => {
    if (!dirty) {
      return;
    }
    if (!isTauriRuntime()) {
      setToolbarError(t("errors:iconEditor.runtimeUnavailable"));
      setToolbarErrorDetail(t("errors:iconEditor.runtimeUnavailable"));
      return;
    }
    let targetPath = sheetInfo?.plistPath ?? null;
    let needsCommit = false;
    if (!targetPath) {
      const picked = await pickPlistSavePath(
        t("dialogs.savePlistSheet"),
        `${renameValue.trim() || DEFAULT_SHEET_STEM}.plist`,
      );
      if (!picked) {
        return;
      }
      targetPath = picked.path;
      needsCommit = picked.needsCommit;
    }
    setIsBusy(true);
    setToolbarError(null);
    setToolbarErrorDetail(null);
    setIsErrorDetailOpen(false);
    try {
      const write = await prepareSheetWrite();
      if (!write) {
        return;
      }
      const { updates, removedFrameNames, frameTextureUpdates, savedIconFx } = write;
      if (!sheetInfo) {
        await createIconEditorSheet(targetPath, updates, frameTextureUpdates);
      } else {
        await saveIconEditorPlist(
          targetPath,
          updates,
          removedFrameNames,
          frameTextureUpdates,
        );
      }
      if (needsCommit) {
        await finalizeUserSave(targetPath);
      }
      clearIconEditorHistory(targetPath);
      await loadSheet(targetPath, {
        omitBusy: true,
        resetHistory: true,
        savedIconFx,
        keepIconFx: true,
      });
      const enabledGlowJobs = glowGenJobsRef.current.filter((job) => job.enabled);
      const glowReadyToCommit =
        !isGeneratingGlowRef.current &&
        enabledGlowJobs.every((job) =>
          generatedGlowFramesRef.current.some((frame) => frame.key === job.key),
        );
      if (glowReadyToCommit) {
        setCommittedGlowSignature(glowSettingsSignature);
      }
    } catch (error) {
      const parsed = toIconEditorErrorInfo(
        error,
        t("errors:iconEditor.savePlistFailed"),
      );
      setToolbarError(parsed.message);
      setToolbarErrorDetail(parsed.detail);
    } finally {
      setIsBusy(false);
    }
  }, [
    dirty,
    glowSettingsSignature,
    loadSheet,
    pickPlistSavePath,
    prepareSheetWrite,
    renameValue,
    sheetInfo,
  ]);

  /** The frames of a renamed sheet have other names, and are the same sprites. */
  const loadRenamedSheet = useCallback(
    async (plistPath: string): Promise<void> => {
      const [oldStem, newStem] = [sheetInfo?.plistPath ?? "", plistPath].map(plistStem);
      await loadSheet(plistPath, {
        omitBusy: true,
        keepIconFx: true,
        ...carryIconFx((name) => renamedFrameName(name, oldStem, newStem)),
      });
    },
    [carryIconFx, loadSheet, sheetInfo?.plistPath],
  );

  const renameSheet = useCallback(async () => {
    if (!sheetInfo || !renameValue.trim()) {
      return;
    }
    setIsBusy(true);
    setToolbarError(null);
    setToolbarErrorDetail(null);
    setIsErrorDetailOpen(false);
    setRenameConflict(null);
    try {
      const renamed = await renameIconEditorSheet(sheetInfo.plistPath, renameValue.trim());
      await loadRenamedSheet(renamed.plistPath);
    } catch (error) {
      if (isIconEditorRenameTargetConflict(error)) {
        setRenameConflict({ targetStem: renameValue.trim() });
        return;
      }
      const parsed = toIconEditorErrorInfo(
        error,
        t("errors:iconEditor.renameSheetFailed"),
      );
      setToolbarError(parsed.message);
      setToolbarErrorDetail(parsed.detail);
    } finally {
      setIsBusy(false);
    }
  }, [loadRenamedSheet, renameValue, sheetInfo]);

  const swapRenameSheet = useCallback(async () => {
    if (!sheetInfo || !renameConflict) {
      return;
    }
    setIsBusy(true);
    setToolbarError(null);
    setToolbarErrorDetail(null);
    setIsErrorDetailOpen(false);
    try {
      const renamed = await swapRenameIconEditorSheet(
        sheetInfo.plistPath,
        renameConflict.targetStem,
      );
      setRenameConflict(null);
      await loadRenamedSheet(renamed.plistPath);
    } catch (error) {
      const parsed = toIconEditorErrorInfo(
        error,
        t("errors:iconEditor.swapNamesFailed"),
      );
      setToolbarError(parsed.message);
      setToolbarErrorDetail(parsed.detail);
    } finally {
      setIsBusy(false);
    }
  }, [loadRenamedSheet, renameConflict, sheetInfo]);

  const currentSheetStem = plistStem(sheetInfo?.plistPath ?? "");
  const canSaveCopy = canWriteSheet;

  const saveCopy = useCallback(async () => {
    if (!canSaveCopy) {
      return;
    }
    if (!isTauriRuntime()) {
      setToolbarError(t("errors:iconEditor.runtimeUnavailable"));
      setToolbarErrorDetail(t("errors:iconEditor.runtimeUnavailable"));
      return;
    }
    const defaultStem = renameValue.trim() || currentSheetStem || DEFAULT_SHEET_STEM;
    const picked = await pickPlistSavePath(
      t("dialogs.saveCopyPlistSheet"),
      `${defaultStem}.plist`,
    );
    if (!picked) {
      return;
    }
    const selected = picked.path;
    const sourcePath = sheetInfo?.plistPath ?? null;
    if (sourcePath && sameSheetPath(sourcePath, selected)) {
      await saveOffsets();
      return;
    }
    setIsBusy(true);
    setToolbarError(null);
    setToolbarErrorDetail(null);
    setIsErrorDetailOpen(false);
    try {
      const write = await prepareSheetWrite();
      if (!write) {
        return;
      }
      const { updates, removedFrameNames, frameTextureUpdates, savedIconFx } = write;
      const written = sourcePath
        ? await copyIconEditorSheet(
            sourcePath,
            selected,
            updates,
            removedFrameNames,
            frameTextureUpdates,
          )
        : await createIconEditorSheet(selected, updates, frameTextureUpdates);
      if (picked.needsCommit) {
        await finalizeUserSave(written.plistPath);
      }
      await loadSheet(written.plistPath, {
        omitBusy: true,
        resetHistory: true,
        savedIconFx,
        keepIconFx: true,
      });
    } catch (error) {
      const parsed = toIconEditorErrorInfo(
        error,
        t("errors:iconEditor.saveCopyFailed"),
      );
      setToolbarError(parsed.message);
      setToolbarErrorDetail(parsed.detail);
    } finally {
      setIsBusy(false);
    }
  }, [
    canSaveCopy,
    currentSheetStem,
    loadSheet,
    pickPlistSavePath,
    prepareSheetWrite,
    renameValue,
    saveOffsets,
    sheetInfo,
  ]);

  const importFrame = useCallback(
    async (role: IconLayerRole) => {
      if (!isTauriRuntime()) {
        setToolbarError(t("errors:iconEditor.textureImportUnavailable"));
        setToolbarErrorDetail(t("errors:iconEditor.textureImportUnavailable"));
        return;
      }
      const selected = await pickUserFile({
        title: t("dialogs.selectReplacementTexture", { role: t(`roles.${role}`) }),
        extensions: ["png"],
        filterName: "PNG",
      });
      if (!selected?.trim()) {
        return;
      }
      const selectedTexturePath = selected.trim();
      const knownFrames = sheetInfo?.frames ?? Array.from(frameMap.values());
      const importedBase = selectedTexturePath.split(/[/\\]/).pop() ?? "";
      const stemFromPrimary = roleMap.primary.trim()
        ? parseIconFrameStem(roleMap.primary.trim())
        : null;
      const stemFromRename = renameValue.trim()
        ? stripGraphicsTierSuffix(renameValue.trim())
        : null;
      const stem =
        stemFromPrimary ??
        inferStemFromFrames(knownFrames) ??
        parseIconFrameStem(importedBase) ??
        stemFromRename ??
        "player_01";
      const isRobotSheet = /^robot_\d+_0[1-4]$/i.test(stem) || knownFrames.some((frame) => Boolean(parseRobotPartFrame(frame.name)));
      const isSpiderSheet =
        /^spider_\d+_0[1-4]$/i.test(stem) || knownFrames.some((frame) => Boolean(parseSpiderPartFrame(frame.name)));
      const targetFrameName = isRobotSheet
        ? (() => {
            const robotStemMatch = stem.match(/^(robot_\d+)_0[1-4]$/i);
            const robotStem = robotStemMatch ? robotStemMatch[1] : stem;
            if (role === "extra" && selectedRobotPartId !== "01") {
              throw new Error(t("errors:iconEditor.robotExtraUnsupported"));
            }
            const suffix =
              role === "primary"
                ? "_001"
                : role === "secondary"
                  ? "_2_001"
                  : role === "glow"
                    ? "_glow_001"
                    : role === "extra"
                      ? "_extra_001"
                      : "_3_001";
            return ensurePngExtension(`${robotStem}_${selectedRobotPartId}${suffix}`);
          })()
        : isSpiderSheet
          ? (() => {
              const spiderStemMatch = stem.match(/^(spider_\d+)_0[1-4]$/i);
              const spiderStem = spiderStemMatch ? spiderStemMatch[1] : stem;
              if (role === "extra" && selectedSpiderPartId !== "01") {
                throw new Error(t("errors:iconEditor.spiderExtraUnsupported"));
              }
              const suffix =
                role === "primary"
                  ? "_001"
                  : role === "secondary"
                    ? "_2_001"
                    : role === "glow"
                      ? "_glow_001"
                      : role === "extra"
                        ? "_extra_001"
                        : "_3_001";
              return ensurePngExtension(`${spiderStem}_${selectedSpiderPartId}${suffix}`);
            })()
          : buildIconFrameNameForRole(stem, role);
      const existingPlistName = resolveFrameNameFromPlist(knownFrames, targetFrameName);
      const frameExists = existingPlistName !== null;
      setToolbarError(null);
      setToolbarErrorDetail(null);
      setIsErrorDetailOpen(false);
      try {
        const plistFrameKey = existingPlistName ?? targetFrameName;
        const sourceCanvas = await buildCanvasFromImagePath(selectedTexturePath);
        const spriteWidth = Math.max(1, sourceCanvas.width);
        const spriteHeight = Math.max(1, sourceCanvas.height);
        const existingFrame = existingPlistName ? frameMap.get(existingPlistName) : undefined;
        const previousPending = pendingTextureEditsRef.current;
        const pendingExisting = previousPending[plistFrameKey];
        const nextPending: Record<string, PendingFrameTextureEdit> = {
          ...previousPending,
          [plistFrameKey]: {
            sourceCanvas,
            spriteSize: { width: spriteWidth, height: spriteHeight },
            spriteSourceSize: { width: spriteWidth, height: spriteHeight },
            spriteOffset:
              pendingExisting?.spriteOffset ?? existingFrame?.spriteOffset ?? { x: 0, y: 0 },
            textureRotated:
              pendingExisting?.textureRotated ?? existingFrame?.textureRotated ?? false,
            isNewFrame: !frameExists,
          },
        };
        const nextOffsets = { ...offsetEditsRef.current };
        delete nextOffsets[plistFrameKey];
        commitEditSnapshot(
          buildEditSnapshot(nextOffsets, roleMapExtraRef.current, nextPending),
        );
        setRoleMap((previous) => ({ ...previous, [role]: plistFrameKey }));
      } catch (error) {
        const parsed = toIconEditorErrorInfo(
          error,
          t("errors:iconEditor.importTextureFailed"),
        );
        setToolbarError(parsed.message);
        setToolbarErrorDetail(parsed.detail);
      }
    },
    [buildEditSnapshot, commitEditSnapshot, frameMap, renameValue, roleMap.primary, selectedRobotPartId, selectedSpiderPartId, sheetInfo],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        saveOffsets().catch(() => {
          // Save handler already updates toolbar error state.
        });
        return;
      }
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        undoEdits();
        return;
      }
      if (key === "z" && event.shiftKey) {
        event.preventDefault();
        redoEdits();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [redoEdits, saveOffsets, undoEdits]);

  const inspectorFrameName = roleMap[inspectorRole];

  const robotPartRoleMap = useMemo(() => {
    const byPart: Record<RobotPartId, Partial<Record<IconLayerRole, string>>> = {
      "01": {},
      "02": {},
      "03": {},
      "04": {},
    };
    const consider = (name: string): void => {
      const parsed = parseRobotPartFrame(name);
      if (!parsed) {
        return;
      }
      if (parsed.role === "extra" && parsed.partId !== "01") {
        return;
      }
      byPart[parsed.partId][parsed.role] = name;
    };
    for (const frame of sheetInfo?.frames ?? []) {
      consider(frame.name);
    }
    for (const name of Object.keys(pendingTextureEdits)) {
      consider(name);
    }
    return byPart;
  }, [pendingTextureEdits, sheetInfo?.frames]);

  const spiderPartRoleMap = useMemo(() => {
    const byPart: Record<RobotPartId, Partial<Record<IconLayerRole, string>>> = {
      "01": {},
      "02": {},
      "03": {},
      "04": {},
    };
    const consider = (name: string): void => {
      const parsed = parseSpiderPartFrame(name);
      if (!parsed) {
        return;
      }
      if (parsed.role === "extra" && parsed.partId !== "01") {
        return;
      }
      byPart[parsed.partId][parsed.role] = name;
    };
    for (const frame of sheetInfo?.frames ?? []) {
      consider(frame.name);
    }
    for (const name of Object.keys(pendingTextureEdits)) {
      consider(name);
    }
    return byPart;
  }, [pendingTextureEdits, sheetInfo?.frames]);

  const iconStem = useMemo(() => {
    const fromPrimary = roleMap.primary ? parseIconFrameStem(roleMap.primary) : null;
    return fromPrimary ?? inferStemFromFrames(sheetInfo?.frames ?? Array.from(frameMap.values())) ?? "";
  }, [frameMap, roleMap.primary, sheetInfo?.frames]);

  /** Bird/UFO capsule art sits ~30px higher on HD/low sheets (UHD-tuned editor nudge; not tier-scaled). */
  const isBirdOrUfoIcon = /^(bird|ufo)_\d+$/i.test(iconStem);
  const isRobotIcon =
    /^robot_\d+_0[1-4]$/i.test(iconStem) || (sheetInfo?.frames ?? []).some((frame) => Boolean(parseRobotPartFrame(frame.name)));
  const isSpiderIcon =
    /^spider_\d+_\d+$/i.test(iconStem) || (sheetInfo?.frames ?? []).some((frame) => Boolean(parseSpiderPartFrame(frame.name)));

  const activeGlowGenKey = glowGenKeyForComponent({
    isRobot: isRobotIcon,
    isSpider: isSpiderIcon,
    robotPartId: selectedRobotPartId,
    spiderPartId: selectedSpiderPartId,
  });
  const activeGlowGen = resolveGlowGenSettings(glowGenByKey, activeGlowGenKey, contentScale);

  const unstyledCanvases = useMemo(() => {
    const out: Record<string, HTMLCanvasElement> = { ...splitFrameCanvases };
    for (const [name, edit] of Object.entries(pendingTextureEdits)) {
      const trim = trimTransparentEdgesFromCanvas(edit.sourceCanvas);
      out[name] = cropCanvasByTrimInsets(edit.sourceCanvas, trim);
    }
    return out;
  }, [pendingTextureEdits, splitFrameCanvases]);
  /** A generated glow goes around the icon with the effects it has. */
  const glowSourceCanvases = useMemo(() => {
    if (!styledFrames) {
      return unstyledCanvases;
    }
    const out = { ...unstyledCanvases };
    for (const [name, frame] of Object.entries(styledFrames)) {
      out[name] = frame.displayCanvas;
    }
    return out;
  }, [styledFrames, unstyledCanvases]);

  const glowGenJobs = useMemo((): GlowGenJob[] => {
    const sourceCanvasFor = (frameName: string): HTMLCanvasElement | null => {
      if (!frameName) {
        return null;
      }
      return glowSourceCanvases[frameName] ?? null;
    };
    const namedLayerFor = (frameName: string): GlowGenNamedLayer =>
      glowGenBodyLayer(
        frameName,
        sourceCanvasFor(frameName),
        frameName ? getStageOffset(frameName) : { x: 0, y: 0 },
      );
    const frameExists = (frameName: string): boolean => {
      if (!frameName) {
        return false;
      }
      return Boolean(
        sheetInfo?.frames.some((frame) => frame.name === frameName) || pendingTextureEdits[frameName],
      );
    };
    const jobFor = (
      key: string,
      partId: RobotPartId | null,
      primaryName: string,
      secondaryName: string,
      extraName: string,
      glowName: string,
      fallbackGlowName: string,
    ): GlowGenJob => {
      const settings = resolveGlowGenSettings(glowGenByKey, key, contentScale);
      const resolvedGlowName = glowName || fallbackGlowName;
      const primary = {
        name: primaryName,
        canvas: sourceCanvasFor(primaryName),
        offset: primaryName ? getStageOffset(primaryName) : { x: 0, y: 0 },
      };
      const sourceSpec = {
        compositeLayers: settings.compositeLayers,
        primary,
        secondary: namedLayerFor(secondaryName),
        extra: namedLayerFor(extraName),
      };
      let sourceCanvas = primary.canvas;
      let glowOffset = primary.offset;
      if (settings.enabled && settings.compositeLayers) {
        const composed = compositeGlowSourceLayers(
          glowGenSourceLayers(sourceSpec),
          primary.offset,
        );
        if (composed) {
          sourceCanvas = composed.canvas;
          glowOffset = glowOffsetForCompositeSource(
            primary.offset,
            composed.canvas.width,
            composed.canvas.height,
            composed.primaryCenterX,
            composed.primaryCenterY,
          );
        }
      }
      return {
        key,
        enabled: settings.enabled,
        thickness: settings.thickness,
        compositeLayers: settings.compositeLayers,
        sourceCanvas,
        sourceToken: glowGenSourceToken(sourceSpec),
        glowFrameName: resolvedGlowName,
        glowOffset,
        isNewFrame: !frameExists(resolvedGlowName),
        partId,
      };
    };

    if (isRobotIcon) {
      return ROBOT_PART_DRAW_ORDER.map((partId) => {
        const primaryName = robotPartRoleMap[partId].primary ?? "";
        const parsed = primaryName ? parseRobotPartFrame(primaryName) : null;
        const fallback = parsed
          ? ensurePngExtension(`${parsed.robotStem}_${partId}_glow_001`)
          : "";
        return jobFor(
          `robot:${partId}`,
          partId,
          primaryName,
          robotPartRoleMap[partId].secondary ?? "",
          partId === "01" ? roleMap.extra : "",
          robotPartRoleMap[partId].glow ?? "",
          fallback,
        );
      }).filter((job) => job.glowFrameName.length > 0);
    }
    if (isSpiderIcon) {
      return SPIDER_PART_DRAW_ORDER.map((partId) => {
        const primaryName = spiderPartRoleMap[partId].primary ?? "";
        const parsed = primaryName ? parseSpiderPartFrame(primaryName) : null;
        const fallback = parsed
          ? ensurePngExtension(`${parsed.spiderStem}_${partId}_glow_001`)
          : "";
        return jobFor(
          `spider:${partId}`,
          partId,
          primaryName,
          spiderPartRoleMap[partId].secondary ?? "",
          partId === "01" ? roleMap.extra : "",
          spiderPartRoleMap[partId].glow ?? "",
          fallback,
        );
      }).filter((job) => job.glowFrameName.length > 0);
    }
    const fallbackGlow = iconStem ? buildIconFrameNameForRole(iconStem, "glow") : "";
    return [
      jobFor(
        "icon",
        null,
        roleMap.primary,
        roleMap.secondary,
        roleMap.extra,
        roleMap.glow,
        fallbackGlow,
      ),
    ].filter((job) => job.glowFrameName.length > 0);
  }, [
    contentScale,
    getStageOffset,
    glowGenByKey,
    glowSourceCanvases,
    iconStem,
    isRobotIcon,
    isSpiderIcon,
    pendingTextureEdits,
    robotPartRoleMap,
    roleMap.extra,
    roleMap.glow,
    roleMap.primary,
    roleMap.secondary,
    sheetInfo?.frames,
    spiderPartRoleMap,
  ]);
  glowGenJobsRef.current = glowGenJobs;

  const updateGlowGenSettings = useCallback((key: string, patch: Partial<GlowGenSettings>) => {
    setGlowGenByKey((previous) => {
      const current = resolveGlowGenSettings(previous, key, contentScale);
      return {
        ...previous,
        [key]: {
          enabled: patch.enabled ?? current.enabled,
          thickness: patch.thickness ?? current.thickness,
          compositeLayers: patch.compositeLayers ?? current.compositeLayers,
        },
      };
    });
  }, [contentScale]);

  const {
    isGenerating: isGeneratingGlow,
    error: generatedGlowError,
    isCurrent: isGlowCurrent,
  } = useIconEditorGeneratedGlow({
    jobs: glowGenJobs,
    plistPath: sheetInfo?.plistPath ?? null,
    onFramesChange: setGeneratedGlowFrames,
  });
  isGeneratingGlowRef.current = isGeneratingGlow;

  /** Sprites of the part picked in the part tabs, or of the whole icon when it has no parts. */
  const activeComponentRoleMap: Partial<Record<IconLayerRole, string>> = isRobotIcon
    ? robotPartRoleMap[selectedRobotPartId]
    : isSpiderIcon
      ? spiderPartRoleMap[selectedSpiderPartId]
      : roleMap;
  const activeComponentHasExtra =
    !(isRobotIcon && selectedRobotPartId !== "01") && !(isSpiderIcon && selectedSpiderPartId !== "01");

  /** One-shot edit, so undo, save, save copy and PNG export treat it like an imported sprite. */
  const generateSecondary = () => {
    const primaryName = activeComponentRoleMap.primary ?? "";
    const primaryCanvas = unstyledCanvases[primaryName];
    if (!primaryCanvas) {
      return;
    }
    const extraName = activeComponentHasExtra ? roleMap.extra : "";
    const extraCanvas = unstyledCanvases[extraName];
    const generated = generateSecondarySprite(
      { canvas: primaryCanvas, offset: getEffectiveOffset(primaryName) },
      extraCanvas ? { canvas: extraCanvas, offset: getEffectiveOffset(extraName) } : null,
    );
    if (!generated) {
      setUnfillableSecondaryKey(activeGlowGenKey);
      return;
    }
    setUnfillableSecondaryKey(null);
    // Not `roleMap.secondary`: without a real secondary that falls back to an unrelated frame.
    const stem =
      parseIconFrameStem(primaryName) ?? (iconStem || stripGraphicsTierSuffix(renameValue.trim()));
    const canonicalName = buildIconFrameNameForRole(stem, "secondary");
    const frameName =
      resolveFrameNameFromPlist(Array.from(frameMap.values()), canonicalName) ?? canonicalName;
    const spriteSize = { width: generated.canvas.width, height: generated.canvas.height };
    const nextPending: Record<string, PendingFrameTextureEdit> = {
      ...pendingTextureEditsRef.current,
      [frameName]: {
        sourceCanvas: generated.canvas,
        spriteSize,
        spriteSourceSize: spriteSize,
        spriteOffset: generated.offset,
        textureRotated: frameMap.get(frameName)?.textureRotated ?? false,
        isNewFrame: !sheetInfo?.frames.some((frame) => frame.name === frameName),
      },
    };
    const nextOffsets = { ...offsetEditsRef.current };
    delete nextOffsets[frameName];
    commitEditSnapshot(buildEditSnapshot(nextOffsets, roleMapExtraRef.current, nextPending));
    setRoleMap((previous) => ({ ...previous, secondary: frameName }));
    setInspectorFrameOverride(null);
  };

  const robotInspectorFrameName =
    isRobotIcon && selectedRobotPartId === "01" && inspectorRole === "extra"
      ? roleMap.extra
      : robotPartRoleMap[selectedRobotPartId][inspectorRole] ?? "";
  const spiderInspectorFrameName =
    isSpiderIcon && selectedSpiderPartId === "01" && inspectorRole === "extra"
      ? roleMap.extra
      : spiderPartRoleMap[selectedSpiderPartId][inspectorRole] ?? "";
  const roleOrder = isRobotIcon
    ? selectedRobotPartId === "01"
      ? BASE_ROLES
      : (["glow", "secondary", "primary"] as IconLayerRole[])
    : isSpiderIcon
      ? selectedSpiderPartId === "01"
        ? BASE_ROLES
        : (["glow", "secondary", "primary"] as IconLayerRole[])
      : isBirdOrUfoIcon
        ? [...BASE_ROLES, ...BIRD_CAPSULE_ROLES]
        : BASE_ROLES;
  const layerRoles = isBirdOrUfoIcon ? BIRD_LAYER_ROLES : BASE_LAYER_ROLES;
  const generatedInspectorFrameName =
    inspectorRole === "glow"
      ? generatedGlowFrames.find((frame) => frame.key === activeGlowGenKey)?.frameName
      : undefined;
  const effectiveInspectorFrameName =
    inspectorFrameOverride ??
    generatedInspectorFrameName ??
    (isRobotIcon ? robotInspectorFrameName : isSpiderIcon ? spiderInspectorFrameName : inspectorFrameName);
  const inspectorFrame = effectiveInspectorFrameName ? frameMap.get(effectiveInspectorFrameName) ?? null : null;
  const inspectorTrim: TrimInsets | null = effectiveInspectorFrameName
    ? effectiveTrimByFrameName[effectiveInspectorFrameName] ?? { left: 0, top: 0, right: 0, bottom: 0 }
    : null;
  const mergeOffsetFromNullifiedInput =
    inspectorTrim !== null ? mergeAdjustedSpriteOffset({ x: 0, y: 0 }, inspectorTrim) : null;
  const inspectorEffectiveOffset = effectiveInspectorFrameName
    ? getEffectiveOffset(effectiveInspectorFrameName)
    : null;
  const glowOffsetLocked =
    inspectorRole === "glow" &&
    (activeGlowGen.enabled ||
      Boolean(
        effectiveInspectorFrameName &&
          isGlowMakerOwnedFrame(effectiveInspectorFrameName, glowGenJobs, generatedGlowFrames),
      ));
  const layerOffsetLockedClass = (frameName: string): string =>
    isGlowMakerOwnedFrame(frameName, glowGenJobs, generatedGlowFrames)
      ? " tm-icon-editor-layer-offset-locked"
      : "";

  const rotateFrame = useCallback(
    (direction: IconEditorRotateDirection) => {
      if (!effectiveInspectorFrameName) {
        return;
      }
      const frameName = effectiveInspectorFrameName;
      if (isGlowMakerOwnedFrame(frameName, glowGenJobs, generatedGlowFrames)) {
        return;
      }
      const frame = frameMap.get(frameName);
      if (!frame) {
        return;
      }
      setToolbarError(null);
      setToolbarErrorDetail(null);
      setIsErrorDetailOpen(false);
      const pending = pendingTextureEditsRef.current[frameName];
      const sourceCanvas = pending?.sourceCanvas ?? fullFrameCanvases[frameName];
      if (!sourceCanvas) {
        return;
      }
      const baseMeta = pending ?? {
        spriteSize: frame.spriteSize,
        spriteSourceSize: frame.spriteSourceSize,
        spriteOffset: frame.spriteOffset,
        textureRotated: frame.textureRotated,
        isNewFrame: false,
      };
      const nextPending: Record<string, PendingFrameTextureEdit> = {
        ...pendingTextureEditsRef.current,
        [frameName]: {
          ...baseMeta,
          sourceCanvas: rotateCanvas90(sourceCanvas, direction),
          spriteSize: swapIconEditorSize(baseMeta.spriteSize),
          spriteSourceSize: swapIconEditorSize(baseMeta.spriteSourceSize),
          spriteOffset: rotateSpriteOffset(baseMeta.spriteOffset, direction),
          textureRotated: baseMeta.textureRotated,
        },
      };
      const nextOffsets = { ...offsetEditsRef.current };
      delete nextOffsets[frameName];
      commitEditSnapshot(
        buildEditSnapshot(nextOffsets, roleMapExtraRef.current, nextPending),
      );
    },
    [
      buildEditSnapshot,
      commitEditSnapshot,
      effectiveInspectorFrameName,
      frameMap,
      fullFrameCanvases,
      generatedGlowFrames,
      glowGenJobs,
    ],
  );

  useEffect(() => {
    if (!isBirdOrUfoIcon && inspectorRole === "capsule") {
      setInspectorRole("primary");
    }
  }, [inspectorRole, isBirdOrUfoIcon]);

  useEffect(() => {
    setInspectorFrameOverride(null);
    setGlowGenByKey({});
    setGeneratedGlowFrames([]);
    setCommittedGlowSignature("");
    setUnfillableSecondaryKey(null);
  }, [sheetInfo?.plistPath]);

  useEffect(() => {
    if (!isRobotIcon) {
      setSelectedRobotPartId("01");
    }
  }, [isRobotIcon]);

  useEffect(() => {
    if (!isSpiderIcon) {
      setSelectedSpiderPartId("01");
    }
  }, [isSpiderIcon]);

  useEffect(() => {
    if (inspectorRole === "primary" || inspectorRole === "secondary" || inspectorRole === "glow") {
      setActiveTintTarget(inspectorRole);
    }
  }, [inspectorRole]);

  const mappedLayers = useMemo(() => {
    if (isRobotIcon) {
      const roleOrderPerPart: TintTarget[] = ["glow", "secondary", "primary"];
      const robotLayers: Array<{
        role: IconLayerRole;
        frameName: string;
        frame: IconEditorFrameInfo;
        offset: IconEditorPoint;
        tint: string | null;
        robotPartId: RobotPartId;
      }> = [];
      for (const partId of ROBOT_PART_DRAW_ORDER) {
        const partRoles = robotPartRoleMap[partId];
        for (const role of roleOrderPerPart) {
          const frameName = partRoles[role];
          if (!frameName) {
            continue;
          }
          if (role === "glow" && hideGlow) {
            continue;
          }
          const frame = frameMap.get(frameName);
          if (!frame) {
            continue;
          }
          robotLayers.push({
            role,
            frameName,
            frame,
            offset: getEffectiveOffset(frameName),
            tint: tintByTarget[role],
            robotPartId: partId,
          });
        }
        if (partId === "01") {
          const extraFrameName = roleMap.extra.trim();
          if (extraFrameName) {
            const frame = frameMap.get(extraFrameName);
            if (frame) {
              robotLayers.push({
                role: "extra",
                frameName: extraFrameName,
                frame,
                offset: getEffectiveOffset(extraFrameName),
                tint: null,
                robotPartId: partId,
              });
            }
          }
        }
      }
      return robotLayers;
    }
    if (isSpiderIcon) {
      const roleOrderPerPart: TintTarget[] = ["glow", "secondary", "primary"];
      const spiderLayers: Array<{
        role: IconLayerRole;
        frameName: string;
        frame: IconEditorFrameInfo;
        offset: IconEditorPoint;
        tint: string | null;
        robotPartId: RobotPartId;
      }> = [];
      for (const partId of SPIDER_PART_DRAW_ORDER) {
        const partRoles = spiderPartRoleMap[partId];
        for (const role of roleOrderPerPart) {
          const frameName = partRoles[role];
          if (!frameName) {
            continue;
          }
          if (role === "glow" && hideGlow) {
            continue;
          }
          const frame = frameMap.get(frameName);
          if (!frame) {
            continue;
          }
          spiderLayers.push({
            role,
            frameName,
            frame,
            offset: getEffectiveOffset(frameName),
            tint: tintByTarget[role],
            robotPartId: partId,
          });
        }
        if (partId === "01") {
          const extraFrameName = roleMap.extra.trim();
          if (extraFrameName) {
            const frame = frameMap.get(extraFrameName);
            if (frame) {
              spiderLayers.push({
                role: "extra",
                frameName: extraFrameName,
                frame,
                offset: getEffectiveOffset(extraFrameName),
                tint: null,
                robotPartId: partId,
              });
            }
          }
        }
      }
      return spiderLayers;
    }
    return layerRoles
      .map((role) => {
        const frameName = roleMap[role];
        if (!frameName) {
          return null;
        }
        if (role === "glow" && hideGlow) {
          return null;
        }
        const frame = frameMap.get(frameName);
        if (!frame) {
          return null;
        }
        const offset = getEffectiveOffset(frameName);
        const tint = role === "primary" || role === "secondary" || role === "glow" ? tintByTarget[role] : null;
        return {
          role,
          frameName,
          frame,
          offset,
          tint,
          robotPartId: null,
        };
      })
      .filter((layer): layer is NonNullable<typeof layer> => Boolean(layer));
  }, [
    frameMap,
    getEffectiveOffset,
    hideGlow,
    isRobotIcon,
    isSpiderIcon,
    layerRoles,
    offsetEdits,
    robotPartRoleMap,
    roleMap,
    spiderPartRoleMap,
    tintByTarget,
  ]);

  const layers = useMemo(() => {
    if (hideGlow || generatedGlowFrames.length === 0) {
      return mappedLayers;
    }
    const next = mappedLayers.map((layer) => {
      if (layer.role !== "glow") {
        return layer;
      }
      const generated = generatedGlowFrames.find((frame) =>
        frame.partId ? frame.partId === layer.robotPartId : frame.frameName === layer.frameName || frame.key === "icon",
      );
      if (!generated) {
        return layer;
      }
      const frame = frameMap.get(generated.frameName);
      if (!frame) {
        return layer;
      }
      return {
        ...layer,
        frameName: generated.frameName,
        frame,
        offset:
          glowMakerOwnedOffset(generated.frameName, glowGenJobs, generatedGlowFrames) ??
          generated.spriteOffset,
        tint: null,
      };
    });
    for (const generated of generatedGlowFrames) {
      const alreadyPresent = next.some(
        (layer) =>
          layer.role === "glow" &&
          (generated.partId ? layer.robotPartId === generated.partId : layer.frameName === generated.frameName),
      );
      if (alreadyPresent) {
        continue;
      }
      const frame = frameMap.get(generated.frameName);
      if (!frame) {
        continue;
      }
      next.unshift({
        role: "glow",
        frameName: generated.frameName,
        frame,
        offset:
          glowMakerOwnedOffset(generated.frameName, glowGenJobs, generatedGlowFrames) ??
          generated.spriteOffset,
        tint: null,
        robotPartId: generated.partId,
      });
    }
    return next;
  }, [frameMap, generatedGlowFrames, glowGenJobs, hideGlow, mappedLayers]);

  /** `layers` with the sizes and places the effects give them. */
  const stageLayers = useMemo(() => {
    if (!styledEdits) {
      return layers;
    }
    return layers.map((layer) =>
      styledEdits.textureEdits[layer.frameName]
        ? {
            ...layer,
            frame: stageSprites.frameMap.get(layer.frameName) ?? layer.frame,
            offset: styledEdits.offsets[layer.frameName],
          }
        : layer,
    );
  }, [layers, stageSprites.frameMap, styledEdits]);

  const stageRevision = useMemo(
    () => [stageLayers, scrollportSize, zoom, viewportFocusGeneration],
    [scrollportSize, stageLayers, viewportFocusGeneration, zoom],
  );
  useStageFitAboveSheet({
    sheetContent: mobileIconFxOpen ? iconFxSheetContent : null,
    scrollPortRef: stageScrollPortRef,
    stageRef: stageSlotRef,
    revision: stageRevision,
  });

  /**
   * The sprites Icon FX works on: the ones this icon is made of, whether the stage hides their
   * glow or not. A role without a sprite of its own can point at another icon's, and Glow Maker
   * replaces the glow it owns whenever the icon changes, so neither is among them.
   */
  const iconFxFrameNames = useMemo(() => {
    const partRoles = isRobotIcon ? robotPartRoleMap : isSpiderIcon ? spiderPartRoleMap : null;
    const names = partRoles
      ? [
          ...Object.values(partRoles).flatMap((roles) => [
            roles.primary,
            roles.secondary,
            roles.glow,
          ]),
          roleMap.extra,
        ]
      : [roleMap.primary, ...layerRoles.map((role) => roleMap[role])];
    const used = [...new Set(names.filter((name): name is string => Boolean(name?.trim())))];
    const iconOf = (name: string): string | undefined =>
      parseRobotPartFrame(name)?.robotStem ??
      parseSpiderPartFrame(name)?.spiderStem ??
      parseIconFrameStem(name)?.toLowerCase();
    return used.filter(
      (name) =>
        (name === used[0] || iconOf(name) === iconOf(used[0])) &&
        !isGlowMakerOwnedFrame(name, glowGenJobs, generatedGlowFrames),
    );
  }, [
    generatedGlowFrames,
    glowGenJobs,
    isRobotIcon,
    isSpiderIcon,
    layerRoles,
    robotPartRoleMap,
    roleMap,
    spiderPartRoleMap,
  ]);

  const iconFxIcon = useMemo((): IconFxIcon | null => {
    const sprites = iconFxFrameNames.flatMap((name) => {
      const canvas = spriteCanvas(name);
      return canvas ? [{ name, pngDataUrl: canvasToPngDataUrl(canvas) }] : [];
    });
    return sprites.length > 0 ? { sprites } : null;
  }, [iconFxFrameNames, spriteCanvas]);

  const {
    isDrawing: isDrawingIconFx,
    problem: iconFxProblem,
    isCurrent: isIconFxCurrent,
  } = useIconFxDrawing({
    icon: iconFxStyle ? iconFxIcon : null,
    options: iconFxOptions,
    // Every edit, undo and redo makes a new list. The changes of one drag share it.
    step: editHistory.past,
    onDrawingChange: setIconFxDrawing,
  });

  const whenIconSettled = useWhenSettled(isIconFxCurrent && isGlowCurrent);
  latestIconRef.current = {
    whenSettled: whenIconSettled,
    collect: collectSheetWrite,
    icon: iconFxIcon,
    style: iconFxStyle,
    drawing: iconFxStyle && isIconFxCurrent ? iconFxDrawing : null,
    problem: iconFxStyle ? iconFxProblem : null,
  };

  const iconFxHasSpriteType = hasMassFxSpriteType(iconFxOptions);
  const iconFxHasEffect = massFxStyleDoesSomething(iconFxOptions.style);
  const iconFxNotice = ((): IconFxNotice => {
    if (!iconFxIcon) {
      return { kind: "noIcon" };
    }
    if (!iconFxHasSpriteType) {
      return { kind: "noSpriteType" };
    }
    if (!iconFxHasEffect) {
      return { kind: "noEffect" };
    }
    if (!iconFxStyle) {
      return { kind: "off" };
    }
    if (iconFxProblem) {
      return iconFxProblem.kind === "failed"
        ? { kind: "error", detail: iconFxProblem.detail }
        : { kind: "appOnly" };
    }
    if (isDrawingIconFx || !iconFxDrawing) {
      return { kind: "drawing" };
    }
    if (Object.keys(iconFxDrawing.frames).length === 0) {
      return { kind: "noSprites" };
    }
    return { kind: dirty ? "unsaved" : "saved" };
  })();

  const iconFxControls = (
    <IconFxControls
      history={{ past: editHistory.past, present: iconFx.options, future: editHistory.future }}
      onHistory={onIconFxHistory}
      hasCapsule={isBirdOrUfoIcon}
    />
  );
  const iconFxStatus = (
    <IconFxStatus
      notice={iconFxNotice}
      pixelArtBlock={
        (iconFxNotice.kind === "unsaved" || iconFxNotice.kind === "saved") && iconFxDrawing?.pixelArt
          ? iconFxDrawing.block
          : null
      }
      hasGeneratedGlow={
        iconFxOptions.spriteTypes.glow && (generatedGlowFrames.length > 0 || isGeneratingGlow)
      }
      on={iconFxStyle !== null}
      canSwitch={iconFxIcon !== null && iconFxHasSpriteType && iconFxHasEffect}
      onSwitch={switchIconFx}
      onHistory={onIconFxHistory}
    />
  );

  const downloadCurrentIconPng = useCallback(async () => {
    // The picture is taken from the stage, which gets the effects of the last change a bit later.
    await whenIconSettled();
    const effects = latestIconRef.current?.problem;
    if (effects?.kind === "failed") {
      setToolbarError(t("errors:iconEditor.exportPngFailed"));
      setToolbarErrorDetail(effects.detail);
      return;
    }
    if (layers.length === 0) {
      setToolbarError(t("errors:iconEditor.noVisibleLayers"));
      setToolbarErrorDetail(t("errors:iconEditor.noVisibleLayersDetail"));
      return;
    }
    const stageElement = stageElementRef.current;
    if (!stageElement) {
      setToolbarError(t("errors:iconEditor.stageUnavailable"));
      setToolbarErrorDetail(t("errors:iconEditor.stageUnavailableDetail"));
      return;
    }
    const stageRect = stageElement.getBoundingClientRect();
    const layerElements = Array.from(stageElement.querySelectorAll(".tm-icon-editor-layer")) as HTMLElement[];
    const visibleLayerRects = layerElements
      .filter((element) => element.offsetParent !== null)
      .map((element) => element.getBoundingClientRect());
    if (visibleLayerRects.length === 0) {
      setToolbarError(t("errors:iconEditor.noRenderedLayers"));
      setToolbarErrorDetail(t("errors:iconEditor.noRenderedLayersDetail"));
      return;
    }
    let minLeft = Number.POSITIVE_INFINITY;
    let minTop = Number.POSITIVE_INFINITY;
    let maxRight = Number.NEGATIVE_INFINITY;
    let maxBottom = Number.NEGATIVE_INFINITY;
    for (const rect of visibleLayerRects) {
      minLeft = Math.min(minLeft, rect.left);
      minTop = Math.min(minTop, rect.top);
      maxRight = Math.max(maxRight, rect.right);
      maxBottom = Math.max(maxBottom, rect.bottom);
    }
    const layerBoundsInStage = {
      x: minLeft - stageRect.left,
      y: minTop - stageRect.top,
      width: maxRight - minLeft,
      height: maxBottom - minTop,
    };

    try {
      // Large, and only this export needs it.
      const { default: html2canvas } = await import("html2canvas");
      const stageCanvas = await html2canvas(stageElement, {
        backgroundColor: null,
        scale: 1,
        logging: false,
        useCORS: true,
        onclone: (clonedDocument) => {
          const darkenCanvasPixels = (canvas: HTMLCanvasElement, factor: number): void => {
            const context = canvas.getContext("2d");
            if (!context) {
              return;
            }
            const width = Math.max(1, canvas.width);
            const height = Math.max(1, canvas.height);
            const imageData = context.getImageData(0, 0, width, height);
            const { data } = imageData;
            for (let i = 0; i < data.length; i += 4) {
              data[i] = Math.round(data[i] * factor);
              data[i + 1] = Math.round(data[i + 1] * factor);
              data[i + 2] = Math.round(data[i + 2] * factor);
            }
            context.putImageData(imageData, 0, 0);
          };

          const clonedStage = clonedDocument.querySelector(
            ".tm-icon-editor-stage.tm-icon-editor-stage--in-scrollport",
          ) as HTMLElement | null;
          if (clonedStage) {
            // Export should never include edit borders/selection outlines.
            clonedStage.classList.add("tm-icon-editor-stage--hide-layer-borders");
            // Allow capture of parts/glow that can extend past stage edges.
            clonedStage.style.overflow = "visible";
            clonedStage.style.border = "none";
            clonedStage.style.background = "transparent";
            const selectedLayers = clonedStage.querySelectorAll(".tm-icon-editor-layer-selected");
            selectedLayers.forEach((layer) => layer.classList.remove("tm-icon-editor-layer-selected"));

            // html2canvas can miss CSS filter brightness on these echo wrappers.
            // Bake dimming into opacity in the cloned export tree.
            const robotEchoWraps = clonedStage.querySelectorAll(
              ".tm-icon-editor-robot-part-wrap.tm-icon-editor-robot-part-wrap-echo:not(.tm-icon-editor-robot-part-wrap-echo--glow)",
            );
            robotEchoWraps.forEach((element) => {
              if (element instanceof HTMLElement) {
                // Keep back-copy visuals opaque; dim by mutating canvas pixels.
                element.style.opacity = "1";
                element.querySelectorAll("canvas").forEach((node) => {
                  if (node instanceof HTMLCanvasElement) {
                    darkenCanvasPixels(node, 0.67);
                  }
                });
                const className = element.className;
                if (className.includes("tm-icon-editor-robot-part-echo--04")) {
                  element.style.zIndex = "120";
                } else if (className.includes("tm-icon-editor-robot-part-echo--02")) {
                  element.style.zIndex = "110";
                } else if (className.includes("tm-icon-editor-robot-part-echo--03")) {
                  // Leg duplicate should always render beneath duplicate body + foot.
                  element.style.zIndex = "100";
                }
              }
            });
            const spiderEchoWraps = clonedStage.querySelectorAll(
              ".tm-icon-editor-spider-part-wrap.tm-icon-editor-spider-part-wrap-echo:not(.tm-icon-editor-spider-part-wrap-echo--glow)",
            );
            spiderEchoWraps.forEach((element) => {
              if (element instanceof HTMLElement) {
                // Spider duplicate/back legs should be dimmed, not translucent.
                element.style.opacity = "1";
                element.querySelectorAll("canvas").forEach((node) => {
                  if (node instanceof HTMLCanvasElement) {
                    darkenCanvasPixels(node, 0.5);
                  }
                });
              }
            });
          }
        },
        ignoreElements: (element) => {
          if (!(element instanceof HTMLElement)) {
            return false;
          }
          return (
            element.classList.contains("tm-icon-editor-background-stack") ||
            element.classList.contains("tm-icon-editor-floor-divider") ||
            element.classList.contains("tm-icon-editor-bg-layer-wrap") ||
            element.classList.contains("tm-icon-editor-bg-image") ||
            element.classList.contains("tm-icon-editor-bg-tile-layer")
          );
        },
      });
      const layerCropped = cropCanvasByRect(stageCanvas, layerBoundsInStage);
      const trim = trimTransparentEdgesFromCanvas(layerCropped);
      const tightlyCropped = cropCanvasByTrimInsets(layerCropped, trim);
      const pngDataUrl = tightlyCropped.toDataURL("image/png");

      const stem = renameValue.trim() || sheetInfo?.plistPath.split(/[/\\]/).pop()?.replace(/\.plist$/i, "") || "icon";
      const defaultFileName = `${stem}-icon.png`;
      if (isTauriRuntime()) {
        const picked = await pickUserSaveFile({
          title: t("dialogs.saveIconPng"),
          defaultName: defaultFileName,
          extensions: ["png"],
          filterName: "PNG",
        });
        if (picked) {
          await invoke("icon_editor_save_png_data_url", {
            outputPath: picked.path,
            pngDataUrl,
          });
          if (picked.needsCommit) {
            await finalizeUserSave(picked.path);
          }
        }
      } else {
        const link = document.createElement("a");
        link.href = pngDataUrl;
        link.download = defaultFileName;
        link.click();
      }
    } catch (error) {
      const parsed = toIconEditorErrorInfo(
        error,
        t("errors:iconEditor.exportPngFailed"),
      );
      setToolbarError(parsed.message);
      setToolbarErrorDetail(parsed.detail);
    }
  }, [
    layers,
    renameValue,
    sheetInfo,
    whenIconSettled,
  ]);

  const onLayerPointerDown = (role: IconLayerRole, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    setInspectorRole(role);
    if (role === "glow" && hideGlow) {
      return;
    }
    const layerFrameName = event.currentTarget.dataset.frameName ?? "";
    const layerPartId = event.currentTarget.dataset.partId as RobotPartId | undefined;
    if (layerFrameName) {
      setInspectorFrameOverride(layerFrameName);
    }
    if (layerPartId) {
      if (isRobotIcon) {
        setSelectedRobotPartId(layerPartId);
      }
      if (isSpiderIcon) {
        setSelectedSpiderPartId(layerPartId);
      }
    }
    const frameName = roleMap[role];
    const dragFrameName = layerFrameName || frameName;
    if (!dragFrameName) {
      return;
    }
    if (isGlowMakerOwnedFrame(dragFrameName, glowGenJobs, generatedGlowFrames)) {
      return;
    }
    if (mobileShell) {
      return;
    }
    const startOffset = getEffectiveOffset(dragFrameName);
    const historyStartSnapshot = buildEditSnapshot(
      offsetEditsRef.current,
      roleMapExtraRef.current,
      pendingTextureEditsRef.current,
    );
    setDragState({
      role,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startOffset,
      historyStartSnapshot,
    });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onLayerPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragState || event.pointerId !== dragState.pointerId) {
      return;
    }
    const frameName = (event.currentTarget.dataset.frameName ?? "") || roleMap[dragState.role];
    if (!frameName) {
      return;
    }
    const viewScale = VIEW_PIXEL_SCALE * zoom;
    const dx = (event.clientX - dragState.startClientX) / viewScale;
    const dy = (event.clientY - dragState.startClientY) / viewScale;
    const offsetScale = OFFSET_SCALE * contentScale;
    const offsetX = quantizeOffset(dragState.startOffset.x + dx / offsetScale);
    const offsetY = quantizeOffset(dragState.startOffset.y - dy / offsetScale);
    setOffsetEdits((previous) => ({
      ...previous,
      [frameName]: { x: offsetX, y: offsetY },
    }));
  };

  const onLayerPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragState && event.pointerId === dragState.pointerId) {
      const frameName =
        (event.currentTarget.dataset.frameName ?? "") || roleMap[dragState.role];
      if (frameName) {
        const nextSnapshot = buildEditSnapshot(
          offsetEditsRef.current,
          roleMapExtraRef.current,
          pendingTextureEditsRef.current,
        );
        if (!iconEditorSpriteEditsEqual(nextSnapshot, dragState.historyStartSnapshot)) {
          commitEditSnapshot(nextSnapshot);
        }
      }
      setDragState(null);
    }
  };

  const onStageScrollPortScroll = () => {
    if (mobileShell) {
      clampScrollPortScroll();
      return;
    }
    focusStageAnchorInScrollPort();
  };

  const onZoomWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey) {
      if (!mobileShell) {
        event.preventDefault();
      }
      return;
    }
    event.preventDefault();
    const delta = event.deltaY < 0 ? 0.1 : -0.1;
    setZoom((value) => clampZoom(value + delta));
  };

  const onScrollPortPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!mobileShell || event.button !== 1) {
      return;
    }
    const element = stageScrollPortRef.current;
    if (!element) {
      return;
    }
    event.preventDefault();
    setIsMiddlePanning(true);
    scrollPanRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startScrollLeft: element.scrollLeft,
      startScrollTop: element.scrollTop,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onScrollPortPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = scrollPanRef.current;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    const element = stageScrollPortRef.current;
    if (!element) {
      return;
    }
    element.scrollLeft = drag.startScrollLeft - (event.clientX - drag.startClientX);
    element.scrollTop = drag.startScrollTop - (event.clientY - drag.startClientY);
    clampScrollPortScroll();
  };

  const endScrollPortPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = scrollPanRef.current;
    if (!drag || event.pointerId !== drag.pointerId) {
      return;
    }
    scrollPanRef.current = null;
    setIsMiddlePanning(false);
    clampScrollPortScroll();
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore if capture already released
    }
  };

  const commitRoleMapExtra = useCallback(
    (nextExtra: string) => {
      commitEditSnapshot(
        buildEditSnapshot(offsetEditsRef.current, nextExtra, pendingTextureEditsRef.current),
      );
    },
    [buildEditSnapshot, commitEditSnapshot],
  );

  const roleControls = roleOrder.map((role) => {
    const roleValue = isRobotIcon
      ? role === "extra" && selectedRobotPartId === "01"
        ? roleMap.extra
        : robotPartRoleMap[selectedRobotPartId][role] ?? ""
      : isSpiderIcon
        ? role === "extra" && selectedSpiderPartId === "01"
          ? roleMap.extra
          : spiderPartRoleMap[selectedSpiderPartId][role] ?? ""
        : roleMap[role];

    const previewCanvas = roleValue ? stageSprites.canvases[roleValue] ?? null : null;
    const previewTint =
      role === "primary" || role === "secondary" || role === "glow"
        ? tintByTarget[role]
        : null;

    return (
      <div
        className={`tm-icon-editor-role-card tm-icon-editor-role-card-${role}${
          inspectorRole === role ? " tm-icon-editor-role-card-active" : ""
        }`}
        key={role}
        onClick={(event) => {
          const target = event.target as HTMLElement;
          if (target.closest("button")) {
            return;
          }
          setInspectorRole(role);
          setInspectorFrameOverride(null);
        }}
      >
        <div className="tm-icon-editor-role-card-head">
          <span className="tm-icon-editor-role-chip">{t(`roles.${role}`)}</span>
        </div>
        <div className="tm-icon-editor-role-actions">
          <div
            className={`tm-icon-editor-role-preview${previewCanvas ? "" : " is-empty"}`}
            aria-hidden={!previewCanvas}
          >
            {previewCanvas ? (
              <LayerCanvas sourceCanvas={previewCanvas} tint={previewTint} contentScale={contentScale} />
            ) : (
              <span className="tm-icon-editor-role-preview-empty">{t("frames.none")}</span>
            )}
          </div>
          <button
            type="button"
            className="tm-icon-editor-import-icon-btn"
            aria-label={t("frames.importAria", { role: t(`roles.${role}`) })}
            title={t("frames.importAria", { role: t(`roles.${role}`) })}
            onClick={() => importFrame(role)}
            disabled={isBusy}
          >
            <Upload size={14} strokeWidth={2} aria-hidden />
          </button>
        </div>
        {role === "extra" &&
        (!(isRobotIcon || isSpiderIcon) ||
          (isRobotIcon && selectedRobotPartId === "01") ||
          (isSpiderIcon && selectedSpiderPartId === "01")) ? (
          <div className="tm-icon-editor-role-extra-actions">
            <button
              type="button"
              className="tm-primary-btn tm-icon-editor-remove-extra-btn"
              title={t("frames.clearExtraTooltip")}
              disabled={!roleMap.extra.trim() || isBusy}
              onClick={() => {
                commitRoleMapExtra("");
                setInspectorFrameOverride(null);
                setInspectorRole((current) => (current === "extra" ? "primary" : current));
              }}
            >
              <Trash2 size={14} />
              {t("common:remove")}
            </button>
          </div>
        ) : null}
      </div>
    );
  });

  // Android one-screen fit (mock `.ie-fit`): context strip (frame chips + Primary /
  // Secondary / Glow swatches) and the labeled 48px toolbar under the stage.
  const mobileContextStrip = (
    <div className="tm-ie-context">
      <div className="tm-ie-framestrip" role="group" aria-label={t("plist.roleTabsAria")}>
        {roleOrder.map((role) => (
          <button
            key={role}
            type="button"
            aria-pressed={inspectorRole === role}
            className={inspectorRole === role ? "is-on" : undefined}
            onClick={() => {
              setInspectorRole(role);
              setInspectorFrameOverride(null);
            }}
          >
            {t(`roles.${role}`)}
          </button>
        ))}
      </div>
      <div className="tm-ie-swatchstrip" role="group" aria-label={t("viewport.colorsTargetsAria")}>
        {TINT_TARGETS.map((target) => (
          <button
            key={target}
            type="button"
            className="tm-ie-sw-item"
            onClick={() => {
              setActiveTintTarget(target);
              setInspectorRole(target);
              openMobileSurface("colors");
            }}
          >
            <span className="tm-ie-sw" style={{ background: tintByTarget[target] }} aria-hidden />
            <span className="tm-ie-lab">{t(`roles.${target}`)}</span>
          </button>
        ))}
      </div>
    </div>
  );

  const mobileDock = (
    <nav className="tm-ie-dock" aria-label={t("viewport.surfacesAria")}>
      <button
        type="button"
        className={mobileFramesOpen ? "is-on" : undefined}
        aria-expanded={mobileFramesOpen}
        onClick={() => toggleMobileSurface("frames")}
      >
        <Copy size={22} strokeWidth={1.7} aria-hidden />
        <span className="tm-ie-lab">{t("viewport.framesTab")}</span>
      </button>
      <button
        type="button"
        className={mobileInspectorOpen && inspectorRole !== "glow" ? "is-on" : undefined}
        aria-expanded={mobileInspectorOpen}
        onClick={() => toggleMobileSurface("inspector")}
      >
        <AlignJustify size={22} strokeWidth={1.7} aria-hidden />
        <span className="tm-ie-lab">{t("viewport.inspectorTab")}</span>
      </button>
      <button
        type="button"
        className={mobileColorsOpen ? "is-on" : undefined}
        aria-expanded={mobileColorsOpen}
        onClick={() => toggleMobileSurface("colors")}
      >
        <Palette size={22} strokeWidth={1.7} aria-hidden />
        <span className="tm-ie-lab">{t("viewport.colorsTab")}</span>
      </button>
      <button
        type="button"
        className={mobileIconFxOpen ? "is-on" : undefined}
        aria-expanded={mobileIconFxOpen}
        onClick={() => toggleMobileSurface("iconFx")}
      >
        <WandSparkles size={22} strokeWidth={1.7} aria-hidden />
        <span className="tm-ie-lab">{t("viewport.iconFxTab")}</span>
      </button>
      <button
        type="button"
        className={mobileInspectorOpen && inspectorRole === "glow" ? "is-on" : undefined}
        onClick={() => {
          setInspectorRole("glow");
          setInspectorFrameOverride(null);
          openMobileSurface("inspector");
        }}
      >
        <Sun size={22} strokeWidth={1.7} aria-hidden />
        <span className="tm-ie-lab">{t("roles.glow")}</span>
      </button>
      <button
        type="button"
        className={mobileExportOpen ? "is-on" : undefined}
        aria-expanded={mobileExportOpen}
        aria-haspopup="dialog"
        onClick={() => toggleMobileSurface("export")}
      >
        <FileOutput size={22} strokeWidth={1.7} aria-hidden />
        <span className="tm-ie-lab">{t("viewport.exportTab")}</span>
      </button>
    </nav>
  );

  const colorControls = (
    <IconEditorColorControls
      tints={tintByTarget}
      target={activeTintTarget}
      onTarget={(target) => {
        setActiveTintTarget(target);
        setInspectorRole(target);
      }}
      onTint={(target, color) => setTintByTarget((previous) => ({ ...previous, [target]: color }))}
    />
  );

  // PC: zoom + preview toggles float on the canvas (mock .preview-tools). Android uses the zoom HUD; Hide glow and Hide border are rows in the Export sheet.
  const canvasTools = (
    <div className="tm-icon-editor-canvas-tools">
      <div className="tm-icon-editor-toolbar-group">
        <div className="tm-icon-editor-zoom-row">
          <IconEditorToolbarTip label={t("toolbar.zoomOut")}>
            <button
              type="button"
              className="tm-icon-editor-toolbar-btn tm-icon-editor-toolbar-btn--icon-only"
              aria-label={t("toolbar.zoomOut")}
              onClick={() => setZoom((value) => clampZoom(value - 0.1))}
            >
              <ZoomOut size={15} aria-hidden />
            </button>
          </IconEditorToolbarTip>
          <span className="chip">{Math.round(zoom * 100)}%</span>
          <IconEditorToolbarTip label={t("toolbar.zoomIn")}>
            <button
              type="button"
              className="tm-icon-editor-toolbar-btn tm-icon-editor-toolbar-btn--icon-only"
              aria-label={t("toolbar.zoomIn")}
              onClick={() => setZoom((value) => clampZoom(value + 0.1))}
            >
              <ZoomIn size={15} aria-hidden />
            </button>
          </IconEditorToolbarTip>
          <IconEditorToolbarTip
            label={t("toolbar.resetZoomTooltip", {
              percent: Math.round(autoResolutionZoom * 100),
            })}
          >
            <button
              type="button"
              className="tm-icon-editor-toolbar-btn tm-icon-editor-toolbar-btn--icon-only"
              aria-label={t("toolbar.resetZoom")}
              onClick={resetZoomAndAlignment}
            >
              <RotateCcw size={15} aria-hidden />
            </button>
          </IconEditorToolbarTip>
        </div>
      </div>
      <div className="tm-icon-editor-toolbar-group">
        <IconEditorToolbarTip label={t("toolbar.hideGlowTooltip")}>
          <label className="checkbox tm-icon-editor-hide-glow tm-icon-editor-viewport-hud-hide-glow">
            <input
              type="checkbox"
              checked={hideGlow}
              onChange={(event) => setHideGlow(event.target.checked)}
            />
            {t("toolbar.hideGlow")}
          </label>
        </IconEditorToolbarTip>
        <IconEditorToolbarTip label={t("toolbar.hideBorderTooltip")}>
          <label className="checkbox tm-icon-editor-hide-border tm-icon-editor-viewport-hud-hide-border">
            <input
              type="checkbox"
              checked={hideLayerBorders}
              onChange={(event) => setHideLayerBorders(event.target.checked)}
            />
            {t("toolbar.hideBorder")}
          </label>
        </IconEditorToolbarTip>
      </div>
    </div>
  );

  const saveToolbarButton = (
    <IconEditorToolbarTip
      label={saveTooltip}
      shortcut={canWriteSheet && !isBusy ? t("toolbar.saveShortcut") : undefined}
    >
      <button
        type="button"
        className={`tm-primary-btn tm-icon-editor-toolbar-btn tm-icon-editor-viewport-hud-save ${saveStatusClass}`}
        aria-label={
          canWriteSheet && !isBusy
            ? `${saveTooltip} (${t("toolbar.saveShortcut")})`
            : saveTooltip
        }
        onClick={() => saveOffsets().catch(() => {})}
        disabled={!canWriteSheet || isBusy}
      >
        <Save size={toolbarIconSize} aria-hidden />
        {isBusy ? t("saveStatus.saving") : saveStatusLabel}
      </button>
    </IconEditorToolbarTip>
  );

  const iconEditorTopBar = (
      <header className="tm-icon-editor-top-bar">
      <div className="tm-icon-editor-top-bar-track">
        <div className="tm-icon-editor-top-bar-primary">
          <div className="tm-icon-editor-top-bar-brand">
            <Palette size={18} strokeWidth={1.75} />
            <span>{t("navigation:tools.iconEditor.label")}</span>
          </div>
          <div className="tm-icon-editor-toolbar-divider" aria-hidden />
          <div className="tm-icon-editor-toolbar-group tm-icon-editor-toolbar-group--file">
            <IconEditorToolbarTip label={t("toolbar.reloadTooltip")}>
              <button
                className={`tm-icon-editor-toolbar-btn${
                  ""
                }`}
                type="button"
                aria-label={t("toolbar.reloadAria")}
                onClick={() => reloadSheet().catch(() => {})}
                disabled={!sheetInfo || isBusy}
              >
                <RefreshCw size={toolbarIconSize} aria-hidden />
                {t("toolbar.reloadAria")}
              </button>
            </IconEditorToolbarTip>
            <IconEditorToolbarTip label={t("toolbar.openTooltip")}>
              <button
                className={`tm-icon-editor-toolbar-btn${
                  ""
                }`}
                type="button"
                aria-label={t("toolbar.openAria")}
                onClick={() => void openSheet()}
                disabled={isBusy}
              >
                <FolderOpen size={toolbarIconSize} aria-hidden />
                {t("toolbar.openAria")}
              </button>
            </IconEditorToolbarTip>
            <div className="tm-icon-editor-rename">
              <label>
                <div className="tm-folder-input">
                  <input
                    value={renameValue}
                    onChange={(event) => setRenameValue(event.target.value)}
                    placeholder="icons-hd"
                  />
                  {!mobileShell ? saveToolbarButton : null}
                  <IconEditorToolbarTip label={t("toolbar.renameTooltip")}>
                    <button
                      type="button"
                      className="tm-icon-editor-toolbar-btn"
                      aria-label={t("toolbar.renameAria")}
                      onClick={() => renameSheet().catch(() => {})}
                      disabled={!sheetInfo || isBusy}
                    >
                      <PencilLine size={14} aria-hidden />
                      {t("common:rename")}
                    </button>
                  </IconEditorToolbarTip>
                  <IconEditorToolbarTip label={t("toolbar.saveCopyTooltip")}>
                    <button
                      type="button"
                      className="tm-icon-editor-toolbar-btn"
                      aria-label={t("toolbar.saveCopyAria")}
                      onClick={() => saveCopy().catch(() => {})}
                      disabled={!canSaveCopy || isBusy}
                    >
                      <Copy size={14} aria-hidden />
                      {t("common:saveCopy")}
                    </button>
                  </IconEditorToolbarTip>
                </div>
              </label>
            </div>
            <IconEditorToolbarTip label={t("toolbar.downloadTooltip")}>
              <button
                className={`tm-icon-editor-toolbar-btn${
                  ""
                }`}
                type="button"
                aria-label={t("toolbar.downloadAria")}
                onClick={() => downloadCurrentIconPng().catch(() => {})}
                disabled={isBusy}
              >
                <Download size={toolbarIconSize} aria-hidden />
                {t("toolbar.download")}
              </button>
            </IconEditorToolbarTip>
          </div>
        </div>
        <div
          className="tm-icon-editor-toolbar-divider tm-icon-editor-toolbar-divider--row-break"
          aria-hidden
        />
        <div className="tm-icon-editor-top-bar-secondary">
          <div className="tm-icon-editor-toolbar-group">
            <IconEditorToolbarTip
              label={t("toolbar.undoTooltip")}
              shortcut={t("toolbar.undoShortcut")}
            >
              <button
                type="button"
                className={`tm-icon-editor-toolbar-btn${
                  ""
                }`}
                aria-label={`${t("toolbar.undo")} (${t("toolbar.undoShortcut")})`}
                onClick={undoEdits}
                disabled={isBusy || !canUndoEdits}
              >
                <Undo2 size={toolbarIconSize} aria-hidden />
                {t("toolbar.undo")}
              </button>
            </IconEditorToolbarTip>
            <IconEditorToolbarTip
              label={t("toolbar.redoTooltip")}
              shortcut={t("toolbar.redoShortcut")}
            >
              <button
                type="button"
                className={`tm-icon-editor-toolbar-btn${
                  ""
                }`}
                aria-label={`${t("toolbar.redo")} (${t("toolbar.redoShortcut")})`}
                onClick={redoEdits}
                disabled={isBusy || !canRedoEdits}
              >
                <Redo2 size={toolbarIconSize} aria-hidden />
                {t("toolbar.redo")}
              </button>
            </IconEditorToolbarTip>
          </div>
          {mobileShell ? (
            <>
              <div className="tm-icon-editor-toolbar-divider" aria-hidden />
              <div className="tm-icon-editor-toolbar-group">{saveToolbarButton}</div>
              <label className="checkbox tm-icon-editor-sheet-check">
                <input
                  type="checkbox"
                  checked={hideGlow}
                  onChange={(event) => setHideGlow(event.target.checked)}
                />
                {t("toolbar.hideGlow")}
              </label>
              <label className="checkbox tm-icon-editor-sheet-check">
                <input
                  type="checkbox"
                  checked={hideLayerBorders}
                  onChange={(event) => setHideLayerBorders(event.target.checked)}
                />
                {t("toolbar.hideBorder")}
              </label>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );

  const toolbarErrorNotice = toolbarError ? (
    <p className="error">
      <Search size={14} />
      <button
        type="button"
        className="tm-icon-editor-error-link"
        onClick={() => setIsErrorDetailOpen(true)}
        title={t("dialogs.openErrorDetails")}
      >
        {toolbarError}
      </button>
    </p>
  ) : null;

  const blockingDialogs = (
    <>
      {renameConflict ? (
        <div
          className="tm-icon-editor-confirm-dialog-backdrop"
          onClick={() => setRenameConflict(null)}
          role="presentation"
        >
          <div
            className="tm-icon-editor-confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t("dialogs.renameConflictAria")}
            onClick={(event) => event.stopPropagation()}
          >
            <h3>{t("dialogs.nameAlreadyInUse")}</h3>
            <p>
              {t("dialogs.renameConflictDescription", {
                targetName: renameConflict.targetStem,
                currentName: currentSheetStem,
              })}
            </p>
            <div className="tm-icon-editor-confirm-dialog-actions">
              <button type="button" onClick={() => setRenameConflict(null)} disabled={isBusy}>
                {t("common:cancel")}
              </button>
              <button
                type="button"
                className="tm-icon-editor-confirm-dialog-primary"
                onClick={() => swapRenameSheet().catch(() => {})}
                disabled={isBusy}
              >
                {t("dialogs.swapNames")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {isErrorDetailOpen && toolbarErrorDetail ? (
        <div
          className="tm-icon-editor-error-dialog-backdrop"
          onClick={() => setIsErrorDetailOpen(false)}
          role="presentation"
        >
          <div
            className="tm-icon-editor-error-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t("dialogs.errorDetailsAria")}
            onClick={(event) => event.stopPropagation()}
          >
            <h3>{t("dialogs.errorDetailsTitle")}</h3>
            <pre>{toolbarErrorDetail}</pre>
            <div className="tm-icon-editor-error-dialog-actions">
              <button type="button" onClick={() => setIsErrorDetailOpen(false)}>
                {t("common:close")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );

  // Both shells: Android stacks them above the sheets, PC above the dock.
  const portaledBlockingDialogs = <OverlayPortal>{blockingDialogs}</OverlayPortal>;

  return (
    <div
      className={`tm-icon-editor${mobileShell ? " tm-icon-editor--mobile" : ""}`}
      data-frames-open={mobileShell && mobileFramesOpen ? "true" : undefined}
      data-inspector-open={mobileShell && mobileInspectorOpen ? "true" : undefined}
      data-colors-open={mobileShell && mobileColorsOpen ? "true" : undefined}
    >
      {mobileShell ? (
        <>
          <p className="tm-m-status-line" role="status">
            <i className="tm-m-status-dot" aria-hidden="true" />
            <span>
              {[sheetInfo ? basenameForDisplay(sheetInfo.plistPath) : "", t(`roles.${inspectorRole}`), saveStatusLabel]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </p>
          <MobileSheet
            open={mobileExportOpen}
            onClose={closeMobileSurface}
            kicker={t("navigation:tools.iconEditor.label")}
            title={t("viewport.exportSheetTitle")}
            className="tm-acc-cyan tm-icon-editor-sheet tm-icon-editor-export-sheet"
          >
            {toolbarErrorNotice}
            {iconEditorTopBar}
          </MobileSheet>
        </>
      ) : (
        iconEditorTopBar
      )}
      {mobileExportOpen ? null : toolbarErrorNotice}
      {portaledBlockingDialogs}
      <div className="tm-icon-editor-body">
        <div className="tm-icon-editor-viewport">
          <div className="tm-icon-editor-viewport-main">
            <div className="tm-icon-editor-stage-shell">
              {mobileShell ? (
                <div
                  className="tm-icon-editor-zoom-hud"
                  aria-label={t("viewport.zoomHudAria")}
                >
                  <GlassFrost />
                  <span className="tm-icon-editor-zoom-hud-value">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    className="tm-icon-editor-zoom-hud-reset"
                    aria-label={t("toolbar.resetZoom")}
                    title={t("toolbar.resetZoomTooltip", {
                      percent: Math.round(autoResolutionZoom * 100),
                    })}
                    onClick={resetZoomAndAlignment}
                  >
                    <RotateCcw size={16} aria-hidden />
                  </button>
                </div>
              ) : null}
              {mobileShell && effectiveInspectorFrameName && !glowOffsetLocked ? (
                <div
                  className="tm-icon-editor-offset-dpad"
                  role="group"
                  aria-label={t("viewport.offsetDpadAria")}
                >
                  <button
                    type="button"
                    className="tm-icon-editor-offset-dpad-btn tm-icon-editor-offset-dpad-up"
                    aria-label={t("plist.increaseOffsetByOne", { axis: "Y" })}
                    disabled={isBusy}
                    onClick={() =>
                      bumpSpriteOffset(
                        effectiveInspectorFrameName,
                        "y",
                        1,
                        OFFSET_BUMP_COARSE,
                      )
                    }
                  >
                    <GlassFrost />
                    <span className="tm-icon-editor-offset-dpad-btn-content">
                      <ChevronUp size={16} strokeWidth={2.25} aria-hidden />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="tm-icon-editor-offset-dpad-btn tm-icon-editor-offset-dpad-left"
                    aria-label={t("plist.decreaseOffsetByOne", { axis: "X" })}
                    disabled={isBusy}
                    onClick={() =>
                      bumpSpriteOffset(
                        effectiveInspectorFrameName,
                        "x",
                        -1,
                        OFFSET_BUMP_COARSE,
                      )
                    }
                  >
                    <GlassFrost />
                    <span className="tm-icon-editor-offset-dpad-btn-content">
                      <ChevronLeft size={16} strokeWidth={2.25} aria-hidden />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="tm-icon-editor-offset-dpad-btn tm-icon-editor-offset-dpad-right"
                    aria-label={t("plist.increaseOffsetByOne", { axis: "X" })}
                    disabled={isBusy}
                    onClick={() =>
                      bumpSpriteOffset(
                        effectiveInspectorFrameName,
                        "x",
                        1,
                        OFFSET_BUMP_COARSE,
                      )
                    }
                  >
                    <GlassFrost />
                    <span className="tm-icon-editor-offset-dpad-btn-content">
                      <ChevronRight size={16} strokeWidth={2.25} aria-hidden />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="tm-icon-editor-offset-dpad-btn tm-icon-editor-offset-dpad-down"
                    aria-label={t("plist.decreaseOffsetByOne", { axis: "Y" })}
                    disabled={isBusy}
                    onClick={() =>
                      bumpSpriteOffset(
                        effectiveInspectorFrameName,
                        "y",
                        -1,
                        OFFSET_BUMP_COARSE,
                      )
                    }
                  >
                    <GlassFrost />
                    <span className="tm-icon-editor-offset-dpad-btn-content">
                      <ChevronDown size={16} strokeWidth={2.25} aria-hidden />
                    </span>
                  </button>
                </div>
              ) : null}
              {mobileShell ? null : canvasTools}
              <div
                ref={stageScrollPortRef}
                className={`tm-icon-editor-stage-scrollport${isMiddlePanning ? " tm-icon-editor-stage-scrollport--panning" : ""}`}
                onWheel={onZoomWheel}
                onScroll={onStageScrollPortScroll}
                onPointerDown={onScrollPortPointerDown}
                onPointerMove={onScrollPortPointerMove}
                onPointerUp={endScrollPortPan}
                onPointerCancel={endScrollPortPan}
                title={mobileShell ? t("viewport.mobilePanAndZoomHelp") : undefined}
              >
                <div
                  className="tm-icon-editor-stage-zoom-track"
                  style={{
                    width: `${zoomTrackLayoutWidth}px`,
                    minHeight: `${zoomTrackLayoutHeight}px`,
                  }}
                >
                  <div
                    ref={stageSlotRef}
                    className="tm-icon-editor-stage-scale-slot"
                    style={{
                      width: `${zoomTrackLayoutWidth}px`,
                      height: `${zoomTrackLayoutHeight}px`,
                    }}
                  >
                    <div
                      ref={stageElementRef}
                      className={`tm-icon-editor-stage tm-icon-editor-stage--in-scrollport${
                        hideLayerBorders ? " tm-icon-editor-stage--hide-layer-borders" : ""
                      }`}
                      style={{
                        position: "absolute",
                        left: `${stagePaintOffsetX}px`,
                        top: `${stagePaintOffsetY}px`,
                        width: `${stageRenderWidth}px`,
                        height: `${STAGE_BASE_HEIGHT}px`,
                        transform: `scale(${combinedViewScale})`,
                        transformOrigin: `${STAGE_ORIGIN_X}px ${stageOriginY}px`,
                      }}
                    >
                <div className="tm-icon-editor-background-stack">
                  {backgroundLayerEntries.map((layer) => {
                    const tintColor = layer.id === "gameFloor" ? "#0066ff" : "#287dff";
                    if (layer.mode !== "tile") {
                      const sliceCount = Math.max(1, Math.ceil(stageRenderWidth / STAGE_BASE_WIDTH));
                      return (
                        <div
                          key={layer.id}
                          className="tm-icon-editor-bg-layer-wrap tm-icon-editor-bg-layer-wrap--cover"
                          style={{ zIndex: layer.zIndex, opacity: layer.opacity ?? 1 }}
                        >
                          {Array.from({ length: sliceCount }).map((_, sliceIndex) => (
                            <div
                              key={`${layer.id}-${sliceIndex}`}
                              className="tm-icon-editor-bg-image tm-icon-editor-bg-slice-cover tm-icon-editor-bg-tinted"
                              style={{
                                left: `${sliceIndex * STAGE_BASE_WIDTH - (sliceIndex > 0 ? 1 : 0)}px`,
                                width: `${STAGE_BASE_WIDTH + (sliceIndex > 0 ? 1 : 0)}px`,
                                height: `${STAGE_BASE_HEIGHT}px`,
                                backgroundImage: `linear-gradient(${tintColor}, ${tintColor}), url("${layer.resolvedSrc}")`,
                                backgroundPosition: layer.objectPosition ?? "center center",
                              }}
                            />
                          ))}
                        </div>
                      );
                    }

                    const tileWidth = Math.max(1, layer.tileWidth ?? 256);
                    const tileHeight = Math.max(1, layer.tileHeight ?? 256);
                    const repeatX = Math.max(1, layer.repeatX ?? Math.ceil(stageRenderWidth / tileWidth));
                    const repeatY = Math.max(1, layer.repeatY ?? Math.ceil(STAGE_BASE_HEIGHT / tileHeight));
                    const baseY = (() => {
                      if (!layer.anchorBottom) {
                        return 0;
                      }
                      if (layer.id === "gameFloor") {
                        return STAGE_BASE_HEIGHT - repeatY * tileHeight * FLOOR_VISIBLE_FRACTION;
                      }
                      return STAGE_BASE_HEIGHT - repeatY * tileHeight;
                    })();

                    return (
                      <div
                        key={layer.id}
                        className="tm-icon-editor-bg-layer-wrap tm-icon-editor-bg-layer-wrap--tile"
                        style={{ zIndex: layer.zIndex, opacity: layer.opacity ?? 1 }}
                      >
                        {layer.id === "gameFloor" ? (
                          <div
                            className="tm-icon-editor-floor-divider"
                            style={{
                              top: `${baseY}px`,
                              width: `${stageRenderWidth}px`,
                            }}
                            aria-hidden
                          />
                        ) : null}
                        <div className="tm-icon-editor-bg-tile-layer">
                          {Array.from({ length: repeatY }).map((_, row) =>
                            Array.from({ length: repeatX }).map((__, col) => (
                              <div
                                key={`${layer.id}-${row}-${col}`}
                                className="tm-icon-editor-bg-image tm-icon-editor-bg-image-tile tm-icon-editor-bg-tinted"
                                style={{
                                  width: `${tileWidth}px`,
                                  height: `${tileHeight}px`,
                                  left: `${col * tileWidth}px`,
                                  top: `${baseY + row * tileHeight}px`,
                                  backgroundImage: `linear-gradient(${tintColor}, ${tintColor}), url("${layer.resolvedSrc}")`,
                                  backgroundPosition: "center center",
                                }}
                              />
                            )),
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {isRobotIcon ? (
                  <>
                    {!hideGlow ? (
                      <>
                        {ROBOT_PART_DRAW_ORDER.map((partId, glowStackIndex) => {
                          const glowLayer = stageLayers.find(
                            (l) => l.robotPartId === partId && l.role === "glow",
                          );
                          if (!glowLayer) {
                            return null;
                          }
                          const primaryLayer = stageLayers.find(
                            (l) => l.robotPartId === partId && l.role === "primary",
                          );
                          if (!primaryLayer) {
                            return null;
                          }
                          const primaryOffset = primaryLayer.offset;
                          const viewNudge = ROBOT_PART_VIEW_OFFSET[partId];
                          const baseX = STAGE_ORIGIN_X + stageOffset(primaryOffset.x, contentScale) + viewNudge.x;
                          const baseY = stageOriginY - stageOffset(primaryOffset.y, contentScale) + viewNudge.y;
                          const localDeltaX = stageOffset(glowLayer.offset.x - primaryOffset.x, contentScale);
                          const localDeltaY = -stageOffset(glowLayer.offset.y - primaryOffset.y, contentScale);
                          const displayCanvas = stageSprites.canvases[glowLayer.frameName];
                          const { width: displayW, height: displayH } = layerDisplaySize(
                            displayCanvas,
                            glowLayer.frame.spriteSize,
                            contentScale,
                          );
                          return (
                            <div
                              key={`robot-part-${partId}-glow-back`}
                              className={`tm-icon-editor-robot-part-wrap tm-icon-editor-robot-part-wrap--${partId}`}
                              style={{
                                left: `${baseX}px`,
                                top: `${baseY}px`,
                                zIndex: ROBOT_GLOW_BACK_Z_BASE + glowStackIndex,
                              }}
                            >
                              <div
                                className={`tm-icon-editor-layer tm-icon-editor-layer-glow ${
                                  inspectorRole === "glow" ? "tm-icon-editor-layer-selected" : ""
                                }${layerOffsetLockedClass(glowLayer.frameName)}`}
                                data-frame-name={glowLayer.frameName}
                                data-part-id={partId}
                                style={{
                                  left: `${localDeltaX}px`,
                                  top: `${localDeltaY}px`,
                                  width: `${displayW}px`,
                                  height: `${displayH}px`,
                                  zIndex: 0,
                                }}
                                onPointerDown={(event) => onLayerPointerDown("glow", event)}
                                onPointerMove={onLayerPointerMove}
                                onPointerUp={onLayerPointerUp}
                                onPointerCancel={onLayerPointerUp}
                              >
                                <LayerCanvas
                                  sourceCanvas={stageSprites.canvases[glowLayer.frameName] ?? null}
                                  tint={glowLayer.tint}
                                  contentScale={contentScale}
                                />
                              </div>
                            </div>
                          );
                        })}
                        {ROBOT_ECHO_PART_STACK.map((partId, echoGlowStackIndex) => {
                          const glowLayer = stageLayers.find(
                            (l) => l.robotPartId === partId && l.role === "glow",
                          );
                          if (!glowLayer) {
                            return null;
                          }
                          const primaryLayer = stageLayers.find(
                            (l) => l.robotPartId === partId && l.role === "primary",
                          );
                          if (!primaryLayer) {
                            return null;
                          }
                          const primaryOffset = primaryLayer.offset;
                          const { baseX, baseY } = computeRobotEchoWrapAnchor(
                            partId,
                            primaryOffset,
                            stageOriginY,
                            contentScale,
                          );
                          const localDeltaX = stageOffset(glowLayer.offset.x - primaryOffset.x, contentScale);
                          const localDeltaY = -stageOffset(glowLayer.offset.y - primaryOffset.y, contentScale);
                          const displayCanvas = stageSprites.canvases[glowLayer.frameName];
                          const { width: displayW, height: displayH } = layerDisplaySize(
                            displayCanvas,
                            glowLayer.frame.spriteSize,
                            contentScale,
                          );
                          return (
                            <div
                              key={`robot-part-${partId}-echo-glow`}
                              className={`tm-icon-editor-robot-part-wrap tm-icon-editor-robot-part-wrap-echo tm-icon-editor-robot-part-wrap-echo--glow tm-icon-editor-robot-part-echo--${partId}`}
                              style={{
                                left: `${baseX}px`,
                                top: `${baseY}px`,
                                zIndex: ROBOT_ECHO_GLOW_Z_BASE + echoGlowStackIndex,
                              }}
                              aria-hidden
                            >
                              <div
                                className="tm-icon-editor-layer tm-icon-editor-layer-glow"
                                data-frame-name=""
                                data-part-id=""
                                style={{
                                  left: `${localDeltaX}px`,
                                  top: `${localDeltaY}px`,
                                  width: `${displayW}px`,
                                  height: `${displayH}px`,
                                  zIndex: 0,
                                }}
                                aria-hidden
                              >
                                <LayerCanvas
                                  sourceCanvas={stageSprites.canvases[glowLayer.frameName] ?? null}
                                  tint={glowLayer.tint}
                                  contentScale={contentScale}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </>
                    ) : null}
                    {ROBOT_ECHO_PART_STACK.map((partId) => {
                      const partLayers = stageLayers.filter(
                        (l) => l.robotPartId === partId && l.role !== "glow",
                      );
                      if (partLayers.length === 0) {
                        return null;
                      }
                      const primaryLayer = partLayers.find((l) => l.role === "primary");
                      if (!primaryLayer) {
                        return null;
                      }
                      const primaryOffset = primaryLayer.offset;
                      const { baseX, baseY } = computeRobotEchoWrapAnchor(
                        partId,
                        primaryOffset,
                        stageOriginY,
                        contentScale,
                      );
                      const echoZ = ROBOT_ECHO_Z[partId] ?? 120;
                      return (
                        <div
                          key={`robot-part-${partId}-echo`}
                          className={`tm-icon-editor-robot-part-wrap tm-icon-editor-robot-part-wrap-echo tm-icon-editor-robot-part-echo--${partId}`}
                          style={{
                            left: `${baseX}px`,
                            top: `${baseY}px`,
                            zIndex: echoZ,
                          }}
                          aria-hidden
                        >
                          {partLayers.map((layer) => {
                            const roleZOffset =
                              layer.role === "extra"
                                ? 3
                                : layer.role === "primary"
                                  ? 2
                                  : layer.role === "secondary"
                                    ? 1
                                    : 0;
                            const localDeltaX = stageOffset(layer.offset.x - primaryOffset.x, contentScale);
                            const localDeltaY = -stageOffset(layer.offset.y - primaryOffset.y, contentScale);
                            const displayCanvas = stageSprites.canvases[layer.frameName];
                            const { width: displayW, height: displayH } = layerDisplaySize(
                              displayCanvas,
                              layer.frame.spriteSize,
                              contentScale,
                            );
                            return (
                              <div
                                key={`echo-${layer.role}-${layer.frameName}`}
                                className={`tm-icon-editor-layer tm-icon-editor-layer-${layer.role}`}
                                data-frame-name=""
                                data-part-id=""
                                style={{
                                  left: `${localDeltaX}px`,
                                  top: `${localDeltaY}px`,
                                  width: `${displayW}px`,
                                  height: `${displayH}px`,
                                  zIndex: roleZOffset,
                                }}
                                aria-hidden
                              >
                                <LayerCanvas
                                  sourceCanvas={stageSprites.canvases[layer.frameName] ?? null}
                                  tint={layer.tint}
                                  contentScale={contentScale}
                                />
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                    {ROBOT_PART_DRAW_ORDER.map((partId) => {
                      const partLayers = stageLayers.filter(
                        (l) => l.robotPartId === partId && l.role !== "glow",
                      );
                      if (partLayers.length === 0) {
                        return null;
                      }
                      const primaryLayer = partLayers.find((l) => l.role === "primary");
                      if (!primaryLayer) {
                        return null;
                      }
                      const primaryOffset = primaryLayer.offset;
                      const viewNudge = ROBOT_PART_VIEW_OFFSET[partId];
                      const baseX = STAGE_ORIGIN_X + stageOffset(primaryOffset.x, contentScale) + viewNudge.x;
                      const baseY = stageOriginY - stageOffset(primaryOffset.y, contentScale) + viewNudge.y;
                      const robotPartZBase = ROBOT_PART_Z_BASE[partId];
                      return (
                        <div
                          key={`robot-part-${partId}`}
                          className={`tm-icon-editor-robot-part-wrap tm-icon-editor-robot-part-wrap--${partId}`}
                          style={{
                            left: `${baseX}px`,
                            top: `${baseY}px`,
                            zIndex: robotPartZBase,
                          }}
                        >
                          {partLayers.map((layer) => {
                            const roleZOffset =
                              layer.role === "extra"
                                ? 3
                                : layer.role === "primary"
                                  ? 2
                                  : layer.role === "secondary"
                                    ? 1
                                    : 0;
                            const localDeltaX = stageOffset(layer.offset.x - primaryOffset.x, contentScale);
                            const localDeltaY = -stageOffset(layer.offset.y - primaryOffset.y, contentScale);
                            const displayCanvas = stageSprites.canvases[layer.frameName];
                            const { width: displayW, height: displayH } = layerDisplaySize(
                              displayCanvas,
                              layer.frame.spriteSize,
                              contentScale,
                            );
                            return (
                              <div
                                key={`${layer.role}-${layer.frameName}`}
                                className={`tm-icon-editor-layer tm-icon-editor-layer-${layer.role} ${
                                  inspectorRole === layer.role ? "tm-icon-editor-layer-selected" : ""
                                }`}
                                data-frame-name={layer.frameName}
                                data-part-id={partId}
                                style={{
                                  left: `${localDeltaX}px`,
                                  top: `${localDeltaY}px`,
                                  width: `${displayW}px`,
                                  height: `${displayH}px`,
                                  zIndex: roleZOffset,
                                }}
                                onPointerDown={(event) => onLayerPointerDown(layer.role, event)}
                                onPointerMove={onLayerPointerMove}
                                onPointerUp={onLayerPointerUp}
                                onPointerCancel={onLayerPointerUp}
                              >
                                <LayerCanvas
                                  sourceCanvas={stageSprites.canvases[layer.frameName] ?? null}
                                  tint={layer.tint}
                                  contentScale={contentScale}
                                />
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </>
                ) : isSpiderIcon ? (
                  <>
                    {!hideGlow ? (
                      <>
                        {SPIDER_PART_DRAW_ORDER.map((partId, glowStackIndex) => {
                          const glowLayer = stageLayers.find(
                            (l) => l.robotPartId === partId && l.role === "glow",
                          );
                          if (!glowLayer) {
                            return null;
                          }
                          const primaryLayer = stageLayers.find(
                            (l) => l.robotPartId === partId && l.role === "primary",
                          );
                          if (!primaryLayer) {
                            return null;
                          }
                          const primaryOffset = primaryLayer.offset;
                          const viewNudge = SPIDER_PART_VIEW_OFFSET[partId];
                          const baseX = STAGE_ORIGIN_X + stageOffset(primaryOffset.x, contentScale) + viewNudge.x;
                          const baseY = stageOriginY - stageOffset(primaryOffset.y, contentScale) + viewNudge.y;
                          const localDeltaX = stageOffset(glowLayer.offset.x - primaryOffset.x, contentScale);
                          const localDeltaY = -stageOffset(glowLayer.offset.y - primaryOffset.y, contentScale);
                          const displayCanvas = stageSprites.canvases[glowLayer.frameName];
                          const { width: displayW, height: displayH } = layerDisplaySize(
                            displayCanvas,
                            glowLayer.frame.spriteSize,
                            contentScale,
                          );
                          return (
                            <div
                              key={`spider-part-${partId}-glow-back`}
                              className={`tm-icon-editor-spider-part-wrap tm-icon-editor-spider-part-wrap--${partId}`}
                              style={{
                                left: `${baseX}px`,
                                top: `${baseY}px`,
                                zIndex: SPIDER_GLOW_BACK_Z_BASE + glowStackIndex,
                              }}
                            >
                              <div
                                className={`tm-icon-editor-layer tm-icon-editor-layer-glow ${
                                  inspectorRole === "glow" ? "tm-icon-editor-layer-selected" : ""
                                }${layerOffsetLockedClass(glowLayer.frameName)}`}
                                data-frame-name={glowLayer.frameName}
                                data-part-id={partId}
                                style={{
                                  left: `${localDeltaX}px`,
                                  top: `${localDeltaY}px`,
                                  width: `${displayW}px`,
                                  height: `${displayH}px`,
                                  zIndex: 0,
                                }}
                                onPointerDown={(event) => onLayerPointerDown("glow", event)}
                                onPointerMove={onLayerPointerMove}
                                onPointerUp={onLayerPointerUp}
                                onPointerCancel={onLayerPointerUp}
                              >
                                <LayerCanvas
                                  sourceCanvas={stageSprites.canvases[glowLayer.frameName] ?? null}
                                  tint={glowLayer.tint}
                                  contentScale={contentScale}
                                />
                              </div>
                            </div>
                          );
                        })}
                        {(["flipH", "copy"] as const).map((variant, echoGlowStackIndex) => {
                          const echoPartId = "02";
                          const glowLayer = stageLayers.find(
                            (l) => l.robotPartId === echoPartId && l.role === "glow",
                          );
                          const primaryLayer = stageLayers.find(
                            (l) => l.robotPartId === echoPartId && l.role === "primary",
                          );
                          if (!glowLayer || !primaryLayer) {
                            return null;
                          }
                          const primaryOffset = primaryLayer.offset;
                          const { baseX, baseY } = computeSpiderFrontLegEchoWrapAnchor(
                            variant,
                            primaryOffset,
                            stageOriginY,
                            contentScale,
                          );
                          const localDeltaX = stageOffset(glowLayer.offset.x - primaryOffset.x, contentScale);
                          const localDeltaY = -stageOffset(glowLayer.offset.y - primaryOffset.y, contentScale);
                          const displayCanvas = stageSprites.canvases[glowLayer.frameName];
                          const { width: displayW, height: displayH } = layerDisplaySize(
                            displayCanvas,
                            glowLayer.frame.spriteSize,
                            contentScale,
                          );
                          return (
                            <div
                              key={`spider-front-leg-echo-${variant}-glow`}
                              className={`tm-icon-editor-spider-part-wrap tm-icon-editor-spider-part-wrap-echo tm-icon-editor-spider-part-wrap-echo--glow tm-icon-editor-spider-front-leg-echo--${variant}`}
                              style={{
                                left: `${baseX}px`,
                                top: `${baseY}px`,
                                zIndex: SPIDER_FRONT_LEG_ECHO_GLOW_Z_BASE + echoGlowStackIndex,
                              }}
                              aria-hidden
                            >
                              <div
                                className="tm-icon-editor-layer tm-icon-editor-layer-glow"
                                data-frame-name=""
                                data-part-id=""
                                style={{
                                  left: `${localDeltaX}px`,
                                  top: `${localDeltaY}px`,
                                  width: `${displayW}px`,
                                  height: `${displayH}px`,
                                  zIndex: 0,
                                }}
                                aria-hidden
                              >
                                <LayerCanvas
                                  sourceCanvas={stageSprites.canvases[glowLayer.frameName] ?? null}
                                  tint={glowLayer.tint}
                                  contentScale={contentScale}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </>
                    ) : null}
                    {(["flipH", "copy"] as const).map((variant) => {
                      const echoPartId = "02";
                      const partLayers = stageLayers.filter(
                        (l) => l.robotPartId === echoPartId && l.role !== "glow",
                      );
                      if (partLayers.length === 0) {
                        return null;
                      }
                      const primaryLayer = partLayers.find((l) => l.role === "primary");
                      if (!primaryLayer) {
                        return null;
                      }
                      const primaryOffset = primaryLayer.offset;
                      const { baseX, baseY } = computeSpiderFrontLegEchoWrapAnchor(
                        variant,
                        primaryOffset,
                        stageOriginY,
                        contentScale,
                      );
                      const echoZ =
                        variant === "flipH"
                          ? SPIDER_FRONT_LEG_ECHO_SOLID_Z_FLIPPED
                          : SPIDER_FRONT_LEG_ECHO_SOLID_Z_COPY;
                      return (
                        <div
                          key={`spider-front-leg-echo-${variant}`}
                          className={`tm-icon-editor-spider-part-wrap tm-icon-editor-spider-part-wrap-echo tm-icon-editor-spider-front-leg-echo--${variant}`}
                          style={{
                            left: `${baseX}px`,
                            top: `${baseY}px`,
                            zIndex: echoZ,
                          }}
                          aria-hidden
                        >
                          {partLayers.map((layer) => {
                            const roleZOffset =
                              layer.role === "extra"
                                ? 3
                                : layer.role === "primary"
                                  ? 2
                                  : layer.role === "secondary"
                                    ? 1
                                    : 0;
                            const localDeltaX = stageOffset(layer.offset.x - primaryOffset.x, contentScale);
                            const localDeltaY = -stageOffset(layer.offset.y - primaryOffset.y, contentScale);
                            const displayCanvas = stageSprites.canvases[layer.frameName];
                            const { width: displayW, height: displayH } = layerDisplaySize(
                              displayCanvas,
                              layer.frame.spriteSize,
                              contentScale,
                            );
                            return (
                              <div
                                key={`spider-echo-${variant}-${layer.role}-${layer.frameName}`}
                                className={`tm-icon-editor-layer tm-icon-editor-layer-${layer.role}`}
                                data-frame-name=""
                                data-part-id=""
                                style={{
                                  left: `${localDeltaX}px`,
                                  top: `${localDeltaY}px`,
                                  width: `${displayW}px`,
                                  height: `${displayH}px`,
                                  zIndex: roleZOffset,
                                }}
                                aria-hidden
                              >
                                <LayerCanvas
                                  sourceCanvas={stageSprites.canvases[layer.frameName] ?? null}
                                  tint={layer.tint}
                                  contentScale={contentScale}
                                />
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                    {SPIDER_PART_DRAW_ORDER.map((partId) => {
                      const partLayers = stageLayers.filter(
                        (l) => l.robotPartId === partId && l.role !== "glow",
                      );
                      if (partLayers.length === 0) {
                        return null;
                      }
                      const primaryLayer = partLayers.find((l) => l.role === "primary");
                      if (!primaryLayer) {
                        return null;
                      }
                      const primaryOffset = primaryLayer.offset;
                      const viewNudge = SPIDER_PART_VIEW_OFFSET[partId];
                      const baseX = STAGE_ORIGIN_X + stageOffset(primaryOffset.x, contentScale) + viewNudge.x;
                      const baseY = stageOriginY - stageOffset(primaryOffset.y, contentScale) + viewNudge.y;
                      const spiderPartZBase = SPIDER_PART_Z_BASE[partId];
                      return (
                        <div
                          key={`spider-part-${partId}`}
                          className={`tm-icon-editor-spider-part-wrap tm-icon-editor-spider-part-wrap--${partId}`}
                          style={{
                            left: `${baseX}px`,
                            top: `${baseY}px`,
                            zIndex: spiderPartZBase,
                          }}
                        >
                          {partLayers.map((layer) => {
                            const roleZOffset =
                              layer.role === "extra"
                                ? 3
                                : layer.role === "primary"
                                  ? 2
                                  : layer.role === "secondary"
                                    ? 1
                                    : 0;
                            const localDeltaX = stageOffset(layer.offset.x - primaryOffset.x, contentScale);
                            const localDeltaY = -stageOffset(layer.offset.y - primaryOffset.y, contentScale);
                            const displayCanvas = stageSprites.canvases[layer.frameName];
                            const { width: displayW, height: displayH } = layerDisplaySize(
                              displayCanvas,
                              layer.frame.spriteSize,
                              contentScale,
                            );
                            return (
                              <div
                                key={`${layer.role}-${layer.frameName}`}
                                className={`tm-icon-editor-layer tm-icon-editor-layer-${layer.role} ${
                                  inspectorRole === layer.role ? "tm-icon-editor-layer-selected" : ""
                                }`}
                                data-frame-name={layer.frameName}
                                data-part-id={partId}
                                style={{
                                  left: `${localDeltaX}px`,
                                  top: `${localDeltaY}px`,
                                  width: `${displayW}px`,
                                  height: `${displayH}px`,
                                  zIndex: roleZOffset,
                                }}
                                onPointerDown={(event) => onLayerPointerDown(layer.role, event)}
                                onPointerMove={onLayerPointerMove}
                                onPointerUp={onLayerPointerUp}
                                onPointerCancel={onLayerPointerUp}
                              >
                                <LayerCanvas
                                  sourceCanvas={stageSprites.canvases[layer.frameName] ?? null}
                                  tint={layer.tint}
                                  contentScale={contentScale}
                                />
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </>
                ) : stageLayers.map((layer) => {
                      const anchorCenterX = STAGE_ORIGIN_X + stageOffset(layer.offset.x, contentScale);
                      const anchorCenterY = stageOriginY - stageOffset(layer.offset.y, contentScale);
                      const displayCanvas = stageSprites.canvases[layer.frameName];
                      const { width: displayW, height: displayH } = layerDisplaySize(
                        displayCanvas,
                        layer.frame.spriteSize,
                        contentScale,
                      );
                      return (
                        <div
                          key={`${layer.role}-${layer.frameName}`}
                          className={`tm-icon-editor-layer tm-icon-editor-layer-${layer.role} ${
                            inspectorRole === layer.role ? "tm-icon-editor-layer-selected" : ""
                          }${layer.role === "glow" ? layerOffsetLockedClass(layer.frameName) : ""}`}
                          data-frame-name={layer.frameName}
                          data-part-id=""
                          style={{
                            left: `${anchorCenterX}px`,
                            top: `${anchorCenterY}px`,
                            width: `${displayW}px`,
                            height: `${displayH}px`,
                          }}
                          onPointerDown={(event) => onLayerPointerDown(layer.role, event)}
                          onPointerMove={onLayerPointerMove}
                          onPointerUp={onLayerPointerUp}
                          onPointerCancel={onLayerPointerUp}
                        >
                          <LayerCanvas
                            sourceCanvas={stageSprites.canvases[layer.frameName] ?? null}
                            tint={layer.tint}
                            contentScale={contentScale}
                          />
                        </div>
                      );
                    })}
                    </div>
                  </div>
                </div>
              </div>
            <IconEditorPanelShell
              mobileShell={mobileShell}
              mobileOpen={mobileFramesOpen}
              onMobileClose={closeMobileSurface}
              title={t("frames.title")}
              ariaLabel={t("frames.panelAria")}
              desktopClassName={`tm-icon-editor-roles-overlay${
                framesPanelCollapsed ? " tm-icon-editor-side-panel--collapsed" : ""
              }`}
              collapsed={framesPanelCollapsed}
              desktopHead={
                <div className="tm-icon-editor-side-panel-head">
                  <div className="tm-icon-editor-side-panel-head-copy">
                    <h3>
                      <Layers3 size={14} strokeWidth={2} aria-hidden />
                      {t("frames.title")}
                    </h3>
                    <p className="tm-icon-editor-side-panel-subtitle">
                      {t("frames.subtitle")}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="tm-icon-editor-side-panel-toggle"
                    onClick={() => setFramesPanelCollapsed((value) => !value)}
                    aria-expanded={!framesPanelCollapsed}
                    aria-label={
                      framesPanelCollapsed
                        ? t("frames.expandPanelAria")
                        : t("frames.collapsePanelAria")
                    }
                    title={
                      framesPanelCollapsed
                        ? t("frames.showPanel")
                        : t("frames.hidePanel")
                    }
                  >
                    <span className="tm-icon-editor-side-panel-toggle-icon" aria-hidden>
                      <ChevronLeft size={15} />
                    </span>
                  </button>
                </div>
              }
            >
              {isRobotIcon ? (
                <div
                  className="tm-icon-editor-part-tabs"
                  aria-label={t("frames.visualSelectorAria")}
                >
                  {ROBOT_PART_DRAW_ORDER.map((partId) => (
                    <button
                      key={partId}
                      type="button"
                      className={`tm-icon-editor-side-panel-tab${
                        selectedRobotPartId === partId ? " active" : ""
                      }`}
                      onClick={() => {
                        setSelectedRobotPartId(partId);
                        setInspectorFrameOverride(null);
                      }}
                    >
                      {t(ROBOT_PART_KEYS[partId])}
                    </button>
                  ))}
                </div>
              ) : isSpiderIcon ? (
                <div
                  className="tm-icon-editor-part-tabs"
                  aria-label={t("frames.visualSelectorAria")}
                >
                  {SPIDER_PART_DRAW_ORDER.map((partId) => (
                    <button
                      key={partId}
                      type="button"
                      className={`tm-icon-editor-side-panel-tab${
                        selectedSpiderPartId === partId ? " active" : ""
                      }`}
                      onClick={() => {
                        setSelectedSpiderPartId(partId);
                        setInspectorFrameOverride(null);
                      }}
                    >
                      {t(SPIDER_PART_KEYS[partId])}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className="tm-icon-editor-roles-scroll">
                <div className="tm-icon-editor-role-grid">{roleControls}</div>
              </div>
            </IconEditorPanelShell>
            <IconEditorPanelShell
              mobileShell={mobileShell}
              mobileOpen={mobileInspectorOpen}
              onMobileClose={closeMobileSurface}
              title={t("plist.title")}
              ariaLabel={t("plist.panelAria")}
              sheetSize="half"
              panelLimits={PANEL_LIMITS.iconPlist}
              desktopClassName={`tm-icon-editor-plist-overlay${
                plistPanelCollapsed ? " tm-icon-editor-side-panel--collapsed" : ""
              }${pcSideTab === "inspector" ? "" : " is-inspector-hidden"}`}
              collapsed={plistPanelCollapsed}
              desktopHead={
                <div className="tm-icon-editor-side-panel-head">
                  <div className="tm-icon-editor-side-panel-head-copy">
                    <h3>
                      <FileCode2 size={14} strokeWidth={2} aria-hidden />
                      {t("plist.title")}
                    </h3>
                    <p className="tm-icon-editor-side-panel-subtitle">
                      {t("plist.subtitle")}
                    </p>
                  </div>
                  {mobileShell ? null : (
                    <TabsB
                      className="tm-icon-editor-side-tabs"
                      value={pcSideTab}
                      onChange={setPcSideTab}
                      idBase="tm-icon-editor-side"
                      aria-label={t("plist.panelAria")}
                      options={[
                        { value: "inspector", label: t("viewport.inspectorTab") },
                        { value: "colors", label: t("viewport.colorsTab") },
                        { value: "iconFx", label: t("viewport.iconFxTab") },
                      ]}
                    />
                  )}
                  <button
                    type="button"
                    className="tm-icon-editor-side-panel-toggle"
                    onClick={() => setPlistPanelCollapsed((value) => !value)}
                    aria-expanded={!plistPanelCollapsed}
                    aria-label={
                      plistPanelCollapsed
                        ? t("plist.expandPanelAria")
                        : t("plist.collapsePanelAria")
                    }
                    title={
                      plistPanelCollapsed
                        ? t("plist.showPanel")
                        : t("plist.hidePanel")
                    }
                  >
                    <span className="tm-icon-editor-side-panel-toggle-icon" aria-hidden>
                      <ChevronRight size={15} />
                    </span>
                  </button>
                </div>
              }
            >
              {isRobotIcon ? (
                <div
                  className="tm-icon-editor-part-tabs"
                  aria-label={t("frames.visualSelectorAria")}
                >
                  {ROBOT_PART_DRAW_ORDER.map((partId) => (
                    <button
                      key={partId}
                      type="button"
                      className={`tm-icon-editor-side-panel-tab${
                        selectedRobotPartId === partId ? " active" : ""
                      }`}
                      onClick={() => {
                        setSelectedRobotPartId(partId);
                        setInspectorFrameOverride(null);
                      }}
                    >
                      {t(ROBOT_PART_KEYS[partId])}
                    </button>
                  ))}
                </div>
              ) : isSpiderIcon ? (
                <div
                  className="tm-icon-editor-part-tabs"
                  aria-label={t("frames.visualSelectorAria")}
                >
                  {SPIDER_PART_DRAW_ORDER.map((partId) => (
                    <button
                      key={partId}
                      type="button"
                      className={`tm-icon-editor-side-panel-tab${
                        selectedSpiderPartId === partId ? " active" : ""
                      }`}
                      onClick={() => {
                        setSelectedSpiderPartId(partId);
                        setInspectorFrameOverride(null);
                      }}
                    >
                      {t(SPIDER_PART_KEYS[partId])}
                    </button>
                  ))}
                </div>
              ) : null}
              <div
                className="tm-icon-editor-plist-role-tabs"
                role="tablist"
                aria-label={t("plist.roleTabsAria")}
              >
                {roleOrder.map((role) => (
                  <button
                    key={role}
                    type="button"
                    role="tab"
                    aria-selected={inspectorRole === role}
                    className={`tm-icon-editor-side-panel-tab tm-icon-editor-side-panel-tab-${role}${
                      inspectorRole === role ? " active" : ""
                    }`}
                    onClick={() => {
                      setInspectorRole(role);
                      setInspectorFrameOverride(null);
                    }}
                  >
                    {t(`roles.${role}`)}
                  </button>
                ))}
              </div>
              <div className="tm-icon-editor-plist-scroll">
                {inspectorRole === "glow" ? (
                  <IconEditorGeneratedGlowControls
                    settings={activeGlowGen}
                    hasPrimary={
                      isRobotIcon
                        ? Boolean(robotPartRoleMap[selectedRobotPartId].primary)
                        : isSpiderIcon
                          ? Boolean(spiderPartRoleMap[selectedSpiderPartId].primary)
                          : Boolean(roleMap.primary)
                    }
                    isGenerating={isGeneratingGlow}
                    error={generatedGlowError}
                    onEnabledChange={(enabled) => updateGlowGenSettings(activeGlowGenKey, { enabled })}
                    onThicknessChange={(thickness) =>
                      updateGlowGenSettings(activeGlowGenKey, { thickness })
                    }
                    onCompositeChange={(compositeLayers) =>
                      updateGlowGenSettings(activeGlowGenKey, { compositeLayers })
                    }
                  />
                ) : null}
                {inspectorRole === "secondary" ? (
                  <IconEditorGeneratedSecondaryControls
                    hasPrimary={Boolean(activeComponentRoleMap.primary)}
                    nothingToFill={unfillableSecondaryKey === activeGlowGenKey}
                    disabled={isBusy}
                    onGenerate={generateSecondary}
                  />
                ) : null}
                {!effectiveInspectorFrameName && !(inspectorRole === "glow" && activeGlowGen.enabled) ? (
                  <div className="tm-icon-editor-panel-empty">
                    <FileCode2 size={20} strokeWidth={1.75} aria-hidden />
                    <p className="tm-icon-editor-panel-empty-title">
                      {t("plist.noFrameSelected")}
                    </p>
                    <p className="tm-icon-editor-panel-empty-hint">
                      {t("plist.noFrameSelectedHint")}
                    </p>
                  </div>
                ) : !inspectorFrame || !inspectorEffectiveOffset || !inspectorTrim ? (
                  <div className="tm-icon-editor-panel-empty tm-icon-editor-panel-empty-warning">
                    <FileCode2 size={20} strokeWidth={1.75} aria-hidden />
                    <p className="tm-icon-editor-panel-empty-title">
                      {t("plist.frameUnavailable")}
                    </p>
                    <p className="tm-icon-editor-panel-empty-hint">
                      {t("plist.frameUnavailableHint", {
                        frameName: effectiveInspectorFrameName,
                      })}
                    </p>
                  </div>
                ) : (
                  <div className="tm-icon-editor-plist-content">
                    <div className="tm-icon-editor-plist-frame-head">
                      <span className="tm-icon-editor-plist-section-label">
                        {t("plist.activeFrame")}
                      </span>
                      <div className="tm-icon-editor-plist-frame-row">
                        <code className="tm-icon-editor-plist-frame-name" title={effectiveInspectorFrameName}>
                          {effectiveInspectorFrameName}
                        </code>
                        <div className="tm-icon-editor-plist-rotate-actions">
                          <button
                            type="button"
                            className="tm-icon-editor-plist-rotate-btn"
                            aria-label={t("plist.rotateCounterClockwiseAria")}
                            title={t("plist.rotateCounterClockwiseTooltip")}
                            onClick={() => rotateFrame("counterClockwise")}
                            disabled={isBusy || glowOffsetLocked}
                          >
                            <RotateCcw size={15} strokeWidth={2} aria-hidden />
                          </button>
                          <button
                            type="button"
                            className="tm-icon-editor-plist-rotate-btn"
                            aria-label={t("plist.rotateClockwiseAria")}
                            title={t("plist.rotateClockwiseTooltip")}
                            onClick={() => rotateFrame("clockwise")}
                            disabled={isBusy || glowOffsetLocked}
                          >
                            <RotateCw size={15} strokeWidth={2} aria-hidden />
                          </button>
                        </div>
                      </div>
                    </div>

                    <section className="tm-icon-editor-plist-section" aria-labelledby="plist-trim-title">
                      <h4 id="plist-trim-title" className="tm-icon-editor-plist-section-title">
                        {t("plist.trimInsets")}
                      </h4>
                      <div className="tm-icon-editor-plist-trim-grid">
                        <div className="tm-icon-editor-plist-metric">
                          <span className="tm-icon-editor-plist-metric-label">
                            {t("plist.left")}
                          </span>
                          <span className="tm-icon-editor-plist-metric-value">{inspectorTrim.left}</span>
                        </div>
                        <div className="tm-icon-editor-plist-metric">
                          <span className="tm-icon-editor-plist-metric-label">
                            {t("plist.top")}
                          </span>
                          <span className="tm-icon-editor-plist-metric-value">{inspectorTrim.top}</span>
                        </div>
                        <div className="tm-icon-editor-plist-metric">
                          <span className="tm-icon-editor-plist-metric-label">
                            {t("plist.right")}
                          </span>
                          <span className="tm-icon-editor-plist-metric-value">{inspectorTrim.right}</span>
                        </div>
                        <div className="tm-icon-editor-plist-metric">
                          <span className="tm-icon-editor-plist-metric-label">
                            {t("plist.bottom")}
                          </span>
                          <span className="tm-icon-editor-plist-metric-value">{inspectorTrim.bottom}</span>
                        </div>
                      </div>
                    </section>

                    <section className="tm-icon-editor-plist-section" aria-labelledby="plist-offset-title">
                      <h4 id="plist-offset-title" className="tm-icon-editor-plist-section-title">
                        {t("plist.spriteOffset")}
                      </h4>
                      <div className="tm-icon-editor-plist-offset-grid">
                        <SpriteOffsetAxisControls
                          axis="x"
                          value={inspectorEffectiveOffset.x}
                          frameName={effectiveInspectorFrameName}
                          disabled={glowOffsetLocked}
                          onBump={bumpSpriteOffset}
                          onSetAxis={setSpriteOffsetAxis}
                        />
                        <SpriteOffsetAxisControls
                          axis="y"
                          value={inspectorEffectiveOffset.y}
                          frameName={effectiveInspectorFrameName}
                          disabled={glowOffsetLocked}
                          onBump={bumpSpriteOffset}
                          onSetAxis={setSpriteOffsetAxis}
                        />
                      </div>
                      {glowOffsetLocked ? (
                        <p className="tm-icon-editor-generated-glow-hint">
                          {t("generatedGlow.offsetLockedHint")}
                        </p>
                      ) : null}
                      <dl className="tm-icon-editor-plist-kv-list">
                        <div className="tm-icon-editor-plist-row">
                          <dt>{t("plist.mergedOffset")}</dt>
                          <dd title={t("plist.mergedOffsetTooltip")}>
                            {mergeOffsetFromNullifiedInput
                              ? formatPairF32(mergeOffsetFromNullifiedInput)
                              : "—"}
                          </dd>
                        </div>
                        <div className="tm-icon-editor-plist-row">
                          <dt>{t("plist.plistOffset")}</dt>
                          <dd>{formatPairF32(inspectorEffectiveOffset)}</dd>
                        </div>
                      </dl>
                    </section>

                    <section className="tm-icon-editor-plist-section" aria-labelledby="plist-atlas-title">
                      <h4 id="plist-atlas-title" className="tm-icon-editor-plist-section-title">
                        {t("plist.atlas")}
                      </h4>
                      <dl className="tm-icon-editor-plist-kv-list">
                        <div className="tm-icon-editor-plist-row">
                          <dt>{t("plist.spriteSize")}</dt>
                          <dd>
                            {formatIntPair(inspectorFrame.spriteSize.width, inspectorFrame.spriteSize.height)}
                          </dd>
                        </div>
                        <div className="tm-icon-editor-plist-row">
                          <dt>{t("plist.spriteSourceSize")}</dt>
                          <dd>
                            {formatIntPair(
                              inspectorFrame.spriteSourceSize.width,
                              inspectorFrame.spriteSourceSize.height,
                            )}
                          </dd>
                        </div>
                        <div className="tm-icon-editor-plist-row">
                          <dt>{t("plist.textureRect")}</dt>
                          <dd>{formatTextureRect(inspectorFrame.textureRect)}</dd>
                        </div>
                      </dl>
                    </section>
                  </div>
                )}
              </div>
              {!mobileShell && pcSideTab === "colors" ? (
                <div
                  className="tm-icon-editor-pc-colors"
                  role="tabpanel"
                  id="tm-icon-editor-side-panel-colors"
                  aria-labelledby="tm-icon-editor-side-tab-colors"
                >
                  {colorControls}
                </div>
              ) : null}
              {!mobileShell && pcSideTab === "iconFx" ? (
                <div
                  className="tm-icon-editor-pc-fx"
                  role="tabpanel"
                  id="tm-icon-editor-side-panel-iconFx"
                  aria-labelledby="tm-icon-editor-side-tab-iconFx"
                >
                  <div className="tm-icon-editor-pc-fx-scroll">{iconFxControls}</div>
                  {iconFxStatus}
                </div>
              ) : null}
            </IconEditorPanelShell>
            {mobileShell ? (
              <MobileSheet
                open={mobileColorsOpen}
                onClose={closeMobileSurface}
                title={t("viewport.colorsTab")}
                kicker={t("navigation:tools.iconEditor.label")}
                className="tm-acc-cyan tm-icon-editor-sheet tm-icon-editor-sheet-colors"
                size="half"
              >
                {colorControls}
              </MobileSheet>
            ) : null}
            {mobileShell ? (
              <MobileSheet
                open={mobileIconFxOpen}
                onClose={closeMobileSurface}
                title={t("viewport.iconFxTab")}
                kicker={t("navigation:tools.iconEditor.label")}
                className="tm-acc-cyan tm-icon-editor-sheet tm-icon-editor-sheet-fx"
                size="half"
                footer={iconFxStatus}
              >
                <div ref={setIconFxSheetContent}>{iconFxControls}</div>
              </MobileSheet>
            ) : null}
            </div>
          </div>
        </div>
      </div>
      {mobileShell ? mobileContextStrip : null}
      {mobileShell ? mobileDock : null}
    </div>
  );
}

type IconEditorPanelShellProps = {
  mobileShell: boolean;
  mobileOpen: boolean;
  onMobileClose: () => void;
  title: string;
  ariaLabel: string;
  desktopClassName: string;
  collapsed: boolean;
  desktopHead: ReactNode;
  children: ReactNode;
  sheetSize?: "default" | "half";
  /** When set (a `PANEL_LIMITS` entry), the desktop panel can be dragged wider or narrower. */
  panelLimits?: PanelLimits;
};

function IconEditorPanelShell({
  mobileShell,
  mobileOpen,
  onMobileClose,
  title,
  ariaLabel,
  desktopClassName,
  collapsed,
  desktopHead,
  children,
  sheetSize = "default",
  panelLimits,
}: IconEditorPanelShellProps) {
  const { t } = useTranslation("navigation");
  const panel = useStoredPanelWidth(panelLimits ?? null);
  if (mobileShell) {
    return (
      <MobileSheet
        open={mobileOpen}
        onClose={onMobileClose}
        title={title}
        kicker={t("tools.iconEditor.label")}
        className="tm-acc-cyan tm-icon-editor-sheet"
        size={sheetSize}
      >
        {children}
      </MobileSheet>
    );
  }

  const widthStyle =
    panelLimits && panel.width != null
      ? ({ "--tm-icon-plist-width": `${panel.width}px` } as CSSProperties)
      : undefined;

  return (
    <aside
      className={`${desktopClassName}${panelLimits ? " tm-resizable-panel" : ""}`}
      data-resize-panel={panelLimits ? "" : undefined}
      style={widthStyle}
      aria-label={ariaLabel}
    >
      {panelLimits && !collapsed ? (
        <PanelResizeHandle
          ariaLabel={t("sidePanel.resizeAria")}
          limits={panelLimits}
          value={panel.width}
          onResize={panel.setWidth}
          onReset={panel.reset}
        />
      ) : null}
      {desktopHead}
      <div className="tm-icon-editor-side-panel-body" aria-hidden={collapsed}>
        <div className="tm-icon-editor-side-panel-body-inner">{children}</div>
      </div>
    </aside>
  );
}
