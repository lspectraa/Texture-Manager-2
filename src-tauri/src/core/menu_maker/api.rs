//! What a screen asks the engine, beyond what the other modules already answer.
//!
//! The Tauri commands in `menu_maker_commands.rs` are thin: each reads its arguments, finds the
//! game files folder and calls one function, here or in the module the function belongs to. What
//! is here needs a little more than one call: the picture of a button for a preview, the buttons
//! of a project by name, the SVG text of bundled symbols.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use super::catalog::catalog;
use super::compose::{compose, ComposeContext, Note, Used};
use super::geode::{geode_button, GeodeSheet};
use super::library::Library;
use super::project::Project;
use super::raster::resize;
use super::resolver::{resolve, ButtonInfo, Outcome, ResolvedButton};
use super::source::SourceSheet;
use super::svg::MAX_RENDER_SIDE;
use super::symbols::symbol_library;
use super::text::{system_fonts, FontFamily};
use super::Quality;
use crate::core::discovery::SheetCandidate;
use crate::core::errors::AppError;
use crate::core::image_io::rgba_png_data_url;
use crate::core::splitter::OpenSheet;

/// Buttons one preview call draws at most. A screen asks for what it shows.
pub const MAX_PREVIEW_BUTTONS: usize = 96;
/// Buttons one call gives the original art of at most.
pub const MAX_ORIGINAL_SPRITES: usize = 96;
/// Source sheets kept decoded between calls. A decoded UHD sheet is 64 MiB, and a screen asks
/// for a few buttons of the same one or two sheets again and again.
const OPEN_SHEETS_KEPT: usize = 2;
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
    /// The source sheets read last for the original art.
    sheets: SheetCache,
}

/// The source sheets decoded last, the most recent one last. Cloning gives another handle on
/// the same sheets, so work on another thread can use them.
#[derive(Default, Clone)]
pub struct SheetCache(Arc<Mutex<Vec<KeptSheet>>>);

type KeptSheet = (SheetKey, Arc<OpenSheet>);

/// A sheet as it was when it was read: a sheet that changed on disk is read again. The plist says
/// where each sprite is in the PNG, so a change to either of the two is a change of the sheet.
#[derive(Debug, Clone, PartialEq, Eq)]
struct SheetKey {
    png: FileStamp,
    plist: FileStamp,
}

/// A file, with what tells that it was written again.
#[derive(Debug, Clone, PartialEq, Eq)]
struct FileStamp {
    path: PathBuf,
    bytes: u64,
    modified: Option<SystemTime>,
}

impl FileStamp {
    fn of(path: &Path) -> Self {
        let metadata = std::fs::metadata(path).ok();
        Self {
            path: path.to_path_buf(),
            bytes: metadata.as_ref().map_or(0, std::fs::Metadata::len),
            modified: metadata.and_then(|metadata| metadata.modified().ok()),
        }
    }
}

impl SheetKey {
    fn of(candidate: &SheetCandidate) -> Self {
        Self {
            png: FileStamp::of(&candidate.png_path),
            plist: FileStamp::of(&candidate.plist_path),
        }
    }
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

    /// The source sheets decoded for the original art.
    pub fn sheets(&self) -> SheetCache {
        self.sheets.clone()
    }
}

impl SheetCache {
    /// A source sheet, decoded. The last few are kept, so asking for the next buttons of a
    /// sheet does not read it again.
    fn open(&self, candidate: &SheetCandidate) -> Result<Arc<OpenSheet>, AppError> {
        let key = SheetKey::of(candidate);
        {
            let mut kept = self
                .0
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(at) = kept.iter().position(|(known, _)| *known == key) {
                let found = kept.remove(at);
                let sheet = Arc::clone(&found.1);
                kept.push(found);
                return Ok(sheet);
            }
        }
        // Decoded outside the lock: it takes a moment, and another call may want another sheet.
        let sheet = Arc::new(OpenSheet::open(candidate)?);
        let mut kept = self
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        kept.retain(|(known, _)| known.png.path != key.png.path);
        kept.push((key, Arc::clone(&sheet)));
        let extra = kept.len().saturating_sub(OPEN_SHEETS_KEPT);
        kept.drain(..extra);
        Ok(sheet)
    }

    /// How many sheets are held, decoded.
    #[cfg(test)]
    fn len(&self) -> usize {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .len()
    }

