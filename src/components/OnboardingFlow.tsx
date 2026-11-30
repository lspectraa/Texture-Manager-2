import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FolderOpen,
  RefreshCw,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AppLanguage, AppSettingsView } from "../domain/settings";
import { APP_LANGUAGES } from "../i18n/languages";
import type { AppTheme } from "../utils/theme";
import { applyTheme, setStoredTheme } from "../utils/theme";
import { shortenPathForDisplay } from "../utils/pathDisplay";
import { geometryDashPathPlaceholder, isMobileShell } from "../utils/platform";
import type { PickFolderFn } from "./tools/types";
import { FolderPathField } from "./tools/layout";
import { GlassFrost } from "./GlassFrost";
import { LanguageFlag } from "./LanguageFlag";
import { ThemeStylePicker } from "./ThemeStylePicker";
import { AndroidStorageAccessPanel } from "./tools/AndroidStorageAccessPanel";

type OnboardingStepId = "language" | "theme" | "geometryDash" | "androidStorage";

const DESKTOP_STEPS: OnboardingStepId[] = ["language", "theme", "geometryDash"];
const MOBILE_STEPS: OnboardingStepId[] = ["language", "theme", "androidStorage"];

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
    return { tone: "danger", label: t("gd.notFound") };
  }
  if (settings.geometryDashOverrideActive) {
    return { tone: "warning", label: t("gd.manualOverride") };
  }
  return { tone: "success", label: t("gd.autoDetected") };
}

export type OnboardingFlowProps = {
  settings: AppSettingsView;
  busy?: boolean;
  error?: string | null;
  pickFolder: PickFolderFn;
  /** Mobile onboarding uses Android storage access instead of Geometry Dash path. */
  mobileStorageAccess?: boolean;
  onThemeChange: (theme: AppTheme) => void;
  onLanguagePreview?: (language: AppLanguage) => void;
  onGeometryDashPathSelected: (path: string) => void;
  onRedetectGeometryDash: () => void;
  onSettingsUpdated?: (settings: AppSettingsView) => void;
  onComplete: (choices: { language: AppLanguage; theme: AppTheme }) => void;
};

