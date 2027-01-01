import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MENU_MAKER_NONE, MENU_MAKER_PRESET_SYMBOL, type MenuMakerSymbolRecord } from "../../../domain/menuMaker";
import { menuMakerSymbolWords } from "../../../domain/menuMakerScopes";
import { MenuMakerDialog, scopeTitle, symbolSetLabel } from "./parts";
import { useMenuMaker } from "./studio";
import { AssetThumb, SymbolGlyph, useSymbolSvgs } from "./thumbs";

/** Symbols on one page. One call reads their pictures. */
export const SYMBOLS_PER_PAGE = 144;
/** The filter that lists the user's own symbols instead of a bundled set. */
const MINE = "mine";
const ALL = "all";

/**
 * The symbol browser: the five bundled sets and the user's own symbols, with a search, the
 * preset symbol of the button on screen, and who made each symbol under which license.
 */
export function SymbolPickerDialog() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { builtIn, project, members, scope, library } = studio;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string>(ALL);
  const [page, setPage] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);

  const symbols = builtIn?.symbols;
  const found = useMemo<MenuMakerSymbolRecord[]>(() => {
    if (!symbols || filter === MINE) {
      return [];
    }
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return symbols.symbols.filter((symbol) => {
      if (filter !== ALL && symbol.set !== filter) {
        return false;
      }
      const text = `${symbol.name.replace(/[-_/]+/g, " ")} ${symbol.meanings.join(" ")}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [symbols, query, filter]);

  const pages = Math.max(1, Math.ceil(found.length / SYMBOLS_PER_PAGE));
  const shownPage = Math.min(page, pages - 1);
  const onPage = useMemo(
    () => found.slice(shownPage * SYMBOLS_PER_PAGE, (shownPage + 1) * SYMBOLS_PER_PAGE),
    [found, shownPage],
  );
  const preset = members.length === 1 ? members[0].preset : null;
  const ids = useMemo(
    () => [...onPage.map((symbol) => symbol.id), ...(preset ? [preset.symbol] : [])],
    [onPage, preset],
  );
  const svgs = useSymbolSvgs(ids);

  if (!symbols || !project || !builtIn) {
    return null;
  }

  const mine = library.filter((asset) => asset.kind === "symbol");
  const use = (ref: string | typeof MENU_MAKER_NONE): void => {
    studio.edit(["symbol", "ref"], ref);
    studio.closeDialog();
  };
  const record = chosen ? symbols.symbols.find((symbol) => symbol.id === chosen) : undefined;
  const setOf = (id: string) => symbols.sets.find((set) => set.id === id);
  const groupNameOf = (id: string): string => project.groups.find((group) => group.id === id)?.name ?? id;
  const filters = [
    { id: ALL, name: t("menuMaker.symbols.allSets"), count: symbols.symbols.length },
    ...symbols.sets.map((set) => ({ id: set.id, name: symbolSetLabel(set), count: set.symbols })),
    { id: MINE, name: t("menuMaker.symbols.mine"), count: mine.length },
  ];

  return (
    <MenuMakerDialog
      name="symbols"
      size="lg"
      title={t("menuMaker.symbols.title")}
      subtitle={t("menuMaker.symbols.subtitle", { scope: scopeTitle(t, builtIn, scope, groupNameOf) })}
      onClose={studio.closeDialog}
      footer={
        <>
          <div className="tm-mm-symbol-facts" aria-live="polite">
            {record ? (
              <>
                <strong>{menuMakerSymbolWords(record.name)}</strong>
                <span>
                  {t("menuMaker.symbols.credit", {
                    set: setOf(record.set)?.name ?? record.set,
                    author: record.author,
                    license: record.license,
                  })}
                </span>
              </>
            ) : (
              <span>{t("menuMaker.symbols.pickHint")}</span>
            )}
          </div>
          <button type="button" className="tm-btn tm-btn-ghost" onClick={() => use(MENU_MAKER_NONE)}>
            {t("menuMaker.symbol.noneAction")}
          </button>
          <button type="button" className="tm-btn tm-btn-primary" disabled={!chosen} onClick={() => chosen && use(chosen)}>
            {t("menuMaker.symbols.use")}
          </button>
        </>
      }
    >
      <div className="tm-mm-symbols">
        <div className="tm-mm-symbols-side" role="tablist" aria-label={t("menuMaker.symbols.setsAria")}>
          {filters.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={filter === entry.id}
              data-set={entry.id}
              className={`tm-mm-tree-row${filter === entry.id ? " is-on" : ""}`}
              onClick={() => {
                setFilter(entry.id);
                setPage(0);
              }}
            >
              <span className="tm-mm-tree-name">{entry.name}</span>
              <span className="tm-mm-tree-count">{entry.count}</span>
            </button>
          ))}
        </div>

        <div className="tm-mm-symbols-main">
          {preset ? (
            <div className="tm-mm-preset">
              <span className="tm-mm-thumb is-glyph">
                <SymbolGlyph id={preset.symbol} symbols={symbols} svgs={svgs} />
              </span>
              <div className="tm-mm-pick-text">
                <span className="tm-fld-lab">{t("menuMaker.symbols.presetLabel")}</span>
                <strong>
                  {menuMakerSymbolWords(preset.symbol.slice(preset.symbol.indexOf(":") + 1))} ·{" "}
                  {preset.meaningName}
                </strong>
                <span className="tm-fld-hint">{t(`menuMaker.symbols.match.${preset.match}`)}</span>
              </div>
              <button
                type="button"
                className="tm-btn tm-btn-ghost tm-btn--sm"
                onClick={() => use(MENU_MAKER_PRESET_SYMBOL)}
              >
                {t("menuMaker.symbol.usePreset")}
              </button>
            </div>
          ) : null}

          {filter === MINE ? (
            <>
              <div className="tm-mm-symbols-tools">
                <span className="tm-fld-hint">{t("menuMaker.symbols.mineHint")}</span>
                <button
                  type="button"
                  className="tm-btn tm-btn-ghost tm-btn--sm"
                  onClick={() =>
                    studio.openDialog({ type: "library", kind: "symbol", pick: { path: ["symbol", "ref"] } })
                  }
                >
                  <Upload size={14} strokeWidth={2} aria-hidden />
                  {t("menuMaker.symbols.addMine")}
                </button>
              </div>
              {mine.length === 0 ? <p className="tm-mm-empty">{t("menuMaker.symbols.mineEmpty")}</p> : null}
              <ul className="tm-mm-symbol-grid" aria-label={t("menuMaker.symbols.mine")}>
                {mine.map((asset) => (
                  <li key={asset.id}>
                    <button
                      type="button"
                      className="tm-mm-symbol is-picture"
                      data-asset={asset.id}
                      title={asset.name}
                      onClick={() => use(`user:${asset.id}`)}
                    >
                      <AssetThumb id={asset.id} maxSide={96} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <div className="tm-mm-symbols-tools">
                <label className="tm-mm-search">
                  <Search size={14} strokeWidth={2} aria-hidden />
                  <input
                    type="search"
                    value={query}
                    autoFocus
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setPage(0);
                    }}
                    placeholder={t("menuMaker.symbols.search")}
                    aria-label={t("menuMaker.symbols.search")}
                  />
                </label>
                <span className="tm-fld-hint" aria-live="polite">
                  {t("menuMaker.symbols.found", { count: found.length })}
                </span>
                {pages > 1 ? (
                  <span className="tm-mm-pager">
                    <button
                      type="button"
                      className="tm-btn tm-btn-ghost tm-btn--sm tm-mm-icon-btn"
                      disabled={shownPage === 0}
                      onClick={() => setPage(shownPage - 1)}
                      aria-label={t("menuMaker.preview.previousPage")}
                    >
                      <ChevronLeft size={14} strokeWidth={2} aria-hidden />
                    </button>
                    <span>
                      {shownPage + 1} / {pages}
                    </span>
                    <button
                      type="button"
                      className="tm-btn tm-btn-ghost tm-btn--sm tm-mm-icon-btn"
                      disabled={shownPage >= pages - 1}
                      onClick={() => setPage(shownPage + 1)}
                      aria-label={t("menuMaker.preview.nextPage")}
                    >
                      <ChevronRight size={14} strokeWidth={2} aria-hidden />
                    </button>
                  </span>
                ) : null}
              </div>
              {found.length === 0 ? <p className="tm-mm-empty">{t("menuMaker.symbols.none")}</p> : null}
              <ul className="tm-mm-symbol-grid" aria-label={t("menuMaker.symbols.gridAria")}>
                {onPage.map((symbol) => (
                  <li key={symbol.id}>
                    <button
                      type="button"
                      className={`tm-mm-symbol${chosen === symbol.id ? " is-on" : ""}`}
                      aria-pressed={chosen === symbol.id}
                      data-symbol={symbol.id}
                      title={`${menuMakerSymbolWords(symbol.name)} · ${setOf(symbol.set)?.name ?? symbol.set}`}
                      aria-label={`${menuMakerSymbolWords(symbol.name)}, ${setOf(symbol.set)?.name ?? symbol.set}`}
                      onClick={() => setChosen(symbol.id)}
                      onDoubleClick={() => use(symbol.id)}
                    >
                      <SymbolGlyph id={symbol.id} symbols={symbols} svgs={svgs} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </MenuMakerDialog>
  );
}
