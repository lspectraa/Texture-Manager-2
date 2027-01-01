//! Templates: the blank button art a user supplies, and where a symbol and a label go on it.
//!
//! No template is bundled. A template is a picture in the user's library (an SVG, or a PNG made
//! at UHD size) with a manifest:
//!
//! - its **shape**, which decides the kinds it is for;
//! - its **face**: the part that is the button itself, without its shadow or glow, as fractions
//!   of the picture;
//! - how the face is **fitted** to a button of another size: `contain`, `stretch` or `nineSlice`;
//! - **slots** for the symbol and the label, as fractions of the face, so one manifest serves every
//!   size and quality;
//! - optional art for the `off`, `disabled`, `on` and `mod` states, and hand-made smaller
//!   pictures for HD and low.
//!
//! The game's canvas is centered on a button's face, not on the face plus its shadow. So the
//! face goes in the middle of the canvas and whatever else the template draws may reach past it.

use std::collections::BTreeMap;

use image::RgbaImage;
use resvg::tiny_skia::Transform;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::catalog::{catalog, ButtonState, Shape, Slot};
use super::library::{AssetArt, AssetRecord, Library};
use super::raster::{resize, resize_part, visible_part, BoxF, Layer, Part};
use super::settings::is_asset_id;
use super::svg::MAX_RENDER_SIDE;
use super::Quality;
use crate::core::errors::AppError;

/// How much of the canvas a face covers, on each axis, at a template scale of 1. Measured on the
/// game's own buttons: 174 of 184 pixels for the plain circle, 189 of 198 for the back button.
pub const FACE_OF_CANVAS: f32 = 0.94;

/// A box as fractions of a picture: its corner and its size.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Rect {
    pub const WHOLE: Rect = Rect {
        x: 0.0,
        y: 0.0,
        w: 1.0,
        h: 1.0,
    };

    fn is_usable(self) -> bool {
        [self.x, self.y, self.w, self.h]
            .iter()
            .all(|v| v.is_finite())
            && self.x >= 0.0
            && self.y >= 0.0
            && self.w >= 0.01
            && self.h >= 0.01
            && self.x + self.w <= 1.0001
            && self.y + self.h <= 1.0001
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FitMode {
    /// The face keeps its proportions and fits inside the button's face area.
    #[default]
    Contain,
    /// The face is stretched to the button's face area.
    Stretch,
    /// The corners keep their proportions and the middle is stretched: for long buttons and
    /// tabs, which come in many widths.
    NineSlice,
}

/// The borders of a nine-slice template that are not stretched, as fractions of the picture.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Insets {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AlignX {
    Left,
    #[default]
    Center,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AlignY {
    Top,
    #[default]
    Middle,
    Bottom,
}

/// Where a symbol or a label goes, as fractions of the face.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateSlot {
    /// The middle of the box.
    pub cx: f32,
    pub cy: f32,
    pub w: f32,
    pub h: f32,
    /// Room kept free on every side, as a share of the box. 0 to 0.45.
    #[serde(default)]
    pub padding: f32,
    /// Where the symbol or label sits in the box when it does not fill it.
    #[serde(default)]
    pub align_x: AlignX,
    #[serde(default)]
    pub align_y: AlignY,
    /// The box is a square whose side is `h` of the face's height: for a face much wider than
    /// high.
    #[serde(default)]
    pub square_from_height: bool,
}

impl TemplateSlot {
    fn of_catalog(slot: Slot, square_from_height: bool) -> Self {
        Self {
            cx: slot.cx,
            cy: slot.cy,
            w: slot.w,
            h: slot.h,
            padding: 0.0,
            align_x: AlignX::Center,
            align_y: AlignY::Middle,
            square_from_height,
        }
    }

    fn is_usable(&self) -> bool {
        [self.cx, self.cy, self.w, self.h, self.padding]
            .iter()
            .all(|v| v.is_finite())
            && (-1.0..=2.0).contains(&self.cx)
            && (-1.0..=2.0).contains(&self.cy)
            && (0.01..=4.0).contains(&self.w)
            && (0.01..=4.0).contains(&self.h)
            && (0.0..=0.45).contains(&self.padding)
    }

