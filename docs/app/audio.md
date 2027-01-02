# Audio

Audio (nav id `audio`, desktop and Android) replaces the music and the sounds of Geometry Dash in a texture pack. It shows every known sound of the game, takes a file in a common format, lets the user cut and level it, and writes it under the name and in the format the game asks for.

Part 1 is what the game and Texture Loader expect, with the sources. Part 2 is what the tool does with it. Why the engine is pure Rust: [[005-audio-engine-pure-rust]].

## 1. What Geometry Dash expects

### 1.1 Where the facts come from

No Geometry Dash install with audio was at hand (tm2-035, 2027-01-01). Names come from a public listing of an install; uses come from wikis, a mod and forum posts. Nothing was checked by ear in a running game, and no game audio is in this repository.

| Key | Source | What it gives |
| --- | --- | --- |
| L | [gdaudio/Geometry-Dash-Audio](https://github.com/gdaudio/Geometry-Dash-Audio), tree `b678f661` | File names of the audio of a GD 2.2 install |
| W | [wiki.gg, Geometry Dash](https://geometrydash.wiki.gg/wiki/Geometry_Dash), sound effect table | The effects and their use |
| WS | wiki.gg pages [Shop](https://geometrydash.wiki.gg/wiki/Shop), [Secret Shop](https://geometrydash.wiki.gg/wiki/Secret_Shop), [Vault of Secrets](https://geometrydash.wiki.gg/wiki/Vault_of_Secrets), [Basement](https://geometrydash.wiki.gg/wiki/Basement), [Chamber of Time](https://geometrydash.wiki.gg/wiki/Chamber_of_Time), [Practice Mode](https://geometrydash.wiki.gg/wiki/Practice_Mode), [The Challenge](https://geometrydash.wiki.gg/wiki/The_Challenge) | Which track plays where |
| F | Fandom pages [Tower](https://geometry-dash.fandom.com/wiki/Tower), [Treasure Room](https://geometry-dash.fandom.com/wiki/Treasure_Room), [Diamond Shop](https://geometry-dash.fandom.com/wiki/Diamond_Shop), [Community Shop](https://geometry-dash.fandom.com/wiki/Community_Shop) | Which track plays where |
| M | [GJ Music Manager](https://geode-sdk.org/mods/sse2.gj-music-manager?version=0.2.1) (Geode mod) | Music files it replaces |
| R | [GD Forum, list of the Resources folder](https://gdforum.freeforums.net/thread/29497/list-files-resources-folder) | Six effects and their use |
| T | [geode-sdk/textureldr](https://github.com/geode-sdk/textureldr) at `58dfda6a`, `src/Pack.cpp` and `src/main.cpp` | How a pack is read |

### 1.2 The sounds

The list is `src/domain/audioSlots.json`; the engine reads the same file. 63 sounds. Every name is in L. `*`: the file exists, but where it plays is **not confirmed**; the tool says so (`useConfirmed: false`).

| File | Plays | Source of the use |
| --- | --- | --- |
| `menuLoop.mp3` | Main menu | M |
| `StayInsideMe.mp3` | Practice mode | WS |
| `shop.mp3`, `secretShop.mp3` | Shop, Secret Shop | WS, file name |
| `shop3.mp3` *, `shop4.mp3` *, `shop5.mp3` * | Community Shop, Mechanic's Shop, Diamond Shop | Only the order of the shops |
| `secretLoop.mp3` | The Vault and the Treasure Room | F |
| `secretLoop02.mp3` | Vault of Secrets and the Basement | WS |
| `secretLoop03.mp3` | Chamber of Time | WS |
| `secretLoop04.ogg` * | Unknown | None. The only loop that is `.ogg` |
| `DJRubRub.mp3` | The Challenge | WS |
| `dangerLoop.mp3` * | Zolguroth in the Shop | WS marks it as needing verification |
| `tower01.mp3` * | The Tower | F names the track, not the file |
| `explode_11.ogg` | Crashing | W, R, T |
| `endStart_02.ogg` | Level complete | W, R |
| `highscoreGet02.ogg` | A coin at level complete | W, R |
| `secretKey.ogg` | A key from a level | W |
| `playSound_01.ogg`, `quitSound_01.ogg` | Playing and leaving a level | W, R |
| `achievement_01.ogg` | Achievement | W, R |
| `reward01.ogg`, `gold01.ogg`, `crystal01.ogg` | An icon, mana orbs or a shard from a chest | W |
| `gold02.ogg` | Diamonds, stars or moons | W |
| `magicExplosion.ogg` | Collecting mana orbs | W |
| `unlockPath.ogg` | Unlocking a Path | W |
| `chestClick.ogg`, `chestLand.ogg`, `chestOpen01.ogg` | Choosing, landing and opening of a chest | W |
| `chest07.ogg`, `chest08.ogg` | A 50 key and a 100 key chest opens | W |
| `buyItem03.ogg` | Buying an item | W |
| `grunt01.ogg`, `grunt02.ogg`, `grunt03.ogg` | The Shopkeeper | W |
| `door001.ogg` | Thrown out of the Shop | W |
| `door01.ogg`, `door02.ogg` | Entering and choosing the Tower | W |
| `buyItem01.ogg`, `counter003.ogg` | Listed as unused | W |
| 22 level songs, all `.mp3`: `StereoMadness`, `BackOnTrack`, `Polargeist`, `DryOut`, `BaseAfterBase`, `CantLetGo`, `Jumper`, `TimeMachine`, `Cycles`, `xStep`, `Clutterfunk`, `TheoryOfEverything`, `Electroman`, `Clubstep`, `Electrodynamix`, `HexagonForce`, `BlastProcessing`, `TheoryOfEverything2`, `GeometricalDominator`, `Deadlocked`, `Fingerdash`, `Dash` | Their level | L, file name |

Not in the list:

- **Button clicks.** The game has no file for them; mods such as [buttonsfx](https://github.com/LinkyJayy/buttonsfx) play their own. The tool says so under the menu sounds. The closest are `playSound_01` and `quitSound_01`.
- **Gauntlets.** No file is only theirs; their chests use the chest sounds.
- **`shop2.mp3`.** M names it, but it is not in L.
- **`s*.ogg` and the files with eight digits** are the sound library of the level editor.

### 1.3 How Texture Loader finds them

Read in T:

- Texture Loader makes **one** folder of the pack a search path of the game. `findResourcesPath` takes, in this order: the pack folder if it has `pack.json` or `pack.png`; its `Resources` folder; the pack folder if it has `icons`; the pack folder if a `.plist`, `.ogg`, `.mp3` or a game `.png` lies directly in it; otherwise the same in each subfolder.
- A sound has to be **directly in that folder**. Subfolders are not searched.
- There is **no quality suffix** (`-hd`, `-uhd`) for sounds.
- The **extension is part of the name**: the game asks for `menuLoop.mp3`, so `menuLoop.ogg` is never found.
- **Upper and lower case** are decided by the file system. Windows and a default macOS ignore them. Linux does not, and neither does the private storage of Android. This was not tested on a phone.
- A pack that is copied over `Resources` by hand follows the same rules.

Packs in the wild have files with a wrong case, AAC files named `.mp3`, MP3 files named `.ogg`, and sounds in folders the game never reads. Their menu music is between -4.5 and -19.3 LUFS.

## 2. What the tool does

### 2.1 Reading a pack

`audio_scan_pack` finds the folder of 1.3 (`pack.rs`) and answers with the sounds it has and with every other audio file, with the reason why the game does not use it: unknown name, other extension, other folder, a second file with the same name, or a link. A `Resources` folder that is a link, in the pack folder or in a folder below it, is an error, because its sounds would be missing from the list. Names are compared without regard to case; a different case (`caseDiffers`) and a file whose content is another format than its name says (`formatDiffers`) are shown with **Fix the file**. The format is always read from the content.

### 2.2 The format that is written

It is the extension of the game's file, and there is nothing to choose: another one is never found.

| | |
| --- | --- |
| MP3 | Constant 192 kbps, 128 for mono |
| Ogg Vorbis | Quality 6 |
| Sample rate | 44.1 and 48 kHz stay, everything else becomes 44.1 kHz |
| Channels | Mono and stereo stay, more are mixed down to stereo |

A file that already has the right format and needs no change is **copied byte for byte**, so it loses nothing. That is also the case when its loudness would change by less than 0.3 dB.

### 2.3 Editing

Positions are samples. An edit is a step of a list (`Edit` in `edit.rs`) that is applied to the decoded sound each time; the files stay as they are until the pack is written. Keep or delete the selection (a cut is joined over 2 ms, so that it does not click), fade in and out, volume, and **Trim silence** (below a level the user sets; 5 ms before and 30 ms after the sound are kept). Undo and redo are kept for each sound, and for as long as the app runs.

`audio_waveform` answers with the lowest and highest sample of each column of the picture, for the part that is shown, so a song of ten minutes costs the screen as much as a click. The whole sound is asked for without an `end`. Positions are `usize` in the engine, 32 bits on a 32-bit phone: never send a larger number, and multiply two of them in `u64` (`column_start`).

### 2.4 Loudness

- Measured by EBU R128 (`ebur128`). Sounds under one second are measured as if they repeated, because R128 needs 400 ms and would call them silent. The written file is decoded and measured in pieces, so a long one is never in memory as a whole.
- Default: **-14 LUFS with a peak limit of -1 dBTP**. -14 is what streaming services use and near what most packs have; -1 dBTP leaves room for what MP3 and Vorbis add to peaks.
- One gain for the whole sound, no limiter. If the peak limit is reached first the sound stays quieter, and the screen says by how much. At most +30 dB.
- After encoding, the file is decoded and its peak measured. Where the codec went over the limit it is encoded again, a little quieter, and the report says that the peak limit was reached.
- On for each new file, off for a sound that is in the pack already, and a switch for each sound. **All sounds** sets the values for new files and applies them to every sound of the pack.

### 2.5 Preview

The engine hands out the edited samples (`audio_pcm`) and WebAudio plays them (`src/services/audioPlayer.ts`), so the preview does not depend on the formats of the webview. **Original** is the file as it was chosen, **Result** has the edits and the gain. The last step, MP3 or Vorbis compression, is not in the preview.

### 2.6 Writing

**Write to pack…** lists what will happen to each sound first. Then `audio_write`:

1. Converts everything in memory. An error or **Cancel** here leaves the pack as it was.
2. Checks that the pack still has the files the changes were started for (`seen`: name, size and time).
3. Saves a copy of a library pack, as the backup choice of this tool (`packBackupModes.audio`) and `backupBeforePackChanges` say. The choice is in this window.
4. Swaps the files in from a staging folder. If one fails, those before it are put back.

**When another program changes the pack.** `seen` belongs to the change (`AudioDraft`) and not to the list: it is taken when a change is started and stays when the pack is read again, by the button, when the tool opens or after a write that failed. So a file that changed, appeared or went away in the meantime is never overwritten. The sound then has a warning in the list, in the editor and in the write window (`ChangeConflict`), and nothing can be written until that change is dropped. A change that is started after that, or after everything was undone, is for the file that is there now; redo brings the old one back.

**Remove from the pack** deletes the file, so the game plays its own sound again. Refused: the game's own `Resources` folder, a pack whose sound folder is a link, and a sound that is a link.

Limits: 256 MB and 10 minutes for each file.

### 2.7 On Android

The whole tool works there: the engine is built for it and files come from the system's file picker. Only dropping files does not exist. Packs on a phone are reached as in the other pack tools (All files access).

## 3. Where it is

- Engine: `src-tauri/src/core/audio/`. Commands: `src-tauri/src/audio_commands.rs` ([[003-batch-vs-dedicated-invokes]], [[invoke-surface]]).
- Model and undo: `src/domain/audio.ts`. The session is held by `App.tsx` (`useAudioSession`), so another tool and back loses nothing; another pack and closing the window ask first.
- Screen: `src/components/tools/AudioToolPanel.tsx` and `src/components/tools/audio/`, `src/styles/tool-page-audio.css`. Its panes are Font Maker's classes and its windows Menu Maker's.
- The engine's refusals are sentences; `audio/messages.ts` translates them, and its test checks that the engine still says them.

## 4. Tests

- Rust: `cargo test --locked --lib audio::`. All sounds are made in code, except `testdata/tone.m4a` and `tone.flac`, a 0.6 s sine, because the app has no encoder for those two. One test reads `/workspace/tm2-test-packs` and is skipped where that folder does not exist; it writes nothing.
- Vitest: `src/domain/audio.test.ts`, `src/services/audioPlayer.test.ts`, `src/services/tauriAudio.test.ts`, `src/components/tools/AudioToolPanel.test.tsx`, `src/components/tools/audio/messages.test.ts`.
- Playwright: `e2e/audio.spec.ts`, with a stand-in engine.
