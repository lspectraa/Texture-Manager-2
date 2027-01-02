//! The Audio tool's Tauri commands (tm2-035).
//!
//! ADR-003: the Audio tool is an interactive editor with dedicated invokes, not a batch
//! operation. See docs/adrs/003-batch-vs-dedicated-invokes.md
//!
//! The engine is `core::audio`. It is pure Rust and runs on the phone too. Each command reads
//! its arguments and calls one function of the engine. Nothing is decided here.

use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, State};

use crate::core::audio::edit::Edit;
use crate::core::audio::pack::{scan_pack, PackAudio};
use crate::core::audio::render::Recipe;
use crate::core::audio::session::{measure_file, Analysis, AudioSession, Measured};
use crate::core::audio::waveform::Waveform;
use crate::core::audio::write::{write_sounds, WriteEnv, WriteProgress, WriteReport, WriteRequest};
use crate::core::contracts::OperationKind;
use crate::core::game_files::GameFilesState;
use crate::core::settings::load_settings;
use crate::run_blocking;

/// The event a write sends before each step.
pub const AUDIO_PROGRESS_EVENT: &str = "audio-progress";

type Answer<T> = Result<T, String>;

fn text<E: std::fmt::Display>(err: E) -> String {
    err.to_string()
}

/// The sounds of a pack folder: those the game uses and those it does not.
#[tauri::command]
pub async fn audio_scan_pack(pack_dir: String) -> Answer<PackAudio> {
    run_blocking(move || scan_pack(&pack_dir).map_err(text)).await
}

/// The loudness of one file of the pack, for the list.
#[tauri::command]
pub async fn audio_measure_file(path: String) -> Answer<Measured> {
    run_blocking(move || measure_file(&path).map_err(text)).await
}

/// The loudness of a sound before and after `recipe`, and how long it is now.
#[tauri::command]
pub async fn audio_analyze(
    path: String,
    slot: String,
    recipe: Recipe,
    session: State<'_, AudioSession>,
) -> Answer<Analysis> {
    let sounds = session.sounds();
    run_blocking(move || sounds.analyze(&path, &slot, &recipe).map_err(text)).await
}

/// The lowest and the highest sample in each of `columns` equal parts of a range. Without `end` it
/// goes to the end of the sound.
#[tauri::command]
pub async fn audio_waveform(
    path: String,
    edits: Vec<Edit>,
    start: usize,
    end: Option<usize>,
    columns: usize,
    session: State<'_, AudioSession>,
) -> Answer<Waveform> {
    let sounds = session.sounds();
    run_blocking(move || {
        sounds
            .waveform(&path, &edits, (start, end), columns)
            .map_err(text)
    })
    .await
}

/// Part of a sound as raw bytes: interleaved 16-bit little-endian samples.
#[tauri::command]
pub async fn audio_pcm(
    path: String,
    edits: Vec<Edit>,
    gain_db: f64,
    start: usize,
    end: usize,
    session: State<'_, AudioSession>,
) -> Answer<Response> {
    let sounds = session.sounds();
    run_blocking(move || {
        sounds
            .pcm(&path, &edits, gain_db, (start, end))
            .map(Response::new)
            .map_err(text)
    })
    .await
}

/// Writes the changes into the pack. Sends [`AUDIO_PROGRESS_EVENT`]. One write at a time.
#[tauri::command]
pub async fn audio_write(
    app: AppHandle,
    request: WriteRequest,
    game_files: State<'_, GameFilesState>,
    session: State<'_, AudioSession>,
) -> Answer<WriteReport> {
    let layout = game_files.snapshot();
    let sounds = session.sounds();
    let run = session.begin_write().map_err(text)?;
    run_blocking(move || {
        let env = WriteEnv {
            layout: &layout,
            backup: load_settings().backs_up_before(OperationKind::Audio),
            cancel: run.cancel(),
        };
        let on_progress = |progress: WriteProgress| {
            let _ = app.emit(AUDIO_PROGRESS_EVENT, &progress);
        };
        write_sounds(&env, &request, &sounds, &on_progress).map_err(text)
    })
    .await
}

/// Stops a write that has not changed the pack yet.
#[tauri::command]
pub fn audio_cancel_write(session: State<'_, AudioSession>) {
    session.cancel_write();
}

/// Frees the decoded sound when the tool is left.
#[tauri::command]
pub fn audio_release(session: State<'_, AudioSession>) {
    session.sounds().release();
}
