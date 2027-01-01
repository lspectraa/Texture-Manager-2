//! Benchmark cases for Mass FX, its preview and Icon FX.
//!
//! The styles are written as the JSON the UI sends, so a case goes through the same
//! normalization as a real request. Every case digests the decoded pixels of what it produced.

use serde_json::{json, Value as Json};

use super::*;
use crate::core::icon_editor::{
    icon_editor_save_plist, IconEditorFrameTextureUpdate, IconEditorPoint, IconEditorSize,
};
use crate::core::mass_fx::icon::{draw_icon_fx, render_icon_fx, IconFxResult, IconFxSprite};
use crate::core::mass_fx::preview::{mass_fx_preview, mass_fx_preview_of, MassFxPreview};
use crate::core::mass_fx::style::{normalize_options, MassFxOptions};

/// Steps of one slider drag: every step asks for a picture with another value.
pub(super) const DRAG_STEPS: u32 = 12;
/// The value a run uses where a drag case moves a slider.
const RUN_STEP: u32 = 2;

pub(super) const PRIMARY_ONLY: [bool; 4] = [true, false, false, false];
pub(super) const ALL_TYPES: [bool; 4] = [true; 4];

fn sprite_types([primary, secondary, extra, glow]: [bool; 4]) -> Json {
    json!({ "primary": primary, "secondary": secondary, "extra": extra, "glow": glow })
}

/// The effect rows of a named style. `step` moves the one value the drag cases change.
fn effects(style: &str, step: u32) -> Json {
    let gradient = json!({
        "colorStops": [
            { "location": 0, "midpoint": 50, "color": [255, 196, 0] },
            { "location": 55, "midpoint": 40, "color": [255, 64, 96] },
            { "location": 100, "midpoint": 50, "color": [64, 32, 160] },
        ],
        "opacityStops": [
            { "location": 0, "midpoint": 50, "opacity": 100 },
            { "location": 100, "midpoint": 50, "opacity": 100 },
        ],
        "smoothness": 100,
    });
    match style {
        "stroke" => json!([
            { "type": "stroke", "size": 1 + step, "color": [255, 255, 255] },
        ]),
        "shadow" => json!([
            { "type": "dropShadow", "distance": 2 + step, "size": 7, "opacity": 60 },
        ]),
        "glow" => json!([
            { "type": "outerGlow", "size": 4 + 2 * step, "opacity": 75, "color": [80, 200, 255] },
        ]),
        "bevel" => json!([
            { "type": "bevelEmboss", "size": 3 + step, "soften": 2 },
        ]),
        // What a pack author is likely to stack: an outline, a shadow, a glow, a tint and a bevel.
        "typical" => json!([
            { "type": "stroke", "size": 3, "color": [255, 255, 255] },
            { "type": "dropShadow", "distance": 4 + step, "size": 8, "opacity": 60 },
            { "type": "outerGlow", "size": 10, "opacity": 60, "color": [80, 200, 255] },
            { "type": "gradientOverlay", "blendMode": "overlay", "opacity": 60,
              "fill": { "gradient": gradient } },
            { "type": "bevelEmboss", "size": 5 },
        ]),
        // Every kind of effect at once, with the options that take the slower paths.
        "everything" => json!([
            { "type": "bevelEmboss", "style": "emboss", "technique": "chiselSoft", "size": 6,
              "soften": 3, "glossContour": { "preset": "ring" }, "contourEnabled": true,
              "contour": { "preset": "halfRound" }, "textureEnabled": true,
              "texture": { "pattern": "weave", "scale": 150 }, "textureDepth": 60 },
            { "type": "stroke", "size": 1 + step, "position": "center", "fillType": "gradient",
              "opacity": 90, "gradient": { "gradient": gradient, "style": "shapeBurst" } },
            { "type": "stroke", "size": 2, "position": "inside", "color": [20, 20, 20],
              "blendMode": "multiply", "opacity": 70 },
            { "type": "innerShadow", "distance": 4, "spread": 10, "size": 6, "noise": 12 },
            { "type": "innerGlow", "fill": "gradient", "technique": "precise", "size": 9,
              "jitter": 20, "contour": { "preset": "coveDeep" }, "antiAliased": true },
            { "type": "satin" },
            { "type": "colorOverlay", "blendMode": "softLight", "opacity": 50,
              "color": [0, 160, 255] },
            { "type": "gradientOverlay", "blendMode": "hardLight", "opacity": 45,
              "fill": { "gradient": gradient, "style": "radial", "method": "smooth",
                        "dither": true, "scale": 120 } },
            { "type": "patternOverlay", "blendMode": "overlay", "opacity": 40,
              "fill": { "pattern": "dots", "angle": 30, "scale": 180 } },
            { "type": "outerGlow", "size": 14, "spread": 20, "opacity": 70, "noise": 8,
              "color": [255, 120, 220] },
            { "type": "dropShadow", "distance": 9, "spread": 15, "size": 12, "opacity": 55,
              "contour": { "preset": "gaussian" }, "useGlobalLight": false, "angle": 135 },
            { "type": "dropShadow", "distance": 3, "size": 3, "opacity": 80,
              "layerKnocksOut": false, "blendMode": "normal", "color": [40, 0, 80] },
        ]),
        // One shadow that falls far away: the frame grows to many times the icon.
        "far_shadow" => json!([
            { "type": "dropShadow", "distance": 300 + 20 * step, "spread": 20, "size": 60,
              "opacity": 70 },
        ]),
        other => panic!("unknown bench style {other}"),
    }
}