    /// The box in pixels, on a face that is `face` on the canvas.
    pub fn on_face(&self, face: BoxF) -> BoxF {
        let height = self.h * face.h;
        let width = if self.square_from_height {
            height
        } else {
            self.w * face.w
        };
        let boxed = BoxF {
            x: face.x + self.cx * face.w - width / 2.0,
            y: face.y + self.cy * face.h - height / 2.0,
            w: width,
            h: height,
        };
        boxed.inset(self.padding)
    }
}

/// What a slot is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SlotUse {
    /// The symbol of a button without a label.
    Symbol,
    /// The symbol of a button that has a label too.
    SymbolWithLabel,
    /// The label of a button that has a symbol too.
    Label,
    /// The label of a button without a symbol.
    LabelOnly,
}

/// The slots a template defines itself. One it leaves out is the catalog's for its shape.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TemplateSlots {
    /// Written as `icon` and `iconWithLabel` at first; those keys are still read.
    #[serde(alias = "icon", skip_serializing_if = "Option::is_none")]
    pub symbol: Option<TemplateSlot>,
    #[serde(alias = "iconWithLabel", skip_serializing_if = "Option::is_none")]
    pub symbol_with_label: Option<TemplateSlot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<TemplateSlot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label_only: Option<TemplateSlot>,
}

