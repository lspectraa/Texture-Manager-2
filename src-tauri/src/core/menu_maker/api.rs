//! What a screen asks the engine, beyond what the other modules already answer.
//!
//! The Tauri commands in `menu_maker_commands.rs` are thin: each reads its arguments, finds the
//! game files folder and calls one function, here or in the module the function belongs to. What
//! is here needs a little more than one call: the picture of a button for a preview, the buttons
//! of a project by name, the SVG text of bundled symbols.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

use super::catalog::catalog;
use super::compose::{compose, ComposeContext, Note, Used};
use super::geode::geode_button;
use super::library::Library;
use super::project::Project;
use super::resolver::{resolve, ButtonInfo, Outcome, ResolvedButton};
use super::svg::MAX_RENDER_SIDE;
use super::symbols::symbol_library;
use super::text::{system_fonts, FontFamily};
use super::Quality;
use crate::core::errors::AppError;
use crate::core::image_io::rgba_png_data_url;

/// Buttons one preview call draws at most. A screen asks for what it shows.
pub const MAX_PREVIEW_BUTTONS: usize = 96;
/// Symbols one call gives the SVG text of at most.
pub const MAX_SYMBOL_SVGS: usize = 600;

/// What the app keeps for Menu Maker while it runs.
#[derive(Default)]
pub struct MenuMakerSession {
    /// Set to stop the run that is generating.
    pub cancel: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    /// The library of the game files folder in use, with the pictures it has read.
    library: Mutex<Option<(PathBuf, Arc<Library>)>>,
}

/// A run that is generating. The session is free for the next one when this is dropped.
pub struct RunGuard {
    cancel: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

impl RunGuard {
    pub fn cancel(&self) -> &AtomicBool {
        &self.cancel
    }
}

impl Drop for RunGuard {
    fn drop(&mut self) {
        self.running.store(false, Ordering::Release);
    }
}

impl MenuMakerSession {
    /// Starts a run: one at a time, and with the cancel flag of the last run cleared.
    pub fn begin_run(&self) -> Result<RunGuard, AppError> {
        if self.running.swap(true, Ordering::AcqRel) {
            return Err(AppError::InvalidOperation(
                "Menu Maker is already generating a pack",
            ));
        }
        self.cancel.store(false, Ordering::Release);
        Ok(RunGuard {
            cancel: Arc::clone(&self.cancel),
            running: Arc::clone(&self.running),
        })
    }

