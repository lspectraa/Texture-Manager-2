//! Pixel art: icons drawn on a grid of square blocks, or with no soft edges at all.
//!
//! A soft, antialiased stroke or bevel looks wrong on such an icon. Its effects are drawn on the
//! icon's own grid instead: one block of the art is one pixel of the style, and every edge a
//! stroke adds is as hard as the art's.

use std::collections::BTreeMap;

use image::RgbaImage;
use plist::Value;

use super::memory::{StyleTooLarge, DRAWING_BUDGET_BYTES, MAX_STYLED_SHEET_PIXELS};
use super::render::{
    apply_style, drawing_bytes, style_is_identity, style_padding, Padding, RenderOptions, Styled,
};
use super::style::{MassFxStyle, PixelArtMode};
use crate::core::image_alpha::{clear_orthogonally_isolated_pixels_in_place, occupied_bounds};
use crate::core::merger::shift_sprite_offset;

/// The longer side of a sheet's largest icon must be at least this many blocks before Auto reads
/// its grid as pixel art. A flat square is "one block" too, and is not pixel art.
const MIN_GRID_BLOCKS: u32 = 8;

/// How the icons of one sheet are drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PixelArt {
    /// Side of one block of the art, in pixels. 1 when the art is not on a coarser grid.
    pub block: u32,
    /// Sizes are whole pixels and strokes are not antialiased.
    pub hard_edges: bool,
}

impl PixelArt {
    pub const SMOOTH: PixelArt = PixelArt {
        block: 1,
        hard_edges: false,
    };

    pub fn is_pixel_art(self) -> bool {
        self.hard_edges
    }
}

fn gcd(a: u32, b: u32) -> u32 {
    let (mut a, mut b) = (a, b);
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

/// The colour of a pixel, with every fully transparent pixel counted as the same one.
#[inline]
fn texel(raw: &[u8], index: usize) -> [u8; 4] {
    let pixel = [raw[index], raw[index + 1], raw[index + 2], raw[index + 3]];
    if pixel[3] == 0 {
        [0; 4]
    } else {
        pixel
    }
}

/// The side of the largest square block `sprite` is made of, and the longer side of its drawing
/// in pixels. Runs of one colour along every row and column are all a multiple of the block.
/// `None` for a sprite with nothing in it.
fn block_of(sprite: &RgbaImage) -> Option<(u32, u32)> {
    let (left, top, width, height) = occupied_bounds(sprite)?;
    let raw = sprite.as_raw();
    let stride = sprite.width() as usize * 4;
    let at = |x: u32, y: u32| texel(raw, (top + y) as usize * stride + (left + x) as usize * 4);
    let mut block = 0u32;
    for y in 0..height {
        let mut run = 1u32;
        for x in 1..width {
            if at(x, y) == at(x - 1, y) {
                run += 1;
            } else {
                block = gcd(block, run);
                run = 1;
            }
        }
        block = gcd(block, run);
        if block == 1 {
            return Some((1, width.max(height)));
        }
    }
    for x in 0..width {
        let mut run = 1u32;
        for y in 1..height {
            if at(x, y) == at(x, y - 1) {
                run += 1;
            } else {
                block = gcd(block, run);
                run = 1;
            }
        }
        block = gcd(block, run);
        if block == 1 {
            break;
        }
    }
    Some((block.max(1), width.max(height)))
}

fn has_soft_alpha(sprite: &RgbaImage) -> bool {
    sprite
        .as_raw()
        .iter()
        .skip(3)
        .step_by(4)
        .any(|&alpha| alpha != 0 && alpha != 255)
}

/// How the icons of a sheet are drawn under `mode`. `frames` are the icons that count: the
/// frames a run styles.
pub fn detect_pixel_art<'a>(
    frames: impl IntoIterator<Item = &'a RgbaImage>,
    mode: PixelArtMode,
) -> PixelArt {
    if mode == PixelArtMode::Off {
        return PixelArt::SMOOTH;
    }
    let mut block = 0u32;
    let mut longest = 0u32;
    let mut soft = false;
    let mut any = false;
    for frame in frames {
        let Some((frame_block, side)) = block_of(frame) else {
            continue;
        };
        any = true;
        block = gcd(block, frame_block);
        longest = longest.max(side);
        soft |= has_soft_alpha(frame);
    }
    if !any {
        return PixelArt::SMOOTH;
    }
    let block = block.max(1);
    match mode {
        PixelArtMode::Off => PixelArt::SMOOTH,
        PixelArtMode::On => PixelArt {
            block,
            hard_edges: true,
        },
        PixelArtMode::Auto => {
            if block >= 2 && longest / block >= MIN_GRID_BLOCKS {
                PixelArt {
                    block,
                    hard_edges: true,
                }
            } else {
                PixelArt {
                    block: 1,
                    hard_edges: !soft,
                }
            }
        }
    }
}

