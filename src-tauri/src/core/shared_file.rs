//! A read-only file that several threads can read at the same time.

use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::sync::Arc;

/// `Read + Seek` over one open file. Every clone has its own position, so clones never disturb
/// each other (reads name their offset instead of moving the cursor of the shared handle).
#[derive(Clone, Debug)]
pub struct SharedFile {
    file: Arc<File>,
    len: u64,
    position: u64,
}

impl SharedFile {
    pub fn new(file: File) -> io::Result<Self> {
        let len = file.metadata()?.len();
        Ok(Self {
            file: Arc::new(file),
            len,
            position: 0,
        })
    }
}

#[cfg(unix)]
fn read_at(file: &File, buffer: &mut [u8], offset: u64) -> io::Result<usize> {
    std::os::unix::fs::FileExt::read_at(file, buffer, offset)
}

#[cfg(windows)]
fn read_at(file: &File, buffer: &mut [u8], offset: u64) -> io::Result<usize> {
    std::os::windows::fs::FileExt::seek_read(file, buffer, offset)
}

impl Read for SharedFile {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let count = read_at(&self.file, buffer, self.position)?;
        self.position += count as u64;
        Ok(count)
    }
}

impl Seek for SharedFile {
    fn seek(&mut self, target: SeekFrom) -> io::Result<u64> {
        let position = match target {
            SeekFrom::Start(offset) => Some(offset),
            SeekFrom::End(offset) => self.len.checked_add_signed(offset),
            SeekFrom::Current(offset) => self.position.checked_add_signed(offset),
        };
        self.position = position.ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "invalid seek to a negative or overflowing position",
            )
        })?;
        Ok(self.position)
    }
}

#[cfg(test)]
mod tests {
    use super::SharedFile;
    use std::fs::{self, File};
    use std::io::{Read, Seek, SeekFrom};

    #[test]
    fn clones_keep_their_own_position() {
        let path = std::env::temp_dir().join(format!("tm2-shared-file-{}", std::process::id()));
        let bytes: Vec<u8> = (0..=255u8).cycle().take(100_000).collect();
        fs::write(&path, &bytes).expect("write");
        let mut first = SharedFile::new(File::open(&path).expect("open")).expect("shared");
        first.seek(SeekFrom::Start(10)).expect("seek");
        let clone = first.clone();
        assert!(first.seek(SeekFrom::Current(-11)).is_err());

        std::thread::scope(|scope| {
            for offset in [0u64, 777, 99_000] {
                let mut reader = clone.clone();
                let bytes = &bytes;
                scope.spawn(move || {
                    let mut read = Vec::new();
                    reader.seek(SeekFrom::Start(offset)).expect("seek");
                    reader.read_to_end(&mut read).expect("read");
                    assert_eq!(read, bytes[offset as usize..]);
                });
            }
        });

        let mut rest = Vec::new();
        first.read_to_end(&mut rest).expect("read");
        assert_eq!(rest, bytes[10..]);
        assert_eq!(first.seek(SeekFrom::End(-4)).expect("seek"), 99_996);
        rest.clear();
        first.read_to_end(&mut rest).expect("read");
        assert_eq!(rest, bytes[99_996..]);
        let _ = fs::remove_file(&path);
    }
}
