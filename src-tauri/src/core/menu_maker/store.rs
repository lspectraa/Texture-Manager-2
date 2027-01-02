//! What every file Menu Maker keeps has in common: its folder, its id, its date, and being written
//! as a whole. Apart from the other files because the phone build has it too, for the saved styles.

use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::core::errors::AppError;

pub const MENU_MAKER_DIR: &str = "menu-maker";

/// A project id is a file name: lowercase letters, digits and `-`, up to 64 of them.
pub fn is_project_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

/// A new id from a name: the name as a file name, and a random end so two of one name differ.
pub(super) fn new_id(name: &str) -> String {
    let mut slug = String::new();
    for character in name.chars() {
        if character.is_ascii_alphanumeric() {
            slug.push(character.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
        if slug.len() >= 40 {
            break;
        }
    }
    let slug = slug.trim_matches('-');
    let slug = if slug.is_empty() { "menu" } else { slug };
    format!("{slug}-{:08x}", rand::random::<u32>())
}

/// Writes `text` to `path` so that the file is the old one or the new one, never half of one.
/// Font Maker writes its config files and its fonts the same way.
pub(crate) fn write_whole(path: &Path, text: &[u8]) -> Result<(), AppError> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let dir = path
        .parent()
        .ok_or(AppError::InvalidPath("the file has no folder"))?;
    fs::create_dir_all(dir)?;
    let name = path
        .file_name()
        .ok_or(AppError::InvalidPath("the file has no name"))?
        .to_string_lossy();
    let partial = dir.join(format!(
        ".{name}.{}-{}.partial",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let written = (|| -> std::io::Result<()> {
        let mut file = fs::File::create(&partial)?;
        file.write_all(text)?;
        file.sync_all()?;
        fs::rename(&partial, path)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&partial);
    }
    Ok(written?)
}

/// Now, in UTC, as `2026-12-31T19:04:00Z`.
pub fn now_rfc3339() -> String {
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    rfc3339_of(seconds)
}

/// Seconds since 1970 as a UTC date and time.
fn rfc3339_of(seconds: u64) -> String {
    let days = (seconds / 86_400) as i64;
    let in_day = seconds % 86_400;
    // Days to a date of the Gregorian calendar, by eras of 400 years that start on March 1.
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_from_march = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_from_march + 2) / 5 + 1;
    let month = if month_from_march < 10 {
        month_from_march + 3
    } else {
        month_from_march - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        in_day / 3_600,
        in_day % 3_600 / 60,
        in_day % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_written_as_utc() {
        assert_eq!(rfc3339_of(0), "1970-01-01T00:00:00Z");
        assert_eq!(rfc3339_of(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(rfc3339_of(1_798_743_840), "2026-12-31T19:04:00Z");
        assert_eq!(rfc3339_of(4_102_444_799), "2099-12-31T23:59:59Z");
        assert_eq!(now_rfc3339().len(), 20);
    }
}
