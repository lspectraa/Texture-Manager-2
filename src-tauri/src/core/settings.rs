use std::fs;
use std::path::{Path, PathBuf};

use rand::RngExt;
use serde::{Deserialize, Serialize};

use crate::core::contracts::OperationKind;
use crate::core::dir_entry::is_file;
use crate::core::errors::AppError;
use crate::core::game_files::{
    detect_geometry_dash_dir, looks_like_geometry_dash_dir, normalize_geometry_dash_user_path,
    resolve_game_files_root, GameFilesLayout,
};
use crate::core::image_io::save_dynamic_png_fast;
use crate::core::safe_fs::{
    ensure_readable_image_file, ensure_user_absolute_path, is_safe_path_segment,
    png_file_to_data_url, shorten_path_for_display,
};

const SETTINGS_FILE_NAME: &str = "settings.json";
const DEFAULT_SHEET_CONCURRENCY: u32 = 5;
const DEFAULT_LANGUAGE: &str = "en";
/// Keep in sync with frontend `AppLanguage` / `APP_LANGUAGES`.
const SUPPORTED_LANGUAGES: &[&str] = &["en", "es", "ru", "pt", "de", "fr", "zh", "ko", "ja", "vi"];
/// Default: pick a discovered `game_bg_*` once per frontend session.
const DEFAULT_APP_BACKGROUND: &str = "random";
const DEFAULT_APP_BACKGROUND_OPACITY: f32 = 0.75;
const MIN_APP_BACKGROUND_OPACITY: f32 = 0.1;
const MAX_APP_BACKGROUND_OPACITY: f32 = 1.0;
/// `0` = first-run onboarding incomplete; `1` = current onboarding flow completed.
const DEFAULT_ONBOARDING_VERSION: u32 = 0;
/// On by default: the tools write into the user's pack, and some overwrite its files.
const DEFAULT_BACKUP_BEFORE_PACK_CHANGES: bool = true;
const GAME_BG_PREFIX: &str = "game_bg_";
const GAME_BG_UHD_SUFFIX: &str = "_001-uhd.png";
pub const CUSTOM_BACKGROUNDS_DIR_NAME: &str = "custom-backgrounds";
const CUSTOM_BG_PREFIX: &str = "custom_";
const CUSTOM_BG_SUFFIX: &str = ".png";

fn is_supported_language(value: &str) -> bool {
    SUPPORTED_LANGUAGES
        .iter()
        .any(|code| code.eq_ignore_ascii_case(value))
}

/// Normalize a stored language: blank/unknown → English; supported codes lowercased.
fn normalize_language(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return default_language();
    }
    let primary = trimmed
        .split(['-', '_'])
        .next()
        .unwrap_or(trimmed)
        .to_ascii_lowercase();
    if is_supported_language(&primary) {
        primary
    } else {
        default_language()
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AppTheme {
    Dark,
    Light,
    System,
}

impl Default for AppTheme {
    fn default() -> Self {
        Self::Dark
    }
}

impl AppTheme {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Dark => "dark",
            Self::Light => "light",
            Self::System => "system",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "dark" => Some(Self::Dark),
            "light" => Some(Self::Light),
            "system" => Some(Self::System),
            _ => None,
        }
    }
}

/// Whether one tool saves a copy of a library pack before it writes into it.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PackBackupMode {
    /// As `backup_before_pack_changes` says, also after that is changed.
    #[default]
    Default,
    On,
    Off,
}

impl PackBackupMode {
    fn backs_up(self, global: bool) -> bool {
        match self {
            Self::Default => global,
            Self::On => true,
            Self::Off => false,
        }
    }
}

/// The choice for each tool that can write into a pack of the library, under its name as an
/// [`OperationKind`].
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct PackBackupModes {
    pub convert_to_new_version: PackBackupMode,
    pub porter_splitter: PackBackupMode,
    pub merger: PackBackupMode,
    pub upscaler: PackBackupMode,
    pub randomizer: PackBackupMode,
    pub mass_fx: PackBackupMode,
    pub glow_maker: PackBackupMode,
    pub geode_buttons: PackBackupMode,
    pub menu_recolor: PackBackupMode,
    pub audio: PackBackupMode,
}

/// The choices to change. A tool that is left out keeps its own.
#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SavePackBackupModes {
    pub convert_to_new_version: Option<PackBackupMode>,
    pub porter_splitter: Option<PackBackupMode>,
    pub merger: Option<PackBackupMode>,
    pub upscaler: Option<PackBackupMode>,
    pub randomizer: Option<PackBackupMode>,
    pub mass_fx: Option<PackBackupMode>,
    pub glow_maker: Option<PackBackupMode>,
    pub geode_buttons: Option<PackBackupMode>,
    pub menu_recolor: Option<PackBackupMode>,
    pub audio: Option<PackBackupMode>,
}

