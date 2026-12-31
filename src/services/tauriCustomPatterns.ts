import { invoke } from "@tauri-apps/api/core";
import { invokeErrorMessage } from "../utils/invokeErrorMessage";
import { isTauriRuntime } from "./tauriOperations";

/** A pattern the user added for Mass FX and Icon FX. The app keeps the picture itself. */
export type CustomPattern = {
  /** Made from the picture: the same picture added again has the same id. */
  id: string;
  /** The name of the file it was added from. Empty when that is not known. */
  name: string;
  width: number;
  height: number;
  /** A small copy of the picture, as a PNG data URL. */
  thumb: string;
};

const errorOf = (err: unknown): { error: string } => ({
  error: invokeErrorMessage(err, String(err)),
});

/** Every pattern the user added, oldest first. `null` outside the app, which keeps them. */
export const listCustomPatterns = async (): Promise<
  { patterns: CustomPattern[] } | { error: string } | null
> => {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    return { patterns: await invoke<CustomPattern[]>("custom_patterns_list_cmd") };
  } catch (err) {
    return errorOf(err);
  }
};

/** Adds the picture at `sourcePath`. One that was added before is answered with what it is. */
export const addCustomPattern = async (
  sourcePath: string,
): Promise<{ pattern: CustomPattern } | { error: string }> => {
  try {
    return { pattern: await invoke<CustomPattern>("custom_pattern_add_cmd", { sourcePath }) };
  } catch (err) {
    return errorOf(err);
  }
};

export const removeCustomPattern = async (id: string): Promise<{ error: string } | null> => {
  try {
    await invoke<void>("custom_pattern_remove_cmd", { id });
    return null;
  } catch (err) {
    return errorOf(err);
  }
};
