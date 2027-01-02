import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  FileAudio,
  Maximize,
  Play,
  Redo2,
  Repeat,
  RotateCcw,
  Scissors,
  Square,
  Trash2,
  TrendingDown,
  TrendingUp,
  Undo2,
  Volume2,
  VolumeX,
  Wrench,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  AUDIO_PEAK_RANGE,
  AUDIO_TARGET_RANGE,
  audioMeasureKey,
  audioReplacement,
  audioSound,
  audioWork,
  clampAudioRange,
  formatAudioLevel,
  formatAudioTime,
  zoomAudioRange,
  type AudioAnalysis,
  type AudioEdit,
  type AudioLoudness,
  type AudioNormalize,
  type AudioRange,
  type AudioRecipe,
  type AudioSlot,
} from "../../../domain/audio";
import type { AudioSession } from "../../../hooks/useAudioSession";
import { getAudioPcm } from "../../../services/tauriAudio";
import { basenameForDisplay } from "../../../utils/pathDisplay";
import { GateToggle } from "../layout/GateToggle";
import { PillSlider } from "../layout/PillSlider";
import { SegmentedControl } from "../layout/SegmentedControl";
import { massFxHistoryShortcut } from "../massFx/LayerStyleEditor";
import { ChangeConflict } from "./ChangeConflict";
import { useAudioAnalysis, type AudioPlayback } from "./hooks";
import { audioErrorText } from "./messages";
import { useAudioSlotName } from "./SoundList";
import { Waveform } from "./Waveform";

const ZOOM_STEP = 2;
const FADE_RANGE = { min: 0.01, max: 5, step: 0.01, start: 0.5 };
const VOLUME_RANGE = { min: -24, max: 24, step: 0.5 };
/** Quieter than this is silence. Room noise of a microphone is about here. */
const SILENCE_RANGE = { min: -80, max: -20, step: 1, start: -50 };

/** What is shown and played: the file as it was chosen, or what will be in the pack. */
type Side = "original" | "result";

type SoundEditorProps = {
  slot: AudioSlot;
  session: AudioSession;
  playback: AudioPlayback;
  /** A window is open over the screen: the keys are for it. */
  covered: boolean;
  onChooseFile: () => void;
};

const button = "tm-btn tm-btn-ghost tm-btn--sm";

