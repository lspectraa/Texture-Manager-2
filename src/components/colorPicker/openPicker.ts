import { useCallback, useState, useSyncExternalStore } from "react";

/** Identifies one colour field for as long as it is mounted. */
type PickerToken = Readonly<Record<string, never>>;

const listeners = new Set<() => void>();
let openToken: PickerToken | null = null;

function setOpenToken(token: PickerToken | null): void {
  if (openToken === token) {
    return;
  }
  openToken = token;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Whether this field's colour picker is open. The app has one open picker at most: opening
 * another closes it. A field that is taken off the page comes back closed.
 */
export function useOpenColorPicker(): [open: boolean, setOpen: (open: boolean) => void] {
  const [token] = useState<PickerToken>(() => ({}));
  const open = useSyncExternalStore(subscribe, () => openToken === token);
  const setOpen = useCallback(
    (next: boolean): void => {
      if (next) {
        setOpenToken(token);
      } else if (openToken === token) {
        setOpenToken(null);
      }
    },
    [token],
  );
  return [open, setOpen];
}
