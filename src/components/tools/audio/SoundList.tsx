import { useState } from "react";
import { AlertTriangle, FileAudio, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  AUDIO_CATEGORIES,
  AUDIO_SLOTS,
  audioChangeKind,
  audioConflict,
  audioMeasureKey,
  audioReplacement,
  audioSlot,
  audioWork,
  formatAudioLevel,
  formatAudioTime,
  type AudioSlot,
  type AudioUnusedSound,
} from "../../../domain/audio";
import type { AudioSession } from "../../../hooks/useAudioSession";
import { SegmentedControl } from "../layout/SegmentedControl";

/** The name of a sound in the user's language. The songs of the levels have their own. */
export function useAudioSlotName(): (slot: AudioSlot) => string {
  const { t } = useTranslation("tools");
  return (slot) => slot.title ?? t(`audio.slots.${slot.id}`);
}

const FILTERS = ["all", "inPack", "changed"] as const;
type Filter = (typeof FILTERS)[number];

type SoundListProps = {
  session: AudioSession;
  /** The sound under the files that are dragged over the window. */
  dropSlot: string | null;
  /** `null`: all of them, for the levels they share. */
  onSelect: (slot: string | null) => void;
  /** Takes a file of the pack that the game does not use for one of its sounds. */
  onUse: (slot: string, path: string) => void;
  /** Reads the pack folder again. */
  onReload: () => void;
};

function SoundRow({ slot, session, dropping, onSelect }: { slot: AudioSlot; session: AudioSession; dropping: boolean; onSelect: () => void }) {
  const { t } = useTranslation("tools");
  const name = useAudioSlotName()(slot);
  const { state, measured } = session;
  const used = audioReplacement(state, slot.id);
  const change = audioChangeKind(state, slot.id);
  const found = used && measured[audioMeasureKey(used)];
  const loudness = found && found !== "failed" ? found.lufs : undefined;
  const seconds = found && found !== "failed" ? found.seconds : used?.header?.seconds;
  // A new file is measured in the editor; these numbers are those of the file in the pack.
  const facts =
    used && change !== "added" && change !== "replaced"
      ? [
          used.header ? used.header.format.toUpperCase() : t("audio.list.unreadable"),
          seconds != null ? formatAudioTime(seconds) : null,
          loudness !== undefined
            ? loudness === null
              ? t("audio.readings.silent")
              : `${formatAudioLevel(loudness)} LUFS`
            : null,
        ].filter((fact) => fact !== null)
      : [];
  const conflict = audioConflict(state, slot.id);
  const warns = conflict || (used && !change && (used.caseDiffers || used.formatDiffers || !used.header));
  const state_ = change ?? (used ? "inPack" : null);
  return (
    <li>
      <button
        type="button"
        className={`tm-au-row${state.selected === slot.id ? " is-on" : ""}${dropping ? " is-drop" : ""}`}
        aria-current={state.selected === slot.id ? "true" : undefined}
        data-audio-slot={slot.id}
        data-audio-state={state_ ?? "game"}
        onClick={onSelect}
      >
        <span className="tm-au-row-name">{name}</span>
        {warns ? (
          <AlertTriangle
            size={13}
            strokeWidth={2.2}
            className="is-warning"
            aria-label={conflict ? t("audio.editor.conflict", { file: slot.file }) : t("audio.list.warning")}
          />
        ) : null}
        {state_ ? <span className={`tm-au-tag is-${state_}`}>{t(`audio.states.${state_}`)}</span> : null}
        <span className="tm-au-row-file">{slot.file}</span>
        <span className="tm-au-row-facts">{facts.join(" · ")}</span>
      </button>
    </li>
  );
}

