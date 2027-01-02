import type { TFunction } from "i18next";
import { menuMakerErrorText } from "../menuMaker/messages";

/**
 * The engine's refusals, by their English sentence. The engine has no error codes: a sentence
 * that is listed here is shown in the user's language, and any other one as the engine wrote it.
 * `messages.test.ts` checks that every sentence is still in the engine's source.
 */
export const FONT_MAKER_ERROR_KEYS: Readonly<Record<string, string>> = {
  "Font Maker is already generating fonts": "alreadyGenerating",
  "the output folder already has files in it; choose an empty folder or a new one": "outputNotEmpty",
  "files in the output folder were added or changed since its pack was generated, and a new pack would replace them; move them away or choose another folder":
    "outputChanged",
  "the list of files in font-maker-provenance.json in the output folder is not valid, so the generated fonts cannot be told from your files; choose an empty folder or a new one":
    "outputRecordInvalid",
  "the fonts cannot be written into the game or the app's own folders; choose another folder": "outputProtected",
  "The characters do not fit on one page of 4096 x 4096 pixels, and the game reads one page per font. Make the font smaller, or use fewer or smaller effects.":
    "pageTooLarge",
  "a file of this name is already in the folder": "fileAlreadyThere",
  "the config needs a file name": "configNeedsName",
  "this is not a file": "notAFile",
  "this file is not a Font Maker config": "notAConfig",
  "this file is too large to be a Font Maker config": "configTooLarge",
  "this config was saved by a newer version of the app": "configNewer",
  "the config has no font in it": "configEmpty",
  "the font could not be read": "fontUnreadable",
  "No font is installed on this computer.": "noFonts",
  "this is not a font of the game": "notASlot",
  "operation cancelled": "cancelled",
  "Font Maker is only available in the desktop app.": "desktopOnly",
};

/** The refusal that names the font it is about, by the sentence in front of the name. */
export const FONT_MAKER_NOT_INSTALLED_PREFIX = "this font is not installed on this computer: ";

/** A refusal of a run names the font it is about first: `bigFont: …`. */
const SLOT_PREFIX = /^(bigFont|goldFont|chatFont|gjFont\d{2}): ([\s\S]+)$/;

/** An engine refusal in the user's language where the app has a text for it. */
export function fontMakerErrorText(t: TFunction, error: string): string {
  const message = error.trim();
  if (!message) {
    return t("tools:fontMaker.errors.unknown");
  }
  const key = FONT_MAKER_ERROR_KEYS[message];
  if (key) {
    return t(`tools:fontMaker.errors.${key}`);
  }
  if (message.startsWith(FONT_MAKER_NOT_INSTALLED_PREFIX)) {
    return t("tools:fontMaker.errors.fontNotInstalled", {
      font: message.slice(FONT_MAKER_NOT_INSTALLED_PREFIX.length),
    });
  }
  const about = SLOT_PREFIX.exec(message);
  if (about) {
    return t("tools:fontMaker.errors.aboutSlot", { slot: about[1], reason: fontMakerErrorText(t, about[2]) });
  }
  // The output folder is written as Menu Maker writes its pack's, with the same refusals for a
  // link in the way or a run that was interrupted there.
  return menuMakerErrorText(t, message);
}
