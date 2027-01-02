//! Showcase's Tauri commands (tm2-036).
//!
//! ADR-003: Showcase is an interactive tool with dedicated invokes, not a batch operation.
//! See docs/adrs/003-batch-vs-dedicated-invokes.md
//!
//! The engine is `core::showcase` and is desktop only (it sets its words with resvg). On a phone
//! every command of this file exists and answers that Showcase is only in the desktop app, so the
//! command list in `lib.rs` is one list.
//!
//! Each command reads its arguments and calls one function of the engine. Nothing is decided
//! here.

/// What a command answers where there is no engine.
#[cfg(not(desktop))]
pub const DESKTOP_ONLY_MESSAGE: &str = "Showcase is only available in the desktop app.";

#[cfg(desktop)]
mod desktop {
    use std::sync::{Mutex, PoisonError};

    use tauri::{AppHandle, Manager};
    use tauri_plugin_opener::OpenerExt;

    use crate::core::game_files::GameFilesState;
    use crate::core::showcase::api::{
        ShowcaseExportRequest, ShowcaseExported, ShowcasePreview, ShowcaseSession,
    };
    use crate::core::showcase::options::ShowcaseOptions;
    use crate::core::showcase::scan::{ScanProgress, ScanSummary};
    use crate::{run_blocking, throttled_progress_emitter};

    /// The event a scan sends while it reads the pack's files.
    pub const SHOWCASE_PROGRESS_EVENT: &str = "showcase-progress";

    type Answer<T> = Result<T, String>;

    fn text<E: std::fmt::Display>(err: E) -> String {
        err.to_string()
    }

    /// The number for the next scan. A scan that is still running is given up.
    #[tauri::command]
    pub fn showcase_begin(session: tauri::State<'_, ShowcaseSession>) -> u64 {
        session.begin()
    }

    /// Reads the pack at `pack_dir`, compares it with the game on this computer and keeps what
    /// can be shown. Sends [`SHOWCASE_PROGRESS_EVENT`]. `turn` is from [`showcase_begin`]: after
    /// a cancel or a close since then, nothing is read.
    #[tauri::command]
    pub async fn showcase_scan(
        app: AppHandle,
        turn: u64,
        pack_dir: String,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<ScanSummary> {
        let layout = game_files.snapshot();
        run_blocking(move || {
            let (on_progress, flush_progress) = throttled_progress_emitter(
                app.clone(),
                SHOWCASE_PROGRESS_EVENT,
                |last: &ScanProgress, next: &ScanProgress| {
                    next.done == next.total || next.stage != last.stage
                },
            );
            let on_progress = Mutex::new(on_progress);
            let summary =
                app.state::<ShowcaseSession>()
                    .scan(turn, &pack_dir, Some(&layout), &|progress| {
                        let mut send = on_progress.lock().unwrap_or_else(PoisonError::into_inner);
                        send(progress);
                    });
            flush_progress();
            summary.map_err(text)
        })
        .await
    }

    /// Draws the open pack with these options, at the size of a preview.
    #[tauri::command]
    pub async fn showcase_preview(
        app: AppHandle,
        options: ShowcaseOptions,
    ) -> Answer<ShowcasePreview> {
        run_blocking(move || {
            app.state::<ShowcaseSession>()
                .preview(options)
                .map_err(text)
        })
        .await
    }

    /// Writes the picture to the file the user picked, which is never inside the pack.
    #[tauri::command]
    pub async fn showcase_export(
        app: AppHandle,
        request: ShowcaseExportRequest,
    ) -> Answer<ShowcaseExported> {
        run_blocking(move || app.state::<ShowcaseSession>().export(request).map_err(text)).await
    }

    /// Opens the folder of the picture that was exported last. It takes no path: only
    /// `open_path_in_os` does, and that one opens the app's and the game's folders alone.
    #[tauri::command]
    pub fn showcase_open_folder(
        app: AppHandle,
        session: tauri::State<'_, ShowcaseSession>,
    ) -> Answer<()> {
        let folder = session.exported_folder().map_err(text)?;
        app.opener()
            .open_path(folder.to_string_lossy(), None::<&str>)
            .map_err(text)
    }

    /// Asks a running scan to stop.
    #[tauri::command]
    pub fn showcase_cancel(session: tauri::State<'_, ShowcaseSession>) {
        session.cancel();
    }

    /// Lets the art of the open pack go. The page calls it when it closes.
    #[tauri::command]
    pub fn showcase_close(session: tauri::State<'_, ShowcaseSession>) {
        session.close();
    }
}

#[cfg(desktop)]
pub use desktop::*;

// ADR-004: Showcase's engine is built for desktop only, as Menu Maker's is. See docs/adrs/004-menu-maker-desktop-only-engine.md
#[cfg(not(desktop))]
mod not_desktop {
    /// One command per command of the desktop app, each of which only says where Showcase is.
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
        showcase_begin,
        showcase_scan,
        showcase_preview,
        showcase_export,
        showcase_open_folder,
        showcase_cancel,
        showcase_close,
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

    const THIS_FILE: &str = include_str!("showcase_commands.rs");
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
        assert_eq!(commands.len(), 7, "{commands:?}");
        assert!(commands.iter().all(|name| name.starts_with("showcase_")));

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
            .filter_map(|line| line.trim().strip_prefix("showcase_commands::"))
            .map(|name| name.trim_end_matches(','))
            .collect();

        let commands = sorted(commands);
        assert_eq!(sorted(stand_ins), commands, "the phone's stand-ins");
        assert_eq!(sorted(registered), commands, "the commands in lib.rs");
        // No name twice.
        assert!(commands.windows(2).all(|pair| pair[0] != pair[1]));
    }
}
