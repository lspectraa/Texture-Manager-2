import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { AlertTriangle, ArrowRight, ChevronLeft, ChevronRight, FolderPlus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MENU_MAKER_MAX_ORIGINALS,
  MENU_MAKER_QUALITIES,
  type MenuMakerButtonPreview,
  type MenuMakerOriginalSprite,
  type MenuMakerProject,
  type MenuMakerQuality,
  type MenuMakerResolvedButton,
} from "../../../domain/menuMaker";
import { menuMakerScopeMembers, menuMakerStrongestSource } from "../../../domain/menuMakerScopes";
import { getMenuMakerOriginalSprites, previewMenuMakerButtons } from "../../../services/tauriMenuMaker";
import { SegmentedControl } from "../layout";
import { menuMakerNoteTitle } from "./messages";
import { buttonLabel, kindName, scopeTitle, sourceLabel, sourceShortLabel } from "./parts";
import { MENU_MAKER_ENGINE_DELAY_MS, useMenuMaker, type MenuMakerStudio } from "./studio";

/** Buttons on one page of the grid. One call previews a page. */
export const MENU_MAKER_PAGE_SIZE = 60;
/** Buttons one preview call takes at most (the engine's limit). */
const MAX_PREVIEWS = 96;
/** The longer side of the "before" pictures in the grid, in pixels. */
const ORIGINAL_THUMB_SIDE = 192;

export type MenuMakerFilter = "all" | "changed" | "generated" | "kept" | "text";
const FILTERS: readonly MenuMakerFilter[] = ["all", "changed", "generated", "kept", "text"];

function passes(filter: MenuMakerFilter, entry: MenuMakerResolvedButton, project: MenuMakerProject): boolean {
  switch (filter) {
    case "all":
      return true;
    case "changed": {
      const source = menuMakerStrongestSource(entry, project);
      return source?.layer === "button" || source?.layer === "group";
    }
    case "generated":
      return entry.outcome.kind === "generate";
    case "kept":
      return entry.outcome.kind === "keep";
    case "text":
      return Boolean(entry.labelText.value?.trim());
  }
}

const chunks = <T,>(items: readonly T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += size) {
    out.push(items.slice(at, at + size));
  }
  return out;
};

