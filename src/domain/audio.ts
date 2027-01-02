/**
 * The Audio tool (tm2-035): the sounds of the game, what a pack does with them, and the changes
 * that are not written yet. The engine is `src-tauri/src/core/audio`.
 */
import slotList from "./audioSlots.json";

export const AUDIO_CATEGORIES = [
  "music",
  "gameplay",
  "menu",
  "rewards",
  "chests",
  "shops",
  "levels",
  "unused",
] as const;
export type AudioCategory = (typeof AUDIO_CATEGORIES)[number];

/** A sound of the game that a pack can replace. The list and its sources: docs/app/audio.md. */
export type AudioSlot = {
  /** The file name without its extension. */
  id: string;
  /** The name the game asks for. Its extension is the format that is written. */
  file: string;
  category: AudioCategory;
  /** `false`: the file exists in the game, but where it plays is not confirmed. */
  useConfirmed: boolean;
  /** The name of a level's song. It is the same in every language. */
  title?: string;
};

export const AUDIO_SLOTS = slotList as readonly AudioSlot[];

export const audioSlot = (id: string): AudioSlot | undefined => AUDIO_SLOTS.find((slot) => slot.id === id);

/** The formats the engine reads, for the file dialog. */
export const AUDIO_FILE_EXTENSIONS = ["mp3", "ogg", "wav", "flac", "m4a"];

/** The sound a file was probably made for: the name of the game's file, with any extension. */
export function audioSlotOfFileName(fileName: string): AudioSlot | undefined {
  const dot = fileName.lastIndexOf(".");
  const stem = (dot > 0 ? fileName.slice(0, dot) : fileName).toLowerCase();
  return AUDIO_SLOTS.find((slot) => slot.id.toLowerCase() === stem);
}

// ---- What the engine answers --------------------------------------------------------------------

export type AudioFormat = "mp3" | "ogg" | "wav" | "flac" | "m4a" | "aac" | "other";

export type AudioHeader = { format: AudioFormat; rate: number; channels: number; seconds: number | null };

/** What tells a file from a later version of it. */
export type AudioFileStamp = { name: string; bytes: number; modifiedMs: number };

export type AudioPackSound = AudioFileStamp & {
  path: string;
  /** Below the pack folder, with `/`. */
  relative: string;
  /** `null`: the file cannot be read as sound. */
  header: AudioHeader | null;
};

export type AudioReplacement = AudioPackSound & { slot: string; caseDiffers: boolean; formatDiffers: boolean };

export type AudioUnusedReason = "unknownName" | "wrongExtension" | "wrongFolder" | "duplicate" | "link";

export type AudioUnusedSound = AudioPackSound & { reason: AudioUnusedReason; slot: string | null };

export type AudioPack = {
  packDir: string;
  /** The folder below the pack where the game looks. Empty for the pack itself. */
  gameFolder: string;
  replacements: AudioReplacement[];
  unused: AudioUnusedSound[];
  incomplete: boolean;
};

/** `null`: silence. */
export type AudioLoudness = { lufs: number | null; truePeak: number | null };

export type AudioMeasured = AudioLoudness & { seconds: number };

/** A file that is written again is another one: it has to be measured again. */
export const audioMeasureKey = (sound: AudioPackSound): string =>
  `${sound.path}|${sound.bytes}|${sound.modifiedMs}`;

export type AudioAnalysis = {
  format: AudioFormat;
  rate: number;
  channels: number;
  sourceFrames: number;
  source: AudioLoudness;
  frames: number;
  edited: AudioLoudness;
  result: AudioLoudness;
  gainDb: number;
  peakLimited: boolean;
  copied: boolean;
};

export type AudioWaveform = {
  frames: number;
  rate: number;
  channels: number;
  start: number;
  end: number;
  /** Lowest and highest of each column in turn, from -1000 to 1000. */
  peaks: number[];
};

// ---- The changes ----------------------------------------------------------------------------------

/** Positions are samples per channel, in the sound as the edits before this one left it. */
export type AudioEdit =
  | { type: "trim"; start: number; end: number }
  | { type: "cut"; start: number; end: number }
  | { type: "fadeIn"; start: number; end: number }
  | { type: "fadeOut"; start: number; end: number }
  | { type: "gain"; start: number; end: number; db: number }
  | { type: "trimSilence"; threshold: number };

