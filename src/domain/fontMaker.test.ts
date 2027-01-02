import { describe, expect, it } from "vitest";
import {
  EMPTY_FONT_MAKER_HISTORY,
  FONT_MAKER_HISTORY_LIMIT,
  FONT_MAKER_MAIN_SLOTS,
  addFontMakerEntry,
  applyFontMakerPreset,
  countFontMakerEffects,
  findFontMakerFamily,
  fontMakerConfigStem,
  fontMakerEntry,
  fontMakerFileNameProblem,
  fontMakerFileNames,
  fontMakerHasUnsavedChanges,
  fontMakerHistoryReducer,
  fontMakerMissingSlots,
  fontMakerPlannedFiles,
  fontMakerSaveState,
  fontMakerShownScale,
  fontMakerSizeAt,
  fontMakerSlotOrder,
  fontMakerStyles,
  fontMakerUnsavedSlots,
  isFontMakerLevelSlot,
  joinFontMakerPath,
  nearestFontMakerStyle,
  removeFontMakerEntry,
  shortFontMakerFolder,
  updateFontMakerEntry,
  type FontMakerConfig,
  type FontMakerEntry,
  type FontMakerHistory,
  type FontMakerHistoryAction,
  type FontMakerInstalledFamily,
  type FontMakerPreset,
} from "./fontMaker";
import { MASS_FX_STYLE_DEFAULTS, defaultMassFxEffect } from "./massFx";

const entry = (slot: string, family = "Lilita One"): FontMakerEntry => ({
  slot,
  font: { family, weight: 400, italic: false },
  size: 128,
  color: [255, 255, 255],
  preset: "big",
  style: structuredClone(MASS_FX_STYLE_DEFAULTS),
  sampleText: "LEVEL COMPLETE",
  letterSpacing: 0,
  lineHeight: 101.6,
  baselineShift: 0,
  extraCharacters: "",
});

const session = (slots: readonly string[] = FONT_MAKER_MAIN_SLOTS): FontMakerConfig => ({
  format: "tm2-font-maker",
  schema: 1,
  id: "session-1",
  fonts: slots.map((slot) => entry(slot)),
});

const FAMILIES: FontMakerInstalledFamily[] = [
  {
    name: "Lilita One",
    styles: [{ weight: 400, italic: false }],
    monospaced: false,
    file: "/fonts/LilitaOne.ttf",
  },
  {
    name: "Fredoka ",
    styles: [
      { weight: 700, italic: false },
      { weight: 300, italic: false },
      { weight: 700, italic: true },
      { weight: 700, italic: false },
    ],
    monospaced: false,
    file: "/fonts/Fredoka.ttf",
  },
];

