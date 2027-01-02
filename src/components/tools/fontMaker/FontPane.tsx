import { useEffect, useState } from "react";
import { AlertTriangle, Info } from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  FONT_MAKER_QUALITIES,
  findFontMakerFamily,
  fontMakerSizeAt,
  fontMakerStyles,
  nearestFontMakerStyle,
  type FontMakerEntry,
  type FontMakerInstalledStyle,
  type FontMakerPicture,
  type FontMakerPreset,
} from "../../../domain/fontMaker";
import { previewFontMakerFont } from "../../../services/tauriFontMaker";
import { ToolSelectField } from "../layout";
import { FxColor, FxSlider } from "../massFx/FxControls";
import { FxPageContext, FxToolContext } from "../massFx/fxTool";
import { useFontMaker } from "./studio";

/** Where the size slider ends. The number beside it takes more, up to the engine's limit. */
const SIZE_SLIDER_MAX = 256;
/** Where the sliders of the spacing end, in UHD pixels. Their numbers take more. */
const SPACING_SLIDER_MAX = 40;
/** Missing characters named before "and N more". */
const MAX_MISSING_SHOWN = 24;
/** The cards are drawn after the stage, which the user is looking at. */
const PRESET_CARDS_DELAY_MS = 260;

/**
 * What a preset's card is drawn with: a line of the game that shows what the preset is for. The
 * cards are specimens, so they say the same in every language, in letters every slot has.
 */
export const FONT_MAKER_PRESET_SAMPLES: Readonly<Record<string, string>> = {
  big: "Level Complete!",
  gold: "New Best!",
  chat: "Practice Mode",
  level: "My Level 100%",
};
const PRESET_SAMPLE_FALLBACK = "Sample 123";

/** A weight and a slant as words: "Bold Italic". A weight between the named ones is its number. */
export function fontMakerStyleName(t: TFunction, style: FontMakerInstalledStyle): string {
  const weight = t(`tools:fontMaker.font.weights.${style.weight}`, { defaultValue: String(style.weight) });
  return style.italic ? t("tools:fontMaker.font.italic", { weight }) : weight;
}

/** `32 SD / 64 HD / 128 UHD` for a size given at UHD. */
export function fontMakerSizesText(t: TFunction, size: number): string {
  const [sd, hd, uhd] = FONT_MAKER_QUALITIES.map((quality) => fontMakerSizeAt(size, quality));
  return t("tools:fontMaker.font.sizes", { sd, hd, uhd });
}

/**
 * The cards of the starter presets, each drawn by the engine in the font being edited. They are
 * drawn again when that font changes, one after the other, and never in the stage's place.
 */
function usePresetPictures(
  presets: readonly FontMakerPreset[],
  /** The font being edited. `null`: there is none this computer can draw. */
  entry: FontMakerEntry | null,
): Readonly<Record<string, FontMakerPicture>> {
  const [pictures, setPictures] = useState<Record<string, FontMakerPicture>>({});
  const slot = entry?.slot ?? null;
  const family = entry?.font.family ?? "";
  const weight = entry?.font.weight ?? 400;
  const italic = entry?.font.italic ?? false;
  useEffect(() => {
    setPictures({});
    if (slot === null) {
      return;
    }
    let gone = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        for (const preset of presets) {
          const font: FontMakerEntry = {
            slot,
            font: { family, weight, italic },
            size: preset.size,
            color: preset.color,
            preset: preset.id,
            style: preset.style,
            sampleText: FONT_MAKER_PRESET_SAMPLES[preset.id] ?? PRESET_SAMPLE_FALLBACK,
            letterSpacing: 0,
            lineHeight: preset.lineHeight,
            baselineShift: 0,
            extraCharacters: "",
          };
          const answer = await previewFontMakerFont({ font, quality: "sd", view: "sample" }, `preset:${preset.id}`);
          if (gone) {
            return;
          }
          if (answer.ok) {
            const { picture } = answer.value;
            setPictures((current) => ({ ...current, [preset.id]: picture }));
          }
        }
      })();
    }, PRESET_CARDS_DELAY_MS);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [presets, slot, family, weight, italic]);
  return pictures;
}

const NO_PRESETS: readonly FontMakerPreset[] = [];

/**
 * The left pane: the font of the computer a slot is drawn with, its size, the starter presets,
 * and how its letters are set. Everything here is of the font being edited and of no other.
 */
