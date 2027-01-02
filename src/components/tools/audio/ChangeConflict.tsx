import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { audioConflict, type AudioSlot } from "../../../domain/audio";
import type { AudioSession } from "../../../hooks/useAudioSession";

/**
 * Shown where the pack has another file by now than the one a change was started for. The engine
 * does not write such a change, so the way on is to drop it. Undo brings it back.
 */
export function ChangeConflict({ slot, session }: { slot: AudioSlot; session: AudioSession }) {
  const { t } = useTranslation("tools");
  return audioConflict(session.state, slot.id) ? (
    <div className="tm-fm-warn tm-au-conflict" role="note" data-audio-conflict={slot.id}>
      <AlertTriangle size={15} strokeWidth={2} aria-hidden />
      <p>{t("audio.editor.conflict", { file: slot.file })}</p>
      <button
        type="button"
        className="tm-btn tm-btn-ghost tm-btn--sm"
        onClick={() => session.dispatch({ type: "revert", slot: slot.id })}
      >
        {t("audio.leave.discard")}
      </button>
    </div>
  ) : null;
}
