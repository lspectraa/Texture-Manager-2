import { describe, expect, it } from "vitest";
import {
  AUDIO_CATEGORIES,
  AUDIO_SLOTS,
  DEFAULT_AUDIO_LEVELS,
  EMPTY_AUDIO_STATE,
  audibleAudioSlots,
  audioChangeKind,
  audioConflict,
  audioReducer,
  audioSlotOfFileName,
  audioSound,
  audioWork,
  audioWriteRequest,
  changedAudioSlots,
  clampAudioRange,
  formatAudioLevel,
  formatAudioTime,
  zoomAudioRange,
  type AudioAction,
  type AudioPack,
  type AudioReplacement,
  type AudioState,
} from "./audio";

const DIR = "/packs/Demo";

const replacement = (slot: string, name: string, more: Partial<AudioReplacement> = {}): AudioReplacement => ({
  slot,
  name,
  path: `${DIR}/${name}`,
  relative: name,
  bytes: 1000,
  modifiedMs: 5,
  header: { format: name.endsWith("mp3") ? "mp3" : "ogg", rate: 44100, channels: 2, seconds: 1 },
  caseDiffers: false,
  formatDiffers: false,
  ...more,
});

const PACK: AudioPack = {
  packDir: DIR,
  gameFolder: "",
  replacements: [
    replacement("menuLoop", "menuLoop.mp3"),
    replacement("explode_11", "Explode_11.ogg", { caseDiffers: true }),
  ],
  unused: [],
  incomplete: false,
};

const run = (...actions: AudioAction[]): AudioState =>
  actions.reduce(audioReducer, { ...EMPTY_AUDIO_STATE, packDir: DIR, pack: PACK });

const assign = (slot: string, source = "/music/new.wav"): AudioAction => ({ type: "assign", slot, source });
const cut = (slot: string, start = 0): AudioAction => ({
  type: "edit",
  slot,
  edit: { type: "cut", start, end: start + 10 },
});

describe("the sounds of the game", () => {
  it("are listed once each, under the exact name of the game's file", () => {
    expect(AUDIO_SLOTS).toHaveLength(63);
    expect(new Set(AUDIO_SLOTS.map((slot) => slot.id.toLowerCase())).size).toBe(63);
    for (const slot of AUDIO_SLOTS) {
      expect([`${slot.id}.mp3`, `${slot.id}.ogg`]).toContain(slot.file);
      expect(AUDIO_CATEGORIES).toContain(slot.category);
    }
    expect(AUDIO_SLOTS.find((slot) => slot.id === "menuLoop")?.file).toBe("menuLoop.mp3");
    expect(AUDIO_SLOTS.find((slot) => slot.id === "explode_11")?.file).toBe("explode_11.ogg");
  });

  it("are marked where it is not confirmed when they play", () => {
    expect(AUDIO_SLOTS.filter((slot) => !slot.useConfirmed).map((slot) => slot.id)).toEqual([
      "shop3",
      "shop4",
      "shop5",
      "secretLoop04",
      "dangerLoop",
      "tower01",
    ]);
  });

  it("are found by the name of a file, in any case and format", () => {
    expect(audioSlotOfFileName("MENULOOP.wav")?.id).toBe("menuLoop");
    expect(audioSlotOfFileName("explode_11.m4a")?.id).toBe("explode_11");
    expect(audioSlotOfFileName("explode_11")?.id).toBe("explode_11");
    expect(audioSlotOfFileName("my menuLoop.mp3")).toBeUndefined();
    expect(audioSlotOfFileName(".mp3")).toBeUndefined();
  });
});