describe("the files of a font", () => {
  it("names them as the game looks for them at each quality", () => {
    expect(fontMakerFileNames("bigFont", "sd")).toEqual({ fnt: "bigFont.fnt", png: "bigFont.png" });
    expect(fontMakerFileNames("bigFont", "hd")).toEqual({ fnt: "bigFont-hd.fnt", png: "bigFont-hd.png" });
    expect(fontMakerFileNames("gjFont07", "uhd")).toEqual({ fnt: "gjFont07-uhd.fnt", png: "gjFont07-uhd.png" });
  });

  it("plans eighteen files for a new session and no level font", () => {
    const planned = fontMakerPlannedFiles(FONT_MAKER_MAIN_SLOTS);
    const names = planned.flatMap((file) => [file.fnt, file.png]);
    expect(names).toHaveLength(18);
    expect(new Set(names).size).toBe(18);
    expect(names.some((name) => name.startsWith("gjFont"))).toBe(false);
    expect(planned.map((file) => `${file.slot}:${file.quality}`).slice(0, 4)).toEqual([
      "bigFont:sd",
      "bigFont:hd",
      "bigFont:uhd",
      "goldFont:sd",
    ]);
    // A level font the user added is six files more.
    expect(fontMakerPlannedFiles([...FONT_MAKER_MAIN_SLOTS, "gjFont05"])).toHaveLength(12);
  });

  it("gives HD half and SD a quarter of the size at UHD, never nothing", () => {
    expect(["sd", "hd", "uhd"].map((quality) => fontMakerSizeAt(128, quality as "sd"))).toEqual([32, 64, 128]);
    expect(fontMakerSizeAt(56, "sd")).toBe(14);
    expect(fontMakerSizeAt(1, "sd")).toBe(1);
    expect([fontMakerShownScale("sd"), fontMakerShownScale("hd"), fontMakerShownScale("uhd")]).toEqual([4, 2, 1]);
  });

  it("orders the slots as the game does: the three main fonts, then the level fonts by number", () => {
    const slots = ["gjFont12", "chatFont", "gjFont02", "bigFont", "goldFont"];
    expect([...slots].sort((a, b) => fontMakerSlotOrder(a) - fontMakerSlotOrder(b))).toEqual([
      "bigFont",
      "goldFont",
      "chatFont",
      "gjFont02",
      "gjFont12",
    ]);
    expect(isFontMakerLevelSlot("gjFont59")).toBe(true);
    expect(isFontMakerLevelSlot("bigFont")).toBe(false);
    expect(isFontMakerLevelSlot("gjFont5")).toBe(false);
  });
});

describe("the fonts of the computer", () => {
  it("finds a family whatever its case and the spaces around its name", () => {
    expect(findFontMakerFamily(FAMILIES, "lilita one")?.name).toBe("Lilita One");
    expect(findFontMakerFamily(FAMILIES, "Fredoka")?.name).toBe("Fredoka ");
    expect(findFontMakerFamily(FAMILIES, "Pusab")).toBeUndefined();
  });

  it("says which fonts of a session are not installed", () => {
    const config = session();
    config.fonts[1].font.family = "Pusab";
    expect(fontMakerMissingSlots(config, FAMILIES)).toEqual(["goldFont"]);
    expect(fontMakerMissingSlots(session(), FAMILIES)).toEqual([]);
  });

  it("lists each style once, and draws the nearest one the family has", () => {
    const fredoka = FAMILIES[1];
    expect(fontMakerStyles(fredoka)).toEqual([
      { weight: 300, italic: false },
      { weight: 700, italic: false },
      { weight: 700, italic: true },
    ]);
    expect(nearestFontMakerStyle(fredoka, 400, false)).toEqual({ weight: 300, italic: false });
    expect(nearestFontMakerStyle(fredoka, 600, false)).toEqual({ weight: 700, italic: false });
    // An upright style is nearer than an italic one of the right weight.
    expect(nearestFontMakerStyle(FAMILIES[0], 700, true)).toEqual({ weight: 400, italic: false });
    expect(nearestFontMakerStyle(undefined, 700, true)).toEqual({ weight: 700, italic: true });
  });
});

