import type { TFunction } from "i18next";

/**
 * The engine's refusals, by their English sentence. The engine has no error codes: a sentence
 * that is listed here is shown in the user's language, and any other one as the engine wrote it.
 * `messages.test.ts` checks that every sentence is still in the engine's source.
 */
export const AUDIO_ERROR_KEYS: Readonly<Record<string, string>> = {
  "it is not an MP3, OGG, WAV, FLAC or M4A file": "notSound",
  "there is no sound in it": "noSound",
  "its sound is in a format that cannot be read": "unknownCodec",
  "it is larger than 256 MB": "tooLarge",
  "this sound is longer than 10 minutes. Shorten it first": "tooLong",
  "nothing would be left of the sound": "nothingLeft",
  "the selection is empty": "emptySelection",
  "this folder does not exist": "noFolder",
  "the `Resources` folder of this pack is a link to another folder, so it cannot be used here": "linkedFolder",
  "this is Geometry Dash's own Resources folder. Choose a texture pack instead": "gameFolder",
  "the Audio tool is already writing into a pack": "alreadyWriting",
  "operation cancelled": "cancelled",
};

/** Sentences that name a file first, in backticks. */
export const AUDIO_FILE_ERROR_KEYS: Readonly<Record<string, string>> = {
  " cannot be used: ": "unusable",
  " was changed in the pack since it was listed here. Read the pack again": "changedSince",
  " is a link to another file. Remove it from the pack first": "linkedFile",
};

/** An engine refusal in the user's language where the app has a text for it. */
export function audioErrorText(t: TFunction, error: unknown): string {
  const message = (error instanceof Error ? error.message : String(error)).trim();
  const key = AUDIO_ERROR_KEYS[message];
  if (key) {
    return t(`tools:audio.errors.${key}`);
  }
  const [, file, rest] = /^`([^`]+)`([\s\S]+)$/.exec(message) ?? [];
  const about = Object.keys(AUDIO_FILE_ERROR_KEYS).find((sentence) => rest?.startsWith(sentence));
  return about
    ? t(`tools:audio.errors.${AUDIO_FILE_ERROR_KEYS[about]}`, {
        file,
        reason: audioErrorText(t, rest.slice(about.length)),
      })
    : message;
}
