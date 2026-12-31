import { useCallback, useRef, useState } from "react";
import type {
  AppSettingsView,
  PackBackupMode,
  PackBackupModes,
  PackBackupTool,
} from "../domain/settings";
import { saveAppSettings } from "../services/tauriSettings";

type PackBackupModesState = {
  /** The choices to show: the saved ones, and those that are being saved. */
  modes: PackBackupModes;
  change: (tool: PackBackupTool, mode: PackBackupMode) => void;
  /** Resolves once the last choice is in the settings file, and rejects when it could not be. */
  saved: () => Promise<void>;
};

/**
 * The backup choice of each library tool, saved as it is made. A tool reads the choice from the
 * settings file when it runs, so whoever starts one waits for `saved` first.
 */
export function usePackBackupModes(
  stored: PackBackupModes,
  onSaved: (view: AppSettingsView) => void,
  onError: (error: unknown) => void,
): PackBackupModesState {
  const [saving, setSaving] = useState<Partial<PackBackupModes>>({});
  const lastSave = useRef<Promise<void>>(Promise.resolve());

  const change = useCallback(
    (tool: PackBackupTool, mode: PackBackupMode): void => {
      setSaving((current) => ({ ...current, [tool]: mode }));
      const save = lastSave.current
        // The one before it has told its own error.
        .catch(() => undefined)
        .then(() => saveAppSettings({ packBackupModes: { [tool]: mode } }))
        .then(onSaved);
      lastSave.current = save;
      save.catch(onError).finally(() => {
        if (lastSave.current === save) {
          // What is shown from here on is what the file holds, also after an error.
          lastSave.current = Promise.resolve();
          setSaving({});
        }
      });
    },
    [onError, onSaved],
  );

  const saved = useCallback((): Promise<void> => lastSave.current, []);
  return { modes: { ...stored, ...saving }, change, saved };
}