impl SavePackBackupModes {
    fn apply_to(self, saved: &mut PackBackupModes) {
        for (choice, mode) in [
            (
                self.convert_to_new_version,
                &mut saved.convert_to_new_version,
            ),
            (self.porter_splitter, &mut saved.porter_splitter),
            (self.merger, &mut saved.merger),
            (self.upscaler, &mut saved.upscaler),
            (self.randomizer, &mut saved.randomizer),
            (self.mass_fx, &mut saved.mass_fx),
            (self.glow_maker, &mut saved.glow_maker),
            (self.geode_buttons, &mut saved.geode_buttons),
            (self.menu_recolor, &mut saved.menu_recolor),
            (self.audio, &mut saved.audio),
        ] {
            if let Some(choice) = choice {
                *mode = choice;
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub geometry_dash_dir: Option<String>,
    #[serde(default = "default_sheet_concurrency")]
    pub default_sheet_concurrency: u32,
    #[serde(default)]
    pub theme: AppTheme,
    #[serde(default = "default_language")]
    pub language: String,
    /// `"random"` (default), a `game_bg_*_001-uhd.png` filename, or a `custom_*.png` id.
    #[serde(default = "default_app_background")]
    pub app_background: String,
    #[serde(default = "default_app_background_opacity")]
    pub app_background_opacity: f32,
    /// Completed first-run onboarding revision. `0` means incomplete.
    #[serde(default = "default_onboarding_version")]
    pub onboarding_version: u32,
    /// Save a copy of a library pack before a tool writes into it.
    #[serde(default = "default_backup_before_pack_changes")]
    pub backup_before_pack_changes: bool,
    /// Tools that do not follow `backup_before_pack_changes`.
    #[serde(default)]
    pub pack_backup_modes: PackBackupModes,
    /// The app the user picked for "Open in…" in the sprite browser, see `image_editors`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_editor_app: Option<String>,
}

fn default_sheet_concurrency() -> u32 {
    DEFAULT_SHEET_CONCURRENCY
}

fn default_language() -> String {
    DEFAULT_LANGUAGE.to_string()
}

fn default_app_background() -> String {
    DEFAULT_APP_BACKGROUND.to_string()
}

fn default_app_background_opacity() -> f32 {
    DEFAULT_APP_BACKGROUND_OPACITY
}

fn default_onboarding_version() -> u32 {
    DEFAULT_ONBOARDING_VERSION
}

fn default_backup_before_pack_changes() -> bool {
    DEFAULT_BACKUP_BEFORE_PACK_CHANGES
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            geometry_dash_dir: None,
            default_sheet_concurrency: DEFAULT_SHEET_CONCURRENCY,
            theme: AppTheme::Dark,
            language: default_language(),
            app_background: default_app_background(),
            app_background_opacity: default_app_background_opacity(),
            onboarding_version: default_onboarding_version(),
            backup_before_pack_changes: default_backup_before_pack_changes(),
            pack_backup_modes: PackBackupModes::default(),
            image_editor_app: None,
        }
    }
}

impl AppSettings {
    /// True when `kind` saves a copy of the pack before it changes it. Every operation that
    /// writes to a pack asks here, so that the choice for one tool holds wherever it runs.
    pub fn backs_up_before(&self, kind: impl Into<OperationKind>) -> bool {
        let modes = &self.pack_backup_modes;
        let mode = match kind.into() {
            OperationKind::ConvertToNewVersion => modes.convert_to_new_version,
            OperationKind::PorterSplitter => modes.porter_splitter,
            OperationKind::Merger => modes.merger,
            OperationKind::Upscaler => modes.upscaler,
            OperationKind::Randomizer => modes.randomizer,
            OperationKind::MassFx => modes.mass_fx,
            OperationKind::GlowMaker => modes.glow_maker,
            OperationKind::GeodeButtons => modes.geode_buttons,
            OperationKind::MenuRecolor => modes.menu_recolor,
            OperationKind::Audio => modes.audio,
            // Split writes to a folder of its own and leaves the pack as it is.
            OperationKind::Splitter => return false,
        };
        mode.backs_up(self.backup_before_pack_changes)
    }

