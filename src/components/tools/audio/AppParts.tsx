import { useTranslation } from "react-i18next";
import type { AudioSession } from "../../../hooks/useAudioSession";
import { MenuMakerDialog } from "../menuMaker/MenuMakerDialog";

/**
 * The question before changes of the Audio tool are lost: another pack is opened, or the window
 * closes. The app shows it over whatever tool is open.
 */
export function AudioLeavePrompt({ session }: { session: AudioSession }) {
  const { t } = useTranslation(["tools", "navigation"]);
  if (!session.asking) {
    return null;
  }
  const stay = (): void => session.answer(false);
  return (
    <MenuMakerDialog
      name="audio-unsaved"
      size="ask"
      overAll
      accent="amber"
      title={t("tools:audio.leave.title")}
      subtitle={t("navigation:tools.audio.label")}
      onClose={stay}
      footer={
        <>
          <button type="button" className="tm-btn tm-btn-ghost" onClick={stay}>
            {t("tools:menuMaker.common.cancel")}
          </button>
          <button
            type="button"
            className="tm-btn tm-btn-primary"
            data-unsaved="discard"
            onClick={() => session.answer(true)}
          >
            {t("tools:audio.leave.discard")}
          </button>
        </>
      }
    >
      <p className="tm-mm-unsaved">{t("tools:audio.leave.body", { count: session.changes })}</p>
    </MenuMakerDialog>
  );
}