    /// Forgets the decoded sheets, to give their memory back.
    pub fn clear(&self) {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clear();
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginalsRequest {
    /// Frame names: sprites of the catalog, or frames of a Geode mod.
    pub sprites: Vec<String>,
    pub quality: Quality,
    /// The longer side of each picture at most, in pixels. Left out: the sprite's own size.
    #[serde(default)]
    pub max_side: Option<u32>,
}

/// A button as it is in the source, before Menu Maker changes anything.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginalSprite {
    pub sprite: String,
    /// The picture as a PNG data URL. `None` when the source has no such sprite at this quality.
    pub png: Option<String>,
    /// The size of the sprite in its sheet, whatever size the picture given here has.
    pub width: u32,
    pub height: u32,
}

/// The art the source has for the buttons in `request`: what "before" is in a before and after.
/// `source` and `geode` are the sheets of the quality asked for.
///
/// A request for no sprites gives back the memory of the sheets read so far: the screen sends
/// one when it is left.
pub fn original_sprites(
    cache: &SheetCache,
    source: &[SourceSheet],
    geode: &[GeodeSheet],
    request: &OriginalsRequest,
) -> Result<Vec<OriginalSprite>, AppError> {
    if request.sprites.len() > MAX_ORIGINAL_SPRITES {
        return Err(AppError::InvalidOperation(
            "too many buttons were asked for at once",
        ));
    }
    if request.sprites.is_empty() {
        cache.clear();
        return Ok(Vec::new());
    }
    let catalog = catalog();
    let by_base: HashMap<&str, &SheetCandidate> = source
        .iter()
        .filter(|sheet| sheet.quality == request.quality)
        .map(|sheet| (sheet.base.as_str(), &sheet.candidate))
        .collect();
    let by_frame: HashMap<&str, &SheetCandidate> = geode
        .iter()
        .filter(|sheet| sheet.quality == request.quality)
        .flat_map(|sheet| {
            sheet
                .frames
                .iter()
                .map(move |frame| (frame.button.name.as_str(), &sheet.candidate))
        })
        .collect();
    let max_side = request.max_side.map(|side| side.clamp(16, MAX_RENDER_SIDE));
    // Each sheet is opened once per call, however the buttons of several sheets are mixed. A
    // sheet that cannot be read has no original to show; the others still do.
    let mut opened: HashMap<&Path, Option<Arc<OpenSheet>>> = HashMap::new();

    request
        .sprites
        .iter()
        .map(|name| {
            let mut original = OriginalSprite {
                sprite: name.clone(),
                png: None,
                width: 0,
                height: 0,
            };
            let candidate = match catalog.sprite(name) {
                Some(sprite) => by_base.get(sprite.sheet.as_str()),
                None => by_frame.get(name.as_str()),
            };
            let Some(candidate) = candidate else {
                return Ok(original);
            };
            let sheet = opened
                .entry(candidate.png_path.as_path())
                .or_insert_with(|| cache.open(candidate).ok());
            let Some(picture) = sheet.as_ref().and_then(|sheet| sheet.sprite(name)) else {
                return Ok(original);
            };
            (original.width, original.height) = picture.dimensions();
            let longer = original.width.max(original.height);
            let shown = match max_side {
                Some(side) if longer > side => {
                    let shrink = side as f32 / longer as f32;
                    resize(
                        &picture,
                        ((original.width as f32 * shrink).round() as u32).max(1),
                        ((original.height as f32 * shrink).round() as u32).max(1),
                    )
                }
                _ => picture,
            };
            original.png = Some(rgba_png_data_url(&shown)?);
            Ok(original)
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
    use crate::core::menu_maker::geode::discover_geode;
    use crate::core::menu_maker::resolver::KeepReason;
    use crate::core::menu_maker::source::discover_source;
    use crate::core::menu_maker::test_support::{
        bounds_of_color, open_sheet, project_of, same_picture, write_sheet, SheetFrame, Studio,
        DISC_SVG,
    };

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

        assert!(info
            .used
            .as_ref()
            .is_some_and(|used| !used.template_recolored));

        // The colors of the template are in the preview: the disc, #00A050, a third of the color
        // wheel on.
        let mut turned = project.clone();
        turned.global.template.hue = crate::core::menu_maker::settings::Setting::Set(120.0);
        let recolored =
            &preview_buttons(&studio.context(), &turned, &request).expect("previews")[0];
        let drawn = studio.draw_at(&turned, INFO, Quality::Hd).expect("drawn");
        assert_eq!(
            recolored.png.as_deref(),
            Some(rgba_png_data_url(&drawn.image).unwrap().as_str())
        );
        assert_ne!(recolored.png, info.png);
        assert!(bounds_of_color(&drawn.image, [80, 0, 160]).is_some());
        assert!(bounds_of_color(&drawn.image, [0, 160, 80]).is_none());
        assert_eq!(
            (recolored.width, recolored.height),
            (info.width, info.height)
        );
        assert!(recolored
            .used
            .as_ref()
            .is_some_and(|used| used.template_recolored));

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

    fn picture_of(url: &str) -> image::RgbaImage {
        use base64::Engine;
        let data = url.strip_prefix("data:image/png;base64,").expect("a png");
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data)
            .expect("base64");
        image::load_from_memory(&bytes).expect("decodes").to_rgba8()
    }

    #[test]
    fn the_original_art_is_the_sprite_as_the_source_has_it() {
        let studio = Studio::new("api-originals");
        let dir = studio.dir.path().join("my pack");
        let mods = studio.dir.path().join("mods");
        write_sheet(
            &dir,
            "GJ_GameSheet03-uhd",
            &[
                SheetFrame::of_catalog(INFO, Quality::Uhd, 10),
                SheetFrame::of_catalog(LONG, Quality::Uhd, 30),
            ],
        );
        write_sheet(
            &mods.join("geode.loader"),
            "BlankSheet-uhd",
            &[SheetFrame::new(GEODE_CIRCLE, (98, 100), 2, 50)],
        );
        let before = crate::core::menu_maker::test_support::snapshot(studio.dir.path());
        let source = discover_source(&dir, None, &[Quality::Uhd]);
        let geode = discover_geode(std::slice::from_ref(&mods), &[Quality::Uhd]).expect("mods");
        let cache = SheetCache::default();
        let request = OriginalsRequest {
            // The buttons of two sheets, mixed, and one the source does not have.
            sprites: vec![
                INFO.to_string(),
                GEODE_CIRCLE.to_string(),
                LONG.to_string(),
                "GJ_deleteBtn_001.png".to_string(),
                "nobody/knows_this.png".to_string(),
            ],
            quality: Quality::Uhd,
            max_side: None,
        };
        let originals = original_sprites(&cache, &source, &geode, &request).expect("originals");
        assert_eq!(originals.len(), 5);
        assert_eq!(
            originals
                .iter()
                .map(|one| one.sprite.as_str())
                .collect::<Vec<_>>(),
            request
                .sprites
                .iter()
                .map(String::as_str)
                .collect::<Vec<_>>()
        );

        // Pixel for pixel what splitting the sheet gives.
        let sheet = open_sheet(&dir, "GJ_GameSheet03-uhd");
        for (at, name) in [(0, INFO), (2, LONG)] {
            let original = &originals[at];
            let theirs = &sheet.sprites[name];
            let ours = picture_of(original.png.as_deref().expect("a picture"));
            assert!(same_picture(&ours, theirs), "{name}");
            assert_eq!((original.width, original.height), theirs.dimensions());
        }
        let mod_sheet = open_sheet(&mods.join("geode.loader"), "BlankSheet-uhd");
        let circle = picture_of(originals[1].png.as_deref().expect("a picture"));
        assert!(same_picture(&circle, &mod_sheet.sprites[GEODE_CIRCLE]));

        // A sprite the sheet does not hold, and a frame of no sheet: no picture, no error.
        for missing in &originals[3..] {
            assert_eq!(missing.png, None);
            assert_eq!((missing.width, missing.height), (0, 0));
        }
        // Both sheets were read once and are kept for the next call.
        assert_eq!(cache.len(), 2);

        // Another quality than the source has: nothing to show.
        let hd = OriginalsRequest {
            quality: Quality::Hd,
            ..request.clone()
        };
        let none = original_sprites(&cache, &source, &geode, &hd).expect("originals");
        assert!(none.iter().all(|one| one.png.is_none()));

        // A smaller picture on request; the size reported stays the sprite's own.
        let small = OriginalsRequest {
            sprites: vec![LONG.to_string()],
            max_side: Some(40),
            ..request.clone()
        };
        let shrunk = original_sprites(&cache, &source, &geode, &small).expect("originals");
        let picture = picture_of(shrunk[0].png.as_deref().expect("a picture"));
        assert_eq!(picture.width().max(picture.height()), 40);
        assert_eq!(
            (shrunk[0].width, shrunk[0].height),
            sheet.sprites[LONG].dimensions()
        );
        // A picture is never made larger than the sprite.
        let large = OriginalsRequest {
            max_side: Some(4000),
            ..small.clone()
        };
        let whole = original_sprites(&cache, &source, &geode, &large).expect("originals");
        assert_eq!(
            picture_of(whole[0].png.as_deref().expect("a picture")).dimensions(),
            sheet.sprites[LONG].dimensions()
        );

        // Too many at once is refused; asking for none gives the sheets' memory back.
        let many = OriginalsRequest {
            sprites: vec![INFO.to_string(); MAX_ORIGINAL_SPRITES + 1],
            ..request.clone()
        };
        assert!(original_sprites(&cache, &source, &geode, &many).is_err());
        assert_eq!(cache.len(), 2);
        let nothing = OriginalsRequest {
            sprites: Vec::new(),
            ..request.clone()
        };
        assert!(original_sprites(&cache, &source, &geode, &nothing)
            .expect("nothing")
            .is_empty());
        assert_eq!(cache.len(), 0);

        // Reading never writes.
        assert_eq!(
            before,
            crate::core::menu_maker::test_support::snapshot(studio.dir.path())
        );
    }

    #[test]
    fn a_sheet_that_changed_on_disk_is_read_again() {
        let studio = Studio::new("api-originals-changed");
        let dir = studio.dir.path().join("my pack");
        let write = |seed: u8| {
            write_sheet(
                &dir,
                "GJ_GameSheet03-hd",
                &[
                    SheetFrame::of_catalog(INFO, Quality::Hd, seed),
                    // A second frame whose size differs each time, so the file's size does too.
                    SheetFrame::new("filler.png", (u32::from(seed), 9), 0, seed),
                ],
            );
        };
        let request = OriginalsRequest {
            sprites: vec![INFO.to_string()],
            quality: Quality::Hd,
            max_side: None,
        };
        let cache = SheetCache::default();
        write(10);
        let source = discover_source(&dir, None, &[Quality::Hd]);
        let first = original_sprites(&cache, &source, &[], &request).expect("originals");
        write(90);
        let second = original_sprites(&cache, &source, &[], &request).expect("originals");
        assert!(first[0].png.is_some() && second[0].png.is_some());
        assert_ne!(first[0].png, second[0].png);
        // The old picture of the sheet is not kept next to the new one.
        assert_eq!(cache.len(), 1);
    }

    #[test]
    fn a_sheet_whose_plist_alone_changed_is_read_again() {
        let studio = Studio::new("api-originals-plist");
        let dir = studio.dir.path().join("my pack");
        let candidate = write_sheet(
            &dir,
            "GJ_GameSheet03-hd",
            &[
                SheetFrame::of_catalog(INFO, Quality::Hd, 10),
                SheetFrame::new("filler.png", (20, 20), 0, 60),
            ],
        );
        let request = OriginalsRequest {
            sprites: vec![INFO.to_string()],
            quality: Quality::Hd,
            max_side: None,
        };
        let source = discover_source(&dir, None, &[Quality::Hd]);
        let cache = SheetCache::default();
        let show = || original_sprites(&cache, &source, &[], &request).expect("originals");
        let first = show();
        let png_before = std::fs::read(&candidate.png_path).expect("the png");
        let png_stamp = FileStamp::of(&candidate.png_path);

        // The sprite is now read from five pixels further down: a plist of the same length.
        let mut sheet = plist::Value::from_file(&candidate.plist_path).expect("the plist");
        let rect = sheet
            .as_dictionary_mut()
            .and_then(|root| root.get_mut("frames"))
            .and_then(plist::Value::as_dictionary_mut)
            .and_then(|frames| frames.get_mut(INFO))
            .and_then(plist::Value::as_dictionary_mut)
            .and_then(|frame| frame.get_mut("textureRect"))
            .expect("the sprite's place");
        let moved = rect
            .as_string()
            .expect("a rectangle")
            .replacen("{{0,0}", "{{0,5}", 1);
        assert_ne!(rect.as_string(), Some(moved.as_str()));
        *rect = plist::Value::String(moved);
        let bytes = std::fs::metadata(&candidate.plist_path)
            .expect("the plist")
            .len();
        sheet.to_file_xml(&candidate.plist_path).expect("written");
        // Two writes can fall into one tick of the file system's clock; an edit by hand does not.
        std::fs::File::options()
            .write(true)
            .open(&candidate.plist_path)
            .and_then(|file| {
                file.set_modified(SystemTime::now() + std::time::Duration::from_secs(5))
            })
            .expect("a later time");
        assert_eq!(
            std::fs::metadata(&candidate.plist_path)
                .expect("the plist")
                .len(),
            bytes
        );

        let second = show();
        assert_eq!(
            std::fs::read(&candidate.png_path).expect("the png"),
            png_before
        );
        assert_eq!(FileStamp::of(&candidate.png_path), png_stamp);
        assert!(first[0].png.is_some() && second[0].png.is_some());
        assert_ne!(first[0].png, second[0].png);
        // What is shown is what the sheet says now, and the old reading is not kept beside it.
        let theirs = open_sheet(&dir, "GJ_GameSheet03-hd");
        let ours = picture_of(second[0].png.as_deref().expect("a picture"));
        assert!(same_picture(&ours, &theirs.sprites[INFO]));
        assert_eq!(cache.len(), 1);
        // Nothing changed since: the sheet that was read stays.
        assert_eq!(second, show());
        assert_eq!(cache.len(), 1);
    }
}
