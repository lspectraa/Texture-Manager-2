import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  countMenuMakerSettings,
  menuMakerScopeKey,
  moveMenuMakerGroup,
  removeMenuMakerGroup,
  type MenuMakerScope,
} from "../../../domain/menuMakerScopes";
import { buttonLabel, familyName, kindName } from "./parts";
import { MENU_MAKER_GEODE_FAMILY, useMenuMaker } from "./studio";

/** Buttons a search lists at most. */
const MAX_SEARCH_RESULTS = 40;

type KindRow = { id: string; name: string; count: number; later: boolean };
type FamilyRow = { id: string; count: number; kinds: KindRow[] };

/**
 * The left side: the whole menu, the user's groups in the order of their strength, and the
 * game's buttons by family and kind. A row is a scope; the number beside it is how many
 * settings are set at that scope, and "+N" how many of its buttons have settings of their own.
 */
export function ScopeTree() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { project, builtIn, browseScope, buttons } = studio;
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");

  const families = useMemo<FamilyRow[]>(() => {
    if (!builtIn) {
      return [];
    }
    const perKind = new Map<string, number>();
    for (const sprite of builtIn.catalog.sprites) {
      perKind.set(sprite.kind, (perKind.get(sprite.kind) ?? 0) + 1);
    }
    const rows: FamilyRow[] = builtIn.catalog.families.map((family) => {
      const kinds = builtIn.catalog.kinds
        .filter((kind) => kind.family === family.id)
        .map((kind) => ({
          id: kind.id,
          name: kindName(t, builtIn, kind.id),
          count: perKind.get(kind.id) ?? 0,
          later: !kind.enabledInV1,
        }));
      return { id: family.id, count: kinds.reduce((sum, kind) => sum + kind.count, 0), kinds };
    });
    // Geode's sheets, while the menu includes them: the kinds that have a frame.
    const geode = new Map<string, number>();
    for (const entry of buttons) {
      if (entry.button.family === MENU_MAKER_GEODE_FAMILY) {
        geode.set(entry.button.kind, (geode.get(entry.button.kind) ?? 0) + 1);
      }
    }
    if (geode.size > 0) {
      const kinds = builtIn.geodeKinds
        .filter((kind) => geode.has(kind.id))
        .map((kind) => ({
          id: kind.id,
          name: kindName(t, builtIn, kind.id),
          count: geode.get(kind.id) ?? 0,
          later: false,
        }));
      rows.push({
        id: MENU_MAKER_GEODE_FAMILY,
        count: kinds.reduce((sum, kind) => sum + kind.count, 0),
        kinds,
      });
    }
    return rows;
  }, [builtIn, buttons, t]);

  // How many buttons of each kind and family have settings of their own.
  const ownSettings = useMemo(() => {
    const counts = new Map<string, number>();
    const add = (key: string): void => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    };
    for (const name of Object.keys(project?.buttons ?? {})) {
      const button = studio.buttonsByName.get(name)?.button;
      add("global");
      if (button) {
        add(`kind:${button.kind}`);
        add(`family:${button.family}`);
      }
    }
    return counts;
  }, [project, studio.buttonsByName]);

  if (!project || !builtIn) {
    return null;
  }

  const needle = query.trim().toLowerCase();
  const matches = (text: string): boolean => text.toLowerCase().includes(needle);
  const foundButtons = needle
    ? buttons.filter((entry) => matches(entry.button.name)).slice(0, MAX_SEARCH_RESULTS)
    : [];

  const currentKey = menuMakerScopeKey(browseScope);
  const selectedGroup = browseScope.type === "group" ? browseScope.id : null;
  const selectedGroupIndex = project.groups.findIndex((group) => group.id === selectedGroup);

  const row = (
    scope: MenuMakerScope,
    name: string,
    count: number,
    settings: number,
    options: { own?: number; later?: boolean; depth?: number; title?: string } = {},
  ) => {
    const key = menuMakerScopeKey(scope);
    const on = key === currentKey;
    return (
      <button
        type="button"
        className={`tm-mm-tree-row${on ? " is-on" : ""}${options.depth ? " is-nested" : ""}`}
        aria-current={on ? "true" : undefined}
        data-scope={key}
        title={options.title}
        onClick={() => studio.setBrowseScope(scope)}
      >
        <span className="tm-mm-tree-name">{name}</span>
        {options.later ? <span className="tm-mm-tag">{t("menuMaker.tree.later")}</span> : null}
        {settings > 0 ? (
          <span className="tm-mm-badge" title={t("menuMaker.tree.settingsHere", { count: settings })}>
            {settings}
          </span>
        ) : null}
        {options.own ? (
          <span className="tm-mm-badge is-dim" title={t("menuMaker.tree.buttonsChanged", { count: options.own })}>
            +{options.own}
          </span>
        ) : null}
        <span className="tm-mm-tree-count">{count}</span>
      </button>
    );
  };

  const toggle = (id: string): void => {
    const next = new Set(open);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setOpen(next);
  };

  const groupTool = "tm-btn tm-btn-ghost tm-btn--sm tm-mm-icon-btn";

  return (
    <nav className="tm-mm-tree" aria-label={t("menuMaker.tree.aria")}>
      <label className="tm-mm-search">
        <Search size={14} strokeWidth={2} aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("menuMaker.tree.search")}
          aria-label={t("menuMaker.tree.search")}
        />
      </label>

      <div className="tm-mm-tree-scroll">
        {needle ? null : (
          <>
            {row(
              { type: "global" },
              t("menuMaker.scope.global"),
              buttons.length || builtIn.catalog.sprites.length,
              countMenuMakerSettings(project.global),
              { own: ownSettings.get("global") },
            )}

            <div className="tm-mm-tree-head">
              <span>{t("menuMaker.tree.groups")}</span>
              <button
                type="button"
                className={groupTool}
                onClick={() => studio.openDialog({ type: "group", id: null })}
                aria-label={t("menuMaker.tree.newGroup")}
                title={t("menuMaker.tree.newGroup")}
              >
                <Plus size={14} strokeWidth={2} aria-hidden />
              </button>
            </div>
            {project.groups.length === 0 ? (
              <p className="tm-mm-tree-empty">{t("menuMaker.tree.noGroups")}</p>
            ) : null}
            {project.groups.map((group) => (
              <div key={group.id}>
                {row(
                  { type: "group", id: group.id },
                  group.name,
                  group.members.length,
                  countMenuMakerSettings(group.set),
                )}
              </div>
            ))}
            {selectedGroup && selectedGroupIndex >= 0 ? (
              <div className="tm-mm-tree-tools" role="toolbar" aria-label={t("menuMaker.tree.groupTools")}>
                <button
                  type="button"
                  className={groupTool}
                  disabled={selectedGroupIndex === 0}
                  onClick={() => studio.update((current) => moveMenuMakerGroup(current, selectedGroup, -1))}
                  aria-label={t("menuMaker.tree.groupUp")}
                  title={t("menuMaker.tree.groupUp")}
                >
                  <ArrowUp size={14} strokeWidth={2} aria-hidden />
                </button>
                <button
                  type="button"
                  className={groupTool}
                  disabled={selectedGroupIndex === project.groups.length - 1}
                  onClick={() => studio.update((current) => moveMenuMakerGroup(current, selectedGroup, 1))}
                  aria-label={t("menuMaker.tree.groupDown")}
                  title={t("menuMaker.tree.groupDown")}
                >
                  <ArrowDown size={14} strokeWidth={2} aria-hidden />
                </button>
                <button
                  type="button"
                  className={groupTool}
                  onClick={() => studio.openDialog({ type: "group", id: selectedGroup })}
                  aria-label={t("menuMaker.tree.groupEdit")}
                  title={t("menuMaker.tree.groupEdit")}
                >
                  <Pencil size={14} strokeWidth={2} aria-hidden />
                </button>
                <button
                  type="button"
                  className={groupTool}
                  onClick={() => {
                    studio.update((current) => removeMenuMakerGroup(current, selectedGroup));
                    studio.setBrowseScope({ type: "global" });
                  }}
                  aria-label={t("menuMaker.tree.groupDelete")}
                  title={t("menuMaker.tree.groupDelete")}
                >
                  <Trash2 size={14} strokeWidth={2} aria-hidden />
                </button>
              </div>
            ) : null}

            <div className="tm-mm-tree-head">
              <span>{t("menuMaker.tree.families")}</span>
            </div>
          </>
        )}

        {families.map((family) => {
          const name = familyName(t, builtIn, family.id);
          const kinds = needle
            ? family.kinds.filter((kind) => matches(kind.name) || matches(name))
            : family.kinds;
          if (needle && kinds.length === 0) {
            return null;
          }
          const expanded =
            Boolean(needle) ||
            open.has(family.id) ||
            (browseScope.type === "kind" && family.kinds.some((kind) => kind.id === browseScope.id));
          return (
            <div key={family.id} className="tm-mm-tree-family">
              <div className="tm-mm-tree-fold">
                <button
                  type="button"
                  className={`tm-mm-tree-toggle${expanded ? " is-open" : ""}`}
                  aria-expanded={expanded}
                  aria-label={t(expanded ? "menuMaker.tree.collapse" : "menuMaker.tree.expand", { name })}
                  onClick={() => toggle(family.id)}
                >
                  <ChevronRight size={14} strokeWidth={2} aria-hidden />
                </button>
                {row(
                  { type: "family", id: family.id },
                  name,
                  family.count,
                  countMenuMakerSettings(project.families[family.id]),
                  { own: ownSettings.get(`family:${family.id}`) },
                )}
              </div>
              {expanded
                ? kinds.map((kind) => (
                    <div key={kind.id}>
                      {row(
                        { type: "kind", id: kind.id },
                        kind.name,
                        kind.count,
                        countMenuMakerSettings(project.kinds[kind.id]),
                        {
                          own: ownSettings.get(`kind:${kind.id}`),
                          later: kind.later,
                          depth: 1,
                          title: kind.later ? t("menuMaker.tree.laterHint") : undefined,
                        },
                      )}
                    </div>
                  ))
                : null}
            </div>
          );
        })}

        {needle ? (
          <>
            <div className="tm-mm-tree-head">
              <span>{t("menuMaker.tree.buttons")}</span>
            </div>
            {foundButtons.length === 0 ? (
              <p className="tm-mm-tree-empty">{t("menuMaker.tree.noMatch")}</p>
            ) : null}
            {foundButtons.map((entry) => (
              <button
                key={entry.button.name}
                type="button"
                className="tm-mm-tree-row is-nested"
                data-button={entry.button.name}
                onClick={() => {
                  studio.setBrowseScope({ type: "kind", id: entry.button.kind });
                  studio.setSelection([entry.button.name]);
                }}
              >
                <span className="tm-mm-tree-name">{buttonLabel(entry.button.name)}</span>
              </button>
            ))}
          </>
        ) : null}
      </div>
    </nav>
  );
}