describe("the changes of a sound", () => {
  it("normalizes a file that is added, with the levels for all sounds", () => {
    const levels = { targetLufs: -18, peakLimit: -2 };
    const state = run({ type: "levels", levels }, assign("shop"));
    expect(audioSound(state, "shop")).toEqual({
      source: "/music/new.wav",
      recipe: { edits: [], normalize: { ...levels, enabled: true } },
    });
    expect(audioChangeKind(state, "shop")).toBe("added");
    expect(audioChangeKind(run(assign("menuLoop")), "menuLoop")).toBe("replaced");
  });

  it("leaves a sound of the pack as it is until something is done to it", () => {
    const sound = audioSound(run(), "menuLoop");
    expect(sound?.source).toBe(`${DIR}/menuLoop.mp3`);
    expect(sound?.recipe.normalize.enabled).toBe(false);
    expect(changedAudioSlots(run())).toEqual([]);
    const state = run(cut("menuLoop"));
    expect(audioChangeKind(state, "menuLoop")).toBe("changed");
    expect(audioSound(state, "menuLoop")?.recipe.edits).toEqual([{ type: "cut", start: 0, end: 10 }]);
  });

  it("is none when nothing is left of it", () => {
    const on = { ...DEFAULT_AUDIO_LEVELS, enabled: true };
    const state = run(
      { type: "normalize", slot: "menuLoop", normalize: on },
      { type: "normalize", slot: "menuLoop", normalize: { ...on, enabled: false } },
    );
    expect(changedAudioSlots(state)).toEqual([]);
    // There is nothing in the pack to remove, and nothing to edit.
    expect(run({ type: "remove", slot: "shop" }, cut("shop"))).toEqual(run());
  });

  it("writes a file again that has a wrong name or format, and not one that is right", () => {
    const state = run({ type: "repair", slot: "explode_11" }, { type: "repair", slot: "menuLoop" });
    expect(changedAudioSlots(state).map((slot) => slot.id)).toEqual(["explode_11"]);
    expect(audioSound(state, "explode_11")?.recipe).toEqual({
      edits: [],
      normalize: { ...DEFAULT_AUDIO_LEVELS, enabled: false },
    });
  });

  it("goes back and forward step by step, each sound on its own", () => {
    const undo: AudioAction = { type: "undo", slot: "menuLoop" };
    const redo: AudioAction = { type: "redo", slot: "menuLoop" };
    const edited = run(assign("menuLoop"), cut("menuLoop", 0), cut("menuLoop", 50), assign("shop"));
    const back = [undo, undo].reduce(audioReducer, edited);
    expect(audioSound(back, "menuLoop")).toEqual(audioSound(run(assign("menuLoop")), "menuLoop"));
    expect(audioSound(back, "shop")).not.toBeNull();
    expect([redo, redo, redo].reduce(audioReducer, back).work.menuLoop.present).toEqual(edited.work.menuLoop.present);
    const start = [undo, undo, undo, undo].reduce(audioReducer, edited);
    expect(audioWork(start, "menuLoop").present).toBeNull();
    // A new change after an undo drops what was undone.
    expect(audioWork([undo, cut("menuLoop", 90)].reduce(audioReducer, edited), "menuLoop").future).toEqual([]);
  });

  it("takes a slider that is dragged as one step", () => {
    const drag = (targetLufs: number, key = "target"): AudioAction => ({
      type: "normalize",
      slot: "shop",
      normalize: { ...DEFAULT_AUDIO_LEVELS, targetLufs, enabled: true },
      key,
    });
    const state = run(assign("shop"), drag(-15), drag(-16), drag(-17), drag(-17.5, "limit"));
    expect(audioWork(state, "shop").past).toHaveLength(3);
    const undone = audioReducer(audioReducer(state, { type: "undo", slot: "shop" }), { type: "undo", slot: "shop" });
    expect(audioSound(undone, "shop")?.recipe.normalize.targetLufs).toBe(-14);
  });

  it("takes no step for the levels it has already, and keeps what was undone", () => {
    const normalize = (targetLufs: number): AudioAction => ({
      type: "normalize",
      slot: "shop",
      // In another order than in the recipe.
      normalize: { enabled: true, peakLimit: DEFAULT_AUDIO_LEVELS.peakLimit, targetLufs },
    });
    const state = run(assign("shop"), normalize(-16));
    expect(audioReducer(state, normalize(-16))).toBe(state);
    expect(audioWork(audioReducer(state, normalize(-18)), "shop").past).toHaveLength(3);

    const undone = audioReducer(state, { type: "undo", slot: "shop" });
    expect(audioReducer(undone, normalize(-14))).toBe(undone);
    expect(audioWork(undone, "shop").future).toHaveLength(1);
  });

  it("can be reverted, which can be undone", () => {
    const state = run(assign("shop"), cut("menuLoop"), { type: "remove", slot: "explode_11" }, { type: "revertAll" });
    expect(changedAudioSlots(state)).toEqual([]);
    const undone = audioReducer(state, { type: "undo", slot: "explode_11" });
    expect(audioChangeKind(undone, "explode_11")).toBe("removed");
    expect(audioSound(undone, "explode_11")).toBeNull();
  });
});