function UnusedRow({ sound, session, onUse }: { sound: AudioUnusedSound; session: AudioSession; onUse: SoundListProps["onUse"] }) {
  const { t } = useTranslation("tools");
  const nameOf = useAudioSlotName();
  const selected = session.state.selected;
  const slot = audioSlot(sound.slot ?? selected ?? "");
  const usable = sound.header !== null && slot;
  return (
    <li className="tm-au-other" data-audio-other={sound.relative}>
      <FileAudio size={14} strokeWidth={2} aria-hidden />
      <div>
        <span className="tm-au-other-name">{sound.relative}</span>
        <span className="tm-fld-hint">{t(`audio.unused.${sound.reason}`)}</span>
      </div>
      {usable ? (
        <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => onUse(slot.id, sound.path)}>
          {t("audio.list.useFor", { name: nameOf(slot) })}
        </button>
      ) : null}
    </li>
  );
}

/** Every sound of the game by category, then the audio files of the pack that the game ignores. */
export function SoundList({ session, dropSlot, onSelect, onUse, onReload }: SoundListProps) {
  const { t } = useTranslation("tools");
  const [filter, setFilter] = useState<Filter>("all");
  const { state } = session;
  const counts: Record<Filter, number> = {
    all: AUDIO_SLOTS.length,
    inPack: state.pack?.replacements.length ?? 0,
    changed: session.changes,
  };
  const shown = AUDIO_SLOTS.filter(
    (slot) =>
      filter === "all" ||
      (filter === "inPack" ? audioReplacement(state, slot.id) : audioWork(state, slot.id).present) != null,
  );
  const unused = state.pack?.unused ?? [];
  return (
    <section className="tm-fm-pane tm-au-list" aria-label={t("audio.list.title")} data-testid="audio-list">
      <header className="tm-fm-pane-head">
        <h3>{t("audio.list.title")}</h3>
        <button
          type="button"
          className="tm-btn tm-btn-ghost tm-btn--sm tm-fm-icon-btn"
          aria-label={t("audio.pack.reload")}
          title={t("audio.pack.reload")}
          onClick={onReload}
        >
          <RefreshCw size={14} strokeWidth={2} aria-hidden />
        </button>
        <SegmentedControl
          value={filter}
          options={FILTERS.map((value) => ({ value, label: `${t(`audio.list.filters.${value}`)} ${counts[value]}` }))}
          onChange={setFilter}
          aria-label={t("audio.list.filterAria")}
        />
      </header>
      <div className="tm-fm-pane-body">
        <button
          type="button"
          className={`tm-au-row${state.selected === null ? " is-on" : ""}`}
          aria-current={state.selected === null ? "true" : undefined}
          data-audio-all
          onClick={() => onSelect(null)}
        >
          <span className="tm-au-row-name">{t("audio.batch.title")}</span>
          <span className="tm-au-row-file">
            {`${formatAudioLevel(state.levels.targetLufs)} LUFS · ${formatAudioLevel(state.levels.peakLimit)} dBTP`}
          </span>
        </button>
        {AUDIO_CATEGORIES.map((category) => {
          const slots = shown.filter((slot) => slot.category === category);
          return slots.length > 0 ? (
            <div key={category} className="tm-au-category">
              <h4 className="tm-fm-lab">
                <span>{t(`audio.categories.${category}`)}</span>
              </h4>
              <ul>
                {slots.map((slot) => (
                  <SoundRow
                    key={slot.id}
                    slot={slot}
                    session={session}
                    dropping={dropSlot === slot.id}
                    onSelect={() => onSelect(slot.id)}
                  />
                ))}
              </ul>
              {category === "menu" ? <p className="tm-fm-note">{t("audio.list.noButtonSound")}</p> : null}
            </div>
          ) : null;
        })}
        {shown.length === 0 ? <p className="tm-mm-empty">{t(`audio.list.empty.${filter}`)}</p> : null}
        {unused.length > 0 && filter !== "changed" ? (
          <div className="tm-au-category" data-testid="audio-unused">
            <h4 className="tm-fm-lab">
              <span>{t("audio.list.unused")}</span>
              <span>{unused.length}</span>
            </h4>
            <p className="tm-fm-note">{t("audio.list.unusedHint")}</p>
            <ul>
              {unused.map((sound) => (
                <UnusedRow key={sound.path} sound={sound} session={session} onUse={onUse} />
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