describe("editing a session", () => {
  it("changes one font and leaves the others as they are", () => {
    const before = session();
    const after = updateFontMakerEntry(before, "goldFont", { size: 96, sampleText: "New Best" });
    expect(fontMakerEntry(after, "goldFont")?.size).toBe(96);
    expect(fontMakerEntry(after, "goldFont")?.sampleText).toBe("New Best");
    expect(after.fonts[0]).toBe(before.fonts[0]);
    expect(after.fonts[2]).toBe(before.fonts[2]);
    expect(before.fonts[1].size).toBe(128);
  });

  it("adds a level font in the game's order, once, and takes only level fonts out", () => {
    let config = addFontMakerEntry(session(), entry("gjFont12"));
    config = addFontMakerEntry(config, entry("gjFont03"));
    expect(config.fonts.map((font) => font.slot)).toEqual(["bigFont", "goldFont", "chatFont", "gjFont03", "gjFont12"]);
    expect(addFontMakerEntry(config, entry("gjFont03", "Fredoka"))).toBe(config);

    expect(removeFontMakerEntry(config, "gjFont03").fonts.map((font) => font.slot)).toEqual([
      "bigFont",
      "goldFont",
      "chatFont",
      "gjFont12",
    ]);
    expect(removeFontMakerEntry(config, "bigFont")).toBe(config);
  });

  it("gives a font the look of a preset and keeps what is the user's", () => {
    const stroke = defaultMassFxEffect("stroke");
    const preset: FontMakerPreset = {
      id: "gold",
      slot: "goldFont",
      size: 96,
      color: [255, 240, 200],
      lineHeight: 108.3,
      style: { ...structuredClone(MASS_FX_STYLE_DEFAULTS), effects: [stroke] },
    };
    const mine: FontMakerEntry = {
      ...entry("gjFont05", "Fredoka"),
      sampleText: "My text",
      extraCharacters: "ñ",
      letterSpacing: 6,
      baselineShift: -4,
    };
    const made = applyFontMakerPreset(mine, preset);
    expect(made).toMatchObject({
      slot: "gjFont05",
      font: { family: "Fredoka" },
      sampleText: "My text",
      extraCharacters: "ñ",
      preset: "gold",
      size: 96,
      color: [255, 240, 200],
      lineHeight: 108.3,
      letterSpacing: 0,
      baselineShift: 0,
    });
    expect(countFontMakerEffects(made.style)).toBe(1);
    // The preset's own effects are not the font's: editing the font leaves the preset as it is.
    expect(made.style).not.toBe(preset.style);
    expect(made.style.effects[0]).not.toBe(stroke);
    expect(countFontMakerEffects({ ...made.style, effects: [{ ...stroke, enabled: false }] })).toBe(0);
  });
});

describe("a config file's name", () => {
  it("is the name without its ending", () => {
    expect(fontMakerConfigStem("neon-harbor.tm2font", "tm2font")).toBe("neon-harbor");
    expect(fontMakerConfigStem("Neon.TM2FONT", "tm2font")).toBe("Neon");
    expect(fontMakerConfigStem("notes.txt", "tm2font")).toBe("notes.txt");
  });

  it("says why a name cannot be a file's", () => {
    expect(fontMakerFileNameProblem("my-fonts")).toBeNull();
    expect(fontMakerFileNameProblem("  ")).toBe("empty");
    expect(fontMakerFileNameProblem("a/b")).toBe("characters");
    expect(fontMakerFileNameProblem('say "hi"')).toBe("characters");
    expect(fontMakerFileNameProblem(".hidden")).toBe("characters");
    expect(fontMakerFileNameProblem("ends.")).toBe("characters");
    expect(fontMakerFileNameProblem("NUL")).toBe("reserved");
    expect(fontMakerFileNameProblem("com1.backup")).toBe("reserved");
    expect(fontMakerFileNameProblem("x".repeat(81))).toBe("long");
    expect(fontMakerFileNameProblem("x".repeat(80))).toBeNull();
  });

  it("joins a folder and a name with the folder's own separator", () => {
    expect(joinFontMakerPath("/home/you/fonts/", "a.tm2font")).toBe("/home/you/fonts/a.tm2font");
    expect(joinFontMakerPath("C:\\Users\\you\\fonts", "a.tm2font")).toBe("C:\\Users\\you\\fonts\\a.tm2font");
    expect(shortFontMakerFolder("/home/you/Documents/GD fonts")).toBe("… / Documents / GD fonts");
    expect(shortFontMakerFolder("/fonts")).toBe("/fonts");
  });
});

