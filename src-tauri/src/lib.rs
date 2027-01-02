mod android_apk_update;
mod android_storage;
mod audio_commands;
mod core;
mod font_maker_commands;
#[cfg(desktop)]
mod image_editor_commands;
mod menu_maker_commands;
mod showcase_commands;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::core::contracts::{phase_defaults, GlowMakerOptions, OperationRequest, PhaseDefaults};
use crate::core::game_files::{
    bootstrap_game_files, invalidate_geometry_dash_detection_cache, refresh_game_files_layout,
    GameFilesLayoutDto, GameFilesState,
};
use crate::core::geode_buttons::{
    geode_buttons_target_index, geode_buttons_template_preview_data_url,
    resolve_geode_buttons_default_input_dir, resolve_geode_buttons_default_sheet,
    resolve_geode_buttons_plist, GeodeButtonsTargetGroup,
};
use crate::core::glow_preview::{
    generate_icon_glow_data_url, glow_maker_preview_data_url, random_uhd_icon_preview_data_url,
};
use crate::core::icon_editor::{
    icon_editor_add_frame as icon_editor_add_frame_core,
    icon_editor_copy_sheet as icon_editor_copy_sheet_core,
    icon_editor_create_sheet as icon_editor_create_sheet_core,
    icon_editor_extract_frames as icon_editor_extract_frames_core,
    icon_editor_import_frame as icon_editor_import_frame_core,
    icon_editor_png_data_url as icon_editor_png_data_url_core,
    icon_editor_rename_sheet as icon_editor_rename_sheet_core,
    icon_editor_rotate_frame as icon_editor_rotate_frame_core,
    icon_editor_save_plist as icon_editor_save_plist_core,
    icon_editor_save_png_data_url as icon_editor_save_png_data_url_core,
    icon_editor_sheet_info as icon_editor_sheet_info_core,
    icon_editor_swap_rename_sheet as icon_editor_swap_rename_sheet_core, IconEditorExtractedFrame,
    IconEditorFrameTextureUpdate, IconEditorFrameUpdate, IconEditorRenameResult,
    IconEditorSheetInfo,
};
use crate::core::mass_fx::custom_patterns::{self, CustomPattern};
use crate::core::mass_fx::icon::{draw_icon_fx, IconFxAnswer, IconFxSprite};
use crate::core::mass_fx::preview::{mass_fx_preview_of, MassFxPreview};
use crate::core::mass_fx::style::{
    normalize_icon_fx_options, normalize_options as normalize_mass_fx_options, MassFxOptions,
};
use crate::core::menu_recolor::{
    discover_menu_sprites, ensure_menu_recolor_default_input, menu_recolor_thumbs,
    DiscoveredSprite, MenuRecolorDefaultInput, MenuRecolorThumb,
};
use crate::core::mobile_fs::{
    allocate_output_dir as allocate_output_dir_core,
    export_directory_as_zip as export_directory_as_zip_core,
    import_user_path as import_user_path_core,
};
use crate::core::operations::build_operation_plan;
use crate::core::pack_backup::{
    restore_previous_pack_version as restore_previous_pack_version_core, run_plan_with_pack_backup,
};
use crate::core::pack_browser::{
    browse_pack_sprites as browse_pack_sprites_core, close_pack_browser as close_pack_browser_core,
    pack_sprite_thumbs as pack_sprite_thumbs_core,
    refresh_pack_browser as refresh_pack_browser_core, save_pack_sprite as save_pack_sprite_core,
    PackSpriteRef, PackSprites,
};
use crate::core::pack_duplicate::duplicate_installed_pack as duplicate_installed_pack_core;
use crate::core::pack_export::export_installed_pack_zip as export_installed_pack_zip_core;
use crate::core::pack_installer::{
    cleanup_pack_install_temp as cleanup_pack_install_temp_core,
    create_texture_pack as create_texture_pack_core,
    delete_installed_pack as delete_installed_pack_core,
    discover_pack_install as discover_pack_install_core,
    install_pack_plan as install_pack_plan_core, installed_pack_containing,
    list_installed_packs as list_installed_packs_core,
    pack_png_data_url_from_dir as pack_png_data_url_from_dir_core,
    read_pack_metadata as read_pack_metadata_core, run_pack_operation as run_pack_operation_core,
    update_installed_pack_metadata as update_installed_pack_metadata_core,
    CreateTexturePackRequest, CreateTexturePackResult, InstallPackOptions, InstallPackResult,
    InstallPlan, InstalledPackSummary, PackMetadata, PackOperationKind, ReadPackMetadataResult,
    RunPackOperationOptions, RunPackOperationResult,
};
use crate::core::particle_editor::{
    particle_editor_load_texture as particle_editor_load_texture_core,
    particle_editor_open as particle_editor_open_core,
    particle_editor_save as particle_editor_save_core, ParticleOpenResult, ParticleSaveRequest,
};
use crate::core::particle_sprites::{particle_editor_sheet_frame_data_url, ParticlePreviewSprite};
use crate::core::progress_throttle::{
    operation_progress_must_send, pack_install_progress_must_send, ProgressThrottle,
    PROGRESS_EMIT_INTERVAL,
};
use crate::core::report::OperationReport;
use crate::core::settings::{
    add_custom_app_background as add_custom_app_background_core,
    app_background_png_data_url as app_background_png_data_url_core, apply_save_request,
    load_settings, remove_custom_app_background as remove_custom_app_background_core,
    save_settings, settings_view, AppSettings, AppSettingsView, SaveAppSettingsRequest,
};
use crate::core::texture_loader_applied::{
    read_texture_loader_applied as read_texture_loader_applied_core,
    write_texture_loader_applied as write_texture_loader_applied_core,
    ReadTextureLoaderAppliedResult, WriteTextureLoaderAppliedRequest,
};

