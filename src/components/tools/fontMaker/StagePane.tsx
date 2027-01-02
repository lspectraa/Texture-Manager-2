import { useId, type KeyboardEvent } from "react";
import { Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  FONT_MAKER_MAIN_SLOTS,
  FONT_MAKER_VIEWS,
  fontMakerFileNames,
  fontMakerShownScale,
  isFontMakerLevelSlot,
  type FontMakerQuality,
  type FontMakerView,
} from "../../../domain/fontMaker";
import { SegmentedControl } from "../layout";
import { useFontMaker } from "./studio";

/** The qualities in the order of the switch: the one the game shows on most screens first. */
const SHOWN_QUALITIES: readonly FontMakerQuality[] = ["uhd", "hd", "sd"];
/** How many lines the sample text's field grows to before it scrolls. */
const SAMPLE_ROWS_MAX = 4;

/**
 * The middle pane: the fonts of the session, then the font being edited, as its sample text or
 * as the page of its letters. One of the two at a time, under a tab each.
 */
export function StagePane() {
  const { t } = useTranslation("tools");
  const studio = useFontMaker();
  const { config, entry, view, quality, preview, missingSlots, unsavedSlots } = studio;
  const tabsId = useId();
  if (!config || !entry) {
    return null;
  }
  const missing = missingSlots.includes(entry.slot);
  const qualityName = t(`fontMaker.qualities.${quality}`);
  // A picture of the font and the view on screen. One of another quality is shown until the new
  // one is there, at the size the new one will have.
  const report = preview.report?.slot === entry.slot && preview.report.view === view ? preview.report : null;
  const onlyMain = config.fonts.every((font) => FONT_MAKER_MAIN_SLOTS.includes(font.slot));
  const files = fontMakerFileNames(entry.slot, quality);

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") {
      return;
    }
    event.preventDefault();
    const next = FONT_MAKER_VIEWS[(FONT_MAKER_VIEWS.indexOf(view) + 1) % FONT_MAKER_VIEWS.length];
    studio.setView(next);
    document.getElementById(`${tabsId}-tab-${next}`)?.focus();
  };

  const tab = (value: FontMakerView) => (
    <button
      key={value}
      type="button"
      role="tab"
      id={`${tabsId}-tab-${value}`}
      aria-controls={`${tabsId}-panel`}
      aria-selected={view === value}
      tabIndex={view === value ? 0 : -1}
      className={`tm-fm-tab${view === value ? " is-on" : ""}`}
      data-view={value}
      onClick={() => studio.setView(value)}
      onKeyDown={onTabKey}
    >
      {t(`fontMaker.stage.views.${value}`)}
    </button>
  );

  let body;
  if (missing) {
    body = (
      <div className="tm-fm-stage is-empty" data-stage="missing">
        <p>{t("fontMaker.stage.missingFont", { slot: entry.slot, font: entry.font.family })}</p>
        <button
          type="button"
          className="tm-btn tm-btn-ghost tm-btn--sm tm-fm-btn-warn"
          onClick={() => studio.openDialog({ type: "missing", slot: entry.slot })}
        >
          {t("fontMaker.font.replace")}
        </button>
      </div>
    );
  } else if (view === "sample") {
    const scale = report ? fontMakerShownScale(report.quality) : 1;
    body = (
      <div className={`tm-fm-stage${preview.busy ? " is-busy" : ""}`} data-stage="sample" data-quality={quality}>
        <span className="tm-fm-chip tm-fm-stage-tag">{t("fontMaker.stage.live", { quality: qualityName })}</span>
        {report ? (
          <img
            className={`tm-fm-sample${report.quality === "uhd" ? "" : " is-pixels"}`}
            src={report.picture.dataUrl}
            // The three qualities take the same room, as in the game: SD is shown four times as
            // large as its pixels, and the stage makes all of them smaller when they do not fit.
            width={report.picture.width * scale}
            height={report.picture.height * scale}
            alt={t("fontMaker.stage.sampleAlt", { slot: entry.slot })}
            draggable={false}
          />
        ) : preview.error ? null : (
          <p className="tm-fm-stage-wait">{t("fontMaker.stage.drawing")}</p>
        )}
        {preview.error ? (
          <p className="tm-fm-stage-error" role="alert">
            {preview.error}
          </p>
        ) : null}
      </div>
    );
  } else {
    body = (
      <div className="tm-fm-atlas" data-stage="atlas" data-quality={quality}>
        <div className={`tm-fm-checker${preview.busy ? " is-busy" : ""}`}>
          {report ? (
            <img
              src={report.picture.dataUrl}
              alt={t("fontMaker.stage.atlasAlt", { slot: entry.slot })}
              draggable={false}
            />
          ) : preview.error ? null : (
            <p className="tm-fm-stage-wait">{t("fontMaker.stage.drawing")}</p>
          )}
          {preview.error ? (
            <p className="tm-fm-stage-error" role="alert">
              {preview.error}
            </p>
          ) : null}
        </div>
        <div className="tm-fm-atlas-foot">
          <span className="tm-fm-chip">{t("fontMaker.stage.onePage")}</span>
          {report?.page ? (
            <span className="tm-fm-atlas-facts">
              {t("fontMaker.stage.facts", {
                characters: report.characters,
                kernings: report.kerningPairs,
                lineHeight: report.lineHeight,
              })}
            </span>
          ) : null}
          <span className="tm-fm-atlas-file">
            {report?.page
              ? t("fontMaker.stage.pageFile", {
                  file: report.page.file,
                  width: report.page.width,
                  height: report.page.height,
                })
              : files.png}
          </span>
        </div>
      </div>
    );
  }

  return (
    <section className="tm-fm-pane tm-fm-center" aria-label={t("fontMaker.stage.aria")}>
      <div className="tm-fm-strip">
        <div className="tm-fm-strip-row">
          <ul className="tm-fm-chips" aria-label={t("fontMaker.strip.aria")}>
            {config.fonts.map((font) => {
              const on = font.slot === entry.slot;
              const notInstalled = missingSlots.includes(font.slot);
              return (
                <li key={font.slot} className={`tm-fm-slot${on ? " is-on" : ""}`} data-slot={font.slot}>
                  <button
                    type="button"
                    className="tm-fm-slot-main"
                    aria-pressed={on}
                    onClick={() => studio.setSlot(font.slot)}
                  >
                    <span className="tm-fm-slot-name">{font.slot}</span>
                    {unsavedSlots.includes(font.slot) ? (
                      <i
                        className="tm-fm-dot"
                        role="img"
                        aria-label={t("fontMaker.strip.unsaved")}
                        title={t("fontMaker.strip.unsaved")}
                      />
                    ) : null}
                    <span className={`tm-fm-slot-font${notInstalled ? " is-warning" : ""}`}>
                      {notInstalled ? t("fontMaker.font.notInstalled") : font.font.family}
                    </span>
                  </button>
                  {isFontMakerLevelSlot(font.slot) ? (
                    <button
                      type="button"
                      className="tm-fm-slot-remove"
                      onClick={() => studio.removeSlot(font.slot)}
                      aria-label={t("fontMaker.strip.remove", { slot: font.slot })}
                      title={t("fontMaker.strip.remove", { slot: font.slot })}
                    >
                      <X size={12} strokeWidth={2.4} aria-hidden />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm"
            data-strip="add"
            onClick={() => studio.openDialog({ type: "addSlot" })}
          >
            <Plus size={14} strokeWidth={2} aria-hidden />
            {t("fontMaker.strip.add")}
          </button>
        </div>
        <div className="tm-fm-strip-row tm-fm-strip-sub">
          <span>
            {unsavedSlots.length > 0 ? (
              <>
                <i className="tm-fm-dot" aria-hidden="true" /> {t("fontMaker.strip.unsaved")}
              </>
            ) : null}
          </span>
          <span data-strip="untouched">
            {t(onlyMain ? "fontMaker.strip.untouchedAll" : "fontMaker.strip.untouchedOthers")}
          </span>
        </div>
      </div>

      <div className="tm-fm-tabs">
        <div className="tm-fm-tablist" role="tablist" aria-label={t("fontMaker.stage.viewsAria")}>
          {FONT_MAKER_VIEWS.map(tab)}
        </div>
        <SegmentedControl
          aria-label={t("fontMaker.stage.qualityAria")}
          value={quality}
          options={SHOWN_QUALITIES.map((value) => ({ value, label: t(`fontMaker.qualities.${value}`) }))}
          onChange={studio.setQuality}
          className="tm-fm-seg"
        />
      </div>

      <div
        className="tm-fm-panel"
        role="tabpanel"
        id={`${tabsId}-panel`}
        aria-labelledby={`${tabsId}-tab-${view}`}
        data-view={view}
      >
        {view === "sample" ? (
          <label className="tm-fm-sample-field">
            <span className="tm-fm-lab">
              <span>{t("fontMaker.stage.sampleText")}</span>
            </span>
            <textarea
              className="tm-fm-input"
              // As high as its lines, up to four: a longer text scrolls.
              rows={Math.min(SAMPLE_ROWS_MAX, Math.max(1, entry.sampleText.split("\n").length))}
              value={entry.sampleText}
              maxLength={studio.info?.limits.maxSampleChars}
              spellCheck={false}
              placeholder={t("fontMaker.stage.samplePlaceholder")}
              onChange={(event) => studio.edit({ sampleText: event.target.value }, "sampleText")}
              onBlur={studio.settle}
            />
          </label>
        ) : null}
        {body}
      </div>
    </section>
  );
}
