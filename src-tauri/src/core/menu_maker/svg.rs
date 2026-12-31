//! Reading and drawing SVG files: bundled symbols, a user's symbols and templates, and label text.
//!
//! An SVG can come from anywhere, so one is only read within limits, and it can never reach a
//! file. `usvg` opens a path it finds in an `<image>` link unless it is told not to: here every
//! link is refused, to a file as well as to a picture inside the SVG, and the crate is built
//! without its picture decoders.

use std::collections::HashMap;

use image::RgbaImage;
use resvg::tiny_skia::{Pixmap, Transform};
use resvg::usvg::{self, roxmltree};

use crate::core::errors::AppError;

/// What an SVG may be at most.
#[derive(Debug, Clone, Copy)]
pub struct SvgLimits {
    pub max_bytes: usize,
    /// Elements, counting what every `<use>` copies.
    pub max_elements: u32,
    /// How deep elements may be nested.
    pub max_depth: u32,
}

/// For a symbol: the largest bundled one is under 10 KiB and has a handful of paths.
pub const SYMBOL_LIMITS: SvgLimits = SvgLimits {
    max_bytes: 512 * 1024,
    max_elements: 5_000,
    max_depth: 32,
};

/// For a template, which may be detailed art from a drawing program.
pub const TEMPLATE_LIMITS: SvgLimits = SvgLimits {
    max_bytes: 8 * 1024 * 1024,
    max_elements: 50_000,
    max_depth: 64,
};

/// Longest side, in pixels, anything is drawn at. A UHD sheet is 4096 pixels wide.
pub const MAX_RENDER_SIDE: u32 = 4096;

pub const TOO_LARGE_MESSAGE: &str = "This SVG file is too large.";
pub const TOO_COMPLEX_MESSAGE: &str =
    "This SVG file has too many elements or is nested too deeply.";
pub const ENTITY_MESSAGE: &str = "This SVG file declares XML entities, which are not read.";
pub const NOT_SVG_MESSAGE: &str = "This file is not an SVG picture the app can read.";

fn refuse(message: &str) -> AppError {
    AppError::ParseError(message.to_string())
}

/// An SVG read once, to be drawn at any size.
pub struct SvgImage {
    tree: usvg::Tree,
}

impl SvgImage {
    /// Reads an SVG without fonts: text in it is not drawn.
    pub fn parse(text: &str, limits: SvgLimits) -> Result<Self, AppError> {
        Self::parse_with(text, limits, None)
    }

    /// Reads an SVG whose text is set with `fonts`.
    pub fn parse_with_fonts(
        text: &str,
        limits: SvgLimits,
        fonts: &dyn usvg::FontResolver,
    ) -> Result<Self, AppError> {
        Self::parse_with(text, limits, Some(fonts))
    }

    fn parse_with(
        text: &str,
        limits: SvgLimits,
        fonts: Option<&dyn usvg::FontResolver>,
    ) -> Result<Self, AppError> {
        if text.len() > limits.max_bytes {
            return Err(refuse(TOO_LARGE_MESSAGE));
        }
        // A document type is common (drawing programs write one) and harmless. Entities are
        // not: a few lines of them can expand to gigabytes of text.
        if text.contains("<!ENTITY") {
            return Err(refuse(ENTITY_MESSAGE));
        }
        let xml_options = roxmltree::ParsingOptions {
            allow_dtd: true,
            nodes_limit: limits.max_elements.saturating_mul(4),
            ..roxmltree::ParsingOptions::default()
        };
        let document = roxmltree::Document::parse_with_options(text, xml_options).map_err(
            |err| match err {
                roxmltree::Error::NodesLimitReached => refuse(TOO_COMPLEX_MESSAGE),
                _ => refuse(NOT_SVG_MESSAGE),
            },
        )?;
        check_complexity(&document, limits)?;

        let options = usvg::Options {
            resources_dir: None,
            max_depth: limits.max_depth,
            ..usvg::Options::default()
        };
        let no_images = usvg::ImageHrefResolver {
            resolve_data: Box::new(|_, _, _, _| None),
            resolve_string: Box::new(|_, _, _| None),
        };
        let mut resolvers = usvg::Resolvers {
            image_href: no_images,
            ..usvg::Resolvers::default()
        };
        if let Some(fonts) = fonts {
            resolvers.font = fonts;
        }
        let tree = usvg::Tree::from_xmltree(&document, &options, &resolvers)
            .map_err(|_| refuse(NOT_SVG_MESSAGE))?;
        Ok(Self { tree })
    }

