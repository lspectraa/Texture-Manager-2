//! Copy picked files/folders into the app sandbox and export results.
//!
//! Desktop import is a no-op (returns the original absolute path). Android copies
//! into `{game-files}/imports` so existing commands only see sandbox paths.

use std::fs;
use std::io::{BufWriter, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use zip::write::{PreparedZipFile, SimpleFileOptions};
use zip::CompressionMethod;
use zip::ZipWriter;

use crate::core::dir_entry::{entry_kind, EntryKind};
use crate::core::errors::AppError;
use crate::core::game_files::resolve_game_files_root;
use crate::core::safe_fs::{is_safe_path_segment, parse_user_absolute_path};

fn timestamp_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn copy_recursive(from: &Path, to: &Path) -> Result<(), AppError> {
    if from.is_file() {
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(from, to)?;
        return Ok(());
    }
    if !from.is_dir() {
        return Err(AppError::IoError(
            "Selected path is not a readable file or folder.".to_string(),
        ));
    }
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let dest = to.join(entry.file_name());
        copy_recursive(&entry.path(), &dest)?;
    }
    Ok(())
}

#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn unique_import_dest(root: &Path, source: &Path) -> PathBuf {
    let stamp = timestamp_millis();
    let name = source
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| is_safe_path_segment(value))
        .unwrap_or("import");
    root.join(format!("{stamp}-{name}"))
}

/// Copy a picked file/folder into the sandbox on Android; pass through on desktop.
pub fn import_user_path(source_path: &str) -> Result<PathBuf, AppError> {
    #[cfg(not(target_os = "android"))]
    {
        parse_user_absolute_path(source_path)
    }

    #[cfg(target_os = "android")]
    {
        let src = PathBuf::from(source_path.trim());
        if !src.exists() {
            return Err(AppError::IoError(
                "Selected path is not a readable file or folder. Pick it again from the file picker."
                    .to_string(),
            ));
        }
        // If the path is already an accessible absolute filesystem path, pass it through directly.
        if src.is_absolute() {
            return Ok(src);
        }
        let imports = resolve_game_files_root().join("imports");
        fs::create_dir_all(&imports)?;
        let dest = unique_import_dest(&imports, &src);
        copy_recursive(&src, &dest)?;
        Ok(dest)
    }
}

pub fn allocate_output_dir(tool_id: &str) -> Result<PathBuf, AppError> {
    let safe_tool = if is_safe_path_segment(tool_id) {
        tool_id
    } else {
        "tool"
    };

    #[cfg(target_os = "android")]
    {
        use crate::core::game_files::android_geode_internal_storage_roots;
        for root in android_geode_internal_storage_roots() {
            if !root.exists() {
                continue;
            }
            for sub in &[
                "Download/TextureManager2",
                "Documents/TextureManager2",
                "TextureManager2",
            ] {
                let candidate = root.join(sub).join("outputs").join(safe_tool);
                if fs::create_dir_all(&candidate).is_ok() {
                    return Ok(candidate);
                }
            }
        }
    }

    let dir = resolve_game_files_root().join("outputs").join(safe_tool);
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Write buffer for the zip file (PERF-11). Without it every zip header and compressed chunk
/// is its own write system call; 1 MiB keeps the number of writes low on slow storage.
pub(crate) const ZIP_WRITE_BUFFER_BYTES: usize = 1 << 20;

/// Cap parallel deflate jobs. Each job holds one uncompressed file.
const ZIP_EXPORT_MAX_THREADS: usize = 8;
/// Uncompressed bytes that may be read and not yet written to the zip.
const ZIP_EXPORT_MAX_IN_FLIGHT_BYTES: u64 = 32 * 1024 * 1024;
/// Small files that may be read and not yet written to the zip, per compression thread.
const ZIP_EXPORT_FILES_PER_THREAD: usize = 8;

pub(crate) enum ZipWalkEntry {
    Directory(String),
    File {
        name: String,
        path: PathBuf,
        len: u64,
    },
}

fn zip_export_threads() -> usize {
    std::thread::available_parallelism()
        .map(|count| count.get())
        .unwrap_or(1)
        .clamp(1, ZIP_EXPORT_MAX_THREADS)
}

fn collect_zip_entries(
    root: &Path,
    current: &Path,
    out: &mut Vec<ZipWalkEntry>,
) -> Result<(), AppError> {
    for entry in fs::read_dir(current)? {
        let entry = entry?;
        let path = entry.path();
        let relative = path
            .strip_prefix(root)
            .map_err(|_| AppError::IoError("failed to build zip entry path".to_string()))?;
        let name = relative.to_string_lossy().replace('\\', "/");
        match entry_kind(&entry) {
            EntryKind::Dir => {
                out.push(ZipWalkEntry::Directory(format!("{name}/")));
                collect_zip_entries(root, &path, out)?;
            }
            EntryKind::File => {
                let len = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
                out.push(ZipWalkEntry::File { name, path, len });
            }
            EntryKind::Other => {}
        }
    }
    Ok(())
}

fn deflate_file_options() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)
}