    /// The user's library under `root`. One is kept between calls, so a preview does not read
    /// and decode the same template again for every button.
    pub fn library(&self, root: &Path) -> Arc<Library> {
        let mut kept = self
            .library
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        match kept.as_ref() {
            Some((known, library)) if known == root => Arc::clone(library),
            _ => {
                let library = Arc::new(Library::open(root));
                *kept = Some((root.to_path_buf(), Arc::clone(&library)));
                library
            }
        }
    }
}

/// What the resolver needs to know about `name`: a sprite of the catalog, or else a frame of a
/// Geode mod.
pub fn button_info(name: &str) -> ButtonInfo {
    let catalog = catalog();
    match catalog.sprite(name) {
        Some(sprite) => ButtonInfo::of_catalog(catalog, sprite),
        None => geode_button(name),
    }
}

/// What `project` gives the buttons in `names`, in that order. Without names: every sprite of
/// the catalog, in catalog order.
pub fn resolve_buttons(project: &Project, names: Option<&[String]>) -> Vec<ResolvedButton> {
    match names {
        Some(names) => names
            .iter()
            .map(|name| resolve(project, &button_info(name)))
            .collect(),
        None => super::resolver::resolve_catalog(project),
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRequest {
    /// Frame names: sprites of the catalog, or frames of a Geode mod.
    pub sprites: Vec<String>,
    pub quality: Quality,
    /// The canvas of each Geode frame at this quality, from the sheet it is in. A sprite of the
    /// catalog has the game's canvas whatever is given here.
    #[serde(default)]
    pub canvases: BTreeMap<String, [u32; 2]>,
}

/// One button as it would be generated.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ButtonPreview {
    pub sprite: String,
    /// Whether the button is generated, or why it is kept.
    pub outcome: Outcome,
    /// The picture as a PNG data URL. `None` for a button that is kept or could not be drawn.
    pub png: Option<String>,
    /// The size of the picture: the canvas and what is drawn past it.
    pub width: u32,
    pub height: u32,
    /// The button's size in the game at this quality. `None` for a Geode frame whose canvas was
    /// not given.
    pub canvas: Option<[u32; 2]>,
    /// How far the picture reaches past the canvas: left, top, right, bottom.
    pub padding: [u32; 4],
    pub used: Option<Used>,
    pub notes: Vec<Note>,
}

/// Draws the buttons a screen shows, with the code a run uses.
pub fn preview_buttons(
    context: &ComposeContext,
    project: &Project,
    request: &PreviewRequest,
) -> Result<Vec<ButtonPreview>, AppError> {
    if request.sprites.len() > MAX_PREVIEW_BUTTONS {
        return Err(AppError::InvalidOperation(
            "too many buttons were asked for in one preview",
        ));
    }
    project.check()?;
    let catalog = catalog();
    request
        .sprites
        .iter()
        .map(|name| {
            let button = resolve(project, &button_info(name));
            let canvas = match catalog.sprite(name) {
                Some(sprite) => Some(sprite.sizes.at(request.quality)),
                None => request
                    .canvases
                    .get(name)
                    .map(|size| (size[0], size[1]))
                    .filter(|(width, height)| {
                        (1..=MAX_RENDER_SIDE).contains(width)
                            && (1..=MAX_RENDER_SIDE).contains(height)
                    }),
            };
            let mut preview = ButtonPreview {
                sprite: name.clone(),
                outcome: button.outcome,
                png: None,
                width: 0,
                height: 0,
                canvas: canvas.map(|(width, height)| [width, height]),
                padding: [0; 4],
                used: None,
                notes: Vec::new(),
            };
            let Some(canvas) = canvas.filter(|_| button.generates()) else {
                return Ok(preview);
            };
            match compose(context, &button, canvas, request.quality) {
                Ok(drawn) => {
                    preview.png = Some(rgba_png_data_url(&drawn.image)?);
                    (preview.width, preview.height) = drawn.image.dimensions();
                    preview.padding = [
                        drawn.padding.left,
                        drawn.padding.top,
                        drawn.padding.right,
                        drawn.padding.bottom,
                    ];
                    preview.used = Some(drawn.used);
                    preview.notes = drawn.notes;
                }
                Err(note) => preview.notes.push(*note),
            }
            Ok(preview)
        })
        .collect()
}

/// A bundled symbol as SVG text a screen can show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolSvg {
    pub id: String,
    /// The symbol as it is drawn on a button: without the square behind game-icons.net's symbols.
    pub svg: String,
}

/// The SVG text of the bundled symbols in `ids`. An id the app does not have is left out.
pub fn symbol_svgs(ids: &[String]) -> Result<Vec<SymbolSvg>, AppError> {
    if ids.len() > MAX_SYMBOL_SVGS {
        return Err(AppError::InvalidOperation(
            "too many symbols were asked for at once",
        ));
    }
    let library = symbol_library();
    Ok(ids
        .iter()
        .filter_map(|id| {
            let svg = library.svg_to_draw(library.symbol(id)?)?;
            Some(SymbolSvg {
                id: id.clone(),
                svg: svg.into_owned(),
            })
        })
        .collect())
}

/// The full license text of a bundled symbol set, as its authors publish it.
pub fn symbol_license(set: &str) -> Option<&'static str> {
    let library = symbol_library();
    library.set(set).map(|set| library.license_text(set))
}

/// The fonts a label can be set in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontsInfo {
    pub families: Vec<FontFamily>,
    /// The family a label gets when no layer names one. `None` when no font is installed.
    pub default_family: Option<String>,
}

