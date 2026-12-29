/**
 * Android back stack above the document root.
 *
 * The root entry is Home. `popstate` handlers must not call `pushState`:
 * the browser has already moved to the previous entry. Programmatic closes
 * use `history.back()` / `history.go` and suppress that one `popstate` so
 * App does not treat it as a user Back.
 */

export type MobileHistoryToken = "tool" | "drawer" | "icon-sheet" | "sheet";

type MobileHistoryState = {
  tm?: string;
  id?: number;
};

let depth = 0;
let suppressCount = 0;
let discarding = false;
let replaceToolAfterSuppress = false;
let nextId = 1;
/** The `popstate` already counted, so the shell and an open layer don't both count it. */
let countedPop: Event | null = null;
/** Armed by an effect cleanup so a synchronous Strict Mode remount replaces that entry. */
let pendingStrictId: number | null = null;

export function resetMobileHistoryForTests(): void {
  depth = 0;
  suppressCount = 0;
  discarding = false;
  replaceToolAfterSuppress = false;
  nextId = 1;
  countedPop = null;
  pendingStrictId = null;
}

export function mobileHistoryDepth(): number {
  return depth;
}

export function isDiscardingMobileHistory(): boolean {
  return discarding;
}

function currentState(): MobileHistoryState | null {
  const state = window.history.state as MobileHistoryState | null;
  return state && typeof state === "object" ? state : null;
}

export function pushMobileHistory(token: MobileHistoryToken): number {
  const id = nextId++;
  window.history.pushState({ tm: token, id }, "");
  depth += 1;
  return id;
}

/**
 * Strict Mode runs effect setup, cleanup, setup again before paint.
 * The cleanup arms the entry it just pushed; the remount replaces it
 * instead of pushing a second one. A real close finds the arm still set
 * and pops in a microtask.
 */
export function armStrictHistoryRemount(id: number): void {
  if (currentState()?.id === id) {
    pendingStrictId = id;
  }
}

export function claimStrictHistoryRemount(token: MobileHistoryToken): number | null {
  if (pendingStrictId === null || currentState()?.id !== pendingStrictId) {
    return null;
  }
  pendingStrictId = null;
  const id = nextId++;
  window.history.replaceState({ tm: token, id }, "");
  return id;
}

export function strictHistoryRemountPending(id: number): boolean {
  return pendingStrictId === id;
}

export function clearStrictHistoryRemount(): void {
  pendingStrictId = null;
}

/** Pop only if `id` is still the current entry (a real close, not a Strict Mode remount). */
export function popMobileHistoryIfTop(id: number): void {
  pendingStrictId = null;
  if (currentState()?.id !== id || isDiscardingMobileHistory()) {
    return;
  }
  popMobileHistory();
}

/** Programmatic close of the top layer. Suppresses the resulting popstate. */
export function popMobileHistory(): void {
  if (depth <= 0) {
    return;
  }
  depth -= 1;
  suppressCount += 1;
  window.history.back();
}

/** Home pill and Escape: drop every entry above the document root. */
export function discardMobileHistoryToRoot(): void {
  const steps = depth;
  depth = 0;
  pendingStrictId = null;
  if (steps <= 0) {
    discarding = false;
    return;
  }
  discarding = true;
  suppressCount += 1;
  window.history.go(-steps);
}

/**
 * Tool-to-tool navigation while overlays are open: keep a single `tool`
 * entry and drop the sheets above it.
 */
export function collapseMobileHistoryToTool(): void {
  if (depth <= 0) {
    pushMobileHistory("tool");
    return;
  }
  if (depth === 1) {
    const state = currentState() ?? {};
    window.history.replaceState({ ...state, tm: "tool" }, "");
    return;
  }
  const extra = depth - 1;
  depth = 1;
  discarding = true;
  replaceToolAfterSuppress = true;
  suppressCount += 1;
  window.history.go(-extra);
}

/**
 * User Back landed on the previous entry. Do not push a replacement.
 *
 * Browsers call `popstate` listeners on `window` in the order they were added, even
 * capture ones, so the shell can run before the layer that owns the popped entry.
 */
export function noteMobileHistoryPop(event: PopStateEvent): void {
  if (countedPop === event) {
    return;
  }
  countedPop = event;
  depth = Math.max(0, depth - 1);
}

export function consumeSuppressNextMobilePopState(event: PopStateEvent): boolean {
  if (suppressCount <= 0) {
    return false;
  }
  countedPop = event;
  suppressCount -= 1;
  if (suppressCount === 0) {
    discarding = false;
    if (replaceToolAfterSuppress) {
      replaceToolAfterSuppress = false;
      const state = currentState() ?? {};
      window.history.replaceState({ ...state, tm: "tool" }, "");
    }
  }
  return true;
}

/** @deprecated Use popMobileHistory. Kept so existing call sites can suppress one pop. */
export function markSuppressNextMobilePopState(): void {
  suppressCount += 1;
}
