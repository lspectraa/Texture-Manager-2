import { useEffect, useState } from "react";
import { AlertTriangle, FolderOpen, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  FONT_MAKER_MAX_FILE_NAME,
  countFontMakerEffects,
  findFontMakerFamily,
  fontMakerConfigStem,
  fontMakerFileNameProblem,
  fontMakerSlotOrder,
  joinFontMakerPath,
  nearestFontMakerStyle,
  shortFontMakerFolder,
  type FontMakerConfig,
  type FontMakerFile,
  type FontMakerFontChoice,
  type FontMakerInfo,
  type FontMakerInstalledFamily,
  type FontMakerKnownConfigs,
} from "../../../domain/fontMaker";
import {
  forgetFontMakerConfig,
  getFontMakerSlotEntry,
  listFontMakerConfigs,
  pickFontMakerConfigFile,
  pickFontMakerFolder,
  saveFontMakerConfig,
} from "../../../services/tauriFontMaker";
import { MenuMakerDialog } from "../menuMaker/MenuMakerDialog";
import { fontMakerSizesText } from "./FontPane";
import { FontPickerDialog } from "./FontPickerDialog";
import { FONT_MAKER_ERROR_KEYS, fontMakerErrorText } from "./messages";
import { useFontMaker } from "./studio";

/** The engine's sentence for a save that would replace a file it was not told to replace. */
const ALREADY_THERE = Object.keys(FONT_MAKER_ERROR_KEYS).find(
  (sentence) => FONT_MAKER_ERROR_KEYS[sentence] === "fileAlreadyThere",
);

/** The folder of a file: its path without its last part. */
function folderOf(path: string): string {
  return path.replace(/[\\/]+[^\\/]*$/, "");
}

/** What a config file holds, said once where configs are opened and saved. */
function StoredNote() {
  const { t } = useTranslation("tools");
  return <p>{t("fontMaker.configs.stored")}</p>;
}

// ---- Open -------------------------------------------------------------------------------------