fn prepare_zip_file(name: &str, path: &Path) -> Result<PreparedZipFile, AppError> {
    // One whole-file write, matching the previous sequential writer. `io::copy`
    // feeds Deflate in smaller pieces and changes some compressed streams.
    let bytes = fs::read(path)?;
    PreparedZipFile::from_data(name, deflate_file_options(), &bytes)
        .map_err(|err| AppError::IoError(format!("failed to compress zip file: {err}")))
}

fn zip_add_directory<W: Write + Seek>(zip: &mut ZipWriter<W>, name: &str) -> Result<(), AppError> {
    zip.add_directory(name, SimpleFileOptions::default())
        .map_err(|err| AppError::IoError(format!("failed to add zip directory: {err}")))
}

/// Files handed to the compression threads and not yet written to the zip.
struct ZipExportState {
    /// Index of the next file to compress.
    next: usize,
    in_flight_files: usize,
    in_flight_bytes: u64,
    finished: Vec<Option<Result<PreparedZipFile, AppError>>>,
    /// Set when the export fails or a compression thread panics: everybody stops waiting.
    stopped: bool,
}

struct ZipExportQueue<'a> {
    files: Vec<(&'a str, &'a Path, u64)>,
    max_in_flight_files: usize,
    state: Mutex<ZipExportState>,
    changed: Condvar,
}