pub fn fonts_info() -> FontsInfo {
    let fonts = system_fonts();
    FontsInfo {
        families: fonts.families().to_vec(),
        default_family: fonts.default_family().map(str::to_string),
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::core::menu_maker::catalog::Shape;
    use crate::core::menu_maker::compose::NoteCode;
    use crate::core::menu_maker::resolver::KeepReason;
    use crate::core::menu_maker::test_support::{project_of, Studio, DISC_SVG};

    const INFO: &str = "GJ_infoBtn_001.png";
    const LONG: &str = "GJ_longBtn01_001.png";
    const GEODE_CIRCLE: &str = "geode.loader/baseCircle_Medium_Green.png";

    #[test]
    fn buttons_are_resolved_by_name_from_the_catalog_or_as_geode_frames() {
        let project = project_of(json!({}));
        let all = resolve_buttons(&project, None);
        assert_eq!(all.len(), catalog().sprites.len());
        let names = [GEODE_CIRCLE.to_string(), INFO.to_string()];
        let some = resolve_buttons(&project, Some(&names));
        assert_eq!(some[0].button.kind, "geode.circle");
        assert!(!some[0].button.cataloged);
        assert_eq!(some[1].button.kind, "round.symbol");
        assert!(some[1].button.cataloged && some[1].preset.is_some());
    }

    #[test]
    fn a_preview_is_the_picture_a_run_would_write() {
        let studio = Studio::new("api-preview");
        let disc = studio.template(DISC_SVG.as_bytes(), "disc.svg", Shape::Circle);
        let project = project_of(json!({
            "global": { "template": { "shapes": { "circle": disc } },
                "menuFx": { "template": { "effects": { "stroke": { "size": 10 } } } } }
        }));
        let request = PreviewRequest {
            sprites: vec![INFO.to_string(), LONG.to_string(), GEODE_CIRCLE.to_string()],
            quality: Quality::Hd,
            canvases: BTreeMap::from([(GEODE_CIRCLE.to_string(), [49, 50])]),
        };
        let previews = preview_buttons(&studio.context(), &project, &request).expect("previews");
        assert_eq!(previews.len(), 3);

        // A button that is generated: the same pixels compose() gives, as a PNG.
        let info = &previews[0];
        let drawn = studio.draw_at(&project, INFO, Quality::Hd).expect("drawn");
        assert_eq!(
            info.png.as_deref(),
            Some(rgba_png_data_url(&drawn.image).unwrap().as_str())
        );
        assert_eq!((info.width, info.height), drawn.image.dimensions());
        assert_eq!(info.canvas, Some([92, 95]));
        assert!(
            info.padding[0] > 0 && info.padding[2] > 0,
            "{:?}",
            info.padding
        );
        assert_eq!(info.width, 92 + info.padding[0] + info.padding[2]);
        assert_eq!(info.outcome, Outcome::Generate);
        assert!(info.used.as_ref().is_some_and(|used| used.menu_fx_template));

        // A button that is kept has no picture and says why.
        let long = &previews[1];
        assert_eq!(long.png, None);
        assert_eq!(
            long.outcome,
            Outcome::Keep {
                reason: KeepReason::NoTemplate
            }
        );

        // A Geode frame is drawn on the canvas the screen read from its sheet.
        let geode = &previews[2];
        assert!(geode.png.is_some());
        assert_eq!(geode.canvas, Some([49, 50]));

        // Without its canvas a Geode frame cannot be drawn; nothing else is affected.
        let no_canvas = PreviewRequest {
            canvases: BTreeMap::new(),
            ..request.clone()
        };
        let previews = preview_buttons(&studio.context(), &project, &no_canvas).expect("previews");
        assert_eq!((previews[2].png.as_ref(), previews[2].canvas), (None, None));
        assert!(previews[0].png.is_some());

        // A button that cannot be drawn says why in its notes.
        studio.library.remove(&disc).expect("removed");
        let other = Library::open(studio.dir.path());
        let context = ComposeContext {
            library: &other,
            fonts: system_fonts(),
            game_files_root: studio.dir.path(),
        };
        let previews = preview_buttons(&context, &project, &request).expect("previews");
        assert_eq!(previews[0].png, None);
        assert_eq!(previews[0].notes[0].code, NoteCode::MissingAsset);

        // More buttons than one call draws.
        let many = PreviewRequest {
            sprites: vec![INFO.to_string(); MAX_PREVIEW_BUTTONS + 1],
            ..request
        };
        assert!(preview_buttons(&studio.context(), &project, &many).is_err());
    }

    #[test]
    fn bundled_symbols_are_given_as_svg_text_with_their_license() {
        let ids = [
            "phosphor:info".to_string(),
            "no-such-set:icon".to_string(),
            "lucide:heart".to_string(),
        ];
        let svgs = symbol_svgs(&ids).expect("svgs");
        let found: Vec<&str> = svgs.iter().map(|symbol| symbol.id.as_str()).collect();
        assert_eq!(found, ["phosphor:info", "lucide:heart"]);
        assert!(svgs.iter().all(|symbol| symbol.svg.contains("<svg")));
        // game-icons.net's square is not in what a screen shows either.
        let game_symbol = symbol_library()
            .manifest
            .symbols
            .iter()
            .find(|symbol| symbol.set == "game-icons")
            .expect("symbol");
        let svg = &symbol_svgs(std::slice::from_ref(&game_symbol.id)).expect("svg")[0].svg;
        assert!(!svg.contains("M0 0h512v512H0z"));
        assert!(symbol_svgs(&vec![ids[0].clone(); MAX_SYMBOL_SVGS + 1]).is_err());

        for set in &symbol_library().manifest.sets {
            let text = symbol_license(&set.id).expect("license");
            assert!(text.len() > 200, "{}", set.id);
        }
        assert_eq!(symbol_license("nothing"), None);
    }

    #[test]
    fn the_session_keeps_one_library_for_a_folder() {
        let first = Studio::new("api-session-a");
        let second = Studio::new("api-session-b");
        let session = MenuMakerSession::default();
        let a = session.library(first.dir.path());
        assert!(Arc::ptr_eq(&a, &session.library(first.dir.path())));
        let b = session.library(second.dir.path());
        assert!(!Arc::ptr_eq(&a, &b));
        let fonts = fonts_info();
        assert_eq!(fonts.default_family.is_some(), !fonts.families.is_empty());
    }

    #[test]
    fn one_run_at_a_time_and_each_starts_with_a_clear_cancel_flag() {
        let session = MenuMakerSession::default();
        let run = session.begin_run().expect("first run");
        assert!(
            session.begin_run().is_err(),
            "a second run while one is going"
        );
        // A cancel reaches the run that is going.
        session.cancel.store(true, Ordering::Relaxed);
        assert!(run.cancel().load(Ordering::Relaxed));
        drop(run);
        // The next run is not cancelled by the last one's request.
        let next = session.begin_run().expect("next run");
        assert!(!next.cancel().load(Ordering::Relaxed));
    }
}
