import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { FolderInput, Grid3x3 } from "lucide-react";
import { pickUserFile } from "../../services/tauriPicker";
import { useTranslation } from "react-i18next";
import type {
  GeodeButtonsOptions,
  GeodeButtonsVariant,
  GeodeButtonsVariantRule,
  HsvDelta,
} from "../../domain/operations";
import type { AppSettingsView } from "../../domain/settings";
import { isTauriRuntime } from "../../services/tauriOperations";
import { isMobileShell } from "../../utils/platform";
import { PanelResizeHandle } from "./chrome/PanelResizeHandle";
import { PANEL_LIMITS, useStoredPanelWidth } from "./chrome/panelWidth";
import { basenameForDisplay, isAppSandboxPath } from "../../utils/pathDisplay";
import { invokeErrorMessage } from "../../utils/invokeErrorMessage";
import {
  autoSelectGeodeButtonsPlist,
  getGeodeButtonsDefaultInputDir,
  getGeodeButtonsTargetIndex,
  getGeodeButtonsTemplatePreviewDataUrl,
  GeodeButtonsTargetGroup,
} from "../../services/tauriGeodeButtons";
import { ToolPackBackupField } from "./ToolPackBackupField";
import { PickFolderFn } from "./types";
import { ToolStatStrip } from "./chrome/ToolStatStrip";
import {
  FolderPathField,
  ToolFilePathField,
  ToolPage,
  ToolSection,
} from "./layout";
import { MobileSheet } from "../mobile/MobileSheet";
import {
  applyHsvDeltaToRgb,
  applyValueDeltaRgb,
  buildHsvTrackGradient,
  clamp01,
  HsvPreviewSwatches,
  HsvSliderRow,
  formatHsvSummary,
  hsvToRgb,
  rgbToHsv,
  sliderTrackStyle,
  type RgbColor,
} from "./hsvSlider";

type GeodeButtonsToolPanelProps = {
  inputDir: string;
  outputDir: string;
  options: GeodeButtonsOptions;
  onInputDirChange: (value: string) => void;
  onOutputDirChange: (value: string) => void;
  onOptionsChange: (next: GeodeButtonsOptions) => void;
  pickFolder: PickFolderFn;
  geometryDashFound?: boolean;
  onAppSettingsUpdated?: (settings: AppSettingsView) => void;
  /** The input folder was sent here from the library, so the game's own sheet does not replace it. */
  keepInputDir?: boolean;
};

const defaultHsv = (): HsvDelta => ({ hueDeg: 0, satDelta: 0, valDelta: 0 });

function getVariantRule(rules: GeodeButtonsVariantRule[], variant: GeodeButtonsVariant): HsvDelta {
  return rules.find((rule) => rule.variant === variant)?.hsv ?? defaultHsv();
}

/** Where Geode looks for its button sheet, in the game and in a pack. */
const GEODE_LOADER_FOLDER = "geode.loader";

function isInFolder(path: string, folder: string): boolean {
  const clean = (value: string): string => value.replace(/\\/g, "/").replace(/\/+$/, "");
  return clean(path).toLowerCase().startsWith(`${clean(folder).toLowerCase()}/`);
}

