import { useState } from "react";
import { Square, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  audioChangeKind,
  audioConflict,
  audioReplacement,
  audioSlot,
  audioWork,
  audioWriteRequest,
  changedAudioSlots,
  formatAudioLevel,
  type AudioSlot,
  type AudioWriteProgress,
  type AudioWriteReport,
} from "../../../domain/audio";
import type { AudioSession } from "../../../hooks/useAudioSession";
import { cancelAudioWrite, writeAudio } from "../../../services/tauriAudio";
import { basenameForDisplay } from "../../../utils/pathDisplay";
import { MenuMakerDialog } from "../menuMaker/MenuMakerDialog";
import { ToolPackBackupField } from "../ToolPackBackupField";
import { ChangeConflict } from "./ChangeConflict";
import { audioErrorText } from "./messages";
import { useAudioSlotName } from "./SoundList";

type WriteDialogProps = {
  session: AudioSession;
  /** Resolves once the backup choice is saved: the engine reads it from the settings file. */
  settingsSaved: () => Promise<void>;
  /** Nothing was written. The pack may not be what the list says, so it is read again. */
  onFailed: () => void;
  onClose: () => void;
};

type Run =
  | { state: "review"; error: unknown }
  | { state: "running"; progress: AudioWriteProgress | null; stopping: boolean }
  | { state: "done"; report: AudioWriteReport };