    pub fn clamp(mut self) -> Self {
        self.default_sheet_concurrency = self.default_sheet_concurrency.clamp(1, 64);
        self.language = normalize_language(&self.language);
        let trimmed_bg = self.app_background.trim().to_string();
        if trimmed_bg.is_empty() {
            self.app_background = default_app_background();
        } else {
            self.app_background = trimmed_bg;
        }
        if !self.app_background_opacity.is_finite() {
            self.app_background_opacity = default_app_background_opacity();
        }
        self.app_background_opacity = self
            .app_background_opacity
            .clamp(MIN_APP_BACKGROUND_OPACITY, MAX_APP_BACKGROUND_OPACITY);
        if let Some(path) = self.geometry_dash_dir.as_mut() {
            let trimmed = path.trim().to_string();
            if trimmed.is_empty() {
                self.geometry_dash_dir = None;
            } else {
                *path = trimmed;
            }
        }
        self
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AppBackgroundKind {
    Game,
    Custom,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppBackgroundOption {
    pub id: String,
    pub label: String,
    pub path: String,
    pub kind: AppBackgroundKind,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsView {
    pub geometry_dash_dir: Option<String>,
    pub geometry_dash_resolved: String,
    pub geometry_dash_detected: String,
    pub geometry_dash_found: bool,
    pub geometry_dash_override_active: bool,
    pub default_sheet_concurrency: u32,
    pub theme: String,
    pub language: String,
    pub app_background: String,
    pub app_background_opacity: f32,
    pub onboarding_version: u32,
    pub backup_before_pack_changes: bool,
    pub pack_backup_modes: PackBackupModes,
    pub available_app_backgrounds: Vec<AppBackgroundOption>,
    pub available_custom_app_backgrounds: Vec<AppBackgroundOption>,
    pub game_files_root: String,
    pub split_cache_dir: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveAppSettingsRequest {
    /// When set, replaces the Geometry Dash override (must look like a valid install).
    #[serde(default)]
    pub geometry_dash_dir: Option<String>,
    /// When true, clears any Geometry Dash override and re-detects.
    #[serde(default)]
    pub clear_geometry_dash_dir: bool,
    #[serde(default)]
    pub default_sheet_concurrency: Option<u32>,
    #[serde(default)]
    pub theme: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
    /// `"random"`, a `game_bg_*_001-uhd.png` filename, or a `custom_*.png` id.
    #[serde(default)]
    pub app_background: Option<String>,
    #[serde(default)]
    pub app_background_opacity: Option<f32>,
    #[serde(default)]
    pub onboarding_version: Option<u32>,
    #[serde(default)]
    pub backup_before_pack_changes: Option<bool>,
    #[serde(default)]
    pub pack_backup_modes: Option<SavePackBackupModes>,
    /// Forgets the app picked for "Open in…". Picking one is `choose_image_editor`.
    #[serde(default)]
    pub clear_image_editor_app: bool,
}

pub fn custom_backgrounds_dir(root: &Path) -> PathBuf {
    root.join(CUSTOM_BACKGROUNDS_DIR_NAME)
}

pub fn ensure_custom_backgrounds_dir(root: &Path) -> Result<PathBuf, AppError> {
    let dir = custom_backgrounds_dir(root);
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

pub fn settings_path(root: &Path) -> PathBuf {
    root.join(SETTINGS_FILE_NAME)
}

pub fn load_settings() -> AppSettings {
    let root = resolve_game_files_root();
    load_settings_from_root(&root)
}

pub fn load_settings_from_root(root: &Path) -> AppSettings {
    let path = settings_path(root);
    let Ok(text) = fs::read_to_string(&path) else {
        return AppSettings::default();
    };
    serde_json::from_str::<AppSettings>(&text)
        .unwrap_or_default()
        .clamp()
}

pub fn save_settings(settings: &AppSettings) -> Result<AppSettings, AppError> {
    let root = resolve_game_files_root();
    fs::create_dir_all(&root)?;
    let clamped = settings.clone().clamp();
    let json = serde_json::to_string_pretty(&clamped)
        .map_err(|err| AppError::IoError(format!("failed to serialize settings: {err}")))?;
    fs::write(settings_path(&root), json)?;
    Ok(clamped)
}

/// Discover Geometry Dash `game_bg_{n}_001-uhd.png` files under Resources.
/// Soft-fails to an empty list when the folder is missing or unreadable.
pub fn discover_app_backgrounds(resources_dir: &Path) -> Vec<AppBackgroundOption> {
    let Ok(entries) = fs::read_dir(resources_dir) else {
        return Vec::new();
    };

    let mut options = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !is_game_bg_uhd_filename(name) || !is_file(&entry) {
            continue;
        }
        let label = game_bg_label(name).unwrap_or_else(|| name.to_string());
        options.push(AppBackgroundOption {
            id: name.to_string(),
            label,
            path: path.to_string_lossy().to_string(),
            kind: AppBackgroundKind::Game,
        });
    }

    options.sort_by(|a, b| a.id.cmp(&b.id));
    options
}

/// Discover cached custom backgrounds under `{root}/custom-backgrounds/`.
/// Soft-fails to an empty list when the folder is missing or unreadable.
pub fn discover_custom_app_backgrounds(root: &Path) -> Vec<AppBackgroundOption> {
    let dir = custom_backgrounds_dir(root);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };

    let mut options = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !is_custom_bg_filename(name) || !is_file(&entry) {
            continue;
        }
        options.push(AppBackgroundOption {
            id: name.to_string(),
            label: String::new(), // filled after sort for stable Custom N labels
            path: path.to_string_lossy().to_string(),
            kind: AppBackgroundKind::Custom,
        });
    }

    options.sort_by(|a, b| a.id.cmp(&b.id));
    for (index, option) in options.iter_mut().enumerate() {
        option.label = format!("Custom {}", index + 1);
    }
    options
}

/// Read only a background that is present in the validated discovery list.
pub fn app_background_png_data_url(
    resources_dir: &Path,
    root: &Path,
    id: &str,
) -> Result<String, AppError> {
    let normalized = normalize_app_background_setting(id)?;
    if normalized == DEFAULT_APP_BACKGROUND {
        return Err(AppError::IoError(
            "Random is not a concrete app background.".to_string(),
        ));
    }
    if is_custom_bg_filename(&normalized) {
        let option = discover_custom_app_backgrounds(root)
            .into_iter()
            .find(|option| option.id == normalized)
            .ok_or_else(|| {
                AppError::IoError(format!(
                    "Custom app background '{normalized}' was not found in the cache."
                ))
            })?;
        return png_file_to_data_url(Path::new(&option.path));
    }
    let option = discover_app_backgrounds(resources_dir)
        .into_iter()
        .find(|option| option.id == normalized)
        .ok_or_else(|| {
            AppError::IoError(format!(
                "App background '{normalized}' was not found in Geometry Dash Resources."
            ))
        })?;
    png_file_to_data_url(Path::new(&option.path))
}

/// Import a user image, convert to grayscale PNG, and cache under custom-backgrounds.
pub fn add_custom_app_background(source_path: &Path) -> Result<AppBackgroundOption, AppError> {
    ensure_readable_image_file(source_path)?;
    let root = resolve_game_files_root();
    let dir = ensure_custom_backgrounds_dir(&root)?;

    let opened = image::open(source_path).map_err(|err| {
        AppError::IoError(format!(
            "Failed to open image {}: {err}",
            shorten_path_for_display(source_path)
        ))
    })?;
    let grayscale = opened.grayscale();

    let id = new_custom_background_id();
    let dest = dir.join(&id);
    save_dynamic_png_fast(&dest, &grayscale)?;

    let options = discover_custom_app_backgrounds(&root);
    options
        .into_iter()
        .find(|option| option.id == id)
        .ok_or_else(|| {
            AppError::IoError(
                "Custom background was written but could not be rediscovered.".to_string(),
            )
        })
}

/// Delete a cached custom background. Resets `appBackground` to random when it matched.
pub fn remove_custom_app_background(id: &str) -> Result<AppSettings, AppError> {
    let normalized = normalize_app_background_setting(id)?;
    if !is_custom_bg_filename(&normalized) {
        return Err(AppError::IoError(format!(
            "Invalid custom app background id '{normalized}'."
        )));
    }

    let root = resolve_game_files_root();
    let option = discover_custom_app_backgrounds(&root)
        .into_iter()
        .find(|option| option.id == normalized)
        .ok_or_else(|| {
            AppError::IoError(format!(
                "Custom app background '{normalized}' was not found in the cache."
            ))
        })?;

    let path = PathBuf::from(&option.path);
    if path.is_file() {
        fs::remove_file(&path)?;
    }

    let mut settings = load_settings();
    if settings.app_background == normalized {
        settings.app_background = default_app_background();
        settings = save_settings(&settings)?;
    }
    Ok(settings)
}

fn is_game_bg_uhd_filename(name: &str) -> bool {
    if !is_safe_path_segment(name) {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    lower.starts_with(GAME_BG_PREFIX) && lower.ends_with(GAME_BG_UHD_SUFFIX)
}

fn is_custom_bg_filename(name: &str) -> bool {
    if !is_safe_path_segment(name) {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    if !lower.starts_with(CUSTOM_BG_PREFIX) || !lower.ends_with(CUSTOM_BG_SUFFIX) {
        return false;
    }
    let stem = &lower[CUSTOM_BG_PREFIX.len()..lower.len() - CUSTOM_BG_SUFFIX.len()];
    !stem.is_empty()
        && stem
            .chars()
            .all(|c| c.is_ascii_hexdigit() || c == '-' || c == '_')
}

fn new_custom_background_id() -> String {
    let bytes: [u8; 8] = rand::rng().random();
    let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    format!("{CUSTOM_BG_PREFIX}{hex}{CUSTOM_BG_SUFFIX}")
}

fn game_bg_label(filename: &str) -> Option<String> {
    let lower = filename.to_ascii_lowercase();
    let stem = lower.strip_suffix(GAME_BG_UHD_SUFFIX)?;
    let num = stem.strip_prefix(GAME_BG_PREFIX)?;
    if num.is_empty() || !num.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(format!("Background {num}"))
}

fn normalize_app_background_setting(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.eq_ignore_ascii_case(DEFAULT_APP_BACKGROUND) {
        return Ok(DEFAULT_APP_BACKGROUND.to_string());
    }
    if is_game_bg_uhd_filename(trimmed) {
        return Ok(trimmed.to_string());
    }
    if is_custom_bg_filename(trimmed) {
        return Ok(trimmed.to_string());
    }
    Err(AppError::IoError(format!(
        "Invalid app background '{trimmed}'. Expected 'random', a game_bg_*_001-uhd.png filename, or a custom_*.png id."
    )))
}

pub fn settings_view(settings: &AppSettings, layout: &GameFilesLayout) -> AppSettingsView {
    let override_active = settings
        .geometry_dash_dir
        .as_ref()
        .map(|path| !path.trim().is_empty())
        .unwrap_or(false);
    let found = layout.geometry_dash_found();
    let resolved = layout.geometry_dash_dir.to_string_lossy().to_string();
    // When the live layout already resolved GD without a user override, that path *is*
    // the auto-detect result — skip a redundant Steam walk on every settings IPC call.
    let detected = if found && !override_active {
        resolved.clone()
    } else {
        detect_geometry_dash_dir()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default()
    };
    let available_app_backgrounds = if found {
        discover_app_backgrounds(&layout.resources)
    } else {
        Vec::new()
    };
    let available_custom_app_backgrounds = discover_custom_app_backgrounds(&layout.root);

    AppSettingsView {
        geometry_dash_dir: settings.geometry_dash_dir.clone(),
        geometry_dash_resolved: if found { resolved } else { String::new() },
        geometry_dash_detected: detected,
        geometry_dash_found: found,
        geometry_dash_override_active: override_active,
        default_sheet_concurrency: settings.default_sheet_concurrency,
        theme: settings.theme.as_str().to_string(),
        language: settings.language.clone(),
        app_background: settings.app_background.clone(),
        app_background_opacity: settings.app_background_opacity,
        onboarding_version: settings.onboarding_version,
        backup_before_pack_changes: settings.backup_before_pack_changes,
        pack_backup_modes: settings.pack_backup_modes,
        available_app_backgrounds,
        available_custom_app_backgrounds,
        game_files_root: layout.root.to_string_lossy().to_string(),
        split_cache_dir: layout.current_split.to_string_lossy().to_string(),
    }
}

pub fn apply_save_request(
    current: &AppSettings,
    request: SaveAppSettingsRequest,
) -> Result<AppSettings, AppError> {
    let mut next = current.clone();

    if request.clear_geometry_dash_dir {
        next.geometry_dash_dir = None;
    } else if let Some(path) = request.geometry_dash_dir {
        let trimmed = path.trim().to_string();
        if trimmed.is_empty() {
            next.geometry_dash_dir = None;
        } else {
            let candidate = normalize_geometry_dash_user_path(PathBuf::from(&trimmed));
            ensure_user_absolute_path(&candidate)?;
            if !looks_like_geometry_dash_dir(&candidate) {
                return Err(AppError::IoError(format!(
                    "Selected folder does not look like a Geometry Dash install: {}",
                    shorten_path_for_display(&candidate)
                )));
            }
            next.geometry_dash_dir = Some(candidate.to_string_lossy().to_string());
        }
    }

    if let Some(concurrency) = request.default_sheet_concurrency {
        next.default_sheet_concurrency = concurrency;
    }

    if let Some(theme_raw) = request.theme {
        let Some(theme) = AppTheme::parse(&theme_raw) else {
            return Err(AppError::IoError(format!(
                "Invalid theme '{theme_raw}'. Expected 'dark', 'light', or 'system'."
            )));
        };
        next.theme = theme;
    }

    if let Some(language) = request.language {
        let trimmed = language.trim();
        if trimmed.is_empty() {
            return Err(AppError::IoError(format!(
                "Invalid language ''. Expected one of {}.",
                SUPPORTED_LANGUAGES.join(", ")
            )));
        }
        let primary = trimmed
            .split(['-', '_'])
            .next()
            .unwrap_or(trimmed)
            .to_ascii_lowercase();
        if !is_supported_language(&primary) {
            return Err(AppError::IoError(format!(
                "Invalid language '{trimmed}'. Expected one of {}.",
                SUPPORTED_LANGUAGES.join(", ")
            )));
        }
        next.language = primary;
    }

    if let Some(app_background) = request.app_background {
        next.app_background = normalize_app_background_setting(&app_background)?;
    }

    if let Some(app_background_opacity) = request.app_background_opacity {
        next.app_background_opacity = app_background_opacity;
    }

    if let Some(onboarding_version) = request.onboarding_version {
        next.onboarding_version = onboarding_version;
    }

    if let Some(backup) = request.backup_before_pack_changes {
        next.backup_before_pack_changes = backup;
    }

    if let Some(modes) = request.pack_backup_modes {
        modes.apply_to(&mut next.pack_backup_modes);
    }

    if request.clear_image_editor_app {
        next.image_editor_app = None;
    }

    Ok(next.clamp())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_roundtrip() {
        assert_eq!(AppTheme::parse("Dark"), Some(AppTheme::Dark));
        assert_eq!(AppTheme::parse("light"), Some(AppTheme::Light));
        assert_eq!(AppTheme::parse("SYSTEM"), Some(AppTheme::System));
        assert_eq!(AppTheme::Dark.as_str(), "dark");
        assert_eq!(AppTheme::System.as_str(), "system");
    }

    #[test]
    fn clamp_concurrency_bounds() {
        let settings = AppSettings {
            default_sheet_concurrency: 999,
            ..AppSettings::default()
        }
        .clamp();
        assert_eq!(settings.default_sheet_concurrency, 64);
    }

    #[test]
    fn default_app_background_is_random() {
        assert_eq!(AppSettings::default().app_background, "random");
        assert_eq!(
            AppSettings::default().app_background_opacity,
            DEFAULT_APP_BACKGROUND_OPACITY
        );
    }

    #[test]
    fn old_settings_default_background_opacity() {
        let settings: AppSettings =
            serde_json::from_str(r#"{"appBackground":"random"}"#).expect("deserialize");
        assert_eq!(
            settings.app_background_opacity,
            DEFAULT_APP_BACKGROUND_OPACITY
        );
    }

    #[test]
    fn old_settings_default_onboarding_incomplete() {
        let settings: AppSettings =
            serde_json::from_str(r#"{"theme":"dark","language":"en"}"#).expect("deserialize");
        assert_eq!(settings.onboarding_version, 0);
    }

    #[test]
    fn apply_save_request_sets_onboarding_version() {
        let current = AppSettings::default();
        assert_eq!(current.onboarding_version, 0);
        let next = apply_save_request(
            &current,
            SaveAppSettingsRequest {
                geometry_dash_dir: None,
                clear_geometry_dash_dir: false,
                default_sheet_concurrency: None,
                theme: Some("light".to_string()),
                language: Some("en".to_string()),
                app_background: None,
                app_background_opacity: None,
                onboarding_version: Some(1),
                backup_before_pack_changes: None,
                pack_backup_modes: None,
                clear_image_editor_app: false,
            },
        )
        .expect("apply save");
        assert_eq!(next.onboarding_version, 1);
        assert_eq!(next.theme, AppTheme::Light);
        assert_eq!(next.language, "en");
    }

    #[test]
    fn pack_backup_is_on_until_the_user_turns_it_off() {
        // Settings files from before this setting do not have the key.
        let old: AppSettings =
            serde_json::from_str(r#"{"theme":"light","onboardingVersion":1}"#).expect("settings");
        assert!(old.backup_before_pack_changes);
        assert!(AppSettings::default().backup_before_pack_changes);

        let save = |current: &AppSettings, json: &str| {
            let request = serde_json::from_str(json).expect("request");
            apply_save_request(current, request).expect("apply save")
        };
        let off = save(&old, r#"{"backupBeforePackChanges":false}"#);
        assert!(!off.backup_before_pack_changes);
        // Saving something else keeps the choice, also through the file.
        let text = serde_json::to_string(&save(&off, r#"{"theme":"dark"}"#)).expect("json");
        let stored: AppSettings = serde_json::from_str(&text).expect("settings");
        assert!(!stored.backup_before_pack_changes);
    }

    #[test]
    fn a_tool_follows_the_pack_backup_setting_until_it_has_a_choice_of_its_own() {
        use crate::core::pack_installer::PackOperationKind::{
            ConvertToNewVersion, PorterSplitter, Splitter,
        };

        let save = |current: &AppSettings, json: &str| {
            let request = serde_json::from_str(json).expect("request");
            let saved = apply_save_request(current, request).expect("apply save");
            // Every step goes through the file, as it does in the app.
            let text = serde_json::to_string(&saved).expect("json");
            serde_json::from_str::<AppSettings>(&text).expect("settings")
        };
        let backs_up = |settings: &AppSettings| {
            (
                settings.backs_up_before(ConvertToNewVersion),
                settings.backs_up_before(PorterSplitter),
            )
        };

        // A file from before the choices keeps its setting, and both tools follow it.
        let old: AppSettings =
            serde_json::from_str(r#"{"backupBeforePackChanges":false}"#).expect("settings");
        assert_eq!(old.pack_backup_modes, PackBackupModes::default());
        assert_eq!(backs_up(&old), (false, false));
        assert_eq!(backs_up(&AppSettings::default()), (true, true));

        // One tool is turned on against the setting; the other still follows it.
        let convert_on = save(&old, r#"{"packBackupModes":{"convertToNewVersion":"on"}}"#);
        assert_eq!(backs_up(&convert_on), (true, false));
        assert!(!convert_on.backup_before_pack_changes);
        let global_on = save(&convert_on, r#"{"backupBeforePackChanges":true}"#);
        assert_eq!(backs_up(&global_on), (true, true));

        // One is turned off against it, which leaves the choice of the other alone.
        let port_off = save(
            &global_on,
            r#"{"packBackupModes":{"porterSplitter":"off"}}"#,
        );
        assert_eq!(backs_up(&port_off), (true, false));
        assert_eq!(
            port_off.pack_backup_modes.convert_to_new_version,
            PackBackupMode::On
        );

        // Back to the setting: the tool follows it again, also when it changes later.
        let follows = save(
            &port_off,
            r#"{"packBackupModes":{"convertToNewVersion":"default","porterSplitter":"default"}}"#,
        );
        assert_eq!(backs_up(&follows), (true, true));
        let global_off = save(&follows, r#"{"backupBeforePackChanges":false}"#);
        assert_eq!(backs_up(&global_off), (false, false));

        // Split never changes the pack.
        assert!(!port_off.backs_up_before(Splitter));
    }

    /// A tool that is missing in one of the lists would show a choice that does nothing.
    #[test]
    fn every_tool_that_writes_into_a_pack_has_a_backup_choice() {
        for (key, kind) in [
            ("convertToNewVersion", OperationKind::ConvertToNewVersion),
            ("porterSplitter", OperationKind::PorterSplitter),
            ("merger", OperationKind::Merger),
            ("upscaler", OperationKind::Upscaler),
            ("randomizer", OperationKind::Randomizer),
            ("massFx", OperationKind::MassFx),
            ("glowMaker", OperationKind::GlowMaker),
            ("geodeButtons", OperationKind::GeodeButtons),
            ("menuRecolor", OperationKind::MenuRecolor),
            ("audio", OperationKind::Audio),
        ] {
            // The key is the name of the operation, which the UI relies on.
            assert_eq!(serde_json::to_value(&kind).expect("kind"), key);
            assert!(
                AppSettings::default().backs_up_before(kind.clone()),
                "{key}"
            );
            let request = serde_json::json!({ "packBackupModes": { key: "off" } });
            let request = serde_json::from_value(request).expect("request");
            let off = apply_save_request(&AppSettings::default(), request).expect("apply save");
            assert!(!off.backs_up_before(kind), "{key}");
            let modes = serde_json::to_value(off.pack_backup_modes).expect("modes");
            let modes = modes.as_object().expect("object");
            assert_eq!(modes.len(), 10);
            for (other, mode) in modes {
                let expected = if other == key { "off" } else { "default" };
                assert_eq!(mode, expected, "{key}: {other}");
            }
        }
    }

    #[test]
    fn the_picked_image_editor_stays_until_the_settings_are_reset() {
        let picked = AppSettings {
            image_editor_app: Some("/opt/aseprite".to_string()),
            ..AppSettings::default()
        };
        let save = |json: &str| {
            let request = serde_json::from_str(json).expect("request");
            apply_save_request(&picked, request).expect("apply save")
        };
        let text = serde_json::to_string(&save(r#"{"theme":"light"}"#)).expect("json");
        let stored: AppSettings = serde_json::from_str(&text).expect("settings");
        assert_eq!(stored.image_editor_app, picked.image_editor_app);
        assert_eq!(
            save(r#"{"clearImageEditorApp":true}"#).image_editor_app,
            None
        );
    }

    #[test]
    fn clamp_migrates_blank_and_unknown_language_to_english() {
        let blank = AppSettings {
            language: "   ".to_string(),
            ..AppSettings::default()
        }
        .clamp();
        assert_eq!(blank.language, "en");

        let unknown = AppSettings {
            language: "xx".to_string(),
            ..AppSettings::default()
        }
        .clamp();
        assert_eq!(unknown.language, "en");

        let locale_tag = AppSettings {
            language: "es-MX".to_string(),
            ..AppSettings::default()
        }
        .clamp();
        assert_eq!(locale_tag.language, "es");
    }

    #[test]
    fn language_roundtrip_supported_codes() {
        for code in [
            "en", "es", "ru", "pt", "de", "fr", "zh", "ko", "ja", "vi", "ES", "ru-RU", "zh-Hans",
            "vi-VN",
        ] {
            let next = apply_save_request(
                &AppSettings::default(),
                SaveAppSettingsRequest {
                    geometry_dash_dir: None,
                    clear_geometry_dash_dir: false,
                    default_sheet_concurrency: None,
                    theme: None,
                    language: Some(code.to_string()),
                    app_background: None,
                    app_background_opacity: None,
                    onboarding_version: None,
                    backup_before_pack_changes: None,
                    pack_backup_modes: None,
                    clear_image_editor_app: false,
                },
            )
            .expect("apply language");
            let expected = code.split(['-', '_']).next().unwrap().to_ascii_lowercase();
            assert_eq!(next.language, expected);
        }
    }

    #[test]
    fn apply_save_request_rejects_unsupported_language() {
        let err = apply_save_request(
            &AppSettings::default(),
            SaveAppSettingsRequest {
                geometry_dash_dir: None,
                clear_geometry_dash_dir: false,
                default_sheet_concurrency: None,
                theme: None,
                language: Some("xx".to_string()),
                app_background: None,
                app_background_opacity: None,
                onboarding_version: None,
                backup_before_pack_changes: None,
                pack_backup_modes: None,
                clear_image_editor_app: false,
            },
        )
        .expect_err("unsupported language");
        match err {
            AppError::IoError(message) => {
                assert!(message.contains("Invalid language"));
            }
            other => panic!("unexpected error: {other:?}"),
        }
    }

    #[test]
    fn game_bg_filename_detection() {
        assert!(is_game_bg_uhd_filename("game_bg_01_001-uhd.png"));
        assert!(is_game_bg_uhd_filename("game_bg_59_001-uhd.png"));
        assert!(!is_game_bg_uhd_filename("game_bg_01_001-hd.png"));
        assert!(!is_game_bg_uhd_filename("../game_bg_01_001-uhd.png"));
    }

    #[test]
    fn custom_bg_filename_detection() {
        assert!(is_custom_bg_filename("custom_a1b2c3d4e5f60708.png"));
        assert!(is_custom_bg_filename("custom_deadbeef.png"));
        assert!(!is_custom_bg_filename("custom_.png"));
        assert!(!is_custom_bg_filename("custom_../x.png"));
        assert!(!is_custom_bg_filename("game_bg_01_001-uhd.png"));
    }

    #[test]
    fn normalize_accepts_custom_and_rejects_junk() {
        assert_eq!(
            normalize_app_background_setting("custom_abcd1234.png").expect("ok"),
            "custom_abcd1234.png"
        );
        assert_eq!(
            normalize_app_background_setting("random").expect("ok"),
            "random"
        );
        assert!(normalize_app_background_setting("not-a-bg.png").is_err());
    }

    #[test]
    fn discover_app_backgrounds_from_dir() {
        let dir = std::env::temp_dir().join(format!(
            "tm2-bg-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).expect("temp dir");
        fs::write(dir.join("game_bg_02_001-uhd.png"), b"not-a-real-png").expect("write");
        fs::write(dir.join("game_bg_01_001-uhd.png"), b"not-a-real-png").expect("write");
        fs::write(dir.join("other.png"), b"x").expect("write");

        let options = discover_app_backgrounds(&dir);
        let _ = fs::remove_dir_all(&dir);

        assert_eq!(options.len(), 2);
        assert_eq!(options[0].id, "game_bg_01_001-uhd.png");
        assert_eq!(options[0].label, "Background 01");
        assert_eq!(options[0].kind, AppBackgroundKind::Game);
        assert_eq!(options[1].id, "game_bg_02_001-uhd.png");
    }

    #[test]
    fn discover_custom_app_backgrounds_from_dir() {
        let root = std::env::temp_dir().join(format!(
            "tm2-custom-bg-root-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));
        let dir = custom_backgrounds_dir(&root);
        fs::create_dir_all(&dir).expect("temp dir");
        fs::write(dir.join("custom_bbbbbbbb.png"), b"not-a-real-png").expect("write");
        fs::write(dir.join("custom_aaaaaaaa.png"), b"not-a-real-png").expect("write");
        fs::write(dir.join("ignore.png"), b"x").expect("write");

        let options = discover_custom_app_backgrounds(&root);
        let _ = fs::remove_dir_all(&root);

        assert_eq!(options.len(), 2);
        assert_eq!(options[0].id, "custom_aaaaaaaa.png");
        assert_eq!(options[0].label, "Custom 1");
        assert_eq!(options[0].kind, AppBackgroundKind::Custom);
        assert_eq!(options[1].id, "custom_bbbbbbbb.png");
        assert_eq!(options[1].label, "Custom 2");
    }

    #[test]
    fn add_custom_app_background_writes_grayscale_png() {
        let root = std::env::temp_dir().join(format!(
            "tm2-custom-bg-add-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&root).expect("temp root");
        // Point game-files root at our temp dir for this process.
        std::env::set_var("TM_GAME_FILES_DIR", &root);

        let source = root.join("source.png");
        let mut rgba = image::RgbaImage::new(2, 2);
        rgba.put_pixel(0, 0, image::Rgba([255, 0, 0, 255]));
        rgba.put_pixel(1, 0, image::Rgba([0, 255, 0, 255]));
        rgba.put_pixel(0, 1, image::Rgba([0, 0, 255, 255]));
        rgba.put_pixel(1, 1, image::Rgba([255, 255, 0, 128]));
        crate::core::image_io::save_rgba_png_fast(&source, &rgba).expect("write source");

        let option = add_custom_app_background(&source).expect("add custom");
        assert!(is_custom_bg_filename(&option.id));
        assert_eq!(option.kind, AppBackgroundKind::Custom);

        let cached = image::open(&option.path).expect("open cached").to_rgba8();
        let px = cached.get_pixel(0, 0);
        assert_eq!(px[0], px[1]);
        assert_eq!(px[1], px[2]);
        assert_eq!(px[3], 255);

        let discovered = discover_custom_app_backgrounds(&root);
        assert!(discovered.iter().any(|item| item.id == option.id));

        // Select the custom bg, then remove — should reset to random and delete the file.
        let mut settings = AppSettings::default();
        settings.app_background = option.id.clone();
        save_settings(&settings).expect("save");
        let after_remove = remove_custom_app_background(&option.id).expect("remove");
        assert_eq!(after_remove.app_background, "random");
        assert!(!Path::new(&option.path).exists());
        assert!(discover_custom_app_backgrounds(&root).is_empty());

        std::env::remove_var("TM_GAME_FILES_DIR");
        let _ = fs::remove_dir_all(&root);
    }
}