/** The loudness a sound is brought to, and the peak it never goes over. */
export type AudioLevels = { targetLufs: number; peakLimit: number };
export type AudioNormalize = AudioLevels & { enabled: boolean };
export type AudioRecipe = { edits: AudioEdit[]; normalize: AudioNormalize };

/** As loud as the streaming services play music, and close to what most packs already have. */
export const DEFAULT_AUDIO_LEVELS: AudioLevels = { targetLufs: -14, peakLimit: -1 };
export const AUDIO_TARGET_RANGE = { min: -30, max: -6, step: 0.5 };
export const AUDIO_PEAK_RANGE = { min: -6, max: 0, step: 0.1 };

/** What will happen to one sound when the changes are written. */
export type AudioWriteAction = { type: "replace"; source: string; recipe: AudioRecipe } | { type: "remove" };

/**
 * A change that waits to be written. `seen` is the file of the pack it was started for, `null` when
 * there was none. It stays the same while the change is worked on and when the pack is read again:
 * the engine compares it with the pack, and does not overwrite what another program put there.
 */
export type AudioDraft = AudioWriteAction & { seen: AudioFileStamp | null };

/** The changes of one sound with its own undo and redo steps. `null`: as it is in the pack. */
export type AudioWork = {
  past: (AudioDraft | null)[];
  present: AudioDraft | null;
  future: (AudioDraft | null)[];
  /** Changes that follow each other with the same key are one step: a slider that is dragged. */
  key: string | null;
};

export type AudioState = {
  /** The pack folder as it stands in the field. */
  packDir: string;
  pack: AudioPack | null;
  selected: string | null;
  work: Readonly<Record<string, AudioWork>>;
  /** What a file that is added gets, and what the batch applies. */
  levels: AudioLevels;
};

export const EMPTY_AUDIO_STATE: AudioState = {
  packDir: "",
  pack: null,
  selected: null,
  work: {},
  levels: DEFAULT_AUDIO_LEVELS,
};

export type AudioAction =
  /** Another folder. The changes were for the one before. */
  | { type: "folder"; packDir: string }
  | { type: "scanned"; pack: AudioPack }
  /** The changes are in the pack now. */
  | { type: "written"; pack: AudioPack }
  | { type: "select"; slot: string | null }
  | { type: "assign"; slot: string; source: string }
  | { type: "edit"; slot: string; edit: AudioEdit }
  | { type: "normalize"; slot: string; normalize: AudioNormalize; key?: string }
  /** Writes the sound of the pack again as it is, with the right name and format. */
  | { type: "repair"; slot: string }
  | { type: "remove"; slot: string }
  | { type: "revert"; slot: string }
  | { type: "undo"; slot: string }
  | { type: "redo"; slot: string }
  | { type: "levels"; levels: AudioLevels }
  | { type: "normalizeMany"; slots: readonly string[]; enabled: boolean }
  | { type: "revertAll" };

const MAX_STEPS = 200;
const NO_WORK: AudioWork = { past: [], present: null, future: [], key: null };

export const audioWork = (state: AudioState, slot: string): AudioWork => state.work[slot] ?? NO_WORK;

export const audioReplacement = (state: AudioState, slot: string): AudioReplacement | undefined =>
  state.pack?.replacements.find((sound) => sound.slot === slot);

/** The sound of a slot as it will be: its file and what is done to it. `null`: the game's own. */
export function audioSound(state: AudioState, slot: string): { source: string; recipe: AudioRecipe } | null {
  const draft = audioWork(state, slot).present;
  if (draft) {
    return draft.type === "replace" ? { source: draft.source, recipe: draft.recipe } : null;
  }
  const used = audioReplacement(state, slot);
  return used
    ? { source: used.path, recipe: { edits: [], normalize: { ...state.levels, enabled: false } } }
    : null;
}

const stampOf = (used: AudioReplacement | undefined): AudioFileStamp | null =>
  used ? { name: used.name, bytes: used.bytes, modifiedMs: used.modifiedMs } : null;