    /// The size the file gives itself.
    pub fn size(&self) -> (f32, f32) {
        let size = self.tree.size();
        (size.width(), size.height())
    }

    /// The box around everything the file draws, strokes and effects included, in its own units.
    /// `None` when it draws nothing.
    ///
    /// Only what is painted counts. Some sets put an invisible square over the whole symbol
    /// (Tabler does), and `usvg`'s own bounding boxes include it.
    pub fn drawn_bounds(&self) -> Option<Bounds> {
        let (left, top, right, bottom) = painted_bounds(self.tree.root())?;
        (right > left && bottom > top).then_some(Bounds {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
        })
    }

    /// Draws the file onto a clear picture of `width` x `height` pixels. `transform` takes the
    /// file's units to pixels.
    pub fn render(
        &self,
        width: u32,
        height: u32,
        transform: Transform,
    ) -> Result<RgbaImage, AppError> {
        if width == 0 || height == 0 || width > MAX_RENDER_SIDE || height > MAX_RENDER_SIDE {
            return Err(AppError::InvalidOperation(
                "a picture is drawn at 1 to 4096 pixels a side",
            ));
        }
        let mut pixmap = Pixmap::new(width, height)
            .ok_or(AppError::InvalidOperation("no memory for the picture"))?;
        resvg::render(&self.tree, transform, &mut pixmap.as_mut());
        Ok(pixmap_to_rgba(&pixmap))
    }

    /// Draws the whole file stretched over `width` x `height` pixels.
    pub fn render_stretched(&self, width: u32, height: u32) -> Result<RgbaImage, AppError> {
        let (own_width, own_height) = self.size();
        self.render(
            width,
            height,
            Transform::from_scale(width as f32 / own_width, height as f32 / own_height),
        )
    }
}

/// A box in an SVG's own units.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// Left, top, right, bottom.
type Edges = (f32, f32, f32, f32);

fn union(a: Option<Edges>, b: Option<Edges>) -> Option<Edges> {
    match (a, b) {
        (Some(a), Some(b)) => Some((a.0.min(b.0), a.1.min(b.1), a.2.max(b.2), a.3.max(b.3))),
        (one, other) => one.or(other),
    }
}

/// The box around what a group paints, in the file's units.
fn painted_bounds(group: &usvg::Group) -> Option<Edges> {
    if group.opacity().get() <= 0.0 {
        return None;
    }
    let layer = || {
        group
            .abs_layer_bounding_box()
            .map(|rect| (rect.left(), rect.top(), rect.right(), rect.bottom()))
    };
    // A filter can draw anywhere in its region, so the region is the answer.
    if !group.filters().is_empty() {
        return layer();
    }
    let mut total = None;
    for node in group.children() {
        let part = match node {
            usvg::Node::Group(inner) => painted_bounds(inner),
            usvg::Node::Path(path) => {
                let painted =
                    path.is_visible() && (path.fill().is_some() || path.stroke().is_some());
                path.abs_stroke_bounding_box()
                    .filter(|_| painted)
                    .map(|rect| (rect.left(), rect.top(), rect.right(), rect.bottom()))
            }
            usvg::Node::Image(image) => {
                let rect = image.abs_bounding_box();
                image
                    .is_visible()
                    .then(|| (rect.left(), rect.top(), rect.right(), rect.bottom()))
            }
            usvg::Node::Text(text) => painted_bounds(text.flattened()),
        };
        total = union(total, part);
    }
    // What is clipped away is not drawn.
    if group.clip_path().is_some() || group.mask().is_some() {
        let (clip, drawn) = (layer()?, total?);
        total = Some((
            drawn.0.max(clip.0),
            drawn.1.max(clip.1),
            drawn.2.min(clip.2),
            drawn.3.min(clip.3),
        ));
    }
    total
}

