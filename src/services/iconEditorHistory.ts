import type { MassFxOptions } from "../domain/massFx";
import type { IconEditorPoint, IconEditorSize } from "./tauriIconEditor";

export type IconEditorSerializedTextureEdit = {
  pngDataUrl: string;
  spriteSize: IconEditorSize;
  spriteSourceSize: IconEditorSize;
  spriteOffset: IconEditorPoint;
  textureRotated: boolean;
  isNewFrame: boolean;
};

/** What was changed on the sprites themselves. */
export type IconEditorSpriteEdits = {
  offsetEdits: Record<string, IconEditorPoint>;
  roleMapExtra: string;
  textureEdits: Record<string, IconEditorSerializedTextureEdit>;
};

/**
 * The Icon FX style of the icon, and whether the icon has it. The pictures with the effects are
 * never part of an edit: they are drawn from the sprites below them, so effects cannot pile up.
 */
export type IconEditorIconFx = { options: MassFxOptions; on: boolean };

export type IconEditorEditSnapshot = IconEditorSpriteEdits & { iconFx: IconEditorIconFx };

export type IconEditorHistoryState = {
  past: IconEditorEditSnapshot[];
  present: IconEditorEditSnapshot;
  future: IconEditorEditSnapshot[];
  /** What the last change of the effects was to, so that dragging one slider is one step. */
  iconFxKey: string | null;
};

const STORAGE_KEY_PREFIX = "texture-manager:icon-editor-history:";
export const ICON_EDITOR_HISTORY_LIMIT = 100;
/** Cap persisted undo depth (in-memory can be larger). */
export const ICON_EDITOR_PERSISTED_HISTORY_LIMIT = 20;

/** The history of an icon nothing has been done to yet. */
export const initialIconEditorHistory = (
  iconFx: IconEditorIconFx,
  edits: Partial<IconEditorSpriteEdits> = {},
): IconEditorHistoryState => ({
  past: [],
  present: { offsetEdits: {}, roleMapExtra: "", textureEdits: {}, ...edits, iconFx },
  future: [],
  iconFxKey: null,
});

const cloneSerializedTextureEdit = (
  edit: IconEditorSerializedTextureEdit,
): IconEditorSerializedTextureEdit => ({
  pngDataUrl: edit.pngDataUrl,
  spriteSize: { ...edit.spriteSize },
  spriteSourceSize: { ...edit.spriteSourceSize },
  spriteOffset: { ...edit.spriteOffset },
  textureRotated: edit.textureRotated,
  isNewFrame: edit.isNewFrame,
});

export const cloneIconEditorSpriteEdits = (
  snapshot: IconEditorSpriteEdits,
): IconEditorSpriteEdits => ({
  roleMapExtra: snapshot.roleMapExtra,
  offsetEdits: Object.fromEntries(
    Object.entries(snapshot.offsetEdits).map(([name, point]) => [name, { ...point }]),
  ),
  textureEdits: Object.fromEntries(
    Object.entries(snapshot.textureEdits ?? {}).map(([name, edit]) => [
      name,
      cloneSerializedTextureEdit(edit),
    ]),
  ),
});

/** `iconFx` is never changed in place, so every step can hold the same one. */
const cloneIconEditorEditSnapshot = (snapshot: IconEditorEditSnapshot): IconEditorEditSnapshot => ({
  ...cloneIconEditorSpriteEdits(snapshot),
  iconFx: snapshot.iconFx,
});

/**
 * Persist offsets / role map only — strip PNG data URLs to avoid localStorage quota pressure.
 * The effects are drawn from pictures that are not kept either, so they go the same way.
 */
const snapshotForPersistence = (
  snapshot: IconEditorSpriteEdits,
  offsetShift: Record<string, IconEditorPoint>,
): IconEditorSpriteEdits => ({
  roleMapExtra: snapshot.roleMapExtra,
  offsetEdits: Object.fromEntries(
    Object.entries(snapshot.offsetEdits).map(([name, { x, y }]) => {
      const shift = offsetShift[name] ?? { x: 0, y: 0 };
      return [name, { x: x + shift.x, y: y + shift.y }];
    }),
  ),
  textureEdits: {},
});

const serializedTextureEditsEqual = (
  left: Record<string, IconEditorSerializedTextureEdit>,
  right: Record<string, IconEditorSerializedTextureEdit>,
): boolean => {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    const leftEdit = left[key];
    const rightEdit = right[key];
    if (!rightEdit) {
      return false;
    }
    if (
      leftEdit.pngDataUrl !== rightEdit.pngDataUrl ||
      leftEdit.spriteSize.width !== rightEdit.spriteSize.width ||
      leftEdit.spriteSize.height !== rightEdit.spriteSize.height ||
      leftEdit.spriteSourceSize.width !== rightEdit.spriteSourceSize.width ||
      leftEdit.spriteSourceSize.height !== rightEdit.spriteSourceSize.height ||
      leftEdit.spriteOffset.x !== rightEdit.spriteOffset.x ||
      leftEdit.spriteOffset.y !== rightEdit.spriteOffset.y ||
      leftEdit.textureRotated !== rightEdit.textureRotated ||
      leftEdit.isNewFrame !== rightEdit.isNewFrame
    ) {
      return false;
    }
  }
  return true;
};

/** Whether the sprites are the same in both. The effects on them do not count. */
export const iconEditorSpriteEditsEqual = (
  left: IconEditorSpriteEdits,
  right: IconEditorSpriteEdits,
): boolean => {
  if (left.roleMapExtra !== right.roleMapExtra) {
    return false;
  }
  const leftKeys = Object.keys(left.offsetEdits);
  const rightKeys = Object.keys(right.offsetEdits);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    const leftPoint = left.offsetEdits[key];
    const rightPoint = right.offsetEdits[key];
    if (!rightPoint || leftPoint.x !== rightPoint.x || leftPoint.y !== rightPoint.y) {
      return false;
    }
  }
  return serializedTextureEditsEqual(left.textureEdits ?? {}, right.textureEdits ?? {});
};

