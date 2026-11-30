import { useTranslation } from "react-i18next";
import { PathWave } from "../path/PathWave";
import { TOOL_HOME_ICON_MARKUP } from "../tools/chrome/toolArt";
import { toolChromeMeta, type ChromePageId } from "../tools/chrome/toolChromeMeta";
import { MOBILE_REPORT_ICON_MARKUP } from "./mobileArt";

type MobileToolTopProps = {
  page: ChromePageId;
  onHome: () => void;
  /** Opens the run report sheet; the button is omitted on pages without a report. */
  onOpenReport?: () => void;
};

/** Titles that use the short tool name in the narrow mobile header (mock "Pack Installer"). */
const MOBILE_TITLE_KEYS: Partial<Record<ChromePageId, string>> = {
  texturePackInstaller: "tools.texturePackInstaller.shortLabel",
};

/**
 * Android tool header (mock `.tool-top`, SPEC §5.5): rounded glass cap with an accent
 * lip, tick rail and corner brackets; 48px Home pill, mono section kicker, italic
 * title with a short wave, and the report button on pages that run operations.
 */
export function MobileToolTop({ page, onHome, onOpenReport }: MobileToolTopProps) {
  const { t } = useTranslation("navigation");
  const meta = toolChromeMeta(page);
  const titleKey = MOBILE_TITLE_KEYS[page] ?? meta.titleKey;
  return (
    <header className="tm-m-tool-top" data-page={page}>
      <span className="tm-m-cap-lip" aria-hidden="true" />
      <span className="tm-m-cap-ticks" aria-hidden="true" />
      <span className="tm-m-cap-corners" aria-hidden="true">
        <i className="tl" />
        <i className="tr" />
        <i className="bl" />
        <i className="br" />
      </span>
      <button type="button" className="tm-m-btn-home" onClick={onHome}>
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" dangerouslySetInnerHTML={{ __html: TOOL_HOME_ICON_MARKUP }} />
        <span>{t("home")}</span>
      </button>
      <div className="tm-m-tool-head">
        <p className="tm-m-tool-kicker">{t(meta.kickerKey)}</p>
        <h2 className="tm-m-tool-title">
          <span className="tm-m-tool-title-text">{t(titleKey)}</span>
          <PathWave />
        </h2>
      </div>
      {onOpenReport ? (
        <button
          type="button"
          className="tm-m-icon-btn"
          aria-label={t("mobile.openReportAria")}
          onClick={onOpenReport}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: MOBILE_REPORT_ICON_MARKUP }} />
        </button>
      ) : null}
    </header>
  );
}
