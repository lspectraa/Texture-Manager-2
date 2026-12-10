//! In-memory SHA-256 cache for Geometry Dash sheet files (PERF-06).
//!
//! Sheet lookups hashed the vanilla plist and PNG on every call (≈ 7 ms for a 10 MB atlas), even
//! when nothing had changed. [`sha256_file_cached`] remembers each file's hash together with its
//! length and modification time, and hashes again whenever either changes.
//!
//! Decision for PERF-06: the cache lives in memory only. Nothing is written to disk, so every file
//! is hashed again at least once per app session, and a stale entry cannot survive a restart.
//! On Android every call hashes (no cache), because shared storage can report coarse or unstable
//! modification times. Files modified within [`RECENT_WRITE_GUARD`] of the moment they are hashed
//! are not cached either, so a write in the same timestamp tick as the read cannot be missed.
//!
//! [`FileStamp`] is also the change detector of the parsed sprite-index cache
//! (`sprite_index.rs`).

use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};
#[cfg(not(target_os = "android"))]
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Mutex, OnceLock, PoisonError},
};

use sha2::{Digest, Sha256};

use crate::core::errors::AppError;

/// A file whose modification time is closer than this to "now" may still be written again in
/// the same timestamp tick (Linux file times move in kernel ticks of a few ms, FAT in 2 s steps),
/// so a later write could leave length and time unchanged. Such files are not cached.
pub(crate) const RECENT_WRITE_GUARD: Duration = Duration::from_secs(2);

/// Length + modification time of a file: the change detector of the in-memory caches.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct FileStamp {
    len: u64,
    modified: SystemTime,
}

impl FileStamp {
    /// `None` when the file is missing or its metadata or modification time cannot be read.
    pub(crate) fn of(path: &Path) -> Option<Self> {
        let meta = fs::metadata(path).ok()?;
        Some(Self {
            len: meta.len(),
            modified: meta.modified().ok()?,
        })
    }

    /// True once the modification time is at least [`RECENT_WRITE_GUARD`] old: any later
    /// write then gets a newer modification time, so a matching stamp means unchanged bytes.
    pub(crate) fn is_settled(&self) -> bool {
        SystemTime::now()
            .duration_since(self.modified)
            .map(|age| age >= RECENT_WRITE_GUARD)
            .unwrap_or(false)
    }
}

#[cfg(not(target_os = "android"))]
fn cache() -> &'static Mutex<HashMap<PathBuf, (FileStamp, String)>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, (FileStamp, String)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// SHA-256 (lower-case hex) of a file's bytes, always read from disk. Refreshes the cache entry.
pub fn sha256_file(path: &Path) -> Result<String, AppError> {
    #[cfg(not(target_os = "android"))]
    {
        // Stamp first: if the file changes while it is read, the next stamp differs.
        let stamp = FileStamp::of(path);
        let hash = hash_from_disk(path)?;
        let mut cache = cache().lock().unwrap_or_else(PoisonError::into_inner);
        match stamp.filter(FileStamp::is_settled) {
            Some(stamp) => {
                cache.insert(path.to_path_buf(), (stamp, hash.clone()));
            }
            None => {
                cache.remove(path);
            }
        }
        Ok(hash)
    }
    #[cfg(target_os = "android")]
    {
        hash_from_disk(path)
    }
}

/// Same result as [`sha256_file`], but reuses this session's hash while the file's length and
/// modification time are unchanged.
pub fn sha256_file_cached(path: &Path) -> Result<String, AppError> {
    #[cfg(not(target_os = "android"))]
    {
        if let Some(stamp) = FileStamp::of(path) {
            let cache = cache().lock().unwrap_or_else(PoisonError::into_inner);
            if let Some((cached_stamp, hash)) = cache.get(path) {
                if *cached_stamp == stamp {
                    return Ok(hash.clone());
                }
            }
        }
    }
    sha256_file(path)
}