/// The picture of a pixmap with plain alpha, as the rest of the app keeps pictures.
fn pixmap_to_rgba(pixmap: &Pixmap) -> RgbaImage {
    let mut image = RgbaImage::new(pixmap.width(), pixmap.height());
    for (to, from) in image.pixels_mut().zip(pixmap.pixels()) {
        let color = from.demultiply();
        to.0 = [color.red(), color.green(), color.blue(), color.alpha()];
    }
    image
}

/// Refuses a document that is nested too deeply or that draws too many elements once every
/// `<use>` is replaced by what it points to. Ten lines of `<use>` that each copy the one before
/// twice stand for a thousand elements; thirty stand for a billion.
fn check_complexity(document: &roxmltree::Document, limits: SvgLimits) -> Result<(), AppError> {
    let mut by_id: HashMap<&str, roxmltree::Node> = HashMap::new();
    for node in document.descendants().filter(roxmltree::Node::is_element) {
        if node.ancestors().count() as u32 > limits.max_depth {
            return Err(refuse(TOO_COMPLEX_MESSAGE));
        }
        if let Some(id) = node.attribute("id") {
            by_id.entry(id).or_insert(node);
        }
    }
    let mut known: HashMap<roxmltree::NodeId, u64> = HashMap::new();
    let mut open: Vec<roxmltree::NodeId> = Vec::new();
    let total = expanded_elements(
        document.root_element(),
        &by_id,
        &mut known,
        &mut open,
        u64::from(limits.max_elements),
    );
    match total {
        Some(count) if count <= u64::from(limits.max_elements) => Ok(()),
        _ => Err(refuse(TOO_COMPLEX_MESSAGE)),
    }
}