/** What will change in the pack, then the writing, then what was written. */
export function WriteDialog({ session, settingsSaved, onFailed, onClose }: WriteDialogProps) {
  const { t } = useTranslation(["tools", "errors"]);
  const nameOf = useAudioSlotName();
  const [run, setRun] = useState<Run>({ state: "review", error: null });
  const { state, dispatch } = session;
  const slots = changedAudioSlots(state);

  const start = async (): Promise<void> => {
    setRun({ state: "running", progress: null, stopping: false });
    try {
      await settingsSaved();
      const report = await writeAudio(audioWriteRequest(state), (progress) =>
        setRun((current) => (current.state === "running" ? { ...current, progress } : current)),
      );
      setRun({ state: "done", report });
      dispatch({ type: "written", pack: report.pack });
    } catch (error) {
      setRun({ state: "review", error });
      onFailed();
    }
  };
  const cancel = (): void => {
    setRun((current) => (current.state === "running" ? { ...current, stopping: true } : current));
    void cancelAudioWrite().catch(() => undefined);
  };

  /** Where the sound comes from and what is done to it on the way. */
  const describe = (slot: AudioSlot): string => {
    const draft = audioWork(state, slot.id).present;
    if (draft?.type !== "replace") {
      return t("tools:audio.write.backToGame");
    }
    const { edits, normalize } = draft.recipe;
    const used = audioReplacement(state, slot.id);
    const own = draft.source === used?.path;
    return [
      own ? null : basenameForDisplay(draft.source),
      own && used.formatDiffers && used.header
        ? `${used.header.format.toUpperCase()} → ${slot.file.slice(-3).toUpperCase()}`
        : null,
      edits.length > 0 ? t("tools:audio.write.edits", { count: edits.length }) : null,
      normalize.enabled ? `${formatAudioLevel(normalize.targetLufs)} LUFS` : null,
      used && used.name !== slot.file ? t("tools:audio.write.insteadOf", { file: used.name }) : null,
    ]
      .filter((part) => part !== null)
      .join(" · ");
  };

  const running = run.state === "running";
  const progress = running ? run.progress : null;
  const working = progress?.slot ? audioSlot(progress.slot) : undefined;
  return (
    <MenuMakerDialog
      name="audio-write"
      accent="amber"
      title={t(run.state === "done" ? "tools:audio.write.doneTitle" : "tools:audio.write.title")}
      subtitle={basenameForDisplay(state.packDir)}
      // A run is stopped with Cancel, not by closing the window over it.
      onClose={running ? () => undefined : onClose}
      footer={
        run.state === "review" ? (
          <>
            <button type="button" className="tm-btn tm-btn-ghost" onClick={onClose}>
              {t("tools:menuMaker.common.cancel")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-primary"
              data-audio-write="start"
              disabled={slots.length === 0 || slots.some((slot) => audioConflict(state, slot.id))}
              onClick={() => void start()}
            >
              <Upload size={14} strokeWidth={2} aria-hidden />
              {t("tools:audio.write.start", { count: slots.length })}
            </button>
          </>
        ) : running ? (
          <button
            type="button"
            className="tm-btn tm-btn-ghost"
            // From here on the files are swapped, which takes a moment and is not stopped halfway.
            disabled={run.stopping || (progress !== null && progress.stage !== "preparing")}
            onClick={cancel}
          >
            <Square size={14} strokeWidth={2} aria-hidden />
            {t(run.stopping ? "tools:menuMaker.generate.stopping" : "tools:menuMaker.common.cancel")}
          </button>
        ) : (
          <button type="button" className="tm-btn tm-btn-primary" onClick={onClose}>
            {t("tools:menuMaker.common.done")}
          </button>
        )
      }
    >
      {run.state === "review" ? (
        <div className="tm-mm-form">
          {run.error !== null ? (
            <p className="tm-mm-banner is-error" role="alert">
              {audioErrorText(t, run.error)}
            </p>
          ) : null}
          <ul className="tm-au-changes">
            {slots.map((slot) => {
              const kind = audioChangeKind(state, slot.id) ?? "changed";
              return (
                <li key={slot.id} data-audio-change={slot.id} data-audio-kind={kind}>
                  <span className={`tm-au-tag is-${kind}`}>{t(`tools:audio.states.${kind}`)}</span>
                  <b>{(kind === "removed" && audioReplacement(state, slot.id)?.name) || slot.file}</b>
                  <span>{nameOf(slot)}</span>
                  <span className="tm-fld-hint">
                    {describe(slot)}
                  </span>
                  <ChangeConflict slot={slot} session={session} />
                </li>
              );
            })}
          </ul>
          {slots.length === 0 ? <p className="tm-mm-empty">{t("tools:audio.list.empty.changed")}</p> : null}
          <ToolPackBackupField outputDir={state.packDir} />
        </div>
      ) : null}
      {running ? (
        <div className="tm-mm-form" role="status" aria-live="polite">
          <div
            className="tm-mm-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={progress?.total ?? slots.length}
            aria-valuenow={progress?.done ?? 0}
            aria-label={t("tools:audio.write.progressAria")}
          >
            <i style={{ width: `${progress ? ((progress.done / progress.total) * 100).toFixed(1) : 0}%` }} />
          </div>
          <p>
            {progress
              ? t(`tools:audio.write.stages.${progress.stage}`, { name: working ? nameOf(working) : "" })
              : t("tools:audio.write.starting")}
          </p>
        </div>
      ) : null}
      {run.state === "done" ? (
        <div className="tm-mm-form" data-audio-write="report">
          <ul className="tm-au-changes">
            {run.report.sounds.map((sound) => {
              const slot = audioSlot(sound.slot);
              return slot ? (
                <li key={sound.slot} data-audio-outcome={sound.outcome}>
                  <span className={`tm-au-tag is-${sound.outcome}`}>{t(`tools:audio.write.outcomes.${sound.outcome}`)}</span>
                  <b>{slot.file}</b>
                  <span>{nameOf(slot)}</span>
                  <span className="tm-fld-hint">
                    {sound.loudness?.lufs != null ? `${formatAudioLevel(sound.loudness.lufs)} LUFS` : ""}
                    {sound.loudness?.truePeak != null ? ` · ${formatAudioLevel(sound.loudness.truePeak)} dBTP` : ""}
                  </span>
                </li>
              ) : null;
            })}
          </ul>
          <p className="tm-fm-note">
            {t(run.report.backedUp ? "tools:audio.write.backedUp" : "tools:audio.write.notBackedUp")}
          </p>
          <p className="tm-fm-note">{t("tools:audio.write.reload")}</p>
        </div>
      ) : null}
    </MenuMakerDialog>
  );
}
