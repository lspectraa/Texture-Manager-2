import type { TFunction } from "i18next";
import {
  SHOWCASE_ICON_TYPES,
  SHOWCASE_SECTIONS,
  type ShowcaseLabels,
  type ShowcaseSection,
} from "../../../domain/showcase";
import { redactAbsolutePathsInText } from "../../../utils/pathDisplay";

/**
 * The engine's refusals, by their English sentence. The engine has no error codes: a sentence
 * that is listed here is shown in the user's language, and any other one as the engine wrote it.
 * `messages.test.ts` checks that every sentence is still in the engine's source.
 */
export const SHOWCASE_ERROR_KEYS: Readonly<Record<string, string>> = {
  "pack directory does not exist": "packMissing",
  "this folder has too many files. Choose the folder of one texture pack": "tooManyFiles",
  "no pack is open": "noPack",
  "this picture cannot be exported in this size": "sizeMissing",
  "choose a place outside the pack folder": "insidePack",
  "a folder already has this name": "folderInTheWay",
  "the folder to save in does not exist": "saveFolderMissing",
  "operation cancelled": "cancelled",
  "Showcase is only available in the desktop app.": "desktopOnly",
};

export function isShowcaseCancelled(error: string): boolean {
  return SHOWCASE_ERROR_KEYS[error.trim()] === "cancelled";
}

/** An engine refusal in the user's language where the app has a text for it. */
export function showcaseErrorText(t: TFunction, error: string): string {
  const message = error.trim();
  const key = message ? SHOWCASE_ERROR_KEYS[message] : "unknown";
  return key ? t(`tools:showcase.errors.${key}`) : redactAbsolutePathsInText(message);
}

/** The words the engine writes on the picture, in the language of the app. */
export function showcaseLabels(t: TFunction): ShowcaseLabels {
  const sections = Object.fromEntries(
    SHOWCASE_SECTIONS.map((section) => [section, t(`tools:showcase.sections.${section}`)]),
  ) as Record<ShowcaseSection, string>;
  return {
    ...sections,
    iconTypes: SHOWCASE_ICON_TYPES.map((kind) => t(`tools:showcase.iconTypes.${kind}`)),
    watermark: t("tools:showcase.watermark"),
  };
}