/// How many elements `node` stands for. `None` once that is over `limit`, or when a `<use>`
/// leads back to itself.
fn expanded_elements<'a>(
    node: roxmltree::Node<'a, 'a>,
    by_id: &HashMap<&'a str, roxmltree::Node<'a, 'a>>,
    known: &mut HashMap<roxmltree::NodeId, u64>,
    open: &mut Vec<roxmltree::NodeId>,
    limit: u64,
) -> Option<u64> {
    if let Some(&count) = known.get(&node.id()) {
        return Some(count);
    }
    if open.contains(&node.id()) {
        return None;
    }
    open.push(node.id());
    let mut count = 1u64;
    for child in node.children().filter(roxmltree::Node::is_element) {
        count = count.checked_add(expanded_elements(child, by_id, known, open, limit)?)?;
        if count > limit {
            return None;
        }
    }
    if node.tag_name().name() == "use" {
        let link = node
            .attributes()
            .find(|attribute| attribute.name() == "href")
            .map(|attribute| attribute.value());
        if let Some(target) = link
            .and_then(|link| link.strip_prefix('#'))
            .and_then(|id| by_id.get(id))
        {
            count = count.checked_add(expanded_elements(*target, by_id, known, open, limit)?)?;
            if count > limit {
                return None;
            }
        }
    }
    open.pop();
    known.insert(node.id(), count);
    Some(count)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    const SQUARE: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">
        <rect x="2" y="3" width="4" height="5" fill="#ff0000"/></svg>"##;

    fn error_of(text: &str, limits: SvgLimits) -> String {
        match SvgImage::parse(text, limits) {
            Ok(_) => panic!("the file was read"),
            Err(err) => err.to_string(),
        }
    }

    #[test]
    fn an_svg_is_drawn_at_the_size_asked_for_with_plain_alpha() {
        let svg = SvgImage::parse(SQUARE, SYMBOL_LIMITS).expect("parse");
        assert_eq!(svg.size(), (10.0, 10.0));
        assert_eq!(
            svg.drawn_bounds(),
            Some(Bounds {
                x: 2.0,
                y: 3.0,
                width: 4.0,
                height: 5.0
            })
        );
        let image = svg.render_stretched(20, 20).expect("render");
        assert_eq!(image.dimensions(), (20, 20));
        assert_eq!(image.get_pixel(5, 7).0, [255, 0, 0, 255]);
        assert_eq!(image.get_pixel(0, 0).0, [0, 0, 0, 0]);
        assert_eq!(image.get_pixel(13, 17).0, [0, 0, 0, 0]);
    }

    #[test]
    fn only_what_is_painted_counts_for_the_bounds() {
        let bounds = |body: &str| {
            let text = format!(
                r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2">{body}</svg>"##
            );
            SvgImage::parse(&text, SYMBOL_LIMITS)
                .expect("parse")
                .drawn_bounds()
                .map(|b| (b.x, b.y, b.width, b.height))
        };
        let line = r#"<path d="M6 12h12"/>"#;
        // The stroke counts: a 12 unit line, 2 units thick, with flat ends.
        assert_eq!(bounds(line), Some((6.0, 11.0, 12.0, 2.0)));
        // An unpainted square over the whole symbol, as Tabler's files have, does not.
        let square = r#"<path stroke="none" fill="none" d="M0 0h24v24H0z"/>"#;
        assert_eq!(bounds(&format!("{square}{line}")), bounds(line));
        // Nor does a hidden shape, or a group that is fully clear.
        let hidden = r##"<rect width="24" height="24" fill="#f00" visibility="hidden"/>"##;
        assert_eq!(bounds(&format!("{hidden}{line}")), bounds(line));
        let clear = r##"<g opacity="0"><rect width="24" height="24" fill="#f00"/></g>"##;
        assert_eq!(bounds(&format!("{clear}{line}")), bounds(line));
        // What a clip path cuts away is not drawn.
        let clipped = r##"<clipPath id="c"><rect x="8" y="0" width="4" height="24"/></clipPath><g clip-path="url(#c)"><path d="M6 12h12"/></g>"##;
        assert_eq!(bounds(clipped), Some((8.0, 11.0, 4.0, 2.0)));
        // Nothing painted at all.
        assert_eq!(bounds(square), None);
        assert_eq!(bounds(""), None);
        // A group's transform is counted.
        let moved = r#"<g transform="translate(2 3) scale(0.5)"><path d="M6 12h12"/></g>"#;
        assert_eq!(bounds(moved), Some((5.0, 8.5, 6.0, 1.0)));
    }

    #[test]
    fn a_half_clear_color_is_not_darkened() {
        let svg = SvgImage::parse(
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">
            <rect width="4" height="4" fill="#ffffff" fill-opacity="0.5"/></svg>"##,
            SYMBOL_LIMITS,
        )
        .expect("parse");
        let pixel = svg
            .render_stretched(4, 4)
            .expect("render")
            .get_pixel(1, 1)
            .0;
        assert!(pixel[3] == 127 || pixel[3] == 128, "{pixel:?}");
        assert!(pixel[0] >= 253, "{pixel:?}");
    }

    #[test]
    fn a_link_to_a_file_or_to_a_picture_inside_the_svg_draws_nothing() {
        let dir = std::env::temp_dir().join(format!("tm2-svg-href-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("dir");
        let secret = dir.join("secret.png");
        image::RgbaImage::from_pixel(4, 4, image::Rgba([0, 255, 0, 255]))
            .save(&secret)
            .expect("png");
        let png_base64 = {
            use base64::prelude::{Engine as _, BASE64_STANDARD};
            BASE64_STANDARD.encode(fs::read(&secret).expect("read"))
        };
        let svg_base64 = {
            use base64::prelude::{Engine as _, BASE64_STANDARD};
            BASE64_STANDARD.encode(SQUARE)
        };
        for href in [
            secret.to_string_lossy().to_string(),
            format!("file://{}", secret.to_string_lossy()),
            "secret.png".to_string(),
            "https://example.invalid/a.png".to_string(),
            format!("data:image/png;base64,{png_base64}"),
            format!("data:image/svg+xml;base64,{svg_base64}"),
        ] {
            let text = format!(
                r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 4 4">
                <image width="4" height="4" href="{href}" xlink:href="{href}"/></svg>"#
            );
            let svg = SvgImage::parse(&text, SYMBOL_LIMITS).expect("parse");
            let image = svg.render_stretched(4, 4).expect("render");
            assert!(
                image.pixels().all(|pixel| pixel.0 == [0, 0, 0, 0]),
                "something was drawn for {href}"
            );
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn files_over_a_limit_are_refused() {
        let small = SvgLimits {
            max_bytes: 200,
            max_elements: 8,
            max_depth: 4,
        };
        assert!(SvgImage::parse(SQUARE, small).is_ok());

        let long = format!("{SQUARE}<!-- {} -->", "x".repeat(200));
        assert_eq!(
            error_of(&long, small),
            format!("parse error: {TOO_LARGE_MESSAGE}")
        );

        let roomy = SvgLimits {
            max_bytes: 100_000,
            ..small
        };
        let many = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">{}</svg>"#,
            "<rect width='1' height='1'/>".repeat(8)
        );
        assert_eq!(
            error_of(&many, roomy),
            format!("parse error: {TOO_COMPLEX_MESSAGE}")
        );

        let deep = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">{}<rect width='1' height='1'/>{}</svg>"#,
            "<g>".repeat(5),
            "</g>".repeat(5)
        );
        assert_eq!(
            error_of(&deep, roomy),
            format!("parse error: {TOO_COMPLEX_MESSAGE}")
        );
    }

    #[test]
    fn a_use_bomb_and_a_use_loop_are_refused_before_they_are_expanded() {
        // Each group draws the one before it twice: 2^24 rectangles from 26 lines.
        let mut bomb = String::from(
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><defs><rect id="a0" width="1" height="1"/>"#,
        );
        for level in 1..=24 {
            bomb.push_str(&format!(
                r##"<g id="a{level}"><use href="#a{}"/><use href="#a{}"/></g>"##,
                level - 1,
                level - 1
            ));
        }
        bomb.push_str(r##"</defs><use href="#a24"/></svg>"##);
        assert_eq!(
            error_of(&bomb, TEMPLATE_LIMITS),
            format!("parse error: {TOO_COMPLEX_MESSAGE}")
        );

        let looped = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">
            <g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g></svg>"##;
        assert_eq!(
            error_of(looped, TEMPLATE_LIMITS),
            format!("parse error: {TOO_COMPLEX_MESSAGE}")
        );
    }

    #[test]
    fn entities_are_refused_and_a_plain_document_type_is_read() {
        let bomb = r#"<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]>
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><text>&b;</text></svg>"#;
        assert_eq!(
            error_of(bomb, SYMBOL_LIMITS),
            format!("parse error: {ENTITY_MESSAGE}")
        );

        let with_doctype = format!(
            r#"<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">{SQUARE}"#
        );
        assert!(SvgImage::parse(&with_doctype, SYMBOL_LIMITS).is_ok());
    }

    #[test]
    fn what_is_not_an_svg_is_refused_and_sizes_out_of_range_are_not_drawn() {
        for text in ["", "not xml", "<html></html>", "<svg"] {
            assert_eq!(
                error_of(text, SYMBOL_LIMITS),
                format!("parse error: {NOT_SVG_MESSAGE}"),
                "{text:?}"
            );
        }
        let svg = SvgImage::parse(SQUARE, SYMBOL_LIMITS).expect("parse");
        assert!(svg.render_stretched(0, 4).is_err());
        assert!(svg.render_stretched(MAX_RENDER_SIDE + 1, 4).is_err());
    }
}
