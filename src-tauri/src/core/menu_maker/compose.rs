//! Draws one button from its resolved settings.
//!
//! 1. The template, with its face in the middle of the canvas (or the user's custom art in its
//!    place), in the colors the button's settings give it ([`super::raster::recolor`]), and on it
//!    the template's Menu FX.
//! 2. The symbol, scaled so that what it draws fills the template's symbol box. Symbol sets leave
//!    different margins around their drawings, so fitting the whole file would make symbols of
//!    different sets different sizes. Then the tint.
//! 3. The label.
//! 4. The symbol's Menu FX, on the symbol and the label together: they are one layer over the
//!    template, so a shadow or an outline goes around both.
//!
//! The two Menu FX stacks do not touch each other's part: an overlay on the template leaves the
//! symbol alone ([`super::menu_fx`]).
//!
//! The result is the canvas plus whatever was drawn outside it (a shadow, a glow), and how much
//! that is on each side. The canvas itself never changes: it is the button's size in the game.
//!
//! The preview and the generator both call [`compose`], so they cannot disagree.

use std::collections::BTreeSet;
use std::path::Path;

use image::RgbaImage;
use resvg::tiny_skia::Transform;
use serde::Serialize;

use super::catalog::ButtonMode;
use super::library::{AssetArt, AssetKind, AssetOrigin, AssetRecord, Library};
use super::menu_fx::FxTarget;
use super::raster::{flatten, merged, recolor, resize, tint, turned, visible_bounds, BoxF, Layer};
use super::resolver::{ResolvedButton, SymbolPick};
use super::settings::Flip;
use super::svg::{SvgImage, MAX_RENDER_SIDE, SYMBOL_LIMITS};
use super::symbols::symbol_library;
use super::template::{
    bare_face, catalog_slot, place_template, AlignX, AlignY, DrawnPicture, NotPlaced, SlotUse,
    TemplateManifest, TemplateSlot,
};
use super::text::{draw_label, Fonts, LabelStyle};
use super::Quality;
use crate::core::errors::AppError;
use crate::core::mass_fx::custom_patterns;
use crate::core::mass_fx::memory::DRAWING_BUDGET_BYTES;
use crate::core::mass_fx::pixel_art::{render_sprite, PixelArt};
use crate::core::mass_fx::render::{
    drawing_bytes, style_is_identity, style_padding, Padding, RenderOptions,
};
use crate::core::mass_fx::style::{normalize_options, MassFxOptions, MassFxStyle};

/// Most pixels one styled button or symbol may have. A 4096 x 4096 texture is the largest sheet.
const MAX_STYLED_PIXELS: u64 = 4096 * 4096;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NoteLevel {
    Info,
    Warning,
}

/// What a note is about. The screen can group and word notes by this.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NoteCode {
    /// A picture of the user's is in use whose source they said they are not sure of.
    UnknownSource,
    /// A company's logo was replaced, or a logo symbol is in use.
    Trademark,
    /// The project names a library picture that is gone. The button is kept as it is.
    MissingAsset,
    /// The project names a bundled symbol this version does not have. The button is kept.
    MissingSymbol,
    /// The font asked for is not installed; another was used.
    FontNotInstalled,
    /// No font is installed at all, so a label could not be drawn. The button is kept.
    NoFonts,
    /// A PNG template is smaller than the button and was enlarged.
    TemplateUpscaled,
    /// What a template draws around its face would be larger than any sheet. The button is kept.
    TemplateTooLarge,
    /// The picture a template has for a state or a quality is gone; its own picture was used.
    TemplatePictureMissing,
    /// The chosen symbol set has no symbol for the button's meaning; the preset's set was used.
    SymbolSetFallback,
    /// The Menu FX of a part needs too much memory on this button and was left off.
    StyleTooLarge,
    /// A custom pattern of a Pattern Overlay was removed; that effect was left off.
    PatternMissing,
    /// The template was made for another shape than the button's.
    ShapeMismatch,
    /// The button could not be drawn and is kept as it is.
    NotDrawn,
}

