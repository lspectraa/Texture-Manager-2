import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, Download, Replace, Save, Trash2, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { massFxStyleDoesSomething, type MassFxStyle } from "../../../domain/massFx";
import { savedStylesNamed, type MenuFxSavedStyle } from "../../../domain/menuMaker";
import { pickMenuMakerStyleFile, pickMenuMakerStyleSavePath } from "../../../services/menuMakerPickers";
import {
  deleteMenuFxStyle,
  exportMenuFxStyle,
  importMenuFxStyle,
  listMenuFxStyles,
  saveMenuFxStyle,
  type MenuMakerAnswer,
} from "../../../services/tauriMenuMaker";
import { invokeErrorMessage } from "../../../utils/invokeErrorMessage";
import { ToolTextField } from "../layout";

/** The longest name the engine takes (`MAX_NAME_CHARS` in `styles.rs`). */
const MAX_NAME_LENGTH = 80;

type SavedStylesPanelProps = {
  /** What "Save Style" saves. */
  current: MassFxStyle;
  canSave: boolean;
  texts: {
    saveLabel: string;
    saveHint: string;
    empty: string;
    apply: string;
  };
  /** A line under a style about what applying it here does, when there is something to say. */
  noteOf?: (style: MenuFxSavedStyle) => string | null;
  onApply: (style: MenuFxSavedStyle) => void | Promise<void>;
  /** Whether a command went through. Shows why when it did not. */
  done: (answer: MenuMakerAnswer<unknown>) => boolean;
  onExported: (name: string) => void;
  /** Styles go to and come from `.json` files. The file dialogs for them are desktop only. */
  withFiles?: boolean;
};

/**
 * The saved styles with what can be done with them: save, apply, export, import and delete. Menu
 * Maker, Mass FX and Icon FX show the same list. Nothing here changes what is on screen in the
 * tool; that is up to `onApply`, which only a click on a style calls.
 */
