import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  AlertCircle,
  Palette,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Copy,
  Cpu,
  Database,
  Download,
  Files,
  FolderOutput,
} from "lucide-react";
import "./App.css";
import "./styles/path-shell.css";
import "./styles/tool-components.css";
import "./styles/tool-chrome.css";
import "./styles/tool-page-batch.css";
import "./styles/tool-page-geode-recolor.css";
import "./styles/tool-page-icon-editor.css";
import "./styles/tool-page-particle.css";
import "./styles/tool-page-pack.css";
import "./styles/tool-page-app.css";
import "./styles/mobile-shell.css";
import {
  OperationProgress,
  OperationReport,
  OperationRequest,
  DEFAULT_UPSCALER_MODEL,
} from "./domain/operations";
import type {
  GeodeButtonsOptions,
  UpscalerTargetGraphics,
} from "./domain/operations";
import {
  defaultMenuRecolorOptions,
  type MenuRecolorOptions,
} from "./domain/menuRecolor";
import {
  DEFAULT_PACK_INSTALLER_BRIDGE,
  type PackInstallerBridge,
} from "./domain/packInstaller";
import {
  getPhaseDefaults,
  isTauriRuntime,
  requestOperationCancel,
  runOperation,
} from "./services/tauriOperations";
import { GlowMakerToolPanel } from "./components/tools/GlowMakerToolPanel";
import { MergerToolPanel } from "./components/tools/MergerToolPanel";
import { PorterToolPanel } from "./components/tools/PorterToolPanel";
import { UpscalerToolPanel } from "./components/tools/UpscalerToolPanel";
import { SplitterToolPanel } from "./components/tools/SplitterToolPanel";
import { ConvertToNewVersionToolPanel } from "./components/tools/ConvertToNewVersionToolPanel";
import { IconEditorToolPanel } from "./components/tools/IconEditorToolPanel";
import { RandomizerToolPanel } from "./components/tools/RandomizerToolPanel";
import { GeodeButtonsToolPanel } from "./components/tools/GeodeButtonsToolPanel";
import { MenuRecolorToolPanel } from "./components/tools/MenuRecolorToolPanel";
import { ParticleEditorToolPanel } from "./components/tools/ParticleEditorToolPanel";
import { SettingsToolPanel } from "./components/tools/SettingsToolPanel";
import {
  TexturePackInstallerToolPanel,
  type PackInstallerSidebarActions,
} from "./components/tools/TexturePackInstallerToolPanel";
import { PackInstallerMetadataSidebar } from "./components/tools/PackInstallerMetadataSidebar";
import { useShellPanelTransition } from "./hooks/useShellPanelTransition";
import { MobileHome } from "./components/mobile/MobileHome";
import { MobileSheet } from "./components/mobile/MobileSheet";
import { MobileToolTop } from "./components/mobile/MobileToolTop";
import { ShellBackdrop } from "./components/ShellBackdrop";
import { PathHome } from "./components/path/PathHome";
import { PathDock, type PathDockTarget } from "./components/path/PathDock";
import { TranslationQualityNotice } from "./components/TranslationQualityNotice";
import { CopyrightDialog } from "./components/CopyrightDialog";
import { AboutToolPanel } from "./components/tools/AboutToolPanel";
import { ToolTop } from "./components/tools/chrome/ToolTop";
import { ToolEmblem } from "./components/tools/chrome/ToolEmblem";
import { ToolLastRunContext } from "./components/tools/chrome/ToolStatStrip";
import { SectionOrnaments } from "./components/tools/chrome/SectionOrnaments";
import { ToolRailSlotContext } from "./components/tools/chrome/ToolRailSlot";
import { toolChromeMeta, type ChromePageId } from "./components/tools/chrome/toolChromeMeta";
import { OnboardingFlow } from "./components/OnboardingFlow";
import { AppUpdateBanner } from "./components/AppUpdateBanner";
import { AndroidGeodeAccessBanner } from "./components/tools/AndroidGeodeAccessBanner";
import {
  allAppBackgroundOptions,
  APP_BACKGROUND_RANDOM,
  DEFAULT_APP_BACKGROUND_OPACITY,
} from "./config/appBackground";
import { APP_VERSION } from "./config/appMeta";
import {
  isUpcomingTool,
  isDesktopOnlyTool,
  type AppToolId,
} from "./config/toolNavigation";
import { DEFAULT_HOME_PREVIEW_TOOL } from "./config/pathHome";
import {
  buildIssuesCsvFromReport,
  copyTextToClipboard,
  downloadTextFile,
  groupReportIssues,
  issuesCsvFileName,
} from "./utils/reportIssuesCsv";
import {
  redactAbsolutePathsInText,
  shortenPathForDisplay,
} from "./utils/pathDisplay";
import convertVersionMap from "./config/convertVersionMap.json";
import type { AppLanguage, AppSettingsView } from "./domain/settings";
import {
  CURRENT_ONBOARDING_VERSION,
  DEFAULT_APP_SETTINGS_VIEW,
  MOBILE_ONBOARDING_VERSION,
  requiredOnboardingVersion,
} from "./domain/settings";
import {
  addCustomAppBackground,
  clearGeometryDashDir,
  getAppSettings,
  openPathInOs,
  redetectGeometryDashDir,
  regenerateSpriteIndex,
  removeCustomAppBackground,
  saveAppSettings,
  setGeometryDashDir,
} from "./services/tauriSettings";
import {
  checkForAppUpdate,
  getAppPackageVersion,
  type AvailableAppUpdate,
} from "./services/tauriUpdater";
import { applyTheme, setStoredTheme, type AppTheme } from "./utils/theme";
import {
  isAndroidPlatform,
  isDesktopPlatform,
  isMobileShell,
  isSimulateUpdateEnabled,
} from "./utils/platform";
import { consumeSuppressNextMobilePopState } from "./utils/mobileHistory";
import {
  exportDirectoryAsZip,
} from "./services/tauriMobileFs";
import { pickUserFolder, pickUserSaveFile, finalizeUserSave } from "./services/tauriPicker";
import { changeAppLanguage } from "./i18n";
import { resolveInitialAppLanguage } from "./i18n/languages";
import type { PickFolderOptions } from "./components/tools/types";

type PrimaryTool =
  | "home"
  | "settings"
  | "about"
  | "iconEditor"
  | "splitter"
  | "porter"
  | "merger"
  | "randomizer"
  | "convertToNewVersion"
  | "glowMaker"
  | "geodeButtons"
  | "menuRecolor"
  | "texturePackInstaller"
  | "particleEditor"
  | "upscaler";

type Rgb = [number, number, number];

const PROGRESS_COLOR_STOPS: Rgb[] = [
  [87, 182, 255],
  [77, 218, 255],
  [92, 241, 208],
  [129, 242, 146],
  [255, 209, 112],
];

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const interpolateProgressColor = (ratio: number): Rgb => {
  const normalized = clamp01(ratio);
  const segmentCount = PROGRESS_COLOR_STOPS.length - 1;
  const scaled = normalized * segmentCount;
  const segmentIndex = Math.min(segmentCount - 1, Math.floor(scaled));
  const t = scaled - segmentIndex;
  const from = PROGRESS_COLOR_STOPS[segmentIndex];
  const to = PROGRESS_COLOR_STOPS[segmentIndex + 1];
  return [
    Math.round(lerp(from[0], to[0], t)),
    Math.round(lerp(from[1], to[1], t)),
    Math.round(lerp(from[2], to[2], t)),
  ];
};

const rgbCss = ([r, g, b]: Rgb): string => `rgb(${r} ${g} ${b})`;
const rgbaCss = ([r, g, b]: Rgb, alpha: number): string =>
  `rgb(${r} ${g} ${b} / ${clamp01(alpha)})`;

const operationWorkRatio = (progress: OperationProgress): number => {
  if (progress.spritesTotal > 0) {
    return clamp01(progress.spritesCompleted / progress.spritesTotal);
  }
  if ((progress.plistsTotal ?? 0) > 0) {
    return clamp01((progress.plistsCompleted ?? 0) / (progress.plistsTotal ?? 1));
  }
  return 0;
};

const formatEtaDuration = (ms: number): string => {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return seconds > 0
      ? `${hours}h ${minutes}m ${seconds}s`
      : `${hours}h ${minutes}m`;
  }
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
};

const estimateRemainingMs = (
  startedAt: number,
  sampledAt: number,
  now: number,
  ratio: number,
): number | null => {
  if (ratio <= 0) {
    return null;
  }
  const sample = Math.max(sampledAt, startedAt);
  const clock = Math.max(now, sample);
  const elapsed = clock - startedAt;
  if (elapsed < 800) {
    return null;
  }
  return Math.max(0, elapsed * ((1 - ratio) / ratio));
};
const CONVERT_VERSION_OPTIONS = Object.keys(convertVersionMap);
const DEFAULT_SHEET_CONCURRENCY = 5;
const REPORT_COLLAPSED_STORAGE_KEY = "texture-manager-2.report-collapsed";
/** Longest Path home entrance animation (mock playEnter hold) before the class is removed. */
const PATH_HOME_ENTRANCE_MS = 1400;
function readStoredCollapsed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

/** The open tool's id, or null on Home / Settings / About. */
function toolIdOf(tool: PrimaryTool): AppToolId | null {
  return tool === "home" || tool === "settings" || tool === "about" ? null : tool;
}