/// Something the user should know about one button.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub code: NoteCode,
    pub level: NoteLevel,
    /// The frame name of the button.
    pub sprite: String,
    pub message: String,
    /// The library id or symbol id the note is about.
    pub subject: Option<String>,
}

/// A symbol that was drawn.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UsedSymbol {
    #[serde(rename_all = "camelCase")]
    Bundled { id: String, from_preset: bool },
    #[serde(rename_all = "camelCase")]
    User { asset: String },
}

/// What a button was made of, for the credits and the provenance file.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Used {
    pub template: Option<String>,
    /// The pictures the template has for a state or a quality that were drawn in place of its
    /// own, by library id.
    pub template_pictures: BTreeSet<String>,
    pub symbol: Option<UsedSymbol>,
    pub art: Option<String>,
    /// The font family of the label.
    pub font: Option<String>,
    pub label: Option<String>,
    /// Whether the colors of the template, or of the custom art, were changed.
    pub template_recolored: bool,
    /// Whether the template's Menu FX drew anything.
    pub menu_fx_template: bool,
    /// Whether the symbol's Menu FX drew anything.
    pub menu_fx_symbol: bool,
}

/// A drawn button.
pub struct Composed {
    /// The canvas, and `padding` more on each side.
    pub image: RgbaImage,
    pub padding: Padding,
    pub used: Used,
    pub notes: Vec<Note>,
}

/// What drawing needs besides the settings.
pub struct ComposeContext<'a> {
    pub library: &'a Library,
    pub fonts: &'a Fonts,
    /// The game files folder, where the custom patterns of the effects are.
    pub game_files_root: &'a Path,
}

struct Notes<'a> {
    sprite: &'a str,
    list: Vec<Note>,
}

impl Notes<'_> {
    fn add(&mut self, code: NoteCode, level: NoteLevel, message: String, subject: Option<&str>) {
        self.list.push(Note {
            code,
            level,
            sprite: self.sprite.to_string(),
            message,
            subject: subject.map(str::to_string),
        });
    }

    fn make(&self, code: NoteCode, message: String, subject: Option<&str>) -> Note {
        Note {
            code,
            level: NoteLevel::Warning,
            sprite: self.sprite.to_string(),
            message,
            subject: subject.map(str::to_string),
        }
    }

    /// Says so when the source of a picture of the user's is not known. Never blocks.
    fn credit(&mut self, record: &AssetRecord) {
        if record.credit.origin == AssetOrigin::Unknown {
            self.add(
                NoteCode::UnknownSource,
                NoteLevel::Warning,
                format!(
                    "The source of \"{}\" is not known. Make sure you are allowed to use it before you share this pack.",
                    record.name
                ),
                Some(&record.id),
            );
        }
    }
}

/// A picture with effects on it.
pub struct Styled {
    pub image: RgbaImage,
    /// How much larger than the picture it is on each side.
    pub padding: Padding,
    /// A custom pattern the style names is gone, and that effect was left off.
    pub pattern_missing: bool,
    /// False when the style draws nothing and the picture is as it was.
    pub changed: bool,
}

/// `image` with the effects of `style` on it, or why they cannot be drawn on it.
pub fn styled(
    image: &RgbaImage,
    style: &MassFxStyle,
    quality: Quality,
    game_files_root: &Path,
) -> Result<Styled, &'static str> {
    let resolved = custom_patterns::resolve(
        &MassFxOptions {
            style: style.clone(),
            ..MassFxOptions::default()
        },
        game_files_root,
    );
    let pattern_missing = !resolved.left_out.is_empty();
    let style = normalize_options(resolved.options)?.style;
    if style_is_identity(&style) || visible_bounds(image).is_none() {
        return Ok(Styled {
            image: image.clone(),
            padding: Padding::default(),
            pattern_missing,
            changed: false,
        });
    }
    let options = RenderOptions {
        pixel_scale: quality.scale(),
        hard_edges: false,
    };
    let (width, height) = image.dimensions();
    if drawing_bytes(&style, options, width, height) > DRAWING_BUDGET_BYTES
        || style_padding(&style, options).grown_pixels(width, height) > MAX_STYLED_PIXELS
    {
        return Err(crate::core::mass_fx::memory::STYLE_TOO_LARGE_MESSAGE);
    }
    let drawn = render_sprite(image, &style, quality.scale(), PixelArt::SMOOTH);
    Ok(Styled {
        image: drawn.image,
        padding: drawn.padding,
        pattern_missing,
        changed: true,
    })
}