/** The configs used last, to go on with one of them, and any other config file. */
export function OpenConfigDialog() {
  const { t, i18n } = useTranslation("tools");
  const studio = useFontMaker();
  const [known, setKnown] = useState<FontMakerKnownConfigs | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const extension = studio.info?.configExtension ?? "";

  useEffect(() => {
    let gone = false;
    void listFontMakerConfigs().then((answer) => {
      if (!gone) {
        setKnown(answer.ok ? answer.value : { recent: [], folder: "" });
      }
    });
    return () => {
      gone = true;
    };
  }, []);

  const open = async (path: string): Promise<void> => {
    setOpening(true);
    setError(null);
    // An opened config takes this window's place: with the question about a font that is not
    // installed, or with nothing.
    const outcome = await studio.openConfig(path);
    setOpening(false);
    if (outcome !== "opened" && outcome !== "cancelled") {
      setError(outcome.error);
    }
  };

  const chooseFile = async (): Promise<void> => {
    const path = await pickFontMakerConfigFile(
      t("fontMaker.configs.chooseFileTitle"),
      t("fontMaker.configs.fileKind"),
      extension,
    );
    if (path) {
      await open(path);
    }
  };

  const forget = async (path: string): Promise<void> => {
    const answer = await forgetFontMakerConfig(path);
    if (answer.ok) {
      setKnown(answer.value);
      setChosen((current) => (current === path ? null : current));
    }
  };

  const day = new Intl.DateTimeFormat(i18n.language, { month: "short", day: "numeric", year: "numeric" });
  const today = new Date().toDateString();
  const dateOf = (usedAt: string): string => {
    const date = new Date(usedAt);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    return date.toDateString() === today ? t("fontMaker.configs.today") : day.format(date);
  };

  return (
    <MenuMakerDialog
      name="font-maker-open"
      title={t("fontMaker.configs.openTitle")}
      subtitle={t("fontMaker.configs.openSubtitle")}
      onClose={studio.closeDialog}
      footer={
        <>
          <button
            type="button"
            className="tm-btn tm-btn-ghost tm-fm-foot-start"
            disabled={opening}
            onClick={() => void chooseFile()}
          >
            <FolderOpen size={14} strokeWidth={2} aria-hidden />
            {t("fontMaker.configs.chooseFile")}
          </button>
          <button type="button" className="tm-btn tm-btn-ghost" onClick={studio.closeDialog}>
            {t("menuMaker.common.cancel")}
          </button>
          <button
            type="button"
            className="tm-btn tm-btn-primary"
            disabled={chosen === null || opening}
            onClick={() => chosen && void open(chosen)}
          >
            {t("fontMaker.configs.open")}
          </button>
        </>
      }
    >
      <div className="tm-mm-form">
        {error !== null ? (
          <p className="tm-mm-banner is-error" role="alert">
            {error}
          </p>
        ) : null}
        <span className="tm-fm-lab">
          <span>{t("fontMaker.configs.recent")}</span>
        </span>
        {known === null ? <p className="tm-mm-hint">{t("menuMaker.common.loading")}</p> : null}
        {known && known.recent.length === 0 ? (
          <p className="tm-mm-hint" data-recent="none">
            {t("fontMaker.configs.noRecent")}
          </p>
        ) : null}
        {known && known.recent.length > 0 ? (
          <ul className="tm-fm-recents" aria-label={t("fontMaker.configs.recent")}>
            {known.recent.map((recent) => (
              <li
                key={recent.path}
                className={`tm-fm-recent${chosen === recent.path ? " is-on" : ""}`}
                data-recent={recent.name}
              >
                <button
                  type="button"
                  className="tm-fm-recent-main"
                  aria-pressed={chosen === recent.path}
                  title={recent.path}
                  onClick={() => setChosen(recent.path)}
                  onDoubleClick={() => void open(recent.path)}
                >
                  <span className="tm-fm-recent-file">
                    <b>{recent.name}</b>
                    <span>{shortFontMakerFolder(recent.folder)}</span>
                  </span>
                  <span className="tm-fm-recent-slots">{recent.slots.join(", ")}</span>
                  <span className="tm-fm-recent-date">{dateOf(recent.usedAt)}</span>
                </button>
                <button
                  type="button"
                  className="tm-fm-slot-remove"
                  onClick={() => void forget(recent.path)}
                  aria-label={t("fontMaker.configs.forget", { name: recent.name })}
                  title={t("fontMaker.configs.forget", { name: recent.name })}
                >
                  <X size={12} strokeWidth={2.4} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="tm-fm-store">
          <span className="tm-fm-lab">
            <span>{t("fontMaker.configs.storedTitle")}</span>
            <span>.{extension}</span>
          </span>
          <StoredNote />
        </div>
      </div>
    </MenuMakerDialog>
  );
}

// ---- Save As ----------------------------------------------------------------------------------

type SaveConfigDialogProps = {
  config: FontMakerConfig;
  /** The file the session is saved in now, if any: its name and folder are where this starts. */
  file: FontMakerFile | null;
  info: FontMakerInfo;
  /** `config` is in `file` now. */
  onSaved: (config: FontMakerConfig, file: FontMakerFile) => void;
  onClose: () => void;
  /** Over the question about unsaved changes, which can be on any tool's screen. */
  overAll?: boolean;
};

/**
 * Saves every font of the session as one config file, under a name and in a folder the user
 * chooses. It writes the config and no game font file: that is what Generate does.
 */
export function SaveConfigDialog({ config, file, info, onSaved, onClose, overAll }: SaveConfigDialogProps) {
  const { t } = useTranslation("tools");
  const extension = info.configExtension;
  const [name, setName] = useState(() =>
    file ? fontMakerConfigStem(file.name, extension) : t("fontMaker.configs.defaultName"),
  );
  const [folder, setFolder] = useState(() => (file ? folderOf(file.path) : ""));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The path a file is already at, which the user is asked about. */
  const [taken, setTaken] = useState<string | null>(null);

  // A session without a file is offered the folder of the config used last, or the app's own.
  useEffect(() => {
    if (file) {
      return;
    }
    let gone = false;
    void listFontMakerConfigs().then((answer) => {
      if (!gone && answer.ok) {
        setFolder((current) => current || answer.value.folder);
      }
    });
    return () => {
      gone = true;
    };
  }, [file]);

  const problem = fontMakerFileNameProblem(name);
  const fileName = `${name.trim()}.${extension}`;
  const path = folder ? joinFontMakerPath(folder, fileName) : "";

  const save = async (replace: boolean): Promise<void> => {
    if (problem !== null || !path || saving) {
      return;
    }
    setSaving(true);
    setError(null);
    // Saving the open config under its own name again replaces its own file.
    const answer = await saveFontMakerConfig(path, config, replace || path === file?.path);
    setSaving(false);
    if (answer.ok) {
      onSaved(config, { path: answer.value.path, name: answer.value.name });
    } else if (!answer.unavailable && answer.error.trim() === ALREADY_THERE) {
      setTaken(path);
    } else {
      setError(answer.unavailable ? t("fontMaker.unavailable.title") : fontMakerErrorText(t, answer.error));
    }
  };

  const chooseFolder = async (): Promise<void> => {
    const picked = await pickFontMakerFolder(t("fontMaker.configs.chooseFolderTitle"));
    if (picked) {
      setFolder(picked);
      setTaken(null);
    }
  };

  const asksToReplace = taken !== null && taken === path;

  return (
    <MenuMakerDialog
      name="font-maker-save-as"
      title={t("fontMaker.configs.saveAsTitle")}
      subtitle={t("fontMaker.configs.saveAsSubtitle")}
      onClose={onClose}
      overAll={overAll}
      footer={
        <>
          <button type="button" className="tm-btn tm-btn-ghost" onClick={onClose}>
            {t("menuMaker.common.cancel")}
          </button>
          <button
            type="button"
            className="tm-btn tm-btn-primary"
            disabled={problem !== null || !path || saving}
            data-save-as={asksToReplace ? "replace" : "save"}
            onClick={() => void save(asksToReplace)}
          >
            {asksToReplace ? t("fontMaker.configs.replace") : t("fontMaker.bar.save")}
          </button>
        </>
      }
    >
      <div className="tm-mm-form">
        {error !== null ? (
          <p className="tm-mm-banner is-error" role="alert">
            {error}
          </p>
        ) : null}
        <label className="tm-fm-fld">
          <span className="tm-fm-lab">
            <span>{t("fontMaker.configs.fileName")}</span>
            <span>.{extension}</span>
          </span>
          <input
            className="tm-fm-input"
            value={name}
            autoFocus
            maxLength={FONT_MAKER_MAX_FILE_NAME}
            spellCheck={false}
            aria-invalid={problem !== null}
            onChange={(event) => {
              setName(event.target.value);
              setTaken(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void save(asksToReplace);
              }
            }}
          />
          {problem !== null ? (
            <span className="tm-fld-hint is-warning">{t(`fontMaker.configs.nameProblems.${problem}`)}</span>
          ) : null}
        </label>
        <div className="tm-fm-fld">
          <span className="tm-fm-lab">
            <span>{t("fontMaker.configs.folder")}</span>
          </span>
          <div className="tm-fm-row">
            <code className="tm-mm-path tm-fm-grow" data-save-folder>
              {folder || t("fontMaker.configs.noFolder")}
            </code>
            <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => void chooseFolder()}>
              <FolderOpen size={14} strokeWidth={2} aria-hidden />
              {t("fontMaker.configs.chooseFolder")}
            </button>
          </div>
        </div>
        {asksToReplace ? (
          <p className="tm-fm-warn" role="alert">
            <AlertTriangle size={15} strokeWidth={2.2} aria-hidden />
            <span>{t("fontMaker.configs.taken", { name: fileName })}</span>
          </p>
        ) : null}
        <div className="tm-fm-store">
          <span className="tm-fm-lab">
            <span>{t("fontMaker.configs.savedTogether")}</span>
          </span>
          <table className="tm-fm-files">
            <thead>
              <tr>
                <th>{t("fontMaker.table.slot")}</th>
                <th>{t("fontMaker.table.systemFont")}</th>
                <th>{t("fontMaker.table.size")}</th>
                <th>{t("fontMaker.table.preset")}</th>
                <th>{t("fontMaker.table.effects")}</th>
              </tr>
            </thead>
            <tbody>
              {config.fonts.map((font) => (
                <tr key={font.slot} className="is-first">
                  <td>{font.slot}</td>
                  <td>{font.font.family}</td>
                  <td>{fontMakerSizesText(t, font.size)}</td>
                  <td>
                    {font.preset
                      ? t(`fontMaker.presets.names.${font.preset}`, { defaultValue: font.preset })
                      : t("fontMaker.table.noPreset")}
                  </td>
                  <td>{countFontMakerEffects(font.style)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>{t("fontMaker.configs.savedNote")}</p>
        </div>
      </div>
    </MenuMakerDialog>
  );
}

// ---- Add a level font -------------------------------------------------------------------------

/** The level fonts of the game, to add one to the session. None is chosen at first. */
export function AddSlotDialog() {
  const { t } = useTranslation("tools");
  const studio = useFontMaker();
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const inSession = new Set(studio.config?.fonts.map((font) => font.slot));
  const levelSlots = (studio.info?.slots ?? []).filter((known) => !known.inNewSession);

  const add = async (slot: string | null = chosen): Promise<void> => {
    if (!slot || adding) {
      return;
    }
    setAdding(true);
    await studio.addSlot(slot);
    setAdding(false);
    studio.closeDialog();
  };

  return (
    <MenuMakerDialog
      name="font-maker-add-slot"
      title={t("fontMaker.addSlot.title")}
      subtitle={t("fontMaker.addSlot.subtitle")}
      onClose={studio.closeDialog}
      footer={
        <>
          <button type="button" className="tm-btn tm-btn-ghost" onClick={studio.closeDialog}>
            {t("menuMaker.common.cancel")}
          </button>
          <button
            type="button"
            className="tm-btn tm-btn-primary"
            disabled={chosen === null || adding}
            data-add-slot="add"
            onClick={() => void add()}
          >
            {t("fontMaker.addSlot.add")}
          </button>
        </>
      }
    >
      <div className="tm-mm-form">
        <p className="tm-mm-hint">
          {t("fontMaker.addSlot.body", { slots: [...inSession].join(", ") })}
        </p>
        <div className="tm-fm-addgrid" role="radiogroup" aria-label={t("fontMaker.addSlot.title")}>
          {levelSlots.map((known) => {
            const added = inSession.has(known.slot);
            const on = chosen === known.slot;
            return (
              <button
                key={known.slot}
                type="button"
                role="radio"
                aria-checked={on}
                className={`tm-fm-additem${on ? " is-on" : ""}`}
                disabled={added}
                data-slot={known.slot}
                title={added ? t("fontMaker.addSlot.inSession") : undefined}
                onClick={() => setChosen(known.slot)}
                onDoubleClick={() => void add(known.slot)}
              >
                <i className="tm-fm-radio" aria-hidden="true" />
                {known.slot}
              </button>
            );
          })}
        </div>
        <div className="tm-fm-row tm-fm-between">
          <span className="tm-mm-hint" aria-live="polite" data-add-slot="status">
            {chosen ? t("fontMaker.addSlot.selected", { slot: chosen }) : t("fontMaker.addSlot.none")}
          </span>
          <span className="tm-mm-hint">{t("fontMaker.addSlot.notWritten")}</span>
        </div>
      </div>
    </MenuMakerDialog>
  );
}

// ---- A font that is not installed ---------------------------------------------------------------

/**
 * A font of the opened config is not on this computer. The user chooses what the slot is drawn
 * with instead, or leaves it: the slot then says "not installed" and is not generated.
 */
export function MissingFontDialog({ slot }: { slot: string }) {
  const { t } = useTranslation("tools");
  const studio = useFontMaker();
  const { config, info, missingSlots } = studio;
  const entry = config?.fonts.find((font) => font.slot === slot);
  const [replacement, setReplacement] = useState<FontMakerInstalledFamily | null>(null);
  const [choosing, setChoosing] = useState(false);
  const families = info?.families;

  // Offered first: the font a new session would give the slot.
  useEffect(() => {
    let gone = false;
    setReplacement(null);
    void getFontMakerSlotEntry(slot).then((answer) => {
      if (gone || !families) {
        return;
      }
      const offered = answer.ok ? findFontMakerFamily(families, answer.value.font.family) : undefined;
      setReplacement((current) => current ?? offered ?? families[0] ?? null);
    });
    return () => {
      gone = true;
    };
  }, [slot, families]);

  if (!entry || !info) {
    return null;
  }

  /** The next font to ask about, or the end of the questions. */
  const next = (): void => {
    const after = missingSlots.find(
      (other) => other !== slot && fontMakerSlotOrder(other) > fontMakerSlotOrder(slot),
    );
    if (after) {
      studio.openDialog({ type: "missing", slot: after });
    } else {
      studio.closeDialog();
    }
  };

  const use = (): void => {
    if (!replacement) {
      return;
    }
    // Only the font changes: the weight and the slant stay where the new family has them.
    const style = nearestFontMakerStyle(replacement, entry.font.weight, entry.font.italic);
    const font: FontMakerFontChoice = { family: replacement.name, weight: style.weight, italic: style.italic };
    studio.replaceFont(slot, font);
    next();
  };

  const others = (config?.fonts ?? [])
    .map((font) => font.slot)
    .filter((other) => other !== slot && !missingSlots.includes(other));

  return (
    <>
      <MenuMakerDialog
        name="font-maker-missing"
        title={t("fontMaker.missing.title")}
        subtitle={studio.file?.name}
        onClose={next}
        footer={
          <>
            <button type="button" className="tm-btn tm-btn-ghost" data-missing="later" onClick={next}>
              {t("fontMaker.missing.later")}
            </button>
            <button
              type="button"
              className="tm-btn tm-btn-primary"
              disabled={replacement === null}
              data-missing="use"
              onClick={use}
            >
              {t("fontMaker.missing.use")}
            </button>
          </>
        }
      >
        <div className="tm-mm-form">
          <p className="tm-fm-warn" role="alert">
            <AlertTriangle size={15} strokeWidth={2.2} aria-hidden />
            <span>{t("fontMaker.missing.body", { slot, font: entry.font.family })}</span>
          </p>
          <div className="tm-fm-fld">
            <span className="tm-fm-lab">
              <span>{t("fontMaker.missing.replacement")}</span>
              <span>{t("fontMaker.font.installed")}</span>
            </span>
            <div className="tm-fm-row">
              <button
                type="button"
                className="tm-fm-fontname"
                data-missing="replacement"
                onClick={() => setChoosing(true)}
              >
                <span style={replacement ? { fontFamily: `"${replacement.name}"` } : undefined}>
                  {replacement?.name ?? t("menuMaker.common.loading")}
                </span>
              </button>
              <button type="button" className="tm-btn tm-btn-ghost tm-btn--sm" onClick={() => setChoosing(true)}>
                {t("fontMaker.missing.choose")}
              </button>
            </div>
          </div>
          <p className="tm-mm-hint">
            {t("fontMaker.missing.onlyFont")}
            {others.length > 0 ? ` ${t("fontMaker.missing.others", { slots: others.join(", ") })}` : ""}
          </p>
        </div>
      </MenuMakerDialog>
      {choosing ? (
        <FontPickerDialog
          families={info.families}
          current={replacement?.name ?? ""}
          sample={entry.sampleText}
          overAll
          onChoose={(family) => {
            setReplacement(family);
            setChoosing(false);
          }}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </>
  );
}