fn phase_defaults_from_settings() -> PhaseDefaults {
    let settings = load_settings();
    let mut defaults = phase_defaults();
    let concurrency = settings.default_sheet_concurrency;
    defaults.splitter.sheet_concurrency = concurrency;
    defaults.porter.sheet_concurrency = concurrency;
    defaults.merger.sheet_concurrency = concurrency;
    defaults.convert_to_new_version.sheet_concurrency = concurrency;
    defaults
}

fn refresh_layout_from_settings(
    game_files: &GameFilesState,
    settings: &AppSettings,
) -> AppSettingsView {
    let layout = refresh_game_files_layout(settings.geometry_dash_dir.as_deref());
    game_files.replace(layout);
    settings_view(settings, &game_files.snapshot())
}

fn save_settings_and_refresh(
    game_files: &GameFilesState,
    request: SaveAppSettingsRequest,
) -> Result<AppSettingsView, String> {
    let current = load_settings();
    let next = apply_save_request(&current, request).map_err(|err| err.to_string())?;
    let saved = save_settings(&next).map_err(|err| err.to_string())?;
    Ok(refresh_layout_from_settings(game_files, &saved))
}

/// Run blocking filesystem / image work off the async runtime so the webview stays responsive.
pub(crate) async fn run_blocking<T, F>(work: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|err| format!("blocking task join: {err}"))?
}

/// Progress emitter for one event stream, throttled by [`ProgressThrottle`] (PERF-04): the
/// executor's callback lock is no longer held for a JSON serialize + main-thread dispatch on
/// every sprite. Returns the `on_progress` callback and a `flush` to call once the executor has
/// returned, so the bar always ends on the last value.
fn throttled_progress_emitter<P>(
    app: AppHandle,
    event: &'static str,
    must_send: fn(&P, &P) -> bool,
) -> (
    impl FnMut(P) + Send + 'static,
    impl FnOnce() + Send + 'static,
)
where
    P: Serialize + Clone + Send + 'static,
{
    let throttle = Arc::new(Mutex::new(ProgressThrottle::new(
        PROGRESS_EMIT_INTERVAL,
        must_send,
    )));
    let emitter_throttle = Arc::clone(&throttle);
    let emitter_app = app.clone();
    let on_progress = move |progress: P| {
        let mut throttle = emitter_throttle
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(payload) = throttle.offer(Instant::now(), progress) {
            let _ = emitter_app.emit(event, &payload);
        }
    };
    let flush = move || {
        let mut throttle = throttle.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(payload) = throttle.flush(Instant::now()) {
            let _ = app.emit(event, &payload);
        }
    };
    (on_progress, flush)
}

#[tauri::command]
fn get_phase_defaults() -> PhaseDefaults {
    phase_defaults_from_settings()
}