fn options_from(value: Json) -> MassFxOptions {
    let parsed: MassFxOptions = serde_json::from_value(value).expect("bench options");
    normalize_options(parsed).expect("valid bench options")
}

pub(super) fn options(style: &str, types: [bool; 4], step: u32) -> MassFxOptions {
    options_from(json!({
        "style": { "effects": effects(style, step) },
        "spriteTypes": sprite_types(types),
    }))
}

pub(super) fn run_options(style: &str, types: [bool; 4]) -> MassFxOptions {
    options(style, types, RUN_STEP)
}

/// Styles that between them reach every option of the Layer Style dialog. Only the digest of what
/// they draw matters: it shows that a faster renderer still draws every one of them the same.
pub(super) fn sweep_options() -> Vec<MassFxOptions> {
    const BLEND_MODES: [&str; 27] = [
        "normal",
        "dissolve",
        "darken",
        "multiply",
        "colorBurn",
        "linearBurn",
        "darkerColor",
        "lighten",
        "screen",
        "colorDodge",
        "linearDodge",
        "lighterColor",
        "overlay",
        "softLight",
        "hardLight",
        "vividLight",
        "linearLight",
        "pinLight",
        "hardMix",
        "difference",
        "exclusion",
        "subtract",
        "divide",
        "hue",
        "saturation",
        "color",
        "luminosity",
    ];
    const CONTOURS: [&str; 11] = [
        "cone",
        "coneInverted",
        "coveDeep",
        "coveShallow",
        "gaussian",
        "halfRound",
        "ring",
        "ringDouble",
        "rollingSlopeDescending",
        "roundedSteps",
        "sawtooth1",
    ];
    const PATTERNS: [&str; 9] = [
        "checker",
        "dots",
        "diagonalStripes",
        "horizontalLines",
        "verticalLines",
        "grid",
        "bricks",
        "weave",
        "noise",
    ];
    const GRADIENT_STYLES: [&str; 6] = [
        "linear",
        "radial",
        "angle",
        "reflected",
        "diamond",
        "shapeBurst",
    ];
    const GRADIENT_METHODS: [&str; 5] = ["perceptual", "linear", "classic", "smooth", "stripes"];
    const BEVEL_STYLES: [&str; 5] = [
        "outerBevel",
        "innerBevel",
        "emboss",
        "pillowEmboss",
        "strokeEmboss",
    ];
    const BEVEL_TECHNIQUES: [&str; 3] = ["smooth", "chiselHard", "chiselSoft"];
    const STROKE_POSITIONS: [&str; 3] = ["outside", "inside", "center"];

    let fading = json!({
        "colorStops": [
            { "location": 0, "midpoint": 50, "color": [255, 220, 40] },
            { "location": 40, "midpoint": 70, "color": [40, 200, 120] },
            { "location": 100, "midpoint": 30, "color": [200, 40, 220] },
        ],
        "opacityStops": [
            { "location": 0, "midpoint": 50, "opacity": 100 },
            { "location": 60, "midpoint": 35, "opacity": 70 },
            { "location": 100, "midpoint": 50, "opacity": 0 },
        ],
        "smoothness": 80,
    });
    let mut styles: Vec<Json> = Vec::new();
    let mut push = |effects: Json| styles.push(json!({ "style": { "effects": effects } }));

    for (index, mode) in BLEND_MODES.iter().enumerate() {
        // Each mode on an overlay, a stroke that lies across the edge, a shadow and a glow.
        push(json!([
            { "type": "colorOverlay", "blendMode": mode, "opacity": 40 + index as u32 * 2,
              "color": [30 + index as u32 * 8, 200 - index as u32 * 5, 120] },
            { "type": "stroke", "size": 4, "position": "center", "blendMode": mode,
              "opacity": 70, "color": [240, 200, 60], "overprint": index % 2 == 0 },
            { "type": "dropShadow", "blendMode": mode, "distance": 5, "size": 5,
              "opacity": 80, "color": [20, 40, 200], "layerKnocksOut": index % 3 != 0 },
            { "type": "innerGlow", "blendMode": mode, "size": 6, "opacity": 60,
              "color": [255, 255, 200] },
        ]));
    }
    for (index, contour) in CONTOURS.iter().enumerate() {
        let anti_aliased = index % 2 == 0;
        push(json!([
            { "type": "outerGlow", "size": 12, "opacity": 90, "spread": index as u32 * 5,
              "contour": { "preset": contour }, "antiAliased": anti_aliased,
              "range": 30 + index as u32 * 6, "noise": index as u32 * 3 },
            { "type": "innerShadow", "size": 8, "distance": 4, "opacity": 80,
              "contour": { "preset": contour }, "antiAliased": !anti_aliased },
            { "type": "satin", "contour": { "preset": contour }, "invert": index % 2 == 1,
              "distance": 6, "size": 7, "angle": 19 + index as i32 * 23 },
            { "type": "bevelEmboss", "glossContour": { "preset": contour },
              "glossAntiAliased": anti_aliased, "contourEnabled": true,
              "contour": { "preset": contour }, "contourAntiAliased": !anti_aliased,
              "contourRange": 20 + index as u32 * 7, "size": 6 },
        ]));
    }
    for (index, pattern) in PATTERNS.iter().enumerate() {
        push(json!([
            { "type": "patternOverlay", "opacity": 70,
              "fill": { "pattern": pattern, "angle": index as i32 * 17 - 60,
                        "scale": 50 + index as u32 * 35, "linkWithLayer": index % 2 == 0,
                        "offsetX": index as i32 * 3, "offsetY": -(index as i32) } },
            { "type": "stroke", "size": 5, "fillType": "pattern",
              "pattern": { "pattern": pattern } },
            { "type": "bevelEmboss", "style": "outerBevel", "size": 5, "textureEnabled": true,
              "texture": { "pattern": pattern, "scale": 100 + index as u32 * 20 },
              "textureDepth": 150 - index as i32 * 40, "textureInvert": index % 2 == 1 },
        ]));
    }
    for (index, style) in GRADIENT_STYLES.iter().enumerate() {
        for (at, method) in GRADIENT_METHODS.iter().enumerate() {
            let turn = (index * 5 + at) as i32;
            push(json!([
                { "type": "gradientOverlay", "opacity": 85,
                  "fill": { "gradient": fading, "style": style, "method": method,
                            "reverse": turn % 2 == 0, "dither": turn % 3 == 0,
                            "alignWithLayer": turn % 4 != 0, "angle": turn * 13 - 180,
                            "scale": 60 + turn as u32 * 3, "offsetX": turn - 10,
                            "offsetY": 8 - turn } },
                { "type": "stroke", "size": 6, "position": STROKE_POSITIONS[turn as usize % 3],
                  "fillType": "gradient", "opacity": 90,
                  "gradient": { "gradient": fading, "style": style, "method": method,
                                "dither": turn % 2 == 1, "reverse": turn % 3 == 1 } },
                { "type": "outerGlow", "fill": "gradient", "gradient": fading,
                  "gradientMethod": method, "size": 9, "opacity": 80, "jitter": turn as u32 * 3,
                  "technique": if turn % 2 == 0 { "softer" } else { "precise" } },
                { "type": "innerGlow", "fill": "gradient", "gradient": fading,
                  "gradientMethod": method, "size": 7, "opacity": 70,
                  "source": if turn % 2 == 0 { "center" } else { "edge" },
                  "technique": if turn % 3 == 0 { "precise" } else { "softer" },
                  "spread": turn as u32 * 2 },
            ]));
        }
    }
    for (index, style) in BEVEL_STYLES.iter().enumerate() {
        for (at, technique) in BEVEL_TECHNIQUES.iter().enumerate() {
            let turn = (index * 3 + at) as i32;
            push(json!([
                { "type": "bevelEmboss", "style": style, "technique": technique,
                  "depth": 60 + turn as u32 * 40, "size": 2 + turn as u32,
                  "soften": turn as u32 % 5, "direction": if turn % 2 == 0 { "up" } else { "down" },
                  "useGlobalLight": turn % 3 != 0, "angle": turn * 25 - 170,
                  "altitude": 10 + turn as u32 * 5, "highlightMode": "screen",
                  "shadowMode": "multiply", "highlightOpacity": 75, "shadowOpacity": 75 },
                { "type": "stroke", "size": 3 + turn as u32 % 4,
                  "position": STROKE_POSITIONS[turn as usize % 3], "color": [90, 90, 255],
                  "opacity": 60 + turn as u32 * 2 },
            ]));
        }
    }
    // Several rows of one kind, and shadows that are not knocked out.
    push(json!([
        { "type": "stroke", "size": 2, "color": [255, 255, 255] },
        { "type": "stroke", "size": 5, "color": [0, 0, 0] },
        { "type": "stroke", "size": 8, "color": [255, 0, 80], "opacity": 50 },
        { "type": "dropShadow", "distance": 12, "size": 0, "opacity": 100, "angle": 45,
          "useGlobalLight": false, "color": [0, 120, 255] },
        { "type": "dropShadow", "distance": 20, "size": 16, "spread": 40, "opacity": 60 },
        { "type": "innerShadow", "distance": 0, "size": 0, "spread": 100, "opacity": 100 },
        { "type": "innerShadow", "distance": 7, "size": 3, "color": [255, 255, 255],
          "blendMode": "screen" },
        { "type": "colorOverlay", "opacity": 30 },
        { "type": "colorOverlay", "opacity": 30, "color": [0, 0, 255], "blendMode": "hue" },
        { "type": "gradientOverlay", "opacity": 30 },
        { "type": "gradientOverlay", "opacity": 30, "blendMode": "color",
          "fill": { "gradient": fading, "style": "angle" } },
    ]));
    // An effect that is switched off, and sizes at the ends of their ranges.
    push(json!([
        { "type": "stroke", "size": 1 },
        { "type": "outerGlow", "enabled": false, "size": 40 },
        { "type": "dropShadow", "distance": 0, "size": 1, "spread": 100, "opacity": 100 },
        { "type": "innerGlow", "size": 0, "opacity": 100 },
        { "type": "bevelEmboss", "size": 0, "soften": 16 },
    ]));
    push(json!([
        { "type": "stroke", "size": 30, "position": "center", "opacity": 80 },
        { "type": "outerGlow", "size": 60, "spread": 50, "range": 1 },
        { "type": "dropShadow", "distance": 80, "size": 40, "angle": -120,
          "useGlobalLight": false },
        { "type": "bevelEmboss", "size": 40, "depth": 1000 },
    ]));

    let mut options: Vec<Json> = styles;
    let typical = || json!({ "effects": effects("typical", RUN_STEP) });
    let with = |extra: Json| {
        let mut value = json!({ "style": typical() });
        for (key, entry) in extra.as_object().expect("object") {
            value[key] = entry.clone();
        }
        value
    };
    // The options around the style.
    for mode in ["auto", "on", "off"] {
        options.push(with(
            json!({ "pixelArt": mode, "spriteTypes": sprite_types(ALL_TYPES) }),
        ));
    }
    options.push(with(json!({ "scaleWithQuality": false })));
    options.push(with(
        json!({ "spriteTypes": sprite_types([false, true, false, true]) }),
    ));
    options.push(with(
        json!({ "spriteTypes": sprite_types([false, false, true, false]) }),
    ));
    // Blending Options.
    for (index, mode) in ["normal", "multiply", "dissolve", "difference", "luminosity"]
        .iter()
        .enumerate()
    {
        let mut style = typical();
        style["blending"] = json!({
            "blendMode": mode,
            "opacity": 100 - index as u32 * 15,
            "fillOpacity": 40 + index as u32 * 15,
            "channels": { "r": index != 1, "g": index != 2, "b": index != 3 },
            "blendInteriorEffectsAsGroup": index % 2 == 0,
            "transparencyShapesLayer": index != 4,
        });
        style["globalLight"] = json!({ "angle": index as i32 * 70 - 140, "altitude": index * 20 });
        options.push(json!({ "style": style, "spriteTypes": sprite_types(ALL_TYPES) }));
    }
    options.into_iter().map(options_from).collect()
}

