//! Which folder of a pack the game reads, and the sounds that are in the pack.

use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use rayon::prelude::*;
use serde::{Deserialize, Serialize};

use crate::core::audio::decode::{read_header, SoundFormat, SoundHeader};
use crate::core::audio::slots::{slot_of_file_name, slot_of_stem, Slot, SlotFormat};
use crate::core::errors::AppError;
use crate::core::pack_tree::slash_path;
#[cfg(not(target_os = "android"))]
use crate::core::safe_fs::ensure_canonical_under_root;
use crate::core::safe_fs::parse_user_absolute_path;

const AUDIO_EXTENSIONS: [&str; 7] = ["mp3", "ogg", "wav", "flac", "m4a", "aac", "opus"];
/// Any folder can be chosen, also one that holds a whole disk.
const MAX_ENTRIES: usize = 50_000;
const MAX_DEPTH: usize = 8;

/// What tells a file from a later version of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStamp {
    pub name: String,
    pub bytes: u64,
    /// Milliseconds since 1970.
    pub modified_ms: u64,
}

impl FileStamp {
    pub fn of(path: &Path) -> Result<Self, AppError> {
        let meta = fs::metadata(path)?;
        Ok(Self {
            name: file_name(path),
            bytes: meta.len(),
            modified_ms: meta
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |elapsed| elapsed.as_millis() as u64),
        })
    }
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

/// An audio file of the pack.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSound {
    pub path: String,
    /// Below the pack folder, with `/`.
    pub relative: String,
    #[serde(flatten)]
    pub stamp: FileStamp,
    /// `None` when the file cannot be read as sound.
    pub header: Option<SoundHeader>,
}

/// A sound of the game that the pack replaces.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Replacement {
    pub slot: &'static str,
    #[serde(flatten)]
    pub sound: PackSound,
    /// The name is right except for its letter case, which some systems do not accept.
    pub case_differs: bool,
    /// The content is another format than the name says.
    pub format_differs: bool,
}

/// Why the game does not use an audio file of the pack.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UnusedReason {
    /// No sound of the game has this name.
    UnknownName,
    /// The right name with the wrong extension.
    WrongExtension,
    /// The right name, in a folder where the game does not look.
    WrongFolder,
    /// Another file of the same name, in other letter case, is used.
    Duplicate,
    /// A link can point outside the pack, so it is not followed.
    Link,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnusedSound {
    #[serde(flatten)]
    pub sound: PackSound,
    pub reason: UnusedReason,
    /// The sound of the game it was probably meant for.
    pub slot: Option<&'static str>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackAudio {
    pub pack_dir: String,
    /// The folder below the pack where the game looks, with `/`. Empty for the pack itself.
    pub game_folder: String,
    pub replacements: Vec<Replacement>,
    pub unused: Vec<UnusedSound>,
    /// The folder is so large that not all of it was searched.
    pub incomplete: bool,
}

/// The folder the user chose, checked.
pub fn resolve_pack(pack_dir: &str) -> Result<PathBuf, AppError> {
    let pack = parse_user_absolute_path(pack_dir)?;
    if pack.is_dir() {
        Ok(pack)
    } else {
        Err(AppError::InvalidPath("this folder does not exist"))
    }
}

/// The folder of the pack that Texture Loader adds to the game's search paths. Only files
/// directly in it are found. This repeats `findResourcesPath` of Texture Loader (its source and
/// commit are in docs/app/audio.md), so a sound is written where it will be heard.
pub fn game_folder(pack: &Path) -> Result<PathBuf, AppError> {
    let mut left = MAX_ENTRIES;
    let folder = find_game_folder(pack, 0, &mut left)?.unwrap_or_else(|| pack.to_path_buf());
    // Android cannot always resolve a path in shared storage. No link is followed to get here.
    #[cfg(not(target_os = "android"))]
    ensure_canonical_under_root(&folder, pack)?;
    Ok(folder)
}

