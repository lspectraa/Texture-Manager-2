import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { COPYRIGHT_HOLDER, COPYRIGHT_SYMBOL, COPYRIGHT_YEAR } from "../../config/appMeta";
import { pathSectionKey, pathSectionNumber, type PathSectionKey } from "../../config/pathHome";
import {
  TOOL_NAV_SECTIONS,
  isToolListedOnMobile,
  isUpcomingTool,
  type AppToolId,
} from "../../config/toolNavigation";
import { useAndroidStorageAccess } from "../../hooks/useAndroidStorageAccess";
import { useHomeSplashTitle } from "../../hooks/useHomeSplashTitle";
import { useHomeUtilityFolders } from "../../hooks/useHomeUtilityFolders";
import { PATH_TOOL_ICON_MARKUP } from "../path/pathArt";
import { PathWave } from "../path/PathWave";
import {
  MOBILE_CARD_EMBLEM_MARKUP,
  MOBILE_GEAR_ICON_MARKUP,
  MOBILE_STACK_CONNECTOR_MARKUP,
} from "./mobileArt";

type MobileHomeProps = {
  onOpenTool: (toolId: AppToolId) => void;
  onOpenSettings: () => void;
  /** Update / translation / storage notices, shown above the mast. */
  notices?: ReactNode;
};

/** Card name + description keys (navigation namespace) per stacked card. */
const CARD_COPY: Readonly<Record<PathSectionKey, { name: string; description: string }>> = {
  design: { name: "mobile.cards.design.name", description: "mobile.cards.design.description" },
  sheets: { name: "mobile.cards.sheets.name", description: "mobile.cards.sheets.description" },
  packs: { name: "mobile.cards.packs.name", description: "mobile.cards.packs.description" },
};

/**
 * Splits a heading so the standing wave sits under its last line only (mock `.ht-line.is-last`).
 * Space-separated titles keep their last two words together; titles without spaces (CJK)
 * get the wave under the whole heading.
 */
export function splitHomeTitle(title: string): { lead: string; last: string } {
  const words = title.trim().split(/\s+/);
  if (words.length < 3) {
    return { lead: "", last: title.trim() };
  }
  return { lead: words.slice(0, -2).join(" "), last: words.slice(-2).join(" ") };
}

/**
 * Android home (SPEC §5.5): wordmark + Settings gear, waved heading, folder / storage
 * pills, and the three Path cards stacked vertically with accent connectors.
 * Tap a chip to open its tool; there is no hover preview, dock or page animation.
 */
export function MobileHome({ onOpenTool, onOpenSettings, notices }: MobileHomeProps) {
  const { t } = useTranslation("navigation");
  const { title, fading } = useHomeSplashTitle();
  const { lead, last } = splitHomeTitle(title);
  const { openUtilityFolder, utilityBusy, utilityError } = useHomeUtilityFolders();
  // `enabled: false`: the access banner owns detection; this only fires the system prompt.
  const storage = useAndroidStorageAccess({ enabled: false, geometryDashFound: true });
  const sections = TOOL_NAV_SECTIONS.map((section) => ({
    section,
    key: pathSectionKey(section),
    tools: section.tools.filter((tool) => isToolListedOnMobile(tool.id)),
  })).filter((entry) => entry.tools.length > 0);

  return (
    <div className="tm-m-home">
      <div className="tm-m-home-scroll">
        {notices ? <div className="tm-m-notices">{notices}</div> : null}
        <header className="tm-m-mast">
          <div className="tm-m-mast-row">
            <p className="tm-m-wordmark">
              {t("common:productName")}
              <span className="tm-m-wordmark-copy">
                <span aria-hidden="true">{COPYRIGHT_SYMBOL}</span>
                {t("homeScreen.wordmarkCopyright", { year: COPYRIGHT_YEAR, holder: COPYRIGHT_HOLDER })}
              </span>
            </p>
            <button
              type="button"
              className="tm-m-icon-btn"
              aria-label={t("settings")}
              onClick={onOpenSettings}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: MOBILE_GEAR_ICON_MARKUP }} />
            </button>
          </div>
          <h1 className={`tm-m-home-title${fading ? " is-fading" : ""}`}>
            {lead ? <span className="tm-m-ht-line">{lead} </span> : null}
            <span className="tm-m-ht-line is-last">
              {last}
              <PathWave />
            </span>
          </h1>
          <div className="tm-m-acts" role="group" aria-label={t("homeScreen.utilitiesAria")}>
            <button
              type="button"
              className="tm-m-act"
              disabled={utilityBusy}
              onClick={() => void openUtilityFolder("packs")}
            >
              {t("mobile.openPacks")}
            </button>
            <button
              type="button"
              className="tm-m-act"
              disabled={utilityBusy}
              onClick={() => void openUtilityFolder("game")}
            >
              {t("mobile.openGeodeFiles")}
            </button>
            <button
              type="button"
              className="tm-m-act"
              disabled={storage.busy}
              onClick={() => void storage.requestAccess()}
            >
              {t("mobile.storageAccess")}
            </button>
          </div>
          {utilityError ? (
            <p className="tm-m-acts-error" role="status">
              {utilityError}
            </p>
          ) : null}
        </header>

        <div className="tm-m-stack">
          {sections.map(({ section, key, tools }, index) => {
            const headingId = `tm-m-card-${key}`;
            const copy = CARD_COPY[key];
            return (
              <div key={section.id} className="tm-m-stack-item">
                {index > 0 ? (
                  <div className={`tm-m-stack-connector tm-acc-${section.accent}`} aria-hidden="true">
                    <svg
                      viewBox="0 0 24 36"
                      fill="none"
                      dangerouslySetInnerHTML={{ __html: MOBILE_STACK_CONNECTOR_MARKUP }}
                    />
                  </div>
                ) : null}
                <section className={`tm-m-card ${key} tm-acc-${section.accent}`} aria-labelledby={headingId}>
                  <span className="tm-m-card-lip" aria-hidden="true" />
                  <span className="tm-m-card-rail" aria-hidden="true" />
                  <span className="tm-m-card-corners" aria-hidden="true">
                    <i className="tl" />
                    <i className="tr" />
                    <i className="bl" />
                    <i className="br" />
                  </span>
                  <svg
                    className="tm-m-card-orn"
                    viewBox="0 0 240 240"
                    fill="none"
                    aria-hidden="true"
                    dangerouslySetInnerHTML={{ __html: MOBILE_CARD_EMBLEM_MARKUP[key] }}
                  />
                  <div className="tm-m-card-body">
                    <div className="tm-m-card-top">
                      <span className="tm-m-kicker">{t(section.title)}</span>
                      <span className="tm-m-card-no">
                        {t("homeScreen.sectionIndex", { index: pathSectionNumber(index), count: tools.length })}
                      </span>
                    </div>
                    <h2 className="tm-m-card-name" id={headingId}>
                      {t(copy.name)}
                    </h2>
                    <p className="tm-m-card-desc">{t(copy.description)}</p>
                    <div className="tm-m-chips" role="list">
                      {tools.map((tool) => {
                        const upcoming = isUpcomingTool(tool.id);
                        return (
                          <div role="listitem" key={tool.id} className="tm-m-chip-slot">
                            <button
                              type="button"
                              className="tm-m-chip"
                              disabled={upcoming}
                              onClick={() => onOpenTool(tool.id)}
                            >
                              <svg
                                viewBox="0 0 24 24"
                                aria-hidden="true"
                                dangerouslySetInnerHTML={{ __html: PATH_TOOL_ICON_MARKUP[tool.id] }}
                              />
                              <span>{t(tool.label)}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </section>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
