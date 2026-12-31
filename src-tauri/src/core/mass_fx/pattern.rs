//! The patterns of Pattern Overlay, a pattern stroke and a bevel's Texture.
//!
//! Photoshop's own pattern libraries belong to Adobe, so each tile here is generated. All of
//! them are grey: a blend mode or a colour overlay tints them, and a bevel reads them as height.

use std::sync::OnceLock;

use super::blend::hash01;
use super::raster::floor_exact;
use super::style::{PatternFill, PatternKind};

/// A square tile of grey values in 0..1.
#[derive(Debug, Clone)]
pub struct PatternTile {
    pub size: usize,
    pub data: Vec<f32>,
}

const LIGHT: f32 = 0.82;
const DARK: f32 = 0.36;

fn tile(size: usize, value: impl Fn(usize, usize) -> f32) -> PatternTile {
    let mut data = Vec::with_capacity(size * size);
    for y in 0..size {
        for x in 0..size {
            data.push(value(x, y).clamp(0.0, 1.0));
        }
    }
    PatternTile { size, data }
}

fn build(kind: PatternKind) -> PatternTile {
    match kind {
        PatternKind::Checker => tile(16, |x, y| {
            if (x / 8 + y / 8) % 2 == 0 {
                LIGHT
            } else {
                DARK
            }
        }),
        PatternKind::Dots => tile(12, |x, y| {
            let (dx, dy) = (x as f32 - 5.5, y as f32 - 5.5);
            let distance = (dx * dx + dy * dy).sqrt();
            // A dot three pixels in radius with a soft rim.
            LIGHT - (LIGHT - DARK) * (3.5 - distance).clamp(0.0, 1.0)
        }),
        PatternKind::DiagonalStripes => tile(8, |x, y| if (x + y) % 8 < 4 { LIGHT } else { DARK }),
        PatternKind::HorizontalLines => tile(6, |_, y| if y < 2 { DARK } else { LIGHT }),
        PatternKind::VerticalLines => tile(6, |x, _| if x < 2 { DARK } else { LIGHT }),
        PatternKind::Grid => tile(16, |x, y| if x == 0 || y == 0 { DARK } else { LIGHT }),
        PatternKind::Bricks => tile(32, |x, y| {
            let row = y / 8;
            let mortar_row = y % 8 == 0;
            let shifted = if row % 2 == 0 { x } else { (x + 8) % 32 };
            if mortar_row || shifted % 16 == 0 {
                DARK
            } else {
                LIGHT
            }
        }),
        PatternKind::Weave => tile(16, |x, y| {
            // Strips that pass over and under each other, lit along their length.
            let over = (x / 8 + y / 8) % 2 == 0;
            let along = if over { x % 8 } else { y % 8 } as f32;
            let lift = 1.0 - (along - 3.5).abs() / 3.5;
            DARK + (LIGHT - DARK) * (0.1 + 0.9 * lift)
        }),
        PatternKind::Noise => tile(64, |x, y| hash01(x as u32, y as u32, 0x51ED_270B)),
    }
}

/// The tile of `kind`. Built once.
pub fn pattern_tile(kind: PatternKind) -> &'static PatternTile {
    static TILES: OnceLock<Vec<PatternTile>> = OnceLock::new();
    let tiles = TILES.get_or_init(|| PatternKind::ALL.iter().map(|&kind| build(kind)).collect());
    let index = PatternKind::ALL
        .iter()
        .position(|&candidate| candidate == kind)
        .unwrap_or(0);
    &tiles[index]
}

/// A pattern laid over the canvas: scaled, turned and started at an anchor.
#[derive(Debug, Clone)]
pub struct PatternSampler {
    tile: &'static PatternTile,
    anchor: (f32, f32),
    cos: f32,
    sin: f32,
    inverse_scale: f32,
    exact: bool,
}

impl PatternSampler {
    /// `anchor` is the pixel the tiling starts at. `pixel_scale` is the sheet quality's share of
    /// the full size, so a pattern covers the same part of an icon at every quality.
    pub fn new(fill: &PatternFill, anchor: (f32, f32), pixel_scale: f32) -> Self {
        let scale = (f32::from(fill.scale) / 100.0 * pixel_scale).max(0.01);
        let radians = f32::from(fill.angle).to_radians();
        let anchor = (
            anchor.0 + f32::from(fill.offset_x) * pixel_scale,
            anchor.1 + f32::from(fill.offset_y) * pixel_scale,
        );
        let exact = fill.angle == 0 && (scale - 1.0).abs() < 1e-6;
        Self {
            tile: pattern_tile(fill.pattern),
            anchor: if exact {
                ((anchor.0 + 0.5).floor(), (anchor.1 + 0.5).floor())
            } else {
                anchor
            },
            cos: radians.cos(),
            sin: radians.sin(),
            inverse_scale: 1.0 / scale,
            exact,
        }
    }