export function OnboardingFlow({
  settings,
  busy = false,
  error = null,
  pickFolder,
  mobileStorageAccess = false,
  onThemeChange,
  onLanguagePreview,
  onGeometryDashPathSelected,
  onRedetectGeometryDash,
  onSettingsUpdated,
  onComplete,
}: OnboardingFlowProps) {
  const { t } = useTranslation("onboarding");
  const titleId = useId();
  const steps = mobileStorageAccess ? MOBILE_STEPS : DESKTOP_STEPS;
  const [stepIndex, setStepIndex] = useState(0);
  const [language, setLanguage] = useState<AppLanguage>(() => settings.language);
  const [theme, setTheme] = useState<AppTheme>(() => settings.theme);
  const [storageAccessGranted, setStorageAccessGranted] = useState(false);
  const [draftPath, setDraftPath] = useState(
    () => settings.geometryDashResolved || settings.geometryDashDetected || "",
  );

  useEffect(() => {
    setDraftPath(
      settings.geometryDashResolved || settings.geometryDashDetected || "",
    );
  }, [settings.geometryDashResolved, settings.geometryDashDetected]);

  const stepId = steps[stepIndex] ?? "language";
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;
  const gdStatus = geometryDashStatus(settings, t);
  const displayPath = useMemo(() => {
    const path =
      settings.geometryDashResolved ||
      settings.geometryDashDetected ||
      draftPath.trim();
    return path ? shortenPathForDisplay(path) : t("gd.noInstallYet");
  }, [
    draftPath,
    settings.geometryDashDetected,
    settings.geometryDashResolved,
    t,
  ]);

  const stepTitle = (() => {
    switch (stepId) {
      case "language":
        return t("steps.language");
      case "theme":
        return t("steps.theme");
      case "geometryDash":
        return t("steps.geometryDash");
      case "androidStorage":
        return t("steps.androidStorage");
      default: {
        const _exhaustive: never = stepId;
        return _exhaustive;
      }
    }
  })();

  const handleThemeChange = (next: AppTheme) => {
    setTheme(next);
    applyTheme(next);
    setStoredTheme(next);
    onThemeChange(next);
  };

  const goNext = () => {
    if (isLast) {
      onComplete({ language, theme });
      return;
    }
    setStepIndex((index) => Math.min(steps.length - 1, index + 1));
  };

  const goBack = () => {
    setStepIndex((index) => Math.max(0, index - 1));
  };

  return (
    <div className="tm-onboarding">
      <div className="tm-onboarding-card tm-glass-card" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <GlassFrost />

        <header className="tm-onboarding-header">
          <span className="tm-onboarding-brand" aria-hidden>
            <img src="/app-icon.png" alt="" width={44} height={44} />
          </span>
          {isMobileShell() ? null : (
            <p className="tm-onboarding-kicker">
              {t("stepOf", { number: stepIndex + 1, total: steps.length })}
            </p>
          )}
          <h1 id={titleId} className="tm-onboarding-title">
            {stepTitle}
          </h1>
        </header>

        <div className="tm-onboarding-body">
          {stepId === "language" ? (
            <div className="tm-onboarding-language">
              <div
                className="tm-onboarding-language-scroll"
                role="radiogroup"
                aria-label={t("languageAria")}
                tabIndex={0}
              >
                {APP_LANGUAGES.map((option) => {
                  const selected = language === option.code;
                  return (
                    <button
                      key={option.code}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={busy}
                      className={`tm-onboarding-language-card${
                        selected ? " selected" : ""
                      }`}
                      onClick={() => {
                        setLanguage(option.code);
                        onLanguagePreview?.(option.code);
                      }}
                    >
                      <span className="tm-onboarding-language-icon" aria-hidden>
                        <LanguageFlag code={option.code} size={28} />
                      </span>
                      <span className="tm-onboarding-language-copy">
                        <span className="tm-onboarding-language-label">
                          {option.nativeName}
                        </span>
                        {option.englishName !== option.nativeName ? (
                          <span className="tm-onboarding-language-meta">
                            {option.englishName}
                          </span>
                        ) : null}
                      </span>
                      <StatusChip tone="success">{t("common:available")}</StatusChip>
                    </button>
                  );
                })}
              </div>
              <p className="tm-onboarding-hint">{t("languageHint")}</p>
            </div>
          ) : null}

          {stepId === "theme" ? (
            <ThemeStylePicker
              value={theme}
              onChange={handleThemeChange}
              disabled={busy}
              variant="onboarding"
              showTitle={false}
            />
          ) : null}

          {stepId === "geometryDash" ? (
            <div className="tm-onboarding-gd">
              <div className="tm-onboarding-gd-status">
                <StatusChip tone={gdStatus.tone}>{gdStatus.label}</StatusChip>
                {settings.geometryDashOverrideActive ? (
                  <StatusChip tone="warning">{t("gd.overrideActive")}</StatusChip>
                ) : null}
              </div>

              <p className="tm-onboarding-gd-path" title={draftPath || undefined}>
                {displayPath}
              </p>

              <FolderPathField
                label={t("gd.installLocation")}
                value={draftPath}
                onChange={setDraftPath}
                pickFolder={pickFolder}
                placeholder={geometryDashPathPlaceholder()}
                onBrowse={(path) => {
                  setDraftPath(path);
                  onGeometryDashPathSelected(path);
                }}
              />

              <div className="tm-onboarding-gd-actions">
                <button
                  type="button"
                  className="tm-settings-action-btn"
                  disabled={busy || !draftPath.trim()}
                  onClick={() => onGeometryDashPathSelected(draftPath.trim())}
                >
                  <FolderOpen size={14} strokeWidth={1.9} />
                  {t("gd.applyPath")}
                </button>
                <button
                  type="button"
                  className="tm-settings-action-btn"
                  disabled={busy}
                  onClick={onRedetectGeometryDash}
                >
                  <RefreshCw size={14} strokeWidth={1.9} />
                  {t("gd.redetect")}
                </button>
              </div>

              {!settings.geometryDashFound ? (
                <p className="tm-onboarding-warning" role="status">
                  {t("gd.notFoundWarning")}
                </p>
              ) : (
                <p className="tm-onboarding-hint">
                  <CheckCircle2 size={14} strokeWidth={2.1} aria-hidden />
                  {t("gd.looksGood")}
                </p>
              )}
            </div>
          ) : null}

          {stepId === "androidStorage" ? (
            <div className="tm-onboarding-android-storage">
              <p className="tm-onboarding-hint">{t("androidStorage.hint")}</p>
              <AndroidStorageAccessPanel
                geometryDashFound={settings.geometryDashFound}
                onSettingsUpdated={onSettingsUpdated}
                onAccessStatusChanged={setStorageAccessGranted}
                showReadyHint
                className="tm-android-geode-access--onboarding"
              />
            </div>
          ) : null}

          {error ? (
            <p className="tm-tool-inline-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <footer className="tm-onboarding-footer">
          <div className="tm-onboarding-nav">
            <button
              type="button"
              className="tm-onboarding-nav-btn tm-onboarding-nav-btn--ghost"
              disabled={isFirst || busy}
              onClick={goBack}
            >
              <ArrowLeft size={16} strokeWidth={2.1} aria-hidden />
              {t("common:back")}
            </button>
            <button
              type="button"
              className="tm-onboarding-nav-btn tm-onboarding-nav-btn--primary"
              disabled={busy || (stepId === "language" && !language)}
              onClick={goNext}
            >
              {isLast
                ? stepId === "androidStorage" && !storageAccessGranted
                  ? t("androidStorage.skipFinish")
                  : t("common:finish")
                : t("common:next")}
              {isLast ? (
                <CheckCircle2 size={16} strokeWidth={2.1} aria-hidden />
              ) : (
                <ArrowRight size={16} strokeWidth={2.1} aria-hidden />
              )}
            </button>
          </div>

          <div
            className="tm-onboarding-progress"
            role="tablist"
            aria-label={t("progressAria")}
          >
            {steps.map((id, index) => {
              const active = index === stepIndex;
              const complete = index < stepIndex;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={t("stepAria", { number: index + 1, id })}
                  className={`tm-onboarding-dot${active ? " is-active" : ""}${
                    complete ? " is-complete" : ""
                  }`}
                  disabled={busy}
                  onClick={() => setStepIndex(index)}
                />
              );
            })}
          </div>
        </footer>
      </div>
    </div>
  );
}
