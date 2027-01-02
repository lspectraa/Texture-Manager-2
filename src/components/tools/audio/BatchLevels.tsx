import { AudioLines } from "lucide-react";
import { useTranslation } from "react-i18next";
import { audibleAudioSlots, audioSound } from "../../../domain/audio";
import type { AudioSession } from "../../../hooks/useAudioSession";
import { isMobileShell } from "../../../utils/platform";
import { LevelSliders } from "./SoundEditor";

/**
 * What is shown while no sound is selected: one loudness for every sound of the pack, and for
 * each file that is added.
 */
export function BatchLevels({ session }: { session: AudioSession }) {
  const { t } = useTranslation("tools");
  const { state, dispatch } = session;
  const slots = audibleAudioSlots(state).map((slot) => slot.id);
  const normalized = slots.filter((slot) => audioSound(state, slot)?.recipe.normalize.enabled);
  const apply = (enabled: boolean): void =>
    dispatch({ type: "normalizeMany", slots: enabled ? slots : normalized, enabled });
  return (
    <section className="tm-fm-pane tm-au-editor" aria-label={t("audio.batch.title")} data-testid="audio-batch">
      <header className="tm-fm-pane-head">
        <h3>{t("audio.batch.title")}</h3>
      </header>
      <div className="tm-fm-pane-body">
        <p className="tm-au-lead">{t("audio.editor.none")}</p>
        {isMobileShell() ? null : <p className="tm-fm-note">{t("audio.drop.hint")}</p>}
        <div className="tm-fm-group">
          <LevelSliders levels={state.levels} onChange={(levels) => dispatch({ type: "levels", levels })} />
          <p className="tm-fm-note">{t("audio.batch.hint")}</p>
          <div className="tm-fm-row tm-au-buttons">
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm"
              disabled={slots.length === 0}
              onClick={() => apply(true)}
            >
              <AudioLines size={14} strokeWidth={2} aria-hidden />
              {t("audio.batch.apply", { count: slots.length })}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-ghost tm-btn--sm"
              disabled={normalized.length === 0}
              onClick={() => apply(false)}
            >
              {t("audio.batch.off")}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