/// The layers of one part of a button as one layer with that part's Menu FX on it. The second
/// value says whether the effects drew anything.
fn with_menu_fx(
    context: &ComposeContext,
    button: &ResolvedButton,
    target: FxTarget,
    layers: &[Layer],
    quality: Quality,
    notes: &mut Notes,
) -> (Option<Layer>, bool) {
    let Some(layer) = merged(layers) else {
        return (None, false);
    };
    let (fx, part) = match target {
        FxTarget::Template => (&button.menu_fx_template, "template"),
        FxTarget::Symbol => (&button.menu_fx_symbol, "symbol"),
    };
    let Some(style) = fx.style() else {
        return (Some(layer), false);
    };
    match styled(&layer.image, &style, quality, context.game_files_root) {
        Ok(drawn) => {
            if drawn.pattern_missing {
                notes.add(
                    NoteCode::PatternMissing,
                    NoteLevel::Warning,
                    format!("A custom pattern of the {part}'s Menu FX was removed, so that effect is left off."),
                    None,
                );
            }
            let layer = Layer {
                x: layer.x - drawn.padding.left as i32,
                y: layer.y - drawn.padding.top as i32,
                image: drawn.image,
            };
            (Some(layer), drawn.changed)
        }
        Err(why) => {
            notes.add(
                NoteCode::StyleTooLarge,
                NoteLevel::Warning,
                format!("The {part}'s Menu FX was left off: {why}"),
                None,
            );
            (Some(layer), false)
        }
    }
}

/// Where a picture of `width` x `height` goes in `area`: as large as fits, placed by `align`.
fn fitted(area: BoxF, width: f32, height: f32, align: (AlignX, AlignY)) -> BoxF {
    let scale = (area.w / width).min(area.h / height);
    let (w, h) = (width * scale, height * scale);
    let x = match align.0 {
        AlignX::Left => area.x,
        AlignX::Center => area.x + (area.w - w) / 2.0,
        AlignX::Right => area.x + area.w - w,
    };
    let y = match align.1 {
        AlignY::Top => area.y,
        AlignY::Middle => area.y + (area.h - h) / 2.0,
        AlignY::Bottom => area.y + area.h - h,
    };
    BoxF { x, y, w, h }
}

/// Draws `svg` so that what it draws fills `area`.
fn draw_svg(
    svg: &SvgImage,
    area: BoxF,
    align: (AlignX, AlignY),
) -> Result<Option<Layer>, AppError> {
    let Some(bounds) = svg.drawn_bounds() else {
        return Ok(None);
    };
    if bounds.width <= 0.0 || bounds.height <= 0.0 || area.w < 1.0 || area.h < 1.0 {
        return Ok(None);
    }
    let place = fitted(area, bounds.width, bounds.height, align);
    let scale = place.w / bounds.width;
    let (x, y) = (place.x.floor() as i32 - 1, place.y.floor() as i32 - 1);
    let width = ((place.x + place.w).ceil() as i32 - x + 1) as u32;
    let height = ((place.y + place.h).ceil() as i32 - y + 1) as u32;
    if width > MAX_RENDER_SIDE || height > MAX_RENDER_SIDE {
        return Ok(None);
    }
    let transform = Transform::from_scale(scale, scale).post_translate(
        place.x - x as f32 - bounds.x * scale,
        place.y - y as f32 - bounds.y * scale,
    );
    Ok(Some(Layer {
        image: svg.render(width, height, transform)?,
        x,
        y,
    }))
}

