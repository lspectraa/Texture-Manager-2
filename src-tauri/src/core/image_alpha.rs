//! Shared alpha occupancy helpers for sprite quality passes.
//!
//! Isolated-pixel cleanup is canvas-preserving (unlike merger bbox crop). Any
//! tool that writes sprites can call [`clear_orthogonally_isolated_pixels`]
//! without depending on the upscaler sidecar.

use image::RgbaImage;

#[inline]
pub fn is_occupied(pixel: [u8; 4]) -> bool {
    pixel[3] > 0
}

/// Clear pixels that have no orthogonal (4-connected) occupied neighbor.
///
/// Lone dots and diagonal-only specks are removed, RGB and alpha. A floating
/// 2-pixel pair that shares an edge is kept. Canvas size is unchanged — this
/// is not bbox trim. Zeroing RGB matters for tools (Glow Maker) that treat
/// colored fully-transparent pixels as occupied.
pub fn clear_orthogonally_isolated_pixels(image: &RgbaImage) -> RgbaImage {
    let mut out = image.clone();
    clear_orthogonally_isolated_pixels_in_place(&mut out);
    out
}

/// [`clear_orthogonally_isolated_pixels`] without the copy.
///
/// Reading neighbors that this pass may already have changed is safe: a cleared pixel had no
/// occupied neighbor, so no other pixel was kept because of it.
pub fn clear_orthogonally_isolated_pixels_in_place(image: &mut RgbaImage) {
    let stride = image.width() as usize * 4;
    let height = image.height() as usize;
    if stride == 0 || height == 0 {
        return;
    }
    let data: &mut [u8] = image.as_mut();
    for y in 0..height {
        let (above, rest) = data.split_at_mut(y * stride);
        let (row, below) = rest.split_at_mut(stride);
        let above = y.checked_sub(1).map(|up| &above[up * stride..]);
        let below = below.get(..stride);
        for alpha in (3..stride).step_by(4) {
            if row[alpha] == 0 {
                continue;
            }
            let kept = (alpha >= 4 && row[alpha - 4] > 0)
                || (alpha + 4 < stride && row[alpha + 4] > 0)
                || above.is_some_and(|line| line[alpha] > 0)
                || below.is_some_and(|line| line[alpha] > 0);
            if !kept {
                row[alpha - 3..=alpha].fill(0);
            }
        }
    }
}

/// Smallest rectangle `(x, y, width, height)` around every pixel with a nonzero alpha, or
/// `None` when the image is fully transparent.
pub fn occupied_bounds(image: &RgbaImage) -> Option<(u32, u32, u32, u32)> {
    let stride = image.width() as usize * 4;
    if stride == 0 {
        return None;
    }
    let rows = || image.as_raw().chunks_exact(stride);
    let occupied = |row: &[u8]| row.iter().skip(3).step_by(4).any(|&alpha| alpha > 0);
    let top = rows().position(occupied)?;
    let bottom = rows().rposition(occupied)?;
    let (mut left, mut right) = (image.width() as usize, 0);
    for row in rows().take(bottom + 1).skip(top) {
        // Only columns outside the bounds found so far can widen them.
        if let Some(x) = row
            .chunks_exact(4)
            .take(left)
            .position(|pixel| pixel[3] > 0)
        {
            left = x;
        }
        if let Some(beyond) = row[right * 4..]
            .chunks_exact(4)
            .rposition(|pixel| pixel[3] > 0)
        {
            right += beyond;
        }
    }
    Some((
        left as u32,
        top as u32,
        (right - left + 1) as u32,
        (bottom - top + 1) as u32,
    ))
}

#[cfg(test)]
mod tests {
    use super::clear_orthogonally_isolated_pixels;
    use super::is_occupied;
    use super::occupied_bounds;
    use image::{Rgba, RgbaImage};

    /// The per-pixel definitions, written with bounds-checked reads.
    fn alpha_at(image: &RgbaImage, x: i64, y: i64) -> u8 {
        match (u32::try_from(x), u32::try_from(y)) {
            (Ok(x), Ok(y)) if x < image.width() && y < image.height() => image.get_pixel(x, y).0[3],
            _ => 0,
        }
    }

    fn cleared_by_definition(image: &RgbaImage) -> RgbaImage {
        RgbaImage::from_fn(image.width(), image.height(), |x, y| {
            let (px, py) = (i64::from(x), i64::from(y));
            let neighbors = [(px - 1, py), (px + 1, py), (px, py - 1), (px, py + 1)];
            let isolated = neighbors
                .iter()
                .all(|&(nx, ny)| alpha_at(image, nx, ny) == 0);
            let pixel = *image.get_pixel(x, y);
            if pixel.0[3] > 0 && isolated {
                Rgba([0; 4])
            } else {
                pixel
            }
        })
    }

    fn bounds_by_definition(image: &RgbaImage) -> Option<(u32, u32, u32, u32)> {
        let occupied: Vec<(u32, u32)> = image
            .enumerate_pixels()
            .filter(|(_, _, pixel)| pixel.0[3] > 0)
            .map(|(x, y, _)| (x, y))
            .collect();
        let left = occupied.iter().map(|at| at.0).min()?;
        let right = occupied.iter().map(|at| at.0).max()?;
        let top = occupied.iter().map(|at| at.1).min()?;
        let bottom = occupied.iter().map(|at| at.1).max()?;
        Some((left, top, right - left + 1, bottom - top + 1))
    }