/// How one frame of a sheet is drawn: the side of the blocks that are drawn as one pixel each, 1
/// for a frame that is not on the sheet's grid, and the options it is drawn with.
fn frame_drawing(sprite: &RgbaImage, pixel_scale: f32, pixel_art: PixelArt) -> (u32, RenderOptions) {
    let block = pixel_art.block.max(1);
    let fits_grid = block > 1 && block_of(sprite).is_some_and(|(own, _)| own % block == 0);
    let block = if fits_grid { block } else { 1 };
    let options = RenderOptions {
        pixel_scale: pixel_scale / block as f32,
        hard_edges: pixel_art.hard_edges || fits_grid,
    };
    (block, options)
}

/// What it takes to style one frame, known before anything of it is drawn.
struct FrameCost {
    /// Memory in use while it is drawn.
    drawing_bytes: u64,
    /// Pixels of the finished frame.
    styled_pixels: u64,
}

fn frame_cost(
    sprite: &RgbaImage,
    style: &MassFxStyle,
    pixel_scale: f32,
    pixel_art: PixelArt,
) -> FrameCost {
    let (width, height) = sprite.dimensions();
    let drawn = occupied_bounds(sprite).filter(|_| !style_is_identity(style));
    let Some((_, _, box_width, box_height)) = drawn else {
        return FrameCost {
            drawing_bytes: 0,
            styled_pixels: Padding::default().grown_pixels(width, height),
        };
    };
    let (block, options) = frame_drawing(sprite, pixel_scale, pixel_art);
    let (drawn_width, drawn_height) = if block > 1 {
        (box_width / block, box_height / block)
    } else {
        (width, height)
    };
    FrameCost {
        drawing_bytes: drawing_bytes(style, options, drawn_width, drawn_height),
        styled_pixels: style_padding(style, options)
            .times(block)
            .grown_pixels(width, height),
    }
}

/// `sprite` with `style` applied, drawn as `pixel_art` says. `pixel_scale` is the sheet quality's
/// share of full size.
pub fn render_sprite(
    sprite: &RgbaImage,
    style: &MassFxStyle,
    pixel_scale: f32,
    pixel_art: PixelArt,
) -> Styled {
    let (block, options) = frame_drawing(sprite, pixel_scale, pixel_art);
    let bounds = occupied_bounds(sprite).filter(|_| block > 1);
    let Some((left, top, width, height)) = bounds else {
        return apply_style(sprite, style, options);
    };

    // One pixel per block of the art.
    let (small_w, small_h) = (width / block, height / block);
    let mut small = RgbaImage::new(small_w, small_h);
    for (x, y, pixel) in small.enumerate_pixels_mut() {
        *pixel = *sprite.get_pixel(left + x * block, top + y * block);
    }
    let styled = apply_style(&small, style, options);
    let padding = styled.padding.times(block);

    // Back at full size, around the place the drawing had.
    let mut out = RgbaImage::new(
        sprite.width() + padding.left + padding.right,
        sprite.height() + padding.top + padding.bottom,
    );
    for (x, y, pixel) in styled.image.enumerate_pixels() {
        if pixel[3] == 0 {
            continue;
        }
        let (x0, y0) = (left + x * block, top + y * block);
        for dy in 0..block {
            for dx in 0..block {
                out.put_pixel(x0 + dx, y0 + dy, *pixel);
            }
        }
    }
    Styled {
        image: out,
        padding,
    }
}