impl ZipExportQueue<'_> {
    fn lock(&self) -> MutexGuard<'_, ZipExportState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait<'g>(&self, state: MutexGuard<'g, ZipExportState>) -> MutexGuard<'g, ZipExportState> {
        self.changed
            .wait(state)
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn stop(&self) {
        self.lock().stopped = true;
        self.changed.notify_all();
    }

    /// Takes files in order while the in-flight limits allow it, until none are left.
    fn compress_files(&self) {
        let mut state = self.lock();
        while !state.stopped {
            let index = state.next;
            let Some(&(name, path, len)) = self.files.get(index) else {
                return;
            };
            let has_room = state.in_flight_files < self.max_in_flight_files
                && state.in_flight_bytes.saturating_add(len) <= ZIP_EXPORT_MAX_IN_FLIGHT_BYTES;
            // A file over the byte limit runs alone.
            if state.in_flight_files > 0 && !has_room {
                state = self.wait(state);
                continue;
            }
            state.next += 1;
            state.in_flight_files += 1;
            state.in_flight_bytes += len;
            drop(state);
            let prepared = prepare_zip_file(name, path);
            state = self.lock();
            state.finished[index] = Some(prepared);
            self.changed.notify_all();
        }
    }

    /// Waits for the file at `index`.
    fn take(&self, index: usize) -> Result<PreparedZipFile, AppError> {
        let mut state = self.lock();
        loop {
            if let Some(prepared) = state.finished[index].take() {
                return prepared;
            }
            if state.stopped {
                return Err(AppError::IoError(format!(
                    "failed to compress zip file `{}`",
                    self.files[index].0
                )));
            }
            state = self.wait(state);
        }
    }

    /// The file at `index` is written: make room for the next ones.
    fn release(&self, index: usize) {
        let mut state = self.lock();
        state.in_flight_files -= 1;
        state.in_flight_bytes -= self.files[index].2;
        drop(state);
        self.changed.notify_all();
    }
}

/// Stops the queue when it goes out of scope, also while a panic unwinds, so that no thread
/// waits for work that will never come.
struct StopOnDrop<'a, 'b>(&'a ZipExportQueue<'b>);

impl Drop for StopOnDrop<'_, '_> {
    fn drop(&mut self) {
        self.0.stop();
    }
}

/// Compress files on a bounded set of threads and append them in `read_dir` order. A slow file
/// only holds back the writer: the other threads keep compressing until
/// [`ZIP_EXPORT_MAX_IN_FLIGHT_BYTES`] are waiting behind it.
/// Prepared entries store sizes in the local header, so the zip container bytes
/// differ from the old single-threaded writer. Extracted bytes do not.
pub(crate) fn write_zip_entries<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    entries: &[ZipWalkEntry],
) -> Result<(), AppError> {
    let files: Vec<(&str, &Path, u64)> = entries
        .iter()
        .filter_map(|entry| match entry {
            ZipWalkEntry::Directory(_) => None,
            ZipWalkEntry::File { name, path, len } => Some((name.as_str(), path.as_path(), *len)),
        })
        .collect();
    let threads = zip_export_threads().min(files.len());
    let queue = ZipExportQueue {
        max_in_flight_files: threads * ZIP_EXPORT_FILES_PER_THREAD,
        state: Mutex::new(ZipExportState {
            next: 0,
            in_flight_files: 0,
            in_flight_bytes: 0,
            finished: files.iter().map(|_| None).collect(),
            stopped: false,
        }),
        changed: Condvar::new(),
        files,
    };

    std::thread::scope(|scope| {
        let _stop_when_done = StopOnDrop(&queue);
        for _ in 0..threads {
            scope.spawn(|| {
                let stop_on_panic = StopOnDrop(&queue);
                queue.compress_files();
                std::mem::forget(stop_on_panic);
            });
        }
        let mut next_file = 0;
        for entry in entries {
            match entry {
                ZipWalkEntry::Directory(name) => zip_add_directory(zip, name)?,
                ZipWalkEntry::File { .. } => {
                    let prepared = queue.take(next_file)?;
                    zip.add_prepared_file(prepared).map_err(|err| {
                        AppError::IoError(format!("failed to write zip file: {err}"))
                    })?;
                    queue.release(next_file);
                    next_file += 1;
                }
            }
        }
        Ok(())
    })
}