// ---------------------------------------------------------------------------------------------
// Icon FX

/// The sprites of one icon as the Icon Editor holds and sends them.
pub(super) fn icon_sprites(plist: &Path) -> Result<Vec<IconFxSprite>, AppError> {
    Ok(icon_editor_extract_frames(plist)?
        .into_iter()
        .map(|frame| IconFxSprite {
            name: frame.name,
            png_data_url: frame.png_data_url,
        })
        .collect())
}

pub(super) fn sheet_stem(plist: &Path) -> String {
    plist
        .file_stem()
        .expect("plist stem")
        .to_string_lossy()
        .into_owned()
}

/// The backend work of one Icon FX picture: what the editor asks for after a change of the style.
pub(super) fn icon_fx_step(
    sprites: &[IconFxSprite],
    options: &MassFxOptions,
) -> Result<IconFxResult, AppError> {
    render_icon_fx(sprites, options)
}

/// Bytes of the request the editor sends for one picture, and of the answer.
pub(super) fn icon_fx_ipc_bytes(
    sprites: &[IconFxSprite],
    options: &MassFxOptions,
    result: &IconFxResult,
) -> (usize, usize) {
    let sprites: Vec<Json> = sprites
        .iter()
        .map(|sprite| json!({ "name": sprite.name, "pngDataUrl": sprite.png_data_url }))
        .collect();
    let request = json!({ "sprites": sprites, "options": options });
    (to_json(&request).len(), to_json(result).len())
}