/// Draws the visible part of `image` so that it fills `area`.
fn draw_raster(image: &RgbaImage, area: BoxF, align: (AlignX, AlignY)) -> Option<Layer> {
    let (left, top, width, height) = visible_bounds(image)?;
    if area.w < 1.0 || area.h < 1.0 {
        return None;
    }
    let place = fitted(area, width as f32, height as f32, align);
    let (w, h) = (
        (place.w.round() as u32).max(1),
        (place.h.round() as u32).max(1),
    );
    if w > MAX_RENDER_SIDE || h > MAX_RENDER_SIDE {
        return None;
    }
    let visible = image::imageops::crop_imm(image, left, top, width, height).to_image();
    Some(Layer {
        image: resize(&visible, w, h),
        x: place.x.round() as i32,
        y: place.y.round() as i32,
    })
}

fn draw_art(
    art: &AssetArt,
    area: BoxF,
    align: (AlignX, AlignY),
) -> Result<Option<Layer>, AppError> {
    match art {
        AssetArt::Vector(svg) => draw_svg(svg, area, align),
        AssetArt::Raster(image) => Ok(draw_raster(image, area, align)),
    }
}

/// Draws `button` on a canvas of `canvas` pixels at `quality`.
///
/// `Err` is a note that says why the button cannot be drawn. The caller keeps the button's
/// original art and passes the note on; one button never stops a whole menu.
pub fn compose(
    context: &ComposeContext,
    button: &ResolvedButton,
    canvas: (u32, u32),
    quality: Quality,
) -> Result<Composed, Box<Note>> {
    let name = button.button.name.as_str();
    let mut notes = Notes {
        sprite: name,
        list: Vec::new(),
    };
    if canvas.0 == 0 || canvas.1 == 0 || canvas.0 > MAX_RENDER_SIDE || canvas.1 > MAX_RENDER_SIDE {
        return Err(Box::new(notes.make(
            NoteCode::NotDrawn,
            "The button's size in its sheet is not one the app can draw.".to_string(),
            None,
        )));
    }
    let not_drawn = |notes: &Notes, err: AppError| {
        Box::new(notes.make(
            NoteCode::NotDrawn,
            format!("The button could not be drawn: {err}."),
            None,
        ))
    };
    let missing = |notes: &Notes, what: &str, id: &str| {
        Box::new(notes.make(
            NoteCode::MissingAsset,
            format!("The {what} of this button is no longer in the library, so the button is kept as it is."),
            Some(id),
        ))
    };
    let mode = button.mode();
    let mut used = Used::default();
    // What the template's Menu FX is on, and what the symbol's is on.
    let mut base: Vec<Layer> = Vec::new();
    let mut contents: Vec<Layer> = Vec::new();

    if button.button.brand {
        notes.add(
            NoteCode::Trademark,
            NoteLevel::Warning,
            "This button shows a company's logo in the game. Its replacement is your own responsibility: a logo is a trademark, and its owner decides how it may be shown.".to_string(),
            None,
        );
    }

    if mode == ButtonMode::CustomArt {
        let id = button.art.value.as_deref().unwrap_or_default();
        let asset = context
            .library
            .load(id)
            .map_err(|_| missing(&notes, "custom art", id))?;
        notes.credit(&asset.record);
        let layer = draw_art(
            &asset.art,
            bare_face(canvas),
            (AlignX::Center, AlignY::Middle),
        )
        .map_err(|err| not_drawn(&notes, err))?;
        base.extend(layer);
        used.art = Some(id.to_string());
    } else {
        // The base, and the face the slots are measured on.
        let (face, manifest): (BoxF, Option<TemplateManifest>) = match button.drawn_template() {
            Some(id) => {
                let scale = button.template_scale();
                let (placed, manifest) = place_template(
                    context.library,
                    id,
                    button.variant(),
                    canvas,
                    quality,
                    scale,
                )
                .map_err(|why| match why {
                    NotPlaced::Missing => missing(&notes, "template", id),
                    NotPlaced::TooLarge => Box::new(notes.make(
                        NoteCode::TemplateTooLarge,
                        format!("The template's picture reaches so far past its face that it would be more than {MAX_RENDER_SIDE} pixels wide or high on this button, so the button is kept as it is. Make the face larger, or cut the picture down to the button."),
                        Some(id),
                    )),
                    NotPlaced::Failed(err) => not_drawn(&notes, err),
                })?;
                if let Some(record) = context.library.record(id) {
                    notes.credit(&record);
                }
                match &placed.picture {
                    DrawnPicture::Own => {}
                    DrawnPicture::Other(record) => {
                        if record.id != id {
                            notes.credit(record);
                            used.template_pictures.insert(record.id.clone());
                        }
                    }
                    DrawnPicture::OwnForMissing => notes.add(
                        NoteCode::TemplatePictureMissing,
                        NoteLevel::Warning,
                        "The picture the template has for this state or quality is no longer in the library, so the template's own picture is used.".to_string(),
                        Some(id),
                    ),
                }
                if placed.upscaled {
                    notes.add(
                        NoteCode::TemplateUpscaled,
                        NoteLevel::Info,
                        "The template's picture is smaller than this button and was enlarged. A larger picture, or an SVG, stays sharp.".to_string(),
                        Some(id),
                    );
                }
                if manifest.shape != button.button.shape {
                    notes.add(
                        NoteCode::ShapeMismatch,
                        NoteLevel::Info,
                        "The template was made for another shape than this button's.".to_string(),
                        Some(id),
                    );
                }
                base.extend(placed.layer);
                used.template = Some(id.to_string());
                (placed.face, Some(manifest))
            }
            None => (bare_face(canvas), None),
        };
        let slot = |which: SlotUse| -> TemplateSlot {
            match &manifest {
                Some(manifest) => manifest.slot(which),
                None => catalog_slot(button.button.shape, which),
            }
        };

        let draws_contents = mode != ButtonMode::BaseOnly;
        let label_text = button
            .label_text
            .value
            .as_deref()
            .filter(|text| draws_contents && !text.trim().is_empty());
        let symbol_pick = if draws_contents {
            &button.symbol_pick
        } else {
            &SymbolPick::None
        };

        // The symbol.
        let symbol_slot = slot(if label_text.is_some() {
            SlotUse::SymbolWithLabel
        } else {
            SlotUse::Symbol
        });
        let offset = button.symbol_offset();
        let symbol_area = symbol_slot
            .on_face(face)
            .inset(button.symbol_padding())
            .scaled(button.symbol_scale())
            .moved(offset[0] * face.w, offset[1] * face.h);
        let symbol_align = (symbol_slot.align_x, symbol_slot.align_y);
        // A bundled symbol is one color, so it always takes the tint. A picture of the user's
        // keeps its colors unless a layer asks for a tint.
        let (symbol_layer, tinted) = match symbol_pick {
            SymbolPick::None => (None, false),
            SymbolPick::Missing { id } => {
                return Err(Box::new(notes.make(
                    NoteCode::MissingSymbol,
                    format!("This version of the app has no symbol called {id}, so the button is kept as it is."),
                    Some(id),
                )));
            }
            SymbolPick::Bundled {
                id,
                from_preset,
                set_fallback,
                trademark,
                ..
            } => {
                let library = symbol_library();
                let svg = library
                    .symbol(id)
                    .and_then(|record| library.svg_to_draw(record))
                    .ok_or_else(|| missing(&notes, "symbol", id))?;
                let svg =
                    SvgImage::parse(&svg, SYMBOL_LIMITS).map_err(|err| not_drawn(&notes, err))?;
                if *set_fallback {
                    notes.add(
                        NoteCode::SymbolSetFallback,
                        NoteLevel::Info,
                        format!(
                            "The chosen symbol set has no symbol for this button, so {id} is used."
                        ),
                        Some(id),
                    );
                }
                if *trademark && !button.button.brand {
                    notes.add(
                        NoteCode::Trademark,
                        NoteLevel::Warning,
                        format!("The symbol {id} is a company's logo. A logo is a trademark, and its owner decides how it may be shown."),
                        Some(id),
                    );
                }
                used.symbol = Some(UsedSymbol::Bundled {
                    id: id.clone(),
                    from_preset: *from_preset,
                });
                let layer = draw_svg(&svg, symbol_area, symbol_align)
                    .map_err(|err| not_drawn(&notes, err))?;
                (layer, true)
            }
            SymbolPick::User { asset } => {
                let loaded = context
                    .library
                    .load(asset)
                    .map_err(|_| missing(&notes, "symbol", asset))?;
                if loaded.record.kind == AssetKind::Template {
                    return Err(missing(&notes, "symbol", asset));
                }
                notes.credit(&loaded.record);
                used.symbol = Some(UsedSymbol::User {
                    asset: asset.clone(),
                });
                let layer = draw_art(&loaded.art, symbol_area, symbol_align)
                    .map_err(|err| not_drawn(&notes, err))?;
                (
                    layer,
                    button.tint.source != super::resolver::Source::BuiltIn,
                )
            }
        };
        if let Some(mut layer) = symbol_layer {
            if let Some(color) = button.tint.value.filter(|_| tinted) {
                tint(&mut layer.image, color);
            }
            let flip = button.symbol_flip();
            let (image, dx, dy) = turned(
                &layer.image,
                button.symbol_rotation(),
                matches!(flip, Flip::Horizontal | Flip::Both),
                matches!(flip, Flip::Vertical | Flip::Both),
            );
            layer = Layer {
                image,
                x: layer.x - dx,
                y: layer.y - dy,
            };
            contents.push(layer);
        }

        // The label.
        if let Some(text) = label_text {
            let label_slot = slot(if used.symbol.is_some() {
                SlotUse::Label
            } else {
                SlotUse::LabelOnly
            });
            let area = label_slot.on_face(face).scaled(button.label_scale());
            let style = LabelStyle {
                text,
                family: button.label_font.value.as_deref(),
                weight: button.label_weight(),
                italic: button.label_italic(),
                color: button.label_color(),
                stroke: button.label_stroke.value,
                shadow: button.label_shadow.value,
            };
            let drawn = draw_label(
                context.fonts,
                &style,
                area,
                (label_slot.align_x, label_slot.align_y),
            )
            .map_err(|err| not_drawn(&notes, err))?;
            match drawn {
                Some(label) => {
                    if let Some(asked) = &label.not_installed {
                        notes.add(
                            NoteCode::FontNotInstalled,
                            NoteLevel::Warning,
                            format!("The font {asked} is not installed on this computer, so {} is used.", label.family),
                            None,
                        );
                    }
                    used.font = Some(label.family);
                    used.label = Some(text.to_string());
                    contents.extend(label.layers);
                }
                None if context.fonts.default_family().is_none() => {
                    return Err(Box::new(notes.make(
                        NoteCode::NoFonts,
                        "No font is installed on this computer, so the label cannot be drawn and the button is kept as it is.".to_string(),
                        None,
                    )));
                }
                None => {}
            }
        }
    }

    // The colors of the template come before its Menu FX, so a shadow or an outline keeps the
    // color its effect gives it.
    let base_color = button.base_color();
    if !base_color.is_identity() {
        for layer in &mut base {
            recolor(&mut layer.image, &base_color);
        }
        used.template_recolored = !base.is_empty();
    }

    let (base, fx_on_template) = with_menu_fx(
        context,
        button,
        FxTarget::Template,
        &base,
        quality,
        &mut notes,
    );
    let (contents, fx_on_symbol) = with_menu_fx(
        context,
        button,
        FxTarget::Symbol,
        &contents,
        quality,
        &mut notes,
    );
    used.menu_fx_template = fx_on_template;
    used.menu_fx_symbol = fx_on_symbol;
    let layers: Vec<Layer> = base.into_iter().chain(contents).collect();
    if layers.is_empty() {
        return Err(Box::new(notes.make(
            NoteCode::NotDrawn,
            "Nothing was drawn for this button, so it is kept as it is.".to_string(),
            None,
        )));
    }
    let (image, padding) = flatten(canvas, &layers);

    Ok(Composed {
        image,
        padding,
        used,
        notes: notes.list,
    })
}
