//! Font Maker's Tauri commands (tm2-028).
//!
//! ADR-003: Font Maker is an interactive tool with dedicated invokes, not a batch operation.
//! See docs/adrs/003-batch-vs-dedicated-invokes.md
//!
//! The engine is `core::font_maker` and is desktop only (it reads the computer's fonts with
//! fontdb and draws them with resvg). On a phone every command of this file exists and answers
//! that Font Maker is only in the desktop app, so the command list in `lib.rs` is one list.
//!
//! Each command reads its arguments, finds the game files folder and calls one function of the
//! engine. Nothing is decided here.

/// What a command answers where there is no engine.
#[cfg(not(desktop))]
pub const DESKTOP_ONLY_MESSAGE: &str = "Font Maker is only available in the desktop app.";

#[cfg(desktop)]
mod desktop {
    use std::sync::atomic::Ordering;

    use tauri::{AppHandle, Emitter};

    use crate::core::font_maker::api::{
        info, new_session, slot_entry, FontMakerInfo, FontMakerSession,
    };
    use crate::core::font_maker::config::{FontConfig, FontEntry};
    use crate::core::font_maker::generate::{
        generate, GenerateEnv, GenerateProgress, GenerateReport, GenerateRequest,
    };
    use crate::core::font_maker::preview::{preview, PreviewReport, PreviewRequest};
    use crate::core::font_maker::store::{
        forget_recent, known_configs, open_config, save_config, KnownConfigs, StoredConfig,
    };
    use crate::core::game_files::GameFilesState;
    use crate::run_blocking;

    /// The event a run sends after each font file.
    pub const FONT_MAKER_PROGRESS_EVENT: &str = "font-maker-progress";

    type Answer<T> = Result<T, String>;

    fn text<E: std::fmt::Display>(err: E) -> String {
        err.to_string()
    }

    /// The fonts installed on the computer, the game's font slots, the starter presets and the
    /// ranges of the tool's fields. Reading the fonts takes a moment the first time.
    #[tauri::command]
    pub async fn font_maker_info() -> Answer<FontMakerInfo> {
        run_blocking(|| Ok(info())).await
    }

    /// A new session: `bigFont`, `goldFont` and `chatFont` with their presets.
    #[tauri::command]
    pub async fn font_maker_new_session() -> Answer<FontConfig> {
        run_blocking(|| new_session().map_err(text)).await
    }

    /// A slot as it joins a session: its preset, in the font a new session would give it.
    #[tauri::command]
    pub async fn font_maker_slot_entry(slot: String) -> Answer<FontEntry> {
        run_blocking(move || slot_entry(&slot).map_err(text)).await
    }

    /// Draws the sample text or the page of one font at one quality. `place` names where the
    /// picture is shown: a newer call for the same place stops this one.
    #[tauri::command]
    pub async fn font_maker_preview(
        request: PreviewRequest,
        place: String,
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, FontMakerSession>,
    ) -> Answer<PreviewReport> {
        let root = game_files.snapshot().root;
        let cancel = session.begin_preview(&place);
        run_blocking(move || preview(&request, &root, &cancel).map_err(text)).await
    }