pub(super) fn digest_icon_fx(hasher: &mut Sha256, result: &IconFxResult) {
    hasher.update(format!("{}|{}", result.pixel_art, result.block).as_bytes());
    for sprite in &result.sprites {
        hasher.update(
            format!(
                "{}|{}x{}|{},{}",
                sprite.name,
                sprite.size.width,
                sprite.size.height,
                sprite.offset_shift.x,
                sprite.offset_shift.y
            )
            .as_bytes(),
        );
        hasher.update(digest_data_urls([sprite.png_data_url.as_str()]).as_bytes());
    }
}

pub(super) fn digest_preview(hasher: &mut Sha256, preview: &MassFxPreview) {
    for icon in &preview.icons {
        hasher.update(
            format!(
                "{}|{}|{}x{}|{}|{}|{}",
                icon.sheet,
                icon.frame,
                icon.width,
                icon.height,
                icon.pixel_art,
                icon.block,
                icon.quality
            )
            .as_bytes(),
        );
        // A preview that was asked to leave the pictures without the style out has none to read.
        let pictures = [icon.before.as_str(), icon.after.as_str()];
        hasher.update(
            digest_data_urls(pictures.into_iter().filter(|url| !url.is_empty())).as_bytes(),
        );
    }
}

/// One drag of a slider in the Icon FX tab: a picture per step, each timed on its own.
pub(super) fn icon_fx_drag(
    rec: &mut Recorder,
    sprites: &[IconFxSprite],
    style: &str,
    types: [bool; 4],
) -> Sha256 {
    let mut hasher = Sha256::new();
    // The picture that is up when the drag starts.
    let first = options(style, types, DRAG_STEPS);
    icon_fx_step(sprites, &first).expect("icon fx");
    for step in 0..DRAG_STEPS {
        let wanted = options(style, types, step);
        let result = rec.time(|| icon_fx_step(sprites, &wanted).expect("icon fx"));
        let (request, response) = icon_fx_ipc_bytes(sprites, &wanted, &result);
        rec.note("ipcRequestKb", request as f64 / 1024.0);
        rec.note("ipcResponseKb", response as f64 / 1024.0);
        digest_icon_fx(&mut hasher, &result);
    }
    hasher
}

