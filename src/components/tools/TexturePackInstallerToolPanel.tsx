import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileArchive,
  FolderOpen,
  FolderPlus,
  History,
  Images,
  Library,
  LoaderCircle,
  MoreHorizontal,
  PackageOpen,
  RefreshCw,
  Scissors,
  Send,
  Shuffle,
  Trash2,
  WandSparkles,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import convertVersionMap from "../../config/convertVersionMap.json";
import type {
  AppliedPackEntry,
  InstallPlan,
  InstallTreeNode,
  InstallUnit,
  InstallUnitKind,
  InstalledPack,
  PackInstallerBridge,
  PackMetadata,
  PackOperationKind,
} from "../../domain/packInstaller";
import type { AppSettingsView } from "../../domain/settings";
import {
  filterInstalledPacks,
  folderNameFromPackName,
  installedPackTitle,
  PACK_INSTALL_RESELECT_ARCHIVE_CODE,
  packInstallIssueMessage,
  relocatedPackPngPath,
} from "../../domain/packInstaller";
import {
  installPlanHasInvalidPackMetadata,
  isPackMetadataValid,
} from "../../domain/packMetadataValidation";
import {
  cleanupPackInstallTemp,
  createTexturePack,
  deleteInstalledPack,
  discoverPackInstall,
  duplicateInstalledPack,
  exportInstalledPackZip,
  getPackPngDataUrl,
  getPackPngDataUrlFromDir,
  installPackPlan,
  listInstalledPacks,
  readPackMetadata,
  readTextureLoaderApplied,
  restorePreviousPackVersion,
  runPackOperation,
  updateInstalledPackMetadata,
  writeTextureLoaderApplied,
} from "../../services/tauriPackInstaller";
import { getGameFilesLayout } from "../../services/tauriGeodeButtons";
import { isTauriRuntime } from "../../services/tauriOperations";
import { isMobileShell } from "../../utils/platform";
import {
  finalizeUserSave,
  pickUserFile,
  pickUserFolder,
  pickUserSaveFile,
} from "../../services/tauriPicker";
import { openPathInOs } from "../../services/tauriSettings";
import {
  basenameForDisplay,
  isAppSandboxPath,
  redactAbsolutePathsInText,
  shortenPathForDisplay,
} from "../../utils/pathDisplay";
import { invokeErrorMessage } from "../../utils/invokeErrorMessage";
import {
  PackLibraryDragSurface,
  usePackLibraryDropListener,
} from "../../hooks/usePackLibraryPointerDrag";
import {
  PackLibraryContextMenu,
  type PackLibraryContextAction,
} from "./PackLibraryContextMenu";
import {
  FolderPathField,
  ToolActionBar,
  ToolGlassActionButton,
  ToolCheckboxField,
  ToolNumberField,
  ToolPage,
  ToolSection,
  ToolSelectField,
  ToolTextField,
} from "./layout";
import { usePackBackupModes } from "../../hooks/usePackBackupModes";
import { PackBackupModeField, type PackBackupSettings } from "./PackBackupModeField";
import { ToolStatStrip } from "./chrome/ToolStatStrip";
import { DuplicatePackDialog } from "./packLibrary/DuplicatePackDialog";
import { RestorePackDialog } from "./packLibrary/RestorePackDialog";
import { PackSpriteBrowser } from "./packLibrary/PackSpriteBrowser";
import {
  contextMenuAtElement,
  contextMenuOfButton,
  contextMenuAtPointer,
  isContextMenuKey,
  type ContextMenuAnchor,
} from "../ContextMenu";
import { OverlayPortal } from "../OverlayPortal";
import type { AppToolId } from "../../config/toolNavigation";

const CONVERT_VERSION_OPTIONS = Object.keys(convertVersionMap);
const DEFAULT_LIBRARY_SHEET_CONCURRENCY = 5;

export type PackInstallerSidebarActions = {
  browsePackPng: () => void;
  clearPackPng: () => void;
  updateSelectedPackMetadata: (metadata: PackMetadata) => void;
  updateLibraryPackMetadata: (metadata: PackMetadata) => void;
  saveLibraryMetadata: () => void;
  addPackToApplied: (pack: InstalledPack) => void;
  commitAppliedEntries: (entries: AppliedPackEntry[]) => void;
  libraryPacks: InstalledPack[];
  libraryPreviews: Record<string, string | null>;
};

type TexturePackInstallerToolPanelProps = {
  geometryDashFound: boolean;
  bridge: PackInstallerBridge;
  onBridgeChange: (next: PackInstallerBridge) => void;
  onSidebarActionsChange?: (actions: PackInstallerSidebarActions) => void;
  packBackupSettings: PackBackupSettings;
  onAppSettingsUpdated?: (settings: AppSettingsView) => void;
  /** Opens a tool with the pack as its input and output. */
  onSendToTool: (tool: AppToolId, packDir: string) => void;
  onOpenMobileSideRail?: () => void;
};

type BusyKind = "discover" | "install" | "create" | "library" | "librarySave" | null;
type OverlayState = "working" | "success" | "warning" | "error";
type LibraryActionPanel = "convert" | "port" | "split" | null;

type PackOverlay = {
  state: OverlayState;
  title: string;
  detail?: string | null;
  completed?: number;
  total?: number;
};

type LibraryContextMenuState = {
  pack: InstalledPack;
  anchor: ContextMenuAnchor;
  /** Only the tools of "Send to tool". */
  toolsOnly?: boolean;
};