/** The buttons in `names` as a run would draw them, asked for again a moment after each change. */
function usePreviews(
  studio: MenuMakerStudio,
  names: readonly string[],
  quality: MenuMakerQuality,
): { previews: ReadonlyMap<string, MenuMakerButtonPreview>; busy: boolean } {
  const { project, canvasesOf, libraryEpoch } = studio;
  const [previews, setPreviews] = useState<ReadonlyMap<string, MenuMakerButtonPreview>>(new Map());
  const [busy, setBusy] = useState(false);
  const key = names.join("|");
  const first = useRef(true);

  useEffect(() => {
    if (!project || names.length === 0) {
      setBusy(false);
      return;
    }
    let gone = false;
    setBusy(true);
    const timer = window.setTimeout(
      () => {
        first.current = false;
        void Promise.all(
          chunks(names, MAX_PREVIEWS).map((sprites) =>
            previewMenuMakerButtons(project, { sprites, quality, canvases: canvasesOf(sprites, quality) }),
          ),
        ).then((answers) => {
          if (gone) {
            return;
          }
          setBusy(false);
          const next = new Map<string, MenuMakerButtonPreview>();
          for (const answer of answers) {
            for (const preview of answer.ok ? answer.value : []) {
              next.set(`${quality}:${preview.sprite}`, preview);
            }
          }
          // Pictures of other pages are dropped; the ones on screen are replaced in one go.
          setPreviews(next);
        });
      },
      first.current ? 0 : MENU_MAKER_ENGINE_DELAY_MS,
    );
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
    // `names` is compared by its content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, key, quality, canvasesOf, libraryEpoch]);

  return { previews, busy };
}

/** The buttons in `names` as the source has them. They change only with the source. */
function useOriginals(
  studio: MenuMakerStudio,
  names: readonly string[],
  quality: MenuMakerQuality,
): ReadonlyMap<string, MenuMakerOriginalSprite> {
  const { project } = studio;
  const sourceKey = project
    ? `${JSON.stringify(project.source)}|${project.geode.enabled ? (project.geode.dir ?? "") : "-"}|${quality}`
    : "";
  const [state, setState] = useState<{ key: string; sprites: Map<string, MenuMakerOriginalSprite> }>({
    key: "",
    sprites: new Map(),
  });
  const asked = useRef<{ key: string; names: Set<string> }>({ key: "", names: new Set() });
  const key = names.join("|");

  useEffect(() => {
    if (!project || !sourceKey) {
      return;
    }
    if (asked.current.key !== sourceKey) {
      asked.current = { key: sourceKey, names: new Set() };
    }
    const missing = names.filter((name) => !asked.current.names.has(name));
    if (missing.length === 0) {
      return;
    }
    for (const name of missing) {
      asked.current.names.add(name);
    }
    // Kept when the page changes meanwhile: the next page may show some of the same buttons.
    const parts = chunks(missing, MENU_MAKER_MAX_ORIGINALS);
    void Promise.all(
      parts.map((sprites) =>
        getMenuMakerOriginalSprites(project, { sprites, quality, maxSide: ORIGINAL_THUMB_SIDE }),
      ),
    ).then((answers) => {
      if (asked.current.key !== sourceKey) {
        // Another source or quality since: these pictures are of the old one.
        return;
      }
      for (const [at, answer] of answers.entries()) {
        if (!answer.ok) {
          // Asked again when these buttons are on screen the next time.
          for (const name of parts[at] ?? []) {
            asked.current.names.delete(name);
          }
        }
      }
      setState((current) => {
        const sprites = new Map(current.key === sourceKey ? current.sprites : []);
        for (const answer of answers) {
          for (const sprite of answer.ok ? answer.value : []) {
            sprites.set(sprite.sprite, sprite);
          }
        }
        return { key: sourceKey, sprites };
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey, key]);

  return state.key === sourceKey ? state.sprites : EMPTY_ORIGINALS;
}

const EMPTY_ORIGINALS: ReadonlyMap<string, MenuMakerOriginalSprite> = new Map();

// A button is shown pixel for pixel only when all of it fits its well in the strip: a cut
// picture would not be the real size of anything.
const EXACT_MAX_WIDTH = 128;
const EXACT_MAX_HEIGHT = 64;

/**
 * The middle: the buttons of the row chosen in the tree as a run would draw them, a page at a
 * time, with the source's art for a button that is kept and, on request, beside every button.
 */
export function PreviewPane() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { project, builtIn, browseScope, buttons, selection, revealed, quality, sourceInfo } = studio;
  const [filter, setFilter] = useState<MenuMakerFilter>("all");
  const [compare, setCompare] = useState(false);
  const [page, setPage] = useState(0);
  const anchor = useRef<string | null>(null);

  const listed = useMemo(() => {
    if (!project) {
      return [];
    }
    return menuMakerScopeMembers(browseScope, project, buttons).filter((entry) =>
      passes(filter, entry, project),
    );
  }, [project, browseScope, buttons, filter]);

  const pages = Math.max(1, Math.ceil(listed.length / MENU_MAKER_PAGE_SIZE));
  const shownPage = Math.min(page, pages - 1);
  const onPage = useMemo(
    () => listed.slice(shownPage * MENU_MAKER_PAGE_SIZE, (shownPage + 1) * MENU_MAKER_PAGE_SIZE),
    [listed, shownPage],
  );
  const names = useMemo(() => onPage.map((entry) => entry.button.name), [onPage]);

  // Another row of the tree or another filter starts at the first page. A button found by search
  // is shown instead, wherever in its kind it is.
  const browseKey = JSON.stringify(browseScope);
  const shownReveal = useRef<typeof revealed>(null);
  const scrollTo = useRef<string | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!revealed || revealed === shownReveal.current) {
      setPage(0);
      return;
    }
    const at = listed.findIndex((entry) => entry.button.name === revealed.name);
    if (at < 0 && filter !== "all") {
      // The filter hides the button that was asked for. Without it this runs again.
      setFilter("all");
      return;
    }
    shownReveal.current = revealed;
    scrollTo.current = revealed.name;
    setPage(Math.floor(Math.max(0, at) / MENU_MAKER_PAGE_SIZE));
    // `listed` is the list of this row and filter. A later change of it must not move the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browseKey, filter, revealed]);
  useEffect(() => {
    const tile = scrollTo.current
      ? grid.current?.querySelector(`[data-button="${CSS.escape(scrollTo.current)}"]`)
      : null;
    if (tile) {
      scrollTo.current = null;
      tile.scrollIntoView({ block: "nearest" });
    }
  }, [names, revealed]);

  const focusName = selection[0] ?? null;
  // The picked button can be on another page or hidden by the filter: its pictures are asked for
  // besides those of the page.
  const focusElsewhere = focusName !== null && !names.includes(focusName) ? focusName : null;
  const originalNames = useMemo(
    () => (focusElsewhere ? [...names, focusElsewhere] : names),
    [names, focusElsewhere],
  );
  const elsewhereNames = useMemo(() => (focusElsewhere ? [focusElsewhere] : []), [focusElsewhere]);

  const { previews, busy } = usePreviews(studio, names, quality);
  const elsewhere = usePreviews(studio, elsewhereNames, quality).previews;
  const originals = useOriginals(studio, originalNames, quality);

  const focus = focusName ? (studio.buttonsByName.get(focusName) ?? null) : null;
  const focusNames = useMemo(() => (focusName ? [focusName] : []), [focusName]);
  // The picked button at the smallest quality, pixel for pixel: what it is on a small screen.
  const smallQuality = sourceInfo?.qualities.includes("sd") ? "sd" : quality;
  const small = usePreviews(studio, focusNames, smallQuality).previews;

  if (!project || !builtIn) {
    return null;
  }

  const pick = (event: MouseEvent, name: string): void => {
    if (event.shiftKey && anchor.current) {
      const from = names.indexOf(anchor.current);
      const to = names.indexOf(name);
      if (from >= 0 && to >= 0) {
        const range = names.slice(Math.min(from, to), Math.max(from, to) + 1);
        studio.setSelection([...new Set([...selection, ...range])]);
        return;
      }
    }
    anchor.current = name;
    if (event.ctrlKey || event.metaKey) {
      studio.setSelection(
        selection.includes(name) ? selection.filter((entry) => entry !== name) : [...selection, name],
      );
      return;
    }
    studio.setSelection(selection.length === 1 && selection[0] === name ? [] : [name]);
  };

  const groupNameOf = (id: string): string => project.groups.find((group) => group.id === id)?.name ?? id;
  const selected = new Set(selection);
  const available = sourceInfo?.qualities ?? MENU_MAKER_QUALITIES;

  const keepText = (entry: MenuMakerResolvedButton): string | null =>
    entry.outcome.kind === "keep" ? t(`menuMaker.keep.${entry.outcome.reason}`) : null;

  const focusKey = `${quality}:${focusName}`;
  const focusPreview = previews.get(focusKey) ?? elsewhere.get(focusKey);
  const focusOriginal = focusName ? originals.get(focusName) : undefined;
  const focusSmall = focusName ? small.get(`${smallQuality}:${focusName}`) : undefined;

  return (
    <section className="tm-mm-stage" aria-label={t("menuMaker.preview.aria")}>
      <header className="tm-mm-stage-bar">
        <div className="tm-mm-stage-title">
          <h3>{scopeTitle(t, builtIn, browseScope, groupNameOf)}</h3>
          <span className="tm-mm-stage-count" aria-live="polite">
            {t("menuMaker.preview.count", { count: listed.length })}
            {busy || studio.resolving ? ` · ${t("menuMaker.preview.updating")}` : ""}
          </span>
        </div>
        <SegmentedControl
          aria-label={t("menuMaker.preview.filterAria")}
          value={filter}
          options={FILTERS.map((value) => ({ value, label: t(`menuMaker.preview.filters.${value}`) }))}
          onChange={setFilter}
          className="tm-mm-seg"
        />
        <SegmentedControl
          aria-label={t("menuMaker.preview.qualityAria")}
          value={quality}
          options={MENU_MAKER_QUALITIES.map((value) => ({
            value,
            label: value.toUpperCase(),
            disabled: !available.includes(value),
            title: available.includes(value) ? undefined : t("menuMaker.preview.qualityMissing"),
          }))}
          onChange={studio.setQuality}
          className="tm-mm-seg"
        />
        <label className="tm-chk tm-mm-compare">
          <input type="checkbox" checked={compare} onChange={(event) => setCompare(event.target.checked)} />
          <span className="tm-chk-ui" aria-hidden="true" />
          <span className="tm-chk-lab">{t("menuMaker.preview.compare")}</span>
        </label>
      </header>

      {selection.length > 0 ? (
        <div className="tm-mm-selbar" role="status">
          <span>{t("menuMaker.preview.selected", { count: selection.length })}</span>
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm"
            onClick={() => studio.openDialog({ type: "group", id: null })}
          >
            <FolderPlus size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.preview.groupSelection")}
          </button>
          <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => studio.setSelection([])}>
            <X size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.preview.clearSelection")}
          </button>
        </div>
      ) : null}

      <div className="tm-mm-grid-wrap" ref={grid}>
        {listed.length === 0 ? (
          <p className="tm-mm-empty">
            {buttons.length === 0 ? t("menuMaker.preview.loading") : t("menuMaker.preview.none")}
          </p>
        ) : (
          <ul className={`tm-mm-grid${compare ? " is-compare" : ""}`} aria-label={t("menuMaker.preview.gridAria")}>
            {onPage.map((entry) => {
              const name = entry.button.name;
              const preview = previews.get(`${quality}:${name}`);
              const original = originals.get(name);
              const kept = keepText(entry);
              const source = menuMakerStrongestSource(entry, project);
              const notes = preview?.notes ?? [];
              const warned = notes.some((note) => note.level === "warning");
              const result = preview?.png ?? (kept ? (original?.png ?? null) : null);
              return (
                <li key={name}>
                  <button
                    type="button"
                    className={`tm-mm-tile${selected.has(name) ? " is-on" : ""}${kept ? " is-kept" : ""}`}
                    aria-pressed={selected.has(name)}
                    data-button={name}
                    title={`${name}\n${kindName(t, builtIn, entry.button.kind)}${kept ? `\n${kept}` : ""}`}
                    onClick={(event) => pick(event, name)}
                  >
                    <span className="tm-mm-tile-art">
                      {compare ? (
                        <>
                          {original?.png ? <img src={original.png} alt="" draggable={false} /> : <i />}
                          <ArrowRight size={12} strokeWidth={2} aria-hidden />
                        </>
                      ) : null}
                      {result ? <img src={result} alt="" draggable={false} /> : <i />}
                    </span>
                    <span className="tm-mm-tile-name">{buttonLabel(name)}</span>
                    <span className="tm-mm-tile-meta">
                      {kept ? (
                        <span className="tm-mm-tag">{t("menuMaker.preview.kept")}</span>
                      ) : source ? (
                        <span className={`tm-mm-tag is-${source.layer}`} title={sourceLabel(t, builtIn, source)}>
                          {sourceShortLabel(t, builtIn, source)}
                        </span>
                      ) : (
                        <span className="tm-mm-tag is-default">{t("menuMaker.source.builtIn")}</span>
                      )}
                      {notes.length > 0 ? (
                        <span
                          className={`tm-mm-tile-note${warned ? " is-warning" : ""}`}
                          title={notes.map((note) => menuMakerNoteTitle(t, note.code)).join("\n")}
                        >
                          <AlertTriangle size={12} strokeWidth={2.2} aria-hidden />
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {pages > 1 ? (
        <nav className="tm-mm-pager" aria-label={t("menuMaker.preview.pagesAria")}>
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
            {t("menuMaker.preview.page", {
              from: shownPage * MENU_MAKER_PAGE_SIZE + 1,
              to: Math.min(listed.length, (shownPage + 1) * MENU_MAKER_PAGE_SIZE),
              total: listed.length,
            })}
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
        </nav>
      ) : null}

      {focus && focusName ? (
        <footer className="tm-mm-focus" aria-label={t("menuMaker.preview.focusAria")}>
          <figure>
            <span className="tm-mm-focus-art">
              {focusOriginal?.png ? <img src={focusOriginal.png} alt="" draggable={false} /> : <i />}
            </span>
            <figcaption>{t("menuMaker.preview.before")}</figcaption>
          </figure>
          <ArrowRight size={16} strokeWidth={2} aria-hidden />
          <figure>
            <span className="tm-mm-focus-art">
              {focusPreview?.png ? (
                <img src={focusPreview.png} alt="" draggable={false} />
              ) : focusOriginal?.png && focus.outcome.kind === "keep" ? (
                <img src={focusOriginal.png} alt="" draggable={false} />
              ) : (
                <i />
              )}
            </span>
            <figcaption>{t("menuMaker.preview.after", { quality: quality.toUpperCase() })}</figcaption>
          </figure>
          {focusSmall?.png && focusSmall.width <= EXACT_MAX_WIDTH && focusSmall.height <= EXACT_MAX_HEIGHT ? (
            <figure>
              <span className="tm-mm-focus-art is-exact">
                <img
                  src={focusSmall.png}
                  alt=""
                  draggable={false}
                  width={focusSmall.width}
                  height={focusSmall.height}
                />
              </span>
              <figcaption>{t("menuMaker.preview.exact", { quality: smallQuality.toUpperCase() })}</figcaption>
            </figure>
          ) : null}
          <div className="tm-mm-focus-facts">
            <strong>{focusName}</strong>
            <span>
              {kindName(t, builtIn, focus.button.kind)} · {t(`menuMaker.states.${focus.button.state}`)}
            </span>
            <span>
              {focus.outcome.kind === "generate" ? t("menuMaker.preview.generated") : keepText(focus)}
            </span>
            {(focusPreview?.notes ?? []).map((note, index) => (
              <span key={`${note.code}-${index}`} className={`tm-mm-note is-${note.level}`}>
                <AlertTriangle size={12} strokeWidth={2.2} aria-hidden />
                {menuMakerNoteTitle(t, note.code)}
              </span>
            ))}
          </div>
        </footer>
      ) : null}
    </section>
  );
}