#[tauri::command]
async fn get_app_settings(
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<AppSettingsView, String> {
    let game_files = game_files.inner().clone();
    run_blocking(move || {
        let settings = load_settings();
        Ok(settings_view(&settings, &game_files.snapshot()))
    })
    .await
}

#[tauri::command]
async fn app_background_png_data_url(
    game_files: tauri::State<'_, GameFilesState>,
    id: String,
) -> Result<String, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        let is_custom = id.trim().to_ascii_lowercase().starts_with("custom_");
        if !is_custom && !layout.geometry_dash_found() {
            return Err(
                "Geometry Dash is not configured. Open Settings and set or detect the install path."
                    .to_string(),
            );
        }
        app_background_png_data_url_core(&layout.resources, &layout.root, &id)
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn add_custom_app_background(
    game_files: tauri::State<'_, GameFilesState>,
    source_path: String,
) -> Result<AppSettingsView, String> {
    let game_files = game_files.inner().clone();
    run_blocking(move || {
        let path = std::path::PathBuf::from(source_path);
        add_custom_app_background_core(&path).map_err(|err| err.to_string())?;
        let settings = load_settings();
        Ok(settings_view(&settings, &game_files.snapshot()))
    })
    .await
}

#[tauri::command]
async fn remove_custom_app_background(
    game_files: tauri::State<'_, GameFilesState>,
    id: String,
) -> Result<AppSettingsView, String> {
    let game_files = game_files.inner().clone();
    run_blocking(move || {
        let settings = remove_custom_app_background_core(&id).map_err(|err| err.to_string())?;
        Ok(settings_view(&settings, &game_files.snapshot()))
    })
    .await
}

#[tauri::command]
async fn regenerate_sprite_index(
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<u32, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        crate::core::sprite_index::regenerate_indexed_sheets(&layout)
            .map(|n| n as u32)
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn save_app_settings(
    game_files: tauri::State<'_, GameFilesState>,
    request: SaveAppSettingsRequest,
) -> Result<AppSettingsView, String> {
    let game_files = game_files.inner().clone();
    run_blocking(move || save_settings_and_refresh(&game_files, request)).await
}

#[tauri::command]
async fn set_geometry_dash_dir(
    game_files: tauri::State<'_, GameFilesState>,
    path: String,
) -> Result<AppSettingsView, String> {
    let game_files = game_files.inner().clone();
    run_blocking(move || {
        save_settings_and_refresh(
            &game_files,
            SaveAppSettingsRequest {
                geometry_dash_dir: Some(path),
                clear_geometry_dash_dir: false,
                default_sheet_concurrency: None,
                theme: None,
                language: None,
                app_background: None,
                app_background_opacity: None,
                onboarding_version: None,
                backup_before_pack_changes: None,
                pack_backup_modes: None,
                clear_image_editor_app: false,
            },
        )
    })
    .await
}

#[tauri::command]
async fn clear_geometry_dash_dir(
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<AppSettingsView, String> {
    let game_files = game_files.inner().clone();
    run_blocking(move || {
        save_settings_and_refresh(
            &game_files,
            SaveAppSettingsRequest {
                geometry_dash_dir: None,
                clear_geometry_dash_dir: true,
                default_sheet_concurrency: None,
                theme: None,
                language: None,
                app_background: None,
                app_background_opacity: None,
                onboarding_version: None,
                backup_before_pack_changes: None,
                pack_backup_modes: None,
                clear_image_editor_app: false,
            },
        )
    })
    .await
}

#[tauri::command]
fn android_check_all_files_access(
    access: tauri::State<'_, crate::android_storage::AndroidStorageAccess<tauri::Wry>>,
) -> Result<bool, String> {
    access.check_all_files_access()
}

#[tauri::command]
fn android_get_storage_status(
    access: tauri::State<'_, crate::android_storage::AndroidStorageAccess<tauri::Wry>>,
) -> Result<crate::android_storage::AndroidStorageStatus, String> {
    access.get_storage_status()
}

#[tauri::command]
fn android_request_all_files_access(
    access: tauri::State<'_, crate::android_storage::AndroidStorageAccess<tauri::Wry>>,
) -> Result<(), String> {
    access.request_all_files_access()
}

#[tauri::command]
fn android_probe_geode_paths() -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        let paths = crate::core::game_files::probe_android_geode_paths();
        return serde_json::to_value(paths).map_err(|err| err.to_string());
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(serde_json::json!([]))
    }
}

#[tauri::command]
fn android_pick_folder(
    access: tauri::State<'_, crate::android_storage::AndroidStorageAccess<tauri::Wry>>,
    import_to_sandbox: Option<bool>,
) -> Result<Option<String>, String> {
    access.pick_folder(import_to_sandbox.unwrap_or(false))
}

#[tauri::command]
fn android_pick_file(
    access: tauri::State<'_, crate::android_storage::AndroidStorageAccess<tauri::Wry>>,
    extensions: Option<Vec<String>>,
) -> Result<Option<String>, String> {
    access.pick_file(extensions)
}

#[tauri::command]
fn android_save_file(
    access: tauri::State<'_, crate::android_storage::AndroidStorageAccess<tauri::Wry>>,
    default_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<crate::android_storage::AndroidSavePick, String> {
    access.save_file(default_name, extensions)
}

#[tauri::command]
fn android_commit_save(
    access: tauri::State<'_, crate::android_storage::AndroidStorageAccess<tauri::Wry>>,
    source_path: String,
) -> Result<(), String> {
    access.commit_save(source_path)
}

#[tauri::command]
async fn android_check_app_update(app: AppHandle) -> Result<serde_json::Value, String> {
    crate::android_apk_update::check_app_update(app).await
}

#[tauri::command]
async fn android_download_app_update(
    app: AppHandle,
    url: String,
    sha256: String,
) -> Result<serde_json::Value, String> {
    crate::android_apk_update::download_app_update(app, url, sha256).await
}

#[tauri::command]
fn android_install_app_update(
    access: tauri::State<'_, crate::android_apk_update::AndroidApkUpdate<tauri::Wry>>,
    path: String,
) -> Result<(), String> {
    access.install_apk(path)
}

#[tauri::command]
fn android_can_install_packages(
    access: tauri::State<'_, crate::android_apk_update::AndroidApkUpdate<tauri::Wry>>,
) -> Result<bool, String> {
    access.can_install_packages()
}

#[tauri::command]
fn android_open_install_permission_settings(
    access: tauri::State<'_, crate::android_apk_update::AndroidApkUpdate<tauri::Wry>>,
) -> Result<(), String> {
    access.open_install_permission_settings()
}

#[tauri::command]
async fn redetect_geometry_dash_dir(
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<AppSettingsView, String> {
    let game_files = game_files.inner().clone();
    run_blocking(move || {
        invalidate_geometry_dash_detection_cache();
        save_settings_and_refresh(
            &game_files,
            SaveAppSettingsRequest {
                geometry_dash_dir: None,
                clear_geometry_dash_dir: true,
                default_sheet_concurrency: None,
                theme: None,
                language: None,
                app_background: None,
                app_background_opacity: None,
                onboarding_version: None,
                backup_before_pack_changes: None,
                pack_backup_modes: None,
                clear_image_editor_app: false,
            },
        )
    })
    .await
}

#[tauri::command]
fn open_path_in_os(
    app: AppHandle,
    game_files: tauri::State<'_, GameFilesState>,
    path: String,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;

    let target =
        crate::core::safe_fs::parse_user_absolute_path(&path).map_err(|err| err.to_string())?;
    let layout = game_files.snapshot();
    let root = crate::core::game_files::resolve_game_files_root();
    std::fs::create_dir_all(&root)
        .map_err(|err| format!("failed to ensure game-files root exists: {err}"))?;

    // Allow game-files root, GD install + Geode config/mods, and the user save root.
    let allowed_roots: Vec<std::path::PathBuf> = {
        let mut roots = vec![root];
        if layout.geometry_dash_found() {
            let gd = layout.geometry_dash_dir.clone();
            let config = layout.geode_config();
            let mods = layout.geode_mods();
            let packs = layout.texture_loader_packs();
            let _ = std::fs::create_dir_all(&config);
            let _ = std::fs::create_dir_all(&mods);
            let _ = std::fs::create_dir_all(&packs);
            roots.push(gd);
            roots.push(config);
            roots.push(mods);
        }
        if let Ok(save_dir) =
            crate::core::game_files::geode_user_data::resolve_geometry_dash_save_dir()
        {
            let _ = std::fs::create_dir_all(&save_dir);
            roots.push(save_dir);
        }
        roots
    };

    let mut target_canon = None;
    let mut last_err = None;
    for allowed in &allowed_roots {
        match crate::core::safe_fs::ensure_canonical_under_root(&target, allowed) {
            Ok(canon) => {
                target_canon = Some(canon);
                break;
            }
            Err(err) => last_err = Some(err),
        }
    }
    let denied_msg = "Only directories under the Texture Manager game-files folder, Geometry Dash install, Geode config/mods, or save folder can be opened.";
    let target_canon = target_canon.ok_or_else(|| {
        last_err
            .map(|err| err.to_string())
            .unwrap_or_else(|| denied_msg.to_string())
    })?;
    if !target_canon.is_dir() {
        return Err(denied_msg.to_string());
    }

    app.opener()
        .open_path(target_canon.to_string_lossy().as_ref(), None::<&str>)
        .map_err(|err| format!("Failed to open path: {err}"))
}

#[tauri::command]
fn validate_operation_request(request: OperationRequest) -> Result<String, String> {
    let plan = build_operation_plan(request).map_err(|err| err.to_string())?;
    serde_json::to_string(&plan).map_err(|err| err.to_string())
}

/// Shared cancel flag for the blocking operation worker (see `cancel_operation`).
#[derive(Clone, Default)]
pub struct OperationCancel(Arc<AtomicBool>);

impl OperationCancel {
    fn prepare_run(&self) {
        self.0.store(false, Ordering::SeqCst);
    }

    fn token(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.0)
    }

    fn request_cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }
}

#[tauri::command]
fn cancel_operation(cancel: tauri::State<'_, OperationCancel>) {
    cancel.request_cancel();
}

/// Async + `run_blocking` (PERF-11): Tauri runs sync commands on the main thread, and the
/// Android import copies a whole picked folder, which froze the window.
#[tauri::command]
async fn import_user_path(source_path: String) -> Result<String, String> {
    run_blocking(move || {
        import_user_path_core(&source_path)
            .map(|path| path.to_string_lossy().into_owned())
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
fn allocate_output_dir(tool_id: String) -> Result<String, String> {
    allocate_output_dir_core(&tool_id)
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(|err| err.to_string())
}

/// Async + `run_blocking` (PERF-11): zipping a large output folder took seconds on the main
/// thread, which froze the window.
#[tauri::command]
async fn export_directory_as_zip(source_dir: String, zip_path: String) -> Result<(), String> {
    run_blocking(move || {
        export_directory_as_zip_core(&source_dir, &zip_path).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn run_operation(
    app: AppHandle,
    cancel: tauri::State<'_, OperationCancel>,
    game_files: tauri::State<'_, GameFilesState>,
    request: OperationRequest,
) -> Result<OperationReport, String> {
    cancel.prepare_run();
    let cancel_flag = cancel.token();
    let plan = build_operation_plan(request).map_err(|err| err.to_string())?;
    let layout = game_files.snapshot();
    let (on_progress, flush_progress) = throttled_progress_emitter(
        app.clone(),
        "operation-progress",
        operation_progress_must_send,
    );
    tauri::async_runtime::spawn_blocking(move || {
        let backup = load_settings().backs_up_before(plan.kind.clone());
        let result = run_plan_with_pack_backup(&plan, backup, &layout, on_progress, cancel_flag);
        flush_progress();
        result
    })
    .await
    .map_err(|err| format!("blocking task join: {err}"))?
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn icon_editor_sheet_info(plist_path: String) -> Result<IconEditorSheetInfo, String> {
    run_blocking(move || {
        icon_editor_sheet_info_core(std::path::Path::new(&plist_path))
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_save_plist(
    plist_path: String,
    updates: Vec<IconEditorFrameUpdate>,
    removed_frame_names: Option<Vec<String>>,
    frame_texture_updates: Option<Vec<IconEditorFrameTextureUpdate>>,
) -> Result<(), String> {
    run_blocking(move || {
        let removed = removed_frame_names.unwrap_or_default();
        let texture_updates = frame_texture_updates.unwrap_or_default();
        icon_editor_save_plist_core(
            std::path::Path::new(&plist_path),
            &updates,
            removed.as_slice(),
            texture_updates.as_slice(),
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_import_frame(
    plist_path: String,
    frame_name: String,
    texture_path: String,
) -> Result<(), String> {
    run_blocking(move || {
        icon_editor_import_frame_core(
            std::path::Path::new(&plist_path),
            frame_name.as_str(),
            std::path::Path::new(&texture_path),
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_rotate_frame(
    plist_path: String,
    frame_name: String,
    direction: String,
) -> Result<(), String> {
    run_blocking(move || {
        icon_editor_rotate_frame_core(
            std::path::Path::new(&plist_path),
            frame_name.as_str(),
            direction.as_str(),
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_add_frame(
    plist_path: String,
    frame_name: String,
    texture_path: String,
) -> Result<(), String> {
    run_blocking(move || {
        icon_editor_add_frame_core(
            std::path::Path::new(&plist_path),
            frame_name.as_str(),
            std::path::Path::new(&texture_path),
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_extract_frames(
    plist_path: String,
) -> Result<Vec<IconEditorExtractedFrame>, String> {
    run_blocking(move || {
        icon_editor_extract_frames_core(std::path::Path::new(&plist_path))
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_rename_sheet(
    plist_path: String,
    new_stem: String,
) -> Result<IconEditorRenameResult, String> {
    run_blocking(move || {
        icon_editor_rename_sheet_core(std::path::Path::new(&plist_path), new_stem.as_str())
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_swap_rename_sheet(
    plist_path: String,
    new_stem: String,
) -> Result<IconEditorRenameResult, String> {
    run_blocking(move || {
        icon_editor_swap_rename_sheet_core(std::path::Path::new(&plist_path), new_stem.as_str())
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_create_sheet(
    plist_path: String,
    updates: Vec<IconEditorFrameUpdate>,
    frame_texture_updates: Option<Vec<IconEditorFrameTextureUpdate>>,
) -> Result<IconEditorRenameResult, String> {
    run_blocking(move || {
        let texture_updates = frame_texture_updates.unwrap_or_default();
        icon_editor_create_sheet_core(
            std::path::Path::new(&plist_path),
            &updates,
            texture_updates.as_slice(),
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_copy_sheet(
    plist_path: String,
    dest_plist_path: String,
    updates: Vec<IconEditorFrameUpdate>,
    removed_frame_names: Option<Vec<String>>,
    frame_texture_updates: Option<Vec<IconEditorFrameTextureUpdate>>,
) -> Result<IconEditorRenameResult, String> {
    run_blocking(move || {
        let removed = removed_frame_names.unwrap_or_default();
        let texture_updates = frame_texture_updates.unwrap_or_default();
        icon_editor_copy_sheet_core(
            std::path::Path::new(&plist_path),
            std::path::Path::new(&dest_plist_path),
            &updates,
            removed.as_slice(),
            texture_updates.as_slice(),
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_png_data_url(texture_path: String) -> Result<String, String> {
    run_blocking(move || {
        icon_editor_png_data_url_core(std::path::Path::new(&texture_path))
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn icon_editor_save_png_data_url(
    output_path: String,
    png_data_url: String,
) -> Result<(), String> {
    run_blocking(move || {
        icon_editor_save_png_data_url_core(
            std::path::Path::new(&output_path),
            png_data_url.as_str(),
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn particle_editor_open(path: String) -> Result<ParticleOpenResult, String> {
    run_blocking(move || particle_editor_open_core(&path).map_err(|err| err.to_string())).await
}

#[tauri::command]
async fn particle_editor_save(request: ParticleSaveRequest) -> Result<(), String> {
    run_blocking(move || particle_editor_save_core(request).map_err(|err| err.to_string())).await
}

#[tauri::command]
async fn particle_editor_load_texture(path: String) -> Result<String, String> {
    run_blocking(move || particle_editor_load_texture_core(&path).map_err(|err| err.to_string()))
        .await
}

#[tauri::command]
fn get_game_files_layout(game_files: tauri::State<'_, GameFilesState>) -> GameFilesLayoutDto {
    game_files.snapshot().to_dto()
}

#[tauri::command]
async fn discover_pack_install(
    game_files: tauri::State<'_, GameFilesState>,
    path: String,
) -> Result<InstallPlan, String> {
    let layout = game_files.snapshot();
    run_blocking(move || discover_pack_install_core(&path, &layout).map_err(|err| err.to_string()))
        .await
}

#[tauri::command]
async fn install_pack_plan(
    app: AppHandle,
    game_files: tauri::State<'_, GameFilesState>,
    plan: InstallPlan,
    unit_ids: Vec<String>,
    options: Option<InstallPackOptions>,
) -> Result<InstallPackResult, String> {
    let layout = game_files.snapshot();
    let options = options.unwrap_or_default();
    let (on_progress, flush_progress) = throttled_progress_emitter(
        app.clone(),
        "pack-install-progress",
        pack_install_progress_must_send,
    );
    run_blocking(move || {
        let result = install_pack_plan_core(&plan, &unit_ids, &layout, &options, on_progress);
        flush_progress();
        result.map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn create_texture_pack(
    game_files: tauri::State<'_, GameFilesState>,
    folder_name: String,
    metadata: PackMetadata,
    pack_png_path: Option<String>,
    source_dir: Option<String>,
) -> Result<CreateTexturePackResult, String> {
    let layout = game_files.snapshot();
    let request = CreateTexturePackRequest {
        folder_name,
        metadata,
        pack_png_path,
        source_dir,
    };
    run_blocking(move || create_texture_pack_core(&request, &layout).map_err(|err| err.to_string()))
        .await
}

#[tauri::command]
async fn read_pack_metadata(pack_dir: String) -> Result<ReadPackMetadataResult, String> {
    run_blocking(move || read_pack_metadata_core(&pack_dir).map_err(|err| err.to_string())).await
}

#[tauri::command]
async fn cleanup_pack_install_temp(
    game_files: tauri::State<'_, GameFilesState>,
    temp_dir: String,
) -> Result<(), String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        cleanup_pack_install_temp_core(&temp_dir, &layout).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn list_installed_packs(
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<Vec<InstalledPackSummary>, String> {
    let layout = game_files.snapshot();
    run_blocking(move || list_installed_packs_core(&layout).map_err(|err| err.to_string())).await
}

#[tauri::command]
async fn pack_png_data_url_from_dir(pack_dir: String) -> Result<Option<String>, String> {
    run_blocking(move || {
        pack_png_data_url_from_dir_core(pack_dir.as_str()).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn browse_pack_sprites(
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
) -> Result<PackSprites, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        browse_pack_sprites_core(&pack_dir, &layout).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn pack_sprite_thumbs(
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
    sprites: Vec<PackSpriteRef>,
) -> Result<Vec<Option<String>>, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        pack_sprite_thumbs_core(&pack_dir, &sprites, &layout).map_err(|err| err.to_string())
    })
    .await
}

/// The listing again when a file of the pack changed since the last one, otherwise `None`.
#[tauri::command]
async fn refresh_pack_browser(
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
) -> Result<Option<PackSprites>, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        refresh_pack_browser_core(&pack_dir, &layout).map_err(|err| err.to_string())
    })
    .await
}

/// The library pack that a folder is, or lies in. `run_operation` asks the same question before
/// it backs up a pack, so a tool page shows that choice exactly when it counts.
#[tauri::command]
async fn library_pack_of_folder(
    game_files: tauri::State<'_, GameFilesState>,
    dir: String,
) -> Result<Option<String>, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        Ok(
            installed_pack_containing(std::path::Path::new(dir.trim()), &layout)
                .map(|pack| pack.to_string_lossy().into_owned()),
        )
    })
    .await
}

/// Returns the path of the PNG, which can differ from `output_path` by an added `.png`.
#[tauri::command]
async fn save_pack_sprite(
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
    sprite: PackSpriteRef,
    output_path: String,
) -> Result<String, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        save_pack_sprite_core(&pack_dir, &sprite, &output_path, &layout)
            .map(|path| path.to_string_lossy().into_owned())
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn close_pack_browser() -> Result<(), String> {
    run_blocking(|| {
        close_pack_browser_core();
        Ok(())
    })
    .await
}

/// Returns the path of the zip, which can differ from `zip_path` by an added `.zip`.
#[tauri::command]
async fn export_installed_pack_zip(
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
    zip_path: String,
) -> Result<String, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        export_installed_pack_zip_core(&pack_dir, &zip_path, &layout)
            .map(|path| path.to_string_lossy().into_owned())
            .map_err(|err| err.to_string())
    })
    .await
}

/// Returns the new pack. Its name can differ from `name` by an added number.
#[tauri::command]
async fn duplicate_installed_pack(
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
    name: String,
) -> Result<InstalledPackSummary, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        duplicate_installed_pack_core(&pack_dir, &name, &layout).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn update_installed_pack_metadata(
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
    metadata: PackMetadata,
    update_pack_png: bool,
    pack_png_path: Option<String>,
) -> Result<ReadPackMetadataResult, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        update_installed_pack_metadata_core(
            &pack_dir,
            &metadata,
            update_pack_png,
            pack_png_path.as_deref(),
            &layout,
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn read_texture_loader_applied(
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<ReadTextureLoaderAppliedResult, String> {
    let layout = game_files.snapshot();
    run_blocking(move || read_texture_loader_applied_core(&layout).map_err(|err| err.to_string()))
        .await
}

#[tauri::command]
async fn write_texture_loader_applied(
    game_files: tauri::State<'_, GameFilesState>,
    request: WriteTextureLoaderAppliedRequest,
) -> Result<(), String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        write_texture_loader_applied_core(&layout, &request).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn delete_installed_pack(
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
) -> Result<(), String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        delete_installed_pack_core(&pack_dir, &layout).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn run_pack_operation(
    app: AppHandle,
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
    kind: PackOperationKind,
    options: Option<RunPackOperationOptions>,
) -> Result<RunPackOperationResult, String> {
    let layout = game_files.snapshot();
    let options = options.unwrap_or_default();
    let (on_progress, flush_progress) = throttled_progress_emitter(
        app.clone(),
        "pack-install-progress",
        pack_install_progress_must_send,
    );
    run_blocking(move || {
        let backup = load_settings().backs_up_before(kind);
        let result =
            run_pack_operation_core(&pack_dir, kind, &options, backup, &layout, on_progress);
        flush_progress();
        result.map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn restore_previous_pack_version(
    game_files: tauri::State<'_, GameFilesState>,
    pack_dir: String,
) -> Result<(), String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        restore_previous_pack_version_core(&pack_dir, &layout).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn geode_buttons_target_index_cmd(
    game_files: tauri::State<'_, GameFilesState>,
    plist_path: String,
    use_game_files_cache: bool,
) -> Result<Vec<GeodeButtonsTargetGroup>, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        if use_game_files_cache && !layout.geometry_dash_found() {
            return Err(
                "Geometry Dash is not configured. Open Settings and set or detect the install path."
                    .to_string(),
            );
        }
        let plist = crate::core::safe_fs::parse_user_absolute_path(&plist_path)
            .map_err(|err| err.to_string())?;
        geode_buttons_target_index(&plist, &layout, use_game_files_cache)
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn geode_buttons_autoselect_plist_cmd(
    game_files: tauri::State<'_, GameFilesState>,
    input_dir: String,
) -> Result<Option<String>, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        let trimmed = input_dir.trim();
        if !trimmed.is_empty() {
            let dir = crate::core::safe_fs::parse_user_absolute_path(trimmed)
                .map_err(|err| err.to_string())?;
            if let Some(path) = resolve_geode_buttons_plist(&dir).map_err(|err| err.to_string())? {
                return Ok(Some(path));
            }
        }
        if !layout.geometry_dash_found() {
            return Ok(None);
        }
        Ok(resolve_geode_buttons_default_sheet(&layout)
            .map_err(|err| err.to_string())?
            .map(|pair| pair.plist_path.to_string_lossy().to_string()))
    })
    .await
}

#[tauri::command]
fn geode_buttons_default_input_dir_cmd(game_files: tauri::State<'_, GameFilesState>) -> String {
    resolve_geode_buttons_default_input_dir(&game_files.snapshot())
}

#[tauri::command]
async fn menu_recolor_default_input_cmd(
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<Option<MenuRecolorDefaultInput>, String> {
    let layout = game_files.snapshot();
    run_blocking(move || ensure_menu_recolor_default_input(&layout).map_err(|err| err.to_string()))
        .await
}

#[tauri::command]
async fn menu_recolor_discover_cmd(input_dir: String) -> Result<Vec<DiscoveredSprite>, String> {
    run_blocking(move || {
        let path = crate::core::safe_fs::parse_user_absolute_path(&input_dir)
            .map_err(|err| err.to_string())?;
        discover_menu_sprites(&path).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn menu_recolor_thumbs_cmd(
    input_dir: String,
    sprite_ids: Vec<String>,
) -> Result<Vec<MenuRecolorThumb>, String> {
    run_blocking(move || {
        let path = crate::core::safe_fs::parse_user_absolute_path(&input_dir)
            .map_err(|err| err.to_string())?;
        menu_recolor_thumbs(&path, &sprite_ids).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn geode_buttons_template_preview_data_url_cmd(path: String) -> Result<String, String> {
    run_blocking(move || {
        geode_buttons_template_preview_data_url(path.as_str()).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn generate_icon_glow_cmd(
    png_data_url: String,
    thickness: u32,
    color: Option<String>,
) -> Result<String, String> {
    run_blocking(move || {
        generate_icon_glow_data_url(png_data_url.as_str(), thickness, color.as_deref())
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn glow_maker_preview_cmd(
    options: GlowMakerOptions,
    refresh: Option<bool>,
    icon_plist_path: Option<String>,
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<String, String> {
    let layout = game_files.snapshot();
    let refresh = refresh.unwrap_or(false);
    run_blocking(move || {
        glow_maker_preview_data_url(&layout, &options, refresh, icon_plist_path.as_deref())
            .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn mass_fx_preview_cmd(
    input_dir: String,
    options: MassFxOptions,
    refresh: Option<bool>,
    include_before: Option<bool>,
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<MassFxPreview, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        // The same checks a run makes on its input folder.
        let input = crate::core::safe_fs::parse_user_absolute_path(&input_dir)
            .map_err(|err| err.to_string())?;
        crate::core::safe_fs::ensure_user_directory_path(&input).map_err(|err| err.to_string())?;
        let options = normalize_mass_fx_options(options).map_err(|err| err.to_string())?;
        // The pictures without the style are left out only for a view that says it has no use
        // for them.
        mass_fx_preview_of(
            &input,
            &options,
            refresh.unwrap_or(false),
            &layout,
            include_before.unwrap_or(true),
        )
        .map_err(|err| err.to_string())
    })
    .await
}

/// Icon FX. No file of the icon is touched: it is `sprites`, or the sprites an earlier answer named
/// with `token`.
#[tauri::command]
async fn icon_fx_draw_cmd(
    sprites: Option<Vec<IconFxSprite>>,
    token: Option<String>,
    options: MassFxOptions,
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<IconFxAnswer, String> {
    let root = game_files.snapshot().root;
    run_blocking(move || {
        let options = normalize_icon_fx_options(options).map_err(|err| err.to_string())?;
        draw_icon_fx(sprites.as_deref(), token.as_deref(), &options, &root)
            .map_err(|err| err.to_string())
    })
    .await
}

/// The patterns the user added for Mass FX and Icon FX, with a small picture of each.
#[tauri::command]
async fn custom_patterns_list_cmd(
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<Vec<CustomPattern>, String> {
    let root = game_files.snapshot().root;
    run_blocking(move || Ok(custom_patterns::list(&root))).await
}

/// Adds the picture the user picked as a pattern.
#[tauri::command]
async fn custom_pattern_add_cmd(
    game_files: tauri::State<'_, GameFilesState>,
    source_path: String,
) -> Result<CustomPattern, String> {
    let root = game_files.snapshot().root;
    run_blocking(move || {
        let source = crate::core::safe_fs::parse_user_absolute_path(&source_path)
            .map_err(|err| err.to_string())?;
        custom_patterns::add(&root, &source).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn custom_pattern_remove_cmd(
    game_files: tauri::State<'_, GameFilesState>,
    id: String,
) -> Result<(), String> {
    let root = game_files.snapshot().root;
    run_blocking(move || custom_patterns::remove(&root, &id).map_err(|err| err.to_string())).await
}

#[tauri::command]
async fn particle_editor_preview_icon_cmd(
    refresh: Option<bool>,
    kind: Option<String>,
    icon_plist_path: Option<String>,
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<ParticlePreviewSprite, String> {
    let layout = game_files.snapshot();
    let refresh = refresh.unwrap_or(false);
    run_blocking(move || {
        random_uhd_icon_preview_data_url(
            &layout,
            refresh,
            kind.as_deref(),
            icon_plist_path.as_deref(),
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn particle_editor_sheet_frame_cmd(
    sheet_stem: String,
    frame_name: String,
    game_files: tauri::State<'_, GameFilesState>,
) -> Result<ParticlePreviewSprite, String> {
    let layout = game_files.snapshot();
    run_blocking(move || {
        particle_editor_sheet_frame_data_url(&layout, &sheet_stem, &frame_name)
            .map_err(|err| err.to_string())
    })
    .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_process::init())
            .plugin(tauri_plugin_updater::Builder::new().build());
    }

    // Menu Maker's, Font Maker's and Showcase's engines are desktop only; their commands answer
    // so on a phone.
    // ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md
    #[cfg(desktop)]
    {
        builder = builder.manage(crate::core::menu_maker::api::MenuMakerSession::default());
        builder = builder.manage(crate::core::font_maker::api::FontMakerSession::default());
        builder = builder.manage(crate::core::showcase::api::ShowcaseSession::default());
    }

    builder
        .manage(crate::core::audio::session::AudioSession::default())
        .plugin(crate::android_storage::init())
        .plugin(crate::android_apk_update::init())
        .setup(|app| {
            #[cfg(target_os = "android")]
            {
                if let Ok(dir) = app.path().app_data_dir() {
                    crate::core::game_files::set_game_files_root_override(dir.join("game-files"));
                }
            }
            let layout = bootstrap_game_files().map_err(|err| err.to_string())?;
            app.manage(GameFilesState::new(layout));
            // Window starts hidden so bootstrap / Steam detection never flash a blank frame.
            #[cfg(desktop)]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
            Ok(())
        })
        .manage(OperationCancel::default())
        // ADR-003: batch run_operation vs dedicated invokes. See docs/adrs/003-batch-vs-dedicated-invokes.md
        .invoke_handler(tauri::generate_handler![
            get_phase_defaults,
            get_app_settings,
            app_background_png_data_url,
            add_custom_app_background,
            remove_custom_app_background,
            regenerate_sprite_index,
            save_app_settings,
            set_geometry_dash_dir,
            clear_geometry_dash_dir,
            redetect_geometry_dash_dir,
            android_check_all_files_access,
            android_get_storage_status,
            android_request_all_files_access,
            android_probe_geode_paths,
            android_pick_folder,
            android_pick_file,
            android_save_file,
            android_commit_save,
            android_check_app_update,
            android_download_app_update,
            android_install_app_update,
            android_can_install_packages,
            android_open_install_permission_settings,
            open_path_in_os,
            get_game_files_layout,
            discover_pack_install,
            install_pack_plan,
            create_texture_pack,
            read_pack_metadata,
            cleanup_pack_install_temp,
            list_installed_packs,
            pack_png_data_url_from_dir,
            browse_pack_sprites,
            pack_sprite_thumbs,
            refresh_pack_browser,
            save_pack_sprite,
            close_pack_browser,
            library_pack_of_folder,
            #[cfg(desktop)]
            image_editor_commands::list_image_editors,
            #[cfg(desktop)]
            image_editor_commands::open_pack_image,
            #[cfg(desktop)]
            image_editor_commands::choose_image_editor,
            export_installed_pack_zip,
            duplicate_installed_pack,
            restore_previous_pack_version,
            update_installed_pack_metadata,
            delete_installed_pack,
            run_pack_operation,
            read_texture_loader_applied,
            write_texture_loader_applied,
            validate_operation_request,
            run_operation,
            cancel_operation,
            import_user_path,
            allocate_output_dir,
            export_directory_as_zip,
            geode_buttons_target_index_cmd,
            geode_buttons_autoselect_plist_cmd,
            geode_buttons_default_input_dir_cmd,
            geode_buttons_template_preview_data_url_cmd,
            menu_recolor_default_input_cmd,
            menu_recolor_discover_cmd,
            menu_recolor_thumbs_cmd,
            generate_icon_glow_cmd,
            glow_maker_preview_cmd,
            mass_fx_preview_cmd,
            icon_fx_draw_cmd,
            custom_patterns_list_cmd,
            custom_pattern_add_cmd,
            custom_pattern_remove_cmd,
            particle_editor_preview_icon_cmd,
            particle_editor_sheet_frame_cmd,
            icon_editor_sheet_info,
            icon_editor_save_plist,
            icon_editor_create_sheet,
            icon_editor_import_frame,
            icon_editor_rotate_frame,
            icon_editor_add_frame,
            icon_editor_extract_frames,
            icon_editor_rename_sheet,
            icon_editor_swap_rename_sheet,
            icon_editor_copy_sheet,
            icon_editor_png_data_url,
            icon_editor_save_png_data_url,
            particle_editor_open,
            particle_editor_save,
            particle_editor_load_texture,
            font_maker_commands::font_maker_info,
            font_maker_commands::font_maker_new_session,
            font_maker_commands::font_maker_slot_entry,
            font_maker_commands::font_maker_preview,
            font_maker_commands::font_maker_recent_configs,
            font_maker_commands::font_maker_forget_recent,
            font_maker_commands::font_maker_open_config,
            font_maker_commands::font_maker_save_config,
            font_maker_commands::font_maker_generate,
            font_maker_commands::font_maker_cancel,
            menu_maker_commands::menu_maker_catalog,
            menu_maker_commands::menu_maker_geode_kinds,
            menu_maker_commands::menu_maker_symbol_library,
            menu_maker_commands::menu_maker_preset_data,
            menu_maker_commands::menu_maker_preset_symbols,
            menu_maker_commands::menu_maker_symbol_svgs,
            menu_maker_commands::menu_maker_symbol_license,
            menu_maker_commands::menu_maker_fonts,
            menu_maker_commands::menu_maker_new_project,
            menu_maker_commands::menu_maker_list_projects,
            menu_maker_commands::menu_maker_load_project,
            menu_maker_commands::menu_maker_save_project,
            menu_maker_commands::menu_maker_delete_project,
            menu_maker_commands::menu_maker_apply_preset,
            menu_maker_commands::menu_maker_reset_symbols,
            menu_maker_commands::menu_maker_resolve,
            menu_maker_commands::menu_maker_preview,
            menu_maker_commands::menu_maker_original_sprites,
            menu_maker_commands::menu_maker_library_list,
            menu_maker_commands::menu_maker_library_import,
            menu_maker_commands::menu_maker_library_update,
            menu_maker_commands::menu_maker_library_remove,
            menu_maker_commands::menu_maker_library_preview,
            menu_maker_commands::menu_maker_styles_list,
            menu_maker_commands::menu_maker_style_save,
            menu_maker_commands::menu_maker_style_delete,
            menu_maker_commands::menu_maker_style_export,
            menu_maker_commands::menu_maker_style_import,
            menu_maker_commands::menu_maker_style_to_stack,
            menu_maker_commands::menu_maker_describe_source,
            menu_maker_commands::menu_maker_discover_geode,
            menu_maker_commands::menu_maker_credits_preview,
            menu_maker_commands::menu_maker_generate,
            menu_maker_commands::menu_maker_cancel,
            audio_commands::audio_scan_pack,
            audio_commands::audio_measure_file,
            audio_commands::audio_analyze,
            audio_commands::audio_waveform,
            audio_commands::audio_pcm,
            audio_commands::audio_write,
            audio_commands::audio_cancel_write,
            audio_commands::audio_release,
            showcase_commands::showcase_begin,
            showcase_commands::showcase_scan,
            showcase_commands::showcase_preview,
            showcase_commands::showcase_export,
            showcase_commands::showcase_open_folder,
            showcase_commands::showcase_cancel,
            showcase_commands::showcase_close
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
