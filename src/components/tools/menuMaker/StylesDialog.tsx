import { useCallback, useEffect, useState } from "react";
import { Download, Save, Trash2, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { MenuFxSavedStyle } from "../../../domain/menuMaker";
import {
  menuFxBlending,
  menuFxGlobalLight,
  menuFxRows,
  menuFxStyleOfRows,
} from "../../../domain/menuMakerScopes";
import { pickMenuMakerStyleFile, pickMenuMakerStyleSavePath } from "../../../services/menuMakerPickers";
import {
  deleteMenuFxStyle,
  exportMenuFxStyle,
  importMenuFxStyle,
  listMenuFxStyles,
  menuFxStackOfStyle,
  saveMenuFxStyle,
} from "../../../services/tauriMenuMaker";
import { ToolTextField } from "../layout";
import { MenuMakerDialog, scopeTitle } from "./parts";
import { useMenuMaker } from "./studio";

/**
 * Saved Menu FX styles: named sets of effects in Menu Maker's own folder. A style is applied to
 * the part on screen (the template or the symbol) at the scope on screen, the effects there are
 * saved as a style, and styles go to and come from `.json` files.
 */
export function StylesDialog() {
  const { t } = useTranslation("tools");
  const studio = useMenuMaker();
  const { project, builtIn, scope, members, editState, fxTarget } = studio;
  const [styles, setStyles] = useState<MenuFxSavedStyle[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    const answer = await listMenuFxStyles();
    setStyles(answer.ok ? answer.value : []);
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  if (!project || !builtIn) {
    return null;
  }
  const input = { project, scope, state: editState, target: fxTarget, members };
  const rows = menuFxRows(input);
  const groupNameOf = (id: string): string => project.groups.find((group) => group.id === id)?.name ?? id;
  const target = t(`menuMaker.menuFx.targets.${fxTarget}`);
  const where = scopeTitle(t, builtIn, scope, groupNameOf);
  const current = menuFxStyleOfRows(rows, menuFxBlending(input).value, menuFxGlobalLight(input).value);

  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    await work();
    setBusy(false);
  };

  const apply = (style: MenuFxSavedStyle): Promise<void> =>
    run(async () => {
      // Effects the weaker scopes give and the style does not have are set to none here. Of
      // several buttons that differ, one that gets the effect is enough.
      const inherited = rows
        .filter(
          ({ provenance }) =>
            provenance.mixed || (provenance.local.kind === "inherit" && provenance.value !== null),
        )
        .map((row) => row.slot);
      const stack = studio.take(await menuFxStackOfStyle(style.style, inherited));
      if (stack) {
        studio.edit(["menuFx", fxTarget], stack);
        studio.closeDialog();
      }
    });

  const saveCurrent = (): Promise<void> =>
    run(async () => {
      if (studio.done(await saveMenuFxStyle(name.trim(), current))) {
        setName("");
        await reload();
      }
    });

  const importStyle = (): Promise<void> =>
    run(async () => {
      const path = await pickMenuMakerStyleFile(t("menuMaker.styles.importTitle"), t("menuMaker.styles.fileType"));
      if (path && studio.done(await importMenuFxStyle(path))) {
        await reload();
      }
    });

  const exportStyle = (style: MenuFxSavedStyle): Promise<void> =>
    run(async () => {
      const path = await pickMenuMakerStyleSavePath(
        t("menuMaker.styles.exportTitle"),
        `${style.name}.json`,
        t("menuMaker.styles.fileType"),
      );
      if (path && studio.done(await exportMenuFxStyle(style.id, path))) {
        studio.setNotice({ tone: "info", text: t("menuMaker.styles.exported", { name: style.name }) });
      }
    });

  const remove = (style: MenuFxSavedStyle): Promise<void> =>
    run(async () => {
      if (studio.done(await deleteMenuFxStyle(style.id))) {
        setConfirmDelete(null);
        await reload();
      }
    });

  return (
    <MenuMakerDialog
      name="styles"
      title={t("menuMaker.styles.title")}
      subtitle={t("menuMaker.styles.subtitle", { target, scope: where })}
      onClose={studio.closeDialog}
    >
      <div className="tm-mm-styles">
        <form
          className="tm-mm-styles-save"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && current.effects.length > 0) {
              void saveCurrent();
            }
          }}
        >
          <ToolTextField
            label={t("menuMaker.styles.saveLabel", { target })}
            value={name}
            onChange={setName}
            placeholder={t("menuMaker.styles.namePlaceholder")}
          />
          <button
            type="submit"
            className="tm-btn tm-btn-acc tm-btn--sm"
            disabled={busy || !name.trim() || current.effects.length === 0}
          >
            <Save size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.styles.save")}
          </button>
          <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" disabled={busy} onClick={() => void importStyle()}>
            <Upload size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.styles.import")}
          </button>
          <p className="tm-mm-hint">
            {current.effects.length > 0
              ? t("menuMaker.styles.saveHint", { count: current.effects.length })
              : t("menuMaker.styles.saveEmpty")}
          </p>
        </form>

        {styles === null ? <p className="tm-mm-empty">{t("menuMaker.common.loading")}</p> : null}
        {styles?.length === 0 ? <p className="tm-mm-empty">{t("menuMaker.styles.empty")}</p> : null}
        <ul className="tm-mm-style-list" aria-label={t("menuMaker.styles.title")}>
          {(styles ?? []).map((style) => (
            <li key={style.id} className="tm-mm-style" data-style={style.id}>
              <div className="tm-mm-style-text">
                <strong>{style.name}</strong>
                <span className="tm-fld-hint">
                  {style.style.effects
                    .filter((effect) => effect.enabled)
                    .map((effect) => t(`massFx.effects.${effect.type}`))
                    .join(", ") || t("menuMaker.styles.noEffects")}
                </span>
              </div>
              {confirmDelete === style.id ? (
                <>
                  <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => setConfirmDelete(null)}>
                    {t("menuMaker.common.cancel")}
                  </button>
                  <button type="button" className="tm-btn tm-btn-acc tm-btn--sm" disabled={busy} onClick={() => void remove(style)}>
                    {t("menuMaker.styles.deleteConfirm")}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="tm-btn tm-btn-primary tm-btn--sm" disabled={busy} onClick={() => void apply(style)}>
                    {t("menuMaker.styles.apply", { target })}
                  </button>
                  <button
                    type="button"
                    className="tm-btn tm-btn-ghost tm-btn--sm tm-mm-icon-btn"
                    disabled={busy}
                    onClick={() => void exportStyle(style)}
                    aria-label={t("menuMaker.styles.export", { name: style.name })}
                    title={t("menuMaker.styles.export", { name: style.name })}
                  >
                    <Download size={14} strokeWidth={2} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="tm-btn tm-btn-ghost tm-btn--sm tm-mm-icon-btn"
                    disabled={busy}
                    onClick={() => setConfirmDelete(style.id)}
                    aria-label={t("menuMaker.styles.delete", { name: style.name })}
                    title={t("menuMaker.styles.delete", { name: style.name })}
                  >
                    <Trash2 size={14} strokeWidth={2} aria-hidden />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </MenuMakerDialog>
  );
}