export function SavedStylesPanel({
  current,
  canSave,
  texts,
  noteOf,
  onApply,
  done,
  onExported,
  withFiles = true,
}: SavedStylesPanelProps) {
  const { t } = useTranslation(["tools", "common"]);
  const [styles, setStyles] = useState<MenuFxSavedStyle[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  /** The styles that have the name to save under already, while the user is asked about it. */
  const [sameName, setSameName] = useState<MenuFxSavedStyle[] | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const asked = useRef(0);
  const reload = useCallback(async (): Promise<void> => {
    const question = (asked.current += 1);
    const answer = await listMenuFxStyles();
    if (question !== asked.current) {
      return; // A later question has the newer list.
    }
    if (!answer.ok) {
      done(answer);
    }
    setStyles(answer.ok ? answer.value : []);
  }, [done]);
  useEffect(() => {
    void reload();
    // Read once. What is done here reads the list again by itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The button with the focus goes away with its question, or is switched off while the engine
  // works. The keys (Escape, Tab) stay with the window then.
  const inUse = busy || confirmDelete !== null || sameName !== null;
  const wasInUse = useRef(false);
  useEffect(() => {
    if (wasInUse.current && !inUse && document.activeElement === document.body) {
      panelRef.current?.focus({ preventScroll: true });
    }
    wasInUse.current = inUse;
  }, [inUse]);

  const run = async (work: () => void | Promise<void>): Promise<void> => {
    setBusy(true);
    try {
      await work();
    } catch (problem) {
      // A file dialog that could not be opened. The engine's refusals are answers, not errors.
      done({ ok: false, unavailable: false, error: invokeErrorMessage(problem, String(problem)) });
    } finally {
      setBusy(false);
    }
  };

  const write = async (replaced?: MenuFxSavedStyle): Promise<void> => {
    if (done(await saveMenuFxStyle(name.trim(), current, replaced?.id))) {
      setName("");
    }
    setSameName(null);
    await reload();
  };

  const submit = (): void => {
    if (busy || !name.trim() || !canSave) {
      return;
    }
    void run(async () => {
      // The list on screen may still be on its way when the name is typed quickly.
      const listed = await listMenuFxStyles();
      const taken = savedStylesNamed(listed.ok ? listed.value : (styles ?? []), name);
      if (taken.length > 0) {
        setSameName(taken);
      } else {
        await write();
      }
    });
  };

  const importStyle = (): Promise<void> =>
    run(async () => {
      const path = await pickMenuMakerStyleFile(t("menuMaker.styles.importTitle"), t("menuMaker.styles.fileType"));
      if (path && done(await importMenuFxStyle(path))) {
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
      if (path && done(await exportMenuFxStyle(style.id, path))) {
        onExported(style.name);
      }
    });

  const remove = (style: MenuFxSavedStyle): Promise<void> =>
    run(async () => {
      if (done(await deleteMenuFxStyle(style.id))) {
        setConfirmDelete(null);
        await reload();
      }
    });

  const contentsOf = ({ style }: MenuFxSavedStyle): string =>
    style.effects
      .filter((effect) => effect.enabled)
      .map((effect) => t(`massFx.effects.${effect.type}`))
      .join(", ") ||
    (massFxStyleDoesSomething(style) ? t("massFx.blendingOptions") : t("menuMaker.styles.noEffects"));

  return (
    <div className="tm-mm-styles" ref={panelRef} tabIndex={-1}>
      <form
        className="tm-mm-styles-save"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <ToolTextField
          label={texts.saveLabel}
          value={name}
          onChange={(next) => {
            setName(next);
            setSameName(null);
          }}
          placeholder={t("menuMaker.styles.namePlaceholder")}
          maxLength={MAX_NAME_LENGTH}
        />
        <button
          type="submit"
          className="tm-btn tm-btn-acc tm-btn--sm"
          disabled={busy || !name.trim() || !canSave}
        >
          <Save size={14} strokeWidth={2} aria-hidden />
          {t("menuMaker.styles.save")}
        </button>
        {withFiles ? (
          <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" disabled={busy} onClick={() => void importStyle()}>
            <Upload size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.styles.import")}
          </button>
        ) : null}
        <p className="tm-mm-hint">{texts.saveHint}</p>
      </form>

      {sameName ? (
        <div className="tm-mm-style tm-mm-style-question" role="group" aria-label={t("menuMaker.styles.save")}>
          <p className="tm-mm-style-text" role="alert">
            {t("menuMaker.styles.sameName", { name: sameName[0].name })}
          </p>
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-btn--sm"
            autoFocus
            onClick={() => setSameName(null)}
          >
            {t("menuMaker.common.cancel")}
          </button>
          <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" disabled={busy} onClick={() => void run(() => write())}>
            <Copy size={14} strokeWidth={2} aria-hidden />
            {t("menuMaker.styles.keepBoth")}
          </button>
          {/* With several of this name there is no telling which one is meant. */}
          {sameName.length === 1 ? (
            <button
              type="button"
              className="tm-btn tm-btn-acc tm-btn--sm"
              disabled={busy}
              onClick={() => void run(() => write(sameName[0]))}
            >
              <Replace size={14} strokeWidth={2} aria-hidden />
              {t("menuMaker.styles.replace")}
            </button>
          ) : null}
        </div>
      ) : null}

      {styles === null ? <p className="tm-mm-empty">{t("menuMaker.common.loading")}</p> : null}
      {styles?.length === 0 ? <p className="tm-mm-empty">{texts.empty}</p> : null}
      <ul className="tm-mm-style-list" aria-label={t("menuMaker.styles.title")}>
        {(styles ?? []).map((style) => {
          const note = noteOf?.(style) ?? null;
          return (
            <li key={style.id} className="tm-mm-style" data-style={style.id}>
              <div className="tm-mm-style-text">
                <strong title={style.name}>{style.name}</strong>
                <span className="tm-fld-hint">{contentsOf(style)}</span>
                {note ? <span className="tm-fld-hint is-warning">{note}</span> : null}
              </div>
              {confirmDelete === style.id ? (
                <>
                  <button
                    type="button"
                    className="tm-btn tm-btn-ghost tm-btn--sm"
                    autoFocus
                    onClick={() => setConfirmDelete(null)}
                  >
                    {t("menuMaker.common.cancel")}
                  </button>
                  <button type="button" className="tm-btn tm-btn-acc tm-btn--sm" disabled={busy} onClick={() => void remove(style)}>
                    {t("menuMaker.styles.deleteConfirm")}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="tm-btn tm-btn-primary tm-btn--sm"
                    disabled={busy}
                    onClick={() => void run(() => onApply(style))}
                  >
                    {texts.apply}
                  </button>
                  {withFiles ? (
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
                  ) : null}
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
          );
        })}
      </ul>
    </div>
  );
}