/// One drag of a slider in the Icon FX tab as the editor asks since tm2-022: the sprites went
/// with the picture that is up when the drag starts, and every step sends only their token.
/// The pictures are those of [`icon_fx_drag`], so the two have the same digest.
pub(super) fn icon_fx_drag_by_token(
    ctx: &Context,
    rec: &mut Recorder,
    sprites: &[IconFxSprite],
    style: &str,
    types: [bool; 4],
) -> Sha256 {
    let root = &ctx.layout.root;
    let mut hasher = Sha256::new();
    let first = options(style, types, DRAG_STEPS);
    let token = draw_icon_fx(Some(sprites), None, &first, root)
        .expect("icon fx")
        .token;
    for step in 0..DRAG_STEPS {
        let wanted = options(style, types, step);
        let answer = rec.time(|| draw_icon_fx(None, Some(&token), &wanted, root).expect("icon fx"));
        let request = json!({ "token": token, "options": wanted });
        rec.note("ipcRequestKb", to_json(&request).len() as f64 / 1024.0);
        rec.note("ipcResponseKb", to_json(&answer).len() as f64 / 1024.0);
        digest_icon_fx(
            &mut hasher,
            &answer.result.expect("the engine holds the sprites"),
        );
    }
    hasher
}

/// One drag of a slider in the Mass FX tool with the preview already up.
pub(super) fn preview_drag(
    ctx: &Context,
    rec: &mut Recorder,
    input: &Path,
    style: &str,
    types: [bool; 4],
) -> Result<Sha256, AppError> {
    preview_drag_of(ctx, rec, input, style, types, true)
}

/// [`preview_drag`], with the pictures without the style only when `with_before` is set. Since
/// tm2-022 the tool asks for them only in the views that show them; its first view does not.
pub(super) fn preview_drag_of(
    ctx: &Context,
    rec: &mut Recorder,
    input: &Path,
    style: &str,
    types: [bool; 4],
    with_before: bool,
) -> Result<Sha256, AppError> {
    let mut hasher = Sha256::new();
    let ask = |wanted: &MassFxOptions| {
        if with_before {
            mass_fx_preview(input, wanted, false, &ctx.layout)
        } else {
            mass_fx_preview_of(input, wanted, false, &ctx.layout, false)
        }
    };
    ask(&options(style, types, DRAG_STEPS))?;
    for step in 0..DRAG_STEPS {
        let wanted = options(style, types, step);
        let preview = rec.time(|| ask(&wanted))?;
        rec.note("ipcResponseKb", to_json(&preview).len() as f64 / 1024.0);
        rec.note("icons", preview.icons.len() as f64);
        digest_preview(&mut hasher, &preview);
    }
    Ok(hasher)
}

