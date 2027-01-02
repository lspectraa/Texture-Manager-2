import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Archive,
  FolderOpen,
  Gauge,
  Globe,
  HardDrive,
  Image,
  Plus,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trash2,
  Download,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  APP_BACKGROUND_RANDOM,
  MAX_APP_BACKGROUND_OPACITY,
  MIN_APP_BACKGROUND_OPACITY,
  type AppBackgroundOption,
} from "../../config/appBackground";
import {
  PACK_BACKUP_TOOLS,
  type AppBackgroundSetting,
  type AppLanguage,
  type AppSettingsView,
  type PackBackupMode,
  type PackBackupTool,
} from "../../domain/settings";
import { packToolOfBackup } from "../../config/packTools";
import { isToolUnavailableOnMobile } from "../../config/toolNavigation";
import { APP_LANGUAGES } from "../../i18n/languages";
import { getAppBackgroundImageDataUrl } from "../../services/appBackgroundImages";
import { androidRequestAllFilesAccess } from "../../services/tauriAndroidStorage";
import { isTauriRuntime } from "../../services/tauriOperations";
import { pickUserFile } from "../../services/tauriPicker";
import {
  geometryDashPathPlaceholder,
  isAndroidPlatform,
  isMobileShell,
  isSimulateUpdateEnabled,
} from "../../utils/platform";
import type { AppTheme } from "../../utils/theme";
import { applyTheme, setStoredTheme } from "../../utils/theme";
import { AppSelect, type AppSelectOption } from "../AppSelect";
import { LanguageFlag } from "../LanguageFlag";
import { MobileSheet } from "../mobile/MobileSheet";
import { TranslationQualityNotice } from "../TranslationQualityNotice";
import { PackBackupModeField } from "./PackBackupModeField";
import { PickFolderFn } from "./types";
import {
  FolderPathField,
  GateToggle,
  PillSlider,
  ToolNumberField,
  ToolPage,
  ToolSection,
} from "./layout";

type SettingsToolPanelProps = {
  settings: AppSettingsView;
  busy: boolean;
  error: string | null;
  appVersion: string;
  updateStatusMessage: string | null;
  updateStatusTone: StatusChipTone | null;
  updateCheckBusy: boolean;
  operationRunning: boolean;
  onThemeChange: (theme: AppTheme) => void;
  onLanguageChange: (language: AppLanguage) => void;
  onConcurrencyChange: (value: number) => void;
  onBackupBeforePackChangesChange: (value: boolean) => void;
  onPackBackupModeChange: (tool: PackBackupTool, mode: PackBackupMode) => void;
  onAppBackgroundChange: (value: AppBackgroundSetting) => void;
  onAppBackgroundOpacityChange: (value: number) => void;
  onAddCustomAppBackground: (sourcePath: string) => void;
  onRemoveCustomAppBackground: (id: string) => void;
  onGeometryDashPathSelected: (path: string) => void;
  onClearGeometryDashOverride: () => void;
  onRedetectGeometryDash: () => void;
  onOpenCacheFolder: () => void;
  onRegenerateSpriteIndex: () => void;
  onResetDefaults: () => void;
  onCheckForUpdates: () => void;
  /** Android only. Desktop Home owns the About shortcut. */
  onAboutClick?: () => void;
  pickFolder: PickFolderFn;
};