pub fn export_directory_as_zip(source_dir: &str, zip_path: &str) -> Result<(), AppError> {
    let source = parse_user_absolute_path(source_dir)?;
    if !source.is_dir() {
        return Err(AppError::IoError(
            "Output folder does not exist or is not a directory.".to_string(),
        ));
    }
    let dest = parse_user_absolute_path(zip_path)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let file = fs::File::create(&dest).map_err(|err| {
        AppError::IoError(format!(
            "failed to create zip at `{}`: {err}",
            dest.display()
        ))
    })?;
    let mut entries = Vec::new();
    collect_zip_entries(&source, &source, &mut entries)?;
    let mut zip = ZipWriter::new(BufWriter::with_capacity(ZIP_WRITE_BUFFER_BYTES, file));
    write_zip_entries(&mut zip, &entries)?;
    let mut writer = zip
        .finish()
        .map_err(|err| AppError::IoError(format!("failed to finish zip: {err}")))?;
    // Surface write errors here; dropping a BufWriter would silently ignore them.
    writer
        .flush()
        .map_err(|err| AppError::IoError(format!("failed to finish zip: {err}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allocate_output_dir_creates_expected_structure() {
        let dir = allocate_output_dir("test_tool").expect("allocate_output_dir failed");
        assert!(dir.exists());
        assert!(dir.is_dir());
        let path_str = dir.to_string_lossy().replace('\\', "/");
        assert!(path_str.contains("/outputs/test_tool"));
        // Clean up
        let _ = fs::remove_dir_all(&dir);
    }

    fn zip_test_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tm-zip-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    /// Nested folders, an empty folder, a real PNG, text, an empty file and a file larger than
    /// both the zip write buffer and the `io::copy` chunk size.
    fn write_sample_tree(root: &Path) {
        fs::create_dir_all(root.join("icons").join("nested")).expect("nested dir");
        fs::create_dir_all(root.join("empty")).expect("empty dir");
        let mut image = image::RgbaImage::new(64, 48);
        for (x, y, pixel) in image.enumerate_pixels_mut() {
            *pixel = image::Rgba([(x * 4) as u8, (y * 5) as u8, ((x + y) * 3) as u8, 255]);
        }
        image
            .save(root.join("icons").join("player_01-uhd.png"))
            .expect("png");
        fs::write(root.join("readme.txt"), b"Texture Manager 2 output\n").expect("txt");
        fs::write(root.join("icons").join("nested").join("empty.txt"), b"").expect("empty");
        let mut state = 0x2545_f491_4f6c_dd1d_u64;
        let big: Vec<u8> = (0..(ZIP_WRITE_BUFFER_BYTES + 300_000))
            .map(|index| {
                if (index / 4096) % 2 == 0 {
                    (index % 7) as u8
                } else {
                    state ^= state << 13;
                    state ^= state >> 7;
                    state ^= state << 17;
                    state as u8
                }
            })
            .collect();
        fs::write(root.join("icons").join("nested").join("big.bin"), big).expect("big");
        // Sprite-like PNGs larger than 8 KiB: feeding these to Deflate in smaller pieces
        // (e.g. `io::copy`) changes some compressed streams, which this tree must expose.
        let sheet = root.join("GJ_GameSheet-uhd");
        fs::create_dir_all(&sheet).expect("sheet dir");
        for index in 0..24_u32 {
            let side = 90 + index * 7;
            let sprite = image::RgbaImage::from_fn(side, side - index, |x, y| {
                let center = side as f32 / 2.0;
                let dx = (x as f32 - center) / center;
                let dy = (y as f32 - center) / center;
                let distance = (dx * dx + dy * dy).sqrt();
                let alpha = ((1.0 - distance) * center / 1.5).clamp(0.0, 1.0);
                let shade = (200.0 - 90.0 * distance - 20.0 * dy) as u8;
                let texture = (((x / 6 + y / 6 + index) % 5) * 6) as u8;
                image::Rgba([
                    shade.saturating_add(texture),
                    shade / 2 + index as u8,
                    255 - shade,
                    (alpha * 255.0) as u8,
                ])
            });
            sprite
                .save(sheet.join(format!("frame_{index:02}.png")))
                .expect("sprite png");
        }
    }

    /// Relative names the zip should hold: files as `a/b.png`, folders as `a/`.
    fn expected_zip_names(root: &Path, current: &Path, out: &mut Vec<String>) {
        for entry in fs::read_dir(current).expect("read_dir") {
            let path = entry.expect("entry").path();
            let name = path
                .strip_prefix(root)
                .expect("relative")
                .to_string_lossy()
                .replace('\\', "/");
            if path.is_dir() {
                out.push(format!("{name}/"));
                expected_zip_names(root, &path, out);
            } else {
                out.push(name);
            }
        }
    }

    /// Pre-PERF-11 writer, verbatim: unbuffered `File`, whole-file `fs::read` + `write_all`.
    #[allow(clippy::needless_borrows_for_generic_args)] // kept verbatim
    fn zip_walk_reference(
        zip: &mut ZipWriter<fs::File>,
        root: &Path,
        current: &Path,
    ) -> Result<(), AppError> {
        for entry in fs::read_dir(current)? {
            let entry = entry?;
            let path = entry.path();
            let relative = path
                .strip_prefix(root)
                .map_err(|_| AppError::IoError("failed to build zip entry path".to_string()))?;
            let name = relative.to_string_lossy().replace('\\', "/");
            if path.is_dir() {
                zip.add_directory(&format!("{name}/"), SimpleFileOptions::default())
                    .map_err(|err| {
                        AppError::IoError(format!("failed to add zip directory: {err}"))
                    })?;
                zip_walk_reference(zip, root, &path)?;
            } else if path.is_file() {
                zip.start_file(
                    &name,
                    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
                )
                .map_err(|err| AppError::IoError(format!("failed to start zip file: {err}")))?;
                let bytes = fs::read(&path)?;
                zip.write_all(&bytes)
                    .map_err(|err| AppError::IoError(format!("failed to write zip file: {err}")))?;
            }
        }
        Ok(())
    }

    #[test]
    fn export_directory_as_zip_roundtrip() {
        use std::io::Read;

        let dir = zip_test_dir("roundtrip");
        let source = dir.join("output");
        write_sample_tree(&source);
        let zip_path = dir.join("output.zip");
        export_directory_as_zip(&source.to_string_lossy(), &zip_path.to_string_lossy())
            .expect("export zip");

        let mut archive =
            zip::ZipArchive::new(fs::File::open(&zip_path).expect("open zip")).expect("read zip");
        let mut names: Vec<String> = archive
            .file_names()
            .map(|name| name.expect("zip entry name").into_owned())
            .collect();
        let mut expected = Vec::new();
        expected_zip_names(&source, &source, &mut expected);
        names.sort();
        expected.sort();
        assert_eq!(names, expected);

        for name in expected.iter().filter(|name| !name.ends_with('/')) {
            let mut entry = archive.by_name(name).expect("zip entry");
            assert_eq!(entry.compression(), CompressionMethod::Deflated, "{name}");
            let mut unzipped = Vec::new();
            entry.read_to_end(&mut unzipped).expect("unzip entry");
            let on_disk = fs::read(source.join(path_from_zip_name(name))).expect("source file");
            assert_eq!(unzipped, on_disk, "{name}");
        }

        let _ = fs::remove_dir_all(&dir);
    }

    fn path_from_zip_name(name: &str) -> PathBuf {
        name.split('/').collect()
    }

    #[test]
    fn export_directory_as_zip_matches_reference_contents() {
        use std::io::Read;

        let dir = zip_test_dir("identical");
        let source = dir.join("output");
        write_sample_tree(&source);

        let new_zip = dir.join("new.zip");
        export_directory_as_zip(&source.to_string_lossy(), &new_zip.to_string_lossy())
            .expect("export zip");

        let old_zip = dir.join("old.zip");
        let mut zip = ZipWriter::new(fs::File::create(&old_zip).expect("create old zip"));
        zip_walk_reference(&mut zip, &source, &source).expect("reference walk");
        zip.finish().expect("finish reference zip");

        // Prepared entries store CRC and sizes in the local header, so the container
        // bytes differ from the sequential writer. Names, order, method, and bytes do not.
        let mut expected_order = Vec::new();
        expected_zip_names(&source, &source, &mut expected_order);
        let read_archive = |path: &Path| {
            zip::ZipArchive::new(fs::File::open(path).expect("open zip")).expect("read zip")
        };
        let mut new_archive = read_archive(&new_zip);
        let mut old_archive = read_archive(&old_zip);
        let names = |archive: &mut zip::ZipArchive<fs::File>| -> Vec<String> {
            archive
                .file_names()
                .map(|name| name.expect("zip entry name").into_owned())
                .collect()
        };
        let new_names = names(&mut new_archive);
        let old_names = names(&mut old_archive);
        assert_eq!(new_names, expected_order);
        assert_eq!(old_names, expected_order);
        for name in expected_order.iter().filter(|name| !name.ends_with('/')) {
            let mut new_entry = new_archive.by_name(name).expect("new entry");
            let mut old_entry = old_archive.by_name(name).expect("old entry");
            assert_eq!(
                new_entry.compression(),
                CompressionMethod::Deflated,
                "{name}"
            );
            assert_eq!(
                old_entry.compression(),
                CompressionMethod::Deflated,
                "{name}"
            );
            let mut new_bytes = Vec::new();
            let mut old_bytes = Vec::new();
            new_entry.read_to_end(&mut new_bytes).expect("unzip new");
            old_entry.read_to_end(&mut old_bytes).expect("unzip old");
            assert_eq!(new_bytes, old_bytes, "{name}");
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn many_files_keep_their_order_and_bytes() {
        let root = zip_test_dir("many-src");
        let out = zip_test_dir("many-out");
        for index in 0..300usize {
            let folder = root.join(format!("folder_{}", index % 5));
            fs::create_dir_all(&folder).expect("folder");
            // Every 50th file is large, so small files finish long before it.
            let len = if index % 50 == 0 { 400_000 } else { index };
            let bytes: Vec<u8> = (0..len).map(|i| ((i * 7 + index) % 253) as u8).collect();
            fs::write(folder.join(format!("file_{index}.bin")), bytes).expect("file");
        }
        let zip_path = out.join("many.zip");
        export_directory_as_zip(&root.to_string_lossy(), &zip_path.to_string_lossy())
            .expect("export");

        let mut expected = Vec::new();
        expected_zip_names(&root, &root, &mut expected);
        let mut archive =
            zip::ZipArchive::new(fs::File::open(&zip_path).expect("zip")).expect("archive");
        assert_eq!(archive.len(), expected.len());
        for (index, name) in expected.iter().enumerate() {
            let mut entry = archive.by_index(index).expect("entry");
            assert_eq!(&entry.name().expect("name").into_owned(), name);
            if entry.is_file() {
                let mut bytes = Vec::new();
                std::io::Read::read_to_end(&mut entry, &mut bytes).expect("read");
                assert_eq!(
                    bytes,
                    fs::read(root.join(path_from_zip_name(name))).expect("source")
                );
            }
        }
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&out);
    }

    #[test]
    fn a_file_that_cannot_be_read_fails_the_export() {
        let out = zip_test_dir("unreadable");
        let mut entries: Vec<ZipWalkEntry> = (0..40)
            .map(|index| {
                let path = out.join(format!("file_{index}"));
                fs::write(&path, [index as u8; 100]).expect("file");
                ZipWalkEntry::File {
                    name: format!("file_{index}"),
                    path,
                    len: 100,
                }
            })
            .collect();
        entries.insert(
            20,
            ZipWalkEntry::File {
                name: "missing".to_string(),
                path: out.join("missing"),
                len: 1,
            },
        );
        let mut zip = ZipWriter::new(std::io::Cursor::new(Vec::new()));
        assert!(write_zip_entries(&mut zip, &entries).is_err());
        let _ = fs::remove_dir_all(&out);
    }

    #[test]
    fn allocate_output_dir_sanitizes_unsafe_tool_name() {
        let dir = allocate_output_dir("../evil_path").expect("allocate_output_dir failed");
        assert!(dir.exists());
        let path_str = dir.to_string_lossy().replace('\\', "/");
        assert!(path_str.contains("/outputs/tool"));
        let _ = fs::remove_dir_all(&dir);
    }
}
