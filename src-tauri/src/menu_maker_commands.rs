//! Menu Maker's Tauri commands (tm2-026).
//!
//! ADR-003: Menu Maker is an interactive tool with dedicated invokes, not a batch operation.
//! See docs/adrs/003-batch-vs-dedicated-invokes.md
//!
//! The engine is `core::menu_maker` and is desktop only (it draws SVG and text with resvg, and
//! reads the Geometry Dash install). On a phone every command of this file exists and answers
//! that Menu Maker is only in the desktop app, so the command list in `lib.rs` is one list. The
//! exception is the saved styles (`styles`), which Mass FX and Icon FX use on a phone as well.
//!
//! Each command reads its arguments, finds the game files folder and calls one function of the
//! engine. Nothing is decided here.

/// What a command answers where there is no engine.
#[cfg(not(desktop))]
pub const DESKTOP_ONLY_MESSAGE: &str = "Menu Maker is only available in the desktop app.";

/// The saved styles. Mass FX and Icon FX use them too, and those are on the phone, so these
/// commands are the ones of this file that work on every platform.
mod styles {
    use crate::core::game_files::GameFilesState;
    use crate::core::mass_fx::style::MassFxStyle;
    use crate::core::menu_maker::styles::{
        delete_style, export_style, import_style, list_styles, save_style, SavedStyle,
    };
    use crate::core::safe_fs::parse_user_absolute_path;
    use crate::run_blocking;

    type Answer<T> = Result<T, String>;

    fn text<E: std::fmt::Display>(err: E) -> String {
        err.to_string()
    }

