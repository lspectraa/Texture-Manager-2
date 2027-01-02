import { useCallback, useEffect, useState } from "react";
import {
  chooseImageEditor,
  DEFAULT_IMAGE_APP_ID,
  listImageEditors,
  readLastImageEditor,
  storeLastImageEditor,
  type ImageEditor,
} from "../services/tauriImageEditors";

type ImageEditorsState = {
  /** The editors that were found, then the app the user picked. */
  editors: ImageEditor[];
  /** The one to offer first: the last one used while it is there, or the first that was found. */
  preferredId: string;
  /** Called after an image was opened. */
  used: (id: string) => void;
  /** Asks for another app. `null` when none was picked. */
  choose: (title: string) => Promise<ImageEditor | null>;
};

export function useImageEditors(enabled: boolean): ImageEditorsState {
  const [editors, setEditors] = useState<ImageEditor[]>([]);
  const [lastId, setLastId] = useState(readLastImageEditor);

  const load = useCallback(async (): Promise<void> => {
    try {
      const { detected, custom } = await listImageEditors();
      setEditors(custom ? [...detected, custom] : detected);
    } catch {
      // The system's default app and "Choose another app" are still there.
      setEditors([]);
    }
  }, []);

  useEffect(() => {
    if (enabled) {
      void load();
    }
  }, [enabled, load]);

  const used = useCallback((id: string): void => {
    storeLastImageEditor(id);
    setLastId(id);
  }, []);

  const choose = useCallback(
    async (title: string): Promise<ImageEditor | null> => {
      const editor = await chooseImageEditor(title);
      if (editor) {
        await load();
      }
      return editor;
    },
    [load],
  );

  const known = lastId === DEFAULT_IMAGE_APP_ID || editors.some(({ id }) => id === lastId);
  const preferredId = (known && lastId) || (editors[0]?.id ?? DEFAULT_IMAGE_APP_ID);
  return { editors, preferredId, used, choose };
}
