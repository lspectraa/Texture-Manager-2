import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PathWave } from "../../path/PathWave";
import { TOOL_HOME_ICON_MARKUP } from "./toolArt";
import { toolChromeMeta, type ChromePageId } from "./toolChromeMeta";

type ToolTopProps = {
  page: ChromePageId;
  onHome: () => void;
  /**
   * Shown at the right in place of the one-line description: what the page has open (Font
   * Maker's config file). Left out, the description is shown as for every other page.
   */
  aside?: ReactNode;
};

/**
 * PC crescent-moon tool header (`.tool-top`, SPEC §5.3): glass pill with an accent
 * crescent cap, 44px Home pill, mono kicker, Figtree italic title with a bounded
 * wave, one-line description, tick rail on the top rim and a diamond on the right.
 */
export function ToolTop({ page, onHome, aside }: ToolTopProps) {
  const { t } = useTranslation("navigation");
  const meta = toolChromeMeta(page);
  return (
    <header className="tm-tool-top" data-page={page}>
      <span className="tm-tool-top-crescent" aria-hidden="true" />
      <span className="tm-tool-top-hairline" aria-hidden="true" />
      <span className="tm-tool-top-cap" aria-hidden="true" />
      <button type="button" className="tm-tool-top-home" onClick={onHome}>
        <span className="tm-tool-top-home-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" dangerouslySetInnerHTML={{ __html: TOOL_HOME_ICON_MARKUP }} />
        </span>
        {t("home")}
      </button>
      <div className="tm-tool-top-copy">
        <span className="tm-tool-top-kicker">
          {`${meta.number}  ${t(meta.kickerKey)}`}
        </span>
        <h2 className="tm-tool-top-title">
          <span className="tm-tool-top-title-text">{t(meta.titleKey)}</span>
          <PathWave />
        </h2>
      </div>
      {aside ?? <p className="tm-tool-top-desc">{t(meta.descriptionKey)}</p>}
    </header>
  );
}
