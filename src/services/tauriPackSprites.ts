import { invoke } from "@tauri-apps/api/core";
import type { PackSpriteRef, PackSprites } from "../domain/packSprites";
import { isTauriRuntime } from "./tauriOperations";

/** List the sheets and sprites of an installed pack. Nothing is written. */
export const browsePackSprites = async (packDir: string): Promise<PackSprites> => {
  if (!isTauriRuntime()) {
    throw new Error("Browse pack sprites requires the Tauri runtime.");
  }
  return invoke<PackSprites>("browse_pack_sprites", { packDir });
};

/** Thumbnails as data URLs, in the order asked for. `null` when a sprite cannot be read. */
export const loadPackSpriteThumbs = async (
  packDir: string,
  sprites: PackSpriteRef[],
): Promise<(string | null)[]> => {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<(string | null)[]>("pack_sprite_thumbs", { packDir, sprites });
};

/** Free the sheets the backend keeps decoded for the browser. */
export const closePackBrowser = async (): Promise<void> => {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke<void>("close_pack_browser");
};