/** The pack has another file by now than the one the change of this sound was started for. */
export function audioConflict(state: AudioState, slot: string): boolean {
  const draft = audioWork(state, slot).present;
  if (!draft) {
    return false;
  }
  const { seen } = draft;
  const now = stampOf(audioReplacement(state, slot));
  return seen?.name !== now?.name || seen?.bytes !== now?.bytes || seen?.modifiedMs !== now?.modifiedMs;
}

/** `null` in place of a change that would leave the pack as it is. */
function tidied(state: AudioState, slot: string, draft: AudioWriteAction | null): AudioWriteAction | null {
  const used = audioReplacement(state, slot);
  if (!draft || (draft.type === "remove" && !used)) {
    return null;
  }
  const untouched =
    draft.type === "replace" &&
    draft.source === used?.path &&
    !used.caseDiffers &&
    !used.formatDiffers &&
    draft.recipe.edits.length === 0 &&
    !draft.recipe.normalize.enabled;
  return untouched ? null : draft;
}

/** The same plain data, whatever the order of its fields. */
function sameData(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
    return Object.is(a, b);
  }
  const [left, right] = [a, b] as Record<string, unknown>[];
  const names = Object.keys(left);
  return (
    names.length === Object.keys(right).length &&
    names.every((name) => name in right && sameData(left[name], right[name]))
  );
}

/** The state itself when the change is the one the sound has already: there is nothing to undo. */
function withDraft(state: AudioState, slot: string, next: AudioWriteAction | null, key: string | null = null): AudioState {
  const work = audioWork(state, slot);
  const action = tidied(state, slot, next);
  // A new change is for the file that is listed now. One that goes on stays with the file it has.
  const seen = work.present ? work.present.seen : stampOf(audioReplacement(state, slot));
  const present = action && { ...action, seen };
  if (sameData(present, work.present)) {
    return state;
  }
  const merges = key !== null && work.key === key;
  return withWork(state, slot, {
    past: merges ? work.past : [...work.past, work.present].slice(-MAX_STEPS),
    present,
    future: [],
    key,
  });
}

const withWork = (state: AudioState, slot: string, work: AudioWork): AudioState => ({
  ...state,
  work: { ...state.work, [slot]: work },
});

function withRecipe(
  state: AudioState,
  slot: string,
  change: (recipe: AudioRecipe) => AudioRecipe,
  key?: string,
): AudioState {
  const sound = audioSound(state, slot);
  return sound
    ? withDraft(state, slot, { type: "replace", source: sound.source, recipe: change(sound.recipe) }, key)
    : state;
}

export function audioReducer(state: AudioState, action: AudioAction): AudioState {
  switch (action.type) {
    case "folder":
      return action.packDir === state.packDir
        ? state
        : { ...state, packDir: action.packDir, pack: null, work: {} };
    case "scanned":
      return { ...state, pack: action.pack };
    case "written":
      return { ...state, pack: action.pack, work: {} };
    case "select":
      return { ...state, selected: action.slot };
    case "assign":
      return withDraft(state, action.slot, {
        type: "replace",
        source: action.source,
        recipe: { edits: [], normalize: { ...state.levels, enabled: true } },
      });
    case "edit":
      return withRecipe(state, action.slot, (recipe) => ({ ...recipe, edits: [...recipe.edits, action.edit] }));
    case "normalize":
      return withRecipe(
        state,
        action.slot,
        (recipe) => ({ ...recipe, normalize: action.normalize }),
        action.key,
      );
    case "repair":
      return withRecipe(state, action.slot, (recipe) => recipe);
    case "remove":
      return withDraft(state, action.slot, { type: "remove" });
    case "revert":
      return withDraft(state, action.slot, null);
    case "undo": {
      const work = audioWork(state, action.slot);
      const past = work.past.slice();
      const present = past.pop();
      return present === undefined
        ? state
        : withWork(state, action.slot, { past, present, future: [work.present, ...work.future], key: null });
    }
    case "redo": {
      const work = audioWork(state, action.slot);
      const [present, ...future] = work.future;
      return present === undefined
        ? state
        : withWork(state, action.slot, { past: [...work.past, work.present], present, future, key: null });
    }
    case "levels":
      return { ...state, levels: action.levels };
    case "normalizeMany":
      return action.slots.reduce(
        (next, slot) =>
          withRecipe(next, slot, (recipe) => ({
            ...recipe,
            normalize: { ...state.levels, enabled: action.enabled },
          })),
        state,
      );
    case "revertAll":
      return Object.keys(state.work).reduce((next, slot) => withDraft(next, slot, null), state);
    default: {
      const unknown: never = action;
      return unknown;
    }
  }
}

