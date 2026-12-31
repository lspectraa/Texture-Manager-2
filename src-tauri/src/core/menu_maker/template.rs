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
use super::library::{AssetArt, Library};
use super::raster::{resize, BoxF, Layer};
use super::settings::is_asset_id;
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
) -> Result<(PlacedTemplate, TemplateManifest), AppError> {
    let main = library.load(id)?;
    let manifest = main
        .record
        .template
        .clone()
        .ok_or(AppError::InvalidOperation(
            "this file of the library is not a template",
        ))?;
    // The state's art if the template has it, else the hand-made picture for this quality, else
    // the template's own picture.
    let pick = manifest
        .variants
        .get(&variant)
        .or_else(|| manifest.qualities.get(&quality));
    let asset = match pick {
        Some(other) => library.load(other).unwrap_or(main),
        None => main,
    };
    let area = face_area(canvas, scale);
    let (layer, face, upscaled) = draw_fitted(&asset.art, &manifest, area)?;
    Ok((
        PlacedTemplate {
            layer: Some(layer),
            face,
            upscaled,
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
) -> Result<(Layer, BoxF, bool), AppError> {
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

    let plain = match art {
        AssetArt::Raster(image) => resize(image, plain_w, plain_h),
        AssetArt::Vector(svg) => svg.render(
            plain_w,
            plain_h,
            Transform::from_scale(plain_w as f32 / own_w, plain_h as f32 / own_h),
        )?,
    };
    let image = if manifest.fit == FitMode::NineSlice {
        let insets = manifest.insets();
        nine_slice(
            &plain,
            [
                (insets.left * plain_w as f32).round() as u32,
                (insets.top * plain_h as f32).round() as u32,
                (insets.right * plain_w as f32).round() as u32,
                (insets.bottom * plain_h as f32).round() as u32,
            ],
            plain_w + extra_w.round().max(0.0) as u32,
            plain_h + extra_h.round().max(0.0) as u32,
        )
    } else {
        plain
    };
    Ok((
        Layer {
            image,
            x: x as i32,
            y: y as i32,
        },
        face,
        upscaled,
    ))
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
    let left = borders[0].min(own_w.saturating_sub(1));
    let right = borders[2].min(own_w - left - 1);
    let top = borders[1].min(own_h.saturating_sub(1));
    let bottom = borders[3].min(own_h - top - 1);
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
