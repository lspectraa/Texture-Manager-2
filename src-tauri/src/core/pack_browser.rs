//! Sprite browser for an installed pack: lists its sheets and sprites and renders thumbnails.
//!
//! Read-only: sheets are decoded in memory and nothing is written, in the pack or elsewhere.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::SystemTime;

use image::RgbaImage;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::core::discovery::{FileListing, SheetCandidate};
use crate::core::errors::AppError;
use crate::core::game_files::GameFilesLayout;
use crate::core::image_io::rgba_png_data_url;
use crate::core::menu_recolor::{
    downscale_thumb, frame_names_in_plist, open_loose_png, open_sheets, THUMB_BATCH_LIMIT,
    THUMB_DECODED_SHEETS_MAX,
};
use crate::core::pack_installer::resolve_unlinked_pack_dir;
use crate::core::pack_tree::{is_link, slash_path, PackFile, PackTree};
#[cfg(desktop)]
use crate::core::safe_fs::ensure_canonical_under_root;
use crate::core::splitter::OpenSheet;
use crate::core::work_windows::{atlas_pixels, weighted_windows, SHEET_BATCH_MAX_PIXELS};

/// The pack's own image. The library already shows it, and it is not a game sprite.
const PACK_IMAGE_NAME: &str = "pack.png";

/// Some packing tools add the entries of the folder listing as empty frames.
const FOLDER_ENTRY_NAMES: [&str; 2] = [".", ".."];

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackSpriteSheet {
    /// Plist path below the pack folder, with `/` separators. Identifies the sheet.
    pub path: String,
    /// The image of the sheet, below the pack folder like `path`.
    pub image: String,
    pub name: String,
    /// Folder below the pack folder. Empty for the pack folder itself.
    pub folder: String,
    pub sprite_names: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackSprites {
    pub sheets: Vec<PackSpriteSheet>,
    /// PNG files that belong to no sheet, relative to the pack folder.
    pub images: Vec<String>,
    /// Plists that could not be read, relative to the pack folder.
    pub unreadable: Vec<String>,
}

/// A sprite named by the listing: a frame of `sheet`, or without a sheet a path in `images`.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSpriteRef {
    #[serde(default)]
    pub sheet: Option<String>,
    pub name: String,
}

/// What tells a changed file from the one that was listed.
#[derive(Debug, PartialEq, Eq)]
struct FileStamp {
    relative: PathBuf,
    size: u64,
    modified: Option<SystemTime>,
}

/// The pack that is open in the browser. Thumbnails and the files for an image editor are looked
/// up here, so a sprite name that the UI sends is never used as a path.
struct BrowseSession {
    pack_dir: PathBuf,
    /// Every file of the pack as it was before the sheets were read.
    stamps: Vec<FileStamp>,
    sheets: Vec<SheetCandidate>,
    sheet_by_path: HashMap<String, usize>,
    image_by_path: HashMap<String, PathBuf>,
    decoded: BTreeMap<usize, OpenSheet>,
    /// Sheets in `decoded`, least recently used first.
    decoded_order: VecDeque<usize>,
}

static SESSION: Mutex<Option<BrowseSession>> = Mutex::new(None);

fn session_lock() -> MutexGuard<'static, Option<BrowseSession>> {
    SESSION.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Lists the sheets, sprites and loose images of an installed pack.
pub fn browse_pack_sprites(
    pack_dir: &str,
    layout: &GameFilesLayout,
) -> Result<PackSprites, AppError> {
    let dir = resolve_unlinked_pack_dir(pack_dir, layout)?;
    let (sprites, session) = open_pack(dir)?;
    *session_lock() = Some(session);
    Ok(sprites)
}

