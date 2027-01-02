import { invoke } from "@tauri-apps/api/core";
import type { PackSpriteRef } from "../domain/packSprites";
import { isTauriRuntime } from "./tauriOperations";

export type ImageEditor = {
  id: string;
  /** Product name, the same in every language. */
  name: string;
};

export type ImageEditors = {
  /** Found on this computer. */
  detected: ImageEditor[];
  /** The app the user picked earlier. */
  custom: ImageEditor | null;
};

/** The app that the system opens PNG files with. */
export const DEFAULT_IMAGE_APP_ID = "default";

const LAST_EDITOR_KEY = "texture-manager:open-in:last-editor:v1";

export const listImageEditors = async (): Promise<ImageEditors> => {
  if (!isTauriRuntime()) {
    return { detected: [], custom: null };
  }
  return invoke<ImageEditors>("list_image_editors");
};

/** Opens the image of a sprite: the whole sheet for a sprite of a sheet. */
export const openPackImage = async (
  packDir: string,
  sprite: PackSpriteRef,
  editor: string,
): Promise<void> => {
  const { sheet, name } = sprite;
  await invoke<void>("open_pack_image", { packDir, sprite: { sheet, name }, editor });
};

/** Lets the user pick an app, which is remembered. `null` when none was picked. */
export const chooseImageEditor = async (title: string): Promise<ImageEditor | null> =>
  invoke<ImageEditor | null>("choose_image_editor", { title });

export const readLastImageEditor = (): string | null => {
  try {
    return window.localStorage.getItem(LAST_EDITOR_KEY);
  } catch {
    return null;
  }
};

export const storeLastImageEditor = (id: string): void => {
  try {
    window.localStorage.setItem(LAST_EDITOR_KEY, id);
  } catch {
    // Without storage the first editor of the list is offered again next time.
  }
};