    fn texel(&self, x: i64, y: i64) -> f32 {
        let size = self.tile.size as i64;
        let (tx, ty) = (x.rem_euclid(size) as usize, y.rem_euclid(size) as usize);
        self.tile.data[ty * self.tile.size + tx]
    }

    /// Grey value (0..1) of the pattern at pixel `(px, py)`.
    #[inline]
    pub fn at(&self, px: f32, py: f32) -> f32 {
        let x = px - self.anchor.0;
        let y = py - self.anchor.1;
        if self.exact {
            return self.texel(floor_exact(x) as i64, floor_exact(y) as i64);
        }
        // A positive angle turns the tiling counterclockwise on screen, where rows run down.
        let u = (x * self.cos - y * self.sin) * self.inverse_scale;
        let v = (x * self.sin + y * self.cos) * self.inverse_scale;
        // Texel centres sit on the half; the four around the point are mixed.
        let (fu, fv) = (u - 0.5, v - 0.5);
        let (x0, y0) = (floor_exact(fu), floor_exact(fv));
        let (ax, ay) = (fu - x0, fv - y0);
        let (x0, y0) = (x0 as i64, y0 as i64);
        let top = self.texel(x0, y0) * (1.0 - ax) + self.texel(x0 + 1, y0) * ax;
        let bottom = self.texel(x0, y0 + 1) * (1.0 - ax) + self.texel(x0 + 1, y0 + 1) * ax;
        top * (1.0 - ay) + bottom * ay
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(pattern: PatternKind) -> PatternFill {
        PatternFill {
            pattern,
            ..PatternFill::default()
        }
    }

    #[test]
    fn every_pattern_has_a_tile_with_light_and_dark_in_range() {
        for kind in PatternKind::ALL {
            let tile = pattern_tile(kind);
            assert_eq!(tile.data.len(), tile.size * tile.size, "{kind:?}");
            let min = tile.data.iter().copied().fold(f32::MAX, f32::min);
            let max = tile.data.iter().copied().fold(f32::MIN, f32::max);
            assert!(min >= 0.0 && max <= 1.0, "{kind:?}");
            assert!(max - min > 0.3, "{kind:?} is flat");
        }
    }

    #[test]
    fn a_pattern_at_full_scale_repeats_exactly_from_its_anchor() {
        let sampler = PatternSampler::new(&fill(PatternKind::Checker), (3.0, 5.0), 1.0);
        assert_eq!(sampler.at(3.0, 5.0), LIGHT);
        assert_eq!(sampler.at(10.0, 5.0), LIGHT);
        assert_eq!(sampler.at(11.0, 5.0), DARK);
        assert_eq!(sampler.at(11.0, 13.0), LIGHT);
        assert_eq!(sampler.at(3.0 + 16.0, 5.0 + 32.0), LIGHT);
        // Left of the anchor the tiling goes on.
        assert_eq!(sampler.at(2.0, 5.0), DARK);
    }

    #[test]
    fn scale_stretches_the_tile() {
        let mut doubled = fill(PatternKind::Checker);
        doubled.scale = 200;
        let sampler = PatternSampler::new(&doubled, (0.0, 0.0), 1.0);
        assert!((sampler.at(8.0, 4.0) - LIGHT).abs() < 1e-5);
        assert!((sampler.at(24.0, 4.0) - DARK).abs() < 1e-5);
        // Half quality halves the pattern with the icon.
        let half_quality = PatternSampler::new(&doubled, (0.0, 0.0), 0.5);
        assert_eq!(half_quality.at(4.0, 2.0), LIGHT);
        assert_eq!(half_quality.at(12.0, 2.0), DARK);
    }

    #[test]
    fn a_quarter_turn_swaps_the_lines() {
        let mut turned = fill(PatternKind::HorizontalLines);
        turned.angle = 90;
        let sampler = PatternSampler::new(&turned, (0.0, 0.0), 1.0);
        // Horizontal lines turned by 90 degrees no longer change down a column.
        let column: Vec<f32> = (0..12).map(|y| sampler.at(20.5, y as f32 + 0.5)).collect();
        assert!(column.windows(2).all(|pair| (pair[0] - pair[1]).abs() < 1e-4));
        let row: Vec<f32> = (0..12).map(|x| sampler.at(x as f32 + 0.5, 20.5)).collect();
        assert!(row.windows(2).any(|pair| (pair[0] - pair[1]).abs() > 0.2));
    }

    #[test]
    fn the_offset_moves_where_the_tiling_starts() {
        let mut moved = fill(PatternKind::Checker);
        moved.offset_x = 8;
        let sampler = PatternSampler::new(&moved, (0.0, 0.0), 1.0);
        assert_eq!(sampler.at(8.0, 0.0), LIGHT);
        assert_eq!(sampler.at(0.0, 0.0), DARK);
    }
}