/// Lists the pack again when one of its files changed since the last listing, for example in an
/// image editor. `None` when nothing changed. No file is opened to find that out.
pub fn refresh_pack_browser(
    pack_dir: &str,
    layout: &GameFilesLayout,
) -> Result<Option<PackSprites>, AppError> {
    let dir = resolve_unlinked_pack_dir(pack_dir, layout)?;
    let stamps = file_stamps(&PackTree::read(&dir)?.files);
    let unchanged = session_lock()
        .as_ref()
        .is_some_and(|session| session.pack_dir == dir && session.stamps == stamps);
    if unchanged {
        return Ok(None);
    }
    browse_pack_sprites(pack_dir, layout).map(Some)
}

/// The PNG that an image editor opens for a sprite: the image of its sheet, or the loose image
/// itself. The file is checked again here, because the pack can change while it is open.
#[cfg(desktop)]
pub fn pack_image_file(
    pack_dir: &str,
    sprite: &PackSpriteRef,
    layout: &GameFilesLayout,
) -> Result<PathBuf, AppError> {
    const GONE: AppError =
        AppError::InvalidPath("This image is no longer in the pack. Refresh the list.");
    let dir = resolve_unlinked_pack_dir(pack_dir, layout)?;
    let file = with_session(&dir, |session| session.image_file(sprite))?.ok_or(GONE)?;
    if is_link(&file) || !file.is_file() {
        return Err(GONE);
    }
    ensure_canonical_under_root(&file, &dir)?;
    // Not the canonical path: on Windows that is a `\\?\` path, which not every editor opens.
    Ok(file)
}

/// Forgets the open pack and frees its decoded sheets.
pub fn close_pack_browser() {
    *session_lock() = None;
}

/// PNG data URLs of at most [`THUMB_BATCH_LIMIT`] sprites, in the order asked for. `None` for a
/// sprite that is not in the pack or cannot be read.
pub fn pack_sprite_thumbs(
    pack_dir: &str,
    sprites: &[PackSpriteRef],
    layout: &GameFilesLayout,
) -> Result<Vec<Option<String>>, AppError> {
    let dir = resolve_unlinked_pack_dir(pack_dir, layout)?;
    let sprites = &sprites[..sprites.len().min(THUMB_BATCH_LIMIT)];
    with_session(&dir, |session| session.thumbs(sprites))
}

/// Runs `work` with the session of this pack, which is opened when another one or none is open.
fn with_session<T>(
    pack_dir: &Path,
    work: impl FnOnce(&mut BrowseSession) -> T,
) -> Result<T, AppError> {
    let mut guard = session_lock();
    let session = match guard.take() {
        Some(session) if session.pack_dir == pack_dir => session,
        _ => open_pack(pack_dir.to_path_buf())?.1,
    };
    Ok(work(guard.insert(session)))
}

fn file_stamps(files: &[PackFile]) -> Vec<FileStamp> {
    files
        .iter()
        .map(|file| {
            let meta = file.path.symlink_metadata().ok();
            FileStamp {
                relative: file.relative.clone(),
                size: meta.as_ref().map_or(0, |meta| meta.len()),
                modified: meta.and_then(|meta| meta.modified().ok()),
            }
        })
        .collect()
}