export const iconEditorIconFxEqual = (left: IconEditorIconFx, right: IconEditorIconFx): boolean =>
  left.on === right.on &&
  (left.options === right.options ||
    JSON.stringify(left.options) === JSON.stringify(right.options));

const historyStorageKey = (plistPath: string): string =>
  `${STORAGE_KEY_PREFIX}${plistPath.trim().toLowerCase()}`;

/** The steps of an earlier session. They all get `iconFx`, because the effects are not kept. */
export const loadIconEditorHistory = (
  plistPath: string,
  iconFx: IconEditorIconFx,
): IconEditorHistoryState | null => {
  if (typeof window === "undefined" || !plistPath.trim()) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(historyStorageKey(plistPath));
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as IconEditorHistoryState;
    if (!parsed || typeof parsed !== "object" || !parsed.present) {
      return null;
    }
    const restored = (entry: IconEditorSpriteEdits): IconEditorEditSnapshot => ({
      ...cloneIconEditorSpriteEdits(entry),
      iconFx,
    });
    return {
      past: Array.isArray(parsed.past) ? parsed.past.map(restored) : [],
      present: restored(parsed.present),
      future: Array.isArray(parsed.future) ? parsed.future.map(restored) : [],
      iconFxKey: null,
    };
  } catch {
    return null;
  }
};

/**
 * `offsetShift` is what to add to the offset of a sprite that has effects in the file: the editor
 * goes on from the sprite without them, and another session starts from the file.
 */
export const saveIconEditorHistory = (
  plistPath: string,
  history: IconEditorHistoryState,
  offsetShift: Record<string, IconEditorPoint> = {},
): void => {
  if (typeof window === "undefined" || !plistPath.trim()) {
    return;
  }
  try {
    // A step that only changed what is not kept would be one that undoes nothing.
    const steps = [...history.past, history.present]
      .map((entry) => snapshotForPersistence(entry, offsetShift))
      .filter((entry, index, all) => index === 0 || !iconEditorSpriteEditsEqual(all[index - 1], entry));
    window.localStorage.setItem(
      historyStorageKey(plistPath),
      JSON.stringify({
        past: steps.slice(0, -1).slice(-ICON_EDITOR_PERSISTED_HISTORY_LIMIT),
        present: steps[steps.length - 1],
        // Do not persist redo stack — texture blobs were stripped anyway.
        future: [],
      }),
    );
  } catch {
    // Ignore quota or serialization failures; in-memory undo still works.
  }
};

export const clearIconEditorHistory = (plistPath: string): void => {
  if (typeof window === "undefined" || !plistPath.trim()) {
    return;
  }
  try {
    window.localStorage.removeItem(historyStorageKey(plistPath));
  } catch {
    // ignore
  }
};

const pushStep = (
  history: IconEditorHistoryState,
  present: IconEditorEditSnapshot,
  iconFxKey: string | null,
): IconEditorHistoryState => ({
  past: [...history.past, history.present].slice(-ICON_EDITOR_HISTORY_LIMIT),
  present,
  future: [],
  iconFxKey,
});

/** One edit of the sprites. The effects stay as they are, and are drawn on what the edit gives. */
export const commitIconEditorHistory = (
  history: IconEditorHistoryState,
  edits: IconEditorSpriteEdits,
): IconEditorHistoryState =>
  iconEditorSpriteEditsEqual(history.present, edits)
    ? history
    : pushStep(
        history,
        { ...cloneIconEditorSpriteEdits(edits), iconFx: history.present.iconFx },
        null,
      );

/**
 * One change of the effects. With the `key` of the change before it, it is more of that change:
 * a slider that is dragged stays one step until `settleIconEditorIconFx`.
 */
export const setIconEditorIconFx = (
  history: IconEditorHistoryState,
  iconFx: IconEditorIconFx,
  key: string | null = null,
): IconEditorHistoryState => {
  if (iconEditorIconFxEqual(history.present.iconFx, iconFx)) {
    return history;
  }
  const present = { ...history.present, iconFx };
  return key !== null && key === history.iconFxKey
    ? { ...history, present, future: [] }
    : pushStep(history, present, key);
};

/** The change of the effects is over. One that ended where it started leaves no step. */
export const settleIconEditorIconFx = (
  history: IconEditorHistoryState,
): IconEditorHistoryState => {
  if (history.iconFxKey === null) {
    return history;
  }
  const before = history.past[history.past.length - 1];
  return iconEditorIconFxEqual(before.iconFx, history.present.iconFx)
    ? { ...history, past: history.past.slice(0, -1), present: before, iconFxKey: null }
    : { ...history, iconFxKey: null };
};

export const undoIconEditorHistory = (
  history: IconEditorHistoryState,
): IconEditorHistoryState | null => {
  if (history.past.length === 0) {
    return null;
  }
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: cloneIconEditorEditSnapshot(previous),
    future: [cloneIconEditorEditSnapshot(history.present), ...history.future],
    iconFxKey: null,
  };
};

export const redoIconEditorHistory = (
  history: IconEditorHistoryState,
): IconEditorHistoryState | null => {
  if (history.future.length === 0) {
    return null;
  }
  const [next, ...remainingFuture] = history.future;
  return {
    past: [...history.past, cloneIconEditorEditSnapshot(history.present)],
    present: cloneIconEditorEditSnapshot(next),
    future: remainingFuture.map((entry) => cloneIconEditorEditSnapshot(entry)),
    iconFxKey: null,
  };
};
