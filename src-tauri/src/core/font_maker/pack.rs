//! Puts the pictures of a font's characters on its page.
//!
//! The game reads one page per font, so there is one, and it is as small as it can be with
//! sides that are powers of two, as every page of the game's own fonts is. The pictures go on
//! in rows, the tallest first, with clear pixels between them so one does not bleed into its
//! neighbour when the game scales the page.

use crate::core::errors::AppError;

/// The clear pixels between two pictures, and between a picture and the edge of the page.
pub const SPACING: u32 = 2;
/// The smallest and the largest side of a page. Every device the game runs on takes 4096.
pub const MIN_PAGE_SIDE: u32 = 64;
pub const MAX_PAGE_SIDE: u32 = 4096;

pub const TOO_LARGE_MESSAGE: &str =
    "The characters do not fit on one page of 4096 x 4096 pixels, and the game reads one page per font. Make the font smaller, or use fewer or smaller effects.";

/// Where pictures are on a page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Packed {
    pub width: u32,
    pub height: u32,
    /// The left and top of each picture, in the order they were given.
    pub places: Vec<(u32, u32)>,
}

/// Rows on a page `width` wide: the places, and how high the page has to be.
fn rows(sizes: &[(u32, u32)], order: &[usize], width: u32) -> Option<(Vec<(u32, u32)>, u32)> {
    let mut places = vec![(0, 0); sizes.len()];
    let (mut x, mut y, mut row_height) = (SPACING, SPACING, 0);
    for &index in order {
        let (w, h) = sizes[index];
        if w == 0 || h == 0 {
            continue;
        }
        if w + 2 * SPACING > width {
            return None;
        }
        if x + w + SPACING > width {
            x = SPACING;
            y += row_height + SPACING;
            row_height = 0;
        }
        places[index] = (x, y);
        x += w + SPACING;
        row_height = row_height.max(h);
    }
    Some((places, y + row_height + SPACING))
}