fn open_pack(pack_dir: PathBuf) -> Result<(PackSprites, BrowseSession), AppError> {
    let files = PackTree::read(&pack_dir)?.files;
    let stamps = file_stamps(&files);
    let listing = FileListing::from_files(&pack_dir, files.into_iter().map(|file| file.path));
    let mut candidates = listing.sheet_pairs()?;
    // The image of a sheet can come from a folder scan, which also sees links.
    candidates.retain(|sheet| !is_link(&sheet.png_path));
    candidates.sort_by(|a, b| {
        a.relative_dir
            .cmp(&b.relative_dir)
            .then_with(|| a.stem.cmp(&b.stem))
    });
    let frame_names: Vec<Result<Option<Vec<String>>, AppError>> = candidates
        .par_iter()
        // Large sheets have similar names, so they are neighbours: hand them out one by one.
        .with_max_len(1)
        .map(|sheet| frame_names_in_plist(&sheet.plist_path))
        .collect();

    let mut sprites = PackSprites::default();
    let mut sheets = Vec::new();
    let mut sheet_by_path = HashMap::new();
    let mut sheet_images = HashSet::new();
    for (sheet, names) in candidates.into_iter().zip(frame_names) {
        let path = relative_name(&pack_dir, &sheet.plist_path);
        match names {
            Ok(Some(mut sprite_names)) => {
                sprite_names.retain(|name| !FOLDER_ENTRY_NAMES.contains(&name.as_str()));
                sheet_images.insert(sheet.png_path.clone());
                sheet_by_path.insert(path.clone(), sheets.len());
                sprites.sheets.push(PackSpriteSheet {
                    path,
                    image: relative_name(&pack_dir, &sheet.png_path),
                    name: sheet.stem.clone(),
                    folder: slash_path(&sheet.relative_dir),
                    sprite_names,
                });
                sheets.push(sheet);
            }
            // A plist without frames, such as a particle effect, is not a sheet.
            Ok(None) => {}
            Err(_) => sprites.unreadable.push(path),
        }
    }

    let mut image_by_path = HashMap::new();
    for image in listing.unpaired_png_keys(&sheet_images)? {
        let path = relative_name(&pack_dir, &image.png_path);
        if path.eq_ignore_ascii_case(PACK_IMAGE_NAME) {
            continue;
        }
        sprites.images.push(path.clone());
        image_by_path.insert(path, image.png_path);
    }

    let session = BrowseSession {
        pack_dir,
        stamps,
        sheets,
        sheet_by_path,
        image_by_path,
        decoded: BTreeMap::new(),
        decoded_order: VecDeque::new(),
    };
    Ok((sprites, session))
}

impl BrowseSession {
    #[cfg(desktop)]
    fn image_file(&self, sprite: &PackSpriteRef) -> Option<PathBuf> {
        match &sprite.sheet {
            Some(sheet) => self
                .sheet_by_path
                .get(sheet)
                .map(|&index| self.sheets[index].png_path.clone()),
            None => self.image_by_path.get(&sprite.name).cloned(),
        }
    }

    fn thumbs(&mut self, sprites: &[PackSpriteRef]) -> Vec<Option<String>> {
        let mut thumbs = vec![None; sprites.len()];
        let mut images = Vec::new();
        let mut frames_by_sheet: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        for (index, sprite) in sprites.iter().enumerate() {
            match &sprite.sheet {
                Some(sheet) => {
                    if let Some(&sheet) = self.sheet_by_path.get(sheet) {
                        frames_by_sheet.entry(sheet).or_default().push(index);
                    }
                }
                None => {
                    if let Some(path) = self.image_by_path.get(&sprite.name) {
                        images.push((index, path.as_path()));
                    }
                }
            }
        }

        // Loose images can be whole gamesheets, so only a few large ones are decoded at once.
        let weights: Vec<u64> = images.iter().map(|(_, path)| atlas_pixels(path)).collect();
        for window in weighted_windows(&weights, SHEET_BATCH_MAX_PIXELS) {
            let rendered: Vec<(usize, Option<String>)> = images[window]
                .par_iter()
                .map(|&(index, path)| (index, render(open_loose_png(path).ok())))
                .collect();
            for (index, thumb) in rendered {
                thumbs[index] = thumb;
            }
        }

        let frames: Vec<(usize, Vec<usize>)> = frames_by_sheet.into_iter().collect();
        for group in frames.chunks(THUMB_DECODED_SHEETS_MAX) {
            let wanted: Vec<usize> = group.iter().map(|(sheet, _)| *sheet).collect();
            // A sheet that cannot be decoded leaves its sprites without a thumbnail.
            open_sheets(
                &wanted,
                &self.sheets,
                &mut self.decoded,
                &mut self.decoded_order,
            );
            let jobs: Vec<(usize, &OpenSheet)> = group
                .iter()
                .filter_map(|(sheet, indices)| Some((self.decoded.get(sheet)?, indices)))
                .flat_map(|(sheet, indices)| indices.iter().map(move |&index| (index, sheet)))
                .collect();
            let rendered: Vec<(usize, Option<String>)> = jobs
                .par_iter()
                .map(|&(index, sheet)| (index, render(sheet.sprite(&sprites[index].name))))
                .collect();
            for (index, thumb) in rendered {
                thumbs[index] = thumb;
            }
        }
        thumbs
    }
}