function App() {
  const { t } = useTranslation();
  const [selectedTool, setSelectedTool] = useState<PrimaryTool>("home");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [isCancelHovered, setIsCancelHovered] = useState(false);
  const [overlayState, setOverlayState] = useState<
    "working" | "success" | "warning" | "error"
  >("working");
  const [operationProgress, setOperationProgress] =
    useState<OperationProgress | null>(null);
  const operationStartedAtRef = useRef<number | null>(null);
  const lastProgressAtRef = useRef<number | null>(null);
  const lastRemainingMsRef = useRef<number | null>(null);
  const [etaNow, setEtaNow] = useState(0);
  const [report, setReport] = useState<OperationReport | null>(null);
  const [isReportCollapsed, setIsReportCollapsed] = useState(() =>
    readStoredCollapsed(REPORT_COLLAPSED_STORAGE_KEY),
  );
  const [menuRecolorRailTab, setMenuRecolorRailTab] = useState<"channels" | "output">("channels");
  const [isCopyrightOpen, setIsCopyrightOpen] = useState(false);
  /** PC Path home: tool previewed in its card (hover / focus); reset on every return Home. */
  const [homePreviewTool, setHomePreviewTool] = useState<AppToolId>(DEFAULT_HOME_PREVIEW_TOOL);
  /** First Path home paint plays the entrance stagger once per session. */
  const [pathEntering, setPathEntering] = useState(true);
  const mobileShell = isMobileShell();
  /** PC rail slot element (Glow Maker portals its Preview above the report console). */
  const [railSlot, setRailSlot] = useState<HTMLElement | null>(null);
  /** Tool whose run produced `report`, for the stat strip's "Last run" cell. */
  const [reportTool, setReportTool] = useState<PrimaryTool | null>(null);
  /** Android: the report / pack-details sheet (fixed overlay over the tool page). */
  const [mobileSideOpen, setMobileSideOpen] = useState(false);
  const mobileSideOpenRef = useRef(mobileSideOpen);
  mobileSideOpenRef.current = mobileSideOpen;
  const openMobileSideRail = useCallback((): void => {
    if (!mobileSideOpenRef.current) {
      window.history.pushState({ tm: "drawer" }, "");
    }
    setMobileSideOpen(true);
  }, []);
  const closeMobileSideRail = useCallback((): void => {
    if (mobileSideOpenRef.current) {
      window.history.back();
    }
  }, []);
  const [appSettings, setAppSettings] = useState<AppSettingsView>(
    DEFAULT_APP_SETTINGS_VIEW,
  );
  const [settingsHydrated, setSettingsHydrated] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const [appVersion, setAppVersion] = useState(APP_VERSION);
  const [availableUpdate, setAvailableUpdate] =
    useState<AvailableAppUpdate | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [updateCheckBusy, setUpdateCheckBusy] = useState(false);
  const [updateStatusMessage, setUpdateStatusMessage] = useState<string | null>(
    null,
  );
  const [updateStatusTone, setUpdateStatusTone] = useState<
    "success" | "warning" | "danger" | "info" | "neutral" | null
  >(null);
  const updateCheckBusyRef = useRef(false);
  /** While set, applySettingsView must not clobber a newer in-flight opacity drag. */
  const optimisticBackgroundOpacityRef = useRef<number | null>(null);
  const backgroundOpacitySaveTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const reportPanelTransition = useShellPanelTransition(setIsReportCollapsed);
  const menuRecolorWasActive = useRef(false);

  useEffect(() => {
    const active = selectedTool === "menuRecolor";
    if (active && !menuRecolorWasActive.current) {
      setMenuRecolorRailTab("channels");
      // Android keeps the color controls in the page's Color sheet (SPEC §5.5).
      if (!mobileShell && isReportCollapsed) {
        reportPanelTransition.expand();
      }
    }
    menuRecolorWasActive.current = active;
  }, [
    isReportCollapsed,
    mobileShell,
    reportPanelTransition.expand,
    selectedTool,
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem(REPORT_COLLAPSED_STORAGE_KEY, String(isReportCollapsed));
    } catch {
      // Ignore storage failures in restricted environments.
    }
  }, [isReportCollapsed]);

  const [splitterInputDir, setSplitterInputDir] = useState("");
  const [splitterOutputDir, setSplitterOutputDir] = useState("");
  const [splitterSkipIcons, setSplitterSkipIcons] = useState(false);
  const [splitterSheetConcurrency, setSplitterSheetConcurrency] = useState(
    DEFAULT_SHEET_CONCURRENCY,
  );

  const [porterInputDir, setPorterInputDir] = useState("");
  const [porterOutputDir, setPorterOutputDir] = useState("");
  const [porterLowPort, setPorterLowPort] = useState(false);
  const [porterSheetConcurrency, setPorterSheetConcurrency] = useState(
    DEFAULT_SHEET_CONCURRENCY,
  );

  const [upscalerInputDir, setUpscalerInputDir] = useState("");
  const [upscalerOutputDir, setUpscalerOutputDir] = useState("");
  const [upscalerTargetGraphics, setUpscalerTargetGraphics] =
    useState<UpscalerTargetGraphics>("uhd");
  const [upscalerConvertToLatest, setUpscalerConvertToLatest] = useState(false);
  const [upscalerGameVersion, setUpscalerGameVersion] = useState<string>(() => {
    if (CONVERT_VERSION_OPTIONS.includes("2.2")) {
      return "2.2";
    }
    return CONVERT_VERSION_OPTIONS[0] ?? "";
  });
  const [upscalerSheetConcurrency, setUpscalerSheetConcurrency] = useState(1);
  const [upscalerGlowThickness, setUpscalerGlowThickness] = useState(4);
  const [upscalerGlowTolerance, setUpscalerGlowTolerance] = useState(32);

  const [mergerInputDir, setMergerInputDir] = useState("");
  const [mergerOutputDir, setMergerOutputDir] = useState("");
  const [mergerIncludeOutsideFiles, setMergerIncludeOutsideFiles] = useState(false);
  const [mergerSheetConcurrency, setMergerSheetConcurrency] = useState(
    DEFAULT_SHEET_CONCURRENCY,
  );

  const [convertInputDir, setConvertInputDir] = useState("");
  const [convertOutputDir, setConvertOutputDir] = useState("");
  const [convertGameVersion, setConvertGameVersion] = useState<string>(() => {
    if (CONVERT_VERSION_OPTIONS.includes("2.2")) {
      return "2.2";
    }
    return CONVERT_VERSION_OPTIONS[0] ?? "";
  });
  const [convertSheetConcurrency, setConvertSheetConcurrency] = useState(
    DEFAULT_SHEET_CONCURRENCY,
  );
  const [randomizerInputDir, setRandomizerInputDir] = useState("");
  const [randomizerOutputDir, setRandomizerOutputDir] = useState("");
  const [randomizerSeed, setRandomizerSeed] = useState("");

  const [glowInputDir, setGlowInputDir] = useState("");
  const [glowOutputDir, setGlowOutputDir] = useState("");
  const [glowThickness, setGlowThickness] = useState(4);
  const [glowTolerance, setGlowTolerance] = useState(6);
  const [glowRainbow, setGlowRainbow] = useState(false);
  const [glowCompositeLayers, setGlowCompositeLayers] = useState(true);

  const [geodeButtonsInputDir, setGeodeButtonsInputDir] = useState("");
  const [geodeButtonsOutputDir, setGeodeButtonsOutputDir] = useState("");
  const [menuRecolorInputDir, setMenuRecolorInputDir] = useState("");
  const [menuRecolorOutputDir, setMenuRecolorOutputDir] = useState("");
  const [menuRecolorOptions, setMenuRecolorOptions] = useState<MenuRecolorOptions>(
    defaultMenuRecolorOptions,
  );
  const [geodeButtonsOptions, setGeodeButtonsOptions] = useState<GeodeButtonsOptions>(() => ({
    sheetStem: "BlankSheet-uhd",
    templates: {
      familyTemplates: {} as Record<string, string>,
      tabSelected: null as string | null,
      tabUnselected: null as string | null,
      tabUnselectedDark: null as string | null,
    },
    variantRules: [
      { variant: "primary", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "secondary", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "darkAqua", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "darkPurple", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "gray", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "error", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "info", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
      { variant: "pink", hsv: { hueDeg: 0, satDelta: 0, valDelta: 0 } },
    ],
    familyVariantRules: null,
    sheetConcurrency: 1,
  }));

  const [packInstallerBridge, setPackInstallerBridge] = useState<PackInstallerBridge>(
    DEFAULT_PACK_INSTALLER_BRIDGE,
  );
  const [packInstallerSidebarActions, setPackInstallerSidebarActions] =
    useState<PackInstallerSidebarActions | null>(null);

  useEffect(() => {
    const loadDefaults = async (): Promise<void> => {
      try {
        const settings = await getAppSettings();
        const language = resolveInitialAppLanguage({
          persistedLanguage: settings.language,
          onboardingComplete:
            settings.onboardingVersion >= requiredOnboardingVersion(mobileShell),
        });
        const resolvedSettings =
          settings.language === language ? settings : { ...settings, language };
        await changeAppLanguage(language);
        setAppSettings(resolvedSettings);
        applyTheme(settings.theme);
        setStoredTheme(settings.theme);
        const version = await getAppPackageVersion();
        setAppVersion(version);

        const response = await getPhaseDefaults();
        const concurrency = settings.defaultSheetConcurrency;
        setSplitterSheetConcurrency(
          response.splitter.sheetConcurrency || concurrency,
        );
        setSplitterSkipIcons(response.splitter.skipIcons ?? false);
        setPorterSheetConcurrency(
          response.porter.sheetConcurrency || concurrency,
        );
        setUpscalerTargetGraphics(response.upscaler?.targetGraphics ?? "uhd");
        setUpscalerConvertToLatest(response.upscaler?.convertToLatest ?? false);
        if (response.upscaler?.gameVersion) {
          setUpscalerGameVersion(response.upscaler.gameVersion);
        }
        setUpscalerSheetConcurrency(1);
        if (typeof response.upscaler?.glowThickness === "number") {
          setUpscalerGlowThickness(response.upscaler.glowThickness);
        }
        if (typeof response.upscaler?.glowTolerance === "number") {
          setUpscalerGlowTolerance(response.upscaler.glowTolerance);
        }
        setMergerSheetConcurrency(
          response.merger.sheetConcurrency || concurrency,
        );
        setConvertSheetConcurrency(
          response.convertToNewVersion.sheetConcurrency || concurrency,
        );
      } catch (error) {
        setLoadError(
          error instanceof Error
            ? error.message
            : t("errors:defaults.loadFailed"),
        );
      } finally {
        setSettingsHydrated(true);
      }
    };

    loadDefaults().catch((error: unknown) => {
      const message =
        error instanceof Error
          ? error.message
          : t("errors:defaults.unexpectedLoadFailure");
      setLoadError(message);
      setSettingsHydrated(true);
    });
  }, []);

  const applySettingsView = useCallback((view: AppSettingsView): void => {
    setAppSettings((prev) => {
      if (prev.theme !== view.theme) {
        applyTheme(view.theme);
        setStoredTheme(view.theme);
      }
      if (prev.language !== view.language) {
        void changeAppLanguage(view.language);
      }
      const optimisticOpacity = optimisticBackgroundOpacityRef.current;
      if (optimisticOpacity !== null) {
        const sameOpacity =
          Math.round(view.appBackgroundOpacity * 100) ===
          Math.round(optimisticOpacity * 100);
        if (sameOpacity) {
          optimisticBackgroundOpacityRef.current = null;
          return view;
        }
        return { ...view, appBackgroundOpacity: optimisticOpacity };
      }
      return view;
    });
    setSplitterSheetConcurrency(view.defaultSheetConcurrency);
    setPorterSheetConcurrency(view.defaultSheetConcurrency);
    setMergerSheetConcurrency(view.defaultSheetConcurrency);
    setConvertSheetConcurrency(view.defaultSheetConcurrency);
  }, []);

  useEffect(() => {
    return () => {
      if (backgroundOpacitySaveTimerRef.current !== null) {
        clearTimeout(backgroundOpacitySaveTimerRef.current);
      }
    };
  }, []);

  const runSettingsAction = useCallback(
    async (
      action: () => Promise<AppSettingsView>,
      options?: { blockUi?: boolean; applyResult?: boolean },
    ): Promise<void> => {
      const blockUi = options?.blockUi ?? true;
      const applyResult = options?.applyResult ?? true;
      setSettingsError(null);
      if (blockUi) {
        setSettingsBusy(true);
      }
      try {
        const view = await action();
        if (applyResult) {
          applySettingsView(view);
        }
      } catch (error) {
        setSettingsError(
          error instanceof Error ? error.message : String(error),
        );
      } finally {
        if (blockUi) {
          setSettingsBusy(false);
        }
      }
    },
    [applySettingsView],
  );

  const pickFolder = async (
    assign: (path: string) => void,
    options?: PickFolderOptions,
  ): Promise<void> => {
    if (!isTauriRuntime()) {
      setRunError(t("errors:runtime.folderPickerUnavailable"));
      return;
    }
    try {
      const selected = await pickUserFolder({
        title: t("common:selectFolder"),
        importToSandbox: options?.importToSandbox ?? false,
      });
      if (selected) {
        assign(selected);
      }
    } catch (error) {
      setRunError(
        error instanceof Error
          ? error.message
          : t("errors:runtime.importFailed"),
      );
    }
  };

  const runOnboardingAction = useCallback(
    async (action: () => Promise<AppSettingsView>): Promise<void> => {
      setOnboardingError(null);
      setOnboardingBusy(true);
      try {
        const view = await action();
        applySettingsView(view);
      } catch (error) {
        setOnboardingError(
          error instanceof Error ? error.message : String(error),
        );
      } finally {
        setOnboardingBusy(false);
      }
    },
    [applySettingsView],
  );

  const completeOnboarding = useCallback(
    async (choices: { language: AppLanguage; theme: AppTheme }): Promise<void> => {
      setOnboardingError(null);
      setOnboardingBusy(true);
      try {
        applyTheme(choices.theme);
        setStoredTheme(choices.theme);
        await changeAppLanguage(choices.language);
        const view = await saveAppSettings({
          language: choices.language,
          theme: choices.theme,
          onboardingVersion: mobileShell
            ? MOBILE_ONBOARDING_VERSION
            : CURRENT_ONBOARDING_VERSION,
        });
        applySettingsView(view);
      } catch (error) {
        setOnboardingError(
          error instanceof Error ? error.message : String(error),
        );
      } finally {
        setOnboardingBusy(false);
      }
    },
    [applySettingsView, mobileShell],
  );

  const handleLanguageChange = useCallback(
    async (language: AppLanguage): Promise<void> => {
      const previousLanguage = appSettings.language;
      if (language === previousLanguage) {
        return;
      }
      setSettingsError(null);
      setAppSettings((previous) => ({ ...previous, language }));
      await changeAppLanguage(language);
      try {
        const view = await saveAppSettings({ language });
        applySettingsView(view);
      } catch (error) {
        await changeAppLanguage(previousLanguage);
        setAppSettings((previous) => ({
          ...previous,
          language: previousLanguage,
        }));
        setSettingsError(
          t("settings:saveFailed", {
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    },
    [appSettings.language, applySettingsView, t],
  );

  const needsOnboarding =
    settingsHydrated &&
    appSettings.onboardingVersion < requiredOnboardingVersion(mobileShell);

  useEffect(() => {
    // Let the first PC Path home paint finish its entrance, then never replay it.
    if (!pathEntering || !settingsHydrated || needsOnboarding || mobileShell) {
      return;
    }
    const timer = window.setTimeout(() => setPathEntering(false), PATH_HOME_ENTRANCE_MS);
    return () => window.clearTimeout(timer);
  }, [mobileShell, needsOnboarding, pathEntering, settingsHydrated]);

  const runUpdateCheck = useCallback(
    async (options?: { silent?: boolean }): Promise<void> => {
      const silent = options?.silent ?? false;
      if (updateCheckBusyRef.current) {
        return;
      }
      updateCheckBusyRef.current = true;
      setUpdateCheckBusy(true);
      if (!silent) {
        setUpdateStatusMessage(t("settings:updates.checking"));
        setUpdateStatusTone("info");
      }
      try {
        const result = await checkForAppUpdate();
        switch (result.status) {
          case "unsupported":
            setAvailableUpdate(null);
            setUpdateStatusMessage(t("settings:updates.unsupported"));
            setUpdateStatusTone("warning");
            break;
          case "upToDate":
            setAvailableUpdate(null);
            setAppVersion(result.currentVersion);
            setUpdateStatusMessage(
              t("settings:updates.upToDate", { version: result.currentVersion }),
            );
            setUpdateStatusTone("success");
            break;
          case "available":
            setAvailableUpdate(result.update);
            setUpdateBannerDismissed(false);
            setAppVersion(result.update.currentVersion);
            setUpdateStatusMessage(
              t("settings:updates.available", {
                version: result.update.version,
                current: result.update.currentVersion,
              }),
            );
            setUpdateStatusTone("info");
            break;
          case "error":
            setAvailableUpdate(null);
            setAppVersion(result.currentVersion);
            if (silent) {
              setUpdateStatusMessage(null);
              setUpdateStatusTone(null);
            } else {
              setUpdateStatusMessage(
                t("settings:updates.checkFailed", { error: result.message }),
              );
              setUpdateStatusTone("danger");
            }
            break;
          default: {
            const _exhaustive: never = result;
            void _exhaustive;
            break;
          }
        }
      } catch (error) {
        setAvailableUpdate(null);
        if (silent) {
          setUpdateStatusMessage(null);
          setUpdateStatusTone(null);
        } else {
          const message = error instanceof Error ? error.message : String(error);
          setUpdateStatusMessage(
            t("settings:updates.checkFailed", { error: message }),
          );
          setUpdateStatusTone("danger");
        }
      } finally {
        updateCheckBusyRef.current = false;
        setUpdateCheckBusy(false);
      }
    },
    [t],
  );

  useEffect(() => {
    const canAutoCheckUpdates =
      isSimulateUpdateEnabled() ||
      (isTauriRuntime() && (isDesktopPlatform() || isAndroidPlatform()));
    if (!settingsHydrated || needsOnboarding || !canAutoCheckUpdates) {
      return;
    }
    const timer = window.setTimeout(() => {
      void runUpdateCheck({ silent: true });
    }, 1500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [settingsHydrated, needsOnboarding, runUpdateCheck]);

  // ADR-003: batch run_operation vs dedicated invokes. See docs/adrs/003-batch-vs-dedicated-invokes.md
  const executeSelectedOperation = async (): Promise<void> => {
    setRunError(null);
    setReport(null);

    let request: OperationRequest | null = null;

    if (selectedTool === "splitter") {
      if (!splitterInputDir || !splitterOutputDir) {
        setRunError(t("errors:validation.splitterPathsRequired"));
        return;
      }
      request = {
        kind: "splitter",
        inputDir: splitterInputDir,
        outputDir: splitterOutputDir,
        options: {
          type: "splitter",
          sheetConcurrency: splitterSheetConcurrency,
          skipIcons: splitterSkipIcons,
        },
      };
    }

    if (selectedTool === "porter") {
      if (!porterInputDir || !porterOutputDir) {
        setRunError(t("errors:validation.porterPathsRequired"));
        return;
      }

      request = {
        kind: "porterSplitter",
        inputDir: porterInputDir,
        outputDir: porterOutputDir,
        options: {
          type: "porterSplitter",
          lowPort: porterLowPort,
          dimensions: null,
          sheetConcurrency: porterSheetConcurrency,
        },
      };
    }

    if (selectedTool === "upscaler") {
      if (!upscalerInputDir || !upscalerOutputDir) {
        setRunError(t("errors:validation.upscalerPathsRequired"));
        return;
      }
      if (upscalerConvertToLatest && !upscalerGameVersion.trim()) {
        setRunError(t("errors:validation.upscalerVersionRequired"));
        return;
      }
      request = {
        kind: "upscaler",
        inputDir: upscalerInputDir,
        outputDir: upscalerOutputDir,
        options: {
          type: "upscaler",
          model: DEFAULT_UPSCALER_MODEL,
          targetGraphics: upscalerTargetGraphics,
          convertToLatest: upscalerConvertToLatest,
          gameVersion: upscalerGameVersion,
          sheetConcurrency: upscalerSheetConcurrency,
          glowThickness: Math.min(128, Math.max(1, upscalerGlowThickness)),
          glowTolerance: Math.min(255, Math.max(0, upscalerGlowTolerance)),
        },
      };
    }

    if (selectedTool === "merger") {
      if (!mergerInputDir || !mergerOutputDir) {
        setRunError(t("errors:validation.mergerPathsRequired"));
        return;
      }
      request = {
        kind: "merger",
        inputDir: mergerInputDir,
        outputDir: mergerOutputDir,
        options: {
          type: "merger",
          includeOutsidePlistFiles: mergerIncludeOutsideFiles,
          dimensions: null,
          sheetConcurrency: mergerSheetConcurrency,
        },
      };
    }

    if (selectedTool === "glowMaker") {
      if (!glowInputDir || !glowOutputDir) {
        setRunError(t("errors:validation.glowMakerPathsRequired"));
        return;
      }
      request = {
        kind: "glowMaker",
        inputDir: glowInputDir,
        outputDir: glowOutputDir,
        options: {
          type: "glowMaker",
          thickness: Math.min(128, Math.max(1, glowThickness)),
          tolerance: Math.min(255, Math.max(0, glowTolerance)),
          dimensions: null,
          rainbowGlow: glowRainbow,
          compositeLayers: glowCompositeLayers,
        },
      };
    }

    if (selectedTool === "convertToNewVersion") {
      if (!convertInputDir || !convertOutputDir) {
        setRunError(t("errors:validation.convertPathsRequired"));
        return;
      }
      if (!convertGameVersion.trim()) {
        setRunError(t("errors:validation.convertVersionRequired"));
        return;
      }
      request = {
        kind: "convertToNewVersion",
        inputDir: convertInputDir,
        outputDir: convertOutputDir,
        options: {
          type: "convertToNewVersion",
          gameVersion: convertGameVersion.trim(),
          sheetConcurrency: convertSheetConcurrency,
        },
      };
    }
    if (selectedTool === "randomizer") {
      if (!randomizerInputDir || !randomizerOutputDir) {
        setRunError(t("errors:validation.randomizerPathsRequired"));
        return;
      }
      request = {
        kind: "randomizer",
        inputDir: randomizerInputDir,
        outputDir: randomizerOutputDir,
        options: {
          type: "randomizer",
          seed: randomizerSeed.trim() ? randomizerSeed.trim() : null,
        },
      };
    }

    if (selectedTool === "geodeButtons") {
      if (!geodeButtonsInputDir.trim() || !geodeButtonsOutputDir.trim()) {
        setRunError(t("errors:validation.geodeButtonsPathsRequired"));
        return;
      }
      request = {
        kind: "geodeButtons",
        inputDir: geodeButtonsInputDir,
        outputDir: geodeButtonsOutputDir,
        options: {
          type: "geodeButtons",
          ...geodeButtonsOptions,
        },
      };
    }

    if (selectedTool === "menuRecolor") {
      if (!menuRecolorInputDir.trim() || !menuRecolorOutputDir.trim()) {
        setRunError(t("errors:validation.menuRecolorPathsRequired"));
        return;
      }
      request = {
        kind: "menuRecolor",
        inputDir: menuRecolorInputDir,
        outputDir: menuRecolorOutputDir,
        options: {
          type: "menuRecolor",
          ...menuRecolorOptions,
        },
      };
    }

    if (!request) {
      setRunError(t("errors:validation.operationRequestMissing"));
      return;
    }

    try {
      setIsRunning(true);
      setIsCancelling(false);
      setIsCancelHovered(false);
      setOverlayState("working");
      setOperationProgress(null);
      operationStartedAtRef.current = Date.now();
      lastProgressAtRef.current = null;
      lastRemainingMsRef.current = null;
      const operationReport = await runOperation(request, (progress) => {
        lastProgressAtRef.current = Date.now();
        setOperationProgress(progress);
      });
      setReport(operationReport);
      setReportTool(selectedTool);
      if (mobileShell) {
        openMobileSideRail();
      }
      const hasError = operationReport.issues.some((issue) => issue.level === "error");
      const hasWarning = operationReport.issues.some((issue) => issue.level === "warning");
      const completeState = hasError ? "error" : hasWarning ? "warning" : "success";
      setOverlayState(completeState);
      await new Promise((resolve) => setTimeout(resolve, 1800));
    } catch (error) {
      setOverlayState("error");
      const raw =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : JSON.stringify(error, null, 2);
      const cancelled =
        /cancelled/i.test(raw) || /operation cancelled/i.test(raw);
      setRunError(
        cancelled
          ? t("errors:operation.cancelled")
          : t("errors:operation.backendExecutionFailed", {
              error: redactAbsolutePathsInText(raw),
            }),
      );
    } finally {
      setIsRunning(false);
      setIsCancelling(false);
      setIsCancelHovered(false);
      setOperationProgress(null);
      operationStartedAtRef.current = null;
      lastProgressAtRef.current = null;
      lastRemainingMsRef.current = null;
    }
  };

  useEffect(() => {
    if (!isRunning || overlayState !== "working") {
      return;
    }
    const tick = () => {
      setEtaNow(Date.now());
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [isRunning, overlayState]);

  const progressRatio =
    operationProgress !== null && operationProgress.spritesTotal > 0
      ? Math.min(
          1,
          Math.max(0, operationProgress.spritesCompleted / operationProgress.spritesTotal),
        )
      : 0;
  const progressAccentRgb = interpolateProgressColor(progressRatio);
  const progressAccent = rgbCss(progressAccentRgb);
  const cancelHoverAccentRgb: Rgb = [255, 104, 126];
  const activeWorkingAccentRgb = isCancelHovered ? cancelHoverAccentRgb : progressAccentRgb;
  const activeWorkingAccent = rgbCss(activeWorkingAccentRgb);
  const spinnerAccent =
    overlayState === "working"
      ? activeWorkingAccent
      : overlayState === "warning"
        ? "hsl(44 88% 58%)"
        : overlayState === "error"
          ? "hsl(351 84% 63%)"
          : progressAccent
  ;
  const showProgressDetails = overlayState === "working";
  let remainingMs: number | null = lastRemainingMsRef.current;
  if (
    showProgressDetails &&
    operationProgress &&
    operationStartedAtRef.current !== null
  ) {
    const nextRemaining = estimateRemainingMs(
      operationStartedAtRef.current,
      lastProgressAtRef.current ?? operationStartedAtRef.current,
      etaNow,
      operationWorkRatio(operationProgress),
    );
    if (nextRemaining !== null) {
      lastRemainingMsRef.current = nextRemaining;
      remainingMs = nextRemaining;
    }
  } else if (!showProgressDetails) {
    remainingMs = null;
  }
  const progressCardStyle =
    overlayState === "working"
      ? {
          borderColor: activeWorkingAccent,
          boxShadow: `0 0 0 1px ${rgbaCss(activeWorkingAccentRgb, 0.24)}, 0 30px 64px rgba(2, 8, 22, 0.6)`,
        }
      : undefined;
  const showCompletionCheck = overlayState !== "working";
  const completionCheckClass =
    overlayState === "warning"
      ? "tm-progress-check-warning"
      : overlayState === "error"
        ? "tm-progress-check-error"
        : "tm-progress-check-success";

  const groupedIssues = useMemo(() => {
    if (!report) {
      return [];
    }
    return groupReportIssues(report.issues);
  }, [report]);

  const [issuesCsvCopied, setIssuesCsvCopied] = useState(false);
  const issuesCsvCopiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (issuesCsvCopiedTimerRef.current !== null) {
        window.clearTimeout(issuesCsvCopiedTimerRef.current);
      }
    };
  }, []);

  const handleCopyIssuesCsv = useCallback(async (): Promise<void> => {
    if (!report || report.issues.length === 0) {
      return;
    }
    try {
      await copyTextToClipboard(buildIssuesCsvFromReport(report));
      setIssuesCsvCopied(true);
      if (issuesCsvCopiedTimerRef.current !== null) {
        window.clearTimeout(issuesCsvCopiedTimerRef.current);
      }
      issuesCsvCopiedTimerRef.current = window.setTimeout(() => {
        setIssuesCsvCopied(false);
        issuesCsvCopiedTimerRef.current = null;
      }, 2000);
    } catch {
      setIssuesCsvCopied(false);
    }
  }, [report]);

  const handleDownloadIssuesCsv = useCallback((): void => {
    if (!report || report.issues.length === 0) {
      return;
    }
    downloadTextFile(
      buildIssuesCsvFromReport(report),
      issuesCsvFileName(report.operation),
    );
  }, [report]);

  const handleExportOutputZip = useCallback(async (): Promise<void> => {
    if (!report?.outputDir.trim() || !isTauriRuntime()) {
      return;
    }
    const picked = await pickUserSaveFile({
      defaultName: `${report.operation || "output"}.zip`,
      extensions: ["zip"],
      filterName: "Zip",
    });
    if (!picked) {
      return;
    }
    try {
      await exportDirectoryAsZip(report.outputDir, picked.path);
      if (picked.needsCommit) {
        await finalizeUserSave(picked.path);
      }
    } catch (error) {
      setRunError(
        error instanceof Error ? error.message : t("reports:exportZipFailed"),
      );
    }
  }, [report, t]);

  const navigateTool = (tool: PrimaryTool): void => {
    if (tool !== "home" && tool !== "settings" && tool !== "about") {
      // ADR-001: desktop-only Upscaler and Convert. See docs/adrs/001-desktop-only-tools.md
      if (isUpcomingTool(tool) || (mobileShell && isDesktopOnlyTool(tool))) {
        return;
      }
    }
    // Instant cut on every shell: the mock's PC Traverse overlay was dropped by
    // owner decision (2026-11-28), and Android never animates page switches.
    if (tool === "home") {
      // SPEC §7.1: Home always lands on the Design card / Icon Editor lead.
      setHomePreviewTool(DEFAULT_HOME_PREVIEW_TOOL);
    }
    setSelectedTool(tool);
    if (mobileShell) {
      setMobileSideOpen(false);
      if (tool === "home") {
        // Home pill: replace the tool entry so Android back from Home leaves the app.
        window.history.replaceState({ tm: "shell" }, "");
      } else {
        window.history.pushState({ tm: "tool" }, "");
      }
    }
  };

  useEffect(() => {
    if (!mobileShell) {
      return;
    }
    const onPopState = () => {
      if (consumeSuppressNextMobilePopState()) {
        return;
      }
      if (mobileSideOpen) {
        setMobileSideOpen(false);
        window.history.pushState({ tm: "shell" }, "");
        return;
      }
      if (selectedTool !== "home") {
        setSelectedTool("home");
        window.history.pushState({ tm: "shell" }, "");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [mobileShell, mobileSideOpen, selectedTool]);

  // Android: Escape on a tool page returns Home (SPEC §5.5). Sheets and text fields
  // handle their own Escape first (capture phase / defaultPrevented).
  useEffect(() => {
    if (!mobileShell || selectedTool === "home") {
      return;
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) {
        return;
      }
      setSelectedTool("home");
      setHomePreviewTool(DEFAULT_HOME_PREVIEW_TOOL);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileShell, selectedTool]);

  const reportState: "running" | "error" | "warning" | "success" | "idle" = isRunning
    ? "running"
    : runError
      ? "error"
      : report
        ? report.issues.some((issue) => issue.level === "error")
          ? "error"
          : report.issues.some((issue) => issue.level === "warning")
            ? "warning"
            : "success"
        : "idle";
  const reportStatusLabel =
    reportState === "running"
      ? t("reports:status.running")
      : reportState === "success"
        ? t("reports:status.complete")
        : reportState === "warning"
          ? t("reports:status.warnings")
          : reportState === "error"
            ? runError
              ? t("reports:status.runFailed")
              : t("reports:status.errorsFound")
            : t("reports:status.ready");
  const isIconEditor = selectedTool === "iconEditor";
  const isParticleEditor = selectedTool === "particleEditor";
  const isHome = selectedTool === "home";
  const isSettings = selectedTool === "settings";
  const isAbout = selectedTool === "about";
  const isGeodeButtons = selectedTool === "geodeButtons";
  const isPackInstaller = selectedTool === "texturePackInstaller";
  const isToolPanel =
    !isIconEditor && !isParticleEditor && !isHome && !isSettings && !isAbout;
  // ADR-003: batch run_operation vs dedicated invokes. See docs/adrs/003-batch-vs-dedicated-invokes.md
  const showRunAction = isToolPanel && !isPackInstaller;
  const showOperationAndReport =
    !isIconEditor &&
    !isParticleEditor &&
    !isHome &&
    !isGeodeButtons &&
    !isSettings &&
    !isAbout &&
    !isPackInstaller;
  const showPackMetadataRail = isPackInstaller;
  const showRightRail = showOperationAndReport || showPackMetadataRail;
  // Android keeps the color mixer in the page's Color sheet, so its report sheet is just the report.
  const showMenuRecolorChannels =
    !mobileShell && selectedTool === "menuRecolor" && menuRecolorRailTab === "channels";
  const packRailTitle =
    packInstallerBridge.mode === "library" && packInstallerBridge.libraryRailTab === "applied"
      ? t("tools:packInstaller.appliedPanelTitle")
      : t("tools:packInstaller.libraryPanelButtonLabel");
  const railExpandAria = showPackMetadataRail
    ? t("tools:packInstaller.expandPanelAria")
    : showMenuRecolorChannels
      ? t("tools:menuRecolor.expandChannelsAria")
      : t("reports:expandPanelAria");
  const railCollapseAria = showPackMetadataRail
    ? t("tools:packInstaller.collapsePanelAria")
    : showMenuRecolorChannels
      ? t("tools:menuRecolor.collapseChannelsAria")
      : t("reports:collapsePanelAria");
  const railShowTitle = showPackMetadataRail
    ? t("tools:packInstaller.showPanel")
    : showMenuRecolorChannels
      ? t("tools:menuRecolor.showChannels")
      : t("reports:showPanel");
  const railHideTitle = showPackMetadataRail
    ? t("tools:packInstaller.hidePanel")
    : showMenuRecolorChannels
      ? t("tools:menuRecolor.hideChannels")
      : t("reports:hidePanel");

  const shellBackgroundOptions = useMemo(
    () =>
      allAppBackgroundOptions(
        appSettings.availableAppBackgrounds,
        appSettings.availableCustomAppBackgrounds,
      ),
    [
      appSettings.availableAppBackgrounds,
      appSettings.availableCustomAppBackgrounds,
    ],
  );

  const shellBackdropGame = useMemo(
    () => ({
      setting: appSettings.appBackground,
      options: shellBackgroundOptions,
      opacity: appSettings.appBackgroundOpacity,
    }),
    [appSettings.appBackground, appSettings.appBackgroundOpacity, shellBackgroundOptions],
  );

  const toolPanel = (() => {
    switch (selectedTool) {
      case "home":
        // Home renders outside the tool view (PathHome on PC, MobileHome on Android).
        return null;
      case "about":
        return <AboutToolPanel />;
      case "settings":
        return (
          <SettingsToolPanel
            settings={appSettings}
            busy={settingsBusy}
            error={settingsError}
            appVersion={appVersion}
            updateStatusMessage={updateStatusMessage}
            updateStatusTone={updateStatusTone}
            updateCheckBusy={updateCheckBusy}
            operationRunning={isRunning}
            pickFolder={(assign) =>
              pickFolder(assign, { importToSandbox: false })
            }
            onCheckForUpdates={() => {
              void runUpdateCheck({ silent: false });
            }}
            onAboutClick={() => navigateTool("about")}
            onThemeChange={(theme: AppTheme) => {
              // Optimistic: keep selection/theme stable while Tauri persists.
              applyTheme(theme);
              setStoredTheme(theme);
              setAppSettings((prev) =>
                prev.theme === theme ? prev : { ...prev, theme },
              );
              runSettingsAction(() => saveAppSettings({ theme }), {
                blockUi: false,
              }).catch(() => {
                // Error surfaced via settingsError.
              });
            }}
            onLanguageChange={(language) => {
              void handleLanguageChange(language);
            }}
            onConcurrencyChange={(value) => {
              setAppSettings((prev) =>
                prev.defaultSheetConcurrency === value
                  ? prev
                  : { ...prev, defaultSheetConcurrency: value },
              );
              setSplitterSheetConcurrency(value);
              setPorterSheetConcurrency(value);
              setMergerSheetConcurrency(value);
              setConvertSheetConcurrency(value);
              runSettingsAction(
                () => saveAppSettings({ defaultSheetConcurrency: value }),
                { blockUi: false },
              ).catch(() => {
                // Error surfaced via settingsError.
              });
            }}
            onGeometryDashPathSelected={(path) => {
              runSettingsAction(() => setGeometryDashDir(path)).catch(() => {
                // Error surfaced via settingsError.
              });
            }}
            onClearGeometryDashOverride={() => {
              runSettingsAction(() => clearGeometryDashDir()).catch(() => {
                // Error surfaced via settingsError.
              });
            }}
            onRedetectGeometryDash={() => {
              runSettingsAction(() => redetectGeometryDashDir()).catch(() => {
                // Error surfaced via settingsError.
              });
            }}
            onOpenCacheFolder={() => {
              if (!appSettings.gameFilesRoot) {
                return;
              }
              openPathInOs(appSettings.gameFilesRoot).catch((error: unknown) => {
                setSettingsError(
                  error instanceof Error ? error.message : String(error),
                );
              });
            }}
            onRegenerateSpriteIndex={() => {
              runSettingsAction(async () => {
                await regenerateSpriteIndex();
                return getAppSettings();
              }).catch(() => {
                // Error surfaced via settingsError.
              });
            }}
            onAppBackgroundChange={(appBackground) => {
              setAppSettings((prev) =>
                prev.appBackground === appBackground
                  ? prev
                  : { ...prev, appBackground },
              );
              runSettingsAction(() => saveAppSettings({ appBackground }), {
                blockUi: false,
              }).catch(() => {
                // Error surfaced via settingsError.
              });
            }}
            onAddCustomAppBackground={(sourcePath) => {
              runSettingsAction(() => addCustomAppBackground(sourcePath)).catch(
                () => {
                  // Error surfaced via settingsError.
                },
              );
            }}
            onRemoveCustomAppBackground={(id) => {
              runSettingsAction(() => removeCustomAppBackground(id), {
                blockUi: false,
              }).catch(() => {
                // Error surfaced via settingsError.
              });
            }}
            onAppBackgroundOpacityChange={(appBackgroundOpacity) => {
              optimisticBackgroundOpacityRef.current = appBackgroundOpacity;
              setAppSettings((prev) =>
                prev.appBackgroundOpacity === appBackgroundOpacity
                  ? prev
                  : { ...prev, appBackgroundOpacity },
              );
              if (backgroundOpacitySaveTimerRef.current !== null) {
                clearTimeout(backgroundOpacitySaveTimerRef.current);
              }
              // Debounce disk writes: range input fires many times per drag.
              // Skip applying the save result — optimistic UI is already correct,
              // and out-of-order responses were snapping the slider backwards.
              backgroundOpacitySaveTimerRef.current = setTimeout(() => {
                backgroundOpacitySaveTimerRef.current = null;
                const value = optimisticBackgroundOpacityRef.current;
                if (value === null) {
                  return;
                }
                runSettingsAction(
                  async () => {
                    const view = await saveAppSettings({
                      appBackgroundOpacity: value,
                    });
                    if (
                      optimisticBackgroundOpacityRef.current !== null &&
                      Math.round(optimisticBackgroundOpacityRef.current * 100) ===
                        Math.round(value * 100)
                    ) {
                      optimisticBackgroundOpacityRef.current = null;
                    }
                    return view;
                  },
                  { blockUi: false, applyResult: false },
                ).catch(() => {
                  // Error surfaced via settingsError.
                });
              }, 180);
            }}
            onResetDefaults={() => {
              optimisticBackgroundOpacityRef.current = null;
              if (backgroundOpacitySaveTimerRef.current !== null) {
                clearTimeout(backgroundOpacitySaveTimerRef.current);
                backgroundOpacitySaveTimerRef.current = null;
              }
              runSettingsAction(() =>
                saveAppSettings({
                  clearGeometryDashDir: true,
                  defaultSheetConcurrency: DEFAULT_SHEET_CONCURRENCY,
                  theme: "dark",
                  language: "en",
                  appBackground: APP_BACKGROUND_RANDOM,
                  appBackgroundOpacity: DEFAULT_APP_BACKGROUND_OPACITY,
                }),
              ).catch(() => {
                // Error surfaced via settingsError.
              });
            }}
          />
        );
      case "iconEditor":
        return <IconEditorToolPanel />;
      case "splitter":
        return (
          <SplitterToolPanel
            inputDir={splitterInputDir}
            outputDir={splitterOutputDir}
            sheetConcurrency={splitterSheetConcurrency}
            skipIcons={splitterSkipIcons}
            onInputDirChange={setSplitterInputDir}
            onOutputDirChange={setSplitterOutputDir}
            onSheetConcurrencyChange={setSplitterSheetConcurrency}
            onSkipIconsChange={setSplitterSkipIcons}
            pickFolder={pickFolder}
          />
        );
      case "porter":
        return (
          <PorterToolPanel
            inputDir={porterInputDir}
            outputDir={porterOutputDir}
            lowPort={porterLowPort}
            sheetConcurrency={porterSheetConcurrency}
            onInputDirChange={setPorterInputDir}
            onOutputDirChange={setPorterOutputDir}
            onLowPortChange={setPorterLowPort}
            onSheetConcurrencyChange={setPorterSheetConcurrency}
            pickFolder={pickFolder}
          />
        );
      case "upscaler":
        // ADR-001: desktop-only Upscaler and Convert. See docs/adrs/001-desktop-only-tools.md
        if (mobileShell) {
          return (
            <div className="tm-tool-page tm-tool-page-sky">
              <p className="tm-tool-section-note" role="status">
                {t("tools:upscaler.desktopOnly")}
              </p>
            </div>
          );
        }
        return (
          <UpscalerToolPanel
            inputDir={upscalerInputDir}
            outputDir={upscalerOutputDir}
            targetGraphics={upscalerTargetGraphics}
            convertToLatest={upscalerConvertToLatest}
            gameVersion={upscalerGameVersion}
            versionOptions={CONVERT_VERSION_OPTIONS}
            glowThickness={upscalerGlowThickness}
            glowTolerance={upscalerGlowTolerance}
            onInputDirChange={setUpscalerInputDir}
            onOutputDirChange={setUpscalerOutputDir}
            onTargetGraphicsChange={setUpscalerTargetGraphics}
            onConvertToLatestChange={setUpscalerConvertToLatest}
            onGameVersionChange={setUpscalerGameVersion}
            onGlowThicknessChange={setUpscalerGlowThickness}
            onGlowToleranceChange={setUpscalerGlowTolerance}
            pickFolder={pickFolder}
          />
        );
      case "merger":
        return (
          <MergerToolPanel
            inputDir={mergerInputDir}
            outputDir={mergerOutputDir}
            includeOutsideFiles={mergerIncludeOutsideFiles}
            sheetConcurrency={mergerSheetConcurrency}
            onInputDirChange={setMergerInputDir}
            onOutputDirChange={setMergerOutputDir}
            onIncludeOutsideFilesChange={setMergerIncludeOutsideFiles}
            onSheetConcurrencyChange={setMergerSheetConcurrency}
            pickFolder={pickFolder}
          />
        );
      case "glowMaker":
        return (
          <GlowMakerToolPanel
            inputDir={glowInputDir}
            outputDir={glowOutputDir}
            thickness={glowThickness}
            tolerance={glowTolerance}
            rainbowGlow={glowRainbow}
            compositeLayers={glowCompositeLayers}
            onInputDirChange={setGlowInputDir}
            onOutputDirChange={setGlowOutputDir}
            onThicknessChange={setGlowThickness}
            onToleranceChange={setGlowTolerance}
            onRainbowGlowChange={setGlowRainbow}
            onCompositeLayersChange={setGlowCompositeLayers}
            pickFolder={pickFolder}
          />
        );
      case "convertToNewVersion":
        // ADR-001: desktop-only Upscaler and Convert. See docs/adrs/001-desktop-only-tools.md
        if (mobileShell) {
          return (
            <div className="tm-tool-page tm-tool-page-sky">
              <p className="tm-tool-section-note" role="status">
                {t("tools:convertToNewVersion.desktopOnly")}
              </p>
            </div>
          );
        }
        return (
          <ConvertToNewVersionToolPanel
            inputDir={convertInputDir}
            outputDir={convertOutputDir}
            gameVersion={convertGameVersion}
            versionOptions={CONVERT_VERSION_OPTIONS}
            sheetConcurrency={convertSheetConcurrency}
            onInputDirChange={setConvertInputDir}
            onOutputDirChange={setConvertOutputDir}
            onGameVersionChange={setConvertGameVersion}
            onSheetConcurrencyChange={setConvertSheetConcurrency}
            pickFolder={pickFolder}
          />
        );
      case "randomizer":
        return (
          <RandomizerToolPanel
            inputDir={randomizerInputDir}
            outputDir={randomizerOutputDir}
            seed={randomizerSeed}
            onInputDirChange={setRandomizerInputDir}
            onOutputDirChange={setRandomizerOutputDir}
            onSeedChange={setRandomizerSeed}
            pickFolder={pickFolder}
          />
        );
      case "geodeButtons":
        return (
          <GeodeButtonsToolPanel
            inputDir={geodeButtonsInputDir}
            outputDir={geodeButtonsOutputDir}
            options={geodeButtonsOptions}
            onInputDirChange={setGeodeButtonsInputDir}
            onOutputDirChange={setGeodeButtonsOutputDir}
            onOptionsChange={setGeodeButtonsOptions}
            pickFolder={pickFolder}
            geometryDashFound={appSettings.geometryDashFound}
            onAppSettingsUpdated={applySettingsView}
          />
        );
      case "menuRecolor":
        return (
          <MenuRecolorToolPanel
            inputDir={menuRecolorInputDir}
            outputDir={menuRecolorOutputDir}
            options={menuRecolorOptions}
            onInputDirChange={setMenuRecolorInputDir}
            onOutputDirChange={setMenuRecolorOutputDir}
            onOptionsChange={setMenuRecolorOptions}
            pickFolder={pickFolder}
            geometryDashFound={appSettings.geometryDashFound}
          />
        );
      case "particleEditor":
        return <ParticleEditorToolPanel />;
      case "texturePackInstaller":
        return (
          <TexturePackInstallerToolPanel
            geometryDashFound={appSettings.geometryDashFound}
            bridge={packInstallerBridge}
            onBridgeChange={setPackInstallerBridge}
            onAppSettingsUpdated={applySettingsView}
            onSidebarActionsChange={setPackInstallerSidebarActions}
            onOpenMobileSideRail={mobileShell ? openMobileSideRail : undefined}
          />
        );
      default: {
        const neverTool: never = selectedTool;
        throw new Error(`Unhandled tool selection: ${neverTool}`);
      }
    }
  })();

  if (!settingsHydrated) {
    return (
      <main className="tm-shell tm-shell--boot">
        <ShellBackdrop />
      </main>
    );
  }

  if (needsOnboarding) {
    return (
      <main className="tm-shell tm-shell--onboarding">
        <ShellBackdrop game={shellBackdropGame} />
        <OnboardingFlow
          settings={appSettings}
          busy={onboardingBusy}
          error={onboardingError}
          pickFolder={pickFolder}
          mobileStorageAccess={mobileShell}
          onThemeChange={(theme: AppTheme) => {
            applyTheme(theme);
            setStoredTheme(theme);
            setAppSettings((prev) =>
              prev.theme === theme ? prev : { ...prev, theme },
            );
          }}
          onLanguagePreview={(language) => {
            void changeAppLanguage(language);
            setAppSettings((previous) => ({ ...previous, language }));
          }}
          onGeometryDashPathSelected={(path) => {
            runOnboardingAction(() => setGeometryDashDir(path)).catch(() => {
              // Error surfaced via onboardingError.
            });
          }}
          onRedetectGeometryDash={() => {
            runOnboardingAction(() => redetectGeometryDashDir()).catch(() => {
              // Error surfaced via onboardingError.
            });
          }}
          onSettingsUpdated={applySettingsView}
          onComplete={(choices) => {
            completeOnboarding(choices).catch(() => {
              // Error surfaced via onboardingError.
            });
          }}
        />
      </main>
    );
  }

  const updateBanner =
    availableUpdate && !updateBannerDismissed ? (
      <AppUpdateBanner
        update={availableUpdate}
        operationRunning={isRunning}
        onDismiss={() => setUpdateBannerDismissed(true)}
      />
    ) : null;
  const reportRailContent = (
          <>
            {selectedTool === "menuRecolor" && !mobileShell ? (
              <div
                className={mobileShell ? "tm-menu-recolor-rail-tabs" : "tm-tabs tm-menu-recolor-rail-tabs--pc"}
                role="tablist"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={menuRecolorRailTab === "channels"}
                  className={
                    mobileShell
                      ? `tm-menu-recolor-rail-tab${menuRecolorRailTab === "channels" ? " is-active" : ""}`
                      : `tm-tab${menuRecolorRailTab === "channels" ? " is-on" : ""}`
                  }
                  onClick={() => setMenuRecolorRailTab("channels")}
                >
                  {mobileShell ? <Palette size={14} strokeWidth={1.85} aria-hidden /> : null}
                  {t("tools:menuRecolor.channelsTab")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={menuRecolorRailTab === "output"}
                  className={
                    mobileShell
                      ? `tm-menu-recolor-rail-tab${menuRecolorRailTab === "output" ? " is-active" : ""}`
                      : `tm-tab${menuRecolorRailTab === "output" ? " is-on" : ""}`
                  }
                  onClick={() => setMenuRecolorRailTab("output")}
                >
                  {mobileShell ? <Activity size={14} strokeWidth={1.85} aria-hidden /> : null}
                  {mobileShell ? t("reports:panelTitle") : t("reports:outputTab")}
                </button>
              </div>
            ) : null}
            <div id="tm-menu-recolor-channels" hidden={!showMenuRecolorChannels} />
            {showPackMetadataRail ? (
              <PackInstallerMetadataSidebar
                bridge={packInstallerBridge}
                onBridgeChange={setPackInstallerBridge}
                libraryPacks={packInstallerSidebarActions?.libraryPacks ?? []}
                libraryPreviews={packInstallerSidebarActions?.libraryPreviews ?? {}}
                onBrowsePackPng={packInstallerSidebarActions?.browsePackPng}
                onClearPackPng={packInstallerSidebarActions?.clearPackPng}
                onUpdateSelectedPackMetadata={
                  packInstallerSidebarActions?.updateSelectedPackMetadata
                }
                onUpdateLibraryPackMetadata={
                  packInstallerSidebarActions?.updateLibraryPackMetadata
                }
                onSaveLibraryMetadata={packInstallerSidebarActions?.saveLibraryMetadata}
                onAddPackToApplied={packInstallerSidebarActions?.addPackToApplied}
                onCommitAppliedEntries={packInstallerSidebarActions?.commitAppliedEntries}
              />
            ) : null}
            {!showPackMetadataRail && !showMenuRecolorChannels && loadError ? (
              <div className="tm-report-alert tm-report-alert-error" role="alert">
                <AlertCircle size={15} strokeWidth={2} />
                <div className="tm-report-alert-copy">
                  <span className="tm-report-alert-title">
                    {t("reports:alerts.defaultsLoadError")}
                  </span>
                  <span className="tm-report-alert-message">{loadError}</span>
                </div>
              </div>
            ) : null}
            {!showPackMetadataRail && !showMenuRecolorChannels && runError ? (
              <div className="tm-report-alert tm-report-alert-error" role="alert">
                <AlertCircle size={15} strokeWidth={2} />
                <div className="tm-report-alert-copy">
                  <span className="tm-report-alert-title">
                    {t("reports:alerts.runError")}
                  </span>
                  <span className="tm-report-alert-message">{runError}</span>
                </div>
              </div>
            ) : null}
            {!showPackMetadataRail && !showMenuRecolorChannels && !report ? (
              <div className="tm-report-empty">
                <span className="tm-report-empty-icon" aria-hidden>
                  <Activity size={22} strokeWidth={1.75} />
                </span>
                <p className="tm-report-empty-title">
                  {t("reports:empty.title")}
                </p>
                <p className="tm-report-empty-hint">
                  {t("reports:empty.hint")}
                </p>
              </div>
            ) : null}
            {!showPackMetadataRail && !showMenuRecolorChannels && report ? (
              <>
                <div className={`tm-report-summary tm-report-summary-${reportState}`}>
                  {mobileShell ? null : (
                    <div className="tm-prog" style={{ "--p": "100%" } as CSSProperties}>
                      <div className="tm-prog-meta">
                        <span>{reportStatusLabel}</span>
                        <span>100%</span>
                      </div>
                      <div className="tm-prog-track">
                        <div className="tm-prog-fill" />
                      </div>
                    </div>
                  )}
                  <div className="tm-report-summary-head">
                    <span className={`tm-report-status tm-report-status-${reportState}`}>
                      {reportState === "success" ? (
                        <CheckCircle2 size={13} strokeWidth={2.2} />
                      ) : reportState === "warning" ? (
                        <AlertTriangle size={13} strokeWidth={2.2} />
                      ) : reportState === "error" ? (
                        <AlertCircle size={13} strokeWidth={2.2} />
                      ) : (
                        <Activity size={13} strokeWidth={2.2} />
                      )}
                      {reportStatusLabel}
                    </span>
                    <span className="tm-report-summary-operation">{report.operation}</span>
                  </div>

                  <div className="tm-report-stats">
                    <div className="tm-report-stat">
                      <span className="tm-report-stat-icon" aria-hidden>
                        <Files size={14} strokeWidth={1.9} />
                      </span>
                      <span className="tm-report-stat-copy">
                        <span className="tm-report-stat-label">
                          {t("reports:summary.processed")}
                        </span>
                        <span className="tm-report-stat-value">
                          {report.filesProcessed}
                          <span className="tm-report-stat-value-dim">
                            {" "}
                            / {report.filesSeen}
                          </span>
                        </span>
                      </span>
                    </div>
                    {report.operation === "upscaler" ||
                    (report.spritesAiUpscaled ?? 0) > 0 ||
                    (report.spritesFromCache ?? 0) > 0 ? (
                      <>
                        <div className="tm-report-stat">
                          <span className="tm-report-stat-icon" aria-hidden>
                            <Cpu size={14} strokeWidth={1.9} />
                          </span>
                          <span className="tm-report-stat-copy">
                            <span className="tm-report-stat-label">
                              {t("reports:summary.aiUpscaled")}
                            </span>
                            <span className="tm-report-stat-value">
                              {report.spritesAiUpscaled ?? 0}
                            </span>
                          </span>
                        </div>
                        <div className="tm-report-stat">
                          <span className="tm-report-stat-icon" aria-hidden>
                            <Database size={14} strokeWidth={1.9} />
                          </span>
                          <span className="tm-report-stat-copy">
                            <span className="tm-report-stat-label">
                              {t("reports:summary.fromCache")}
                            </span>
                            <span className="tm-report-stat-value">
                              {report.spritesFromCache ?? 0}
                            </span>
                          </span>
                        </div>
                      </>
                    ) : null}
                    <div className="tm-report-stat">
                      <span className="tm-report-stat-icon" aria-hidden>
                        <Clock3 size={14} strokeWidth={1.9} />
                      </span>
                      <span className="tm-report-stat-copy">
                        <span className="tm-report-stat-label">
                          {t("reports:summary.elapsed")}
                        </span>
                        <span className="tm-report-stat-value">
                          {(report.elapsedMs / 1000).toFixed(2)} s
                        </span>
                      </span>
                    </div>
                  </div>

                  <div className="tm-report-output-path" title={report.outputDir}>
                    <span className="tm-report-output-path-icon" aria-hidden>
                      <FolderOutput size={14} strokeWidth={1.9} />
                    </span>
                    <span className="tm-report-output-path-copy">
                      <span className="tm-report-output-path-label">
                        {t("reports:summary.output")}
                      </span>
                      <span className="tm-report-output-path-value">
                        {shortenPathForDisplay(report.outputDir)}
                      </span>
                    </span>
                  </div>
                </div>

                <section className="tm-report-issues" aria-labelledby="tm-report-issues-title">
                  <div className="tm-report-issues-head">
                    <div className="tm-report-issues-head-main">
                      <h4 id="tm-report-issues-title">
                        {t("reports:issues.title")}
                      </h4>
                      <span className="tm-report-issues-count">{report.issues.length}</span>
                    </div>
                    {report.issues.length > 0 || mobileShell || report.outputDir ? (
                      <div className="tm-report-issues-actions">
                        {mobileShell || report.outputDir ? (
                          <button
                            type="button"
                            className={mobileShell ? "tm-report-issues-action-btn" : "tm-btn tm-btn-ghost tm-btn--sm"}
                            onClick={() => {
                              void handleExportOutputZip();
                            }}
                            title={t("reports:exportZip")}
                            aria-label={t("reports:exportZipAria")}
                          >
                            <Download size={13} strokeWidth={2} />
                            {t("reports:exportZip")}
                          </button>
                        ) : null}
                        {report.issues.length > 0 ? (
                          <>
                        <button
                          type="button"
                          className={mobileShell ? "tm-report-issues-action-btn" : "tm-btn tm-btn-ghost tm-btn--sm"}
                          onClick={() => {
                            handleCopyIssuesCsv().catch(() => {
                              setIssuesCsvCopied(false);
                            });
                          }}
                          title={t("reports:issues.copyCsvTooltip")}
                          aria-label={t("reports:issues.copyCsvAria")}
                        >
                          <Copy size={13} strokeWidth={2} />
                          <span>
                            {issuesCsvCopied
                              ? t("reports:issues.copied")
                              : t("reports:issues.copyCsv")}
                          </span>
                        </button>
                        <button
                          type="button"
                          className={mobileShell ? "tm-report-issues-action-btn" : "tm-btn tm-btn-ghost tm-btn--sm"}
                          onClick={handleDownloadIssuesCsv}
                          title={t("reports:issues.downloadCsvTooltip")}
                          aria-label={t("reports:issues.downloadCsvAria")}
                        >
                          <Download size={13} strokeWidth={2} />
                          <span>{t("reports:issues.download")}</span>
                        </button>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {report.issues.length === 0 ? (
                    <div className="tm-report-issues-empty">
                      <CheckCircle2 size={15} strokeWidth={2} />
                      <span>{t("reports:issues.noIssues")}</span>
                    </div>
                  ) : null}
                  {report.issues.length > 0 ? (
                    <div className="tm-issues-list">
                      {groupedIssues.map((issue, index) => (
                        <div
                          className={`tm-issue-row tm-issue-row-${issue.level}`}
                          key={`${issue.level}-${issue.sheet}-${index}`}
                        >
                          <span className={`tm-issue-chip tm-issue-chip-${issue.level}`}>
                            {t(`reports:severity.${issue.level}`)}
                          </span>
                          <span className="tm-issue-sheet">{issue.sheet}</span>
                          <span className="tm-issue-message">{issue.message}</span>
                          {issue.count > 1 ? (
                            <span className="chip tm-issue-count">
                              {t("reports:issues.occurrence", {
                                count: issue.count,
                              })}
                            </span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </section>
              </>
            ) : null}
          </>
  );

  const pathHomeActive = !mobileShell && isHome;
  /** PC tool view: crescent header + panels + report console + in-flow Run (SPEC §5.3). */
  const chromePage: ChromePageId | null = isHome ? null : (selectedTool as ChromePageId);
  const chromeAccent = chromePage ? toolChromeMeta(chromePage).accent : "sky";
  const pcWorkspace =
    isIconEditor || isParticleEditor || isGeodeButtons || selectedTool === "menuRecolor";
  // Plain value (computed after the early returns, so no hook here).
  const lastRunSummary =
    report && reportTool === selectedTool
      ? {
          summary: t("reports:stats.lastRunValue", {
            status: reportStatusLabel,
            elapsed: `${(report.elapsedMs / 1000).toFixed(2)} s`,
          }),
          processed: report.filesProcessed,
        }
      : null;
  const pcRailTitle = showPackMetadataRail ? packRailTitle : t("reports:railTitle");
  const pcToolView =
    !mobileShell && chromePage ? (
      <section
        key={chromePage}
        className={`tm-view-tool tm-acc-${chromeAccent}${
          showRightRail ? (isReportCollapsed ? " is-rail-collapsed" : "") : " is-solo"
        }`}
        data-tool-acc={chromeAccent}
        data-page={chromePage}
      >
        <ToolTop page={chromePage} onHome={() => navigateTool("home")} />
        <ToolEmblem page={chromePage} />
        <div className={`tm-tool-main${pcWorkspace ? " is-workspace" : ""}`}>{toolPanel}</div>
        {showRightRail ? (
          <aside className="tm-tool-rail">
            <div className="tm-tool-rail-slot" ref={setRailSlot} />
            <section
              className={`tm-sec tm-report-console ${
                showPackMetadataRail ? "tm-report-pack-meta" : `tm-report-state-${reportState}`
              }`}
            >
              <SectionOrnaments />
              {selectedTool === "menuRecolor" && !isReportCollapsed ? null : (
                <header className="tm-sec-h">
                  <button
                    type="button"
                    className="tm-report-console-title"
                    onClick={
                      reportPanelTransition.animating
                        ? undefined
                        : isReportCollapsed
                          ? reportPanelTransition.expand
                          : reportPanelTransition.collapse
                    }
                    aria-expanded={!isReportCollapsed}
                    aria-label={isReportCollapsed ? railExpandAria : railCollapseAria}
                    title={isReportCollapsed ? railShowTitle : railHideTitle}
                  >
                    <h3>{pcRailTitle}</h3>
                  </button>
                  {showPackMetadataRail ? null : (
                    <span className="tm-report-console-status">{reportStatusLabel}</span>
                  )}
                </header>
              )}
              <div className="tm-report-console-body" aria-hidden={isReportCollapsed}>
                {reportRailContent}
              </div>
            </section>
          </aside>
        ) : null}
        {showRunAction ? (
          <div className="tm-tool-runbar">
            <button
              type="button"
              className="tm-btn tm-btn-primary"
              onClick={executeSelectedOperation}
              disabled={isRunning}
            >
              {isRunning ? t("tools:common.running") : t("tools:common.runOperation")}
            </button>
          </div>
        ) : null}
      </section>
    ) : null;

  /** Android tool view (SPEC §5.5): tool-top, one scroller whose last child is the in-flow Run. */
  const mobileRailKicker = showPackMetadataRail
    ? t("navigation:tools.texturePackInstaller.shortLabel")
    : showMenuRecolorChannels
      ? t("navigation:tools.menuRecolor.label")
      : t("reports:panelTitle");
  const mobileRailTitle = showPackMetadataRail
    ? packRailTitle
    : showMenuRecolorChannels
      ? t("tools:menuRecolor.channelsTitle")
      : reportStatusLabel;
  // The mobile mock paints the App pages (Settings / About / Onboarding) purple.
  const mobileAccent =
    chromePage === "settings" || chromePage === "about" || chromePage === "onboarding"
      ? "purple"
      : chromeAccent;
  const mobileView = !mobileShell ? null : isHome ? (
    <MobileHome
      onOpenTool={navigateTool}
      onOpenSettings={() => navigateTool("settings")}
      notices={
        <>
          {updateBanner}
          <TranslationQualityNotice variant="banner" />
          <AndroidGeodeAccessBanner
            geometryDashFound={appSettings.geometryDashFound}
            onSettingsUpdated={applySettingsView}
          />
        </>
      }
    />
  ) : chromePage ? (
    <section
      className={`tm-m-view-tool tm-acc-${mobileAccent}`}
      data-tool-acc={mobileAccent}
      data-page={chromePage}
    >
      <MobileToolTop
        page={chromePage}
        onHome={() => navigateTool("home")}
        onOpenReport={showOperationAndReport || showRunAction ? openMobileSideRail : undefined}
      />
      <div className={`tm-m-tool-scroll${isIconEditor ? " is-fit" : ""}`} id="toolScroll">
        {updateBanner}
        <article
          key={chromePage}
          className={`tm-m-tool-page${showRunAction ? " is-simple" : ""}`}
          data-page={chromePage}
        >
          <ToolEmblem page={chromePage} />
          {toolPanel}
        </article>
        {showRunAction ? (
          <div className="tm-m-runbar" id="runbar">
            <button
              type="button"
              className="tm-btn tm-btn-primary"
              onClick={executeSelectedOperation}
              disabled={isRunning}
            >
              {isRunning ? t("tools:common.running") : t("tools:common.runOperation")}
            </button>
          </div>
        ) : null}
      </div>
      {showRightRail || showRunAction ? (
        <MobileSheet
          open={mobileSideOpen}
          kicker={mobileRailKicker}
          title={mobileRailTitle}
          onClose={closeMobileSideRail}
          className={`tm-m-report-sheet tm-acc-${mobileAccent} ${
            showPackMetadataRail ? "tm-report-pack-meta" : `tm-report-state-${reportState}`
          }`}
        >
          {reportRailContent}
        </MobileSheet>
      ) : null}
    </section>
  ) : null;

  return (
    <ToolLastRunContext.Provider value={lastRunSummary}>
    <ToolRailSlotContext.Provider value={railSlot}>
    <main
      className={`tm-shell${mobileShell ? " tm-shell--mobile" : " tm-shell--path"}${
        pathHomeActive ? " tm-shell--path-home" : ""
      }`}
    >
      <ShellBackdrop game={shellBackdropGame} />
      {isRunning ? (
        <div
          className={`tm-progress-overlay tm-progress-state-${overlayState}`}
          role="alertdialog"
          aria-busy="true"
          aria-live="polite"
          aria-label={t("reports:progress.aria")}
        >
          <div
            className={`tm-progress-card ${overlayState !== "working" ? "tm-progress-complete" : ""}`}
            style={progressCardStyle}
          >
            {showCompletionCheck ? (
              <svg
                className={`tm-progress-check ${completionCheckClass}`}
                viewBox="0 0 64 64"
                aria-hidden="true"
              >
                <circle className="tm-progress-check-circle" cx="32" cy="32" r="26" />
                <path className="tm-progress-check-mark" d="M18 33.5 28.5 44 46 24" />
              </svg>
            ) : (
              <div
                className="tm-progress-spinner"
                style={{
                  borderTopColor: spinnerAccent,
                }}
              />
            )}
            <p className="tm-progress-title">
              {isCancelling
                ? t("reports:progress.cancelling")
                : overlayState === "success"
                  ? t("reports:progress.completed")
                  : overlayState === "warning"
                    ? t("reports:progress.completedWithWarnings")
                    : overlayState === "error"
                      ? t("reports:progress.completedWithErrors")
                      : t("reports:progress.working")}
            </p>
            {showProgressDetails && operationProgress ? (
              <>
                <p className="tm-progress-sheet">
                  <span className="tm-progress-label">
                    {t("reports:progress.gamesheet")}
                  </span>{" "}
                  {operationProgress.gamesheetName.trim() || "—"}
                </p>
                <p className="tm-progress-count">
                  {t("reports:progress.sprites", {
                    count: operationProgress.spritesTotal,
                    completed: operationProgress.spritesCompleted,
                    total: operationProgress.spritesTotal,
                  })}
                </p>
                {(operationProgress.plistsTotal ?? 0) > 0 ? (
                  <p className="tm-progress-count">
                    {t("reports:progress.plists", {
                      count: operationProgress.plistsTotal,
                      completed: operationProgress.plistsCompleted ?? 0,
                      total: operationProgress.plistsTotal,
                    })}
                  </p>
                ) : null}
              </>
            ) : null}
            {showProgressDetails && !operationProgress ? (
              <p className="tm-progress-muted">
                {t("reports:progress.preparing")}
              </p>
            ) : null}
            {showProgressDetails && !isCancelling ? (
              <p className="tm-progress-count">
                {remainingMs === null
                  ? t("reports:progress.remainingEstimating")
                  : t("reports:progress.remaining", {
                      time:
                        remainingMs < 1000
                          ? "< 1s"
                          : formatEtaDuration(remainingMs),
                    })}
              </p>
            ) : null}
            {showProgressDetails && isTauriRuntime() ? (
              <button
                type="button"
                className="tm-progress-cancel"
                disabled={isCancelling}
                onMouseEnter={() => setIsCancelHovered(true)}
                onMouseLeave={() => setIsCancelHovered(false)}
                onClick={() => {
                  setIsCancelling(true);
                  requestOperationCancel().catch(() => {
                    setIsCancelling(false);
                  });
                }}
              >
                {t("reports:progress.cancel")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {pathHomeActive ? (
        <PathHome
          previewTool={homePreviewTool}
          onPreview={setHomePreviewTool}
          onOpenTool={navigateTool}
          onCopyrightClick={() => setIsCopyrightOpen(true)}
          entering={pathEntering}
          notices={
            <>
              {updateBanner}
              <TranslationQualityNotice variant="banner" />
            </>
          }
        />
      ) : pcToolView ? (
        <>
          {updateBanner ? <div className="tm-tool-topbar">{updateBanner}</div> : null}
          {pcToolView}
        </>
      ) : mobileView}

      {mobileShell ? null : (
        <PathDock
          current={selectedTool}
          activeTool={pathHomeActive ? homePreviewTool : toolIdOf(selectedTool)}
          onNavigate={(target: PathDockTarget) => navigateTool(target)}
          onPreview={pathHomeActive ? setHomePreviewTool : undefined}
          entering={pathHomeActive && pathEntering}
        />
      )}

      <CopyrightDialog
        open={isCopyrightOpen}
        onClose={() => setIsCopyrightOpen(false)}
      />
    </main>
    </ToolRailSlotContext.Provider>
    </ToolLastRunContext.Provider>
  );
}

export default App;