/// Places pictures of `sizes` (width and height) on the smallest page they fit on. A picture
/// without pixels takes no room and is at the corner.
pub fn pack(sizes: &[(u32, u32)]) -> Result<Packed, AppError> {
    let mut order: Vec<usize> = (0..sizes.len()).collect();
    // The tallest first, so a row wastes little; the widest of one height first.
    order.sort_by_key(|&index| {
        let (w, h) = sizes[index];
        (std::cmp::Reverse(h), std::cmp::Reverse(w), index)
    });
    let sides = || {
        std::iter::successors(Some(MIN_PAGE_SIDE), |side| Some(side * 2))
            .take_while(|side| *side <= MAX_PAGE_SIDE)
    };
    // Every page by its area, a wide one before a tall one, a square before both.
    let mut pages: Vec<(u32, u32)> = sides()
        .flat_map(|width| sides().map(move |height| (width, height)))
        .filter(|&(width, height)| width.max(height) <= 2 * width.min(height))
        .collect();
    pages.sort_by_key(|&(width, height)| {
        (
            u64::from(width) * u64::from(height),
            width != height,
            width < height,
        )
    });
    let area: u64 = sizes
        .iter()
        .map(|&(w, h)| u64::from(w) * u64::from(h))
        .sum();
    for (width, height) in pages {
        if u64::from(width) * u64::from(height) < area {
            continue;
        }
        if let Some((places, needed)) = rows(sizes, &order, width) {
            if needed <= height {
                return Ok(Packed {
                    width,
                    height,
                    places,
                });
            }
        }
    }
    Err(AppError::InvalidOperation(TOO_LARGE_MESSAGE))
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    /// What is wrong with the places of `sizes` on a page, if anything: a picture that leaves
    /// the page, or two that are closer than the spacing.
    pub fn flaw(sizes: &[(u32, u32)], places: &[(u32, u32)], page: (u32, u32)) -> Option<String> {
        if sizes.len() != places.len() {
            return Some("not a place for each picture".to_string());
        }
        type Drawn = (usize, (u32, u32), (u32, u32));
        let drawn: Vec<Drawn> = sizes
            .iter()
            .zip(places)
            .enumerate()
            .filter(|(_, (size, _))| size.0 > 0 && size.1 > 0)
            .map(|(index, (size, place))| (index, *size, *place))
            .collect();
        for &(index, (w, h), (x, y)) in &drawn {
            if x < 1 || y < 1 || x + w + 1 > page.0 || y + h + 1 > page.1 {
                return Some(format!("picture {index} is not inside the page"));
            }
        }
        for (at, &(a, (aw, ah), (ax, ay))) in drawn.iter().enumerate() {
            for &(b, (bw, bh), (bx, by)) in &drawn[at + 1..] {
                let apart_x = ax + aw + SPACING <= bx || bx + bw + SPACING <= ax;
                let apart_y = ay + ah + SPACING <= by || by + bh + SPACING <= ay;
                if !apart_x && !apart_y {
                    return Some(format!("pictures {a} and {b} are too close"));
                }
            }
        }
        None
    }

    /// Sizes that differ, from a seed: no two runs of a test differ.
    fn sizes(count: usize, largest: u32, seed: u32) -> Vec<(u32, u32)> {
        let mut state = seed;
        let mut next = || {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (state >> 16) % largest + 1
        };
        (0..count).map(|_| (next(), next())).collect()
    }

    #[test]
    fn pictures_are_inside_the_page_and_apart_from_each_other() {
        for (count, largest, seed) in [
            (1, 10, 1),
            (96, 40, 2),
            (96, 130, 3),
            (634, 60, 4),
            (300, 200, 5),
        ] {
            let sizes = sizes(count, largest, seed);
            let packed = pack(&sizes).expect("packed");
            assert_eq!(
                flaw(&sizes, &packed.places, (packed.width, packed.height)),
                None,
                "{count} pictures up to {largest}"
            );
            for side in [packed.width, packed.height] {
                assert!(side.is_power_of_two() && (MIN_PAGE_SIDE..=MAX_PAGE_SIDE).contains(&side));
            }
            // No smaller page would do: half the area is less than the pictures need with
            // their spacing, or the rows do not fit in it.
            let area: u64 = sizes
                .iter()
                .map(|&(w, h)| u64::from(w) * u64::from(h))
                .sum();
            assert!(u64::from(packed.width) * u64::from(packed.height) >= area);
            assert!(
                u64::from(packed.width) * u64::from(packed.height) <= area * 6
                    || packed.width == MIN_PAGE_SIDE,
                "{count} pictures up to {largest}: {}x{} for {area} pixels",
                packed.width,
                packed.height
            );
        }
    }

    #[test]
    fn a_picture_without_pixels_takes_no_room() {
        let sizes = [(0, 0), (60, 60), (0, 12), (12, 0)];
        let packed = pack(&sizes).expect("packed");
        assert_eq!((packed.width, packed.height), (64, 64));
        assert_eq!(packed.places, [(0, 0), (2, 2), (0, 0), (0, 0)]);
        assert_eq!(pack(&[]).expect("packed").places, []);
    }

    #[test]
    fn the_page_grows_by_powers_of_two_and_wide_before_tall() {
        // Two pictures of 60 do not fit in 64 across, and fit side by side in 128.
        let packed = pack(&[(60, 60), (60, 60)]).expect("packed");
        assert_eq!((packed.width, packed.height), (128, 64));
        let packed = pack(&[(60, 60); 4]).expect("packed");
        assert_eq!((packed.width, packed.height), (128, 128));
        // Higher than it is wide only when nothing else does: a picture that is.
        let packed = pack(&[(20, 100)]).expect("packed");
        assert_eq!((packed.width, packed.height), (64, 128));
    }

    #[test]
    fn what_does_not_fit_on_the_largest_page_is_refused() {
        let refused = pack(&[(4093, 10)]).expect_err("too wide");
        assert!(
            refused.to_string().contains("do not fit on one page"),
            "{refused}"
        );
        assert!(pack(&[(4092, 4092)]).is_ok());
        let many = vec![(400, 400); 110];
        assert!(pack(&many).is_err());
        let few = vec![(400, 400); 100];
        let packed = pack(&few).expect("packed");
        assert_eq!((packed.width, packed.height), (4096, 4096));
        assert_eq!(flaw(&few, &packed.places, (4096, 4096)), None);
    }
}