fn find_game_folder(
    folder: &Path,
    depth: usize,
    left: &mut usize,
) -> Result<Option<PathBuf>, AppError> {
    let mut folders = Vec::new();
    let mut has_game_files = false;
    let mut linked_resources = false;
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        *left = left.saturating_sub(1);
        let name = entry.file_name();
        let kind = entry.file_type()?;
        linked_resources |= kind.is_symlink() && name == OsStr::new("Resources");
        if kind.is_dir() {
            folders.push(entry.path());
        } else {
            has_game_files |= is_game_file(&name.to_string_lossy());
        }
    }
    if folder.join("pack.json").exists() || folder.join("pack.png").exists() {
        return Ok(Some(folder.to_path_buf()));
    }
    // Texture Loader would follow it, so no other folder is right either.
    if linked_resources {
        return Err(AppError::InvalidOperation(
            "the `Resources` folder of this pack is a link to another folder, so it cannot be used here",
        ));
    }
    let resources = folder.join("Resources");
    if resources.is_dir() {
        return Ok(Some(resources));
    }
    if folder.join("icons").is_dir() || has_game_files {
        return Ok(Some(folder.to_path_buf()));
    }
    if depth >= MAX_DEPTH {
        return Ok(None);
    }
    folders.sort();
    for inner in folders {
        if *left == 0 {
            break;
        }
        match find_game_folder(&inner, depth + 1, left) {
            Ok(Some(found)) => return Ok(Some(found)),
            // A folder that cannot be opened is not what the game uses either.
            Ok(None) | Err(AppError::IoError(_)) => {}
            Err(err) => return Err(err),
        }
    }
    Ok(None)
}

fn is_game_file(name: &str) -> bool {
    match name.rsplit_once('.') {
        Some((_, "plist" | "ogg" | "mp3")) => true,
        Some((stem, "png")) => {
            stem.starts_with("GJ_") || stem.ends_with("-hd") || stem.ends_with("-uhd")
        }
        _ => false,
    }
}

/// The file in `folder` that the game uses for `slot`: the exact name, or else one that only
/// differs in letter case.
pub fn file_of_slot(folder: &Path, slot: &Slot) -> Result<Option<PathBuf>, AppError> {
    Ok(used_name(slot, &file_names(folder)?).map(|name| folder.join(name)))
}

/// The files right in `folder`, without links and folders.
fn file_names(folder: &Path) -> Result<Vec<String>, AppError> {
    let mut names = Vec::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        if entry.file_type()?.is_file() {
            names.push(entry.file_name().to_string_lossy().into_owned());
        }
    }
    Ok(names)
}

/// The one of `names` that the game uses for `slot`.
fn used_name<'a>(slot: &Slot, names: &'a [String]) -> Option<&'a str> {
    names
        .iter()
        .map(String::as_str)
        .filter(|name| name.eq_ignore_ascii_case(&slot.file))
        .reduce(|best, name| {
            if better_name(slot, name, best) {
                name
            } else {
                best
            }
        })
}

fn better_name(slot: &Slot, name: &str, than: &str) -> bool {
    than != slot.file && (name == slot.file || name < than)
}

struct Candidate {
    path: PathBuf,
    relative: PathBuf,
    link: bool,
}