    #[tauri::command]
    pub async fn menu_maker_styles_list(
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<Vec<SavedStyle>> {
        let root = game_files.snapshot().root;
        run_blocking(move || Ok(list_styles(&root))).await
    }

    /// Saves a style in the library: a new one without `id`, or the one of that id again.
    #[tauri::command]
    pub async fn menu_maker_style_save(
        id: Option<String>,
        name: String,
        style: MassFxStyle,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<SavedStyle> {
        let root = game_files.snapshot().root;
        run_blocking(move || save_style(&root, id.as_deref(), &name, &style).map_err(text)).await
    }

    #[tauri::command]
    pub async fn menu_maker_style_delete(
        id: String,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<()> {
        let root = game_files.snapshot().root;
        run_blocking(move || delete_style(&root, &id).map_err(text)).await
    }

    /// Writes a saved style to the JSON file at `path`.
    #[tauri::command]
    pub async fn menu_maker_style_export(
        id: String,
        path: String,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<()> {
        let root = game_files.snapshot().root;
        run_blocking(move || {
            let file = parse_user_absolute_path(&path).map_err(text)?;
            export_style(&root, &id, &file).map_err(text)
        })
        .await
    }

    /// Reads a style from the JSON file at `path` and adds it to the library.
    #[tauri::command]
    pub async fn menu_maker_style_import(
        path: String,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<SavedStyle> {
        let root = game_files.snapshot().root;
        run_blocking(move || {
            let file = parse_user_absolute_path(&path).map_err(text)?;
            import_style(&root, &file).map_err(text)
        })
        .await
    }
}

pub use styles::*;

#[cfg(desktop)]
mod desktop {
    use std::sync::atomic::Ordering;

    use tauri::{AppHandle, Emitter};

    use crate::core::game_files::GameFilesState;
    use crate::core::image_io::rgba_png_data_url;
    use crate::core::mass_fx::style::MassFxStyle;
    use crate::core::menu_maker::api::{
        fonts_info, original_sprites, preview_buttons, resolve_buttons, symbol_license,
        symbol_svgs, ButtonPreview, FontsInfo, MenuMakerSession, OriginalSprite, OriginalsRequest,
        PreviewRequest, SymbolSvg,
    };
    use crate::core::menu_maker::catalog::{catalog, Catalog};
    use crate::core::menu_maker::compose::ComposeContext;
    use crate::core::menu_maker::generate::{
        credits_preview, generate, CreditsPreview, GenerateEnv, GenerateProgress, GenerateReport,
        GenerateRequest,
    };
    use crate::core::menu_maker::geode::{
        discover_geode, geode_dirs, GeodeKind, GeodeSheetInfo, GEODE_KINDS,
    };
    use crate::core::menu_maker::library::{AssetRecord, AssetUpdate, ImportRequest};
    use crate::core::menu_maker::menu_fx::{EffectSlot, FxStack};
    use crate::core::menu_maker::project::{
        delete_project, list_projects, load_project, save_project, Project, ProjectSource,
        ProjectSummary, StoreKind,
    };
    use crate::core::menu_maker::resolver::ResolvedButton;
    use crate::core::menu_maker::source::{
        describe_source, discover_source, source_dir, vanilla_dir, SourceInfo,
    };
    use crate::core::menu_maker::symbols::{
        preset_symbols, preset_table, symbol_library, PresetSymbol, PresetSymbols, SymbolManifest,
    };
    use crate::core::menu_maker::text::system_fonts;
    use crate::core::safe_fs::parse_user_absolute_path;
    use crate::run_blocking;

    /// The event a run sends after each sheet.
    pub const MENU_MAKER_PROGRESS_EVENT: &str = "menu-maker-progress";

    type Answer<T> = Result<T, String>;

    fn text<E: std::fmt::Display>(err: E) -> String {
        err.to_string()
    }

    // ---- What the app has built in ----------------------------------------------------------

    /// The game's menu buttons: families, kinds, sprites and the slots of each shape.
    #[tauri::command]
    pub async fn menu_maker_catalog() -> Answer<Catalog> {
        run_blocking(|| Ok(catalog().clone())).await
    }

    /// The kinds the blank bases of Geode fall into.
    #[tauri::command]
    pub fn menu_maker_geode_kinds() -> Vec<GeodeKind> {
        GEODE_KINDS.iter().map(|(_, kind)| kind.clone()).collect()
    }

    /// The five bundled symbol sets and every symbol, with license, author and source.
    #[tauri::command]
    pub async fn menu_maker_symbol_library() -> Answer<SymbolManifest> {
        run_blocking(|| Ok(symbol_library().manifest.clone())).await
    }

    /// The preset: every meaning with its symbol in each set, and which button has which meaning.
    #[tauri::command]
    pub async fn menu_maker_preset_data() -> Answer<PresetSymbols> {
        run_blocking(|| Ok(preset_symbols().clone())).await
    }

    /// The preset symbol of every button of the catalog in `symbol_set` (the default set when left
    /// out), with how good the match is.
    #[tauri::command]
    pub async fn menu_maker_preset_symbols(
        symbol_set: Option<String>,
    ) -> Answer<Vec<PresetSymbol>> {
        run_blocking(move || Ok(preset_table(symbol_set.as_deref()))).await
    }

    /// Bundled symbols as SVG text, to show them.
    #[tauri::command]
    pub async fn menu_maker_symbol_svgs(ids: Vec<String>) -> Answer<Vec<SymbolSvg>> {
        run_blocking(move || symbol_svgs(&ids).map_err(text)).await
    }

    /// The license text of a bundled symbol set.
    #[tauri::command]
    pub fn menu_maker_symbol_license(set: String) -> Answer<String> {
        symbol_license(&set)
            .map(str::to_string)
            .ok_or_else(|| "there is no symbol set with this id".to_string())
    }

    /// The fonts installed on the computer. The first call reads them, which takes a moment.
    #[tauri::command]
    pub async fn menu_maker_fonts() -> Answer<FontsInfo> {
        run_blocking(|| Ok(fonts_info())).await
    }

    // ---- Projects and presets ---------------------------------------------------------------

    /// A new menu: the game's own art, a preset symbol on every button, a white tint and a dark
    /// line around symbols. It is not saved yet.
    #[tauri::command]
    pub fn menu_maker_new_project(name: String) -> Project {
        Project::new(&name)
    }

    #[tauri::command]
    pub async fn menu_maker_list_projects(
        kind: StoreKind,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<Vec<ProjectSummary>> {
        let root = game_files.snapshot().root;
        run_blocking(move || list_projects(&root, kind).map_err(text)).await
    }

    #[tauri::command]
    pub async fn menu_maker_load_project(
        kind: StoreKind,
        id: String,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<Project> {
        let root = game_files.snapshot().root;
        run_blocking(move || load_project(&root, kind, &id).map_err(text)).await
    }

    #[tauri::command]
    pub async fn menu_maker_save_project(
        kind: StoreKind,
        project: Project,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<ProjectSummary> {
        let root = game_files.snapshot().root;
        run_blocking(move || save_project(&root, kind, &project).map_err(text)).await
    }

    #[tauri::command]
    pub async fn menu_maker_delete_project(
        kind: StoreKind,
        id: String,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<()> {
        let root = game_files.snapshot().root;
        run_blocking(move || delete_project(&root, kind, &id).map_err(text)).await
    }

    /// `project` with every layer of the saved preset `preset_id`. Its id, name and source stay.
    #[tauri::command]
    pub async fn menu_maker_apply_preset(
        mut project: Project,
        preset_id: String,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<Project> {
        let root = game_files.snapshot().root;
        run_blocking(move || {
            let preset = load_project(&root, StoreKind::Preset, &preset_id).map_err(text)?;
            project.apply_preset(&preset);
            Ok(project)
        })
        .await
    }

    /// `project` with the symbol the buttons in `sprites` set for themselves taken away, so each
    /// has its preset symbol again unless a wider layer says otherwise. With `force` each is set
    /// to its preset symbol whatever the wider layers say.
    #[tauri::command]
    pub fn menu_maker_reset_symbols(
        mut project: Project,
        sprites: Vec<String>,
        force: bool,
    ) -> Project {
        project.reset_symbols_to_preset(&sprites, force);
        project
    }

    // ---- What a button gets, and how it looks -----------------------------------------------

    /// Every setting of the buttons in `sprites` with the layer it comes from, the preset symbol
    /// of each, and whether it is generated. Without `sprites`: the whole catalog.
    #[tauri::command]
    pub async fn menu_maker_resolve(
        project: Project,
        sprites: Option<Vec<String>>,
    ) -> Answer<Vec<ResolvedButton>> {
        run_blocking(move || Ok(resolve_buttons(&project, sprites.as_deref()))).await
    }

    /// The buttons as a run would draw them, as PNG data URLs.
    #[tauri::command]
    pub async fn menu_maker_preview(
        project: Project,
        request: PreviewRequest,
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, MenuMakerSession>,
    ) -> Answer<Vec<ButtonPreview>> {
        let root = game_files.snapshot().root;
        let library = session.library(&root);
        run_blocking(move || {
            let context = ComposeContext {
                library: &library,
                fonts: system_fonts(),
                game_files_root: &root,
            };
            preview_buttons(&context, &project, &request).map_err(text)
        })
        .await
    }

    /// The buttons as they are in the project's source, before anything is changed: the
    /// "before" of a before and after. A button the source does not have at this quality comes
    /// back without a picture.
    #[tauri::command]
    pub async fn menu_maker_original_sprites(
        project: Project,
        request: OriginalsRequest,
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, MenuMakerSession>,
    ) -> Answer<Vec<OriginalSprite>> {
        let layout = game_files.snapshot();
        let cache = session.sheets();
        run_blocking(move || {
            // No sprites: the screen is left and gives the sheets' memory back. That needs no
            // source, so it works when the source is gone too.
            if request.sprites.is_empty() {
                return original_sprites(&cache, &[], &[], &request).map_err(text);
            }
            let dir = source_dir(&project.source, Some(&layout)).map_err(text)?;
            let qualities = [request.quality];
            let sheets = discover_source(&dir, vanilla_dir(Some(&layout)).as_deref(), &qualities);
            // Geode's sheets are only looked for when a frame of a mod is asked for.
            let wants_mod_frame = request
                .sprites
                .iter()
                .any(|name| catalog().sprite(name).is_none());
            let geode = if wants_mod_frame && project.geode.enabled {
                let dirs = geode_dirs(project.geode.dir.as_deref(), Some(&layout)).map_err(text)?;
                discover_geode(&dirs, &qualities).map_err(text)?
            } else {
                Vec::new()
            };
            original_sprites(&cache, &sheets, &geode, &request).map_err(text)
        })
        .await
    }

    // ---- The user's templates, symbols and art ------------------------------------------------

    #[tauri::command]
    pub async fn menu_maker_library_list(
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, MenuMakerSession>,
    ) -> Answer<Vec<AssetRecord>> {
        let library = session.library(&game_files.snapshot().root);
        run_blocking(move || Ok(library.list())).await
    }

    /// Adds the PNG or SVG file at `path` as a template, a symbol or finished art, with what the
    /// user says about where it comes from.
    #[tauri::command]
    pub async fn menu_maker_library_import(
        path: String,
        request: ImportRequest,
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, MenuMakerSession>,
    ) -> Answer<AssetRecord> {
        let library = session.library(&game_files.snapshot().root);
        run_blocking(move || {
            let path = parse_user_absolute_path(&path).map_err(text)?;
            library.import_file(&path, &request).map_err(text)
        })
        .await
    }

    #[tauri::command]
    pub async fn menu_maker_library_update(
        id: String,
        update: AssetUpdate,
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, MenuMakerSession>,
    ) -> Answer<AssetRecord> {
        let library = session.library(&game_files.snapshot().root);
        run_blocking(move || library.update(&id, &update).map_err(text)).await
    }

    #[tauri::command]
    pub async fn menu_maker_library_remove(
        id: String,
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, MenuMakerSession>,
    ) -> Answer<()> {
        let library = session.library(&game_files.snapshot().root);
        run_blocking(move || library.remove(&id).map_err(text)).await
    }

    /// A small PNG of a library picture, at most `max_side` pixels on its longer side.
    #[tauri::command]
    pub async fn menu_maker_library_preview(
        id: String,
        max_side: u32,
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, MenuMakerSession>,
    ) -> Answer<String> {
        let library = session.library(&game_files.snapshot().root);
        run_blocking(move || {
            let picture = library.preview(&id, max_side).map_err(text)?;
            rgba_png_data_url(&picture).map_err(text)
        })
        .await
    }

    // ---- Saved Menu FX styles ---------------------------------------------------------------

    /// What a layer has to hold to look like `style`: each effect of the style set, and each
    /// effect in `clear` that the style does not have set to none.
    #[tauri::command]
    pub fn menu_maker_style_to_stack(style: MassFxStyle, clear: Vec<EffectSlot>) -> FxStack {
        FxStack::of_style(&style, &clear)
    }

    // ---- The source and Geode ---------------------------------------------------------------

    /// The menu sheets a source has, and at which qualities.
    #[tauri::command]
    pub async fn menu_maker_describe_source(
        source: ProjectSource,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<SourceInfo> {
        let layout = game_files.snapshot();
        run_blocking(move || {
            let dir = source_dir(&source, Some(&layout)).map_err(text)?;
            Ok(describe_source(&dir, vanilla_dir(Some(&layout)).as_deref()))
        })
        .await
    }

    /// The sheets of Geode and of installed mods with every frame as a button: in `dir`, or in
    /// the game install when it is left out.
    #[tauri::command]
    pub async fn menu_maker_discover_geode(
        dir: Option<String>,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<Vec<GeodeSheetInfo>> {
        let layout = game_files.snapshot();
        run_blocking(move || {
            let dirs = geode_dirs(dir.as_deref(), Some(&layout)).map_err(text)?;
            let sheets = discover_geode(&dirs, &[]).map_err(text)?;
            Ok(sheets.iter().map(|sheet| sheet.info()).collect())
        })
        .await
    }

    // ---- Generating -------------------------------------------------------------------------

    /// Generates the pack into a new folder and says what was written. Sends
    /// [`MENU_MAKER_PROGRESS_EVENT`] after each sheet. One run at a time.
    #[tauri::command]
    pub async fn menu_maker_generate(
        app: AppHandle,
        request: GenerateRequest,
        game_files: tauri::State<'_, GameFilesState>,
        session: tauri::State<'_, MenuMakerSession>,
    ) -> Answer<GenerateReport> {
        let layout = game_files.snapshot();
        let run = session.begin_run().map_err(text)?;
        run_blocking(move || {
            let env = GenerateEnv {
                game_files_root: &layout.root,
                layout: Some(&layout),
                fonts: system_fonts(),
                cancel: run.cancel(),
            };
            let on_progress = |progress: GenerateProgress| {
                let _ = app.emit(MENU_MAKER_PROGRESS_EVENT, &progress);
            };
            generate(&env, &request, &on_progress).map_err(text)
        })
        .await
    }

    /// What `CREDITS.txt` would say and what a run would report if the pack were generated
    /// now. Nothing is written.
    #[tauri::command]
    pub async fn menu_maker_credits_preview(
        project: Project,
        game_files: tauri::State<'_, GameFilesState>,
    ) -> Answer<CreditsPreview> {
        let layout = game_files.snapshot();
        run_blocking(move || {
            let never = std::sync::atomic::AtomicBool::new(false);
            let env = GenerateEnv {
                game_files_root: &layout.root,
                layout: Some(&layout),
                fonts: system_fonts(),
                cancel: &never,
            };
            credits_preview(&env, &project).map_err(text)
        })
        .await
    }

    /// Asks the run that is generating to stop. It leaves the output folder as it was before.
    #[tauri::command]
    pub fn menu_maker_cancel(session: tauri::State<'_, MenuMakerSession>) {
        session.cancel.store(true, Ordering::Relaxed);
    }
}

#[cfg(desktop)]
pub use desktop::*;

// ADR-004: Menu Maker's engine is built for desktop only. See docs/adrs/004-menu-maker-desktop-only-engine.md
#[cfg(not(desktop))]
mod not_desktop {
    /// One command per command of the desktop app, each of which only says where Menu Maker is.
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
        menu_maker_catalog,
        menu_maker_geode_kinds,
        menu_maker_symbol_library,
        menu_maker_preset_data,
        menu_maker_preset_symbols,
        menu_maker_symbol_svgs,
        menu_maker_symbol_license,
        menu_maker_fonts,
        menu_maker_new_project,
        menu_maker_list_projects,
        menu_maker_load_project,
        menu_maker_save_project,
        menu_maker_delete_project,
        menu_maker_apply_preset,
        menu_maker_reset_symbols,
        menu_maker_resolve,
        menu_maker_preview,
        menu_maker_original_sprites,
        menu_maker_library_list,
        menu_maker_library_import,
        menu_maker_library_update,
        menu_maker_library_remove,
        menu_maker_library_preview,
        menu_maker_style_to_stack,
        menu_maker_describe_source,
        menu_maker_discover_geode,
        menu_maker_credits_preview,
        menu_maker_generate,
        menu_maker_cancel,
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

    const THIS_FILE: &str = include_str!("menu_maker_commands.rs");
    const LIB: &str = include_str!("lib.rs");

    fn sorted(mut names: Vec<&str>) -> Vec<&str> {
        names.sort_unstable();
        names
    }

    /// The names of the commands in a part of this file.
    fn commands_in(source: &str) -> Vec<&str> {
        let lines: Vec<&str> = source.lines().map(str::trim).collect();
        lines
            .windows(2)
            .filter(|pair| pair[0] == "#[tauri::command]")
            .map(|pair| {
                let name = pair[1]
                    .strip_prefix("pub async fn ")
                    .or_else(|| pair[1].strip_prefix("pub fn "))
                    .unwrap_or_else(|| panic!("not a command: {}", pair[1]));
                name.split('(').next().expect("a name")
            })
            .collect()
    }

    #[test]
    fn the_phone_has_a_stand_in_for_every_command_and_the_app_registers_them_all() {
        let source = THIS_FILE
            .split_once("\nmod tests {")
            .expect("the commands come before the tests")
            .0;
        let (real, phone) = source
            .split_once("mod not_desktop {")
            .expect("the phone's stand-ins");
        let (everywhere, desktop) = real
            .split_once("mod desktop {")
            .expect("the commands of the desktop app");

        let commands = commands_in(desktop);
        assert!(commands.len() >= 28, "{commands:?}");
        // Mass FX and Icon FX need these on a phone, so they are not stand-ins there.
        let on_every_platform = commands_in(everywhere);
        assert_eq!(
            on_every_platform,
            [
                "menu_maker_styles_list",
                "menu_maker_style_save",
                "menu_maker_style_delete",
                "menu_maker_style_export",
                "menu_maker_style_import",
            ]
        );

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
            .filter_map(|line| line.trim().strip_prefix("menu_maker_commands::"))
            .map(|name| name.trim_end_matches(','))
            .collect();

        assert_eq!(
            sorted(stand_ins),
            sorted(commands.clone()),
            "the phone's stand-ins"
        );
        let commands = sorted([commands, on_every_platform].concat());
        assert!(commands.iter().all(|name| name.starts_with("menu_maker_")));
        assert_eq!(sorted(registered), commands, "the commands in lib.rs");
        // No name twice.
        assert!(commands.windows(2).all(|pair| pair[0] != pair[1]));
    }
}