function IconButton({
  label,
  shortcut,
  disabled,
  pressed,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`${button} tm-fm-icon-btn${pressed ? " is-on" : ""}`}
      aria-label={label}
      aria-pressed={pressed}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Loudness, peak, length and format, of the file as it was chosen and as it will be written. */
function Readings({ slot, analysis, changed }: { slot: AudioSlot; analysis: AudioAnalysis; changed: boolean }) {
  const { t } = useTranslation("tools");
  const level = (value: number | null, unit: string): string =>
    value === null ? t("audio.readings.silent") : `${formatAudioLevel(value)} ${unit}`;
  const row = (side: Side, loudness: AudioLoudness, frames: number, format: string) => (
    <tr data-audio-reading={side}>
      <th scope="row">{t(`audio.sides.${side}`)}</th>
      <td>{level(loudness.lufs, "LUFS")}</td>
      <td>{level(loudness.truePeak, "dBTP")}</td>
      <td>{formatAudioTime(frames / analysis.rate)}</td>
      <td>{format}</td>
    </tr>
  );
  const sourceFormat = analysis.format === "other" ? t("audio.readings.otherFormat") : analysis.format.toUpperCase();
  return (
    <table className="tm-au-readings">
      <thead>
        <tr>
          <td />
          <th scope="col">{t("audio.readings.loudness")}</th>
          <th scope="col">{t("audio.readings.peak")}</th>
          <th scope="col">{t("audio.readings.length")}</th>
          <th scope="col">{t("audio.readings.format")}</th>
        </tr>
      </thead>
      <tbody>
        {row("original", analysis.source, analysis.sourceFrames, sourceFormat)}
        {row("result", analysis.result, analysis.frames, changed ? slot.file.slice(-3).toUpperCase() : sourceFormat)}
      </tbody>
    </table>
  );
}

function NormalizeFields({
  normalize,
  analysis,
  onChange,
}: {
  normalize: AudioNormalize;
  analysis: AudioAnalysis;
  onChange: (normalize: AudioNormalize, key?: string) => void;
}) {
  const { t } = useTranslation("tools");
  const { result, gainDb, peakLimited, copied } = analysis;
  let outcome: string;
  if (!normalize.enabled) {
    outcome = t("audio.normalize.off");
  } else if (analysis.edited.lufs === null) {
    outcome = t("audio.normalize.silent");
  } else if (copied) {
    outcome = t("audio.normalize.same");
  } else {
    outcome = t("audio.normalize.change", { db: `${gainDb > 0 ? "+" : ""}${formatAudioLevel(gainDb)}` });
  }
  return (
    <div className="tm-au-normalize">
      <GateToggle
        label={t("audio.normalize.title")}
        checked={normalize.enabled}
        onChange={(enabled) => onChange({ ...normalize, enabled })}
      />
      <LevelSliders levels={normalize} disabled={!normalize.enabled} onChange={(levels, key) => onChange({ ...normalize, ...levels }, key)} />
      <p className="tm-fm-note" role="status" data-audio-outcome>
        {outcome}
      </p>
      {peakLimited && result.lufs !== null ? (
        <p className="tm-fm-note is-warning" data-audio-peak-limited>
          {t("audio.normalize.peakLimited", { db: formatAudioLevel(normalize.targetLufs - result.lufs) })}
        </p>
      ) : null}
    </div>
  );
}

/** The target and the peak limit, of one sound or of the batch. */
export function LevelSliders<T extends Pick<AudioNormalize, "targetLufs" | "peakLimit">>({
  levels,
  disabled = false,
  onChange,
}: {
  levels: T;
  disabled?: boolean;
  onChange: (levels: { targetLufs: number; peakLimit: number }, key: string) => void;
}) {
  const { t } = useTranslation("tools");
  const { targetLufs, peakLimit } = levels;
  return (
    <div className="tm-au-sliders">
      <PillSlider
        label={t("audio.normalize.target")}
        value={targetLufs}
        {...AUDIO_TARGET_RANGE}
        valueText={`${formatAudioLevel(targetLufs)} LUFS`}
        disabled={disabled}
        onChange={(value) => onChange({ targetLufs: value, peakLimit }, "target")}
      />
      <PillSlider
        label={t("audio.normalize.limit")}
        value={peakLimit}
        {...AUDIO_PEAK_RANGE}
        valueText={`${formatAudioLevel(peakLimit)} dBTP`}
        disabled={disabled}
        onChange={(value) => onChange({ targetLufs, peakLimit: value }, "limit")}
      />
    </div>
  );
}

/** The sound that is selected in the list: its picture, the tools, and how loud it will be. */
export function SoundEditor({ slot, session, playback, covered, onChooseFile }: SoundEditorProps) {
  const { t } = useTranslation("tools");
  const name = useAudioSlotName()(slot);
  const { state, dispatch } = session;
  const work = audioWork(state, slot.id);
  const used = audioReplacement(state, slot.id);
  const sound = audioSound(state, slot.id);
  const { stop } = playback;
  const draft = work.present;

  const undo = (): void => dispatch({ type: "undo", slot: slot.id });
  const redo = (): void => dispatch({ type: "redo", slot: slot.id });

  useEffect(() => {
    if (covered) {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent): void => {
      const step = massFxHistoryShortcut(event);
      if (step) {
        event.preventDefault();
        dispatch({ type: step, slot: slot.id });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [covered, dispatch, slot.id]);
  // Another sound, or another file for it.
  useEffect(() => stop, [stop, slot.id, sound?.source]);

  return (
    <section className="tm-fm-pane tm-au-editor" data-audio-slot={slot.id} data-testid="audio-editor" aria-label={name}>
      <header className="tm-fm-pane-head">
        <div className="tm-au-title">
          <h3>{name}</h3>
          <span className="tm-fm-pane-sub">{slot.file}</span>
        </div>
        <div className="tm-fm-row tm-au-buttons">
          <IconButton label={t("massFx.undo")} shortcut={t("massFx.undoShortcut")} disabled={work.past.length === 0} onClick={undo}>
            <Undo2 size={14} strokeWidth={2} aria-hidden />
          </IconButton>
          <IconButton label={t("massFx.redo")} shortcut={t("massFx.redoShortcut")} disabled={work.future.length === 0} onClick={redo}>
            <Redo2 size={14} strokeWidth={2} aria-hidden />
          </IconButton>
          <IconButton
            label={t("audio.editor.revert")}
            disabled={!draft}
            onClick={() => dispatch({ type: "revert", slot: slot.id })}
          >
            <RotateCcw size={14} strokeWidth={2} aria-hidden />
          </IconButton>
          {used ? (
            <button
              type="button"
              className={button}
              disabled={draft?.type === "remove"}
              onClick={() => dispatch({ type: "remove", slot: slot.id })}
            >
              <Trash2 size={14} strokeWidth={2} aria-hidden />
              {t("audio.editor.remove")}
            </button>
          ) : null}
          <button type="button" className={button} onClick={onChooseFile}>
            <FileAudio size={14} strokeWidth={2} aria-hidden />
            {t("audio.editor.choose")}
          </button>
        </div>
      </header>
      <div className="tm-fm-pane-body">
        {slot.useConfirmed ? null : <p className="tm-fm-note is-warning">{t("audio.editor.unconfirmed")}</p>}
        <ChangeConflict slot={slot} session={session} />
        {used && !draft && (used.caseDiffers || used.formatDiffers) ? (
          <div className="tm-fm-warn" role="note">
            <AlertTriangle size={15} strokeWidth={2} aria-hidden />
            <div>
              {used.caseDiffers ? <p>{t("audio.editor.caseDiffers", { found: used.name, file: slot.file })}</p> : null}
              {used.formatDiffers && used.header ? (
                <p>{t("audio.editor.formatDiffers", { found: used.header.format.toUpperCase(), file: slot.file })}</p>
              ) : null}
            </div>
            <button type="button" className={button} onClick={() => dispatch({ type: "repair", slot: slot.id })}>
              <Wrench size={14} strokeWidth={2} aria-hidden />
              {t("audio.editor.repair")}
            </button>
          </div>
        ) : null}
        {sound ? (
          <OpenSound
            // A file of the pack that another program changed is another sound under the same name.
            key={used && sound.source === used.path ? audioMeasureKey(used) : sound.source}
            slot={slot}
            sound={sound}
            session={session}
            playback={playback}
            covered={covered}
          />
        ) : (
          <div className="tm-au-empty">
            <p>{t(draft?.type === "remove" ? "audio.editor.willRemove" : "audio.editor.empty")}</p>
            <p className="tm-fm-note">{t("audio.editor.formats", { format: slot.file.slice(-3).toUpperCase() })}</p>
          </div>
        )}
      </div>
    </section>
  );
}

const NO_EDITS: readonly AudioEdit[] = [];

type OpenSoundProps = Omit<SoundEditorProps, "onChooseFile"> & { sound: { source: string; recipe: AudioRecipe } };

function OpenSound({ slot, sound, session, playback, covered }: OpenSoundProps) {
  const { t } = useTranslation(["tools", "errors"]);
  const { dispatch } = session;
  const { source, recipe } = sound;
  const { analysis, error, current } = useAudioAnalysis(slot.id, sound);
  const { playing, play, stop, position } = playback;

  const [side, setSide] = useState<Side>("result");
  const [loop, setLoop] = useState(false);
  const [wantedView, setView] = useState<AudioRange | null>(null);
  const [wantedSelection, setSelection] = useState<AudioRange | null>(null);
  const [wantedCursor, setCursor] = useState(0);
  const [fadeSeconds, setFadeSeconds] = useState(FADE_RANGE.start);
  const [volume, setVolume] = useState(0);
  const [threshold, setThreshold] = useState(SILENCE_RANGE.start);

  const original = side === "original";
  const edits = original || recipe.edits.length === 0 ? NO_EDITS : recipe.edits;
  const frames = analysis ? (original ? analysis.sourceFrames : analysis.frames) : 0;
  const rate = analysis?.rate ?? 1;
  const channels = analysis?.channels ?? 1;
  const gainDb = !analysis || original || analysis.copied ? 0 : analysis.gainDb;

  // An edit or an undo can leave a shorter sound than the one these were made in.
  const view = useMemo(() => clampAudioRange(wantedView ?? { start: 0, end: frames }, frames), [wantedView, frames]);
  const selection = useMemo(() => {
    const end = Math.min(wantedSelection?.end ?? 0, frames);
    return wantedSelection && wantedSelection.start < end ? { start: wantedSelection.start, end } : null;
  }, [wantedSelection, frames]);
  const cursor = Math.min(wantedCursor, frames);

  const whole = { start: 0, end: frames };
  const start = (from: number, part: AudioRange): void =>
    play({
      read: (range) => getAudioPcm(source, edits, gainDb, range),
      rate,
      channels,
      ...part,
      from: from >= part.start && from < part.end ? from : part.start,
      loop,
    });
  const halt = (): void => {
    setCursor(Math.round(position() ?? cursor));
    stop();
  };
  const toggle = (): void => {
    if (playing) {
      halt();
    } else if (current && frames > 0) {
      start(selection ? selection.start : cursor, selection ?? whole);
    }
  };

  const edit = (next: AudioEdit, keepsSelection = false): void => {
    dispatch({ type: "edit", slot: slot.id, edit: next });
    if (!keepsSelection) {
      setSelection(null);
      // What is left starts where the removed part did, or at the start of the trimmed sound.
      setCursor(next.type === "cut" ? next.start : 0);
      if (next.type !== "cut") {
        setView(null);
      }
    }
  };
  const canEdit = current && !original && frames > 0;
  const canCut = canEdit && selection !== null && (selection.start > 0 || selection.end < frames);
  const cut = (): void => {
    if (canCut && selection) {
      edit({ type: "cut", ...selection });
    }
  };
  const fade = (type: "fadeIn" | "fadeOut"): void => {
    const length = Math.max(1, Math.min(frames, Math.round(fadeSeconds * rate)));
    const range =
      selection ?? (type === "fadeIn" ? { start: 0, end: length } : { start: frames - length, end: frames });
    edit({ type, ...range }, true);
  };

  const now = useRef({ toggle, cut, start, position, playing, selection, whole });
  now.current = { toggle, cut, start, position, playing, selection, whole };
  // What plays is what is on the screen. With another gain it goes on from where it is. After an
  // edit that place is another one, so it stops.
  useEffect(() => stop, [stop, edits]);
  useEffect(() => {
    const { playing: plays, position: heard, selection: part, whole: all, start: startAgain } = now.current;
    if (plays) {
      startAgain(heard() ?? 0, part ?? all);
    }
  }, [gainDb, loop]);

  // The space bar plays and Delete cuts, as in other editors, unless a control has the key.
  useEffect(() => {
    if (covered) {
      return;
    }
    const onKey = (event: globalThis.KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const free = target === document.body || target?.closest(".tm-au-stage");
      if (!free || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.key === " ") {
        event.preventDefault();
        now.current.toggle();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        now.current.cut();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [covered]);

  if (error !== null) {
    return (
      <p className="tm-mm-banner is-error" role="alert">
        {audioErrorText(t, error)}
      </p>
    );
  }
  if (!analysis) {
    return <p className="tm-mm-empty tm-mm-fill">{t("tools:audio.editor.loading")}</p>;
  }

  const zoomed = view.end - view.start < frames;
  const middle = selection ? (selection.start + selection.end) / 2 : (view.start + view.end) / 2;
  const seconds = (value: number): string => `${value.toFixed(2)} s`;
  return (
    <>
      {basenameForDisplay(source) === slot.file ? null : (
        <p className="tm-au-source" title={source}>
          {basenameForDisplay(source)}
        </p>
      )}
      <div className="tm-au-transport" role="toolbar" aria-label={t("tools:audio.transport.aria")}>
        <button
          type="button"
          className="tm-btn tm-btn-primary tm-btn--sm"
          data-audio-play={playing ? "playing" : "stopped"}
          disabled={!playing && !current}
          onClick={toggle}
          title={t("tools:audio.transport.shortcut")}
        >
          {playing ? <Square size={14} strokeWidth={2} aria-hidden /> : <Play size={14} strokeWidth={2} aria-hidden />}
          {t(
            playing
              ? "tools:audio.transport.stop"
              : selection
                ? "tools:audio.transport.playSelection"
                : "tools:audio.transport.play",
          )}
        </button>
        <IconButton label={t("tools:audio.transport.loop")} pressed={loop} onClick={() => setLoop(!loop)}>
          <Repeat size={14} strokeWidth={2} aria-hidden />
        </IconButton>
        <SegmentedControl<Side>
          value={side}
          options={[
            { value: "original", label: t("tools:audio.sides.original") },
            { value: "result", label: t("tools:audio.sides.result") },
          ]}
          onChange={(next) => {
            setSide(next);
            if (recipe.edits.length > 0) {
              // The two have other lengths, so a place in one is not the same place in the other.
              setSelection(null);
              setView(null);
              setCursor(0);
            }
          }}
          aria-label={t("tools:audio.sides.aria")}
        />
        <div className="tm-fm-row tm-au-push">
          <IconButton
            label={t("tools:audio.wave.zoomOut")}
            disabled={!zoomed}
            onClick={() => setView(zoomAudioRange(view, ZOOM_STEP, middle, frames))}
          >
            <ZoomOut size={14} strokeWidth={2} aria-hidden />
          </IconButton>
          <IconButton
            label={t("tools:audio.wave.zoomIn")}
            onClick={() => setView(zoomAudioRange(view, 1 / ZOOM_STEP, middle, frames))}
          >
            <ZoomIn size={14} strokeWidth={2} aria-hidden />
          </IconButton>
          <IconButton
            label={t(selection ? "tools:audio.wave.zoomSelection" : "tools:audio.wave.zoomAll")}
            disabled={!selection && !zoomed}
            onClick={() => setView(selection)}
          >
            <Maximize size={14} strokeWidth={2} aria-hidden />
          </IconButton>
        </div>
      </div>

      <Waveform
        source={source}
        edits={edits}
        frames={frames}
        rate={rate}
        gain={10 ** (gainDb / 20)}
        view={view}
        onView={setView}
        selection={selection}
        onSelection={(next) => {
          setSelection(next);
          if (playing && next) {
            stop();
          }
        }}
        cursor={cursor}
        onCursor={(frame) => {
          setCursor(frame);
          if (playing) {
            start(frame, whole);
          }
        }}
        playing={playing}
        position={position}
      />
      <p className="tm-fm-note">
        {t(original ? "tools:audio.wave.originalHint" : "tools:audio.wave.hint")}
      </p>

      <div className="tm-au-lower">
        <div className="tm-au-tools" role="group" aria-label={t("tools:audio.tools.aria")}>
          <div className="tm-fm-row tm-au-buttons">
            <button
              type="button"
              className={button}
              disabled={!canCut}
              onClick={() => selection && edit({ type: "trim", ...selection })}
            >
              <Scissors size={14} strokeWidth={2} aria-hidden />
              {t("tools:audio.tools.trim")}
            </button>
            <button type="button" className={button} disabled={!canCut} onClick={cut}>
              <Trash2 size={14} strokeWidth={2} aria-hidden />
              {t("tools:audio.tools.cut")}
            </button>
          </div>
          <div className="tm-au-tool">
            <PillSlider
              label={t("tools:audio.tools.fadeLength")}
              value={selection ? (selection.end - selection.start) / rate : fadeSeconds}
              {...FADE_RANGE}
              valueText={seconds(selection ? (selection.end - selection.start) / rate : fadeSeconds)}
              disabled={!canEdit || selection !== null}
              onChange={setFadeSeconds}
            />
            <button type="button" className={button} disabled={!canEdit} onClick={() => fade("fadeIn")}>
              <TrendingUp size={14} strokeWidth={2} aria-hidden />
              {t("tools:audio.tools.fadeIn")}
            </button>
            <button type="button" className={button} disabled={!canEdit} onClick={() => fade("fadeOut")}>
              <TrendingDown size={14} strokeWidth={2} aria-hidden />
              {t("tools:audio.tools.fadeOut")}
            </button>
          </div>
          <div className="tm-au-tool">
            <PillSlider
              label={t(selection ? "tools:audio.tools.volumeSelection" : "tools:audio.tools.volume")}
              value={volume}
              {...VOLUME_RANGE}
              valueText={`${volume > 0 ? "+" : ""}${formatAudioLevel(volume)} dB`}
              disabled={!canEdit}
              onChange={setVolume}
              onReset={() => setVolume(0)}
            />
            <button
              type="button"
              className={button}
              disabled={!canEdit || volume === 0}
              onClick={() => {
                edit({ type: "gain", ...(selection ?? whole), db: volume }, true);
                setVolume(0);
              }}
            >
              <Volume2 size={14} strokeWidth={2} aria-hidden />
              {t("tools:audio.tools.applyVolume")}
            </button>
          </div>
          <div className="tm-au-tool">
            <PillSlider
              label={t("tools:audio.tools.silence")}
              value={threshold}
              {...SILENCE_RANGE}
              valueText={`${formatAudioLevel(threshold)} dB`}
              disabled={!canEdit}
              onChange={setThreshold}
              onReset={() => setThreshold(SILENCE_RANGE.start)}
            />
            <button
              type="button"
              className={button}
              disabled={!canEdit}
              onClick={() => edit({ type: "trimSilence", threshold })}
            >
              <VolumeX size={14} strokeWidth={2} aria-hidden />
              {t("tools:audio.tools.trimSilence")}
            </button>
          </div>
        </div>

        <div className="tm-au-levels">
          <NormalizeFields
            normalize={recipe.normalize}
            analysis={analysis}
            onChange={(normalize, key) => dispatch({ type: "normalize", slot: slot.id, normalize, key })}
          />
          <Readings slot={slot} analysis={analysis} changed={audioWork(session.state, slot.id).present !== null} />
        </div>
      </div>
      {playback.error !== null ? (
        <p className="tm-mm-banner is-error" role="alert">
          {t("tools:audio.transport.failed", { error: audioErrorText(t, playback.error) })}
        </p>
      ) : null}
    </>
  );
}
