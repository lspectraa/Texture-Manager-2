import { useMemo, useRef, useState } from "react";
import { AlertTriangle, FolderOpen, Info, Play, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MENU_MAKER_QUALITIES,
  type MenuMakerGenerateProgress,
  type MenuMakerGenerateReport,
  type MenuMakerNote,
  type MenuMakerQuality,
} from "../../../domain/menuMaker";
import { pickMenuMakerFolder } from "../../../services/menuMakerPickers";
import { cancelMenuMakerRun, generateMenuMakerPack } from "../../../services/tauriMenuMaker";
import { openPathInOs } from "../../../services/tauriSettings";
import { groupMenuMakerNotes, menuMakerErrorText, menuMakerNoteHelp, menuMakerNoteTitle } from "./messages";
import { MenuMakerDialog, assetName, buttonLabel } from "./parts";
import { useMenuMaker } from "./studio";

/** The id of a library picture: the SHA-256 of its file. */
const LIBRARY_ID = /^[0-9a-f]{64}$/;
/** Buttons named under a note before "and N more". */
const MAX_NAMED_BUTTONS = 8;

type Run =
  | { state: "setup" }
  | { state: "running"; progress: MenuMakerGenerateProgress | null; stopping: boolean }
  | { state: "done"; report: MenuMakerGenerateReport }
  | { state: "failed"; error: string; cancelled: boolean };