export function FontPane() {
  const { t } = useTranslation("tools");
  const studio = useFontMaker();
  const { entry, info, preview } = studio;
  const missing = entry !== null && studio.missingSlots.includes(entry.slot);
  const pictures = usePresetPictures(info?.presets ?? NO_PRESETS, missing ? null : entry);
  if (!entry || !info) {
    return null;
  }
  const { limits } = info;
  const family = findFontMakerFamily(info.families, entry.font.family);
  const styles = fontMakerStyles(family);
  const drawn = nearestFontMakerStyle(family, entry.font.weight, entry.font.italic);
  const styleValue = (style: FontMakerInstalledStyle): string => `${style.weight}:${style.italic ? 1 : 0}`;
  // What a double-click on a slider goes back to: the look the slot starts with.
  const slotPreset =
    info.presets.find((preset) => preset.id === info.slots.find((known) => known.slot === entry.slot)?.preset) ??
    info.presets[0];
  const linePx = Math.round((entry.size * entry.lineHeight) / 100);
  const lineOf = (percent: number): number => Math.round((entry.size * percent) / 100);
  const report = preview.report?.slot === entry.slot ? preview.report : null;
  const spacingTop = Math.min(SPACING_SLIDER_MAX, limits.maxLetterSpacing);
  const shiftTop = Math.min(SPACING_SLIDER_MAX, limits.maxBaselineShift);

  return (
    <aside className="tm-fm-pane tm-fm-font" aria-label={t("fontMaker.font.title")} data-font-pane={entry.slot}>
      <header className="tm-fm-pane-head">
        <h3>{t("fontMaker.font.title")}</h3>
        <span className="tm-fm-pane-sub">{entry.slot}</span>
      </header>
      <FxToolContext.Provider value="massFx">
        {/* A drag or a run of typing is one undo step; letting go or leaving the field ends it. */}
        <div className="tm-fm-pane-body" onPointerUp={studio.settle} onBlur={studio.settle}>
          <div className="tm-fm-fld">
            <span className="tm-fm-lab">
              <span>{t("fontMaker.font.font")}</span>
              <span className={missing ? "is-warning" : undefined}>
                {missing ? t("fontMaker.font.notInstalled") : t("fontMaker.font.installed")}
              </span>
            </span>
            <div className="tm-fm-row">
              <button
                type="button"
                className={`tm-fm-fontname${missing ? " is-missing" : ""}`}
                data-font-family={entry.font.family}
                onClick={() => studio.openDialog({ type: "fonts" })}
                title={family?.file}
              >
                <span style={missing ? undefined : { fontFamily: `"${entry.font.family}"` }}>{entry.font.family}</span>
              </button>
              <button
                type="button"
                className={`tm-btn tm-btn-ghost tm-btn--sm${missing ? " tm-fm-btn-warn" : ""}`}
                data-font-action={missing ? "replace" : "choose"}
                onClick={() => studio.openDialog({ type: "fonts" })}
              >
                {missing ? t("fontMaker.font.replace") : t("fontMaker.font.choose")}
              </button>
            </div>
          </div>

          {styles.length > 1 ? (
            <ToolSelectField
              label={t("fontMaker.font.style")}
              value={styleValue(drawn)}
              options={styles.map((style) => ({ value: styleValue(style), label: fontMakerStyleName(t, style) }))}
              onChange={(next) => {
                const [weight, italic] = next.split(":");
                studio.edit({ font: { ...entry.font, weight: Number(weight), italic: italic === "1" } });
              }}
            />
          ) : null}

          <div className="tm-fm-fld" data-font-field="size">
            <FxSlider
              label={t("fontMaker.font.size")}
              value={entry.size}
              min={limits.minSize}
              max={limits.maxSize}
              sliderMax={SIZE_SLIDER_MAX}
              unit="px"
              defaultValue={slotPreset?.size ?? entry.size}
              onChange={(size) => studio.edit({ size }, "size")}
            />
            <span className="tm-fld-hint">{fontMakerSizesText(t, entry.size)}</span>
          </div>
          <div className="tm-fm-fld tm-fm-slotline" data-font-field="slot">
            <span className="tm-fm-lab">
              <span>{t("fontMaker.font.slot")}</span>
            </span>
            <output className="tm-fm-value">{entry.slot}</output>
            <span className="tm-fm-slotline-count">
              {t("fontMaker.font.slotCharacters", { count: report?.characters ?? slotCharacters(info, entry.slot) })}
            </span>
          </div>

          <div className="tm-fm-fld">
            <span className="tm-fm-lab">
              <span>{t("fontMaker.presets.title")}</span>
              <span>{t("fontMaker.presets.hint")}</span>
            </span>
            <ul className="tm-fm-presets" aria-label={t("fontMaker.presets.title")}>
              {info.presets.map((preset) => {
                const picture = pictures[preset.id];
                const on = entry.preset === preset.id;
                return (
                  <li key={preset.id}>
                    <button
                      type="button"
                      className={`tm-fm-preset${on ? " is-on" : ""}`}
                      data-preset={preset.id}
                      aria-pressed={on}
                      onClick={() => studio.applyPreset(preset)}
                      title={t("fontMaker.presets.apply")}
                    >
                      <span className="tm-fm-preset-name">
                        {t(`fontMaker.presets.names.${preset.id}`, { defaultValue: preset.id })}
                      </span>
                      {missing ? null : (
                        // Drawn in the font being edited: there is nothing to draw with one that is missing.
                        <span className="tm-fm-preset-art" aria-hidden="true">
                          {picture ? <img src={picture.dataUrl} alt="" draggable={false} /> : null}
                        </span>
                      )}
                      <span className="tm-fm-preset-meta">{t("fontMaker.presets.like", { slot: preset.slot })}</span>
                      <span className="tm-fm-preset-meta">{fontMakerSizesText(t, preset.size)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="tm-fm-group" data-font-group="letters">
            <span className="tm-fm-lab">
              <span>{t("fontMaker.letters.title")}</span>
              <span>{t("fontMaker.letters.unit")}</span>
            </span>
            <FxPageContext.Provider value={{ effectName: t("fontMaker.letters.title"), settle: studio.settle }}>
              <FxColor
                label={t("fontMaker.letters.color")}
                value={entry.color}
                onChange={(color) => studio.edit({ color }, "color")}
              />
            </FxPageContext.Provider>
            <FxSlider
              label={t("fontMaker.letters.spacing")}
              value={entry.letterSpacing}
              min={-limits.maxLetterSpacing}
              max={limits.maxLetterSpacing}
              sliderMax={spacingTop}
              unit="px"
              defaultValue={0}
              onChange={(letterSpacing) => studio.edit({ letterSpacing }, "letterSpacing")}
            />
            <FxSlider
              label={t("fontMaker.letters.lineHeight")}
              value={linePx}
              min={Math.max(1, Math.ceil((entry.size * limits.minLineHeight) / 100))}
              max={Math.floor((entry.size * limits.maxLineHeight) / 100)}
              unit="px"
              defaultValue={lineOf(slotPreset?.lineHeight ?? entry.lineHeight)}
              onChange={(pixels) =>
                studio.edit(
                  {
                    lineHeight: Math.min(
                      limits.maxLineHeight,
                      Math.max(limits.minLineHeight, Math.round((pixels / entry.size) * 1000) / 10),
                    ),
                  },
                  "lineHeight",
                )
              }
            />
            <FxSlider
              label={t("fontMaker.letters.baseline")}
              value={entry.baselineShift}
              min={-limits.maxBaselineShift}
              max={limits.maxBaselineShift}
              sliderMax={shiftTop}
              unit="px"
              defaultValue={0}
              onChange={(baselineShift) => studio.edit({ baselineShift }, "baselineShift")}
            />
            <label className="tm-fm-fld">
              <span className="tm-fm-lab">
                <span>{t("fontMaker.letters.extra")}</span>
              </span>
              <input
                className="tm-fm-input"
                value={entry.extraCharacters}
                maxLength={limits.maxExtraChars}
                spellCheck={false}
                placeholder={t("fontMaker.letters.extraPlaceholder")}
                onChange={(event) => studio.edit({ extraCharacters: event.target.value }, "extraCharacters")}
              />
              <span className="tm-fld-hint">{t("fontMaker.letters.extraHint")}</span>
            </label>
          </div>

          {report && report.missing.length > 0 ? (
            <p className="tm-fm-note is-warning" role="status" data-font-note="missing-characters">
              <AlertTriangle size={14} strokeWidth={2.2} aria-hidden />
              <span>
                {t("fontMaker.font.missingCharacters", { count: report.missing.length, font: report.family })}{" "}
                <span className="tm-fm-chars">{report.missing.slice(0, MAX_MISSING_SHOWN).join(" ")}</span>
                {report.missing.length > MAX_MISSING_SHOWN
                  ? ` ${t("fontMaker.font.andMore", { count: report.missing.length - MAX_MISSING_SHOWN })}`
                  : ""}
              </span>
            </p>
          ) : null}
          <p className="tm-fm-note" data-font-note="license">
            <Info size={14} strokeWidth={2.2} aria-hidden />
            <span>{t("fontMaker.font.license")}</span>
          </p>
        </div>
      </FxToolContext.Provider>
    </aside>
  );
}

/** How many characters the game's own file of a slot has. */
function slotCharacters(info: { slots: readonly { slot: string; characters: number }[] }, slot: string): number {
  return info.slots.find((known) => known.slot === slot)?.characters ?? 0;
}
