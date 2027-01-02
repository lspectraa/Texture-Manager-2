import { useRef, useState } from "react";
import { AlertTriangle, FolderOpen, Info, Play, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  FONT_MAKER_QUALITIES,
  fontMakerPlannedFiles,
  isFontMakerLevelSlot,
  type FontMakerGenerateProgress,
  type FontMakerGenerateReport,
} from "../../../domain/fontMaker";
import { cancelFontMakerRun, generateFontMakerFonts, pickFontMakerFolder } from "../../../services/tauriFontMaker";
import { openPathInOs } from "../../../services/tauriSettings";
import { MenuMakerDialog } from "../menuMaker/MenuMakerDialog";
import { fontMakerSizesText } from "./FontPane";
import { fontMakerErrorText } from "./messages";
import { useFontMaker } from "./studio";

/** Missing characters named before "and N more". */
const MAX_MISSING_SHOWN = 16;

type Run =
  | { state: "setup" }
  | { state: "running"; progress: FontMakerGenerateProgress | null; stopping: boolean }
  | { state: "done"; report: FontMakerGenerateReport }
  | { state: "failed"; error: string; cancelled: boolean };

/** Every file of these slots: the slot once, then a line for each quality. */
function FileTable({ slots }: { slots: readonly string[] }) {
  const { t } = useTranslation("tools");
  return (
    <table className="tm-fm-files" data-files={slots.length * FONT_MAKER_QUALITIES.length * 2}>
      <thead>
        <tr>
          <th>{t("fontMaker.table.slot")}</th>
          <th>{t("fontMaker.table.resolution")}</th>
          <th>{t("fontMaker.table.font")}</th>
          <th>{t("fontMaker.table.atlas")}</th>
        </tr>
      </thead>
      <tbody>
        {fontMakerPlannedFiles(slots).map((file) => (
          <tr key={file.fnt} className={file.quality === FONT_MAKER_QUALITIES[0] ? "is-first" : undefined}>
            <td>{file.quality === FONT_MAKER_QUALITIES[0] ? file.slot : ""}</td>
            <td>{t(`fontMaker.qualities.${file.quality}`)}</td>
            <td>{file.fnt}</td>
            <td>{file.png}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Generating: what will be written, and where; the run with its progress and Cancel; what was
 * written. One run writes every font of the session at SD, HD and UHD, and no other font.
 */
export function GenerateDialog() {
  const { t } = useTranslation(["tools", "errors"]);
  const studio = useFontMaker();
  const { config, missingSlots } = studio;
  const [outputDir, setOutputDir] = useState<string | null>(null);
  const [run, setRun] = useState<Run>({ state: "setup" });
  const stopping = useRef(false);

  if (!config) {
    return null;
  }
  const slots = config.fonts.map((font) => font.slot);
  const count = slots.length;
  const files = count * FONT_MAKER_QUALITIES.length * 2;
  const running = run.state === "running";
  const blocked = missingSlots.length > 0;
  const untouched = slots.some(isFontMakerLevelSlot)
    ? t("tools:fontMaker.generate.untouchedOthers")
    : t("tools:fontMaker.generate.untouchedAll");

  const start = async (): Promise<void> => {
    stopping.current = false;
    setRun({ state: "running", progress: null, stopping: false });
    const answer = await generateFontMakerFonts(
      { config, outputDir: outputDir ?? undefined, name: studio.sessionName ?? undefined },
      (progress) => setRun((current) => (current.state === "running" ? { ...current, progress } : current)),
    );
    if (answer.ok) {
      setRun({ state: "done", report: answer.value });
    } else {
      setRun({
        state: "failed",
        cancelled: stopping.current,
        error: answer.unavailable ? t("tools:fontMaker.unavailable.title") : fontMakerErrorText(t, answer.error),
      });
    }
  };

  const cancel = (): void => {
    stopping.current = true;
    setRun((current) => (current.state === "running" ? { ...current, stopping: true } : current));
    void cancelFontMakerRun();
  };

  const chooseFolder = async (): Promise<void> => {
    const folder = await pickFontMakerFolder(t("tools:fontMaker.generate.pickFolder"));
    if (folder) {
      setOutputDir(folder);
    }
  };

  const progress = run.state === "running" ? run.progress : null;
  const share = progress && progress.total > 0 ? progress.done / progress.total : 0;

  return (
    <MenuMakerDialog
      name="font-maker-generate"
      title={t("tools:fontMaker.generate.title", { count })}
      subtitle={
        run.state === "done"
          ? t("tools:fontMaker.generate.doneSubtitle")
          : t("tools:fontMaker.generate.subtitle", { slots: slots.join(", ") })
      }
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
              disabled={blocked}
              data-generate="start"
              onClick={() => void start()}
            >
              <Play size={14} strokeWidth={2} aria-hidden />
              {t("tools:fontMaker.generate.start", { count })}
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
            <button type="button" className="tm-btn tm-btn-primary" data-generate="done" onClick={studio.closeDialog}>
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
              {run.cancelled ? t("tools:fontMaker.generate.cancelled") : run.error}
            </p>
          ) : null}
          {missingSlots.map((slot) => (
            <p key={slot} className="tm-fm-warn" role="alert" data-generate-missing={slot}>
              <AlertTriangle size={15} strokeWidth={2.2} aria-hidden />
              <span>
                {t("tools:fontMaker.generate.missingFont", {
                  slot,
                  font: config.fonts.find((font) => font.slot === slot)?.font.family ?? "",
                })}
              </span>
            </p>
          ))}
          <div className="tm-fm-sums">
            {config.fonts.map((font) => (
              <div key={font.slot} className="tm-fm-sum" data-sum={font.slot}>
                <b>{font.slot}</b>
                <span>{font.font.family}</span>
                <span className="tm-fld-hint">{fontMakerSizesText(t, font.size)}</span>
              </div>
            ))}
          </div>
          <span className="tm-fm-lab">
            <span>{t("tools:fontMaker.generate.files")}</span>
            <span>{t("tools:fontMaker.generate.fileCount", { count: files })}</span>
          </span>
          <FileTable slots={slots} />
          <p className="tm-fm-safe" data-generate="untouched">
            {untouched}
          </p>

          <fieldset className="tm-mm-checks tm-fm-dest">
            <legend>{t("tools:fontMaker.generate.where")}</legend>
            <label className="tm-chk tm-chk--radio">
              <input type="radio" name="tm-fm-output" checked={outputDir === null} onChange={() => setOutputDir(null)} />
              <span className="tm-chk-ui" aria-hidden="true" />
              <span className="tm-chk-copy">
                <span className="tm-chk-lab">{t("tools:fontMaker.generate.outputNew")}</span>
                <span className="tm-fld-hint">{t("tools:fontMaker.generate.outputNewHint")}</span>
              </span>
            </label>
            <label className="tm-chk tm-chk--radio">
              <input
                type="radio"
                name="tm-fm-output"
                checked={outputDir !== null}
                onChange={() => void chooseFolder()}
              />
              <span className="tm-chk-ui" aria-hidden="true" />
              <span className="tm-chk-copy">
                <span className="tm-chk-lab">{t("tools:fontMaker.generate.outputChosen")}</span>
                <span className="tm-fld-hint">{outputDir ?? t("tools:fontMaker.generate.outputChosenHint")}</span>
              </span>
            </label>
            {outputDir !== null ? (
              <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => void chooseFolder()}>
                <FolderOpen size={14} strokeWidth={2} aria-hidden />
                {t("tools:fontMaker.configs.chooseFolder")}
              </button>
            ) : null}
          </fieldset>
          <p className="tm-fm-note">
            <Info size={14} strokeWidth={2.2} aria-hidden />
            <span>{t("tools:fontMaker.font.license")}</span>
          </p>
        </div>
      ) : null}

      {run.state === "running" ? (
        <div className="tm-mm-form" role="status" aria-live="polite">
          <div
            className="tm-mm-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress?.total ?? 0}
            aria-valuenow={progress?.done ?? 0}
            aria-label={t("tools:fontMaker.generate.progressAria")}
          >
            <i style={{ width: `${(share * 100).toFixed(1)}%` }} />
          </div>
          <p>
            {progress
              ? t("tools:fontMaker.generate.progress", {
                  done: progress.done,
                  total: progress.total,
                  file: progress.file,
                })
              : t("tools:fontMaker.generate.starting")}
          </p>
        </div>
      ) : null}

      {run.state === "done" ? (
        <div className="tm-mm-form" data-generate="report">
          <div className="tm-mm-stats">
            <div>
              <strong>{run.report.fonts.length}</strong>
              <span>{t("tools:fontMaker.generate.fontsDone", { count: run.report.fonts.length })}</span>
            </div>
            <div>
              <strong>{run.report.files.length}</strong>
              <span>{t("tools:fontMaker.generate.filesDone", { count: run.report.files.length })}</span>
            </div>
            <div>
              <strong>{(run.report.elapsedMs / 1000).toFixed(1)} s</strong>
              <span>{t("tools:menuMaker.generate.elapsed")}</span>
            </div>
          </div>
          <div className="tm-fld">
            <span className="tm-fld-lab">{t("tools:fontMaker.generate.folder")}</span>
            <code className="tm-mm-path">{run.report.outputDir}</code>
            <span className="tm-fld-hint">
              {t("tools:fontMaker.generate.record", { record: run.report.recordFile })}
            </span>
          </div>
          {run.report.fonts
            .filter((font) => font.missing.length > 0)
            .map((font) => (
              <p key={font.slot} className="tm-fm-warn" data-report-missing={font.slot}>
                <AlertTriangle size={15} strokeWidth={2.2} aria-hidden />
                <span>
                  <b>{font.slot}</b>{" "}
                  {t("tools:fontMaker.font.missingCharacters", { count: font.missing.length, font: font.family })}{" "}
                  <span className="tm-fm-chars">{font.missing.slice(0, MAX_MISSING_SHOWN).join(" ")}</span>
                  {font.missing.length > MAX_MISSING_SHOWN
                    ? ` ${t("tools:fontMaker.font.andMore", { count: font.missing.length - MAX_MISSING_SHOWN })}`
                    : ""}
                </span>
              </p>
            ))}
          <FileTable slots={run.report.fonts.map((font) => font.slot)} />
          <p className="tm-fm-safe">{untouched}</p>
          <p className="tm-mm-hint">{t("tools:fontMaker.generate.configSeparate")}</p>
        </div>
      ) : null}
    </MenuMakerDialog>
  );
}