    /// The configs that were opened or saved last, the latest first, and the folder a new one
    /// is offered to be saved in.
    #[tauri::command]
    pub async fn font_maker_recent_configs(
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<KnownConfigs> {
        let root = game_files.snapshot().root;
        run_blocking(move || Ok(known_configs(&root))).await
    }

    /// Takes a config out of the list of those used last. Its file stays.
    #[tauri::command]
    pub async fn font_maker_forget_recent(
        path: String,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<KnownConfigs> {
        let root = game_files.snapshot().root;
        run_blocking(move || {
            forget_recent(&root, &path);
            Ok(known_configs(&root))
        })
        .await
    }

    /// Reads the config file at `path`.
    #[tauri::command]
    pub async fn font_maker_open_config(
        path: String,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<StoredConfig> {
        let root = game_files.snapshot().root;
        run_blocking(move || open_config(&root, &path).map_err(text)).await
    }

    /// Writes the session to the config file at `path`. A file that is already there is only
    /// replaced with `replace`.
    #[tauri::command]
    pub async fn font_maker_save_config(
        path: String,
        config: FontConfig,
        replace: bool,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<StoredConfig> {
        let layout = game_files.snapshot();
        run_blocking(move || {
            save_config(&layout.root, Some(&layout), &path, &config, replace).map_err(text)
        })
        .await
    }

    /// Writes every font of the session at SD, HD and UHD and says what was written. Sends
    /// [`FONT_MAKER_PROGRESS_EVENT`] after each font file. One run at a time.
    #[tauri::command]
    pub async fn font_maker_generate(
        app: AppHandle,
        request: GenerateRequest,
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, FontMakerSession>,
    ) -> Answer<GenerateReport> {
        let layout = game_files.snapshot();
        let run = session.begin_run().map_err(text)?;
        run_blocking(move || {
            let env = GenerateEnv {
                game_files_root: &layout.root,
                layout: Some(&layout),
                cancel: run.cancel(),
            };
            let on_progress = |progress: GenerateProgress| {
                let _ = app.emit(FONT_MAKER_PROGRESS_EVENT, &progress);
            };
            generate(&env, &request, &on_progress).map_err(text)
        })
        .await
    }

    /// Asks the run that is generating to stop. It leaves the output folder as it was before.
    #[tauri::command]
    pub fn font_maker_cancel(session: tauri::State<'_, FontMakerSession>) {
        session.cancel.store(true, Ordering::Relaxed);
    }
}

#[cfg(desktop)]
pub use desktop::*;

// ADR-004: Font Maker's engine is built for desktop only, as Menu Maker's is. See docs/adrs/004-menu-maker-desktop-only-engine.md
#[cfg(not(desktop))]
mod not_desktop {
    /// One command per command of the desktop app, each of which only says where Font Maker is.
    macro_rules! desktop_only {
        ($($name:ident),* $(,)?) => {
            $(
                #[tauri::command]
                pub fn $name() -> Result<(), String> {
                    Err(super::DESKTOP_ONLY_MESSAGE.to_string())
                }
            )*
        };
    }

    desktop_only!(
        font_maker_info,
        font_maker_new_session,
        font_maker_slot_entry,
        font_maker_preview,
        font_maker_recent_configs,
        font_maker_forget_recent,
        font_maker_open_config,
        font_maker_save_config,
        font_maker_generate,
        font_maker_cancel,
    );
}

#[cfg(not(desktop))]
pub use not_desktop::*;

#[cfg(all(test, desktop))]
mod tests {
    //! The phone build needs the Android toolchain, which not every machine has. So the three
    //! lists of command names are compared as text here: the desktop commands, the phone's
    //! stand-ins for them, and the commands the app registers. A name missing from one of them
    //! would otherwise only show when the Android app is built.

    const THIS_FILE: &str = include_str!("font_maker_commands.rs");
    const LIB: &str = include_str!("lib.rs");

    fn sorted(mut names: Vec<&str>) -> Vec<&str> {
        names.sort_unstable();
        names
    }

    #[test]
    fn the_phone_has_a_stand_in_for_every_command_and_the_app_registers_them_all() {
        let source = THIS_FILE
            .split_once("\nmod tests {")
            .expect("the commands come before the tests")
            .0;
        let (desktop, phone) = source
            .split_once("mod not_desktop {")
            .expect("the phone's stand-ins");

        let lines: Vec<&str> = desktop.lines().map(str::trim).collect();
        let commands: Vec<&str> = lines
            .windows(2)
            .filter(|pair| pair[0] == "#[tauri::command]")
            .map(|pair| {
                let name = pair[1]
                    .strip_prefix("pub async fn ")
                    .or_else(|| pair[1].strip_prefix("pub fn "))
                    .unwrap_or_else(|| panic!("not a command: {}", pair[1]));
                name.split('(').next().expect("a name")
            })
            .collect();
        assert_eq!(commands.len(), 10, "{commands:?}");
        assert!(commands.iter().all(|name| name.starts_with("font_maker_")));

        let listed = phone
            .split_once("desktop_only!(\n")
            .and_then(|(_, list)| list.split_once(");"))
            .expect("the list of stand-ins")
            .0;
        let stand_ins: Vec<&str> = listed
            .split(',')
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .collect();

        let registered: Vec<&str> = LIB
            .lines()
            .filter_map(|line| line.trim().strip_prefix("font_maker_commands::"))
            .map(|name| name.trim_end_matches(','))
            .collect();

        let commands = sorted(commands);
        assert_eq!(sorted(stand_ins), commands, "the phone's stand-ins");
        assert_eq!(sorted(registered), commands, "the commands in lib.rs");
        // No name twice.
        assert!(commands.windows(2).all(|pair| pair[0] != pair[1]));
    }
}