function AppBackgroundThumbnail({
  option,
  alt,
}: {
  option: AppBackgroundOption | undefined;
  alt: string;
}) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!option) {
      setSrc(null);
      return;
    }
    void getAppBackgroundImageDataUrl(option)
      .then((dataUrl) => {
        if (!cancelled) {
          setSrc(dataUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSrc(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [option]);

  return src ? <img src={src} alt={alt} draggable={false} loading="lazy" /> : null;
}

type StatusChipTone = "success" | "warning" | "danger" | "info" | "neutral";

function StatusChip({
  tone,
  children,
}: {
  tone: StatusChipTone;
  children: ReactNode;
}) {
  return (
    <span className={`tm-status-chip tm-status-chip--${tone}`}>{children}</span>
  );
}

function geometryDashStatus(
  settings: AppSettingsView,
  t: (key: string) => string,
): {
  tone: StatusChipTone;
  label: string;
} {
  if (!settings.geometryDashFound) {
    return { tone: "danger", label: t("geometryDash.notFound") };
  }
  if (settings.geometryDashOverrideActive) {
    return { tone: "warning", label: t("geometryDash.manualOverride") };
  }
  return { tone: "success", label: t("geometryDash.autoDetected") };
}

export function SettingsToolPanel({
  settings,
  busy,
  error,
  updateStatusMessage,
  updateStatusTone,
  updateCheckBusy,
  operationRunning,
  onThemeChange,
  onLanguageChange,
  onConcurrencyChange,
  onBackupBeforePackChangesChange,
  onPackBackupModeChange,
  onAppBackgroundChange,
  onAppBackgroundOpacityChange,
  onAddCustomAppBackground,
  onRemoveCustomAppBackground,
  onGeometryDashPathSelected,
  onClearGeometryDashOverride,
  onRedetectGeometryDash,
  onOpenCacheFolder,
  onRegenerateSpriteIndex,
  onResetDefaults,
  onCheckForUpdates,
  pickFolder,
  onAboutClick,
}: SettingsToolPanelProps) {
  const { t } = useTranslation("settings");
  const mobileShell = isMobileShell();
  const packBackupTools = PACK_BACKUP_TOOLS.filter(
    (tool) => !mobileShell || !isToolUnavailableOnMobile(packToolOfBackup(tool)),
  );
  const [draftPath, setDraftPath] = useState(
    settings.geometryDashResolved || settings.geometryDashDetected || "",
  );

  useEffect(() => {
    setDraftPath(
      settings.geometryDashResolved || settings.geometryDashDetected || "",
    );
  }, [settings.geometryDashResolved, settings.geometryDashDetected]);

  const gdStatus = geometryDashStatus(settings, t);
  const hasAnyBackground =
    settings.availableAppBackgrounds.length > 0 ||
    settings.availableCustomAppBackgrounds.length > 0;
  const randomPreviewOption =
    settings.availableAppBackgrounds[0] ??
    settings.availableCustomAppBackgrounds[0];

  const languageOptions = useMemo<AppSelectOption<AppLanguage>[]>(
    () =>
      APP_LANGUAGES.map((language) => ({
        value: language.code,
        label: language.nativeName,
        description:
          language.englishName === language.nativeName
            ? undefined
            : language.englishName,
        leading: <LanguageFlag code={language.code} size={22} />,
      })),
    [],
  );

  const handleThemeChange = (theme: AppTheme) => {
    applyTheme(theme);
    setStoredTheme(theme);
    onThemeChange(theme);
  };

  const handleAddCustomBackground = async (): Promise<void> => {
    if (busy || !isTauriRuntime()) {
      return;
    }
    const selected = await pickUserFile({
      title: t("background.custom.addTitle"),
      extensions: ["png", "jpg", "jpeg", "webp", "gif"],
      filterName: t("background.custom.imageFilter"),
    });
    if (!selected) {
      return;
    }
    onAddCustomAppBackground(selected);
  };

  return (
    <ToolPage accent="sky" wide>
      {/* The tool header already names the page; status lives in each section. */}
      {error ? (
        <p className="tm-tool-inline-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="tm-settings-layout">
        <ToolSection
          title={t("appearance.title")}
          subtitle={t("appearance.subtitle")}
          icon={Sparkles}
          className="tm-settings-section-appearance"
          collapsible="open"
        >
          {
            <div className="tm-fld tm-settings-style-field">
              <span className="tm-fld-lab">{t("theme")}</span>
              <div className="tm-settings-style-pills" role="radiogroup" aria-label={t("theme")}>
                {(["dark", "light", "system"] as const).map((theme) => (
                  <button
                    key={theme}
                    type="button"
                    role="radio"
                    aria-checked={settings.theme === theme}
                    className={`tm-btn${settings.theme === theme ? " tm-btn-primary" : ""}`}
                    onClick={() => handleThemeChange(theme)}
                  >
                    {t(`common:${theme}`)}
                  </button>
                ))}
              </div>
            </div>
          }

          {
          <div className="tm-tool-field tm-settings-background-field">
            <span className="tm-tool-field-label">
              <Image size={14} strokeWidth={1.9} aria-hidden />
              {t("background.label")}
            </span>
            <div
              className="tm-settings-background-grid"
              role="radiogroup"
              aria-label={t("background.aria")}
            >
              <button
                type="button"
                className={`tm-settings-background-tile${
                  settings.appBackground === APP_BACKGROUND_RANDOM
                    ? " is-selected"
                    : ""
                }`}
                role="radio"
                aria-checked={settings.appBackground === APP_BACKGROUND_RANDOM}
                disabled={busy}
                onClick={() => onAppBackgroundChange(APP_BACKGROUND_RANDOM)}
              >
                <span className="tm-settings-background-preview">
                  <AppBackgroundThumbnail option={randomPreviewOption} alt="" />
                  <span className="tm-settings-background-random-icon" aria-hidden>
                    <Shuffle size={18} strokeWidth={2.2} />
                  </span>
                </span>
                <span className="tm-settings-background-name">
                  {t("background.random")}
                </span>
                <span className="tm-settings-background-meta">
                  {t("background.defaultMeta")}
                </span>
              </button>
              {settings.availableAppBackgrounds.map((bg) => {
                const selected = settings.appBackground === bg.id;
                return (
                  <button
                    type="button"
                    className={`tm-settings-background-tile${
                      selected ? " is-selected" : ""
                    }`}
                    role="radio"
                    aria-checked={selected}
                    disabled={busy}
                    key={bg.id}
                    onClick={() => onAppBackgroundChange(bg.id)}
                  >
                    <span className="tm-settings-background-preview">
                      <AppBackgroundThumbnail option={bg} alt="" />
                    </span>
                    <span className="tm-settings-background-name">{bg.label}</span>
                  </button>
                );
              })}
            </div>
            {settings.availableAppBackgrounds.length === 0 ? (
              <p className="tm-tool-section-note">
                {t("background.noneFound")}
              </p>
            ) : null}

            <div className="tm-settings-background-custom">
              <div className="tm-settings-background-custom-header">
                <span className="tm-tool-field-label">
                  {t("background.custom.label")}
                </span>
                <button
                  type="button"
                  className="tm-settings-action-btn"
                  disabled={busy || !isTauriRuntime()}
                  onClick={() => {
                    void handleAddCustomBackground();
                  }}
                >
                  <Plus size={14} strokeWidth={2} aria-hidden />
                  {t("background.custom.add")}
                </button>
              </div>
              {settings.availableCustomAppBackgrounds.length > 0 ? (
                <div
                  className="tm-settings-background-grid"
                  role="radiogroup"
                  aria-label={t("background.custom.aria")}
                >
                  {settings.availableCustomAppBackgrounds.map((bg) => {
                    const selected = settings.appBackground === bg.id;
                    return (
                      <div
                        key={bg.id}
                        className={`tm-settings-background-tile tm-settings-background-tile--custom${
                          selected ? " is-selected" : ""
                        }`}
                      >
                        <button
                          type="button"
                          className="tm-settings-background-tile-select"
                          role="radio"
                          aria-checked={selected}
                          disabled={busy}
                          onClick={() => onAppBackgroundChange(bg.id)}
                        >
                          <span className="tm-settings-background-preview">
                            <AppBackgroundThumbnail option={bg} alt="" />
                          </span>
                          <span className="tm-settings-background-name">
                            {bg.label}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="tm-settings-background-delete"
                          disabled={busy}
                          aria-label={t("background.custom.removeAria", {
                            name: bg.label,
                          })}
                          onClick={(event) => {
                            event.stopPropagation();
                            onRemoveCustomAppBackground(bg.id);
                          }}
                        >
                          <Trash2 size={13} strokeWidth={2} aria-hidden />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="tm-tool-section-note">
                  {t("background.custom.empty")}
                </p>
              )}
            </div>

            <PillSlider
              className="tm-settings-background-opacity"
              label={t("background.opacity")}
              min={MIN_APP_BACKGROUND_OPACITY * 100}
              max={MAX_APP_BACKGROUND_OPACITY * 100}
              step={5}
              value={Math.round(settings.appBackgroundOpacity * 100)}
              valueText={`${Math.round(settings.appBackgroundOpacity * 100)}%`}
              disabled={busy || !hasAnyBackground}
              onChange={(value) => onAppBackgroundOpacityChange(value / 100)}
            />
          </div>
          }

        </ToolSection>

        <div className="tm-settings-side-stack">
          {mobileShell ? (
            <MobileLanguageRow
              value={settings.language}
              options={languageOptions}
              disabled={busy}
              onChange={onLanguageChange}
            />
          ) : (
          <ToolSection
            title={t("language.title")}
            subtitle={t("language.subtitle")}
            icon={Globe}
            className="tm-settings-section-language"
          >
            <div className="tm-tool-field tm-settings-language-field">
              <span className="tm-tool-field-label">
                {t("language.label")}
              </span>
              <AppSelect
                className="tm-settings-language-select"
                menuClassName="tm-settings-language-menu"
                size="md"
                value={settings.language}
                options={languageOptions}
                disabled={busy}
                aria-label={t("language.aria")}
                onChange={onLanguageChange}
              />
            </div>
            <TranslationQualityNotice variant="inline" />
          </ToolSection>
          )}

          <ToolSection
            title={t("performance.title")}
            subtitle={t("performance.subtitle")}
            icon={Gauge}
            collapsible="closed"
          >
            <ToolNumberField
              label={t("performance.concurrentGamesheets")}
              hint={t("performance.rangeHint")}
              value={settings.defaultSheetConcurrency}
              min={1}
              max={64}
              onChange={onConcurrencyChange}
            />
          </ToolSection>

          <ToolSection
            title={t("packBackups.title")}
            subtitle={t("packBackups.subtitle")}
            icon={Archive}
            collapsible="closed"
          >
            <GateToggle
              label={t("packBackups.beforeChanges")}
              checked={settings.backupBeforePackChanges}
              disabled={busy}
              onChange={onBackupBeforePackChangesChange}
            />
            <p className="tm-tool-section-note">{t("packBackups.beforeChangesHint")}</p>
            {packBackupTools.map((tool) => (
              <PackBackupModeField
                key={tool}
                tool={tool}
                settings={settings}
                disabled={busy}
                onChange={onPackBackupModeChange}
              />
            ))}
            <p className="tm-tool-section-note">{t("packBackups.toolsHint")}</p>
          </ToolSection>

          <ToolSection
            title={t("cache.title")}
            subtitle={t("cache.subtitle")}
            icon={HardDrive}
            collapsible="closed"
          >
            <div className="tm-settings-path-stack">
              <div className="tm-tool-field">
                <span className="tm-tool-field-label">
                  {t("cache.gameFilesRoot")}
                </span>
                <input
                  className="tm-tool-text-input"
                  value={settings.gameFilesRoot}
                  readOnly
                />
              </div>
              <div className="tm-tool-field">
                <span className="tm-tool-field-label">
                  {t("cache.splitCache")}
                </span>
                <input
                  className="tm-tool-text-input"
                  value={settings.splitCacheDir}
                  readOnly
                />
              </div>
            </div>
            <div className="tm-settings-actions">
              {mobileShell ? null : (
              <button
                type="button"
                className="tm-settings-action-btn"
                disabled={busy || !settings.gameFilesRoot}
                onClick={onOpenCacheFolder}
              >
                <FolderOpen size={14} strokeWidth={1.9} />
                {t("cache.openCacheFolder")}
              </button>
              )}
              <button
                type="button"
                className="tm-settings-action-btn"
                disabled={busy || !settings.gameFilesRoot}
                onClick={onRegenerateSpriteIndex}
              >
                <RefreshCw size={14} strokeWidth={1.9} />
                {t("cache.regenerateSpriteIndex")}
              </button>
              <button
                type="button"
                className="tm-settings-action-btn"
                disabled={busy}
                onClick={onResetDefaults}
              >
                <RotateCcw size={14} strokeWidth={1.9} />
                {t("cache.resetDefaults")}
              </button>
            </div>
            <p className="tm-tool-section-note">{t("cache.regenerateSpriteIndexHint")}</p>
          </ToolSection>

          {isTauriRuntime() || isSimulateUpdateEnabled() ? (
          <ToolSection
            title={t("updates.title")}
            subtitle={t("updates.subtitle")}
            icon={Download}
            className="tm-settings-section-updates"
            collapsible="closed"
          >
            <div className="tm-settings-actions">
              <button
                type="button"
                className="tm-settings-action-btn"
                disabled={busy || updateCheckBusy || operationRunning}
                onClick={onCheckForUpdates}
              >
                <RefreshCw size={14} strokeWidth={1.9} />
                {updateCheckBusy
                  ? t("updates.checking")
                  : t("updates.checkForUpdates")}
              </button>
            </div>
            {operationRunning ? (
              <p className="tm-tool-section-note">{t("updates.installBlocked")}</p>
            ) : null}
            {isAndroidPlatform() ? (
              <p className="tm-tool-section-note">{t("updates.androidInstallHint")}</p>
            ) : null}
            {isSimulateUpdateEnabled() ? (
              <p className="tm-tool-section-note">
                Simulated update mode (?simulateUpdate=1 or localStorage.tmSimulateUpdate=1) — install is a fake download only.
              </p>
            ) : null}
            {updateStatusMessage ? (
              updateStatusTone === "danger" ? (
                <div className="tm-settings-update-status" role="alert">
                  <StatusChip tone="danger">{updateStatusMessage}</StatusChip>
                </div>
              ) : (
                <p className="tm-tool-section-note">{updateStatusMessage}</p>
              )
            ) : null}
          </ToolSection>
          ) : null}

          <ToolSection
            title={t("geometryDash.title")}
            subtitle={
              mobileShell
                ? t("geometryDash.subtitleMobile")
                : t("geometryDash.subtitle")
            }
            icon={HardDrive}
            className="tm-settings-section-gd"
            collapsible="closed"
            hint={mobileShell ? gdStatus.label : undefined}
          >
            <div className="tm-settings-gd-status">
              <StatusChip tone={gdStatus.tone}>{gdStatus.label}</StatusChip>
              {settings.geometryDashOverrideActive ? (
                <StatusChip tone="warning">
                  {t("geometryDash.overrideActive")}
                </StatusChip>
              ) : null}
              {settings.geometryDashDetected ? (
                <StatusChip tone="neutral">
                  {t("geometryDash.detectedPathAvailable")}
                </StatusChip>
              ) : (
                <StatusChip tone="danger">
                  {t("geometryDash.noAutoDetect")}
                </StatusChip>
              )}
            </div>

            <FolderPathField
              label={t("geometryDash.installLocation")}
              value={draftPath}
              onChange={setDraftPath}
              pickFolder={pickFolder}
              placeholder={geometryDashPathPlaceholder()}
              onBrowse={(path) => {
                setDraftPath(path);
                onGeometryDashPathSelected(path);
              }}
            />

            {!settings.geometryDashDetected || mobileShell ? (
              <p className="tm-settings-meta-path">
                {mobileShell
                  ? t("geometryDash.androidHint")
                  : t("geometryDash.browseHint")}
              </p>
            ) : null}

            <div className="tm-settings-actions">
              {mobileShell ? (
                <button
                  type="button"
                  className="tm-settings-action-btn"
                  disabled={busy}
                  onClick={() => {
                    void androidRequestAllFilesAccess().catch(() => {
                      // Settings error path still allows manual redetect.
                    });
                  }}
                >
                  <FolderOpen size={14} strokeWidth={1.9} />
                  {t("errors:packInstaller.grantAllFilesAccess")}
                </button>
              ) : null}
              <button
                type="button"
                className="tm-settings-action-btn"
                disabled={busy || !draftPath.trim()}
                onClick={() => onGeometryDashPathSelected(draftPath.trim())}
              >
                <FolderOpen size={14} strokeWidth={1.9} />
                {t("geometryDash.applyPath")}
              </button>
              <button
                type="button"
                className="tm-settings-action-btn"
                disabled={busy || !settings.geometryDashOverrideActive}
                onClick={onClearGeometryDashOverride}
              >
                <RotateCcw size={14} strokeWidth={1.9} />
                {t("geometryDash.clearOverride")}
              </button>
              <button
                type="button"
                className="tm-settings-action-btn"
                disabled={busy}
                onClick={onRedetectGeometryDash}
              >
                <RefreshCw size={14} strokeWidth={1.9} />
                {t("geometryDash.redetect")}
              </button>
            </div>
          </ToolSection>
        </div>
      </div>
      {mobileShell && onAboutClick ? (
        <ToolSection title={t("navigation:homeScreen.aboutTitle")} collapsible="closed">
          <button type="button" className="tm-btn tm-btn-ghost tm-settings-about-link" onClick={onAboutClick}>
            {t("aboutLink")}
          </button>
        </ToolSection>
      ) : null}
    </ToolPage>
  );
}

/**
 * Android Language row (mock `#langRow` sheet button): shows the current language and
 * opens a bottom sheet with every locale as a 48px choice.
 */
function MobileLanguageRow({
  value,
  options,
  disabled,
  onChange,
}: {
  value: AppLanguage;
  options: AppSelectOption<AppLanguage>[];
  disabled: boolean;
  onChange: (language: AppLanguage) => void;
}) {
  const { t } = useTranslation("settings");
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  return (
    <>
      <button
        type="button"
        className="tm-m-sheet-btn"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span>{t("language.title")}</span>
        <span>{`${current?.label ?? value} ›`}</span>
      </button>
      <MobileSheet
        history
        open={open}
        kicker={t("title")}
        title={t("language.title")}
        className="tm-acc-sky"
        onClose={() => setOpen(false)}
      >
        <div className="tm-m-choice-list" role="radiogroup" aria-label={t("language.aria")}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={option.value === value}
              className={`tm-m-choice${option.value === value ? " is-on" : ""}`}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              {option.leading}
              <span className="tm-m-choice-label">{option.label}</span>
              {option.description ? <span className="tm-m-choice-meta">{option.description}</span> : null}
            </button>
          ))}
        </div>
        <TranslationQualityNotice variant="inline" />
      </MobileSheet>
    </>
  );
}