/** What a run reported, by kind: what it means, what it is about and which buttons it touches. */
export function NoteList({ notes }: { notes: readonly MenuMakerNote[] }) {
  const { t } = useTranslation("tools");
  const { library } = useMenuMaker();
  const groups = groupMenuMakerNotes(notes);
  // A note is about a picture of the library (by its id), a symbol or a font (by its name).
  const subjectName = (subject: string): string =>
    LIBRARY_ID.test(subject) ? assetName(t, library, subject) : subject;
  if (groups.length === 0) {
    return <p className="tm-mm-hint">{t("menuMaker.generate.noNotes")}</p>;
  }
  return (
    <ul className="tm-mm-notes">
      {groups.map((group) => (
        <li key={group.code} className={`tm-mm-note-group is-${group.level}`} data-note={group.code}>
          <span className="tm-mm-note-icon">
            {group.level === "warning" ? (
              <AlertTriangle size={15} strokeWidth={2.2} aria-hidden />
            ) : (
              <Info size={15} strokeWidth={2.2} aria-hidden />
            )}
          </span>
          <div>
            <strong>
              {menuMakerNoteTitle(t, group.code)} · {t("menuMaker.generate.noteButtons", { count: group.sprites.length })}
            </strong>
            <p>{menuMakerNoteHelp(t, group.code)}</p>
            {group.subjects.length > 0 ? (
              <p className="tm-mm-note-subjects">
                {group.subjects.map(subjectName).join(", ")}
              </p>
            ) : null}
            <p className="tm-mm-note-buttons">
              {group.sprites.slice(0, MAX_NAMED_BUTTONS).map(buttonLabel).join(", ")}
              {group.sprites.length > MAX_NAMED_BUTTONS
                ? ` ${t("menuMaker.generate.andMore", { count: group.sprites.length - MAX_NAMED_BUTTONS })}`
                : ""}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Generating: which qualities, where to, the run with its progress and Cancel, and what it
 * made and reported. The pack always goes to a folder of its own; the source is never changed.
 */
export function GenerateDialog() {
  const { t } = useTranslation(["tools", "errors"]);
  const studio = useMenuMaker();
  const { project, buttons, sourceInfo } = studio;
  const available = useMemo(
    () => MENU_MAKER_QUALITIES.filter((quality) => sourceInfo?.qualities.includes(quality)),
    [sourceInfo],
  );
  const [qualities, setQualities] = useState<readonly MenuMakerQuality[]>(available);
  const [outputDir, setOutputDir] = useState<string | null>(null);
  const [run, setRun] = useState<Run>({ state: "setup" });
  const stopping = useRef(false);

  if (!project) {
    return null;
  }
  const generated = buttons.filter((entry) => entry.outcome.kind === "generate").length;
  const kept = buttons.length - generated;
  const running = run.state === "running";
  const chosen = available.filter((quality) => qualities.includes(quality));

  const start = async (): Promise<void> => {
    stopping.current = false;
    setRun({ state: "running", progress: null, stopping: false });
    const answer = await generateMenuMakerPack(
      {
        project,
        // Every quality the source has is the engine's "all": it is asked for by leaving them out.
        qualities: chosen.length === available.length ? [] : [...chosen],
        outputDir: outputDir ?? undefined,
      },
      (progress) => setRun((current) => (current.state === "running" ? { ...current, progress } : current)),
    );
    if (answer.ok) {
      setRun({ state: "done", report: answer.value });
    } else {
      setRun({
        state: "failed",
        cancelled: stopping.current,
        error: answer.unavailable
          ? t("tools:menuMaker.unavailable.title")
          : menuMakerErrorText(t, answer.error),
      });
    }
  };

  const cancel = (): void => {
    stopping.current = true;
    setRun((current) => (current.state === "running" ? { ...current, stopping: true } : current));
    void cancelMenuMakerRun();
  };

  const chooseFolder = async (): Promise<void> => {
    const folder = await pickMenuMakerFolder(t("tools:menuMaker.generate.pickFolder"));
    if (folder) {
      setOutputDir(folder);
    }
  };

  const progress = run.state === "running" ? run.progress : null;
  const share = progress && progress.sheetsTotal > 0 ? progress.sheetsDone / progress.sheetsTotal : 0;

  return (
    <MenuMakerDialog
      name="generate"
      title={t("tools:menuMaker.generate.title")}
      subtitle={t("tools:menuMaker.generate.subtitle")}
      // A run is stopped with Cancel, not by closing the window over it.
      onClose={running ? () => undefined : studio.closeDialog}
      footer={
        run.state === "setup" || run.state === "failed" ? (
          <>
            <button type="button" className="tm-btn tm-btn-ghost" onClick={studio.closeDialog}>
              {t("tools:menuMaker.common.close")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-primary"
              disabled={generated === 0 || chosen.length === 0}
              onClick={() => void start()}
            >
              <Play size={14} strokeWidth={2} aria-hidden />
              {run.state === "failed" ? t("tools:menuMaker.generate.again") : t("tools:menuMaker.generate.start")}
            </button>
          </>
        ) : run.state === "running" ? (
          <button type="button" className="tm-btn tm-btn-ghost" disabled={run.stopping} onClick={cancel}>
            <Square size={14} strokeWidth={2} aria-hidden />
            {run.stopping ? t("tools:menuMaker.generate.stopping") : t("tools:menuMaker.common.cancel")}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="tm-btn tm-btn-ghost"
              onClick={() => void openPathInOs(run.report.outputDir).catch(() => undefined)}
            >
              <FolderOpen size={14} strokeWidth={2} aria-hidden />
              {t("tools:menuMaker.generate.openFolder")}
            </button>
            <button type="button" className="tm-btn tm-btn-primary" onClick={studio.closeDialog}>
              {t("tools:menuMaker.common.done")}
            </button>
          </>
        )
      }
    >
      {run.state === "setup" || run.state === "failed" ? (
        <div className="tm-mm-form">
          {run.state === "failed" ? (
            <p className="tm-mm-banner is-error" role="alert">
              {run.cancelled ? t("tools:menuMaker.generate.cancelled") : run.error}
            </p>
          ) : null}
          <div className="tm-mm-stats">
            <div>
              <strong>{generated}</strong>
              <span>{t("tools:menuMaker.generate.willGenerate")}</span>
            </div>
            <div>
              <strong>{kept}</strong>
              <span>{t("tools:menuMaker.generate.willKeep")}</span>
            </div>
          </div>
          {generated === 0 ? (
            <p className="tm-mm-hint is-warning">{t("tools:menuMaker.errors.nothingToGenerate")}</p>
          ) : null}

          <fieldset className="tm-mm-checks">
            <legend>{t("tools:menuMaker.generate.qualities")}</legend>
            {available.length === 0 ? <p className="tm-mm-hint is-warning">{t("tools:menuMaker.errors.noSheets")}</p> : null}
            {available.map((quality) => (
              <label key={quality} className="tm-chk">
                <input
                  type="checkbox"
                  checked={qualities.includes(quality)}
                  onChange={(event) =>
                    setQualities(
                      event.target.checked ? [...qualities, quality] : qualities.filter((entry) => entry !== quality),
                    )
                  }
                />
                <span className="tm-chk-ui" aria-hidden="true" />
                <span className="tm-chk-lab">{t(`tools:menuMaker.qualities.${quality}`)}</span>
              </label>
            ))}
          </fieldset>

          <fieldset className="tm-mm-checks">
            <legend>{t("tools:menuMaker.generate.output")}</legend>
            <label className="tm-chk tm-chk--radio">
              <input type="radio" name="tm-mm-output" checked={outputDir === null} onChange={() => setOutputDir(null)} />
              <span className="tm-chk-ui" aria-hidden="true" />
              <span className="tm-chk-copy">
                <span className="tm-chk-lab">{t("tools:menuMaker.generate.outputNew")}</span>
                <span className="tm-fld-hint">{t("tools:menuMaker.generate.outputNewHint")}</span>
              </span>
            </label>
            <label className="tm-chk tm-chk--radio">
              <input
                type="radio"
                name="tm-mm-output"
                checked={outputDir !== null}
                onChange={() => void chooseFolder()}
              />
              <span className="tm-chk-ui" aria-hidden="true" />
              <span className="tm-chk-copy">
                <span className="tm-chk-lab">{t("tools:menuMaker.generate.outputChosen")}</span>
                <span className="tm-fld-hint">{outputDir ?? t("tools:menuMaker.generate.outputChosenHint")}</span>
              </span>
            </label>
            {outputDir !== null ? (
              <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => void chooseFolder()}>
                <FolderOpen size={14} strokeWidth={2} aria-hidden />
                {t("tools:menuMaker.generate.pickFolder")}
              </button>
            ) : null}
          </fieldset>
          <p className="tm-mm-hint">{t("tools:menuMaker.generate.safe")}</p>
        </div>
      ) : null}

      {run.state === "running" ? (
        <div className="tm-mm-form" role="status" aria-live="polite">
          <div
            className="tm-mm-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress?.sheetsTotal ?? 0}
            aria-valuenow={progress?.sheetsDone ?? 0}
            aria-label={t("tools:menuMaker.generate.progressAria")}
          >
            <i style={{ width: `${(share * 100).toFixed(1)}%` }} />
          </div>
          <p>
            {progress
              ? t("tools:menuMaker.generate.progress", {
                  done: progress.sheetsDone,
                  total: progress.sheetsTotal,
                  sheet: progress.sheet,
                })
              : t("tools:menuMaker.generate.starting")}
          </p>
        </div>
      ) : null}

      {run.state === "done" ? (
        <div className="tm-mm-form">
          <div className="tm-mm-stats">
            <div>
              <strong>{run.report.generated}</strong>
              <span>{t("tools:menuMaker.generate.generated")}</span>
            </div>
            <div>
              <strong>{run.report.kept}</strong>
              <span>{t("tools:menuMaker.generate.kept")}</span>
            </div>
            <div>
              <strong>{(run.report.elapsedMs / 1000).toFixed(1)} s</strong>
              <span>{t("tools:menuMaker.generate.elapsed")}</span>
            </div>
          </div>
          <div className="tm-fld">
            <span className="tm-fld-lab">{t("tools:menuMaker.generate.folder")}</span>
            <code className="tm-mm-path">{run.report.outputDir}</code>
            <span className="tm-fld-hint">
              {t("tools:menuMaker.generate.files", {
                credits: run.report.creditsFile,
                provenance: run.report.provenanceFile,
              })}
            </span>
          </div>
          <h4 className="tm-mm-subhead">{t("tools:menuMaker.generate.notes")}</h4>
          <NoteList notes={run.report.notes} />
          <h4 className="tm-mm-subhead">{t("tools:menuMaker.generate.sheets")}</h4>
          <table className="tm-mm-table">
            <thead>
              <tr>
                <th>{t("tools:menuMaker.generate.sheet")}</th>
                <th>{t("tools:menuMaker.generate.generated")}</th>
                <th>{t("tools:menuMaker.generate.kept")}</th>
              </tr>
            </thead>
            <tbody>
              {run.report.sheets.map((sheet) => (
                <tr key={sheet.sheet}>
                  <td>{sheet.sheet}</td>
                  <td>{sheet.generated}</td>
                  <td>{sheet.kept}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </MenuMakerDialog>
  );
}
