//! "Open in…" of the sprite browser (tm2-032). Desktop only: a phone has no image editors that
//! open a file by its path, and the menu is not shown there.
//!
//! The UI says which sprite and which editor. Both are looked up here, so neither a file path nor
//! a program path comes from the UI.

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::core::game_files::GameFilesState;
use crate::core::image_editors::{custom_editor, open_in_editor, ImageEditor, ImageEditors};
use crate::core::pack_browser::{pack_image_file, PackSpriteRef};
use crate::core::settings::{load_settings, save_settings};
use crate::run_blocking;

/// The app that the system uses for PNG files.
const DEFAULT_APP_ID: &str = "default";

fn known_editors() -> ImageEditors {
    ImageEditors::find(load_settings().image_editor_app.as_deref())
}

#[tauri::command]
pub async fn list_image_editors() -> Result<ImageEditors, String> {
    run_blocking(|| Ok(known_editors())).await
}

/// Opens the image of a sprite: the whole sheet for a sprite of a sheet.
#[tauri::command]
pub async fn open_pack_image(
    app: AppHandle,
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
    sprite: PackSpriteRef,
    editor: String,
) -> Result<(), String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        let file = pack_image_file(&pack_dir, &sprite, &layout).map_err(|err| err.to_string())?;
        if editor == DEFAULT_APP_ID {
            return app
                .opener()
                .open_path(file.to_string_lossy(), None::<&str>)
                .map_err(|err| err.to_string());
        }
        let editors = known_editors();
        let editor = editors
            .get(&editor)
            .ok_or("This app is no longer on the computer.")?;
        open_in_editor(editor, &file).map_err(|err| err.to_string())
    })
    .await
}

/// Asks for an app and remembers it. `None` when the dialog was closed without a choice. The
/// answer is the entry of the list: an app that was found anyway keeps its own entry.
#[tauri::command]
pub async fn choose_image_editor(
    app: AppHandle,
    title: String,
) -> Result<Option<ImageEditor>, String> {
    run_blocking(move || {
        let mut dialog = app.dialog().file().set_title(title);
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        #[cfg(windows)]
        {
            dialog = dialog.add_filter("EXE", &["exe"]);
            if let Some(programs) = std::env::var_os("ProgramFiles") {
                dialog = dialog.set_directory(programs);
            }
        }
        #[cfg(target_os = "macos")]
        {
            dialog = dialog
                .add_filter("APP", &["app"])
                .set_directory("/Applications");
        }
        #[cfg(target_os = "linux")]
        {
            dialog = dialog.set_directory("/usr/bin");
        }
        let Some(picked) = dialog.blocking_pick_file() else {
            return Ok(None);
        };
        let program = picked.into_path().map_err(|err| err.to_string())?;
        custom_editor(&program).map_err(|err| err.to_string())?;
        let mut settings = load_settings();
        settings.image_editor_app = Some(program.to_string_lossy().into_owned());
        save_settings(&settings).map_err(|err| err.to_string())?;
        Ok(known_editors().with_program(&program).cloned())
    })
    .await
}