/// The frame dictionary of `name` in a sheet's plist.
fn frame_dict_mut<'a>(plist_root: &'a mut Value, name: &str) -> Option<&'a mut plist::Dictionary> {
    plist_root
        .as_dictionary_mut()?
        .get_mut("frames")?
        .as_dictionary_mut()?
        .get_mut(name)?
        .as_dictionary_mut()
}

/// Styles the frames of one sheet in place and reports how they were drawn and how many frames
/// were styled. Frames for which `skip` is true stay as they are.
///
/// Every frame is cleared of loose pixels first, so that none of them gets a stroke, a glow or a
/// shadow of its own. A frame grows by what the style needs on each side; its `spriteOffset` in
/// `plist_root` is moved along, so the icon keeps its place in the game.
///
/// Nothing is drawn when the sheet would go over one of the limits of [`super::memory`].
pub fn style_sheet_sprites(
    sprites: &mut BTreeMap<String, RgbaImage>,
    plist_root: &mut Value,
    style: &MassFxStyle,
    pixel_scale: f32,
    mode: PixelArtMode,
    skip: impl Fn(&str) -> bool + Sync,
) -> Result<(PixelArt, usize), StyleTooLarge> {
    style_shown_sprites(sprites, plist_root, style, pixel_scale, mode, skip, |_| {
        true
    })
}

