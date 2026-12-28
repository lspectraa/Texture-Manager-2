//! Writes game sheets (`.plist` + `.png`) as the output of an operation.

use std::fs;
use std::path::Path;

use image::RgbaImage;
use plist::Value;

use crate::core::errors::AppError;
use crate::core::image_io::save_rgba_png_fast;

/// Writes `root` as an XML plist, with the same bytes as [`Value::to_file_xml`].
///
/// `to_file_xml` also waits until the disk has stored each file. An operation that writes
/// thousands of new sheets spends most of its time on that wait, and gains nothing: the PNG of
/// the sheet is written without it. Saving over a file the user already has (Icon Editor,
/// Particle Editor) keeps using `to_file_xml`.
pub fn write_plist_xml(path: &Path, root: &Value) -> Result<(), AppError> {
    let mut xml = Vec::new();
    root.to_writer_xml(&mut xml)
        .map_err(|err| AppError::IoError(format!("failed to write plist: {err}")))?;
    fs::write(path, xml).map_err(|err| AppError::IoError(format!("failed to write plist: {err}")))
}

/// Writes `{stem}.plist` and `{stem}.png` into `folder`, which is created when missing.
pub fn save_sheet(
    folder: &Path,
    stem: &str,
    plist_root: &Value,
    atlas: &RgbaImage,
) -> Result<(), AppError> {
    fs::create_dir_all(folder)?;
    let (plist, png) = rayon::join(
        || write_plist_xml(&folder.join(format!("{stem}.plist")), plist_root),
        || save_rgba_png_fast(&folder.join(format!("{stem}.png")), atlas),
    );
    plist.and(png)
}

#[cfg(test)]
mod tests {
    use super::{save_sheet, write_plist_xml};
    use image::{Rgba, RgbaImage};
    use plist::{Dictionary, Value};
    use std::fs;

    fn sample() -> Value {
        let mut frame = Dictionary::new();
        frame.insert("textureRect".into(), Value::String("{{1,2},{3,4}}".into()));
        frame.insert("textureRotated".into(), Value::Boolean(true));
        frame.insert("aliases".into(), Value::Array(Vec::new()));
        frame.insert("note".into(), Value::String("a < b & \"c\" é".into()));
        let mut frames = Dictionary::new();
        for index in 0..300 {
            frames.insert(
                format!("frame_{index}.png"),
                Value::Dictionary(frame.clone()),
            );
        }
        let mut root = Dictionary::new();
        root.insert("frames".into(), Value::Dictionary(frames));
        root.insert("scale".into(), Value::Real(1.5));
        root.insert("format".into(), Value::Integer(3.into()));
        Value::Dictionary(root)
    }

    #[test]
    fn writes_the_bytes_of_to_file_xml() {
        let dir = std::env::temp_dir().join(format!("tm2-sheet-output-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("dir");
        let root = sample();
        root.to_file_xml(dir.join("reference.plist"))
            .expect("reference");
        let expected = fs::read(dir.join("reference.plist")).expect("read");

        write_plist_xml(&dir.join("ours.plist"), &root).expect("write");
        assert_eq!(fs::read(dir.join("ours.plist")).expect("read"), expected);

        let atlas = RgbaImage::from_fn(40, 30, |x, y| Rgba([x as u8, y as u8, 7, 200]));
        save_sheet(&dir.join("new").join("folder"), "Sheet-uhd", &root, &atlas).expect("save");
        let saved = dir.join("new").join("folder").join("Sheet-uhd");
        assert_eq!(
            fs::read(saved.with_extension("plist")).expect("read"),
            expected
        );
        assert_eq!(
            image::open(saved.with_extension("png"))
                .expect("png")
                .into_rgba8(),
            atlas
        );

        assert!(write_plist_xml(&dir.join("missing").join("x.plist"), &root).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