describe("the batch", () => {
  it("brings every sound to the same levels and keeps its edits", () => {
    const levels = { targetLufs: -12, peakLimit: -0.5 };
    const before = run(assign("shop"), cut("shop"), { type: "levels", levels });
    const slots = audibleAudioSlots(before).map((slot) => slot.id);
    expect(slots).toEqual(["menuLoop", "shop", "explode_11"]);
    const state = audioReducer(before, { type: "normalizeMany", slots, enabled: true });
    for (const slot of slots) {
      expect(audioSound(state, slot)?.recipe.normalize).toEqual({ ...levels, enabled: true });
    }
    expect(audioSound(state, "shop")?.recipe.edits).toHaveLength(1);
    // Once more changes nothing, so no sound gets a step to undo.
    expect(audioReducer(state, { type: "normalizeMany", slots, enabled: true })).toBe(state);
    const off = audioReducer(state, { type: "normalizeMany", slots, enabled: false });
    // The sound of the pack is as it was. The one with the wrong name would still be renamed.
    expect(changedAudioSlots(off).map((slot) => slot.id)).toEqual(["shop", "explode_11"]);
  });
});

describe("writing", () => {
  it("sends each change with the file it was made for", () => {
    const state = run(assign("shop"), { type: "remove", slot: "explode_11" }, cut("menuLoop"));
    expect(audioWriteRequest(state)).toEqual({
      packDir: DIR,
      changes: [
        {
          slot: "menuLoop",
          seen: { name: "menuLoop.mp3", bytes: 1000, modifiedMs: 5 },
          action: {
            type: "replace",
            source: `${DIR}/menuLoop.mp3`,
            recipe: {
              edits: [{ type: "cut", start: 0, end: 10 }],
              normalize: { ...DEFAULT_AUDIO_LEVELS, enabled: false },
            },
          },
        },
        {
          slot: "shop",
          seen: null,
          action: {
            type: "replace",
            source: "/music/new.wav",
            recipe: { edits: [], normalize: { ...DEFAULT_AUDIO_LEVELS, enabled: true } },
          },
        },
        {
          slot: "explode_11",
          seen: { name: "Explode_11.ogg", bytes: 1000, modifiedMs: 5 },
          action: { type: "remove" },
        },
      ],
    });
  });

  describe("when the pack is read again and has another file", () => {
    const menuLoop = (modifiedMs: number): AudioReplacement => replacement("menuLoop", "menuLoop.mp3", { modifiedMs });
    /** Another program saved the sound: the pack is read again with this time on the file. */
    const readAgain = (...replacements: AudioReplacement[]): AudioAction => ({
      type: "scanned",
      pack: { ...PACK, replacements },
    });
    const undo: AudioAction = { type: "undo", slot: "menuLoop" };
    const seenTime = (state: AudioState): number | undefined =>
      audioWriteRequest(state).changes.find((change) => change.slot === "menuLoop")?.seen?.modifiedMs;

    it("sends the file the change was made for, so that the engine stops", () => {
      const edited = run(cut("menuLoop"), readAgain(menuLoop(6)));
      expect(seenTime(edited)).toBe(5);
      expect(audioConflict(edited, "menuLoop")).toBe(true);
      // More work on the same change does not make it one for the new file.
      const more = [cut("menuLoop", 50), assign("menuLoop"), { type: "remove", slot: "menuLoop" } as const];
      for (const action of more) {
        expect(seenTime(audioReducer(edited, action)), action.type).toBe(5);
      }
      expect(seenTime(audioReducer(edited, { type: "normalizeMany", slots: ["menuLoop"], enabled: true }))).toBe(5);
      // The same file again is no conflict.
      expect(audioConflict(run(cut("menuLoop"), readAgain(menuLoop(5))), "menuLoop")).toBe(false);
    });

    it("notices a file that appeared or went away", () => {
      const appeared = run(assign("shop"), readAgain(replacement("shop", "shop.mp3")));
      expect(audioConflict(appeared, "shop")).toBe(true);
      expect(audioWriteRequest(appeared).changes).toMatchObject([{ slot: "shop", seen: null }]);
      const gone = run({ type: "remove", slot: "menuLoop" }, readAgain());
      expect(audioConflict(gone, "menuLoop")).toBe(true);
      expect(seenTime(gone)).toBe(5);
      expect(audioConflict(run(assign("menuLoop")), "shop")).toBe(false);
    });

    it("takes the new file for a change that is started after the old one was dropped or undone", () => {
      const edited = run(cut("menuLoop"));
      const ways: AudioAction[] = [undo, { type: "revert", slot: "menuLoop" }, { type: "revertAll" }];
      for (const way of ways) {
        for (const order of [[way, readAgain(menuLoop(6))], [readAgain(menuLoop(6)), way]]) {
          const clean = order.reduce(audioReducer, edited);
          expect(audioConflict(clean, "menuLoop"), way.type).toBe(false);
          const fresh = audioReducer(clean, cut("menuLoop", 50));
          expect(seenTime(fresh), way.type).toBe(6);
          expect(audioConflict(fresh, "menuLoop"), way.type).toBe(false);
        }
      }
    });

    it("brings an old change back with the file it was made for", () => {
      const back = run(cut("menuLoop"), undo, readAgain(menuLoop(6)), { type: "redo", slot: "menuLoop" });
      expect(seenTime(back)).toBe(5);
      expect(audioConflict(back, "menuLoop")).toBe(true);
      const dropped = audioReducer(back, { type: "revert", slot: "menuLoop" });
      expect(audioConflict(audioReducer(dropped, undo), "menuLoop")).toBe(true);
    });
  });

  it("starts anew once the changes are in the pack, and when another pack is opened", () => {
    const after = { ...PACK, replacements: [...PACK.replacements, replacement("shop", "shop.mp3")] };
    const written = run(assign("shop"), { type: "written", pack: after });
    expect(written.work).toEqual({});
    expect(audioSound(written, "shop")?.source).toBe(`${DIR}/shop.mp3`);
    const other = run(assign("shop"), { type: "folder", packDir: "/packs/Other" });
    expect(other).toMatchObject({ packDir: "/packs/Other", pack: null, work: {} });
    const same = run(assign("shop"));
    expect(audioReducer(same, { type: "folder", packDir: DIR })).toBe(same);
    // Reading the pack again keeps what is not written.
    expect(changedAudioSlots(run(assign("shop"), { type: "scanned", pack: PACK }))).toHaveLength(1);
  });
});

