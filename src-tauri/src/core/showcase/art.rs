//! The art of a pack that a showcase can show, kept in memory between a scan and its pictures.

use image::RgbaImage;

use super::compare::{is_only_a_trace, trimmed};
use super::fonts::PackFont;
use super::icons::IconArt;
use super::names::MenuPlace;
use crate::core::menu_maker::raster::resize;

/// A menu sprite, a background or a ground.
#[derive(Debug, Clone)]
pub struct Picture {
    pub image: RgbaImage,
    /// How large it is in the game, in pixels of the high graphics setting. The image itself may
    /// be smaller, from a lower setting or to save memory.
    pub size: (f32, f32),
}

impl Picture {
    /// The part of `image` that can be seen, at most `max_side` a side and `max_area` in all.
    /// `scale`: what a pixel of it is in the high graphics setting. `None` when it is all clear
    /// or has only a trace left.
    pub fn new(image: &RgbaImage, scale: f32, max_side: u32, max_area: u32) -> Option<Self> {
        if is_only_a_trace(image) {
            return None;
        }
        let image = trimmed(image)?;
        let size = (image.width() as f32 * scale, image.height() as f32 * scale);
        Some(Self {
            image: shrunk(image, max_side, max_area),
            size,
        })
    }
}

/// How much smaller a picture has to be to fit, at most 1.
pub fn shrink_factor(width: u32, height: u32, max_side: u32, max_area: u32) -> f32 {
    let longest = width.max(height).max(1) as f32;
    let area = (width.max(1) as f32) * (height.max(1) as f32);
    (max_side as f32 / longest)
        .min((max_area as f32 / area).sqrt())
        .min(1.0)
}

fn shrunk(image: RgbaImage, max_side: u32, max_area: u32) -> RgbaImage {
    let (width, height) = image.dimensions();
    let factor = shrink_factor(width, height, max_side, max_area);
    if factor >= 1.0 {
        return image;
    }
    let side = |length: u32| ((length as f32 * factor).round() as u32).max(1);
    let (mut width, mut height) = (side(width), side(height));
    // Rounded up, both sides together can be a little too much. The limit is one for memory.
    while u64::from(width) * u64::from(height) > u64::from(max_area) && width.max(height) > 1 {
        if width >= height {
            width -= 1;
        } else {
            height -= 1;
        }
    }
    resize(&image, width, height)
}

#[derive(Debug, Clone)]
pub struct MenuArt {
    pub name: String,
    pub place: MenuPlace,
    pub picture: Picture,
}

/// A background, or a ground with both its layers.
#[derive(Debug, Clone)]
pub struct SceneArt {
    pub number: u32,
    pub picture: Picture,
}

/// Everything a pack changes that can be shown, each list in the order it is shown.
#[derive(Debug, Default)]
pub struct Art {
    pub icons: Vec<IconArt>,
    pub buttons: Vec<MenuArt>,
    pub sprites: Vec<MenuArt>,
    pub fonts: Vec<PackFont>,
    pub backgrounds: Vec<SceneArt>,
    pub grounds: Vec<SceneArt>,
    pub pack_image: Option<RgbaImage>,
}

#[cfg(test)]
mod unit {
    use image::Rgba;

    use super::*;

    #[test]
    fn a_picture_is_kept_small_and_remembers_its_size() {
        let mut image = RgbaImage::new(600, 400);
        for y in 100..300 {
            for x in 50..450 {
                image.put_pixel(x, y, Rgba([10, 20, 30, 255]));
            }
        }
        let picture = Picture::new(&image, 2.0, 200, u32::MAX).expect("seen");
        assert_eq!(picture.size, (800.0, 400.0));
        assert_eq!(picture.image.dimensions(), (200, 100));
        let picture = Picture::new(&image, 1.0, 1000, 5000).expect("seen");
        assert_eq!(picture.image.dimensions(), (100, 50));
        // Never more than the limit, whatever the sides are rounded to.
        for (width, height, max_area) in [(401, 399, 4_096), (600, 70, 1_000), (333, 222, 5_003)] {
            let image = RgbaImage::from_pixel(width, height, Rgba([1, 2, 3, 255]));
            let kept = Picture::new(&image, 1.0, 512, max_area)
                .expect("seen")
                .image;
            let area = kept.width() * kept.height();
            assert!(
                area <= max_area && area * 10 > max_area * 9,
                "{width}x{height}: {area}"
            );
        }
        // A small picture stays as it is.
        let picture = Picture::new(&image, 1.0, 1000, u32::MAX).expect("seen");
        assert_eq!(picture.image.dimensions(), (400, 200));
        assert!(Picture::new(&RgbaImage::new(9, 9), 1.0, 100, 100).is_none());
    }
}
