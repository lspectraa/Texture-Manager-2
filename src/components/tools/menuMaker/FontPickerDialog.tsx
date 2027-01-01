import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useMenuMakerFonts } from "./Inspector";
import { MenuMakerDialog } from "./parts";
import { useMenuMaker } from "./studio";

/** Fonts listed at once. A search narrows a longer list down. */
const MAX_FONTS_SHOWN = 150;

/** The fonts installed on the computer, each shown in itself. The choice is the label's font. */
export function FontPickerDialog() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const fonts = useMenuMakerFonts();
  const [query, setQuery] = useState("");
  const sample = studio.members.find((entry) => entry.labelText.value?.trim())?.labelText.value ?? "";

  const found = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (fonts?.families ?? []).filter((family) => family.name.toLowerCase().includes(needle));
  }, [fonts, query]);

  const choose = (name: string): void => {
    studio.edit(["label", "font"], name);
    studio.closeDialog();
  };

  return (
    <MenuMakerDialog
      name="fonts"
      title={t("menuMaker.fonts.title")}
      subtitle={t("menuMaker.fonts.subtitle")}
      onClose={studio.closeDialog}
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
            {fonts ? t("menuMaker.fonts.found", { count: found.length }) : t("menuMaker.fonts.loading")}
          </span>
        </div>
        {fonts && fonts.families.length === 0 ? <p className="tm-mm-empty">{t("menuMaker.fonts.none")}</p> : null}
        <ul className="tm-mm-font-list" aria-label={t("menuMaker.fonts.title")}>
          {found.slice(0, MAX_FONTS_SHOWN).map((family) => (
            <li key={family.name}>
              <button type="button" className="tm-mm-font" data-font={family.name} onClick={() => choose(family.name)}>
                <span className="tm-mm-font-name">
                  {family.name}
                  {family.name === fonts?.defaultFamily ? (
                    <span className="tm-mm-tag">{t("menuMaker.fonts.default")}</span>
                  ) : null}
                </span>
                <span className="tm-mm-font-sample" style={{ fontFamily: `"${family.name}"` }}>
                  {sample.split("\n")[0] || t("menuMaker.fonts.sample")}
                </span>
                <span className="tm-fld-hint">{t("menuMaker.fonts.styles", { count: family.styles.length })}</span>
              </button>
            </li>
          ))}
        </ul>
        {found.length > MAX_FONTS_SHOWN ? (
          <p className="tm-mm-hint">{t("menuMaker.fonts.more", { count: found.length - MAX_FONTS_SHOWN })}</p>
        ) : null}
      </div>
    </MenuMakerDialog>
  );
}