fn render(image: Option<RgbaImage>) -> Option<String> {
    rgba_png_data_url(&downscale_thumb(image?)).ok()
}

fn relative_name(root: &Path, path: &Path) -> String {
    slash_path(path.strip_prefix(root).unwrap_or(path))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::core::pack_test_support::{tree_bytes, write_sheet, TestLibrary};

    /// The session is shared by the whole process, so tests that use it take turns.
    static BROWSER: Mutex<()> = Mutex::new(());

    fn frame(sheet: &str, name: &str) -> PackSpriteRef {
        PackSpriteRef {
            sheet: Some(sheet.to_string()),
            name: name.to_string(),
        }
    }

    fn image(path: &str) -> PackSpriteRef {
        PackSpriteRef {
            sheet: None,
            name: path.to_string(),
        }
    }

    fn sample_pack(library: &TestLibrary) -> PathBuf {
        let pack = library.add_pack("Browse Me", "tester.browse");
        write_sheet(&pack, "GJ_GameSheet03-uhd", &["b_001.png", "a_001.png"]);
        write_sheet(&pack.join("icons"), "player_01-uhd", &["player_01_001.png"]);
        write_sheet(&pack.join("Split"), "leftover", &["leftover_001.png"]);
        RgbaImage::from_pixel(300, 100, image::Rgba([10, 20, 30, 255]))
            .save(pack.join("GJ_button_01-uhd.png"))
            .expect("image");
        fs::write(pack.join("pack.png"), b"library image").expect("pack image");
        pack
    }

    #[test]
    fn folder_entries_in_a_sheet_are_not_sprites() {
        let library = TestLibrary::new("browse-dots");
        let pack = library.add_pack("Demo", "tester.demo");
        write_sheet(
            &pack,
            "GJ_GameSheet03-uhd",
            &[".", "..", ".dot_001.png", "a_001.png"],
        );
        let (sprites, _) = open_pack(pack).expect("open");
        assert_eq!(
            sprites.sheets[0].sprite_names,
            [".dot_001.png", "a_001.png"]
        );
    }

    #[test]
    fn lists_sheets_sprites_and_images() {
        let _turn = BROWSER.lock().unwrap_or_else(PoisonError::into_inner);
        let library = TestLibrary::new("browse-list");
        let pack = sample_pack(&library);
        fs::write(pack.join("broken.plist"), b"not a plist").expect("plist");
        fs::write(pack.join("broken.png"), b"not a png").expect("png");
        fs::write(
            pack.join("dragEffect.plist"),
            r#"<?xml version="1.0"?><plist version="1.0"><dict><key>maxParticles</key><integer>5</integer></dict></plist>"#,
        )
        .expect("particle");

        let found = browse_pack_sprites(&pack.to_string_lossy(), &library.layout).expect("browse");
        assert_eq!(
            found.sheets,
            [
                PackSpriteSheet {
                    path: "GJ_GameSheet03-uhd.plist".to_string(),
                    image: "GJ_GameSheet03-uhd.png".to_string(),
                    name: "GJ_GameSheet03-uhd".to_string(),
                    folder: String::new(),
                    sprite_names: vec!["a_001.png".to_string(), "b_001.png".to_string()],
                },
                PackSpriteSheet {
                    path: "icons/player_01-uhd.plist".to_string(),
                    image: "icons/player_01-uhd.png".to_string(),
                    name: "player_01-uhd".to_string(),
                    folder: "icons".to_string(),
                    sprite_names: vec!["player_01_001.png".to_string()],
                },
            ]
        );
        assert_eq!(found.images, ["GJ_button_01-uhd.png", "broken.png"]);
        assert_eq!(found.unreadable, ["broken.plist"]);
    }

    #[test]
    fn renders_thumbs_in_request_order_and_leaves_the_pack_alone() {
        let _turn = BROWSER.lock().unwrap_or_else(PoisonError::into_inner);
        let library = TestLibrary::new("browse-thumbs");
        let pack = sample_pack(&library);
        fs::write(pack.join("broken.png"), b"not a png").expect("png");
        let before = tree_bytes(library.base());

        let pack_dir = pack.to_string_lossy();
        browse_pack_sprites(&pack_dir, &library.layout).expect("browse");
        let request = [
            image("GJ_button_01-uhd.png"),
            frame("icons/player_01-uhd.plist", "player_01_001.png"),
            image("broken.png"),
            frame("GJ_GameSheet03-uhd.plist", "missing.png"),
            image("../../secret.png"),
            frame("../other.plist", "a_001.png"),
            frame("GJ_GameSheet03-uhd.plist", "a_001.png"),
        ];
        let thumbs = pack_sprite_thumbs(&pack_dir, &request, &library.layout).expect("thumbs");
        let rendered: Vec<bool> = thumbs.iter().map(Option::is_some).collect();
        assert_eq!(rendered, [true, true, false, false, false, false, true]);
        assert!(thumbs[0]
            .as_ref()
            .unwrap()
            .starts_with("data:image/png;base64,"));

        // Also without an open session, which is what a second window or a restart sees.
        close_pack_browser();
        let again = pack_sprite_thumbs(&pack_dir, &request, &library.layout).expect("thumbs");
        assert_eq!(again, thumbs);
        assert_eq!(
            tree_bytes(library.base()),
            before,
            "browsing writes nothing"
        );
    }

    #[test]
    fn keeps_few_decoded_sheets_and_limits_a_batch() {
        let _turn = BROWSER.lock().unwrap_or_else(PoisonError::into_inner);
        let library = TestLibrary::new("browse-many");
        let pack = library.add_pack("Icons", "tester.icons");
        let request: Vec<PackSpriteRef> = (0..THUMB_BATCH_LIMIT + 20)
            .map(|index| {
                let stem = format!("player_{index:03}");
                write_sheet(&pack.join("icons"), &stem, &["part_001.png"]);
                frame(&format!("icons/{stem}.plist"), "part_001.png")
            })
            .collect();

        let thumbs =
            pack_sprite_thumbs(&pack.to_string_lossy(), &request, &library.layout).expect("thumbs");
        assert_eq!(thumbs.len(), THUMB_BATCH_LIMIT);
        assert!(thumbs.iter().all(Option::is_some));
        let guard = session_lock();
        let session = guard.as_ref().expect("session");
        assert_eq!(session.decoded.len(), THUMB_DECODED_SHEETS_MAX);
    }

    #[test]
    fn an_editor_opens_the_sheet_image_or_the_loose_image() {
        let _turn = BROWSER.lock().unwrap_or_else(PoisonError::into_inner);
        let library = TestLibrary::new("browse-editor");
        let pack = sample_pack(&library);
        let pack_dir = pack.to_string_lossy().into_owned();
        let file = |sprite: PackSpriteRef| pack_image_file(&pack_dir, &sprite, &library.layout);

        // The path as the library knows it, for editors that cannot open a canonical one.
        assert_eq!(
            file(frame("icons/player_01-uhd.plist", "player_01_001.png")),
            Ok(pack.join("icons").join("player_01-uhd.png"))
        );
        assert_eq!(
            file(image("GJ_button_01-uhd.png")),
            Ok(pack.join("GJ_button_01-uhd.png"))
        );

        // Only what the listing names, and only while it is there.
        fs::write(library.base().join("secret.png"), b"secret").expect("file");
        for sprite in [
            image("pack.png"),
            image("../../secret.png"),
            image(&library.base().join("secret.png").to_string_lossy()),
            image("icons/player_01-uhd.png"),
            frame("../other.plist", "a_001.png"),
            frame("GJ_GameSheet03-uhd.png", "a_001.png"),
        ] {
            assert!(file(sprite.clone()).is_err(), "{sprite:?}");
        }
        fs::remove_file(pack.join("GJ_button_01-uhd.png")).expect("remove");
        assert!(file(image("GJ_button_01-uhd.png")).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(
                library.base().join("secret.png"),
                pack.join("GJ_button_01-uhd.png"),
            )
            .expect("link");
            assert!(file(image("GJ_button_01-uhd.png")).is_err());
        }

        let outside = library.base().to_string_lossy();
        assert!(pack_image_file(&outside, &image("secret.png"), &library.layout).is_err());
        close_pack_browser();
    }

    #[test]
    fn lists_the_pack_again_only_after_a_change() {
        let _turn = BROWSER.lock().unwrap_or_else(PoisonError::into_inner);
        let library = TestLibrary::new("browse-refresh");
        let pack = sample_pack(&library);
        let pack_dir = pack.to_string_lossy().into_owned();
        let refresh = || refresh_pack_browser(&pack_dir, &library.layout).expect("refresh");
        let button = || {
            pack_sprite_thumbs(&pack_dir, &[image("GJ_button_01-uhd.png")], &library.layout)
                .expect("thumbs")
                .remove(0)
                .expect("thumb")
        };
        browse_pack_sprites(&pack_dir, &library.layout).expect("browse");
        assert_eq!(refresh(), None);
        let old = button();

        // An editor saved the image. The list is the same, the picture is not.
        RgbaImage::from_pixel(40, 90, image::Rgba([200, 20, 30, 255]))
            .save(pack.join("GJ_button_01-uhd.png"))
            .expect("image");
        let listed = refresh().expect("changed");
        assert_eq!(listed.images, ["GJ_button_01-uhd.png"]);
        assert_ne!(button(), old);
        assert_eq!(refresh(), None);

        fs::remove_file(pack.join("GJ_button_01-uhd.png")).expect("remove");
        assert!(refresh().expect("changed").images.is_empty());

        // Another pack, or none, is open.
        close_pack_browser();
        assert!(refresh().is_some());
        close_pack_browser();
    }

    #[test]
    fn refuses_folders_that_are_not_library_packs() {
        let library = TestLibrary::new("browse-outside");
        let outside = library.base().join("outside");
        fs::create_dir_all(&outside).expect("folder");
        for dir in [outside, library.layout.texture_loader_packs()] {
            assert!(browse_pack_sprites(&dir.to_string_lossy(), &library.layout).is_err());
            assert!(pack_sprite_thumbs(&dir.to_string_lossy(), &[], &library.layout).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn does_not_follow_links_out_of_the_pack() {
        use std::os::unix::fs::symlink;

        let _turn = BROWSER.lock().unwrap_or_else(PoisonError::into_inner);
        let library = TestLibrary::new("browse-links");
        let pack = library.add_pack("Linked", "tester.linked");
        let outside = library.base().join("outside");
        write_sheet(&outside, "secret", &["secret_001.png"]);
        symlink(&outside, pack.join("icons")).expect("link");
        symlink(outside.join("secret.png"), pack.join("loose.png")).expect("link");
        // A real plist whose image is a link.
        fs::copy(outside.join("secret.plist"), pack.join("half.plist")).expect("plist");
        symlink(outside.join("secret.png"), pack.join("half.png")).expect("link");

        let found = browse_pack_sprites(&pack.to_string_lossy(), &library.layout).expect("browse");
        assert_eq!(found, PackSprites::default());

        let linked_pack = library.layout.texture_loader_packs().join("Linked Folder");
        symlink(&outside, &linked_pack).expect("link");
        assert!(browse_pack_sprites(&linked_pack.to_string_lossy(), &library.layout).is_err());
    }
}