/// Every style of [`sweep_options`] on the given icons.
pub(super) fn sweep(rec: &mut Recorder, icons: &[(String, Vec<IconFxSprite>)]) -> Sha256 {
    let styles = sweep_options();
    let mut hasher = Sha256::new();
    rec.note("styles", styles.len() as f64);
    rec.time(|| {
        for (_, sprites) in icons {
            for wanted in &styles {
                match icon_fx_step(sprites, wanted) {
                    Ok(result) => digest_icon_fx(&mut hasher, &result),
                    Err(err) => hasher.update(format!("error: {err}").as_bytes()),
                }
            }
        }
    });
    hasher
}

/// A blocky icon on a grid of `block` pixels with hard edges, which Auto reads as pixel art.
fn pixel_art_sprites(stem: &str, cells: u32, block: u32) -> Vec<IconFxSprite> {
    let paint = |seed: u32, inset: u32| {
        let side = cells * block;
        let mut image = image::RgbaImage::new(side + 6, side + 4);
        for cy in inset..cells - inset {
            for cx in inset..cells - inset {
                let hash = (cx * 73 + cy * 151 + seed * 29) % 11;
                // A ragged outline and a few holes, all on the grid.
                if hash == 0 || ((cx == inset || cy == inset) && hash < 4) {
                    continue;
                }
                let color = image::Rgba([
                    (40 + hash * 19 + seed * 40) as u8,
                    (220 - hash * 13) as u8,
                    (90 + seed * 50) as u8,
                    255,
                ]);
                for dy in 0..block {
                    for dx in 0..block {
                        image.put_pixel(3 + cx * block + dx, 2 + cy * block + dy, color);
                    }
                }
            }
        }
        image
    };
    [
        ("_001.png", 0, 0),
        ("_2_001.png", 1, 2),
        ("_glow_001.png", 2, 0),
    ]
    .into_iter()
    .map(|(suffix, seed, inset)| {
        let mut png = Vec::new();
        paint(seed, inset)
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .expect("fixture png");
        IconFxSprite {
            name: format!("{stem}{suffix}"),
            png_data_url: format!("data:image/png;base64,{}", BASE64_STANDARD.encode(&png)),
        }
    })
    .collect()
}

fn fixture_icon(ctx: &Context, name: &str) -> (String, Vec<IconFxSprite>) {
    let plist = ctx.fixtures.resources().join("icons").join(name);
    (
        sheet_stem(&plist),
        icon_sprites(&plist).expect("fixture icon"),
    )
}

fn run_case(ctx: &Context, rec: &mut Recorder, style: &str, types: [bool; 4]) {
    time_tool(ctx, rec, &ctx.fixtures.icon_pack(), || {
        OperationOptions::MassFx(run_options(style, types))
    });
}

fn preview_drag_case(ctx: &Context, rec: &mut Recorder, style: &str, types: [bool; 4]) {
    let input = ctx.fixtures.icon_pack();
    let hasher = preview_drag(ctx, rec, &input, style, types).expect("preview");
    rec.digest = hex(hasher);
}

fn preview_drag_shown_case(ctx: &Context, rec: &mut Recorder, style: &str, types: [bool; 4]) {
    let input = ctx.fixtures.icon_pack();
    let hasher = preview_drag_of(ctx, rec, &input, style, types, false).expect("preview");
    rec.digest = hex(hasher);
}

fn icon_fx_drag_case(ctx: &Context, rec: &mut Recorder, style: &str, types: [bool; 4]) {
    let (_, sprites) = fixture_icon(ctx, "player_01-uhd.plist");
    let hasher = icon_fx_drag(rec, &sprites, style, types);
    rec.digest = hex(hasher);
}

fn icon_fx_token_case(ctx: &Context, rec: &mut Recorder, style: &str, types: [bool; 4]) {
    let (_, sprites) = fixture_icon(ctx, "player_01-uhd.plist");
    let hasher = icon_fx_drag_by_token(ctx, rec, &sprites, style, types);
    rec.digest = hex(hasher);
}

/// The frames of `result` as the editor saves them over the frames of `info`.
fn icon_fx_updates(
    info: &crate::core::icon_editor::IconEditorSheetInfo,
    result: &IconFxResult,
) -> Vec<IconEditorFrameTextureUpdate> {
    result
        .sprites
        .iter()
        .map(|sprite| {
            let base = info
                .frames
                .iter()
                .find(|frame| frame.name == sprite.name)
                .expect("frame of the sprite");
            let size = || IconEditorSize {
                width: sprite.size.width,
                height: sprite.size.height,
            };
            IconEditorFrameTextureUpdate {
                name: sprite.name.clone(),
                png_data_url: sprite.png_data_url.clone(),
                sprite_size: size(),
                sprite_source_size: size(),
                sprite_offset: IconEditorPoint {
                    x: base.sprite_offset.x + sprite.offset_shift.x,
                    y: base.sprite_offset.y + sprite.offset_shift.y,
                },
                texture_rotated: base.texture_rotated,
                is_new_frame: false,
            }
        })
        .collect()
}