/// The slot the catalog gives a shape.
pub fn catalog_slot(shape: Shape, which: SlotUse) -> TemplateSlot {
    let slots = catalog().slots(shape);
    let (slot, is_symbol) = match which {
        SlotUse::Symbol => (slots.symbol, true),
        SlotUse::SymbolWithLabel => (slots.symbol_with_label, true),
        SlotUse::Label => (slots.label, false),
        SlotUse::LabelOnly => (slots.label_only, false),
    };
    TemplateSlot::of_catalog(slot, is_symbol && slots.symbol_box_from_height)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateManifest {
    pub shape: Shape,
    #[serde(default)]
    pub fit: FitMode,
    /// The button itself, without shadow or glow, as fractions of the picture.
    pub face: Rect,
    /// For `nineSlice`. Left out: a third of the face's shorter side from each edge of the face.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nine_slice: Option<Insets>,
    #[serde(default)]
    pub slots: TemplateSlots,
    /// Art for other states, by library id. A state without one uses the template's own picture.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub variants: BTreeMap<ButtonState, String>,
    /// Hand-made pictures for HD and low, by library id. Without one the picture is scaled.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub qualities: BTreeMap<Quality, String>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

impl TemplateManifest {
    /// A manifest for `shape` whose face is the whole picture.
    pub fn whole(shape: Shape) -> Self {
        Self {
            shape,
            fit: if matches!(shape, Shape::Long | Shape::Tab) {
                FitMode::NineSlice
            } else {
                FitMode::Contain
            },
            face: Rect::WHOLE,
            nine_slice: None,
            slots: TemplateSlots::default(),
            variants: BTreeMap::new(),
            qualities: BTreeMap::new(),
            extra: BTreeMap::new(),
        }
    }

    /// Why the manifest cannot be used.
    pub fn check(&self) -> Result<(), String> {
        if matches!(self.shape, Shape::None | Shape::Art) {
            return Err("a template is for a button shape".to_string());
        }
        if !self.face.is_usable() {
            return Err("the face is not a box inside the picture".to_string());
        }
        if let Some(insets) = self.nine_slice {
            let values = [insets.left, insets.top, insets.right, insets.bottom];
            if values.iter().any(|v| !v.is_finite() || *v < 0.0)
                || insets.left + insets.right >= 0.98
                || insets.top + insets.bottom >= 0.98
            {
                return Err("the nine-slice borders leave no middle to stretch".to_string());
            }
        }
        let slots = [
            &self.slots.symbol,
            &self.slots.symbol_with_label,
            &self.slots.label,
            &self.slots.label_only,
        ];
        if slots.into_iter().flatten().any(|slot| !slot.is_usable()) {
            return Err("a slot is not a box the app can use".to_string());
        }
        let ids = self.variants.values().chain(self.qualities.values());
        if ids.into_iter().any(|id| !is_asset_id(id)) {
            return Err("a variant is not the id of a file in the library".to_string());
        }
        if self.qualities.contains_key(&Quality::Uhd) {
            return Err("the template's own picture is its UHD picture".to_string());
        }
        Ok(())
    }

    /// The library id of the picture that is drawn in place of the template's own: the art for
    /// the state if the template has it, else the hand-made picture for the quality.
    fn other_picture(&self, variant: ButtonState, quality: Quality) -> Option<&str> {
        self.variants
            .get(&variant)
            .or_else(|| self.qualities.get(&quality))
            .map(String::as_str)
    }

    /// Whether `quality` is drawn with a picture the other qualities do not have.
    pub fn differs_at(&self, variant: ButtonState, quality: Quality) -> bool {
        !self.variants.contains_key(&variant) && self.qualities.contains_key(&quality)
    }

    pub fn slot(&self, which: SlotUse) -> TemplateSlot {
        let own = match which {
            SlotUse::Symbol => self.slots.symbol,
            SlotUse::SymbolWithLabel => self.slots.symbol_with_label,
            SlotUse::Label => self.slots.label,
            SlotUse::LabelOnly => self.slots.label_only,
        };
        own.unwrap_or_else(|| catalog_slot(self.shape, which))
    }

    fn insets(&self) -> Insets {
        self.nine_slice.unwrap_or_else(|| {
            let across = self.face.w.min(self.face.h) / 3.0;
            Insets {
                left: self.face.x + across.min(self.face.w / 3.0),
                top: self.face.y + across.min(self.face.h / 3.0),
                right: 1.0 - self.face.x - self.face.w + across.min(self.face.w / 3.0),
                bottom: 1.0 - self.face.y - self.face.h + across.min(self.face.h / 3.0),
            }
        })
    }
}

/// Alpha above which a pixel counts as part of a face. A shadow or a glow is below it. The same
/// 60% Geode Sprites measures a button's size with.
const FACE_ALPHA: u8 = 153;

/// A manifest suggested from the picture alone: the face is the box around its solid pixels,
/// and the shape follows from the face's proportions and from whether its corners are filled.
/// The user is shown the suggestion and can change every value.
pub fn suggest_manifest(image: &RgbaImage) -> TemplateManifest {
    let (width, height) = image.dimensions();
    let (mut left, mut top, mut right, mut bottom) = (u32::MAX, u32::MAX, 0u32, 0u32);
    for (x, y, pixel) in image.enumerate_pixels() {
        if pixel[3] > FACE_ALPHA {
            left = left.min(x);
            top = top.min(y);
            right = right.max(x);
            bottom = bottom.max(y);
        }
    }
    if left == u32::MAX {
        return TemplateManifest::whole(Shape::RoundedSquare);
    }
    let (face_w, face_h) = (right - left + 1, bottom - top + 1);
    let face = Rect {
        x: left as f32 / width as f32,
        y: top as f32 / height as f32,
        w: face_w as f32 / width as f32,
        h: face_h as f32 / height as f32,
    };
    // A circle leaves the corners of its box empty; 0.1 of the side in from a corner is inside a
    // rounded square and outside a circle.
    let solid_at = |fx: f32, fy: f32| {
        let x = left + ((face_w - 1) as f32 * fx).round() as u32;
        let y = top + ((face_h - 1) as f32 * fy).round() as u32;
        image.get_pixel(x, y)[3] > FACE_ALPHA
    };
    let corners = [(0.1, 0.1), (0.9, 0.1), (0.1, 0.9), (0.9, 0.9)];
    let filled = corners.iter().filter(|(x, y)| solid_at(*x, *y)).count();
    let wide = face_w as f32 / face_h as f32;
    let shape = if wide >= 1.8 {
        Shape::Long
    } else if filled >= 3 {
        Shape::RoundedSquare
    } else {
        Shape::Circle
    };
    TemplateManifest {
        face,
        ..TemplateManifest::whole(shape)
    }
}

/// A template drawn for one button.
pub struct PlacedTemplate {
    /// `None` when the button has no base: only the slots are used.
    pub layer: Option<Layer>,
    /// The face on the canvas, in pixels.
    pub face: BoxF,
    /// The template's picture is smaller than the button and was enlarged.
    pub upscaled: bool,
    pub picture: DrawnPicture,
}

/// Which picture of a template was drawn.
pub enum DrawnPicture {
    Own,
    /// The one for the button's state or for the quality.
    Other(Box<AssetRecord>),
    /// The template's own, because the one for the state or the quality is gone.
    OwnForMissing,
}

/// Why a template was not drawn.
#[derive(Debug)]
pub enum NotPlaced {
    /// It is gone from the library, or cannot be read.
    Missing,
    /// What it draws around its face would be larger than any sheet, at the size its face needs.
    TooLarge,
    Failed(AppError),
}

/// Where a face goes on a canvas: in the middle, covering [`FACE_OF_CANVAS`] times `scale` of it.
pub fn face_area(canvas: (u32, u32), scale: f32) -> BoxF {
    BoxF {
        x: 0.0,
        y: 0.0,
        w: canvas.0 as f32,
        h: canvas.1 as f32,
    }
    .scaled(FACE_OF_CANVAS * scale.clamp(0.1, 2.0))
}

/// The face a button without a base has: the whole canvas.
pub fn bare_face(canvas: (u32, u32)) -> BoxF {
    BoxF {
        x: 0.0,
        y: 0.0,
        w: canvas.0 as f32,
        h: canvas.1 as f32,
    }
}

/// Draws the template `id` for a canvas of `canvas` pixels at `quality`.
pub fn place_template(
    library: &Library,
    id: &str,
    variant: ButtonState,
    canvas: (u32, u32),
    quality: Quality,
    scale: f32,
) -> Result<(PlacedTemplate, TemplateManifest), NotPlaced> {
    let main = library.load(id).map_err(|_| NotPlaced::Missing)?;
    let manifest = main.record.template.clone().ok_or(NotPlaced::Missing)?;
    let (asset, picture) = match manifest.other_picture(variant, quality) {
        Some(other) => match library.load(other) {
            Ok(asset) => {
                let record = Box::new(asset.record.clone());
                (asset, DrawnPicture::Other(record))
            }
            Err(_) => (main, DrawnPicture::OwnForMissing),
        },
        None => (main, DrawnPicture::Own),
    };
    let area = face_area(canvas, scale);
    let (layer, face, upscaled) = draw_fitted(&asset.art, &manifest, area)?;
    Ok((
        PlacedTemplate {
            layer: Some(layer),
            face,
            upscaled,
            picture,
        },
        manifest,
    ))
}

/// Draws `art` so that its face lands on `area`. Returns the layer, where the face ended up, and
/// whether a PNG had to be enlarged.
fn draw_fitted(
    art: &AssetArt,
    manifest: &TemplateManifest,
    area: BoxF,
) -> Result<(Layer, BoxF, bool), NotPlaced> {
    let (own_w, own_h) = art.size();
    let face_w = manifest.face.w * own_w;
    let face_h = manifest.face.h * own_h;
    let (scale_x, scale_y) = (area.w / face_w, area.h / face_h);
    let uniform = scale_x.min(scale_y);

    // The scale of the picture, and for nine-slice how much wider and higher the middle gets.
    let (sx, sy, extra_w, extra_h) = match manifest.fit {
        FitMode::Contain => (uniform, uniform, 0.0, 0.0),
        FitMode::Stretch => (scale_x, scale_y, 0.0, 0.0),
        FitMode::NineSlice => (
            uniform,
            uniform,
            area.w - face_w * uniform,
            area.h - face_h * uniform,
        ),
    };
    let face = {
        let (w, h) = (face_w * sx + extra_w, face_h * sy + extra_h);
        let (cx, cy) = area.center();
        BoxF {
            x: cx - w / 2.0,
            y: cy - h / 2.0,
            w,
            h,
        }
    };
    // The whole picture, around the face. Whole pixels, so the face stays within half a pixel of
    // the middle.
    let x = (face.x - manifest.face.x * own_w * sx).round();
    let y = (face.y - manifest.face.y * own_h * sy).round();
    let plain_w = ((own_w * sx).round() as u32).max(1);
    let plain_h = ((own_h * sy).round() as u32).max(1);
    let upscaled = matches!(art, AssetArt::Raster(_)) && (sx > 1.02 || sy > 1.02);

    // Nine-slice: the borders in pixels, and how many pixels the middle gets on top of its own.
    let (borders, more) = if manifest.fit == FitMode::NineSlice {
        let insets = manifest.insets();
        let borders = [
            (insets.left * plain_w as f32).round() as u32,
            (insets.top * plain_h as f32).round() as u32,
            (insets.right * plain_w as f32).round() as u32,
            (insets.bottom * plain_h as f32).round() as u32,
        ];
        let more = (
            extra_w.round().max(0.0) as u32,
            extra_h.round().max(0.0) as u32,
        );
        (fitted_borders(borders, plain_w, plain_h), more)
    } else {
        ([0; 4], (0, 0))
    };

    // A picture can be far larger than its face: a small button in a large clear PNG. Only what
    // is not clear is made. A nine-slice also needs the whole of the middle it stretches.
    let mut part = Part {
        x: 0,
        y: 0,
        width: plain_w,
        height: plain_h,
    };
    if let AssetArt::Raster(image) = art {
        if let Some(seen) = visible_part(image, (plain_w, plain_h)) {
            part = seen;
        }
        if more.0 > 0 {
            (part.x, part.width) =
                with_middle((part.x, part.width), (borders[0], borders[2]), plain_w);
        }
        if more.1 > 0 {
            (part.y, part.height) =
                with_middle((part.y, part.height), (borders[1], borders[3]), plain_h);
        }
    }
    let (width, height) = (
        part.width.saturating_add(more.0),
        part.height.saturating_add(more.1),
    );
    if width > MAX_RENDER_SIDE || height > MAX_RENDER_SIDE {
        return Err(NotPlaced::TooLarge);
    }
    let plain = match art {
        AssetArt::Raster(image) => resize_part(image, (plain_w, plain_h), part),
        AssetArt::Vector(svg) => svg
            .render(
                plain_w,
                plain_h,
                Transform::from_scale(plain_w as f32 / own_w, plain_h as f32 / own_h),
            )
            .map_err(NotPlaced::Failed)?,
    };
    let image = if manifest.fit == FitMode::NineSlice {
        let cut_right = plain_w - part.x - part.width;
        let cut_bottom = plain_h - part.y - part.height;
        let borders = [
            borders[0].saturating_sub(part.x),
            borders[1].saturating_sub(part.y),
            borders[2].saturating_sub(cut_right),
            borders[3].saturating_sub(cut_bottom),
        ];
        nine_slice(&plain, borders, width, height)
    } else {
        plain
    };
    Ok((
        Layer {
            image,
            x: x as i32 + part.x as i32,
            y: y as i32 + part.y as i32,
        },
        face,
        upscaled,
    ))
}

/// The borders of a nine-slice, each as wide as the picture has room for with a middle left over.
/// Left, top, right and bottom.
fn fitted_borders(borders: [u32; 4], width: u32, height: u32) -> [u32; 4] {
    let left = borders[0].min(width.saturating_sub(1));
    let top = borders[1].min(height.saturating_sub(1));
    let right = borders[2].min(width - left - 1);
    let bottom = borders[3].min(height - top - 1);
    [left, top, right, bottom]
}

/// A start and a length, longer where they leave out some of what is between two `borders` of
/// a picture that is `whole` pixels long.
fn with_middle(part: (u32, u32), borders: (u32, u32), whole: u32) -> (u32, u32) {
    let start = part.0.min(borders.0);
    let end = (part.0 + part.1).max(whole - borders.1);
    (start, end - start)
}

/// `image` at `width` x `height` with its four corners as they are, its edges stretched along
/// their length and its middle stretched both ways. `borders` are left, top, right and bottom,
/// in pixels.
pub fn nine_slice(image: &RgbaImage, borders: [u32; 4], width: u32, height: u32) -> RgbaImage {
    let (own_w, own_h) = image.dimensions();
    let (width, height) = (width.max(own_w), height.max(own_h));
    if (width, height) == (own_w, own_h) {
        return image.clone();
    }
    let [left, top, right, bottom] = fitted_borders(borders, own_w, own_h);
    // Columns and rows: (start in the source, length in the source, length in the result).
    let columns = [
        (0, left, left),
        (left, own_w - left - right, width - left - right),
        (own_w - right, right, right),
    ];
    let rows = [
        (0, top, top),
        (top, own_h - top - bottom, height - top - bottom),
        (own_h - bottom, bottom, bottom),
    ];
    let mut out = RgbaImage::new(width, height);
    let mut out_y = 0;
    for (src_y, src_h, dst_h) in rows {
        let mut out_x = 0;
        for (src_x, src_w, dst_w) in columns {
            if src_w > 0 && src_h > 0 && dst_w > 0 && dst_h > 0 {
                let part = image::imageops::crop_imm(image, src_x, src_y, src_w, src_h).to_image();
                let part = resize(&part, dst_w, dst_h);
                image::imageops::replace(&mut out, &part, i64::from(out_x), i64::from(out_y));
            }
            out_x += dst_w;
        }
        out_y += dst_h;
    }
    out
}

/// The solid part of a drawn template.
#[cfg(test)]
pub fn solid_bounds(image: &RgbaImage) -> Option<(u32, u32, u32, u32)> {
    let mut solid = image.clone();
    for pixel in solid.pixels_mut() {
        if pixel[3] <= FACE_ALPHA {
            pixel[3] = 0;
        }
    }
    super::raster::visible_bounds(&solid)
}

#[cfg(test)]
mod tests {
    use image::Rgba;

    use super::super::raster::{flatten, visible_bounds};
    use super::super::svg::{SvgImage, TEMPLATE_LIMITS};
    use super::super::test_support::{long_button, round_button};
    use super::*;

    /// `image` around its face on `canvas`, with the whole picture scaled first.
    fn from_the_whole_picture(
        image: &RgbaImage,
        manifest: &TemplateManifest,
        canvas: (u32, u32),
    ) -> RgbaImage {
        let area = face_area(canvas, 1.0);
        let (own_w, own_h) = (image.width() as f32, image.height() as f32);
        let (face_w, face_h) = (manifest.face.w * own_w, manifest.face.h * own_h);
        let (scale_x, scale_y) = (area.w / face_w, area.h / face_h);
        let uniform = scale_x.min(scale_y);
        let (sx, sy) = match manifest.fit {
            FitMode::Stretch => (scale_x, scale_y),
            _ => (uniform, uniform),
        };
        let more = |room: f32, face: f32| match manifest.fit {
            FitMode::NineSlice => room - face * uniform,
            _ => 0.0,
        };
        let (more_w, more_h) = (more(area.w, face_w), more(area.h, face_h));
        let (width, height) = ((own_w * sx).round() as u32, (own_h * sy).round() as u32);
        let mut whole = resize(image, width, height);
        if manifest.fit == FitMode::NineSlice {
            let insets = manifest.insets();
            let share = |inset: f32, side: u32| (inset * side as f32).round() as u32;
            whole = nine_slice(
                &whole,
                [
                    share(insets.left, width),
                    share(insets.top, height),
                    share(insets.right, width),
                    share(insets.bottom, height),
                ],
                width + more_w.round().max(0.0) as u32,
                height + more_h.round().max(0.0) as u32,
            );
        }
        let (cx, cy) = area.center();
        let layer = Layer {
            image: whole,
            x: (cx - (face_w * sx + more_w) / 2.0 - manifest.face.x * own_w * sx).round() as i32,
            y: (cy - (face_h * sy + more_h) / 2.0 - manifest.face.y * own_h * sy).round() as i32,
        };
        flatten(canvas, &[layer]).0
    }

    /// `image` on a clear picture of `side` pixels, with its corner at `at`.
    fn in_a_clear_picture(image: &RgbaImage, side: u32, at: (i64, i64)) -> RgbaImage {
        let mut out = RgbaImage::new(side, side);
        image::imageops::replace(&mut out, image, at.0, at.1);
        out
    }

    const FITS: [FitMode; 3] = [FitMode::Contain, FitMode::Stretch, FitMode::NineSlice];

    #[test]
    fn a_template_is_drawn_as_if_its_whole_picture_were_scaled() {
        let pictures = [
            round_button(400, [40, 160, 255]),
            round_button(44, [40, 160, 255]),
            long_button(300, 100, [230, 120, 20]),
            in_a_clear_picture(&long_button(90, 40, [230, 120, 20]), 260, (31, 150)),
        ];
        for (index, image) in pictures.iter().enumerate() {
            for fit in FITS {
                let mut manifest = suggest_manifest(image);
                manifest.fit = fit;
                for canvas in [(184, 188), (46, 47), (420, 100)] {
                    let drawn = draw_fitted(
                        &AssetArt::Raster(image.clone()),
                        &manifest,
                        face_area(canvas, 1.0),
                    );
                    let (layer, _, _) = drawn.expect("drawn");
                    assert!(
                        flatten(canvas, &[layer]).0
                            == from_the_whole_picture(image, &manifest, canvas),
                        "picture {index}, {fit:?} on {canvas:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn a_small_button_in_a_large_clear_picture_is_drawn_without_scaling_all_of_it() {
        // The whole picture would be 17,300 pixels a side: 20 pixels of it are the button.
        let button = RgbaImage::from_pixel(20, 20, Rgba([200, 40, 40, 255]));
        let image = in_a_clear_picture(&button, 2000, (1500, 300));
        let canvas = (184, 188);
        for fit in FITS {
            let mut manifest = suggest_manifest(&image);
            assert_eq!((manifest.face.w, manifest.face.h), (0.01, 0.01));
            manifest.fit = fit;
            manifest.check().expect("a manifest the app suggests");
            let art = AssetArt::Raster(image.clone());
            let (layer, face, upscaled) =
                draw_fitted(&art, &manifest, face_area(canvas, 1.0)).expect("drawn");
            assert!(upscaled);
            assert!(
                layer.image.width() < 300 && layer.image.height() < 300,
                "{fit:?}: {:?}",
                layer.image.dimensions()
            );
            // The button fills its face, in the middle of the canvas.
            let (x, y, width, height) = solid_bounds(&layer.image).expect("the button");
            let near = |a: f32, b: f32| (a - b).abs() <= 2.0;
            assert!(
                near(width as f32, face.w) && near(height as f32, face.h),
                "{fit:?}: {width}x{height} for {face:?}"
            );
            let middle = (
                layer.x as f32 + x as f32 + width as f32 / 2.0,
                layer.y as f32 + y as f32 + height as f32 / 2.0,
            );
            assert!(
                near(middle.0, 92.0) && near(middle.1, 94.0),
                "{fit:?}: {middle:?}"
            );
        }
    }

    #[test]
    fn a_picture_that_reaches_too_far_past_its_face_is_refused() {
        // The same small button, and a color all around it that is almost clear.
        let mut image = RgbaImage::from_pixel(2000, 2000, Rgba([0, 0, 0, 9]));
        let button = RgbaImage::from_pixel(20, 20, Rgba([200, 40, 40, 255]));
        image::imageops::replace(&mut image, &button, 900, 900);
        let svg = SvgImage::parse(
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2000 2000"><rect x="900" y="900" width="20" height="20"/></svg>"##,
            TEMPLATE_LIMITS,
        )
        .expect("svg");
        let manifest = suggest_manifest(&image);
        for art in [AssetArt::Raster(image), AssetArt::Vector(Box::new(svg))] {
            for fit in FITS {
                let manifest = TemplateManifest {
                    fit,
                    ..manifest.clone()
                };
                let drawn = draw_fitted(&art, &manifest, face_area((184, 188), 1.0));
                assert!(matches!(drawn, Err(NotPlaced::TooLarge)), "{fit:?}");
            }
        }
        // Borders far from the face leave a middle that is nearly the whole picture.
        let image = in_a_clear_picture(&button, 2000, (900, 900));
        let manifest = TemplateManifest {
            fit: FitMode::NineSlice,
            nine_slice: Some(Insets {
                left: 0.01,
                top: 0.01,
                right: 0.01,
                bottom: 0.01,
            }),
            ..suggest_manifest(&image)
        };
        let drawn = draw_fitted(
            &AssetArt::Raster(image),
            &manifest,
            face_area((400, 100), 1.0),
        );
        assert!(matches!(drawn, Err(NotPlaced::TooLarge)));
    }

    #[test]
    fn a_clear_picture_draws_nothing() {
        let art = AssetArt::Raster(RgbaImage::new(40, 40));
        let manifest = TemplateManifest::whole(Shape::Circle);
        let (layer, _, _) = draw_fitted(&art, &manifest, face_area((60, 60), 1.0)).expect("drawn");
        assert_eq!(visible_bounds(&layer.image), None);
    }
}