function unitKindLabel(kind: InstallUnitKind, t: (key: string) => string): string {
  switch (kind) {
    case "pack":
      return t("packInstaller.kindPack");
    case "configTree":
      return t("packInstaller.kindConfigTree");
    case "mod":
      return t("packInstaller.kindMod");
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

function unitKindClass(kind: InstallUnitKind): string {
  switch (kind) {
    case "pack":
      return "tm-pack-unit-kind-pack";
    case "configTree":
      return "tm-pack-unit-kind-config";
    case "mod":
      return "tm-pack-unit-kind-mod";
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

function isZipPath(path: string): boolean {
  return path.trim().toLowerCase().endsWith(".zip");
}

function isPngPath(path: string): boolean {
  return path.trim().toLowerCase().endsWith(".png");
}

function TreeNodeView({
  node,
  depth,
}: {
  node: InstallTreeNode;
  depth: number;
}) {
  const [openNode, setOpenNode] = useState(depth < 2);
  const hasChildren = Boolean(node.children && node.children.length > 0);

  return (
    <div className="tm-pack-tree-node" style={{ paddingLeft: depth * 12 }}>
      <button
        type="button"
        className="tm-pack-tree-row"
        onClick={() => {
          if (hasChildren) {
            setOpenNode((prev) => !prev);
          }
        }}
        disabled={!hasChildren}
      >
        <span className="tm-pack-tree-chevron" aria-hidden>
          {hasChildren ? (
            openNode ? <ChevronDown size={14} /> : <ChevronRight size={14} />
          ) : (
            <span className="tm-pack-tree-leaf-dot" />
          )}
        </span>
        <span className="tm-pack-tree-name">{node.name}</span>
        {node.isDir ? <span className="tm-pack-tree-badge">/</span> : null}
      </button>
      {hasChildren && openNode
        ? node.children!.map((child, index) => (
            <TreeNodeView
              key={`${child.name}-${index}`}
              node={child}
              depth={depth + 1}
            />
          ))
        : null}
    </div>
  );
}

function InstallUnitRow({
  unit,
  selected,
  expanded,
  onToggleEnabled,
  onSelect,
  onToggleExpand,
}: {
  unit: InstallUnit;
  selected: boolean;
  expanded: boolean;
  onToggleEnabled: (enabled: boolean) => void;
  onSelect: () => void;
  onToggleExpand: () => void;
}) {
  const { t } = useTranslation("tools");
  const hasTree = Boolean(unit.tree);

  return (
    <div
      className={`tm-pack-unit ${unitKindClass(unit.kind)}${
        selected ? " tm-pack-unit-selected" : ""
      }${unit.enabled ? "" : " tm-pack-unit-disabled"}`}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      <div className="tm-pack-unit-head">
        <label
          className="tm-pack-unit-check"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <input
            type="checkbox"
            checked={unit.enabled}
            onChange={(event) => onToggleEnabled(event.target.checked)}
            aria-label={t("packInstaller.toggleUnit", { label: unit.label })}
          />
        </label>
        <div className="tm-pack-unit-main">
          <span className={`tm-pack-unit-kind ${unitKindClass(unit.kind)}`}>
            {unitKindLabel(unit.kind, t)}
          </span>
          <span className="tm-pack-unit-label">{unit.label}</span>
          {typeof unit.fileCount === "number" ? (
            <span className="tm-pack-unit-count">
              {t("packInstaller.files", { count: unit.fileCount })}
            </span>
          ) : null}
        </div>
        {hasTree ? (
          <button
            type="button"
            className="tm-pack-unit-expand"
            onClick={(event) => {
              event.stopPropagation();
              onToggleExpand();
            }}
            aria-expanded={expanded}
            aria-label={
              expanded
                ? t("packInstaller.collapseTree")
                : t("packInstaller.expandTree")
            }
          >
            {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </button>
        ) : null}
      </div>
      <p className="tm-pack-unit-dest" title={unit.destinationPath}>
        → {shortenPathForDisplay(unit.destinationPath)}
      </p>
      {expanded && unit.tree ? (
        <div
          className="tm-pack-unit-tree"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <TreeNodeView node={unit.tree} depth={0} />
        </div>
      ) : null}
    </div>
  );
}

export function TexturePackInstallerToolPanel({
  geometryDashFound,
  bridge,
  onBridgeChange,
  onSidebarActionsChange,
  packBackupSettings,
  onAppSettingsUpdated,
  onSendToTool,
  onOpenMobileSideRail,
}: TexturePackInstallerToolPanelProps) {
  const { t } = useTranslation(["tools", "errors", "common", "reports", "settings"]);
  const mobileShell = isMobileShell();
  const packIoReady = geometryDashFound;
  const [plan, setPlan] = useState<InstallPlan | null>(null);
  const [expandedUnitIds, setExpandedUnitIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<BusyKind>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusTone, setStatusTone] = useState<"info" | "success" | "error">("info");
  const [overlay, setOverlay] = useState<PackOverlay | null>(null);
  const [folderName, setFolderName] = useState("");
  const [folderNameTouched, setFolderNameTouched] = useState(false);
  const [createdPackDir, setCreatedPackDir] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [extrasExpanded, setExtrasExpanded] = useState(false);
  const [convertToLatestVersion, setConvertToLatestVersion] = useState(false);
  const [convertGameVersion, setConvertGameVersion] = useState(() =>
    CONVERT_VERSION_OPTIONS.includes("2.2")
      ? "2.2"
      : (CONVERT_VERSION_OPTIONS[0] ?? ""),
  );
  const [portPacks, setPortPacks] = useState(false);
  const [portLowGraphics, setPortLowGraphics] = useState(false);
  const [libraryPacks, setLibraryPacks] = useState<InstalledPack[]>([]);
  /**
   * The same packs without unsaved edits. The search looks at these, so a card does not leave
   * the list while its name is typed.
   */
  const [savedLibraryPacks, setSavedLibraryPacks] = useState<InstalledPack[]>([]);
  const [librarySearch, setLibrarySearch] = useState("");
  const librarySearchRef = useRef<HTMLDivElement | null>(null);
  const [libraryPacksPath, setLibraryPacksPath] = useState<string | null>(null);
  const [libraryPreviews, setLibraryPreviews] = useState<Record<string, string | null>>(
    {},
  );
  const [libraryActionPanel, setLibraryActionPanel] = useState<LibraryActionPanel>(null);
  const [libraryDuplicatePack, setLibraryDuplicatePack] = useState<InstalledPack | null>(null);
  const [libraryRestorePack, setLibraryRestorePack] = useState<InstalledPack | null>(null);
  /** Pack whose sprites are shown in place of the library list. */
  const [browsedPack, setBrowsedPack] = useState<InstalledPack | null>(null);
  const [libraryConvertVersion, setLibraryConvertVersion] = useState(() =>
    CONVERT_VERSION_OPTIONS.includes("2.2")
      ? "2.2"
      : (CONVERT_VERSION_OPTIONS[0] ?? ""),
  );
  const [libraryPortLowGraphics, setLibraryPortLowGraphics] = useState(false);
  const [librarySplitOutputDir, setLibrarySplitOutputDir] = useState("");
  const [librarySplitConcurrency, setLibrarySplitConcurrency] = useState(
    DEFAULT_LIBRARY_SHEET_CONCURRENCY,
  );
  const [libraryContextMenu, setLibraryContextMenu] =
    useState<LibraryContextMenuState | null>(null);
  const [libraryDeleteConfirm, setLibraryDeleteConfirm] =
    useState<InstalledPack | null>(null);
  const [libraryDeleteError, setLibraryDeleteError] = useState<string | null>(null);
  const extrasPanelId = useId();
  const libraryActionPanelId = useId();
  const tempDirRef = useRef<string | null>(null);
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const overlayTimerRef = useRef<number | null>(null);
  const libraryRailFocusRef = useRef<HTMLDivElement | null>(null);
  const libraryLongPressTimerRef = useRef<number | null>(null);
  const suppressAppliedAutoSaveRef = useRef(false);
  const appliedAutoSaveTimerRef = useRef<number | null>(null);

  const setBridge = useCallback(
    (patch: Partial<PackInstallerBridge>) => {
      // Eagerly update the ref so rapid follow-up patches (e.g. mode switch
      // then loadUnitPreview) do not clobber fields like `mode`.
      const next = { ...bridgeRef.current, ...patch };
      bridgeRef.current = next;
      onBridgeChange(next);
    },
    [onBridgeChange],
  );

  const clearOverlayTimer = useCallback((): void => {
    if (overlayTimerRef.current !== null) {
      window.clearTimeout(overlayTimerRef.current);
      overlayTimerRef.current = null;
    }
  }, []);

  const showCompletionOverlay = useCallback(
    (state: Exclude<OverlayState, "working">, title: string, detail?: string | null) => {
      clearOverlayTimer();
      setOverlay({
        state,
        title,
        detail: detail ?? null,
        completed: undefined,
        total: undefined,
      });
      overlayTimerRef.current = window.setTimeout(() => {
        setOverlay(null);
        overlayTimerRef.current = null;
      }, 1800);
    },
    [clearOverlayTimer],
  );

  useEffect(() => {
    return () => {
      clearOverlayTimer();
    };
  }, [clearOverlayTimer]);

  useEffect(() => {
    if (!mobileShell) {
      return;
    }
    setConvertToLatestVersion(false);
    setLibraryActionPanel((panel) => (panel === "convert" ? null : panel));
  }, [mobileShell]);

  const extrasActiveCount =
    (mobileShell ? 0 : convertToLatestVersion ? 1 : 0) + (portPacks ? 1 : 0);
  const extrasSummary =
    extrasActiveCount === 0
      ? t("packInstaller.extrasNone")
      : [
          !mobileShell && convertToLatestVersion
            ? t("packInstaller.convertToLatestVersion")
            : null,
          portPacks ? t("packInstaller.portPacks") : null,
        ]
          .filter((part): part is string => Boolean(part))
          .join(" · ");

  const clearTemp = useCallback(async () => {
    const tempDir = tempDirRef.current;
    tempDirRef.current = null;
    if (tempDir) {
      try {
        await cleanupPackInstallTemp(tempDir);
      } catch {
        // Best-effort cleanup.
      }
    }
  }, []);

  const clearInstallMetadata = useCallback((): void => {
    setBridge({
      selectedUnit: null,
      packPngDataUrl: null,
    });
  }, [setBridge]);

  const resetInstallState = useCallback(async () => {
    await clearTemp();
    setPlan(null);
    setExpandedUnitIds(new Set());
    clearInstallMetadata();
  }, [clearTemp, clearInstallMetadata]);

  // Keep the metadata rail empty whenever install mode has no loaded plan.
  useEffect(() => {
    if (bridge.mode !== "install") {
      return;
    }
    if (!plan) {
      if (bridge.selectedUnit !== null || bridge.packPngDataUrl !== null) {
        clearInstallMetadata();
      }
      return;
    }
    // Drop a stale selection if the unit disappeared from the plan.
    if (
      bridge.selectedUnit &&
      !plan.units.some((unit) => unit.id === bridge.selectedUnit?.id)
    ) {
      clearInstallMetadata();
    }
  }, [
    bridge.mode,
    bridge.packPngDataUrl,
    bridge.selectedUnit,
    clearInstallMetadata,
    plan,
  ]);

  useEffect(() => {
    return () => {
      const tempDir = tempDirRef.current;
      if (tempDir) {
        void cleanupPackInstallTemp(tempDir);
      }
    };
  }, []);

  const loadUnitPreview = useCallback(
    async (unit: InstallUnit | null) => {
      if (!unit || unit.kind !== "pack" || !unit.packPngPath) {
        setBridge({ selectedUnit: unit, packPngDataUrl: null });
        return;
      }
      setBridge({ selectedUnit: unit, packPngDataUrl: null });
      const dataUrl = await getPackPngDataUrl(unit.packPngPath);
      if (bridgeRef.current.selectedUnit?.id === unit.id) {
        setBridge({ selectedUnit: unit, packPngDataUrl: dataUrl });
      }
    },
    [setBridge],
  );

  const runDiscovery = useCallback(
    async (path: string) => {
      if (!packIoReady) {
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.geometryDashRequired"));
        return;
      }
      if (!isTauriRuntime()) {
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
        return;
      }
      const trimmed = path.trim();
      if (!trimmed) {
        return;
      }

      setBusy("discover");
      setStatusMessage(null);
      // Drop previous pack metadata immediately so the rail doesn't keep stale fields.
      clearInstallMetadata();
      setPlan(null);
      setExpandedUnitIds(new Set());

      try {
        await clearTemp();
        const nextPlan = await discoverPackInstall(trimmed);
        tempDirRef.current = nextPlan.tempDir ?? null;
        setPlan(nextPlan);
        setExpandedUnitIds(new Set());
        const firstPack =
          nextPlan.units.find((unit) => unit.kind === "pack") ?? nextPlan.units[0] ?? null;
        await loadUnitPreview(firstPack ?? null);
        setStatusMessage(null);
      } catch (err: unknown) {
        setPlan(null);
        clearInstallMetadata();
        setStatusTone("error");
        setStatusMessage(
          redactAbsolutePathsInText(
            err instanceof Error
              ? err.message
              : t("errors:packInstaller.discoverFailed"),
          ),
        );
      } finally {
        setBusy(null);
      }
    },
    [clearInstallMetadata, clearTemp, geometryDashFound, loadUnitPreview, t],
  );

  const browseFolder = async (): Promise<void> => {
    if (!isTauriRuntime()) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
      return;
    }
    try {
      const selected = await pickUserFolder({
        title: t("packInstaller.selectFolderDialog"),
      });
      if (selected) {
        await runDiscovery(selected);
      }
    } catch (err: unknown) {
      setStatusTone("error");
      setStatusMessage(
        err instanceof Error
          ? err.message
          : t("errors:packInstaller.runtimeUnavailable"),
      );
    }
  };

  const browseZip = async (): Promise<void> => {
    if (!isTauriRuntime()) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
      return;
    }
    try {
      const selected = await pickUserFile({
        title: t("packInstaller.selectZipDialog"),
        extensions: ["zip"],
        filterName: t("packInstaller.zipFilter"),
      });
      if (selected) {
        await runDiscovery(selected);
      }
    } catch (err: unknown) {
      setStatusTone("error");
      setStatusMessage(
        err instanceof Error
          ? err.message
          : t("errors:packInstaller.runtimeUnavailable"),
      );
    }
  };

  const selectLibraryPack = useCallback(
    async (pack: InstalledPack | null, options?: { focusRail?: boolean }) => {
      if (!pack) {
        setBridge({
          libraryPack: null,
          packPngDataUrl: null,
          libraryPackPngPath: undefined,
          libraryPackPngDirty: false,
        });
        return;
      }
      setBridge({
        libraryPack: pack,
        packPngDataUrl: null,
        libraryPackPngPath: undefined,
        libraryPackPngDirty: false,
      });
      const dataUrl = await getPackPngDataUrlFromDir(pack.path);
      if (bridgeRef.current.libraryPack?.id === pack.id) {
        setBridge({ libraryPack: pack, packPngDataUrl: dataUrl });
      }
      if (options?.focusRail) {
        window.requestAnimationFrame(() => {
          libraryRailFocusRef.current?.scrollIntoView({
            block: "nearest",
            behavior: "smooth",
          });
        });
      }
    },
    [setBridge],
  );

  const refreshLibrary = useCallback(async (): Promise<void> => {
    if (!packIoReady) {
      // Mobile already surfaces Geode/path access via AndroidGeodeAccessBanner —
      // avoid a duplicate error sitting on the sticky action bar.
      if (!mobileShell) {
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.geometryDashRequired"));
      } else {
        setStatusMessage(null);
      }
      return;
    }
    if (!isTauriRuntime()) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
      return;
    }

    setBusy("library");
    setStatusMessage(null);
    try {
      const [packs, layout] = await Promise.all([
        listInstalledPacks(),
        getGameFilesLayout().catch(() => null),
      ]);
      setLibraryPacks(packs);
      setSavedLibraryPacks(packs);
      if (layout?.textureLoaderPacksDir) {
        setLibraryPacksPath(layout.textureLoaderPacksDir);
      }

      const selectedId = bridgeRef.current.libraryPack?.id ?? null;
      const selected =
        (selectedId ? packs.find((pack) => pack.id === selectedId) : null) ?? null;
      await selectLibraryPack(selected);

      const previewEntries = await Promise.all(
        packs.map(async (pack) => {
          const dataUrl = await getPackPngDataUrlFromDir(pack.path);
          return [pack.id, dataUrl] as const;
        }),
      );
      setLibraryPreviews(Object.fromEntries(previewEntries));
    } catch (err: unknown) {
      setStatusTone("error");
      setStatusMessage(
        redactAbsolutePathsInText(
          err instanceof Error ? err.message : t("errors:packInstaller.listFailed"),
        ),
      );
    } finally {
      setBusy(null);
    }
  }, [geometryDashFound, mobileShell, selectLibraryPack, t]);

  const refreshAppliedConfig = useCallback(async (): Promise<void> => {
    if (!isTauriRuntime()) {
      return;
    }
    try {
      const result = await readTextureLoaderApplied();
      suppressAppliedAutoSaveRef.current = true;
      setBridge({
        appliedEntries: result.entries,
        appliedConfigPath: result.savedJsonPath || null,
        appliedSupported: result.supported,
        appliedDirty: false,
      });
      window.requestAnimationFrame(() => {
        suppressAppliedAutoSaveRef.current = false;
      });
    } catch (err: unknown) {
      setStatusTone("error");
      setStatusMessage(
        redactAbsolutePathsInText(
          err instanceof Error
            ? err.message
            : t("errors:packInstaller.appliedLoadFailed"),
        ),
      );
    }
  }, [setBridge, t]);

  const persistAppliedEntries = useCallback(
    async (entries: AppliedPackEntry[]): Promise<void> => {
      if (!packIoReady) {
        return;
      }
      if (!isTauriRuntime()) {
        return;
      }
      if (entries.some((entry) => entry.missing)) {
        return;
      }

      setBridge({ appliedSaving: true });
      try {
        await writeTextureLoaderApplied(entries.map((entry) => entry.path));
        setBridge({ appliedSaving: false, appliedDirty: false });
      } catch (err: unknown) {
        setBridge({ appliedSaving: false });
        setStatusTone("error");
        setStatusMessage(
          redactAbsolutePathsInText(
            err instanceof Error
              ? err.message
              : t("errors:packInstaller.appliedSaveFailed"),
          ),
        );
      }
    },
    [packIoReady, setBridge, t],
  );

  const scheduleAppliedAutoSave = useCallback(
    (entries: AppliedPackEntry[]) => {
      if (suppressAppliedAutoSaveRef.current) {
        return;
      }
      if (appliedAutoSaveTimerRef.current !== null) {
        window.clearTimeout(appliedAutoSaveTimerRef.current);
      }
      appliedAutoSaveTimerRef.current = window.setTimeout(() => {
        appliedAutoSaveTimerRef.current = null;
        void persistAppliedEntries(entries);
      }, 300);
    },
    [persistAppliedEntries],
  );

  const commitAppliedEntries = useCallback(
    (entries: AppliedPackEntry[]): void => {
      setBridge({ appliedEntries: entries, appliedDirty: true });
      scheduleAppliedAutoSave(entries);
    },
    [scheduleAppliedAutoSave, setBridge],
  );

  const addPackToApplied = useCallback(
    (pack: InstalledPack): void => {
      const entries = bridgeRef.current.appliedEntries;
      if (entries.some((entry) => entry.folderName === pack.folderName)) {
        return;
      }
      const nextEntry: AppliedPackEntry = {
        folderName: pack.folderName,
        path: pack.path,
        displayName: installedPackTitle(pack),
        packPngPath: pack.packPngPath,
        missing: false,
      };
      const nextEntries = [...entries, nextEntry];
      setBridge({
        appliedEntries: nextEntries,
        appliedDirty: true,
        libraryRailTab: "applied",
      });
      scheduleAppliedAutoSave(nextEntries);
    },
    [scheduleAppliedAutoSave, setBridge],
  );

  usePackLibraryDropListener(addPackToApplied);

  useEffect(() => {
    return () => {
      if (appliedAutoSaveTimerRef.current !== null) {
        window.clearTimeout(appliedAutoSaveTimerRef.current);
      }
    };
  }, []);

  // Reload whenever Library is shown — including remount after leaving the tool
  // with Library still selected (local grid state is empty on mount).
  useEffect(() => {
    if (bridge.mode !== "library") {
      return;
    }
    void refreshLibrary();
    void refreshAppliedConfig();
  }, [bridge.mode, refreshAppliedConfig, refreshLibrary]);

  const browsePackPng = useCallback(async (): Promise<void> => {
    if (!isTauriRuntime()) {
      return;
    }
    try {
      const selected = await pickUserFile({
        title: t("packInstaller.selectPackPngDialog"),
        extensions: ["png"],
        filterName: t("packInstaller.pngFilter"),
      });
      if (!selected) {
        return;
      }
      const dataUrl = await getPackPngDataUrl(selected);
      if (bridgeRef.current.mode === "create") {
        setBridge({
          createPackPngPath: selected,
          packPngDataUrl: dataUrl,
        });
        return;
      }
      if (bridgeRef.current.mode === "library") {
        if (!bridgeRef.current.libraryPack) {
          return;
        }
        setBridge({
          libraryPackPngPath: selected,
          libraryPackPngDirty: true,
          packPngDataUrl: dataUrl,
        });
        return;
      }
      const unit = bridgeRef.current.selectedUnit;
      if (!unit || unit.kind !== "pack") {
        return;
      }
      const nextUnit: InstallUnit = { ...unit, packPngPath: selected };
      setPlan((prev) => {
        if (!prev) {
          return prev;
        }
        return {
          ...prev,
          units: prev.units.map((entry) =>
            entry.id === nextUnit.id ? nextUnit : entry,
          ),
        };
      });
      setBridge({ selectedUnit: nextUnit, packPngDataUrl: dataUrl });
    } catch {
      // Cancelled.
    }
  }, [setBridge, t]);

  const applyCreateSourceDir = useCallback(
    async (dir: string): Promise<void> => {
      const trimmed = dir.trim();
      if (!trimmed) {
        return;
      }
      setBridge({ createSourceDir: trimmed });
      setStatusTone("info");
      setStatusMessage(t("packInstaller.createSourceSelected"));
      try {
        const meta = await readPackMetadata(trimmed);
        const updates: Partial<PackInstallerBridge> = {
          createSourceDir: trimmed,
        };
        if (meta.metadata) {
          updates.createMetadata = {
            ...bridgeRef.current.createMetadata,
            ...meta.metadata,
          };
          if (!folderNameTouched) {
            const suggested = folderNameFromPackName(meta.metadata.name);
            if (suggested) {
              setFolderName(suggested);
            }
          }
        }
        if (meta.packPngPath && !bridgeRef.current.createPackPngPath) {
          const dataUrl = await getPackPngDataUrl(meta.packPngPath);
          updates.packPngDataUrl = dataUrl;
        }
        setBridge(updates);
      } catch {
        // Source may not have pack.json / pack.png yet — still usable as content.
      }
    },
    [folderNameTouched, setBridge, t],
  );

  const browseCreateSourceFolder = useCallback(async (): Promise<void> => {
    if (!isTauriRuntime()) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
      return;
    }
    try {
      const selected = await pickUserFolder({
        title: t("packInstaller.selectCreateSourceDialog"),
      });
      if (selected) {
        await applyCreateSourceDir(selected);
      }
    } catch (err: unknown) {
      setStatusTone("error");
      setStatusMessage(
        err instanceof Error
          ? err.message
          : t("errors:packInstaller.runtimeUnavailable"),
      );
    }
  }, [applyCreateSourceDir, t]);

  const clearCreateSourceDir = useCallback((): void => {
    setBridge({ createSourceDir: null });
  }, [setBridge]);

  const clearPackPng = useCallback((): void => {
    if (bridgeRef.current.mode === "create") {
      setBridge({
        createPackPngPath: null,
        packPngDataUrl: null,
      });
      return;
    }
    if (bridgeRef.current.mode === "library") {
      if (!bridgeRef.current.libraryPack) {
        return;
      }
      setBridge({
        libraryPackPngPath: null,
        libraryPackPngDirty: true,
        packPngDataUrl: null,
      });
      return;
    }
    const unit = bridgeRef.current.selectedUnit;
    if (!unit || unit.kind !== "pack") {
      return;
    }
    const nextUnit: InstallUnit = { ...unit, packPngPath: undefined };
    setPlan((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        units: prev.units.map((entry) =>
          entry.id === nextUnit.id ? nextUnit : entry,
        ),
      };
    });
    setBridge({ selectedUnit: nextUnit, packPngDataUrl: null });
  }, [setBridge]);

  const updateSelectedPackMetadata = useCallback(
    (metadata: PackMetadata): void => {
      const unit = bridgeRef.current.selectedUnit;
      if (!unit || unit.kind !== "pack") {
        return;
      }
      const nextUnit: InstallUnit = {
        ...unit,
        metadata,
        label: metadata.name.trim() || unit.label,
      };
      setPlan((prev) => {
        if (!prev) {
          return prev;
        }
        return {
          ...prev,
          units: prev.units.map((entry) =>
            entry.id === nextUnit.id ? nextUnit : entry,
          ),
        };
      });
      setBridge({ selectedUnit: nextUnit });
    },
    [setBridge],
  );

  /** A pack that was just created or renamed is shown, also when the search does not match it. */
  const keepInLibrarySearch = useCallback((pack: InstalledPack): void => {
    setLibrarySearch((search) => (filterInstalledPacks([pack], search).length > 0 ? search : ""));
  }, []);

  const updateLibraryPackMetadata = useCallback(
    (metadata: PackMetadata): void => {
      const pack = bridgeRef.current.libraryPack;
      if (!pack) {
        return;
      }
      const nextPack: InstalledPack = { ...pack, metadata };
      setLibraryPacks((prev) =>
        prev.map((entry) => (entry.id === nextPack.id ? nextPack : entry)),
      );
      setBridge({ libraryPack: nextPack });
    },
    [setBridge],
  );

  const saveLibraryMetadata = useCallback(async (): Promise<void> => {
    const pack = bridgeRef.current.libraryPack;
    if (!pack?.metadata) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.metadataNoPackJson"));
      return;
    }
    if (!isPackMetadataValid(pack.metadata)) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.metadataInvalid"));
      return;
    }
    if (!isTauriRuntime()) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
      return;
    }

    setBusy("librarySave");
    setBridge({ librarySaving: true });
    setStatusMessage(null);
    try {
      const result = await updateInstalledPackMetadata({
        packDir: pack.path,
        metadata: pack.metadata,
        updatePackPng: bridgeRef.current.libraryPackPngDirty,
        packPngPath: bridgeRef.current.libraryPackPngDirty
          ? (bridgeRef.current.libraryPackPngPath ?? null)
          : undefined,
      });
      const nextPack: InstalledPack = {
        ...pack,
        metadata: result.metadata ?? pack.metadata,
        packPngPath: result.packPngPath ?? undefined,
      };
      setLibraryPacks((prev) =>
        prev.map((entry) => (entry.id === nextPack.id ? nextPack : entry)),
      );
      setSavedLibraryPacks((prev) =>
        prev.map((entry) => (entry.id === nextPack.id ? nextPack : entry)),
      );
      keepInLibrarySearch(nextPack);
      if (result.packPngPath) {
        const dataUrl = await getPackPngDataUrl(result.packPngPath);
        setLibraryPreviews((prev) => ({ ...prev, [nextPack.id]: dataUrl }));
        setBridge({
          libraryPack: nextPack,
          packPngDataUrl: dataUrl,
          libraryPackPngPath: undefined,
          libraryPackPngDirty: false,
          librarySaving: false,
        });
      } else {
        setLibraryPreviews((prev) => ({ ...prev, [nextPack.id]: null }));
        setBridge({
          libraryPack: nextPack,
          packPngDataUrl: null,
          libraryPackPngPath: undefined,
          libraryPackPngDirty: false,
          librarySaving: false,
        });
      }
      setStatusTone("success");
      setStatusMessage(t("packInstaller.librarySaveSuccess"));
    } catch (err: unknown) {
      setBridge({ librarySaving: false });
      setStatusTone("error");
      setStatusMessage(
        redactAbsolutePathsInText(
          err instanceof Error
            ? err.message
            : t("errors:packInstaller.saveMetadataFailed"),
        ),
      );
    } finally {
      setBusy(null);
    }
  }, [keepInLibrarySearch, setBridge, t]);

  const onBackupModeSaved = useCallback(
    (view: AppSettingsView): void => onAppSettingsUpdated?.(view),
    [onAppSettingsUpdated],
  );
  const onBackupModeError = useCallback(
    (error: unknown): void => {
      setStatusTone("error");
      setStatusMessage(
        redactAbsolutePathsInText(
          invokeErrorMessage(error, t("errors:packInstaller.operationFailed")),
        ),
      );
    },
    [t],
  );
  const {
    modes: packBackupModes,
    change: changePackBackupMode,
    saved: packBackupModesSaved,
  } = usePackBackupModes(packBackupSettings.packBackupModes, onBackupModeSaved, onBackupModeError);
  const shownPackBackupSettings: PackBackupSettings = {
    backupBeforePackChanges: packBackupSettings.backupBeforePackChanges,
    packBackupModes,
  };

  const runLibraryOperation = useCallback(
    async (kind: PackOperationKind): Promise<void> => {
      const pack = bridgeRef.current.libraryPack;
      if (!pack) {
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.noLibraryPackSelected"));
        return;
      }
      if (!packIoReady) {
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.geometryDashRequired"));
        return;
      }
      if (!isTauriRuntime()) {
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
        return;
      }
      if (kind === "convertToNewVersion" && !libraryConvertVersion.trim()) {
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.convertVersionRequired"));
        return;
      }
      if (kind === "splitter" && !librarySplitOutputDir.trim()) {
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.splitOutputRequired"));
        return;
      }

      setBusy("library");
      setStatusMessage(null);
      setLibraryActionPanel(null);
      clearOverlayTimer();
      setOverlay({
        state: "working",
        title: t("packInstaller.libraryWorking"),
        detail: installedPackTitle(pack),
        completed: 0,
        total: 0,
      });

      try {
        // The engine reads the backup choice from the settings file. When the last one could not
        // be saved, the pack is left alone: it might be changed without the wanted backup.
        await packBackupModesSaved();
        const result = await runPackOperation(
          pack.path,
          kind,
          {
            gameVersion: libraryConvertVersion,
            lowPort: libraryPortLowGraphics,
            outputDir: librarySplitOutputDir,
            sheetConcurrency:
              kind === "splitter"
                ? librarySplitConcurrency
                : DEFAULT_LIBRARY_SHEET_CONCURRENCY,
          },
          (progress) => {
            setOverlay({
              state: "working",
              title: progress.label,
              detail: t("packInstaller.progressUnit", {
                label: progress.label,
                completed: progress.completed,
                total: progress.total,
              }),
              completed: progress.completed,
              total: progress.total,
            });
          },
        );
        showCompletionOverlay(
          "success",
          t("packInstaller.libraryOperationComplete"),
          result.message,
        );
        setStatusTone("success");
        setStatusMessage(result.message);
        await refreshLibrary();
      } catch (err: unknown) {
        const message = redactAbsolutePathsInText(
          invokeErrorMessage(err, t("errors:packInstaller.operationFailed")),
        );
        // The pack can have changed before the error, and then it has a backup to restore.
        await refreshLibrary();
        showCompletionOverlay("error", t("packInstaller.libraryOperationFailed"), message);
        setStatusTone("error");
        setStatusMessage(message);
      } finally {
        setBusy(null);
      }
    },
    [
      clearOverlayTimer,
      geometryDashFound,
      libraryConvertVersion,
      libraryPortLowGraphics,
      librarySplitConcurrency,
      librarySplitOutputDir,
      packBackupModesSaved,
      refreshLibrary,
      showCompletionOverlay,
      t,
    ],
  );

  const clearLibraryLongPressTimer = useCallback((): void => {
    if (libraryLongPressTimerRef.current !== null) {
      window.clearTimeout(libraryLongPressTimerRef.current);
      libraryLongPressTimerRef.current = null;
    }
  }, []);

  const openLibraryContextMenuAt = useCallback(
    (pack: InstalledPack, anchor: ContextMenuAnchor): void => {
      void selectLibraryPack(pack);
      setLibraryContextMenu({ pack, anchor });
    },
    [selectLibraryPack],
  );

  const startLibraryLongPress = useCallback(
    (pack: InstalledPack, anchor: ContextMenuAnchor): void => {
      if (!mobileShell || busy !== null) {
        return;
      }
      clearLibraryLongPressTimer();
      libraryLongPressTimerRef.current = window.setTimeout(() => {
        libraryLongPressTimerRef.current = null;
        openLibraryContextMenuAt(pack, anchor);
      }, 500);
    },
    [busy, clearLibraryLongPressTimer, mobileShell, openLibraryContextMenuAt],
  );

  useEffect(() => {
    return () => {
      clearLibraryLongPressTimer();
    };
  }, [clearLibraryLongPressTimer]);

  const openLibrarySplitPanel = useCallback(
    (pack: InstalledPack): void => {
      void selectLibraryPack(pack);
      setLibrarySplitOutputDir((prev) => prev.trim() || pack.path);
      setLibraryActionPanel("split");
    },
    [selectLibraryPack],
  );

  const pickLibrarySplitOutputFolder = useCallback(
    async (onPicked: (path: string) => void): Promise<void> => {
      if (!isTauriRuntime()) {
        return;
      }
      try {
        const selected = await pickUserFolder({
          title: t("packInstaller.librarySplitOutputBrowse"),
          importToSandbox: false,
        });
        if (selected) {
          onPicked(selected);
        }
      } catch {
        // Cancelled or unavailable.
      }
    },
    [t],
  );

  const openLibraryPackFolder = useCallback(async (pack: InstalledPack): Promise<void> => {
    try {
      await openPathInOs(pack.path);
    } catch (err: unknown) {
      setStatusTone("error");
      setStatusMessage(
        redactAbsolutePathsInText(
          err instanceof Error
            ? err.message
            : t("errors:packInstaller.openFolderFailed"),
        ),
      );
    }
  }, [t]);

  const openPacksFolder = useCallback(async (): Promise<void> => {
    const path = libraryPacksPath;
    if (!path) {
      try {
        const layout = await getGameFilesLayout();
        if (!layout.textureLoaderPacksDir) {
          throw new Error(t("errors:packInstaller.openPacksFolderFailed"));
        }
        setLibraryPacksPath(layout.textureLoaderPacksDir);
        await openPathInOs(layout.textureLoaderPacksDir);
      } catch (err: unknown) {
        setStatusTone("error");
        setStatusMessage(
          redactAbsolutePathsInText(
            err instanceof Error
              ? err.message
              : t("errors:packInstaller.openPacksFolderFailed"),
          ),
        );
      }
      return;
    }
    try {
      await openPathInOs(path);
    } catch (err: unknown) {
      setStatusTone("error");
      setStatusMessage(
        redactAbsolutePathsInText(
          err instanceof Error
            ? err.message
            : t("errors:packInstaller.openPacksFolderFailed"),
        ),
      );
    }
  }, [libraryPacksPath, t]);

  const openSpriteBrowser = useCallback(
    (pack: InstalledPack): void => {
      if (bridgeRef.current.libraryPack?.id !== pack.id) {
        void selectLibraryPack(pack);
      }
      setLibraryActionPanel(null);
      setBrowsedPack(pack);
    },
    [selectLibraryPack],
  );

  /** Run one library action behind the progress overlay. `task` returns the success message. */
  const runLibraryTask = useCallback(
    async (
      pack: InstalledPack,
      labels: { working: string; failed: string },
      task: () => Promise<string>,
    ): Promise<void> => {
      setBusy("library");
      setStatusMessage(null);
      setLibraryActionPanel(null);
      clearOverlayTimer();
      setOverlay({
        state: "working",
        title: labels.working,
        detail: installedPackTitle(pack),
        completed: 0,
        total: 0,
      });
      try {
        const message = await task();
        showCompletionOverlay("success", message);
        setStatusTone("success");
        setStatusMessage(message);
      } catch (err: unknown) {
        const reason = redactAbsolutePathsInText(invokeErrorMessage(err, ""));
        showCompletionOverlay("error", labels.failed, reason);
        setStatusTone("error");
        setStatusMessage(reason || labels.failed);
      } finally {
        setBusy(null);
      }
    },
    [clearOverlayTimer, showCompletionOverlay],
  );

  const exportLibraryPack = useCallback(
    async (pack: InstalledPack): Promise<void> => {
      if (!isTauriRuntime()) {
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
        return;
      }
      let picked: Awaited<ReturnType<typeof pickUserSaveFile>>;
      try {
        picked = await pickUserSaveFile({
          title: t("packInstaller.libraryExportDialogTitle"),
          defaultName: `${pack.folderName}.zip`,
          extensions: ["zip"],
          filterName: t("packInstaller.zipFilter"),
        });
      } catch (err: unknown) {
        setStatusTone("error");
        setStatusMessage(
          redactAbsolutePathsInText(
            invokeErrorMessage(err, t("errors:packInstaller.exportZipFailed")),
          ),
        );
        return;
      }
      if (!picked) {
        return;
      }
      const { path, needsCommit } = picked;
      await runLibraryTask(
        pack,
        {
          working: t("packInstaller.libraryExportWorking"),
          failed: t("errors:packInstaller.exportZipFailed"),
        },
        async () => {
          const zipPath = await exportInstalledPackZip(pack.path, path);
          if (needsCommit) {
            await finalizeUserSave(zipPath);
          }
          return t("packInstaller.libraryExportSuccess", {
            name: installedPackTitle(pack),
            file: basenameForDisplay(zipPath),
          });
        },
      );
    },
    [runLibraryTask, t],
  );

  const duplicateLibraryPack = useCallback(
    async (pack: InstalledPack, name: string): Promise<void> => {
      setLibraryDuplicatePack(null);
      await runLibraryTask(
        pack,
        {
          working: t("packInstaller.libraryDuplicateWorking"),
          failed: t("errors:packInstaller.duplicateFailed"),
        },
        async () => {
          const copy = await duplicateInstalledPack(pack.path, name);
          await refreshLibrary();
          keepInLibrarySearch(copy);
          await selectLibraryPack(copy);
          return t("packInstaller.libraryDuplicateSuccess", { name: installedPackTitle(copy) });
        },
      );
    },
    [keepInLibrarySearch, refreshLibrary, runLibraryTask, selectLibraryPack, t],
  );

  const restoreLibraryPack = useCallback(
    async (pack: InstalledPack): Promise<void> => {
      setLibraryRestorePack(null);
      await runLibraryTask(
        pack,
        {
          working: t("packInstaller.libraryRestoreWorking"),
          failed: t("errors:packInstaller.restoreFailed"),
        },
        async () => {
          await restorePreviousPackVersion(pack.path);
          await refreshLibrary();
          return t("packInstaller.libraryRestoreSuccess", { name: installedPackTitle(pack) });
        },
      );
    },
    [refreshLibrary, runLibraryTask, t],
  );

  const shownLibraryPacks = useMemo((): InstalledPack[] => {
    const matches = new Set(
      filterInstalledPacks(savedLibraryPacks, librarySearch).map((pack) => pack.id),
    );
    return libraryPacks.filter((pack) => matches.has(pack.id));
  }, [libraryPacks, librarySearch, savedLibraryPacks]);
  /** The search hides the selected pack. It stays selected, but its actions are hidden with it. */
  const librarySelectionHidden =
    shownLibraryPacks.length < libraryPacks.length &&
    !shownLibraryPacks.some((pack) => pack.id === bridge.libraryPack?.id);

  const handleLibraryContextAction = useCallback(
    (action: PackLibraryContextAction): void => {
      const pack = libraryContextMenu?.pack ?? bridgeRef.current.libraryPack;
      if (!pack) {
        return;
      }
      switch (action) {
        case "browseSprites":
          openSpriteBrowser(pack);
          break;
        case "openFolder":
          void openLibraryPackFolder(pack);
          break;
        case "convert":
          void selectLibraryPack(pack);
          setLibraryActionPanel("convert");
          break;
        case "port":
          void selectLibraryPack(pack);
          setLibraryActionPanel("port");
          break;
        case "split":
          openLibrarySplitPanel(pack);
          break;
        case "exportZip":
          void exportLibraryPack(pack);
          break;
        case "duplicate":
          setLibraryDuplicatePack(pack);
          break;
        case "restore":
          setLibraryRestorePack(pack);
          break;
        case "delete":
          void selectLibraryPack(pack);
          setLibraryDeleteError(null);
          setLibraryDeleteConfirm(pack);
          break;
        case "applyToGame":
          addPackToApplied(pack);
          break;
        default: {
          const _exhaustive: never = action;
          void _exhaustive;
          break;
        }
      }
    },
    [
      addPackToApplied,
      exportLibraryPack,
      libraryContextMenu?.pack,
      openLibraryPackFolder,
      openLibrarySplitPanel,
      openSpriteBrowser,
      selectLibraryPack,
    ],
  );

  const confirmDeleteLibraryPack = useCallback(async (): Promise<void> => {
    const pack = libraryDeleteConfirm;
    if (!pack) {
      return;
    }
    if (!isTauriRuntime()) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
      return;
    }
    setBusy("library");
    setStatusMessage(null);
    setLibraryDeleteError(null);
    try {
      await deleteInstalledPack(pack.path);
      setLibraryDeleteConfirm(null);
      if (bridgeRef.current.libraryPack?.id === pack.id) {
        setBridge({
          libraryPack: null,
          packPngDataUrl: null,
          libraryPackPngPath: undefined,
          libraryPackPngDirty: false,
        });
      }
      setStatusTone("success");
      setStatusMessage(
        t("packInstaller.libraryDeleteSuccess", { name: installedPackTitle(pack) }),
      );
      await refreshLibrary();
    } catch (err: unknown) {
      const message = redactAbsolutePathsInText(
        invokeErrorMessage(err, t("errors:packInstaller.deleteFailed")),
      );
      setLibraryDeleteError(message);
      setStatusTone("error");
      setStatusMessage(message);
    } finally {
      setBusy(null);
    }
  }, [libraryDeleteConfirm, refreshLibrary, setBridge, t]);

  useEffect(() => {
    onSidebarActionsChange?.({
      browsePackPng: () => {
        void browsePackPng();
      },
      clearPackPng,
      updateSelectedPackMetadata,
      updateLibraryPackMetadata,
      saveLibraryMetadata: () => {
        void saveLibraryMetadata();
      },
      addPackToApplied,
      commitAppliedEntries,
      libraryPacks,
      libraryPreviews,
    });
  }, [
    addPackToApplied,
    browsePackPng,
    clearPackPng,
    commitAppliedEntries,
    libraryPacks,
    libraryPreviews,
    onSidebarActionsChange,
    saveLibraryMetadata,
    updateLibraryPackMetadata,
    updateSelectedPackMetadata,
  ]);

  const handleDroppedPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length || busy) {
        return;
      }
      if (bridgeRef.current.mode === "create") {
        const png = paths.find(isPngPath);
        if (png && paths.length === 1) {
          const dataUrl = await getPackPngDataUrl(png);
          setBridge({ createPackPngPath: png, packPngDataUrl: dataUrl });
          setStatusTone("info");
          setStatusMessage(t("packInstaller.packPngSelected"));
          return;
        }
        if (paths.some(isZipPath)) {
          setStatusTone("error");
          setStatusMessage(t("errors:packInstaller.invalidDropCreate"));
          return;
        }
        const folder = paths.find((path) => !isPngPath(path) && !isZipPath(path));
        if (folder) {
          await applyCreateSourceDir(folder);
          return;
        }
        setStatusTone("error");
        setStatusMessage(t("errors:packInstaller.invalidDropCreate"));
        return;
      }

      if (bridgeRef.current.mode === "library") {
        const png = paths.find(isPngPath);
        if (!png || !bridgeRef.current.libraryPack || paths.length !== 1) {
          return;
        }
        const dataUrl = await getPackPngDataUrl(png);
        setBridge({
          libraryPackPngPath: png,
          libraryPackPngDirty: true,
          packPngDataUrl: dataUrl,
        });
        setStatusTone("info");
        setStatusMessage(t("packInstaller.packPngSelected"));
        return;
      }

      // Install mode: dropping a PNG while a pack unit is selected replaces pack.png.
      const png = paths.find(isPngPath);
      const selectedPack =
        bridgeRef.current.selectedUnit?.kind === "pack"
          ? bridgeRef.current.selectedUnit
          : null;
      if (png && selectedPack && paths.length === 1) {
        const dataUrl = await getPackPngDataUrl(png);
        const nextUnit: InstallUnit = { ...selectedPack, packPngPath: png };
        setPlan((prev) => {
          if (!prev) {
            return prev;
          }
          return {
            ...prev,
            units: prev.units.map((entry) =>
              entry.id === nextUnit.id ? nextUnit : entry,
            ),
          };
        });
        setBridge({ selectedUnit: nextUnit, packPngDataUrl: dataUrl });
        setStatusTone("info");
        setStatusMessage(t("packInstaller.packPngSelected"));
        return;
      }
      const source = paths.find((path) => isZipPath(path)) ?? paths[0];
      if (!source) {
        return;
      }
      await runDiscovery(source);
    },
    [applyCreateSourceDir, busy, runDiscovery, setBridge, t],
  );

  // Tauri webview drag-drop (folders/zips with real OS paths).
  useEffect(() => {
    if (!isTauriRuntime() || isMobileShell()) {
      return;
    }
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) {
          return;
        }
        const payload = event.payload;
        switch (payload.type) {
          case "enter":
          case "over":
            setDropActive(true);
            break;
          case "leave":
            setDropActive(false);
            break;
          case "drop":
            setDropActive(false);
            void handleDroppedPaths(payload.paths);
            break;
          default: {
            const _exhaustive: never = payload;
            void _exhaustive;
            break;
          }
        }
      })
      .then((fn) => {
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
      })
      .catch(() => {
        // Drag-drop unavailable.
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [handleDroppedPaths]);

  // HTML5 fallback for non-Tauri / when dragDropEnabled is false.
  const onHtmlDragOver = (event: ReactDragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    setDropActive(true);
  };

  const onHtmlDragLeave = (event: ReactDragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
  };

  const onHtmlDrop = (event: ReactDragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
    // HTML5 File API does not expose filesystem paths in the browser sandbox.
    if (!isTauriRuntime()) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
    }
  };

  const setMode = (mode: PackInstallerBridge["mode"]): void => {
    if (mode === bridgeRef.current.mode) {
      return;
    }
    setStatusMessage(null);
    setLibraryActionPanel(null);
    setLibraryContextMenu(null);
    setBrowsedPack(null);
    switch (mode) {
      case "install": {
        if (!plan) {
          setBridge({
            mode,
            selectedUnit: null,
            libraryPack: null,
            packPngDataUrl: null,
            libraryPackPngPath: undefined,
            libraryPackPngDirty: false,
          });
          return;
        }
        const selected =
          plan.units.find((u) => u.id === bridgeRef.current.selectedUnit?.id) ??
          plan.units.find((u) => u.kind === "pack") ??
          plan.units[0] ??
          null;
        setBridge({
          mode,
          selectedUnit: selected,
          libraryPack: null,
          packPngDataUrl: null,
          libraryPackPngPath: undefined,
          libraryPackPngDirty: false,
        });
        void loadUnitPreview(selected);
        break;
      }
      case "create": {
        const createPngPath = bridgeRef.current.createPackPngPath;
        const createSourceDir = bridgeRef.current.createSourceDir;
        setBridge({
          mode,
          selectedUnit: null,
          libraryPack: null,
          packPngDataUrl: null,
          createPackPngPath: createPngPath,
          createSourceDir,
          libraryPackPngPath: undefined,
          libraryPackPngDirty: false,
        });
        if (createPngPath) {
          void getPackPngDataUrl(createPngPath).then((dataUrl) => {
            if (bridgeRef.current.mode === "create") {
              setBridge({ packPngDataUrl: dataUrl });
            }
          });
        } else if (createSourceDir) {
          void readPackMetadata(createSourceDir)
            .then(async (meta) => {
              if (bridgeRef.current.mode !== "create" || !meta.packPngPath) {
                return;
              }
              const dataUrl = await getPackPngDataUrl(meta.packPngPath);
              if (bridgeRef.current.mode === "create") {
                setBridge({ packPngDataUrl: dataUrl });
              }
            })
            .catch(() => {
              // Optional preview.
            });
        }
        break;
      }
      case "library": {
        setBridge({
          mode,
          selectedUnit: null,
          packPngDataUrl: null,
          libraryPackPngPath: undefined,
          libraryPackPngDirty: false,
        });
        break;
      }
      default: {
        const _exhaustive: never = mode;
        void _exhaustive;
        break;
      }
    }
  };

  // Keep create folder name in sync with pack name until the user edits it.
  useEffect(() => {
    if (bridge.mode !== "create" || folderNameTouched) {
      return;
    }
    setFolderName(folderNameFromPackName(bridge.createMetadata.name));
  }, [bridge.createMetadata.name, bridge.mode, folderNameTouched]);

  const toggleUnitEnabled = (unitId: string, enabled: boolean): void => {
    setPlan((prev) => {
      if (!prev) {
        return prev;
      }
      const units = prev.units.map((unit) =>
        unit.id === unitId ? { ...unit, enabled } : unit,
      );
      const selected =
        bridge.selectedUnit?.id === unitId
          ? (units.find((unit) => unit.id === unitId) ?? null)
          : bridge.selectedUnit;
      if (selected && bridge.selectedUnit?.id === unitId) {
        setBridge({ selectedUnit: selected });
      }
      return { ...prev, units };
    });
  };

  const selectUnit = (unit: InstallUnit): void => {
    void loadUnitPreview(unit);
  };

  const toggleExpand = (unitId: string): void => {
    setExpandedUnitIds((prev) => {
      const next = new Set(prev);
      if (next.has(unitId)) {
        next.delete(unitId);
      } else {
        next.add(unitId);
      }
      return next;
    });
  };

  const setAllEnabled = (enabled: boolean): void => {
    setPlan((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        units: prev.units.map((unit) => ({ ...unit, enabled })),
      };
    });
  };

  const runInstall = async (): Promise<void> => {
    if (!plan) {
      return;
    }
    if (!packIoReady) {
      setStatusTone("error");
      setStatusMessage(
        mobileShell
          ? t("errors:packInstaller.geodeRequiredMobile")
          : t("errors:packInstaller.geometryDashRequired"),
      );
      return;
    }
    const unitIds = plan.units.filter((unit) => unit.enabled).map((unit) => unit.id);
    if (unitIds.length === 0) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.noUnitsSelected"));
      return;
    }
    const shouldConvert = !mobileShell && convertToLatestVersion;
    if (shouldConvert && !convertGameVersion.trim()) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.convertVersionRequired"));
      return;
    }
    if (installPlanHasInvalidPackMetadata(plan)) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.metadataInvalid"));
      return;
    }

    setBusy("install");
    setStatusMessage(null);
    clearOverlayTimer();
    setOverlay({
      state: "working",
      title: t("packInstaller.installing"),
      detail: null,
      completed: 0,
      total: 0,
    });

    try {
      const result = await installPackPlan(
        plan,
        unitIds,
        {
          convertToLatestVersion: shouldConvert,
          gameVersion: convertGameVersion,
          portPacks,
          lowPort: portLowGraphics,
          sheetConcurrency: 5,
        },
        (progress) => {
          setOverlay({
            state: "working",
            title: progress.label || t("packInstaller.installing"),
            detail: t("packInstaller.progressUnit", {
              label: progress.label,
              completed: progress.completed,
              total: progress.total,
            }),
            completed: progress.completed,
            total: progress.total,
          });
        },
      );
      const issueErrors = result.issues.filter((issue) => issue.level === "error");
      const issueWarnings = result.issues.filter((issue) => issue.level === "warning");
      const completeState: Exclude<OverlayState, "working"> =
        issueErrors.length > 0
          ? "error"
          : issueWarnings.length > 0
            ? "warning"
            : "success";
      const title =
        completeState === "success"
          ? t("packInstaller.installComplete")
          : completeState === "warning"
            ? t("packInstaller.installCompleteWarnings")
            : t("packInstaller.installCompleteErrors");
      const reselectArchive = t("errors:packInstaller.reselectArchive");
      const firstIssue = result.issues[0];
      showCompletionOverlay(
        completeState,
        title,
        firstIssue
          ? redactAbsolutePathsInText(packInstallIssueMessage(firstIssue, reselectArchive))
          : t("packInstaller.installSummary", {
              installed: result.installed,
              skipped: result.skipped,
            }),
      );
      if (result.issues.some((issue) => issue.code === PACK_INSTALL_RESELECT_ARCHIVE_CODE)) {
        setStatusTone("error");
        setStatusMessage(reselectArchive);
      }
      const consumed = new Set(result.consumedUnitIds ?? []);
      if (consumed.size > 0) {
        setPlan((prev) => {
          if (!prev) {
            return prev;
          }
          return {
            ...prev,
            units: prev.units.map((unit) =>
              consumed.has(unit.id)
                ? { ...unit, packPngPath: relocatedPackPngPath(unit) }
                : unit,
            ),
          };
        });
        const selected = bridgeRef.current.selectedUnit;
        if (selected && consumed.has(selected.id)) {
          const nextPng = relocatedPackPngPath(selected);
          if (nextPng !== selected.packPngPath) {
            void loadUnitPreview({ ...selected, packPngPath: nextPng });
          }
        }
      }
    } catch (err: unknown) {
      showCompletionOverlay(
        "error",
        t("packInstaller.installCompleteErrors"),
        redactAbsolutePathsInText(
          err instanceof Error ? err.message : t("errors:packInstaller.installFailed"),
        ),
      );
    } finally {
      setBusy(null);
    }
  };

  const runCreate = async (): Promise<void> => {
    if (!packIoReady) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.geometryDashRequired"));
      return;
    }
    if (!isTauriRuntime()) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.runtimeUnavailable"));
      return;
    }

    const resolvedFolder = folderName.trim() || folderNameFromPackName(bridge.createMetadata.name);
    if (!resolvedFolder) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.folderNameRequired"));
      return;
    }
    if (!isPackMetadataValid(bridge.createMetadata)) {
      setStatusTone("error");
      setStatusMessage(t("errors:packInstaller.metadataInvalid"));
      return;
    }

    const metadata: PackMetadata = {
      ...bridge.createMetadata,
      textureldr: bridge.createMetadata.textureldr.trim(),
      name: bridge.createMetadata.name.trim(),
      id: bridge.createMetadata.id.trim(),
      version: bridge.createMetadata.version.trim(),
      author: bridge.createMetadata.author.trim(),
    };

    setBusy("create");
    setStatusMessage(null);
    clearOverlayTimer();
    setOverlay({
      state: "working",
      title: t("packInstaller.creating"),
      detail: null,
    });

    try {
      const result = await createTexturePack({
        folderName: resolvedFolder,
        metadata,
        packPngPath: bridge.createPackPngPath ?? undefined,
        sourceDir: bridge.createSourceDir ?? undefined,
      });
      setCreatedPackDir(result.packDir);
      showCompletionOverlay(
        "success",
        t("packInstaller.createSuccess"),
        shortenPathForDisplay(result.packDir),
      );
    } catch (err: unknown) {
      showCompletionOverlay(
        "error",
        t("packInstaller.createFailedTitle"),
        redactAbsolutePathsInText(
          err instanceof Error ? err.message : t("errors:packInstaller.createFailed"),
        ),
      );
    } finally {
      setBusy(null);
    }
  };

  const openCreatedFolder = async (): Promise<void> => {
    if (!createdPackDir) {
      return;
    }
    try {
      await openPathInOs(createdPackDir);
    } catch (err: unknown) {
      setStatusTone("error");
      setStatusMessage(
        redactAbsolutePathsInText(
          err instanceof Error ? err.message : t("errors:packInstaller.openFolderFailed"),
        ),
      );
    }
  };

  const completionCheckClass =
    overlay?.state === "warning"
      ? "tm-progress-check-warning"
      : overlay?.state === "error"
        ? "tm-progress-check-error"
        : "tm-progress-check-success";
  const overlayProgressTotal = overlay?.total ?? 0;
  const overlayProgressCompleted = overlay?.completed ?? 0;
  const overlayProgressRatio =
    overlay?.state === "working" && overlayProgressTotal > 0
      ? Math.min(1, Math.max(0, overlayProgressCompleted / overlayProgressTotal))
      : 0;

  const mobileRailPanelLabel =
    bridge.mode === "library"
      ? bridge.libraryRailTab === "applied"
        ? t("packInstaller.appliedPanelTitle")
        : t("packInstaller.libraryPanelButtonLabel")
      : t("packInstaller.metadataPanelTitle");

  const mobileMetadataRailButton =
    mobileShell && onOpenMobileSideRail ? (
      <ToolGlassActionButton
        variant="output"
        className="tm-pack-details-btn"
        onClick={onOpenMobileSideRail}
        aria-label={t("navigation:mobile.showDrawerAria", {
          panel: mobileRailPanelLabel,
        })}
      >
        {mobileRailPanelLabel}
      </ToolGlassActionButton>
    ) : null;

  return (
    <ToolPage accent="amber" wide className={mobileShell ? "tm-pack-pc tm-pack-m" : "tm-pack-pc"}>
      {/* PC: overlays render at the body so they stack above the dock. */}
      {overlay ? (
        <OverlayPortal inline={mobileShell}>
          <div
            className={`tm-progress-overlay tm-progress-state-${overlay.state}`}
            role="alertdialog"
            aria-busy={overlay.state === "working"}
            aria-live="polite"
            aria-label={overlay.title}
          >
            <div
              className={`tm-progress-card ${
                overlay.state !== "working" ? "tm-progress-complete" : ""
              }`}
            >
              {overlay.state !== "working" ? (
                <svg
                  className={`tm-progress-check ${completionCheckClass}`}
                  viewBox="0 0 64 64"
                  aria-hidden="true"
                >
                  <circle className="tm-progress-check-circle" cx="32" cy="32" r="26" />
                  <path className="tm-progress-check-mark" d="M18 33.5 28.5 44 46 24" />
                </svg>
              ) : (
                <div className="tm-progress-spinner" />
              )}
              <p className="tm-progress-title">{overlay.title}</p>
              {overlay.detail ? (
                <p className="tm-progress-count">{overlay.detail}</p>
              ) : overlay.state === "working" ? (
                <p className="tm-progress-muted">{t("packInstaller.overlayPreparing")}</p>
              ) : null}
              {overlay.state === "working" && overlayProgressTotal > 0 ? (
                <div
                  className="tm-pack-progress-track"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={overlayProgressTotal}
                  aria-valuenow={overlayProgressCompleted}
                >
                  <div
                    className="tm-pack-progress-fill"
                    style={{ width: `${overlayProgressRatio * 100}%` }}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </OverlayPortal>
      ) : null}


      {mobileShell ? null : !geometryDashFound ? (
        <p className="tm-tool-inline-error" role="alert">
          {t("errors:packInstaller.geometryDashRequired")}
        </p>
      ) : null}

      <div className="tm-pack-mode-toggle" role="tablist" aria-label={t("packInstaller.modeLabel")}>
        <button
          type="button"
          role="tab"
          aria-selected={bridge.mode === "install"}
          className={`tm-pack-mode-btn${bridge.mode === "install" ? " tm-pack-mode-btn-active" : ""}`}
          onClick={() => setMode("install")}
          disabled={busy !== null}
        >
          <PackageOpen size={15} />
          {t("packInstaller.modeInstall")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={bridge.mode === "create"}
          className={`tm-pack-mode-btn${bridge.mode === "create" ? " tm-pack-mode-btn-active" : ""}`}
          onClick={() => setMode("create")}
          disabled={busy !== null}
        >
          <FolderPlus size={15} />
          {t("packInstaller.modeCreate")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={bridge.mode === "library"}
          className={`tm-pack-mode-btn${bridge.mode === "library" ? " tm-pack-mode-btn-active" : ""}`}
          onClick={() => setMode("library")}
          disabled={busy !== null}
        >
          <Library size={15} />
          {t("packInstaller.modeLibrary")}
        </button>
      </div>

      <div ref={libraryRailFocusRef} className="tm-pack-library-rail-anchor" aria-hidden />

      {bridge.mode === "install" ? (
        <>
          <ToolStatStrip
            stats={[
              {
                label: t("reports:stats.source"),
                value: plan ? shortenPathForDisplay(plan.sourcePath) : null,
                title: plan?.sourcePath,
              },
              {
                label: t("reports:stats.plan"),
                value: plan
                  ? t("packInstaller.unitsSelected", {
                      selected: plan.units.filter((u) => u.enabled).length,
                      total: plan.units.length,
                    })
                  : null,
              },
              { label: t("reports:stats.mode"), value: t("packInstaller.modeInstall") },
            ]}
          />
          <ToolSection
            className="tm-pack-source-sec"
            title={t("packInstaller.source")}
            subtitle={t("packInstaller.sourceDescription")}
            icon={FolderOpen}
          >
            <div
              className={`tm-pack-dropzone${dropActive ? " tm-pack-dropzone-active" : ""}`}
              onDragOver={onHtmlDragOver}
              onDragLeave={onHtmlDragLeave}
              onDrop={onHtmlDrop}
            >
              <FileArchive size={28} strokeWidth={1.5} />
              <p className="tm-pack-dropzone-title">
                {mobileShell
                  ? t("packInstaller.mobileDropHint")
                  : t("packInstaller.dropHint")}
              </p>
              {mobileShell ? null : (
                <p className="tm-pack-dropzone-sub">{t("packInstaller.dropHintSub")}</p>
              )}
              <div className="tm-pack-dropzone-actions">
                <button
                  type="button"
                  className="tm-tool-path-browse"
                  onClick={() => void browseFolder()}
                  disabled={busy !== null || !packIoReady}
                >
                  <FolderOpen size={15} />
                  {t("packInstaller.browseFolder")}
                </button>
                <button
                  type="button"
                  className="tm-tool-path-browse"
                  onClick={() => void browseZip()}
                  disabled={busy !== null || !packIoReady}
                >
                  <FileArchive size={15} />
                  {t("packInstaller.browseZip")}
                </button>
              </div>
            </div>
            {plan ? (
              <div className="tm-pack-source-bar">
                <span title={plan.sourcePath}>
                  {plan.isZip ? t("packInstaller.sourceZip") : t("packInstaller.sourceFolder")}
                  {": "}
                  {shortenPathForDisplay(plan.sourcePath)}
                </span>
                <button
                  type="button"
                  className="tm-pack-clear-btn"
                  onClick={() => void resetInstallState()}
                  disabled={busy !== null}
                >
                  <Trash2 size={14} />
                  {t("packInstaller.clear")}
                </button>
              </div>
            ) : null}
          </ToolSection>

          <ToolSection
            className="tm-pack-plan-sec"
            title={t("packInstaller.installPlan")}
            subtitle={t("packInstaller.installPlanDescription")}
            icon={PackageOpen}
          >
            {!plan ? (
              <p className="tm-tool-section-note">{t("packInstaller.installPlanEmpty")}</p>
            ) : (
              <>
                <div
                  className={`tm-pack-extras${extrasExpanded ? " is-expanded" : ""}`}
                >
                  <button
                    type="button"
                    className="tm-pack-extras-toggle"
                    aria-expanded={extrasExpanded}
                    aria-controls={extrasPanelId}
                    disabled={busy !== null}
                    onClick={() => setExtrasExpanded((prev) => !prev)}
                  >
                    <span className="tm-pack-extras-toggle-copy">
                      <span className="tm-pack-extras-toggle-label">
                        {t("packInstaller.extras")}
                      </span>
                      <span className="tm-pack-extras-toggle-summary">{extrasSummary}</span>
                    </span>
                    {extrasExpanded ? (
                      <ChevronDown size={16} aria-hidden />
                    ) : (
                      <ChevronRight size={16} aria-hidden />
                    )}
                  </button>
                  {extrasExpanded ? (
                    <div
                      id={extrasPanelId}
                      className="tm-pack-extras-body"
                      role="group"
                      aria-label={t("packInstaller.extras")}
                    >
                      <p className="tm-tool-section-note tm-pack-extras-hint">
                        {t("packInstaller.extrasHint")}
                      </p>
                      {mobileShell ? null : (
                        <div className="tm-pack-extras-option">
                          <ToolCheckboxField
                            label={t("packInstaller.convertToLatestVersion")}
                            checked={convertToLatestVersion}
                            onChange={setConvertToLatestVersion}
                          />
                          {convertToLatestVersion ? (
                            <div className="tm-pack-extras-option-settings">
                              <ToolSelectField
                                label={t("packInstaller.convertPreviousVersion")}
                                value={convertGameVersion}
                                options={CONVERT_VERSION_OPTIONS}
                                onChange={setConvertGameVersion}
                              />
                              <p className="tm-tool-section-note">
                                {t("packInstaller.convertToLatestVersionHint")}
                              </p>
                            </div>
                          ) : null}
                        </div>
                      )}
                      <div className="tm-pack-extras-option">
                        <ToolCheckboxField
                          label={t("packInstaller.portPacks")}
                          checked={portPacks}
                          onChange={setPortPacks}
                        />
                        {portPacks ? (
                          <div className="tm-pack-extras-option-settings">
                            <ToolCheckboxField
                              label={t("packInstaller.portLowGraphics")}
                              checked={portLowGraphics}
                              onChange={setPortLowGraphics}
                            />
                            <p className="tm-tool-section-note">
                              {t("packInstaller.portPacksHint")}
                            </p>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
                <div className="tm-pack-plan-toolbar">
                  <button
                    type="button"
                    className="tm-pack-link-btn"
                    onClick={() => setAllEnabled(true)}
                    disabled={busy !== null}
                  >
                    {t("packInstaller.selectAll")}
                  </button>
                  <button
                    type="button"
                    className="tm-pack-link-btn"
                    onClick={() => setAllEnabled(false)}
                    disabled={busy !== null}
                  >
                    {t("packInstaller.selectNone")}
                  </button>
                  <span className="tm-pack-plan-count">
                    {t("packInstaller.unitsSelected", {
                      selected: plan.units.filter((u) => u.enabled).length,
                      total: plan.units.length,
                    })}
                  </span>
                </div>
                <div className="tm-pack-unit-list">
                  {plan.units.map((unit) => (
                    <InstallUnitRow
                      key={unit.id}
                      unit={unit}
                      selected={bridge.selectedUnit?.id === unit.id}
                      expanded={expandedUnitIds.has(unit.id)}
                      onToggleEnabled={(enabled) => toggleUnitEnabled(unit.id, enabled)}
                      onSelect={() => selectUnit(unit)}
                      onToggleExpand={() => toggleExpand(unit.id)}
                    />
                  ))}
                </div>
              </>
            )}
          </ToolSection>

          <ToolActionBar>
            <ToolGlassActionButton
              variant="run"
              className="tm-tool-run-btn"
              onClick={() => void runInstall()}
              disabled={
                busy !== null ||
                !plan ||
                !packIoReady ||
                installPlanHasInvalidPackMetadata(plan)
              }
            >
              {busy === "install" || busy === "discover" ? (
                <LoaderCircle size={16} className="tm-pack-spin" />
              ) : (
                <Check size={16} />
              )}
              {busy === "install" ? t("packInstaller.installing") : t("packInstaller.install")}
            </ToolGlassActionButton>
            {mobileMetadataRailButton}
          </ToolActionBar>
        </>
      ) : bridge.mode === "create" ? (
        <>
          <ToolSection
            title={t("packInstaller.createSection")}
            subtitle={t("packInstaller.createDescription")}
            icon={FolderPlus}
          >
            <ToolTextField
              label={t("packInstaller.folderName")}
              hint={t("packInstaller.folderNameHint")}
              value={folderName}
              onChange={(value) => {
                setFolderNameTouched(true);
                setFolderName(value);
              }}
              placeholder={t("packInstaller.folderNamePlaceholder")}
            />
            <p className="tm-tool-section-note">{t("packInstaller.createMetadataHint")}</p>
            <div
              className={`tm-pack-dropzone tm-pack-dropzone-compact${
                dropActive ? " tm-pack-dropzone-active" : ""
              }`}
              onDragOver={onHtmlDragOver}
              onDragLeave={onHtmlDragLeave}
              onDrop={onHtmlDrop}
            >
              <p className="tm-pack-dropzone-title">
                {mobileShell
                  ? t("packInstaller.mobileDropCreateHint")
                  : t("packInstaller.dropCreateHint")}
              </p>
              {mobileShell ? null : (
                <p className="tm-pack-dropzone-sub">{t("packInstaller.dropCreateHintSub")}</p>
              )}
              <div className="tm-pack-dropzone-actions">
                <button
                  type="button"
                  className="tm-tool-path-browse"
                  onClick={() => void browseCreateSourceFolder()}
                  disabled={busy !== null || !packIoReady}
                >
                  <FolderOpen size={15} />
                  {t("packInstaller.browseCreateSource")}
                </button>
                <button
                  type="button"
                  className="tm-tool-path-browse"
                  onClick={() => void browsePackPng()}
                  disabled={busy !== null || !packIoReady}
                >
                  {t("packInstaller.browsePackPng")}
                </button>
              </div>
            </div>
            {bridge.createSourceDir ? (
              <div className="tm-pack-source-bar">
                <span title={bridge.createSourceDir}>
                  {t("packInstaller.createSourceFolder")}
                  {": "}
                  {shortenPathForDisplay(bridge.createSourceDir)}
                </span>
                <button
                  type="button"
                  className="tm-pack-clear-btn"
                  onClick={clearCreateSourceDir}
                  disabled={busy !== null}
                >
                  <Trash2 size={14} />
                  {t("packInstaller.clear")}
                </button>
              </div>
            ) : null}
          </ToolSection>

          <ToolActionBar>
            <ToolGlassActionButton
              variant="run"
              className="tm-tool-run-btn"
              onClick={() => void runCreate()}
              disabled={
                busy !== null ||
                !packIoReady ||
                !isPackMetadataValid(bridge.createMetadata)
              }
            >
              {busy === "create" ? (
                <LoaderCircle size={16} className="tm-pack-spin" />
              ) : (
                <FolderPlus size={16} />
              )}
              {busy === "create" ? t("packInstaller.creating") : t("packInstaller.createPack")}
            </ToolGlassActionButton>
            {mobileMetadataRailButton}
            {createdPackDir && !mobileShell ? (
              <button
                type="button"
                className="tm-pack-secondary-btn"
                onClick={() => void openCreatedFolder()}
                disabled={busy !== null}
              >
                <FolderOpen size={15} />
                {t("packInstaller.openFolder")}
              </button>
            ) : null}
          </ToolActionBar>
        </>
      ) : browsedPack ? (
        <PackSpriteBrowser
          key={browsedPack.path}
          packDir={browsedPack.path}
          packTitle={installedPackTitle(browsedPack)}
          onClose={() => setBrowsedPack(null)}
        />
      ) : (
        <>
          <ToolSection
            title={t("packInstaller.librarySection")}
            subtitle={t("packInstaller.libraryDescription")}
            icon={Library}
          >
            <div className="tm-pack-library-toolbar">
              <p className="tm-pack-library-path" title={libraryPacksPath ?? undefined}>
                <span className="tm-pack-library-path-label">
                  {t("packInstaller.libraryPacksPath")}
                </span>
                <span>
                  {libraryPacksPath
                    ? mobileShell
                      ? basenameForDisplay(libraryPacksPath)
                      : shortenPathForDisplay(libraryPacksPath)
                    : "—"}
                </span>
              </p>
              <div className="tm-pack-library-toolbar-actions">
                <button
                  type="button"
                  className="tm-tool-path-browse"
                  onClick={() => void refreshLibrary()}
                  disabled={busy !== null || !packIoReady}
                >
                  <RefreshCw size={15} />
                  {t("packInstaller.libraryRefresh")}
                </button>
                {mobileShell ? null : (
                <button
                  type="button"
                  className="tm-tool-path-browse"
                  onClick={() => void openPacksFolder()}
                  disabled={busy !== null || !packIoReady}
                >
                  <FolderOpen size={15} />
                  {t("packInstaller.libraryOpenPacksFolder")}
                </button>
                )}
              </div>
            </div>

            {libraryPacks.length > 0 ? (
              <div className="tm-pack-library-search" ref={librarySearchRef}>
                <ToolTextField
                  label={t("packInstaller.librarySearch")}
                  value={librarySearch}
                  placeholder={t("packInstaller.librarySearchPlaceholder")}
                  onChange={setLibrarySearch}
                />
                {librarySearch ? (
                  <button
                    type="button"
                    className="tm-tool-path-browse"
                    onClick={() => {
                      setLibrarySearch("");
                      librarySearchRef.current?.querySelector("input")?.focus();
                    }}
                  >
                    {t("packInstaller.clear")}
                  </button>
                ) : null}
              </div>
            ) : null}

            {libraryPacks.length === 0 ? (
              <div className="tm-pack-library-empty">
                <p>{t("packInstaller.libraryEmpty")}</p>
                <p className="tm-tool-section-note">{t("packInstaller.libraryEmptyHint")}</p>
              </div>
            ) : shownLibraryPacks.length === 0 ? (
              <div className="tm-pack-library-empty" role="status">
                <p>{t("packInstaller.libraryNoMatch", { query: librarySearch.trim() })}</p>
              </div>
            ) : (
              <div className="tm-pack-library-grid">
                {shownLibraryPacks.map((pack) => {
                  const selected = bridge.libraryPack?.id === pack.id;
                  const preview = libraryPreviews[pack.id];
                  const author = pack.metadata?.author?.trim() || t("packInstaller.libraryNoAuthor");
                  const version = pack.metadata?.version?.trim() || "1.0.0";
                  return (
                    <div
                      key={pack.id}
                      className={`tm-pack-library-card${selected ? " selected" : ""}${
                        busy !== null ? " is-disabled" : ""
                      }`}
                    >
                      <PackLibraryDragSurface
                        as="div"
                        role="button"
                        tabIndex={busy !== null ? -1 : 0}
                        className="tm-pack-library-card-main"
                        pack={pack}
                        disabled={busy !== null}
                        onTap={() => {
                          void selectLibraryPack(pack);
                        }}
                        onKeyDown={(event) => {
                          if (busy !== null) {
                            return;
                          }
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            void selectLibraryPack(pack);
                          } else if (isContextMenuKey(event)) {
                            event.preventDefault();
                            openLibraryContextMenuAt(
                              pack,
                              contextMenuAtElement(event.currentTarget),
                            );
                          }
                        }}
                        onContextMenu={
                          mobileShell
                            ? undefined
                            : (event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                if (busy === null) {
                                  openLibraryContextMenuAt(pack, contextMenuAtPointer(event));
                                }
                              }
                        }
                        onTouchStart={
                          mobileShell
                            ? (event) => {
                                const touch = event.touches[0];
                                if (!touch) {
                                  return;
                                }
                                startLibraryLongPress(pack, {
                                  x: touch.clientX,
                                  y: touch.clientY,
                                  byKeyboard: false,
                                  opener: event.currentTarget,
                                });
                              }
                            : undefined
                        }
                        onTouchEnd={mobileShell ? clearLibraryLongPressTimer : undefined}
                        onTouchMove={mobileShell ? clearLibraryLongPressTimer : undefined}
                        onTouchCancel={mobileShell ? clearLibraryLongPressTimer : undefined}
                      >
                        <div className="tm-pack-library-preview">
                          {preview ? (
                            <img
                              className="tm-pack-library-thumb"
                              src={preview}
                              alt=""
                              draggable={false}
                            />
                          ) : (
                            <div className="tm-pack-library-thumb-missing" aria-hidden>
                              <PackageOpen size={28} strokeWidth={1.5} />
                            </div>
                          )}
                        </div>
                        <div className="tm-pack-library-title">{installedPackTitle(pack)}</div>
                        <div className="tm-pack-library-meta">
                          {t("packInstaller.libraryVersionAuthor", {
                            author,
                            version,
                          })}
                        </div>
                      </PackLibraryDragSurface>
                      {mobileShell ? (
                        <>
                          <button
                            type="button"
                            className="tm-pack-library-card-more"
                            aria-label={t("packInstaller.libraryMoreActionsAria")}
                            aria-haspopup="menu"
                            disabled={busy !== null}
                            onClick={(event) => {
                              event.stopPropagation();
                              const rect = event.currentTarget.getBoundingClientRect();
                              openLibraryContextMenuAt(pack, {
                                x: Math.min(rect.right, window.innerWidth - 8),
                                y: rect.bottom + 4,
                                byKeyboard: event.detail === 0,
                                opener: event.currentTarget,
                              });
                            }}
                          >
                            <MoreHorizontal size={18} aria-hidden />
                          </button>
                        </>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}

            {bridge.libraryPack && !librarySelectionHidden && !mobileShell ? (
              <div className="tm-pack-library-selection-actions">
                <button
                  type="button"
                  className="tm-pack-secondary-btn"
                  onClick={() => openSpriteBrowser(bridge.libraryPack!)}
                  disabled={busy !== null}
                >
                  <Images size={15} />
                  {t("packInstaller.libraryActionBrowseSprites")}
                </button>
                <button
                  type="button"
                  className="tm-pack-secondary-btn"
                  onClick={() => void openLibraryPackFolder(bridge.libraryPack!)}
                  disabled={busy !== null}
                >
                  <FolderOpen size={15} />
                  {t("packInstaller.libraryActionOpenFolder")}
                </button>
                <button
                  type="button"
                  className="tm-pack-secondary-btn"
                  aria-haspopup="menu"
                  onClick={(event) => {
                    setLibraryContextMenu({
                      pack: bridge.libraryPack!,
                      toolsOnly: true,
                      anchor: contextMenuOfButton(event),
                    });
                  }}
                  disabled={busy !== null}
                >
                  <Send size={15} />
                  {t("packInstaller.libraryActionSendToTool")}
                  <ChevronDown size={14} aria-hidden />
                </button>
                <button
                  type="button"
                  className="tm-pack-secondary-btn"
                  onClick={() => setLibraryActionPanel("convert")}
                  disabled={busy !== null}
                >
                  <WandSparkles size={15} />
                  {t("packInstaller.libraryActionConvert")}
                </button>
                <button
                  type="button"
                  className="tm-pack-secondary-btn"
                  onClick={() => setLibraryActionPanel("port")}
                  disabled={busy !== null}
                >
                  <Shuffle size={15} />
                  {t("packInstaller.libraryActionPort")}
                </button>
                <button
                  type="button"
                  className="tm-pack-secondary-btn"
                  onClick={() => openLibrarySplitPanel(bridge.libraryPack!)}
                  disabled={busy !== null}
                >
                  <Scissors size={15} />
                  {t("packInstaller.libraryActionSplit")}
                </button>
                <button
                  type="button"
                  className="tm-pack-secondary-btn"
                  onClick={() => void exportLibraryPack(bridge.libraryPack!)}
                  disabled={busy !== null}
                >
                  <FileArchive size={15} />
                  {t("packInstaller.libraryActionExportZip")}
                </button>
                <button
                  type="button"
                  className="tm-pack-secondary-btn"
                  onClick={() => setLibraryDuplicatePack(bridge.libraryPack)}
                  disabled={busy !== null}
                >
                  <Copy size={15} />
                  {t("packInstaller.libraryActionDuplicate")}
                </button>
                {bridge.libraryPack.previousVersion ? (
                  <button
                    type="button"
                    className="tm-pack-secondary-btn"
                    onClick={() => setLibraryRestorePack(bridge.libraryPack)}
                    disabled={busy !== null}
                  >
                    <History size={15} />
                    {t("packInstaller.libraryActionRestore")}
                  </button>
                ) : null}
              </div>
            ) : null}

            {libraryActionPanel && !librarySelectionHidden ? (
              <div
                className="tm-pack-library-action-panel"
                id={libraryActionPanelId}
                role="region"
                aria-label={
                  libraryActionPanel === "convert"
                    ? t("packInstaller.libraryConvertOptions")
                    : libraryActionPanel === "port"
                      ? t("packInstaller.libraryPortOptions")
                      : t("packInstaller.librarySplitOptions")
                }
              >
                {libraryActionPanel === "convert" && !mobileShell ? (
                  <>
                    <p className="tm-pack-library-action-title">
                      {t("packInstaller.libraryConvertOptions")}
                    </p>
                    <ToolSelectField
                      label={t("packInstaller.convertPreviousVersion")}
                      value={libraryConvertVersion}
                      options={CONVERT_VERSION_OPTIONS}
                      onChange={setLibraryConvertVersion}
                    />
                    <PackBackupModeField
                      tool="convertToNewVersion"
                      settings={shownPackBackupSettings}
                      hint={t("settings:packBackups.followsSettingsHint")}
                      disabled={busy !== null}
                      onChange={changePackBackupMode}
                    />
                    <div className="tm-pack-library-action-buttons">
                      <button
                        type="button"
                        className="tm-tool-run-btn"
                        onClick={() => void runLibraryOperation("convertToNewVersion")}
                        disabled={busy !== null}
                      >
                        <WandSparkles size={15} />
                        {t("packInstaller.libraryRunConvert")}
                      </button>
                      <button
                        type="button"
                        className="tm-pack-secondary-btn"
                        onClick={() => setLibraryActionPanel(null)}
                        disabled={busy !== null}
                      >
                        {t("packInstaller.libraryCancelOptions")}
                      </button>
                    </div>
                  </>
                ) : null}
                {libraryActionPanel === "port" ? (
                  <>
                    <p className="tm-pack-library-action-title">
                      {t("packInstaller.libraryPortOptions")}
                    </p>
                    <ToolCheckboxField
                      label={t("packInstaller.portLowGraphics")}
                      checked={libraryPortLowGraphics}
                      onChange={setLibraryPortLowGraphics}
                    />
                    <PackBackupModeField
                      tool="porterSplitter"
                      settings={shownPackBackupSettings}
                      hint={t("settings:packBackups.followsSettingsHint")}
                      disabled={busy !== null}
                      onChange={changePackBackupMode}
                    />
                    <div className="tm-pack-library-action-buttons">
                      <button
                        type="button"
                        className="tm-tool-run-btn"
                        onClick={() => void runLibraryOperation("porterSplitter")}
                        disabled={busy !== null}
                      >
                        <Shuffle size={15} />
                        {t("packInstaller.libraryRunPort")}
                      </button>
                      <button
                        type="button"
                        className="tm-pack-secondary-btn"
                        onClick={() => setLibraryActionPanel(null)}
                        disabled={busy !== null}
                      >
                        {t("packInstaller.libraryCancelOptions")}
                      </button>
                    </div>
                  </>
                ) : null}
                {libraryActionPanel === "split" ? (
                  <>
                    <p className="tm-pack-library-action-title">
                      {t("packInstaller.librarySplitOptions")}
                    </p>
                    <FolderPathField
                      label={t("packInstaller.librarySplitOutput")}
                      value={librarySplitOutputDir}
                      onChange={setLibrarySplitOutputDir}
                      pickFolder={pickLibrarySplitOutputFolder}
                      placeholder={t("packInstaller.librarySplitOutputPlaceholder")}
                      sandboxImported={isAppSandboxPath(librarySplitOutputDir)}
                    />
                    <p className="tm-tool-section-note">
                      {t("packInstaller.librarySplitOutputHint")}
                    </p>
                    <ToolNumberField
                      label={t("packInstaller.librarySplitConcurrency")}
                      hint={t("common.range1To64")}
                      value={librarySplitConcurrency}
                      min={1}
                      max={64}
                      onChange={setLibrarySplitConcurrency}
                    />
                    <div className="tm-pack-library-action-buttons">
                      <button
                        type="button"
                        className="tm-tool-run-btn"
                        onClick={() => void runLibraryOperation("splitter")}
                        disabled={busy !== null || !librarySplitOutputDir.trim()}
                      >
                        <Scissors size={15} />
                        {t("packInstaller.libraryRunSplit")}
                      </button>
                      <button
                        type="button"
                        className="tm-pack-secondary-btn"
                        onClick={() => setLibraryActionPanel(null)}
                        disabled={busy !== null}
                      >
                        {t("packInstaller.libraryCancelOptions")}
                      </button>
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </ToolSection>
        </>
      )}

      {bridge.mode === "library" && mobileMetadataRailButton ? (
        <ToolActionBar>{mobileMetadataRailButton}</ToolActionBar>
      ) : null}

      {libraryContextMenu ? (
        <OverlayPortal inline={mobileShell}>
          <PackLibraryContextMenu
            pack={libraryContextMenu.pack}
            anchor={libraryContextMenu.anchor}
            toolsOnly={libraryContextMenu.toolsOnly}
            disabled={busy !== null}
            mobileShell={mobileShell}
            onAction={handleLibraryContextAction}
            onSendToTool={(tool) => onSendToTool(tool, libraryContextMenu.pack.path)}
            onClose={() => setLibraryContextMenu(null)}
          />
        </OverlayPortal>
      ) : null}

      {libraryDuplicatePack ? (
        <DuplicatePackDialog
          packTitle={installedPackTitle(libraryDuplicatePack)}
          onDuplicate={(name) => void duplicateLibraryPack(libraryDuplicatePack, name)}
          onCancel={() => setLibraryDuplicatePack(null)}
        />
      ) : null}

      {libraryRestorePack?.previousVersion ? (
        <RestorePackDialog
          packTitle={installedPackTitle(libraryRestorePack)}
          version={libraryRestorePack.previousVersion}
          onRestore={() => void restoreLibraryPack(libraryRestorePack)}
          onCancel={() => setLibraryRestorePack(null)}
        />
      ) : null}

      {libraryDeleteConfirm ? (
        <OverlayPortal inline={mobileShell}>
          <div
            className="tm-icon-editor-confirm-dialog-backdrop"
            onClick={() => {
              if (busy === null) {
                setLibraryDeleteConfirm(null);
                setLibraryDeleteError(null);
              }
            }}
            role="presentation"
          >
            <div
              className="tm-icon-editor-confirm-dialog"
              role="dialog"
              aria-modal="true"
              aria-label={t("packInstaller.libraryDeleteConfirmAria")}
              onClick={(event) => event.stopPropagation()}
            >
              <h3>{t("packInstaller.libraryDeleteConfirmTitle")}</h3>
              <p>
                {t("packInstaller.libraryDeleteConfirmDescription", {
                  name: installedPackTitle(libraryDeleteConfirm),
                })}
              </p>
              {libraryDeleteError ? (
                <p className="tm-tool-inline-error" role="alert">
                  {libraryDeleteError}
                </p>
              ) : null}
              <div className="tm-icon-editor-confirm-dialog-actions">
                <button
                  type="button"
                  onClick={() => {
                    setLibraryDeleteConfirm(null);
                    setLibraryDeleteError(null);
                  }}
                  disabled={busy !== null}
                >
                  {t("common:cancel")}
                </button>
                <button
                  type="button"
                  className="tm-icon-editor-confirm-dialog-primary tm-pack-library-delete-confirm"
                  onClick={() => void confirmDeleteLibraryPack()}
                  disabled={busy !== null}
                >
                  {busy === "library" ? (
                    <LoaderCircle size={14} className="tm-pack-spin" />
                  ) : (
                    <Trash2 size={14} />
                  )}
                  {t("packInstaller.libraryActionDelete")}
                </button>
              </div>
            </div>
          </div>
        </OverlayPortal>
      ) : null}

      {statusMessage &&
      busy !== "install" &&
      busy !== "create" &&
      (busy !== "library" || statusTone === "error") &&
      busy !== "librarySave" &&
      !(mobileShell && !geometryDashFound && statusTone === "error") ? (
        <div className={`tm-pack-status tm-pack-status-${statusTone}`} role="status">
          {busy ? <LoaderCircle size={15} className="tm-pack-spin" /> : null}
          <div>
            <p>{statusMessage}</p>
          </div>
        </div>
      ) : null}
    </ToolPage>
  );
}
