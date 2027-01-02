import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { FontMakerInstalledFamily } from "../../../domain/fontMaker";
import { MenuMakerDialog } from "../menuMaker/MenuMakerDialog";

/** Fonts listed at once. A search narrows a longer list down. */
const MAX_FONTS_SHOWN = 150;

type FontPickerDialogProps = {
  families: readonly FontMakerInstalledFamily[];
  /** The family that is chosen now, which the list marks. */
  current: string;
  /** What each font is shown with: a line of the font's sample text. */
  sample: string;
  onChoose: (family: FontMakerInstalledFamily) => void;
  onClose: () => void;
  /** Over another window: the one that asks for a replacement font. */
  overAll?: boolean;
};

/**
 * The fonts installed on the computer, each shown in itself. The look of Menu Maker's font
 * window, with the fonts Font Maker's engine lists.
 */
export function FontPickerDialog({ families, current, sample, onChoose, onClose, overAll }: FontPickerDialogProps) {
  const { t } = useTranslation("tools");
  const [query, setQuery] = useState("");
  const found = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return families.filter((family) => family.name.toLowerCase().includes(needle));
  }, [families, query]);
  const line = sample.split("\n").find((text) => text.trim()) ?? t("menuMaker.fonts.sample");
  const chosen = current.trim().toLowerCase();

  return (
    <MenuMakerDialog
      name="font-maker-fonts"
      title={t("menuMaker.fonts.title")}
      subtitle={t("fontMaker.fonts.subtitle")}
      onClose={onClose}
      overAll={overAll}
    >
      <div className="tm-mm-fonts">
        <div className="tm-mm-symbols-tools">
          <label className="tm-mm-search">
            <Search size={14} strokeWidth={2} aria-hidden />
            <input
              type="search"
              value={query}
              autoFocus
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("menuMaker.fonts.search")}
              aria-label={t("menuMaker.fonts.search")}
            />
          </label>
          <span className="tm-fld-hint" aria-live="polite">
            {t("menuMaker.fonts.found", { count: found.length })}
          </span>
        </div>
        {families.length === 0 ? <p className="tm-mm-empty">{t("menuMaker.fonts.none")}</p> : null}
        <ul className="tm-mm-font-list" aria-label={t("menuMaker.fonts.title")}>
          {found.slice(0, MAX_FONTS_SHOWN).map((family) => (
            <li key={family.name}>
              <button
                type="button"
                className="tm-mm-font"
                data-font={family.name}
                aria-current={family.name.trim().toLowerCase() === chosen ? "true" : undefined}
                onClick={() => onChoose(family)}
              >
                <span className="tm-mm-font-name">
                  {family.name}
                  {family.name.trim().toLowerCase() === chosen ? (
                    <span className="tm-mm-tag">{t("fontMaker.fonts.current")}</span>
                  ) : null}
                </span>
                <span className="tm-mm-font-sample" style={{ fontFamily: `"${family.name}"` }}>
                  {line}
                </span>
                <span className="tm-fld-hint">{t("menuMaker.fonts.styles", { count: family.styles.length })}</span>
              </button>
            </li>
          ))}
        </ul>
        {found.length > MAX_FONTS_SHOWN ? (
          <p className="tm-mm-hint">{t("menuMaker.fonts.more", { count: found.length - MAX_FONTS_SHOWN })}</p>
        ) : null}
        <p className="tm-mm-hint">{t("fontMaker.font.license")}</p>
      </div>
    </MenuMakerDialog>
  );
}
