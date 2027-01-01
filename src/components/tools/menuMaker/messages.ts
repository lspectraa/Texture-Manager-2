import type { TFunction } from "i18next";
import type { MenuMakerNote, MenuMakerNoteCode } from "../../../domain/menuMaker";
import { normalizeBackendErrorMessage } from "../../../utils/invokeErrorMessage";

/**
 * The engine's refusals, by their English sentence. The engine has no error codes: a sentence
 * that is listed here is shown in the user's language, and any other one as the engine wrote it.
 * `messages.test.ts` checks that every sentence is still in the engine's source.
 */
export const MENU_MAKER_ERROR_KEYS: Readonly<Record<string, string>> = {
  "Menu Maker is already generating a pack": "alreadyGenerating",
  "the output folder already has files in it; choose an empty folder or a new one": "outputNotEmpty",
  "files in the output folder were added or changed since its pack was generated, and a new pack would replace them; move them away or choose another folder":
    "outputChanged",
  "a link is in the way of the pack in the output folder, and links are not followed; remove it or choose another folder":
    "outputLinked",
  "the list of files in menu-maker-provenance.json in the output folder is not valid, so the files of the pack cannot be told from yours; choose an empty folder or a new one":
    "outputRecordInvalid",
  "the pack cannot be written into the source, the game, or the app's own folders; choose another folder":
    "outputProtected",
  "the output is not a folder": "outputNotFolder",
  "Nothing would be generated. Choose a template for at least one button shape, or switch a kind of button on.":
    "nothingToGenerate",
  "The source has none of the game's menu sheets at the chosen quality.": "noSheets",
  "the folder with the mod sheets does not exist": "geodeFolderMissing",
  "the folder with the menu's sheets does not exist": "sourceFolderMissing",
  "This file is not a PNG, JPEG, WebP or SVG picture the app can read.": "notAPicture",
  "A picture for a button can be at most 4096 x 4096 pixels.": "pictureTooLarge",
  "This picture is empty.": "pictureEmpty",
  "The library is full. Remove a picture you no longer use before you add another.": "libraryFull",
  "a picture of the library was changed outside the app; add it again": "libraryChanged",
  "This SVG file is too large.": "svgTooLarge",
  "This SVG file has too many elements or is nested too deeply.": "svgTooComplex",
  "This SVG file declares XML entities, which are not read.": "svgEntities",
  "This file is not an SVG picture the app can read.": "notSvg",
  "the style library is full; delete a style first": "stylesFull",
  "there is no saved style with this id": "styleMissing",
  "choose a folder outside the app's own style library": "styleExportInside",
  "there is no Menu Maker project with this id": "projectMissing",
  "a project made by a newer version of the app is saved under this id": "projectNewer",
  "This style needs too much memory. Lower the Distance or Size of its effects, or switch some of them off.":
    "styleTooLarge",
  "Menu Maker is only available in the desktop app.": "desktopOnly",
};

/**
 * Refusals that end with the path of a hidden folder in the output folder, by the sentence in front
 * of it. On the next line can be what went wrong first, which is a refusal of its own.
 */
export const MENU_MAKER_FOLDER_ERROR_KEYS: Readonly<Record<string, string>> = {
  "an earlier run was interrupted, and files of your earlier pack are still in its hidden folder; move them out of it, or delete that folder if you do not need them, then generate again: ":
    "outputRecovery",
  "another run is writing into the output folder, or was interrupted there; wait for it to end, or delete its hidden folder if no run is going on: ":
    "outputBusy",
  "the new pack could not be put in place, and some files of your earlier pack could not be put back; they are in this hidden folder: ":
    "outputNotUndone",
};

/** The sentence the app says when no game install is known. It has a text of its own already. */
const GAME_REQUIRED_SENTENCE =
  "Geometry Dash is not configured. Open Settings and set or detect the install path.";

/** What a run says when every button failed, in front of the first reason. */
const NOTHING_GENERATED_PREFIX = "nothing was generated. ";

/** An engine refusal in the user's language where the app has a text for it. */
export function menuMakerErrorText(t: TFunction, error: string): string {
  const message = error.trim();
  if (!message) {
    return t("tools:menuMaker.errors.unknown");
  }
  if (message === GAME_REQUIRED_SENTENCE) {
    return t("errors:packInstaller.geometryDashRequired");
  }
  const key = MENU_MAKER_ERROR_KEYS[message];
  if (key) {
    return t(`tools:menuMaker.errors.${key}`);
  }
  if (message.startsWith(NOTHING_GENERATED_PREFIX)) {
    return t("tools:menuMaker.errors.nothingGenerated", {
      reason: message.slice(NOTHING_GENERATED_PREFIX.length),
    });
  }
  for (const [sentence, name] of Object.entries(MENU_MAKER_FOLDER_ERROR_KEYS)) {
    if (message.startsWith(sentence)) {
      // A folder can have a line break in its name, the reason behind it has none.
      const rest = message.slice(sentence.length);
      const end = name === "outputNotUndone" ? rest.lastIndexOf("\n") : -1;
      return t(`tools:menuMaker.errors.${name}`, {
        folder: end < 0 ? rest : rest.slice(0, end),
        reason: end < 0 ? "" : menuMakerErrorText(t, normalizeBackendErrorMessage(rest.slice(end + 1))),
      });
    }
  }
  return message;
}

export const MENU_MAKER_NOTE_CODES: readonly MenuMakerNoteCode[] = [
  "unknownSource",
  "trademark",
  "missingAsset",
  "missingSymbol",
  "fontNotInstalled",
  "noFonts",
  "templateUpscaled",
  "templateTooLarge",
  "templatePictureMissing",
  "symbolSetFallback",
  "styleTooLarge",
  "patternMissing",
  "shapeMismatch",
  "notDrawn",
];

/** What kind of thing a note is about, as a short heading in the user's language. */
export function menuMakerNoteTitle(t: TFunction, code: MenuMakerNoteCode): string {
  return t(`tools:menuMaker.notes.${code}.title`);
}

/** What a note of this kind means and what to do about it. */
export function menuMakerNoteHelp(t: TFunction, code: MenuMakerNoteCode): string {
  return t(`tools:menuMaker.notes.${code}.help`);
}

export type MenuMakerNoteGroup = {
  code: MenuMakerNoteCode;
  level: MenuMakerNote["level"];
  /** The buttons the notes are about, each once. */
  sprites: string[];
  /** What the notes are about (a picture of the library, a symbol, a font), each once. */
  subjects: string[];
};

/** The notes of a run by kind, warnings first, in the order the engine lists the kinds. */
export function groupMenuMakerNotes(notes: readonly MenuMakerNote[]): MenuMakerNoteGroup[] {
  const groups = new Map<MenuMakerNoteCode, MenuMakerNoteGroup>();
  for (const note of notes) {
    const group =
      groups.get(note.code) ??
      ({ code: note.code, level: note.level, sprites: [], subjects: [] } satisfies MenuMakerNoteGroup);
    groups.set(note.code, group);
    if (note.level === "warning") {
      group.level = "warning";
    }
    if (!group.sprites.includes(note.sprite)) {
      group.sprites.push(note.sprite);
    }
    if (note.subject && !group.subjects.includes(note.subject)) {
      group.subjects.push(note.subject);
    }
  }
  const order = (code: MenuMakerNoteCode): number => MENU_MAKER_NOTE_CODES.indexOf(code);
  return [...groups.values()].sort(
    (a, b) =>
      Number(b.level === "warning") - Number(a.level === "warning") || order(a.code) - order(b.code),
  );
}