describe("undo, redo and what is not saved", () => {
  const run = (actions: FontMakerHistoryAction[], from: FontMakerHistory = EMPTY_FONT_MAKER_HISTORY) =>
    actions.reduce(fontMakerHistoryReducer, from);
  const sized = (config: FontMakerConfig, slot: string, size: number): FontMakerConfig =>
    updateFontMakerEntry(config, slot, { size });

  it("starts a new session saved-as-new and says what changed since", () => {
    const first = session();
    let history = run([{ type: "open", config: first, file: null }]);
    expect(fontMakerHasUnsavedChanges(history)).toBe(false);
    expect(fontMakerSaveState(history)).toBe("new");
    expect(fontMakerUnsavedSlots(history)).toEqual([]);

    history = run([{ type: "set", config: sized(first, "goldFont", 90) }], history);
    expect(fontMakerHasUnsavedChanges(history)).toBe(true);
    expect(fontMakerSaveState(history)).toBe("unsaved");
    expect(fontMakerUnsavedSlots(history)).toEqual(["goldFont"]);

    // A font that was added is a change, and so is one that was taken out.
    const more = addFontMakerEntry(history.present as FontMakerConfig, entry("gjFont05"));
    history = run([{ type: "set", config: more }], history);
    expect(fontMakerUnsavedSlots(history)).toEqual(["goldFont", "gjFont05"]);

    history = run([{ type: "undo" }, { type: "undo" }], history);
    expect(fontMakerHasUnsavedChanges(history)).toBe(false);
    expect(history.future).toHaveLength(2);
    history = run([{ type: "redo" }], history);
    expect(fontMakerEntry(history.present, "goldFont")?.size).toBe(90);
  });

  it("makes one step of a slider that is dragged, and a new step once it settles", () => {
    const first = session();
    let history = run([{ type: "open", config: first, file: null }]);
    for (const size of [120, 110, 100]) {
      history = run([{ type: "set", config: sized(history.present as FontMakerConfig, "bigFont", size), key: "bigFont:size" }], history);
    }
    expect(history.past).toHaveLength(1);
    history = run(
      [{ type: "settle" }, { type: "set", config: sized(history.present as FontMakerConfig, "bigFont", 90), key: "bigFont:size" }],
      history,
    );
    expect(history.past).toHaveLength(2);
    history = run([{ type: "undo" }], history);
    expect(fontMakerEntry(history.present, "bigFont")?.size).toBe(100);
    // The same value again is no step.
    expect(run([{ type: "set", config: structuredClone(history.present as FontMakerConfig) }], history)).toBe(history);
  });

  it("is saved when its file has what was sent, and unsaved for what was changed meanwhile", () => {
    const first = session();
    const file = { path: "/fonts/neon.tm2font", name: "neon.tm2font" };
    const sent = sized(first, "bigFont", 100);
    let history = run([
      { type: "open", config: first, file: null },
      { type: "set", config: sent },
    ]);
    // Changed again while the file was being written.
    const later = sized(sent, "chatFont", 60);
    history = run([{ type: "set", config: later }, { type: "saved", config: sent, file }], history);
    expect(history.file).toEqual(file);
    expect(fontMakerSaveState(history)).toBe("unsaved");
    expect(fontMakerUnsavedSlots(history)).toEqual(["chatFont"]);

    history = run([{ type: "saved", config: later, file }], history);
    expect(fontMakerSaveState(history)).toBe("saved");
    // Undo goes back past what is saved: that is a change too.
    history = run([{ type: "undo" }], history);
    expect(fontMakerSaveState(history)).toBe("unsaved");
  });

  it("opens another config with nothing to undo, and keeps a limited number of steps", () => {
    const first = session();
    let history = run([{ type: "open", config: first, file: null }]);
    for (let size = 1; size <= FONT_MAKER_HISTORY_LIMIT + 20; size += 1) {
      history = run([{ type: "set", config: sized(first, "bigFont", 200 + size) }], history);
    }
    expect(history.past).toHaveLength(FONT_MAKER_HISTORY_LIMIT);

    const other = { ...session(), id: "session-2" };
    history = run([{ type: "open", config: other, file: { path: "/fonts/b.tm2font", name: "b.tm2font" } }], history);
    expect(history.past).toEqual([]);
    expect(history.future).toEqual([]);
    expect(fontMakerSaveState(history)).toBe("saved");
    expect(run([{ type: "undo" }], history)).toBe(history);
  });
});