function childFolder(folder: string, name: string): string {
  const separator = folder.includes("\\") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${separator}${name}`;
}

function parseVariantFromFamilyId(familyId: string | null): GeodeButtonsVariant | null {
  if (!familyId) return null;
  const slug = familyId.split(":")[1] ?? "";
  if (slug === "primary" || slug === "secondary" || slug === "gray" || slug === "error" || slug === "info" || slug === "pink") {
    return slug;
  }
  if (slug === "darkAqua" || slug === "darkPurple") {
    return slug;
  }
  return null;
}

function resolveAdjustVariant(familyId: string | null): GeodeButtonsVariant {
  const parsed = parseVariantFromFamilyId(familyId);
  return parsed ?? "primary";
}

function resolveFamilyHsv(
  options: GeodeButtonsOptions,
  familyId: string,
  variant: GeodeButtonsVariant,
): HsvDelta {
  const familyMap = options.familyVariantRules?.[familyId];
  if (familyMap && familyMap[variant]) {
    return familyMap[variant];
  }
  return getVariantRule(options.variantRules, variant);
}

function resolveGroupHsv(options: GeodeButtonsOptions, familyId: string): HsvDelta {
  return resolveFamilyHsv(options, familyId, resolveAdjustVariant(familyId));
}

type FamilyGroupId = "uiChrome" | "circle" | "editorBase" | "account";
const VARIANT_ORDER: Record<GeodeButtonsVariant, number> = {
  primary: 0,
  secondary: 1,
  darkAqua: 2,
  darkPurple: 3,
  gray: 4,
  info: 5,
  pink: 6,
  error: 7,
};

function parseFamilyMeta(familyId: string): { baseType: string; variant: GeodeButtonsVariant | null } {
  const [baseType, rawVariant] = familyId.split(":");
  const variant =
    rawVariant === "primary" ||
    rawVariant === "secondary" ||
    rawVariant === "darkAqua" ||
    rawVariant === "darkPurple" ||
    rawVariant === "gray" ||
    rawVariant === "error" ||
    rawVariant === "info" ||
    rawVariant === "pink"
      ? rawVariant
      : null;
  return { baseType: baseType ?? familyId, variant };
}

function resolveGroup(baseType: string): FamilyGroupId {
  if (baseType === "category" || baseType === "cross" || baseType === "tabs" || baseType === "iconSelect") return "uiChrome";
  if (baseType === "circle") return "circle";
  if (baseType === "editorBase") return "editorBase";
  return "account";
}

function groupLabelKey(groupId: FamilyGroupId): string {
  switch (groupId) {
    case "uiChrome":
      return "geodeButtons.groups.menus";
    case "circle":
      return "geodeButtons.groups.circle";
    case "editorBase":
      return "geodeButtons.groups.editorBase";
    case "account":
      return "geodeButtons.groups.account";
    default: {
      const _exhaustive: never = groupId;
      return _exhaustive;
    }
  }
}

const DEFAULT_TRACK_COLOR: RgbColor = [0.18, 0.72, 0.64];

async function sampleRepresentativeColor(src: string): Promise<RgbColor | null> {
  if (!src.trim()) return null;
  try {
    const resolvedSrc = await resolvePreviewImageSrc(src);
    const img = await loadImageElement(resolvedSrc);
    const size = 32;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    const pixels = ctx.getImageData(0, 0, size, size).data;
    let totalWeight = 0;
    let red = 0;
    let green = 0;
    let blue = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const alpha = pixels[index + 3] / 255;
      if (alpha < 0.15) continue;
      const color: RgbColor = [
        pixels[index] / 255,
        pixels[index + 1] / 255,
        pixels[index + 2] / 255,
      ];
      const [, saturation, value] = rgbToHsv(...color);
      const weight = alpha * (0.25 + saturation) * (0.35 + value);
      red += color[0] * weight;
      green += color[1] * weight;
      blue += color[2] * weight;
      totalWeight += weight;
    }
    if (totalWeight <= 1e-6) return null;
    return [red / totalWeight, green / totalWeight, blue / totalWeight];
  } catch {
    return null;
  }
}

/** Normalize paths from the OS / file URLs so Rust and the asset protocol see a consistent path. */
function normalizeFilesystemPath(path: string): string {
  let s = path.trim();
  if (s.toLowerCase().startsWith("file://")) {
    s = s.slice("file://".length);
    if (s.startsWith("/") && /^\/[a-zA-Z]:\//.test(s)) {
      s = s.slice(1);
    }
    try {
      s = decodeURIComponent(s);
    } catch {
      /* keep s */
    }
  }
  return s;
}

async function resolvePreviewImageSrc(path: string): Promise<string> {
  if (!path.trim()) {
    return path;
  }
  if (path.startsWith("data:")) {
    return path;
  }
  const normalizedFs = normalizeFilesystemPath(path);
  if (isTauriRuntime()) {
    const fromBackend = await getGeodeButtonsTemplatePreviewDataUrl(normalizedFs);
    if (fromBackend) {
      return fromBackend;
    }
    return "";
  }
  return normalizedFs.replace(/\\/g, "/");
}

/** Disk template images decoded once; HSV preview only redraws from this bitmap. */
const geodeTemplateImageByPath = new Map<string, HTMLImageElement>();
const geodeTemplateImageInflight = new Map<string, Promise<HTMLImageElement | null>>();

function invalidateDiskTemplateCache(path: string): void {
  const key = normalizeFilesystemPath(path);
  if (!key.trim()) return;
  geodeTemplateImageByPath.delete(key);
  geodeTemplateImageInflight.delete(key);
}

async function getOrLoadDiskTemplateImage(path: string): Promise<HTMLImageElement | null> {
  const key = normalizeFilesystemPath(path);
  if (!key.trim()) {
    return null;
  }
  const cached = geodeTemplateImageByPath.get(key);
  if (cached?.complete && cached.naturalWidth > 0) {
    return cached;
  }
  let inflight = geodeTemplateImageInflight.get(key);
  if (!inflight) {
    inflight = (async (): Promise<HTMLImageElement | null> => {
      try {
        const url = await resolvePreviewImageSrc(key);
        const img = await loadImageElement(url);
        geodeTemplateImageByPath.set(key, img);
        return img;
      } catch {
        return null;
      } finally {
        geodeTemplateImageInflight.delete(key);
      }
    })();
    geodeTemplateImageInflight.set(key, inflight);
  }
  return inflight;
}

/** Edge length of the HSV preview bitmap. Desktop preview CSS draws it at GEODE_DESKTOP_PREVIEW_SCALE. */
const GEODE_PREVIEW_BITMAP_PX = 104;
const GEODE_DESKTOP_PREVIEW_SCALE = 2;

async function decodeImageToCanvasDataUrl(img: HTMLImageElement, hsv: HsvDelta): Promise<string | null> {
  const size = GEODE_PREVIEW_BITMAP_PX;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const scale = Math.min(size / Math.max(1, img.width), size / Math.max(1, img.height));
  const dw = Math.max(1, Math.round(img.width * scale));
  const dh = Math.max(1, Math.round(img.height * scale));
  const ox = Math.floor((size - dw) / 2);
  const oy = Math.floor((size - dh) / 2);
  ctx.drawImage(img, ox, oy, dw, dh);
  const data = ctx.getImageData(0, 0, size, size);
  const hueDelta = hsv.hueDeg / 360;
  const pixels = data.data;
  // Without a change every color comes back as it was (checked for all 2^24 colors).
  const unchanged = hsv.hueDeg === 0 && hsv.satDelta === 0 && hsv.valDelta === 0;
  for (let i = 0; !unchanged && i < pixels.length; i += 4) {
    const a = pixels[i + 3];
    if (a === 0) continue;
    const r = pixels[i] / 255;
    const g = pixels[i + 1] / 255;
    const b = pixels[i + 2] / 255;
    let [h, s, v] = rgbToHsv(r, g, b);
    h = ((h + hueDelta) % 1 + 1) % 1;
    if (s <= 1e-6 && hsv.satDelta > 0) {
      s = 0;
    } else {
      s = clamp01(s + hsv.satDelta);
    }
    v = clamp01(v);
    const [nr, ng, nb] = hsvToRgb(h, s, v);
    const [vr, vg, vb] = applyValueDeltaRgb(clamp01(nr), clamp01(ng), clamp01(nb), hsv.valDelta);
    pixels[i] = Math.round(clamp01(vr) * 255);
    pixels[i + 1] = Math.round(clamp01(vg) * 255);
    pixels[i + 2] = Math.round(clamp01(vb) * 255);
  }
  ctx.putImageData(data, 0, 0);
  return canvas.toDataURL("image/png");
}

async function loadImageElement(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("failed to load image"));
  });
  return img;
}

async function generatePreviewDataUrl(templatePath: string, hsv: HsvDelta): Promise<string | null> {
  if (!templatePath.trim()) return null;
  try {
    let img: HTMLImageElement | null = null;
    if (templatePath.startsWith("data:")) {
      img = await loadImageElement(templatePath);
    } else {
      img = await getOrLoadDiskTemplateImage(templatePath);
    }
    if (!img) return null;
    return await decodeImageToCanvasDataUrl(img, hsv);
  } catch {
    return null;
  }
}

async function previewForGroupSource(
  familyTemplatePath: string,
  basePreview: string,
  hsv: HsvDelta,
): Promise<string | null> {
  if (familyTemplatePath.trim()) {
    const fromTemplate = await generatePreviewDataUrl(familyTemplatePath, hsv);
    if (fromTemplate) return fromTemplate;
  }
  if (basePreview.trim()) {
    return generatePreviewDataUrl(basePreview, hsv);
  }
  return null;
}

function fileNameOf(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return slash >= 0 ? path.slice(slash + 1) : path;
}

function stemAndParentFromPlistPath(plist: string): { stem: string; parent: string } {
  const slash = Math.max(plist.lastIndexOf("/"), plist.lastIndexOf("\\"));
  const fileName = slash >= 0 ? plist.slice(slash + 1) : plist;
  const stem = fileName.replace(/\.plist$/i, "");
  const parent = slash >= 0 ? plist.slice(0, slash) : "";
  return { stem, parent };
}

export function GeodeButtonsToolPanel({
  inputDir,
  outputDir,
  options,
  onInputDirChange,
  onOutputDirChange,
  onOptionsChange,
  pickFolder,
  geometryDashFound = false,
  onAppSettingsUpdated: _onAppSettingsUpdated,
  keepInputDir = false,
}: GeodeButtonsToolPanelProps) {
  const { t } = useTranslation(["tools", "errors"]);
  const [plistPath, setPlistPath] = useState<string>("");
  const [useCustomSheet, setUseCustomSheet] = useState(false);
  /** The pack that was sent here has a sheet of its own, which is the input. */
  const [useSheetOfPack, setUseSheetOfPack] = useState(false);
  /** Name of the pack that was sent here and has no sheet of its own. */
  const [packWithoutSheet, setPackWithoutSheet] = useState<string | null>(null);
  const [openedWithPack] = useState(keepInputDir);
  const [targets, setTargets] = useState<GeodeButtonsTargetGroup[] | null>(null);
  const [targetsError, setTargetsError] = useState<string | null>(null);
  const [selectedFamilyId, setSelectedFamilyId] = useState<string | null>(null);
  const [mobileAdjustOpen, setMobileAdjustOpen] = useState(false);
  const mobileShell = isMobileShell();
  const previewPanel = useStoredPanelWidth(mobileShell ? null : PANEL_LIMITS.geodePreview);
  const [previewByFamily, setPreviewByFamily] = useState<Record<string, string>>({});
  const [basePreviewByFamily, setBasePreviewByFamily] = useState<Record<string, string>>({});
  const [trackBaseColor, setTrackBaseColor] = useState<RgbColor>(DEFAULT_TRACK_COLOR);
  const prevFamilyTemplatesRef = useRef<Record<string, string>>(options.templates.familyTemplates);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const selectedFamily = useMemo(
    () => targets?.find((g) => g.id === selectedFamilyId) ?? null,
    [targets, selectedFamilyId],
  );

  useEffect(() => {
    if (!selectedFamilyId) {
      setMobileAdjustOpen(false);
    }
  }, [selectedFamilyId]);

  const groupedTargets = useMemo(() => {
    const source = targets ?? [];
    const grouped: Record<FamilyGroupId, GeodeButtonsTargetGroup[]> = {
      uiChrome: [],
      circle: [],
      editorBase: [],
      account: [],
    };
    for (const group of source) {
      const meta = parseFamilyMeta(group.id);
      grouped[resolveGroup(meta.baseType)].push(group);
    }
    const sortItems = (items: GeodeButtonsTargetGroup[]): GeodeButtonsTargetGroup[] =>
      items.slice().sort((a, b) => {
        const ma = parseFamilyMeta(a.id);
        const mb = parseFamilyMeta(b.id);
        const va = ma.variant ? VARIANT_ORDER[ma.variant] : Number.MAX_SAFE_INTEGER;
        const vb = mb.variant ? VARIANT_ORDER[mb.variant] : Number.MAX_SAFE_INTEGER;
        if (va !== vb) return va - vb;
        return a.label.localeCompare(b.label);
      });
    return [
      { id: "uiChrome" as const, label: t(groupLabelKey("uiChrome")), items: sortItems(grouped.uiChrome) },
      { id: "circle" as const, label: t(groupLabelKey("circle")), items: sortItems(grouped.circle) },
      { id: "editorBase" as const, label: t(groupLabelKey("editorBase")), items: sortItems(grouped.editorBase) },
      { id: "account" as const, label: t(groupLabelKey("account")), items: sortItems(grouped.account) },
    ].filter((group) => group.items.length > 0);
  }, [t, targets]);

  const selectedAdjustVariant = useMemo(
    () => resolveAdjustVariant(selectedFamilyId),
    [selectedFamilyId],
  );
  const selectedHsv = useMemo(() => {
    if (!selectedFamilyId) return defaultHsv();
    return resolveFamilyHsv(options, selectedFamilyId, selectedAdjustVariant);
  }, [options, selectedFamilyId, selectedAdjustVariant]);

  const selectedTemplatePath = useMemo(() => {
    if (!selectedFamilyId) return "";
    return options.templates.familyTemplates[selectedFamilyId] ?? "";
  }, [options.templates.familyTemplates, selectedFamilyId]);

  useEffect(() => {
    const source =
      selectedTemplatePath ||
      (selectedFamilyId ? basePreviewByFamily[selectedFamilyId] ?? "" : "");
    if (!source) {
      setTrackBaseColor(DEFAULT_TRACK_COLOR);
      return;
    }
    let alive = true;
    sampleRepresentativeColor(source)
      .then((color) => {
        if (alive) setTrackBaseColor(color ?? DEFAULT_TRACK_COLOR);
      })
      .catch(() => {
        if (alive) setTrackBaseColor(DEFAULT_TRACK_COLOR);
      });
    return () => {
      alive = false;
    };
  }, [basePreviewByFamily, selectedFamilyId, selectedTemplatePath]);

  const sliderStyles = useMemo(() => {
    const thumbColor = applyHsvDeltaToRgb(trackBaseColor, selectedHsv);
    return {
      hue: sliderTrackStyle(
        buildHsvTrackGradient(trackBaseColor, selectedHsv, "hueDeg", -180, 180),
        thumbColor,
      ),
      saturation: sliderTrackStyle(
        buildHsvTrackGradient(trackBaseColor, selectedHsv, "satDelta", -1, 1),
        thumbColor,
      ),
      value: sliderTrackStyle(
        buildHsvTrackGradient(trackBaseColor, selectedHsv, "valDelta", -1, 1),
        thumbColor,
      ),
    };
  }, [selectedHsv, trackBaseColor]);

  const pickTemplate = useCallback(
    async (assign: (path: string) => void) => {
      setTargetsError(null);
      if (!isTauriRuntime()) {
        setTargetsError(t("errors:runtime.filePickerUnavailable"));
        return;
      }
      try {
        const selected = await pickUserFile({
          title: t("geodeButtons.selectTemplatePngDialog"),
          extensions: ["png"],
          filterName: "PNG",
        });
        if (selected) {
          assign(selected);
        }
      } catch (err: unknown) {
        setTargetsError(
          err instanceof Error
            ? err.message
            : t("errors:runtime.filePickerUnavailable"),
        );
      }
    },
    [t],
  );

  const applyPlistSelection = useCallback(
    (resolved: string) => {
      const normalized = normalizeFilesystemPath(resolved);
      setPlistPath(normalized);
      const { stem, parent } = stemAndParentFromPlistPath(normalized);
      if (parent.trim()) {
        onInputDirChange(parent);
      }
      if (stem.trim() && optionsRef.current.sheetStem !== stem) {
        onOptionsChange({ ...optionsRef.current, sheetStem: stem });
      }
    },
    [onInputDirChange, onOptionsChange],
  );

  const pickGamesheet = useCallback(async () => {
    setTargetsError(null);
    if (!isTauriRuntime()) {
      setTargetsError(t("errors:runtime.filePickerUnavailable"));
      return;
    }
    try {
      const selected = await pickUserFile({
        title: t("geodeButtons.selectInputGamesheetDialog"),
        extensions: ["plist"],
        filterName: "Plist",
      });
      if (!selected) {
        return;
      }
      setUseCustomSheet(true);
      applyPlistSelection(selected);
    } catch (err: unknown) {
      setTargetsError(
        err instanceof Error
          ? err.message
          : t("errors:runtime.filePickerUnavailable"),
      );
    }
  }, [applyPlistSelection, t]);

  useEffect(() => {
    if (openedWithPack) {
      return;
    }
    let alive = true;
    getGeodeButtonsDefaultInputDir()
      .then((resolved) => {
        if (!alive) return;
        if (resolved?.trim()) {
          onInputDirChange(resolved);
        } else if (!mobileShell) {
          setTargetsError(t("errors:geodeButtons.gameFilesNotFound"));
        }
      })
      .catch((err: unknown) => {
        if (!alive) return;
        if (mobileShell) {
          // Banner handles mobile Geode / storage messaging.
          return;
        }
        setTargetsError(
          err instanceof Error
            ? err.message
            : t("errors:geodeButtons.resolveDefaultInputFailed"),
        );
      });
    return () => {
      alive = false;
    };
  }, [mobileShell, onInputDirChange, openedWithPack, t]);

  useEffect(() => {
    if (!mobileShell || !geometryDashFound || inputDir.trim()) {
      return;
    }
    let alive = true;
    getGeodeButtonsDefaultInputDir()
      .then((resolved) => {
        if (!alive || !resolved?.trim()) {
          return;
        }
        onInputDirChange(resolved);
        setTargetsError(null);
      })
      .catch(() => {
        // Keep existing error from the first resolve attempt.
      });
    return () => {
      alive = false;
    };
  }, [geometryDashFound, inputDir, mobileShell, onInputDirChange]);

  useEffect(() => {
    if (useCustomSheet) {
      return;
    }
    if (!inputDir.trim()) {
      setPlistPath("");
      return;
    }
    let alive = true;
    autoSelectGeodeButtonsPlist(inputDir)
      .then((resolved) => {
        if (!alive) return;
        if (resolved) {
          setPlistPath(resolved);
          const { stem, parent } = stemAndParentFromPlistPath(resolved);
          const inPack = keepInputDir && isInFolder(resolved, inputDir);
          setUseSheetOfPack(inPack);
          if (keepInputDir && !inPack) {
            // The backend answers with the game's sheet. What is made from it belongs in the
            // folder of the pack that Geode reads.
            setPackWithoutSheet(basenameForDisplay(inputDir));
            onInputDirChange(parent);
            onOutputDirChange(childFolder(inputDir, GEODE_LOADER_FOLDER));
          }
          if (stem.trim() && optionsRef.current.sheetStem !== stem) {
            onOptionsChange({ ...optionsRef.current, sheetStem: stem });
          }
        } else {
          setTargetsError(
            t("errors:geodeButtons.blankSheetNotFound"),
          );
          setPlistPath("");
        }
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setTargetsError(
          err instanceof Error
            ? err.message
            : t("errors:geodeButtons.autoSelectPlistFailed"),
        );
      });
    return () => {
      alive = false;
    };
  }, [
    inputDir,
    keepInputDir,
    onInputDirChange,
    onOptionsChange,
    onOutputDirChange,
    t,
    useCustomSheet,
  ]);

  useEffect(() => {
    if (!plistPath.trim()) {
      setTargets(null);
      setSelectedFamilyId(null);
      return;
    }
    let alive = true;
    setTargets(null);
    setTargetsError(null);
    getGeodeButtonsTargetIndex(plistPath, {
      useGameFilesCache: !useCustomSheet && !useSheetOfPack && !mobileShell,
    })
      .then((groups) => {
        if (!alive) return;
        setTargets(groups);
        setSelectedFamilyId((prev) => prev ?? groups[0]?.id ?? null);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setTargetsError(
          invokeErrorMessage(err, t("errors:geodeButtons.readTargetFramesFailed")),
        );
      });
    return () => {
      alive = false;
    };
  }, [mobileShell, plistPath, t, useCustomSheet, useSheetOfPack]);

  useEffect(() => {
    if (!targets || targets.length === 0) {
      setBasePreviewByFamily({});
      return;
    }
    const next: Record<string, string> = {};
    for (const group of targets) {
      if (group.previewPngDataUrl) {
        next[group.id] = group.previewPngDataUrl;
      }
    }
    setBasePreviewByFamily(next);
  }, [targets]);

  useEffect(() => {
    if (!targets || targets.length === 0) {
      setPreviewByFamily({});
      return;
    }
    let alive = true;
    const run = async (): Promise<void> => {
      const results = await Promise.all(
        targets.map(async (group): Promise<[string, string | null]> => {
          const familyTemplatePath = optionsRef.current.templates.familyTemplates[group.id] ?? "";
          const basePreview = basePreviewByFamily[group.id] ?? "";
          const hsv = resolveGroupHsv(optionsRef.current, group.id);
          const preview = await previewForGroupSource(familyTemplatePath, basePreview, hsv);
          return [group.id, preview];
        }),
      );
      if (!alive) return;
      const next: Record<string, string> = {};
      for (const [groupId, preview] of results) {
        if (preview) {
          next[groupId] = preview;
        }
      }
      setPreviewByFamily(next);
    };
    run().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [targets, basePreviewByFamily]);

  // Refresh only grid cards whose template path changed; keep each card's HSV adjustments.
  useEffect(() => {
    if (!targets || targets.length === 0) {
      return;
    }
    const prev = prevFamilyTemplatesRef.current;
    const curr = options.templates.familyTemplates;
    const changedIds: string[] = [];
    const ids = new Set([...Object.keys(prev), ...Object.keys(curr)]);
    for (const id of ids) {
      if ((prev[id] ?? "") !== (curr[id] ?? "")) {
        changedIds.push(id);
      }
    }
    prevFamilyTemplatesRef.current = curr;
    if (changedIds.length === 0) {
      return;
    }

    let alive = true;
    const run = async (): Promise<void> => {
      for (const familyId of changedIds) {
        const newPath = curr[familyId] ?? "";
        const oldPath = prev[familyId] ?? "";
        if (oldPath) {
          invalidateDiskTemplateCache(oldPath);
        }
        if (newPath) {
          invalidateDiskTemplateCache(newPath);
        }
        const basePreview = basePreviewByFamily[familyId] ?? "";
        const hsv = resolveGroupHsv(optionsRef.current, familyId);
        const preview = await previewForGroupSource(newPath, basePreview, hsv);
        if (!alive || !preview) {
          continue;
        }
        setPreviewByFamily((existing) => ({ ...existing, [familyId]: preview }));
      }
    };
    run().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [options.templates.familyTemplates, targets, basePreviewByFamily]);

  useEffect(() => {
    if (!targets || targets.length === 0 || !selectedFamilyId) {
      return;
    }
    const selectedGroup = targets.find((group) => group.id === selectedFamilyId);
    if (!selectedGroup) {
      return;
    }
    let alive = true;
    const run = async (): Promise<void> => {
      const basePreview = basePreviewByFamily[selectedGroup.id] ?? "";
      const preview = await previewForGroupSource(selectedTemplatePath, basePreview, selectedHsv);
      if (!alive || !preview) return;
      setPreviewByFamily((prev) => ({ ...prev, [selectedGroup.id]: preview }));
    };
    run().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [targets, selectedFamilyId, selectedHsv, selectedTemplatePath, basePreviewByFamily]);

  const setHsvField = useCallback(
    (partial: Partial<HsvDelta>) => {
      if (!selectedFamilyId) return;
      const next = { ...selectedHsv, ...partial };
      const existingFamilyMap = options.familyVariantRules ?? {};
      const currentForFamily = existingFamilyMap[selectedFamilyId] ?? {};
      onOptionsChange({
        ...options,
        familyVariantRules: {
          ...existingFamilyMap,
          [selectedFamilyId]: {
            ...currentForFamily,
            [selectedAdjustVariant]: next,
          },
        },
      });
    },
    [onOptionsChange, options, selectedAdjustVariant, selectedFamilyId, selectedHsv],
  );

  const resetHue = useCallback(() => setHsvField({ hueDeg: 0 }), [setHsvField]);
  const resetSat = useCallback(() => setHsvField({ satDelta: 0 }), [setHsvField]);
  const resetVal = useCallback(() => setHsvField({ valDelta: 0 }), [setHsvField]);
  const resetAllHsv = useCallback(
    () => setHsvField({ hueDeg: 0, satDelta: 0, valDelta: 0 }),
    [setHsvField],
  );

  const currentTemplatePath = useMemo(() => {
    if (!selectedFamilyId) return "";
    return options.templates.familyTemplates[selectedFamilyId] ?? "";
  }, [options.templates.familyTemplates, selectedFamilyId]);

  const setFamilyTemplatePath = useCallback(
    (familyId: string, path: string) => {
      const normalized = normalizeFilesystemPath(path);
      const prevPath = options.templates.familyTemplates[familyId];
      if (prevPath) {
        invalidateDiskTemplateCache(prevPath);
      }
      invalidateDiskTemplateCache(normalized);
      onOptionsChange({
        ...options,
        templates: {
          ...options.templates,
          familyTemplates: {
            ...options.templates.familyTemplates,
            [familyId]: normalized,
          },
        },
      });
    },
    [onOptionsChange, options],
  );

  const packNote =
    packWithoutSheet && !useCustomSheet ? (
      <p className="tm-tool-section-note" role="status">
        {t("geodeButtons.packWithoutSheet", {
          name: packWithoutSheet,
          folder: GEODE_LOADER_FOLDER,
        })}
      </p>
    ) : null;

  if (!mobileShell) {
    // PC (mock `.ws-geode`): Source & Output + live HSV on the left, the sprite
    // family grid in the middle, the selected family's preview on the right.
    const selectedPreview = selectedFamilyId ? previewByFamily[selectedFamilyId] ?? "" : "";
    const liveColor = applyHsvDeltaToRgb(trackBaseColor, selectedHsv);
    const hsvDisabled = !selectedFamilyId;
    return (
      <ToolPage accent="cyan" wide className="tm-geode-pc">
        <ToolStatStrip
          stats={[
            {
              label: t("reports:stats.sheet"),
              value: plistPath ? fileNameOf(plistPath) : null,
              title: plistPath || undefined,
            },
            { label: t("reports:stats.out"), value: outputDir },
            { label: t("reports:stats.families"), value: targets ? String(targets.length) : null },
          ]}
        />

        {targetsError ? (
          <p className="tm-tool-inline-error" role="alert">
            {targetsError}
          </p>
        ) : null}
        {packNote}

        <div
          className="tm-geode-ws"
          style={
            previewPanel.width == null
              ? undefined
              : ({ "--tm-geode-preview-width": `${previewPanel.width}px` } as CSSProperties)
          }
        >
          <div className="tm-geode-col">
            <ToolSection
              className="tm-geode-source"
              title={t("common.sourceAndOutput")}
              subtitle={t("geodeButtons.sourceDescription")}
            >
              <ToolFilePathField
                label={t("geodeButtons.inputGamesheet")}
                hint={
                  useCustomSheet || useSheetOfPack
                    ? t("geodeButtons.customPlist")
                    : t("geodeButtons.cachedBlankSheet")
                }
                value={plistPath}
                placeholder={t("geodeButtons.resolvingBlankSheet")}
                browseLabel={t("common:browse")}
                onBrowse={() => {
                  void pickGamesheet();
                }}
              />
              <FolderPathField
                label={t("common.outputDirectory")}
                value={outputDir}
                onChange={onOutputDirChange}
                pickFolder={(assign, options) =>
                  pickFolder(assign, { ...options, importToSandbox: false })
                }
                placeholder="C:/path/to/output"
                sandboxImported={isAppSandboxPath(outputDir)}
              />
              <ToolFilePathField
                label={t("geodeButtons.templatePng")}
                hint={t("geodeButtons.perFamily")}
                value={currentTemplatePath}
                placeholder={t("geodeButtons.selectTemplatePng")}
                disabled={!selectedFamilyId}
                onBrowse={() => {
                  const familyId = selectedFamilyId ?? "";
                  if (!familyId) return;
                  pickTemplate((path) => setFamilyTemplatePath(familyId, path));
                }}
              />
              {outputDir.trim() ? null : (
                <p className="tm-fld-hint tm-geode-output-note">
                  {t("geodeButtons.outputFolderRequiredNote")}
                </p>
              )}
            </ToolSection>

            <ToolSection
              className="tm-geode-hsv"
              title={t("geodeButtons.hsvTitle")}
              subtitle={t("geodeButtons.hsvDescription")}
            >
              <div className="tm-geode-hsv-tool" data-hsv-tool="geode" title={t("geodeButtons.hsvHelp")}>
                <HsvPreviewSwatches
                  base={trackBaseColor}
                  live={liveColor}
                  baseLabel={t("geodeButtons.originalColor")}
                  liveLabel={t("geodeButtons.recoloredColor")}
                />
                <HsvSliderRow
                  label={t("geodeButtons.hue")}
                  channel="hueDeg"
                  min={-180}
                  max={180}
                  step={1}
                  value={selectedHsv.hueDeg}
                  trackStyle={sliderStyles.hue}
                  disabled={hsvDisabled}
                  onChange={(hueDeg) => setHsvField({ hueDeg })}
                  onReset={resetHue}
                />
                <HsvSliderRow
                  label={t("geodeButtons.saturation")}
                  channel="satDelta"
                  min={-1}
                  max={1}
                  step={0.01}
                  value={selectedHsv.satDelta}
                  trackStyle={sliderStyles.saturation}
                  disabled={hsvDisabled}
                  onChange={(satDelta) => setHsvField({ satDelta })}
                  onReset={resetSat}
                />
                <HsvSliderRow
                  label={t("geodeButtons.value")}
                  channel="valDelta"
                  min={-1}
                  max={1}
                  step={0.01}
                  value={selectedHsv.valDelta}
                  trackStyle={sliderStyles.value}
                  disabled={hsvDisabled}
                  onChange={(valDelta) => setHsvField({ valDelta })}
                  onReset={resetVal}
                />
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-geode-hsv-reset"
                  disabled={hsvDisabled}
                  onClick={resetAllHsv}
                >
                  {t("geodeButtons.resetAdjustments")}
                </button>
              </div>
            </ToolSection>
          </div>

          <ToolSection
            className="tm-geode-families"
            ornaments={false}
            title={t("geodeButtons.buttonFamilies")}
            subtitle={t("geodeButtons.buttonFamiliesDescription")}
          >
            {groupedTargets.map((section) => (
              <div key={section.id} className="tm-geode-fam-group">
                {groupedTargets.length > 1 ? (
                  <div className="tm-geode-fam-group-title">{section.label}</div>
                ) : null}
                <div className="tm-spr-grid">
                  {section.items.map((group) => {
                    const isSelected = group.id === selectedFamilyId;
                    const hasTemplate = Boolean(options.templates.familyTemplates[group.id]);
                    const previewSrc = previewByFamily[group.id] ?? "";
                    const meta = `${t("geodeButtons.frames", { count: group.frames.length })} • ${
                      hasTemplate ? t("geodeButtons.templateSet") : t("geodeButtons.usingDefault")
                    }`;
                    return (
                      <button
                        key={group.id}
                        type="button"
                        className={`tm-spr tm-geode-fam${isSelected ? " is-on" : ""}${
                          hasTemplate ? " has-template" : ""
                        }`}
                        aria-pressed={isSelected}
                        title={`${group.label} — ${meta}`}
                        onClick={() => {
                          setSelectedFamilyId(group.id);
                        }}
                      >
                        {previewSrc ? (
                          <img className="tm-spr-ico" src={previewSrc} alt="" />
                        ) : (
                          <span className="tm-spr-ico is-missing" aria-hidden="true" />
                        )}
                        <span className="tm-spr-name">{group.label}</span>
                        <span className="tm-geode-fam-meta">{meta}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {targets === null ? (
              <div className="tm-geode-grid-empty">
                {plistPath.trim()
                  ? t("geodeButtons.loadingTargets")
                  : t("geodeButtons.waitingForGamesheet")}
              </div>
            ) : null}
          </ToolSection>

          <ToolSection
            className="tm-geode-preview"
            ornaments={false}
            resizable
            leading={
              <PanelResizeHandle
                ariaLabel={t("navigation:sidePanel.resizeAria")}
                limits={PANEL_LIMITS.geodePreview}
                value={previewPanel.width}
                onResize={previewPanel.setWidth}
                onReset={previewPanel.reset}
              />
            }
            title={t("geodeButtons.preview")}
            subtitle={selectedFamily?.label ?? t("geodeButtons.noFamilySelected")}
          >
            <div className="tm-preview-frame">
              <div
                className="tm-preview-c tm-geode-preview-stage"
                style={
                  {
                    "--tm-geode-preview-bitmap": `${GEODE_PREVIEW_BITMAP_PX}px`,
                    "--tm-geode-preview-scale": String(GEODE_DESKTOP_PREVIEW_SCALE),
                  } as CSSProperties
                }
              >
                {selectedPreview ? (
                  <img
                    className="tm-geode-preview-img"
                    src={selectedPreview}
                    alt={t("geodeButtons.previewAlt", { family: selectedFamily?.label ?? "" })}
                  />
                ) : (
                  <span className="tm-geode-preview-empty">{t("geodeButtons.noPreview")}</span>
                )}
              </div>
              <div className="tm-preview-lip" aria-hidden="true" />
            </div>
          </ToolSection>
        </div>
      </ToolPage>
    );
  }

  // Android (mock `geodeButtons` page): status line, collapsed I/O, the sprite-family
  // grid, a sticky preview with the Color row, and the HSV bottom sheet.
  const selectedPreview = selectedFamilyId ? previewByFamily[selectedFamilyId] ?? "" : "";
  const liveColor = applyHsvDeltaToRgb(trackBaseColor, selectedHsv);
  const hsvDisabled = !selectedFamilyId;
  const mobileStatus = [
    plistPath ? fileNameOf(plistPath) : "",
    targets ? t("geodeButtons.familyCount", { count: targets.length }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <ToolPage accent="cyan" wide className="tm-geode-m">
      <ToolStatStrip stats={[]} mobileStatus={mobileStatus || undefined} />

      {targetsError ? (
        <p className="tm-tool-inline-error" role="alert">
          {targetsError}
        </p>
      ) : null}
      {packNote}

      <ToolSection
        title={t("common.sourceAndOutput")}
        icon={FolderInput}
        collapsible="closed"
        hint={outputDir.trim() ? fileNameOf(outputDir) : undefined}
      >
        <ToolFilePathField
          label={t("geodeButtons.inputGamesheet")}
          hint={
            useCustomSheet || useSheetOfPack
              ? t("geodeButtons.customPlist")
              : t("geodeButtons.cachedBlankSheet")
          }
          value={plistPath}
          placeholder={t("geodeButtons.resolvingBlankSheet")}
          onBrowse={() => {
            void pickGamesheet();
          }}
        />
        <FolderPathField
          label={t("common.outputDirectory")}
          value={outputDir}
          onChange={onOutputDirChange}
          pickFolder={(assign, options) => pickFolder(assign, { ...options, importToSandbox: false })}
          sandboxImported={isAppSandboxPath(outputDir)}
          hint={outputDir.trim() ? undefined : t("geodeButtons.outputFolderRequiredNote")}
        />
        <ToolFilePathField
          label={t("geodeButtons.templatePng")}
          hint={t("geodeButtons.perFamily")}
          value={currentTemplatePath}
          placeholder={t("geodeButtons.selectTemplatePng")}
          disabled={!selectedFamilyId}
          onBrowse={() => {
            const familyId = selectedFamilyId ?? "";
            if (!familyId) return;
            pickTemplate((path) => setFamilyTemplatePath(familyId, path));
          }}
        />
      </ToolSection>

      <ToolPackBackupField outputDir={outputDir} />

      <ToolSection
        className="tm-geode-families"
        title={t("geodeButtons.buttonFamilies")}
        subtitle={t("geodeButtons.buttonFamiliesDescription")}
        icon={Grid3x3}
      >
        {groupedTargets.map((section) => (
          <div key={section.id} className="tm-geode-fam-group">
            {groupedTargets.length > 1 ? <div className="tm-fld-lab">{section.label}</div> : null}
            <div className="tm-spr-grid">
              {section.items.map((group) => {
                const isSelected = group.id === selectedFamilyId;
                const previewSrc = previewByFamily[group.id] ?? "";
                return (
                  <button
                    key={group.id}
                    type="button"
                    className={`tm-spr tm-geode-fam${isSelected ? " is-on" : ""}`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedFamilyId(group.id)}
                  >
                    {previewSrc ? (
                      <img className="tm-spr-ico" src={previewSrc} alt="" />
                    ) : (
                      <span className="tm-spr-ico is-missing" aria-hidden="true" />
                    )}
                    <span className="tm-spr-name">{group.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {targets === null ? (
          <div className="tm-geode-grid-empty">
            {plistPath.trim() ? t("geodeButtons.loadingTargets") : t("geodeButtons.waitingForGamesheet")}
          </div>
        ) : null}
      </ToolSection>

      <ToolSection
        className="tm-geode-preview tm-geode-preview-m"
        title={t("geodeButtons.preview")}
        subtitle={selectedFamily?.label ?? t("geodeButtons.noFamilySelected")}
      >
        <div className="tm-preview-frame">
          <div className="tm-preview-c tm-geode-preview-stage">
            {selectedPreview ? (
              <img
                className="tm-geode-preview-img"
                src={selectedPreview}
                alt={t("geodeButtons.previewAlt", { family: selectedFamily?.label ?? "" })}
              />
            ) : (
              <span className="tm-geode-preview-empty">{t("geodeButtons.noPreview")}</span>
            )}
          </div>
        </div>
        <button
          type="button"
          className="tm-m-sheet-btn"
          disabled={hsvDisabled}
          aria-haspopup="dialog"
          onClick={() => setMobileAdjustOpen(true)}
        >
          <span>{t("common.color")}</span>
          <span>{t("common.hsvSummary", { values: formatHsvSummary(selectedHsv) })}</span>
        </button>
      </ToolSection>

      <MobileSheet
        history
        open={mobileAdjustOpen && !hsvDisabled}
        onClose={() => setMobileAdjustOpen(false)}
        kicker={t("navigation:tools.geodeButtons.label")}
        title={t("common.color")}
        className="tm-acc-cyan tm-hsv-sheet"
      >
        <div className="tm-geode-hsv-tool" data-hsv-tool="geode">
          <HsvPreviewSwatches
            base={trackBaseColor}
            live={liveColor}
            baseLabel={t("geodeButtons.originalColor")}
            liveLabel={t("geodeButtons.recoloredColor")}
          />
          <p className="tm-fld-hint">{t("geodeButtons.hsvHelp")}</p>
          <HsvSliderRow
            label={t("geodeButtons.hue")}
            channel="hueDeg"
            min={-180}
            max={180}
            step={1}
            value={selectedHsv.hueDeg}
            trackStyle={sliderStyles.hue}
            onChange={(hueDeg) => setHsvField({ hueDeg })}
            onReset={resetHue}
          />
          <HsvSliderRow
            label={t("geodeButtons.saturation")}
            channel="satDelta"
            min={-1}
            max={1}
            step={0.01}
            value={selectedHsv.satDelta}
            trackStyle={sliderStyles.saturation}
            onChange={(satDelta) => setHsvField({ satDelta })}
            onReset={resetSat}
          />
          <HsvSliderRow
            label={t("geodeButtons.value")}
            channel="valDelta"
            min={-1}
            max={1}
            step={0.01}
            value={selectedHsv.valDelta}
            trackStyle={sliderStyles.value}
            onChange={(valDelta) => setHsvField({ valDelta })}
            onReset={resetVal}
          />
          <button type="button" className="tm-btn tm-btn-ghost tm-geode-hsv-reset" onClick={resetAllHsv}>
            {t("geodeButtons.resetAdjustments")}
          </button>
        </div>
      </MobileSheet>
    </ToolPage>
  );
}

