import { useEffect, useId, useMemo, useState } from "react";
import { AlertTriangle, RefreshCw, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { installedPackTitle, type InstalledPack } from "../../../domain/packInstaller";
import { listInstalledPacks } from "../../../services/tauriPackInstaller";
import { AppSelect } from "../../AppSelect";
import { FolderPathField, ToolField, ToolSection } from "../layout";
import type { PickFolderFn } from "../types";
import { isShowcaseCancelled, showcaseErrorText } from "./messages";
import type { ShowcasePack } from "./useShowcasePack";

type PackSectionProps = {
  packDir: string;
  onPackDirChange: (dir: string) => void;
  pickFolder: PickFolderFn;
  pack: ShowcasePack;
  onStop: () => void;
  onReadAgain: () => void;
  onOpenSettings: () => void;
};

/** Files that could not be read, named before "and more" in the list. */
const MAX_UNREADABLE_SHOWN = 30;

function useLibraryPacks(): InstalledPack[] {
  const [packs, setPacks] = useState<InstalledPack[]>([]);
  useEffect(() => {
    let current = true;
    // Without a library a folder can still be chosen, so a failure needs no message here.
    listInstalledPacks()
      .catch(() => [])
      .then((found) => {
        if (current) {
          setPacks(found ?? []);
        }
      });
    return () => {
      current = false;
    };
  }, []);
  return packs;
}

/** Which pack the picture is of: one of the library, or any folder. Under it, what was read. */
export function PackSection({
  packDir,
  onPackDirChange,
  pickFolder,
  pack,
  onStop,
  onReadAgain,
  onOpenSettings,
}: PackSectionProps) {
  const { t } = useTranslation("tools");
  const packs = useLibraryPacks();
  const progressId = useId();
  const options = useMemo(
    () =>
      packs
        .map((entry) => ({
          value: entry.path,
          label: installedPackTitle(entry),
          description: entry.metadata?.author?.trim() || undefined,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [packs],
  );
  const inLibrary = options.some(({ value }) => value === packDir);
  const progress = pack.status === "reading" ? pack.progress : null;

  return (
    <ToolSection title={t("showcase.pack.title")} ornaments={false} className="tm-sc-sec">
      {options.length > 0 ? (
        <ToolField label={t("showcase.pack.library")}>
          {/* At the root of the page: this column scrolls, and would cut the list off. */}
          <AppSelect
            portal
            aria-label={t("showcase.pack.library")}
            menuClassName="tm-sc-menu tm-sc-packs"
            value={inLibrary ? packDir : ""}
            options={
              inLibrary ? options : [{ value: "", label: t("showcase.pack.choose"), disabled: true }, ...options]
            }
            onChange={onPackDirChange}
          />
        </ToolField>
      ) : null}
      <FolderPathField
        label={t("showcase.pack.folder")}
        value={packDir}
        onChange={onPackDirChange}
        pickFolder={(assign, settings) => pickFolder(assign, { ...settings, importToSandbox: false })}
        placeholder="C:/path/to/texturepack"
      />

      {pack.status === "reading" ? (
        <div className="tm-sc-reading" role="status">
          <span id={progressId}>
            {progress && progress.total > 0
              ? t(progress.stage === "planning" ? "showcase.pack.planning" : "showcase.pack.progress", {
                  done: progress.done,
                  total: progress.total,
                })
              : t("showcase.pack.reading")}
          </span>
          <progress
            aria-labelledby={progressId}
            max={progress?.total || 1}
            value={progress && progress.total > 0 ? progress.done : undefined}
          />
          <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={onStop}>
            <Square size={13} strokeWidth={2} aria-hidden />
            {t("showcase.pack.stop")}
          </button>
        </div>
      ) : null}

      {pack.status === "failed" ? (
        <div className="tm-sc-note is-warning" role="alert">
          <AlertTriangle size={15} strokeWidth={2.2} aria-hidden />
          <div>
            <p>{showcaseErrorText(t, pack.error)}</p>
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm"
              data-again={isShowcaseCancelled(pack.error) ? "stopped" : "failed"}
              onClick={onReadAgain}
            >
              <RefreshCw size={13} strokeWidth={2} aria-hidden />
              {t("showcase.pack.again")}
            </button>
          </div>
        </div>
      ) : null}

      {pack.status === "ready" ? (
        <>
          {pack.summary.compared ? (
            <p className="tm-fld-hint" role="status" data-compared="true">
              {pack.summary.unchanged > 0
                ? t("showcase.pack.unchanged", { count: pack.summary.unchanged })
                : t("showcase.pack.compared")}
            </p>
          ) : (
            <div className="tm-sc-note is-warning" role="status" data-compared="false">
              <AlertTriangle size={15} strokeWidth={2.2} aria-hidden />
              <div>
                <p>{t("showcase.pack.notCompared")}</p>
                <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={onOpenSettings}>
                  {t("showcase.pack.openSettings")}
                </button>
              </div>
            </div>
          )}
          {pack.summary.unreadable.length > 0 ? (
            <details className="tm-sc-unreadable">
              <summary>{t("showcase.pack.unreadable", { count: pack.summary.unreadable.length })}</summary>
              <ul>
                {pack.summary.unreadable.slice(0, MAX_UNREADABLE_SHOWN).map((file) => (
                  <li key={file}>{file}</li>
                ))}
                {pack.summary.unreadable.length > MAX_UNREADABLE_SHOWN ? <li>…</li> : null}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
    </ToolSection>
  );
}