/// Everything in the pack that is audio. Nothing is left out without saying so.
pub fn scan_pack(pack_dir: &str) -> Result<PackAudio, AppError> {
    let pack = resolve_pack(pack_dir)?;
    let folder = game_folder(&pack)?;
    let (candidates, incomplete) = audio_files(&pack)?;
    // Read once for all sounds. A pack can have thousands of files beside them.
    let names = file_names(&folder)?;
    let sounds: Vec<(Candidate, PackSound)> = candidates
        .into_par_iter()
        .filter_map(|candidate| {
            let stamp = if candidate.link {
                FileStamp {
                    name: file_name(&candidate.path),
                    bytes: 0,
                    modified_ms: 0,
                }
            } else {
                // Gone since the folder was listed.
                FileStamp::of(&candidate.path).ok()?
            };
            let header = (!candidate.link)
                .then(|| read_header(&candidate.path).ok())
                .flatten();
            let sound = PackSound {
                path: candidate.path.to_string_lossy().into_owned(),
                relative: slash_path(&candidate.relative),
                stamp,
                header,
            };
            Some((candidate, sound))
        })
        .collect();

    let mut replacements: Vec<Replacement> = Vec::new();
    let mut unused: Vec<UnusedSound> = Vec::new();
    for (candidate, sound) in sounds {
        let by_name = slot_of_file_name(&sound.stamp.name);
        let in_game_folder = candidate.path.parent() == Some(folder.as_path());
        let reason = match by_name {
            _ if candidate.link => UnusedReason::Link,
            Some(_) if !in_game_folder => UnusedReason::WrongFolder,
            Some(slot) => {
                if used_name(slot, &names) == Some(sound.stamp.name.as_str()) {
                    replacements.push(replacement(slot, sound));
                    continue;
                }
                UnusedReason::Duplicate
            }
            None if slot_of_stem(&sound.stamp.name).is_some() => UnusedReason::WrongExtension,
            None => UnusedReason::UnknownName,
        };
        unused.push(UnusedSound {
            slot: slot_of_stem(&sound.stamp.name).map(|slot| slot.id.as_str()),
            sound,
            reason,
        });
    }
    Ok(PackAudio {
        pack_dir: pack.to_string_lossy().into_owned(),
        game_folder: folder
            .strip_prefix(&pack)
            .map(slash_path)
            .unwrap_or_default(),
        replacements,
        unused,
        incomplete,
    })
}

fn replacement(slot: &'static Slot, sound: PackSound) -> Replacement {
    let expected = match slot.format() {
        SlotFormat::Mp3 => SoundFormat::Mp3,
        SlotFormat::Ogg => SoundFormat::Ogg,
    };
    Replacement {
        slot: &slot.id,
        case_differs: sound.stamp.name != slot.file,
        format_differs: sound
            .header
            .as_ref()
            .is_some_and(|header| header.format != expected),
        sound,
    }
}

/// Sorted by path. Links are listed but not followed.
fn audio_files(pack: &Path) -> Result<(Vec<Candidate>, bool), AppError> {
    let mut files = Vec::new();
    let mut incomplete = false;
    let mut entries = 0;
    let mut stack = vec![(PathBuf::new(), 0)];
    while let Some((folder, depth)) = stack.pop() {
        let listed = match fs::read_dir(pack.join(&folder)) {
            Ok(listed) => listed,
            Err(err) if depth == 0 => return Err(err.into()),
            Err(_) => {
                incomplete = true;
                continue;
            }
        };
        for entry in listed {
            let entry = entry?;
            entries += 1;
            if entries > MAX_ENTRIES {
                files.sort_by(|a: &Candidate, b| a.relative.cmp(&b.relative));
                return Ok((files, true));
            }
            let relative = folder.join(entry.file_name());
            let kind = entry.file_type()?;
            if kind.is_dir() {
                if depth < MAX_DEPTH {
                    stack.push((relative, depth + 1));
                } else {
                    incomplete = true;
                }
            } else if is_audio_name(&relative) {
                files.push(Candidate {
                    path: entry.path(),
                    relative,
                    link: !kind.is_file(),
                });
            }
        }
    }
    files.sort_by(|a, b| a.relative.cmp(&b.relative));
    Ok((files, incomplete))
}

fn is_audio_name(path: &Path) -> bool {
    path.extension()
        .and_then(OsStr::to_str)
        .is_some_and(|found| {
            AUDIO_EXTENSIONS
                .iter()
                .any(|known| found.eq_ignore_ascii_case(known))
        })
}