    #[test]
    fn cleanup_and_bounds_match_the_definition_on_random_images() {
        let mut state = 0x9E37_79B9_u32;
        let mut next = || {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            state
        };
        for (w, h) in [(1, 1), (1, 9), (9, 1), (2, 2), (7, 5), (31, 17)] {
            // One pixel in `sparsity` is occupied; the last value leaves most images empty.
            for sparsity in [1, 2, 4, 20, 400] {
                for _ in 0..20 {
                    let image = RgbaImage::from_fn(w, h, |_, _| {
                        let [r, g, b, a] = next().to_le_bytes();
                        let occupied = next() % sparsity == 0;
                        Rgba([r, g, b, if occupied { a.max(1) } else { 0 }])
                    });
                    let cleared = clear_orthogonally_isolated_pixels(&image);
                    let expected = cleared_by_definition(&image);
                    assert!(
                        cleared.as_raw() == expected.as_raw(),
                        "{w}x{h} 1/{sparsity}"
                    );
                    assert_eq!(occupied_bounds(&image), bounds_by_definition(&image));
                    assert_eq!(occupied_bounds(&cleared), bounds_by_definition(&cleared));
                }
            }
        }
        assert_eq!(occupied_bounds(&RgbaImage::new(0, 0)), None);
    }

    #[test]
    fn occupied_is_any_nonzero_alpha() {
        assert!(is_occupied([0, 0, 0, 1]));
        assert!(is_occupied([255, 255, 255, 40]));
        assert!(!is_occupied([255, 255, 255, 0]));
    }

    #[test]
    fn clears_pixels_without_orthogonal_neighbor() {
        let mut img = RgbaImage::from_pixel(10, 8, Rgba([0, 0, 0, 0]));
        for y in 2..6 {
            for x in 2..6 {
                img.put_pixel(x, y, Rgba([80, 80, 80, 255]));
            }
        }
        img.put_pixel(6, 3, Rgba([200, 40, 40, 255]));
        img.put_pixel(7, 1, Rgba([255, 255, 255, 255]));
        img.put_pixel(8, 6, Rgba([30, 30, 30, 90]));
        img.put_pixel(1, 1, Rgba([180, 180, 180, 200]));
        let trimmed = clear_orthogonally_isolated_pixels(&img);
        assert_eq!(
            trimmed.get_pixel(6, 3).0[3],
            255,
            "orthogonal edge must keep"
        );
        assert_eq!(
            trimmed.get_pixel(7, 1).0,
            [0, 0, 0, 0],
            "isolated white must drop"
        );
        assert_eq!(
            trimmed.get_pixel(8, 6).0,
            [0, 0, 0, 0],
            "isolated dark must drop"
        );
        assert_eq!(
            trimmed.get_pixel(1, 1).0,
            [0, 0, 0, 0],
            "diagonal-only touch must drop"
        );
        assert_eq!(trimmed.get_pixel(3, 3).0[3], 255);
    }

    #[test]
    fn clears_isolated_pure_white_specks() {
        let mut img = RgbaImage::from_pixel(10, 8, Rgba([0, 0, 0, 0]));
        for y in 2..6 {
            for x in 1..5 {
                img.put_pixel(x, y, Rgba([40, 40, 40, 255]));
            }
        }
        img.put_pixel(8, 1, Rgba([255, 255, 255, 255]));
        img.put_pixel(8, 6, Rgba([255, 255, 255, 180]));
        let trimmed = clear_orthogonally_isolated_pixels(&img);
        assert_eq!(trimmed.get_pixel(8, 1).0, [0, 0, 0, 0]);
        assert_eq!(trimmed.get_pixel(8, 6).0, [0, 0, 0, 0]);
        assert_eq!(trimmed.get_pixel(2, 3).0[3], 255);
    }

    #[test]
    fn keeps_white_attached_to_body() {
        let mut img = RgbaImage::from_pixel(10, 8, Rgba([0, 0, 0, 0]));
        for y in 2..6 {
            for x in 2..6 {
                img.put_pixel(x, y, Rgba([80, 80, 80, 255]));
            }
        }
        img.put_pixel(6, 3, Rgba([255, 255, 255, 255]));
        for y in 2..5 {
            for x in 7..10 {
                img.put_pixel(x, y, Rgba([255, 255, 255, 255]));
            }
        }
        let trimmed = clear_orthogonally_isolated_pixels(&img);
        assert_eq!(trimmed.get_pixel(6, 3).0, [255, 255, 255, 255]);
        assert_eq!(trimmed.get_pixel(8, 3).0, [255, 255, 255, 255]);
    }

    #[test]
    fn keeps_orthogonal_pair_even_if_floating() {
        let mut img = RgbaImage::from_pixel(8, 8, Rgba([0, 0, 0, 0]));
        img.put_pixel(1, 1, Rgba([10, 20, 30, 255]));
        img.put_pixel(2, 1, Rgba([40, 50, 60, 200]));
        let trimmed = clear_orthogonally_isolated_pixels(&img);
        assert_eq!(trimmed.get_pixel(1, 1).0[3], 255);
        assert_eq!(trimmed.get_pixel(2, 1).0[3], 200);
    }

    #[test]
    fn does_not_change_canvas_size() {
        let img = RgbaImage::from_pixel(12, 9, Rgba([1, 2, 3, 255]));
        let trimmed = clear_orthogonally_isolated_pixels(&img);
        assert_eq!(trimmed.dimensions(), (12, 9));
    }
}