/// Like [`style_sheet_sprites`], but only the frames for which `shown` is true are drawn. They
/// come out as they do when the whole sheet is drawn, and a sheet that is over a limit still is.
pub fn style_shown_sprites(
    sprites: &mut BTreeMap<String, RgbaImage>,
    plist_root: &mut Value,
    style: &MassFxStyle,
    pixel_scale: f32,
    mode: PixelArtMode,
    skip: impl Fn(&str) -> bool + Sync,
    shown: impl Fn(&str) -> bool + Sync,
) -> Result<(PixelArt, usize), StyleTooLarge> {
    use rayon::prelude::*;

    // Before the sheet's grid is looked for, which one loose pixel would hide, and at full size:
    // on the grid a detail that is one block large would look like a loose pixel.
    sprites
        .par_iter_mut()
        .filter(|(name, _)| !skip(name.as_str()))
        .for_each(|(_, sprite)| clear_orthogonally_isolated_pixels_in_place(sprite));

    let to_style = || {
        sprites
            .iter()
            .filter(|(name, _)| !skip(name.as_str()))
            .map(|(_, sprite)| sprite)
    };
    let pixel_art = detect_pixel_art(to_style(), mode);

    let mut styled_pixels = 0u64;
    for sprite in to_style() {
        let cost = frame_cost(sprite, style, pixel_scale, pixel_art);
        styled_pixels = styled_pixels.saturating_add(cost.styled_pixels);
        if cost.drawing_bytes > DRAWING_BUDGET_BYTES || styled_pixels > MAX_STYLED_SHEET_PIXELS {
            return Err(StyleTooLarge);
        }
    }

    let grown: Vec<(&String, Padding)> = sprites
        .par_iter_mut()
        .filter(|(name, _)| !skip(name.as_str()) && shown(name.as_str()))
        .map(|(name, sprite)| {
            let styled = render_sprite(sprite, style, pixel_scale, pixel_art);
            *sprite = styled.image;
            (name, styled.padding)
        })
        .collect();
    for (name, padding) in &grown {
        if let Some(frame) = frame_dict_mut(plist_root, name) {
            shift_sprite_offset(
                frame,
                -(padding.left as f32),
                -(padding.top as f32),
                -(padding.right as f32),
                -(padding.bottom as f32),
            );
        }
    }
    Ok((pixel_art, grown.len()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::mass_fx::style::{Effect, StrokeEffect};
    use image::Rgba;

    /// A checker of `cells` by `cells` blocks, each `block` pixels wide, with a hole in a corner.
    fn blocky(cells: u32, block: u32, margin: u32) -> RgbaImage {
        let side = cells * block + 2 * margin;
        let mut image = RgbaImage::new(side, side);
        for cy in 0..cells {
            for cx in 0..cells {
                if cx == 0 && cy == 0 {
                    continue;
                }
                let color = if (cx + cy) % 2 == 0 {
                    Rgba([200, 40, 40, 255])
                } else {
                    Rgba([40, 40, 200, 255])
                };
                for dy in 0..block {
                    for dx in 0..block {
                        image.put_pixel(margin + cx * block + dx, margin + cy * block + dy, color);
                    }
                }
            }
        }
        image
    }

    fn soft_disc(side: u32) -> RgbaImage {
        let mut image = RgbaImage::new(side, side);
        let center = (side as f32 - 1.0) / 2.0;
        let radius = side as f32 / 2.0 - 2.0;
        for (x, y, pixel) in image.enumerate_pixels_mut() {
            let distance = ((x as f32 - center).powi(2) + (y as f32 - center).powi(2)).sqrt();
            let alpha = (radius - distance + 0.5).clamp(0.0, 1.0);
            *pixel = Rgba([10, 200, 90, (alpha * 255.0).round() as u8]);
        }
        image
    }

    fn stroke_style(size: u16) -> MassFxStyle {
        MassFxStyle {
            effects: vec![Effect::Stroke(StrokeEffect {
                size,
                color: [255, 255, 255],
                ..StrokeEffect::default()
            })],
            ..MassFxStyle::default()
        }
    }

    #[test]
    fn the_block_of_a_grid_is_found_whatever_margin_surrounds_it() {
        for (block, margin) in [(1, 0), (2, 3), (4, 5), (6, 1)] {
            let sprite = blocky(10, block, margin);
            assert_eq!(block_of(&sprite), Some((block, 10 * block)), "block {block}");
        }
        assert_eq!(block_of(&RgbaImage::new(8, 8)), None);
        assert_eq!(block_of(&soft_disc(40)).map(|(block, _)| block), Some(1));
    }

    #[test]
    fn auto_reads_a_grid_as_pixel_art_and_a_soft_icon_as_smooth() {
        let grid = blocky(12, 4, 2);
        assert_eq!(
            detect_pixel_art([&grid], PixelArtMode::Auto),
            PixelArt {
                block: 4,
                hard_edges: true
            }
        );
        let disc = soft_disc(48);
        assert_eq!(detect_pixel_art([&disc], PixelArtMode::Auto), PixelArt::SMOOTH);
        // One soft frame among the counted ones takes the whole sheet off the grid.
        assert_eq!(
            detect_pixel_art([&grid, &disc], PixelArtMode::Auto),
            PixelArt::SMOOTH
        );
    }

    #[test]
    fn auto_does_not_read_a_flat_square_as_a_coarse_grid() {
        let flat = RgbaImage::from_pixel(32, 32, Rgba([9, 9, 9, 255]));
        // No soft edge, so its strokes are hard, but it is drawn at its own size.
        assert_eq!(
            detect_pixel_art([&flat], PixelArtMode::Auto),
            PixelArt {
                block: 1,
                hard_edges: true
            }
        );
    }

    #[test]
    fn off_is_always_smooth_and_on_is_always_hard() {
        let grid = blocky(12, 4, 0);
        let disc = soft_disc(48);
        assert_eq!(detect_pixel_art([&grid], PixelArtMode::Off), PixelArt::SMOOTH);
        assert!(detect_pixel_art([&disc], PixelArtMode::On).hard_edges);
        assert_eq!(detect_pixel_art([&disc], PixelArtMode::On).block, 1);
        let none: [&RgbaImage; 0] = [];
        assert_eq!(detect_pixel_art(none, PixelArtMode::On), PixelArt::SMOOTH);
    }

    #[test]
    fn a_stroke_on_pixel_art_stays_on_the_grid_with_hard_edges() {
        let sprite = blocky(10, 4, 3);
        let pixel_art = detect_pixel_art([&sprite], PixelArtMode::Auto);
        // 3 px on a UHD sheet is three quarters of a block: one whole block.
        let Styled { image: out, padding } = render_sprite(&sprite, &stroke_style(3), 1.0, pixel_art);
        let pad = (out.width() - sprite.width()) / 2;
        assert_eq!(padding, Padding::even(pad));
        assert_eq!(pad % 4, 0, "the padding is whole blocks");
        assert_eq!(out.height() - sprite.height(), 2 * pad);
        // Every alpha is 0 or 255, and every block is one colour.
        let (left, top) = (3 + pad, 3 + pad);
        for (x, y, pixel) in out.enumerate_pixels() {
            assert!(pixel[3] == 0 || pixel[3] == 255, "soft pixel at {x},{y}");
            if pixel[3] == 0 {
                continue;
            }
            let (bx, by) = (
                (x as i64 - left as i64).rem_euclid(4) as u32,
                (y as i64 - top as i64).rem_euclid(4) as u32,
            );
            assert_eq!(pixel, out.get_pixel(x - bx, y - by), "block broken at {x},{y}");
        }
        // The art itself is untouched, and a one-block white stroke surrounds it.
        for (x, y, pixel) in sprite.enumerate_pixels() {
            if pixel[3] == 255 {
                assert_eq!(out.get_pixel(x + pad, y + pad), pixel);
            }
        }
        assert_eq!(out.get_pixel(left - 1, top + 6).0, [255, 255, 255, 255]);
        assert_eq!(out.get_pixel(left - 4, top + 6).0, [255, 255, 255, 255]);
        assert_eq!(out.get_pixel(left - 5, top + 6)[3], 0);
        // The hole in the corner is filled by the stroke too.
        assert_eq!(out.get_pixel(left + 3, top + 3).0, [255, 255, 255, 255]);
    }

    #[test]
    fn a_smooth_icon_keeps_its_soft_edge() {
        let sprite = soft_disc(48);
        let out = render_sprite(&sprite, &stroke_style(3), 1.0, PixelArt::SMOOTH).image;
        assert!(has_soft_alpha(&out));
    }

    #[test]
    fn a_frame_off_the_sheet_grid_is_drawn_at_its_own_size() {
        let sheet_art = PixelArt {
            block: 4,
            hard_edges: true,
        };
        let odd = blocky(9, 3, 0);
        let out = render_sprite(&odd, &stroke_style(2), 1.0, sheet_art).image;
        // 2 px, not two blocks of 4.
        assert_eq!((out.width() - odd.width()) / 2, 3);
    }

    #[test]
    fn a_sheet_is_styled_frame_by_frame_and_skips_what_it_is_told_to() {
        let mut sprites = BTreeMap::new();
        sprites.insert("player_01_001.png".to_string(), blocky(10, 2, 0));
        sprites.insert("player_01_2_001.png".to_string(), blocky(8, 2, 1));
        sprites.insert("player_01_glow_001.png".to_string(), soft_disc(30));
        let before = sprites.clone();
        let (pixel_art, styled) = style_sheet_sprites(
            &mut sprites,
            &mut Value::Dictionary(plist::Dictionary::new()),
            &stroke_style(4),
            1.0,
            PixelArtMode::Auto,
            |name| name.contains("_glow_"),
        )
        .expect("a small sheet");
        assert_eq!(styled, 2);
        assert_eq!(pixel_art.block, 2);
        assert_eq!(sprites["player_01_glow_001.png"], before["player_01_glow_001.png"]);
        assert!(sprites["player_01_001.png"].width() > before["player_01_001.png"].width());
        assert!(sprites["player_01_2_001.png"].width() > before["player_01_2_001.png"].width());
    }
}
