/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from "vitest";
import { defaultIconFxOptions, defaultMassFxEffect } from "../domain/massFx";
import {
  commitIconEditorHistory,
  initialIconEditorHistory,
  loadIconEditorHistory,
  redoIconEditorHistory,
  saveIconEditorHistory,
  setIconEditorIconFx,
  settleIconEditorIconFx,
  undoIconEditorHistory,
  type IconEditorHistoryState,
  type IconEditorIconFx,
  type IconEditorSpriteEdits,
} from "./iconEditorHistory";

const PLIST = "/game/icons/player_01-uhd.plist";

/** The effects with a stroke of `size` pixels. */
const stroke = (size: number, on = true): IconEditorIconFx => {
  const options = defaultIconFxOptions();
  options.style.effects = [{ ...defaultMassFxEffect("stroke"), size } as never];
  return { options, on };
};
const movedTo = (x: number): IconEditorSpriteEdits => ({
  offsetEdits: { "a.png": { x, y: 0 } },
  roleMapExtra: "",
  textureEdits: {},
});
const offsets = ({ past, present }: IconEditorHistoryState): (number | undefined)[] =>
  [...past, present].map(({ offsetEdits }) => offsetEdits["a.png"]?.x);

const start = initialIconEditorHistory(stroke(3, false));

beforeEach(() => window.localStorage.clear());

describe("the effects in the history of an icon", () => {
  it("are one step for each change, and one for all changes of a gesture", () => {
    let history = setIconEditorIconFx(start, stroke(4), "size");
    history = setIconEditorIconFx(history, stroke(5), "size");
    expect(history.past).toHaveLength(1);
    // Another control, and the same one after it was let go, are changes of their own.
    history = setIconEditorIconFx(history, stroke(6), "opacity");
    history = settleIconEditorIconFx(history);
    history = setIconEditorIconFx(history, stroke(7), "opacity");
    history = setIconEditorIconFx(history, stroke(8));
    history = setIconEditorIconFx(history, stroke(9));
    expect(history.past.map(({ iconFx }) => iconFx)).toEqual([
      stroke(3, false),
      stroke(5),
      stroke(6),
      stroke(7),
      stroke(8),
    ]);
  });

  it("keep the list of steps while a gesture goes on, and get another one for a new step", () => {
    // The effects that are drawn meanwhile are told from old ones by this.
    const first = setIconEditorIconFx(start, stroke(4), "size");
    expect(setIconEditorIconFx(first, stroke(5), "size").past).toBe(first.past);
    expect(setIconEditorIconFx(first, stroke(5), "opacity").past).not.toBe(first.past);
    expect(undoIconEditorHistory(first)?.past).not.toBe(first.past);
  });

  it("leave no step when nothing has changed in the end", () => {
    expect(setIconEditorIconFx(start, stroke(3, false))).toBe(start);
    const base = setIconEditorIconFx(start, stroke(3));
    const back = [4, 5, 3].reduce((history, size) => setIconEditorIconFx(history, stroke(size), "size"), base);
    expect(back.past).toHaveLength(2);
    expect(settleIconEditorIconFx(back)).toMatchObject({ past: base.past, present: base.present });
  });

  it("stay on the icon when its sprites are edited, and go back one step at a time", () => {
    let history = commitIconEditorHistory(setIconEditorIconFx(start, stroke(4), "size"), movedTo(1));
    // The edit has ended the gesture.
    history = setIconEditorIconFx(history, stroke(5), "size");
    expect(history.past).toHaveLength(3);
    expect(history.present).toEqual({ ...movedTo(1), iconFx: stroke(5) });

    history = undoIconEditorHistory(history)!;
    expect(history.present).toEqual({ ...movedTo(1), iconFx: stroke(4) });
    history = undoIconEditorHistory(history)!;
    expect(history.present).toMatchObject({ offsetEdits: {}, iconFx: stroke(4) });
    history = redoIconEditorHistory(history)!;
    expect(history.present).toEqual({ ...movedTo(1), iconFx: stroke(4) });
    // A new change takes the place of what was undone.
    expect(setIconEditorIconFx(history, stroke(9)).future).toEqual([]);
  });
});

describe("the history that is kept for the next session", () => {
  it("has the edits of the sprites, no effects, and no step that undoes nothing", () => {
    let history = commitIconEditorHistory(start, movedTo(1));
    history = setIconEditorIconFx(history, stroke(4));
    history = setIconEditorIconFx(history, stroke(5));
    history = commitIconEditorHistory(history, movedTo(2));
    history = setIconEditorIconFx(history, stroke(6));
    saveIconEditorHistory(PLIST, history);
    expect(window.localStorage.getItem(window.localStorage.key(0)!)).not.toContain("stroke");

    const none = stroke(8, false);
    const loaded = loadIconEditorHistory(PLIST, none)!;
    expect(offsets(loaded)).toEqual([undefined, 1, 2]);
    expect([...loaded.past, loaded.present].map(({ iconFx }) => iconFx)).toEqual([none, none, none]);
    expect(loaded.iconFxKey).toBeNull();
  });

  it("has the places in the file for the sprites that have effects there", () => {
    const history = commitIconEditorHistory(start, {
      ...movedTo(1),
      offsetEdits: { "a.png": { x: 1, y: 0 }, "b.png": { x: 1, y: 0 } },
    });
    saveIconEditorHistory(PLIST, history, { "a.png": { x: 0.5, y: -2 } });
    expect(loadIconEditorHistory(PLIST, stroke(3))?.present.offsetEdits).toEqual({
      "a.png": { x: 1.5, y: -2 },
      "b.png": { x: 1, y: 0 },
    });
    // The steps of this session keep their own places.
    expect(offsets(history)).toEqual([undefined, 1]);
  });
});