fn hash_from_disk(path: &Path) -> Result<String, AppError> {
    #[cfg(test)]
    test_hooks::count_hash();
    let bytes = fs::read(path).map_err(|err| {
        AppError::IoError(format!(
            "failed to read `{}` for hashing: {err}",
            path.to_string_lossy()
        ))
    })?;
    let digest = Sha256::digest(&bytes);
    Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Test-only counter of files actually read and hashed (per thread), and a helper that ages a
/// file past [`RECENT_WRITE_GUARD`](super::RECENT_WRITE_GUARD).
#[cfg(test)]
pub(crate) mod test_hooks {
    use std::cell::Cell;
    use std::path::Path;
    use std::time::{Duration, SystemTime};

    thread_local! {
        static HASHES: Cell<usize> = const { Cell::new(0) };
    }

    pub(crate) fn count_hash() {
        HASHES.with(|hashes| hashes.set(hashes.get() + 1));
    }

    pub(crate) fn hashes() -> usize {
        HASHES.with(Cell::get)
    }

    /// Sets the file's modification time to `seconds_ago` seconds before now.
    pub(crate) fn set_file_age(path: &Path, seconds_ago: u64) {
        let file = std::fs::File::options()
            .write(true)
            .open(path)
            .expect("open file to set its modification time");
        file.set_modified(SystemTime::now() - Duration::from_secs(seconds_ago))
            .expect("set modification time");
    }
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::test_hooks::{hashes, set_file_age as set_mtime};
    use super::*;

    fn temp_file(label: &str, bytes: &[u8]) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("tm-hash-cache-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join("sheet.png");
        fs::write(&path, bytes).expect("write");
        path
    }

    #[test]
    fn cached_hash_equals_disk_hash_and_skips_rehash_while_unchanged() {
        let path = temp_file("unchanged", b"abc");
        set_mtime(&path, 600);
        let before = hashes();
        let first = sha256_file_cached(&path).expect("hash");
        assert_eq!(
            first,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(sha256_file_cached(&path).expect("hash"), first);
        assert_eq!(hashes() - before, 1, "second call must come from the cache");
        let _ = fs::remove_dir_all(path.parent().expect("dir"));
    }

    #[test]
    fn rehashes_when_length_or_mtime_changes() {
        let path = temp_file("changed", b"abc");
        set_mtime(&path, 600);
        let first = sha256_file_cached(&path).expect("hash");

        // Same length, different bytes, newer (still settled) mtime.
        fs::write(&path, b"abd").expect("rewrite");
        set_mtime(&path, 300);
        let before = hashes();
        let second = sha256_file_cached(&path).expect("hash");
        assert_eq!(hashes() - before, 1);
        assert_ne!(second, first);
        assert_eq!(second, hash_from_disk(&path).expect("disk"));

        // Different length.
        fs::write(&path, b"abcdef").expect("rewrite");
        set_mtime(&path, 300);
        assert_eq!(
            sha256_file_cached(&path).expect("hash"),
            hash_from_disk(&path).expect("disk")
        );
        let _ = fs::remove_dir_all(path.parent().expect("dir"));
    }

    #[test]
    fn stamp_is_settled_only_after_the_guard() {
        let path = temp_file("settle", b"x");
        assert!(!FileStamp::of(&path).expect("stamp").is_settled());
        set_mtime(&path, RECENT_WRITE_GUARD.as_secs() + 1);
        assert!(FileStamp::of(&path).expect("stamp").is_settled());
        assert!(FileStamp::of(&path.with_extension("missing")).is_none());
        let _ = fs::remove_dir_all(path.parent().expect("dir"));
    }

    #[test]
    fn recently_written_files_are_not_cached() {
        let path = temp_file("recent", b"fresh");
        let before = hashes();
        sha256_file_cached(&path).expect("hash");
        sha256_file_cached(&path).expect("hash");
        assert_eq!(
            hashes() - before,
            2,
            "a just-written file is hashed every time"
        );
        let _ = fs::remove_dir_all(path.parent().expect("dir"));
    }
}