/// Apply and save in the Icon FX tab. `drawn_by_preview` is how the editor does it since tm2-022
/// while its preview is on: the picture the preview drew is the one that is applied, so only the
/// save is left. Without it the effects are drawn again for Apply, as they always were before.
fn icon_fx_apply_case(ctx: &Context, rec: &mut Recorder, drawn_by_preview: bool) {
    let dir = ctx.fresh_dir("icon-fx");
    let wanted = run_options("typical", ALL_TYPES);
    for _ in 0..rec.iterations {
        for ext in ["plist", "png"] {
            let source = ctx.fixtures.icon_plist().with_extension(ext);
            fs::copy(&source, dir.join("player_01-uhd").with_extension(ext)).expect("copy icon");
        }
        let plist = dir.join("player_01-uhd.plist");
        let info = icon_editor_sheet_info(&plist).expect("info");
        let sprites = icon_sprites(&plist).expect("sprites");
        let draw = || icon_fx_step(&sprites, &wanted).expect("icon fx");
        let preview = drawn_by_preview.then(draw);
        rec.time(|| {
            let drawn;
            let result = match &preview {
                Some(result) => result,
                None => {
                    drawn = draw();
                    &drawn
                }
            };
            let updates = icon_fx_updates(&info, result);
            icon_editor_save_plist(&plist, &[], &[], &updates).expect("save");
        });
        rec.digest = digest_tree(&dir);
    }
}