describe("the view of the waveform", () => {
  it("stays inside the sound", () => {
    expect(clampAudioRange({ start: -50, end: 450 }, 1000)).toEqual({ start: 0, end: 500 });
    expect(clampAudioRange({ start: 800, end: 1300 }, 1000)).toEqual({ start: 500, end: 1000 });
    expect(clampAudioRange({ start: 0, end: 5000 }, 1000)).toEqual({ start: 0, end: 1000 });
    expect(clampAudioRange({ start: 10, end: 11 }, 30)).toEqual({ start: 0, end: 30 });
  });

  it("keeps the sample under the pointer where it is", () => {
    const view = zoomAudioRange({ start: 0, end: 10_000 }, 0.5, 2500, 10_000);
    expect(view).toEqual({ start: 1250, end: 6250 });
    expect((2500 - view.start) / (view.end - view.start)).toBeCloseTo(0.25);
    expect(zoomAudioRange(view, 100, 2500, 10_000)).toEqual({ start: 0, end: 10_000 });
    // Not closer than single samples can be told apart.
    const closest = zoomAudioRange(view, 1e-9, 2500, 10_000);
    expect(closest.end - closest.start).toBe(64);
  });
});

describe("numbers as text", () => {
  it("writes times and levels", () => {
    expect([0, 0.2504, 0.9999, 1, 59.999, 62.5, 600].map(formatAudioTime)).toEqual([
      "0.000 s",
      "0.250 s",
      "1.000 s",
      "0:01.00",
      "1:00.00",
      "1:02.50",
      "10:00.00",
    ]);
    expect([-14, -0.04, 0, 3.25].map(formatAudioLevel)).toEqual(["−14.0", "0.0", "0.0", "3.3"]);
  });
});
