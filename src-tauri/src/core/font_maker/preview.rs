//! What the tool shows of a font while it is edited: a text set in it, or its page.
//!
//! Both are made by what makes the files ([`PreparedFont`]), so the preview is the font that
//! will be generated and not a sketch of it. A text only draws the characters it has.

use std::path::Path;
use std::sync::atomic::AtomicBool;

use image::{imageops, RgbaImage};
use serde::{Deserialize, Serialize};

use super::build::{prepare, PreparedFont};
use super::config::FontEntry;
use super::slots::{advance_only, file_names};
use crate::core::errors::AppError;
use crate::core::image_io::rgba_png_data_url;
use crate::core::mass_fx::style::EffectKind;
use crate::core::menu_maker::Quality;

/// The longest side a picture of a page is sent to the window with. A larger page is shown at
/// half its size; the file is not.
const MAX_SHOWN_SIDE: u32 = 2048;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PreviewView {
    /// The font's sample text.
    Sample,
    /// The font's page.
    Atlas,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRequest {
    pub font: FontEntry,
    pub quality: Quality,
    pub view: PreviewView,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Picture {
    pub data_url: String,
    pub width: u32,
    pub height: u32,
}

/// The page of a font at one quality.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageInfo {
    pub file: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewReport {
    pub slot: String,
    pub quality: Quality,
    pub view: PreviewView,
    pub picture: Picture,
    /// The font that is drawn: the nearest the family has to what was asked for.
    pub family: String,
    pub weight: u16,
    pub italic: bool,
    /// The numbers of the font file at this quality.
    pub size: i32,
    pub line_height: i32,
    pub base: i32,
    /// How many characters the font file has.
    pub characters: usize,
    pub kerning_pairs: usize,
    /// The characters of the slot and the extra ones the font does not have.
    pub missing: Vec<String>,
    /// For the page: its file and its real size.
    pub page: Option<PageInfo>,
    /// Effects that are not drawn because their custom pattern was removed.
    pub left_out: Vec<EffectKind>,
}

fn picture(image: &RgbaImage) -> Result<Picture, AppError> {
    Ok(Picture {
        data_url: rgba_png_data_url(image)?,
        width: image.width(),
        height: image.height(),
    })
}

/// The report of a font that is read, with `picture`.
fn report(
    font: &PreparedFont,
    request: &PreviewRequest,
    picture: Picture,
    page: Option<PageInfo>,
) -> PreviewReport {
    let metrics = font.metrics(request.quality);
    PreviewReport {
        slot: font.entry.slot.clone(),
        quality: request.quality,
        view: request.view,
        picture,
        family: font.face.family.trim().to_string(),
        weight: font.face.weight,
        italic: font.face.italic,
        size: metrics.size,
        line_height: metrics.line_height,
        base: metrics.base,
        characters: font.shapes.glyphs.len() + advance_only(&font.entry.slot).len(),
        kerning_pairs: font.kernings(&metrics).len(),
        missing: font
            .shapes
            .missing
            .iter()
            .map(|character| character.to_string())
            .collect(),
        page,
        left_out: font.left_out.clone(),
    }
}

/// Draws what `request` asks for. `cancel` stops it when a newer request has come.
pub fn preview(
    request: &PreviewRequest,
    game_files_root: &Path,
    cancel: &AtomicBool,
) -> Result<PreviewReport, AppError> {
    let font = prepare(&request.font, game_files_root)?;
    match request.view {
        PreviewView::Sample => {
            let image = font.sample(request.quality, &font.entry.sample_text, cancel)?;
            Ok(report(&font, request, picture(&image)?, None))
        }
        PreviewView::Atlas => {
            let built = font.build(request.quality, cancel)?;
            let (width, height) = built.page.dimensions();
            let shown = if width.max(height) > MAX_SHOWN_SIDE {
                let half = imageops::resize(
                    &built.page,
                    width / 2,
                    height / 2,
                    imageops::FilterType::Triangle,
                );
                picture(&half)?
            } else {
                picture(&built.page)?
            };
            let [_, file] = file_names(&font.entry.slot, request.quality);
            let page = PageInfo {
                file,
                width,
                height,
            };
            Ok(report(&font, request, shown, Some(page)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::build::tests::no_patterns;
    use super::super::face::tests::any_font;
    use super::super::presets::starting_entry;
    use super::*;

    static NOT_CANCELLED: AtomicBool = AtomicBool::new(false);

    #[test]
    fn a_preview_is_the_sample_or_the_page_of_the_font_as_it_will_be_written() {
        let Some(choice) = any_font() else { return };
        let mut font = starting_entry("goldFont", choice);
        font.sample_text = "New Best\n100%".to_string();
        font.extra_characters = "\u{E000}".to_string();
        let ask = |view, quality| PreviewRequest {
            font: font.clone(),
            quality,
            view,
        };
        let sample = preview(
            &ask(PreviewView::Sample, Quality::Hd),
            &no_patterns(),
            &NOT_CANCELLED,
        )
        .expect("sample");
        assert!(sample
            .picture
            .data_url
            .starts_with("data:image/png;base64,"));
        assert!(sample.picture.width > 100 && sample.picture.height >= 2 * 52);
        assert_eq!((sample.size, sample.line_height), (48, 52));
        assert_eq!(sample.missing, ["\u{E000}"], "what the font lacks is said");
        assert_eq!(sample.characters, 96);
        assert!(sample.page.is_none() && sample.left_out.is_empty());

        let atlas = preview(
            &ask(PreviewView::Atlas, Quality::Sd),
            &no_patterns(),
            &NOT_CANCELLED,
        )
        .expect("atlas");
        let page = atlas.page.clone().expect("a page");
        assert_eq!(page.file, "goldFont.png");
        assert_eq!(
            (atlas.picture.width, atlas.picture.height),
            (page.width, page.height)
        );
        assert!(page.width.is_power_of_two() && page.height.is_power_of_two());
        assert_eq!((atlas.size, atlas.characters), (24, 96));
        let json = serde_json::to_value(&atlas).expect("json");
        assert_eq!(json["view"], "atlas");
        assert_eq!(json["quality"], "sd");
        assert!(json["lineHeight"].is_number() && json["kerningPairs"].is_number());

        let cancelled = AtomicBool::new(true);
        let stopped = preview(
            &ask(PreviewView::Atlas, Quality::Sd),
            &no_patterns(),
            &cancelled,
        );
        assert!(matches!(stopped, Err(AppError::Cancelled)));
    }
}