pub(super) fn cases() -> Vec<Case> {
    vec![
        // ---- Mass FX run ---------------------------------------------------------------
        Case {
            name: "mass_fx_run_stroke",
            section: "mass_fx_run",
            workload: "Mass FX run on 60 uhd icons (240 frames): 3 px stroke on the primary sprites",
            iterations: 2,
            run: |ctx, rec| run_case(ctx, rec, "stroke", PRIMARY_ONLY),
        },
        Case {
            name: "mass_fx_run_typical",
            section: "mass_fx_run",
            workload: "Mass FX run on 60 uhd icons: stroke, drop shadow, outer glow, gradient overlay and bevel on the primary sprites",
            iterations: 2,
            run: |ctx, rec| run_case(ctx, rec, "typical", PRIMARY_ONLY),
        },
        Case {
            name: "mass_fx_run_typical_all_types",
            section: "mass_fx_run",
            workload: "Mass FX run on 60 uhd icons: the same five effects on all four sprite types (240 frames styled)",
            iterations: 2,
            run: |ctx, rec| run_case(ctx, rec, "typical", ALL_TYPES),
        },
        Case {
            name: "mass_fx_run_everything",
            section: "mass_fx_run",
            workload: "Mass FX run on 60 uhd icons: twelve rows covering all ten effect kinds, all sprite types",
            iterations: 1,
            run: |ctx, rec| run_case(ctx, rec, "everything", ALL_TYPES),
        },
        Case {
            name: "mass_fx_run_far_shadow",
            section: "mass_fx_run",
            workload: "Mass FX run on 60 uhd icons: one drop shadow 340 px away with Size 60 (frames grow about 4 times)",
            iterations: 1,
            run: |ctx, rec| run_case(ctx, rec, "far_shadow", PRIMARY_ONLY),
        },
        // ---- Mass FX preview -----------------------------------------------------------
        Case {
            name: "mass_fx_preview_cold",
            section: "mass_fx_preview",
            workload: "first Mass FX preview of a 60-icon pack (5 icon types), nothing cached, five effects",
            iterations: 1,
            run: |ctx, rec| {
                let input = ctx.fixtures.icon_pack();
                let wanted = run_options("typical", PRIMARY_ONLY);
                let preview = rec
                    .time(|| mass_fx_preview(&input, &wanted, false, &ctx.layout))
                    .expect("preview");
                rec.note("ipcResponseKb", to_json(&preview).len() as f64 / 1024.0);
                let mut hasher = Sha256::new();
                digest_preview(&mut hasher, &preview);
                rec.digest = hex(hasher);
            },
        },
        Case {
            name: "mass_fx_preview_drag_stroke",
            section: "mass_fx_preview",
            workload: "Mass FX preview while a slider is dragged (12 steps, 5 icons shown): stroke size",
            iterations: 1,
            run: |ctx, rec| preview_drag_case(ctx, rec, "stroke", PRIMARY_ONLY),
        },
        Case {
            name: "mass_fx_preview_drag_typical",
            section: "mass_fx_preview",
            workload: "Mass FX preview while a slider is dragged (12 steps, 5 icons shown): shadow distance in a five-effect style",
            iterations: 1,
            run: |ctx, rec| preview_drag_case(ctx, rec, "typical", PRIMARY_ONLY),
        },
        Case {
            name: "mass_fx_preview_drag_typical_all_types",
            section: "mass_fx_preview",
            workload: "Mass FX preview while a slider is dragged (12 steps, 5 icons shown): five effects on all sprite types",
            iterations: 1,
            run: |ctx, rec| preview_drag_case(ctx, rec, "typical", ALL_TYPES),
        },
        Case {
            name: "mass_fx_preview_drag_everything",
            section: "mass_fx_preview",
            workload: "Mass FX preview while a slider is dragged (12 steps, 5 icons shown): twelve rows, all sprite types",
            iterations: 1,
            run: |ctx, rec| preview_drag_case(ctx, rec, "everything", ALL_TYPES),
        },
        // ---- Icon FX -------------------------------------------------------------------
        Case {
            name: "icon_fx_drag_stroke",
            section: "icon_fx",
            workload: "Icon FX picture of one uhd icon (4 sprites) while a slider is dragged (12 steps): stroke size, primary sprite",
            iterations: 1,
            run: |ctx, rec| icon_fx_drag_case(ctx, rec, "stroke", PRIMARY_ONLY),
        },
        Case {
            name: "icon_fx_drag_typical",
            section: "icon_fx",
            workload: "Icon FX picture of one uhd icon while a slider is dragged (12 steps): five effects, primary sprite",
            iterations: 1,
            run: |ctx, rec| icon_fx_drag_case(ctx, rec, "typical", PRIMARY_ONLY),
        },
        Case {
            name: "icon_fx_drag_typical_all_types",
            section: "icon_fx",
            workload: "Icon FX picture of one uhd icon while a slider is dragged (12 steps): five effects, all four sprites",
            iterations: 1,
            run: |ctx, rec| icon_fx_drag_case(ctx, rec, "typical", ALL_TYPES),
        },
        Case {
            name: "icon_fx_drag_everything",
            section: "icon_fx",
            workload: "Icon FX picture of one uhd icon while a slider is dragged (12 steps): twelve rows, all four sprites",
            iterations: 1,
            run: |ctx, rec| icon_fx_drag_case(ctx, rec, "everything", ALL_TYPES),
        },
        Case {
            name: "icon_fx_apply_save",
            section: "icon_fx",
            workload: "Icon FX on one uhd icon, five effects on all four sprites: draw them for Apply, then save the sheet",
            iterations: 5,
            run: |ctx, rec| icon_fx_apply_case(ctx, rec, false),
        },
        // ---- what the tools ask since tm2-022 ------------------------------------------
        Case {
            name: "mass_fx_preview_drag_typical_shown",
            section: "mass_fx_preview",
            workload: "as mass_fx_preview_drag_typical, asked as the tool asks in its first view: styled pictures only",
            iterations: 1,
            run: |ctx, rec| preview_drag_shown_case(ctx, rec, "typical", PRIMARY_ONLY),
        },
        Case {
            name: "mass_fx_preview_drag_everything_shown",
            section: "mass_fx_preview",
            workload: "as mass_fx_preview_drag_everything, asked as the tool asks in its first view: styled pictures only",
            iterations: 1,
            run: |ctx, rec| preview_drag_shown_case(ctx, rec, "everything", ALL_TYPES),
        },
        Case {
            name: "icon_fx_drag_typical_token",
            section: "icon_fx",
            workload: "as icon_fx_drag_typical, asked as the editor asks: the sprites once, then their token",
            iterations: 1,
            run: |ctx, rec| icon_fx_token_case(ctx, rec, "typical", PRIMARY_ONLY),
        },
        Case {
            name: "icon_fx_drag_everything_token",
            section: "icon_fx",
            workload: "as icon_fx_drag_everything, asked as the editor asks: the sprites once, then their token",
            iterations: 1,
            run: |ctx, rec| icon_fx_token_case(ctx, rec, "everything", ALL_TYPES),
        },
        Case {
            name: "icon_fx_apply_save_drawn",
            section: "icon_fx",
            workload: "as icon_fx_apply_save with the preview on: the picture it drew is applied, so only the save is timed",
            iterations: 5,
            run: |ctx, rec| icon_fx_apply_case(ctx, rec, true),
        },
        // ---- every option of the dialog --------------------------------------------------
        Case {
            name: "mass_fx_style_sweep",
            section: "mass_fx_identity",
            workload: "every blend mode, contour, pattern, gradient and bevel option on 3 smooth icons (uhd, hd, low) and 2 pixel art icons",
            iterations: 1,
            run: |ctx, rec| {
                let icons = vec![
                    fixture_icon(ctx, "player_01-uhd.plist"),
                    fixture_icon(ctx, "ship_01-hd.plist"),
                    fixture_icon(ctx, "bird_01.plist"),
                    ("player_90-uhd".to_string(), pixel_art_sprites("player_90", 14, 4)),
                    ("dart_90-hd".to_string(), pixel_art_sprites("dart_90", 24, 1)),
                ];
                rec.digest = hex(sweep(rec, &icons));
            },
        },
    ]
}
