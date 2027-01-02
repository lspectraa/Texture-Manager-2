# ADR 005 — The Audio tool's engine is pure Rust

- Status: accepted
- Date: 2027-01-01
- Deciders: Spectra (tm2-035 brief: "prefer pure Rust crates over shipping an ffmpeg binary"), this session

## Context

The Audio tool (tm2-035, [[audio]]) reads MP3, OGG, WAV, FLAC and M4A, edits and levels the sound, and writes the MP3 or Ogg Vorbis file Geometry Dash looks for. The app ships for Windows, macOS, Linux and Android and is GPL-3.0-or-later. Something has to decode, measure loudness, convert the sample rate and encode.

## Options

1. Ship an ffmpeg binary for each platform, as the Upscaler ships its sidecars.
2. Rust bindings of the C libraries (LAME, libvorbis, FDK-AAC).
3. Crates written in Rust only.

## Decision

We chose option 3. There is no C code to cross-compile, no binary to ship, sign, update or extract on Android, and the same engine runs on the phone.

| Crate | Version | License | For |
| --- | --- | --- | --- |
| `symphonia` | 0.6.1 | MPL-2.0 | Decoding: MP3, Ogg Vorbis, WAV, FLAC and AAC-LC in M4A. No default features |
| `vorbis-enc` | 0.1.4 | BSD-3-Clause | Encoding Ogg Vorbis (a port of aoTuV) |
| `rusty_mp3` | 1.9.0 | Apache-2.0 | Encoding MP3 |
| `ebur128` | 0.1.11 | MIT | Loudness (EBU R128) and true peak |
| `rubato` | 5.2.0 | MIT or Apache-2.0 | Sample rate. No default features |

They bring 24 more packages, all MPL-2.0, MIT, Apache-2.0 or 0BSD: `symphonia-*` 0.6.1 (MPL-2.0), `audio-codec-algorithms` 0.8.1 (0BSD or Apache-2.0), `audioadapter` 5.0.0, `audioadapter-buffers` and `audioadapter-sample` 5.2.0, `dasp_frame` and `dasp_sample` 0.11.0, `num-complex` 0.4.6, `regex-lite` 0.1.9, `lazy_static` 1.5.1 and `bitflags` 1.3.2 (MIT or Apache-2.0), `extended` 0.1.0 and `windowfunctions` 0.1.1 (MIT). Each of these licenses may be used in a GPL-3.0-or-later program.

Not chosen:

- **ffmpeg**: tens of megabytes per platform for five formats, and a process to start and watch.
- **`vorbis_rs`**, **`mp3lame-encoder`**: C libraries, the second under the LGPL. In a comparison with synthetic signals the Rust encoders were as close to the input as libvorbis and LAME, and kept the exact length of short sounds, which libvorbis did not.
- **`shine-rs`** (LGPL-2.0): no psychoacoustic model. **`oxideav-*`**: needs a newer compiler than this repository's 1.94. **`rusty_vorbis`**: gives packets without the Ogg container.

**No limiter.** A sound is leveled with one gain. Where the peak limit is reached first, the sound stays below the loudness target and the screen says by how much. A limiter would change the sound itself and is a separate decision.

## Code anchors

- `src-tauri/Cargo.toml` (`symphonia` and the four below it) — `ADR-005: the Audio tool's engine is pure Rust, on every platform. See docs/adrs/005-audio-engine-pure-rust.md`
- `src-tauri/src/core/mod.rs` (`pub mod audio`) — `ADR-005: the Audio tool's engine is pure Rust, on every platform. See docs/adrs/005-audio-engine-pure-rust.md`
- `src-tauri/src/core/audio/mod.rs` (module) — `ADR-005: everything here is pure Rust and is built for every platform, the phone too. See docs/adrs/005-audio-engine-pure-rust.md`

## Consequences

- Good: one engine on every platform; `cargo build` needs nothing new; `npm run check:deps` watches all of it.
- Bad / follow-up: `vorbis-enc` is young and has one maintainer. Every written file is decoded again and measured before it goes into a pack, and the tests decode what the encoders write, so a bad release would be noticed. If it is given up, `vorbis_rs` can take its place in `encode.rs`, which is the only file that knows the encoders.
- Bad / follow-up: `ebur128` 0.1.11 still uses `bitflags` 1, which is in `src-tauri/allowed-duplicate-crates.txt` until it does not. Nothing else here needs it.
- HE-AAC and Opus cannot be decoded. Such a file is refused with a message.
- What the next agent should not redo: do not add ffmpeg or a C codec for one more input format without measuring what it costs on all four platforms.
