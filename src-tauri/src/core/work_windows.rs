//! Splits a list of heavy jobs into consecutive groups that may run at the same time.
//!
//! Decoded sheets are large (64 MB for a 4096 x 4096 atlas), so running every sheet of a pack in
//! parallel would trade memory for speed without a limit. Each window stays under a total weight.

use std::ops::Range;
use std::path::Path;

/// Atlas pixels that may be decoded at the same time while a batch of sheets is processed: two
/// 4096 x 4096 sheets (128 MB), or many icon sheets.
pub const SHEET_BATCH_MAX_PIXELS: u64 = 2 * 4096 * 4096;

/// Weight of a sheet, from the image header alone. 0 when it cannot be read: decoding the sheet
/// will report the error.
pub fn atlas_pixels(png_path: &Path) -> u64 {
    image::image_dimensions(png_path)
        .map(|(width, height)| u64::from(width) * u64::from(height))
        .unwrap_or(0)
}

/// Consecutive ranges that cover `weights` in order. The weights of a range add up to at most
/// `max_total`; an item that is heavier than that on its own gets a range for itself.
pub fn weighted_windows(weights: &[u64], max_total: u64) -> Vec<Range<usize>> {
    let mut windows = Vec::new();
    let mut start = 0;
    let mut total = 0u64;
    for (index, &weight) in weights.iter().enumerate() {
        if index > start && total.saturating_add(weight) > max_total {
            windows.push(start..index);
            start = index;
            total = 0;
        }
        total = total.saturating_add(weight);
    }
    if start < weights.len() {
        windows.push(start..weights.len());
    }
    windows
}

#[cfg(test)]
mod tests {
    use super::weighted_windows;

    #[test]
    fn windows_cover_every_item_in_order_and_respect_the_limit() {
        assert!(weighted_windows(&[], 10).is_empty());
        assert_eq!(weighted_windows(&[3, 3, 3, 3], 10), vec![0..3, 3..4]);
        assert_eq!(weighted_windows(&[4, 6, 1], 10), vec![0..2, 2..3]);
        assert_eq!(weighted_windows(&[0, 0, 0], 0), vec![0..3]);
    }

    #[test]
    fn an_item_over_the_limit_runs_alone() {
        assert_eq!(
            weighted_windows(&[1, 50, 1, 1], 10),
            vec![0..1, 1..2, 2..4]
        );
        assert_eq!(weighted_windows(&[u64::MAX, u64::MAX], 10), vec![0..1, 1..2]);
    }
}