/** The slots with a change that is not written yet, in the order of the list. */
export const changedAudioSlots = (state: AudioState): AudioSlot[] =>
  AUDIO_SLOTS.filter((slot) => audioWork(state, slot.id).present !== null);

/** The slots that have a sound of their own, in the pack or waiting to be written. */
export const audibleAudioSlots = (state: AudioState): AudioSlot[] =>
  AUDIO_SLOTS.filter((slot) => audioSound(state, slot.id) !== null);

// ---- Writing ----------------------------------------------------------------------------------------

export type AudioChange = {
  slot: string;
  /** The file the change was started for. The engine stops when the pack has another one by now. */
  seen: AudioFileStamp | null;
  action: AudioWriteAction;
};

export type AudioWriteRequest = { packDir: string; changes: AudioChange[] };

export type AudioWriteProgress = {
  stage: "preparing" | "backingUp" | "writing";
  done: number;
  total: number;
  slot: string | null;
};

export type AudioWrittenSound = {
  slot: string;
  outcome: "written" | "copied" | "unchanged" | "removed";
  loudness: AudioLoudness | null;
  peakLimited: boolean;
};

export type AudioWriteReport = { sounds: AudioWrittenSound[]; backedUp: boolean; pack: AudioPack };

export function audioWriteRequest(state: AudioState): AudioWriteRequest {
  return {
    packDir: state.packDir,
    changes: changedAudioSlots(state).flatMap((slot) => {
      const draft = audioWork(state, slot.id).present;
      if (!draft) {
        return [];
      }
      const { seen, ...action } = draft;
      return [{ slot: slot.id, seen, action }];
    }),
  };
}

/** What a change does to the pack, for the list that is shown before it is written. */
export type AudioChangeKind = "added" | "replaced" | "changed" | "removed";

export function audioChangeKind(state: AudioState, slot: string): AudioChangeKind | null {
  const draft = audioWork(state, slot).present;
  const used = audioReplacement(state, slot);
  if (!draft) {
    return null;
  }
  if (draft.type === "remove") {
    return "removed";
  }
  if (!used) {
    return "added";
  }
  return draft.source === used.path ? "changed" : "replaced";
}

// ---- The editor's view --------------------------------------------------------------------------------

/** Part of a sound, in samples per channel. `end` is the first one that is not part of it. */
export type AudioRange = { start: number; end: number };

/** The closest view: this many samples across the whole waveform. */
const MIN_VIEW_FRAMES = 64;

/** `view` inside a sound of `frames` samples, as wide as it was where that is possible. */
export function clampAudioRange(view: AudioRange, frames: number): AudioRange {
  const length = Math.min(frames, Math.max(Math.round(view.end - view.start), Math.min(MIN_VIEW_FRAMES, frames)));
  const start = Math.min(Math.max(0, Math.round(view.start)), frames - length);
  return { start, end: start + length };
}

/** Makes the view `factor` times as wide. The sample at `anchor` stays where it is. */
export function zoomAudioRange(view: AudioRange, factor: number, anchor: number, frames: number): AudioRange {
  const length = Math.min(frames, Math.max((view.end - view.start) * factor, Math.min(MIN_VIEW_FRAMES, frames)));
  const share = (anchor - view.start) / (view.end - view.start);
  return clampAudioRange({ start: anchor - share * length, end: anchor + (1 - share) * length }, frames);
}

/** `1:02.50`, and `0.250 s` for what is shorter than a second. */
export function formatAudioTime(seconds: number): string {
  if (seconds < 1) {
    return `${Math.max(0, seconds).toFixed(3)} s`;
  }
  const hundredths = Math.round(seconds * 100);
  const minutes = Math.floor(hundredths / 6000);
  return `${minutes}:${((hundredths % 6000) / 100).toFixed(2).padStart(5, "0")}`;
}

/** One decimal, with a real minus sign. */
export function formatAudioLevel(value: number): string {
  const text = Math.abs(value).toFixed(1);
  return value < 0 && text !== "0.0" ? `−${text}` : text;
}
