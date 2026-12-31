//! Sample pictures of what the engine makes, for a person to look at.
//!
//! Nothing is written unless `TM2_MENU_MAKER_SAMPLES_DIR` names a folder. With it, the test draws
//! buttons on templates made in this file (none of the game's art is used), writes them there as
//! PNG files, and generates one small pack. The pack goes to the folder
//! `TM2_MENU_MAKER_SAMPLE_PACK_DIR` names, or to a temporary folder without it.
//!
//! ```text
//! TM2_MENU_MAKER_SAMPLES_DIR=/some/folder TM2_MENU_MAKER_SAMPLE_PACK_DIR=/some/pack \
//!   cargo test --locked --lib menu_maker::sample_tests -- --nocapture
//! ```

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use image::{Rgba, RgbaImage};
use resvg::tiny_skia::Transform;
use serde_json::{json, Value};

use super::catalog::{catalog, Shape};
use super::credits::{CREDITS_FILE, PROVENANCE_FILE};
use super::generate::{generate, GenerateEnv, GenerateRequest};
use super::library::{AssetCredit, AssetKind, AssetOrigin, ImportRequest};
use super::project::Project;
use super::raster::{draw_over, tint, BoxF};
use super::svg::{SvgImage, SYMBOL_LIMITS};
use super::symbols::{preset_table, symbol_library, MatchQuality, PresetLevel, PresetSymbol};
use super::template::{AlignX, AlignY, TemplateManifest};
use super::test_support::{open_sheet, write_sheet, SheetFrame, Studio};
use super::text::{draw_label, system_fonts, LabelStyle};
use super::{Quality, Rgb};

const BACKGROUND: Rgba<u8> = Rgba([0x1f, 0x23, 0x2b, 0xff]);
const INK: Rgb = Rgb([0xe6, 0xea, 0xf2]);
const DIM: Rgb = Rgb([0x9a, 0xa3, 0xb5]);

/// A round template: a rim, a face that is lighter at the top, and a soft shine.
fn disc_svg(light: &str, dark: &str, rim: &str) -> String {
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{light}"/><stop offset="1" stop-color="{dark}"/></linearGradient></defs><circle cx="100" cy="100" r="100" fill="{rim}"/><circle cx="100" cy="100" r="89" fill="url(#g)"/><ellipse cx="100" cy="60" rx="66" ry="36" fill="#ffffff" fill-opacity="0.16"/></svg>"##
    )
}

/// A template with corners of radius `rx`, `width` x `height`.
fn box_svg(width: u32, height: u32, rx: u32, light: &str, dark: &str, rim: &str) -> String {
    let (inner_w, inner_h, inner_rx) = (width - 16, height - 16, rx.saturating_sub(6));
    let shine_h = height / 3;
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{light}"/><stop offset="1" stop-color="{dark}"/></linearGradient></defs><rect width="{width}" height="{height}" rx="{rx}" fill="{rim}"/><rect x="8" y="8" width="{inner_w}" height="{inner_h}" rx="{inner_rx}" fill="url(#g)"/><rect x="16" y="14" width="{}" height="{shine_h}" rx="{}" fill="#ffffff" fill-opacity="0.14"/></svg>"##,
        width - 32,
        inner_rx.min(shine_h / 2)
    )
}

/// The user's own symbol in the samples: a four-pointed spark.
const SPARK_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M50 4 62 38 96 50 62 62 50 96 38 62 4 50 38 38Z" fill="#000"/></svg>"##;

/// Adds one template for every shape and gives the `shapes` map a project names them by.
fn templates(studio: &Studio) -> Value {
    let add = |svg: String, name: &str, shape: Shape| {
        studio.template_with(svg.as_bytes(), name, TemplateManifest::whole(shape))
    };
    json!({ "shapes": {
        "circle": add(disc_svg("#58c7ff", "#1a63d6", "#0b2550"), "sample disc.svg", Shape::Circle),
        "roundedSquare": add(box_svg(200, 200, 44, "#8a7dff", "#4a2fd0", "#1d1160"), "sample square.svg", Shape::RoundedSquare),
        "card": add(box_svg(200, 200, 36, "#44d6a4", "#0f8f72", "#063c32"), "sample card.svg", Shape::Card),
        "cross": add(box_svg(200, 200, 60, "#ffb04a", "#e0621a", "#5c2206"), "sample cross.svg", Shape::Cross),
        "long": add(box_svg(300, 100, 30, "#58c7ff", "#1a63d6", "#0b2550"), "sample long.svg", Shape::Long),
        "tab": add(box_svg(300, 100, 26, "#8a7dff", "#4a2fd0", "#1d1160"), "sample tab.svg", Shape::Tab)
    } })
}

/// `more` over `base`: an object is merged key by key, anything else replaces. An effect is one
/// setting, so each entry of `effects` replaces the one that was there.
fn merge(base: &mut Value, more: &Value) {
    match (base.as_object_mut(), more.as_object()) {
        (Some(base), Some(more)) => {
            for (key, value) in more {
                let slot = base.entry(key.clone()).or_insert(Value::Null);
                if key == "effects" && slot.is_object() && value.is_object() {
                    for (effect, setting) in value.as_object().expect("effects") {
                        slot[effect] = setting.clone();
                    }
                } else {
                    merge(slot, value);
                }
            }
        }
        _ => *base = more.clone(),
    }
}

/// A new menu as the app makes one, with the white tint and the outline around every symbol,
/// the sample templates, and `more` on top.
fn project(shapes: &Value, more: Value) -> Project {
    let mut layers = serde_json::to_value(Project::new("Menu Maker sample")).expect("json");
    merge(
        &mut layers,
        &json!({ "id": "menu-maker-sample", "global": { "template": shapes } }),
    );
    merge(&mut layers, &more);
    Project::from_json(&layers.to_string()).expect("project")
}

fn draw(studio: &Studio, project: &Project, name: &str, quality: Quality) -> RgbaImage {
    studio
        .draw_at(project, name, quality)
        .unwrap_or_else(|note| panic!("{name}: {}", note.message))
        .image
}

fn save(folder: &Path, name: &str, image: &RgbaImage) {
    image
        .save(folder.join(name))
        .unwrap_or_else(|err| panic!("{name}: {err}"));
    println!(
        "[samples] wrote {name} ({} x {})",
        image.width(),
        image.height()
    );
}

/// `text` as a picture `height` pixels tall and as wide as the words are.
fn words(text: &str, height: u32, color: Rgb) -> RgbaImage {
    let style = LabelStyle {
        text,
        family: None,
        weight: 500,
        italic: false,
        color,
        stroke: None,
        shadow: None,
    };
    let area = BoxF {
        x: 0.0,
        y: 0.0,
        w: 8000.0,
        h: height as f32,
    };
    // A computer without a font gets a sheet without words.
    let Ok(Some(label)) = draw_label(system_fonts(), &style, area, (AlignX::Left, AlignY::Middle))
    else {
        return RgbaImage::new(1, height);
    };
    let right = label
        .layers
        .iter()
        .map(|layer| i64::from(layer.x) + i64::from(layer.image.width()))
        .max()
        .unwrap_or(1)
        .max(1);
    let mut image = RgbaImage::new(right as u32, height + 2);
    for layer in label.layers {
        draw_over(
            &mut image,
            &layer.image,
            i64::from(layer.x),
            i64::from(layer.y) + 1,
        );
    }
    image
}

struct Cell {
    image: RgbaImage,
    caption: String,
}

struct Row {
    title: String,
    cells: Vec<Cell>,
}

const MARGIN: u32 = 28;
const TITLE_H: u32 = 22;
const CAPTION_H: u32 = 13;
const GAP: u32 = 26;

/// The rows one under another on a dark sheet, each button at the size the engine drew it.
fn contact_sheet(rows: &[Row]) -> RgbaImage {
    struct Placed<'a> {
        title: RgbaImage,
        cells: Vec<(&'a RgbaImage, RgbaImage)>,
    }
    let placed: Vec<Placed> = rows
        .iter()
        .map(|row| Placed {
            title: words(&row.title, TITLE_H, INK),
            cells: row
                .cells
                .iter()
                .map(|cell| (&cell.image, words(&cell.caption, CAPTION_H, DIM)))
                .collect(),
        })
        .collect();
    let cell_w = |cell: &(&RgbaImage, RgbaImage)| cell.0.width().max(cell.1.width());
    let row_w = |row: &Placed| {
        row.cells
            .iter()
            .map(|cell| cell_w(cell) + GAP)
            .sum::<u32>()
            .max(row.title.width())
    };
    let row_h = |row: &Placed| {
        row.cells
            .iter()
            .map(|cell| cell.0.height())
            .max()
            .unwrap_or(0)
    };
    let width = placed.iter().map(row_w).max().unwrap_or(0) + MARGIN * 2;
    let height = placed
        .iter()
        .map(|row| TITLE_H + 12 + row_h(row) + 8 + CAPTION_H + MARGIN)
        .sum::<u32>()
        + MARGIN;
    let mut sheet = RgbaImage::from_pixel(width, height, BACKGROUND);
    let mut y = MARGIN;
    for row in &placed {
        draw_over(&mut sheet, &row.title, i64::from(MARGIN), i64::from(y));
        y += TITLE_H + 12;
        let tall = row_h(row);
        let mut x = MARGIN;
        for cell in &row.cells {
            let wide = cell_w(cell);
            draw_over(
                &mut sheet,
                cell.0,
                i64::from(x + (wide - cell.0.width()) / 2),
                i64::from(y + (tall - cell.0.height()) / 2),
            );
            draw_over(
                &mut sheet,
                &cell.1,
                i64::from(x + (wide - cell.1.width()) / 2),
                i64::from(y + tall + 8),
            );
            x += wide + GAP;
        }
        y += tall + 8 + CAPTION_H + MARGIN;
    }
    sheet
}

/// Every button of the catalog with its preset symbol, in catalog order. A tile's color says how
/// sure the match is, and a bar under it that the symbol is the one of the button's kind or family.
fn preset_sheet() -> RgbaImage {
    const TILE: u32 = 52;
    const SYMBOL: u32 = 34;
    const COLUMNS: u32 = 34;
    const HEAD: u32 = 70;
    let table = preset_table(None);
    let rows = (table.len() as u32).div_ceil(COLUMNS);
    let mut sheet = RgbaImage::from_pixel(
        COLUMNS * TILE + MARGIN * 2,
        rows * TILE + HEAD + MARGIN * 2,
        BACKGROUND,
    );
    let count = |wanted: &dyn Fn(&PresetSymbol) -> bool| table.iter().filter(|e| wanted(e)).count();
    let weak = count(&|entry| entry.match_quality == MatchQuality::Weak);
    let fair = count(&|entry| entry.match_quality == MatchQuality::Fair);
    let shared = count(&|entry| entry.level != PresetLevel::Sprite);
    let title = words(
        &format!(
            "The preset symbol of all {} buttons of the catalog, in catalog order",
            table.len()
        ),
        TITLE_H,
        INK,
    );
    draw_over(&mut sheet, &title, i64::from(MARGIN), i64::from(MARGIN));
    let legend = words(
        &format!(
            "dark tile: strong match ({}) | grey: fair ({fair}) | amber: weak ({weak}) | blue bar: the symbol of the button's kind or family ({shared}) | dim symbol: not generated in the first version",
            table.len() - weak - fair
        ),
        CAPTION_H,
        DIM,
    );
    draw_over(
        &mut sheet,
        &legend,
        i64::from(MARGIN),
        i64::from(MARGIN + TITLE_H + 12),
    );
    let library = symbol_library();
    for (index, entry) in table.iter().enumerate() {
        let (column, row) = (index as u32 % COLUMNS, index as u32 / COLUMNS);
        let (x, y) = (MARGIN + column * TILE, MARGIN + HEAD + row * TILE);
        let fill = match entry.match_quality {
            MatchQuality::Weak => Rgba([0x7a, 0x4a, 0x12, 0xff]),
            MatchQuality::Fair => Rgba([0x47, 0x4d, 0x5c, 0xff]),
            MatchQuality::Strong => Rgba([0x2b, 0x30, 0x3b, 0xff]),
        };
        for dy in 1..TILE - 1 {
            for dx in 1..TILE - 1 {
                let bar = entry.level != PresetLevel::Sprite && dy >= TILE - 6;
                sheet.put_pixel(
                    x + dx,
                    y + dy,
                    if bar {
                        Rgba([0x3d, 0x8b, 0xff, 0xff])
                    } else {
                        fill
                    },
                );
            }
        }
        let record = library
            .symbol(&entry.symbol)
            .unwrap_or_else(|| panic!("{} is not bundled", entry.symbol));
        let text = library.svg_to_draw(record).expect("file");
        let svg = SvgImage::parse(&text, SYMBOL_LIMITS).expect("svg");
        let (own_w, own_h) = svg.size();
        let scale = SYMBOL as f32 / own_w.max(own_h);
        let mut drawn = svg
            .render(SYMBOL, SYMBOL, Transform::from_scale(scale, scale))
            .expect("drawn");
        let sprite = catalog().sprite(&entry.sprite).expect("sprite");
        let on = catalog().kind_of(sprite).enabled_in_v1;
        tint(&mut drawn, if on { Rgb::WHITE } else { DIM });
        let inset = i64::from((TILE - SYMBOL) / 2);
        draw_over(
            &mut sheet,
            &drawn,
            i64::from(x) + inset,
            i64::from(y) + inset - 2,
        );
    }
    sheet
}

/// The names of the game's sprites the sample pack's source sheet holds: a few of each shape.
const PACK_SPRITES: [&str; 14] = [
    "GJ_optionsBtn_001.png",
    "GJ_infoBtn_001.png",
    "GJ_deleteBtn_001.png",
    "GJ_chatBtn_001.png",
    "GJ_audioOnBtn_001.png",
    "GJ_audioOffBtn_001.png",
    "GJ_copyBtn_001.png",
    "GJ_plainBtn_001.png",
    "accountBtn_friends_001.png",
    "accountBtn_settings_001.png",
    "friends_tab_on_001.png",
    "friends_tab_off_001.png",
    "GJ_longBtn01_001.png",
    "gj_ytIcon_001.png",
];

const GEODE_BLANK: &str = "geode.loader/baseCircle_Medium_Green.png";
const GEODE_BUTTON: &str = "geode.loader/baseCircle_Big_Pink.png";
const GEODE_TAB: &str = "geode.loader/baseTab_Normal_Selected.png";

#[test]
fn sample_pictures_and_a_sample_pack_are_written_where_the_environment_says() {
    let Some(out) = std::env::var_os("TM2_MENU_MAKER_SAMPLES_DIR").map(PathBuf::from) else {
        return;
    };
    fs::create_dir_all(&out).expect("samples folder");
    let studio = Studio::new("samples");
    let shapes = templates(&studio);
    let fonts = system_fonts();
    let families: Vec<&str> = fonts
        .families()
        .iter()
        .map(|family| family.name.as_str())
        .collect();
    let default_family = fonts.default_family().unwrap_or("no font");
    // Another installed family than the default, to show that any of them can be asked for.
    let other_family = families
        .iter()
        .copied()
        .find(|name| *name != default_family && name.contains("Serif"))
        .or_else(|| {
            families
                .iter()
                .copied()
                .find(|name| *name != default_family)
        })
        .unwrap_or(default_family);
    println!(
        "[samples] {} font families; default {default_family}; also shown {other_family}",
        families.len()
    );

    const OPTIONS: &str = "GJ_optionsBtn_001.png";
    const INFO: &str = "GJ_infoBtn_001.png";
    const DELETE: &str = "GJ_deleteBtn_001.png";
    const COPY: &str = "GJ_copyBtn_001.png";
    const LONG: &str = "GJ_longBtn01_001.png";
    let uhd = Quality::Uhd;
    let plain = project(&shapes, json!({}));

    // --- One picture each, as the engine draws them.
    save(
        &out,
        "sample-icon-phosphor.png",
        &draw(&studio, &plain, OPTIONS, uhd),
    );
    let lucide_tinted = project(
        &shapes,
        json!({ "global": { "symbol": { "set": "lucide" }, "tint": "#FFD84A" } }),
    );
    save(
        &out,
        "sample-icon-lucide-tinted.png",
        &draw(&studio, &lucide_tinted, OPTIONS, uhd),
    );
    let words = project(
        &shapes,
        json!({ "buttons": { LONG: {
            "mode": "compose",
            "label": { "text": "Start", "weight": 700, "color": "#FFFFFF",
                       "stroke": { "color": "#0B2550", "width": 0.08 } }
        } } }),
    );
    save(
        &out,
        "sample-text-button.png",
        &draw(&studio, &words, LONG, uhd),
    );
    let both_stacks = json!({
        "template": {
            "effects": {
                "bevelEmboss": { "size": 14, "depth": 180 },
                "stroke": { "size": 5, "color": [255, 255, 255] },
                "dropShadow": { "distance": 12, "size": 18, "opacity": 60 }
            }
        },
        "symbol": {
            "effects": {
                "stroke": { "size": 7, "color": [11, 37, 80] },
                "outerGlow": { "size": 22, "color": [120, 220, 255], "opacity": 85 }
            }
        }
    });
    let styled = project(
        &shapes,
        json!({ "global": { "menuFx": both_stacks.clone() } }),
    );
    let styled_button = studio.draw_at(&styled, OPTIONS, uhd).expect("styled");
    assert!(styled_button.used.menu_fx_template && styled_button.used.menu_fx_symbol);
    // The shadow and the stroke are past the canvas, so the picture is larger than the canvas.
    let canvas = catalog().sprite(OPTIONS).expect("sprite").sizes.at(uhd);
    assert!(styled_button.image.width() > canvas.0 && styled_button.image.height() > canvas.1);
    save(&out, "sample-massfx-button.png", &styled_button.image);

    // --- A pack from sheets written here: the game's frame names and canvases, no art of the game.
    let source = studio.dir.path().join("sample source");
    for quality in Quality::ALL {
        let frames: Vec<SheetFrame> = PACK_SPRITES
            .iter()
            .enumerate()
            .map(|(index, name)| SheetFrame::of_catalog(name, quality, 20 + index as u8 * 15))
            .chain([SheetFrame::new("notAButton_001.png", (30, 20), 3, 240)])
            .collect();
        write_sheet(
            &source,
            &format!("GJ_GameSheet03{}", quality.suffix()),
            &frames,
        );
    }
    let mods = studio.dir.path().join("sample mods");
    write_sheet(
        &mods.join("geode.loader"),
        "BlankSheet-uhd",
        &[
            SheetFrame::new(GEODE_BLANK, (98, 100), 2, 20),
            SheetFrame::new(GEODE_BUTTON, (120, 124), 3, 40),
            SheetFrame::new(GEODE_TAB, (200, 60), 2, 60),
            SheetFrame::new("geode.loader/logo.png", (64, 64), 0, 100),
        ],
    );
    let import = |bytes: &[u8], name: &str, credit: AssetCredit| {
        let request = ImportRequest {
            kind: AssetKind::Symbol,
            name: None,
            credit,
            template: None,
        };
        studio
            .library
            .import_bytes(bytes, name, &request)
            .expect("import")
            .id
    };
    let spark = import(
        SPARK_SVG.as_bytes(),
        "spark.svg",
        AssetCredit {
            origin: AssetOrigin::OwnWork,
            ..AssetCredit::default()
        },
    );
    // The same drawing under another name and with one more point, as a picture whose source
    // the user is not sure of: it is used, and the pack says so.
    let found = import(
        SPARK_SVG.replace("M50 4", "M50 5").as_bytes(),
        "found spark.svg",
        AssetCredit {
            origin: AssetOrigin::Unknown,
            ..AssetCredit::default()
        },
    );
    let pack = project(
        &shapes,
        json!({
            "source": { "kind": "folder", "path": source.to_string_lossy() },
            "geode": { "enabled": true, "dir": mods.to_string_lossy() },
            "global": { "menuFx": { "template": { "effects": {
                "dropShadow": { "distance": 6, "size": 10, "opacity": 55 }
            } } } },
            "kinds": {
                "round.toggle": { "states": { "off": { "tint": "#8C93A3" } } },
                "tab.labeled": { "states": { "off": { "menuFx": { "template": { "blending": { "opacity": 60 } } } } } }
            },
            "groups": [
                { "id": "danger", "name": "Danger", "members": [DELETE],
                  "set": { "tint": "#FF6B6B" } }
            ],
            "buttons": {
                INFO: { "symbol": { "set": "lucide" } },
                "GJ_chatBtn_001.png": { "symbol": { "ref": "game-icons:lorc/daemon-skull" } },
                "accountBtn_friends_001.png": { "symbol": { "ref": format!("user:{spark}") }, "tint": "#FFD84A" },
                "accountBtn_settings_001.png": { "symbol": { "ref": format!("user:{found}") } },
                "gj_ytIcon_001.png": { "mode": "compose" },
                LONG: { "mode": "compose", "label": { "text": "Start", "weight": 700 } },
                GEODE_BUTTON: { "mode": "compose", "symbol": { "ref": "phosphor:gear" } }
            }
        }),
    );
    let pack_dir = std::env::var_os("TM2_MENU_MAKER_SAMPLE_PACK_DIR").map(PathBuf::from);
    let request = GenerateRequest {
        project: pack,
        qualities: Vec::new(),
        output_dir: pack_dir
            .as_ref()
            .map(|dir| dir.to_string_lossy().to_string()),
    };
    let cancel = AtomicBool::new(false);
    let env = GenerateEnv {
        game_files_root: studio.dir.path(),
        layout: None,
        fonts,
        cancel: &cancel,
    };
    let report = generate(&env, &request, &|_| {}).expect("the sample pack");
    let made_in = PathBuf::from(&report.output_dir);
    println!(
        "[samples] pack in {}: {} generated, {} kept, {} sheets, {} notes, {} ms",
        made_in.display(),
        report.generated,
        report.kept,
        report.sheets.len(),
        report.notes.len(),
        report.elapsed_ms
    );
    for note in &report.notes {
        println!(
            "[samples]   {:?} {:?}: {}",
            note.level, note.code, note.message
        );
    }
    if let Some(dir) = &pack_dir {
        assert_eq!(&made_in, dir);
    }

    // Three qualities of the game's sheet and Geode's sheet, the credits and the record.
    let sheets: Vec<&str> = report
        .sheets
        .iter()
        .map(|sheet| sheet.sheet.as_str())
        .collect();
    assert_eq!(
        sheets,
        [
            "GJ_GameSheet03",
            "GJ_GameSheet03-hd",
            "GJ_GameSheet03-uhd",
            "geode.loader/BlankSheet-uhd"
        ]
    );
    // Counted by sprite name. All fourteen game sprites are generated, the logo too because its
    // button asks for it, and three of Geode's. The sprite the catalog does not know and the
    // mod's logo are kept.
    assert_eq!((report.generated, report.kept), (14 + 3, 2));
    let files: BTreeSet<String> = super::test_support::snapshot(&made_in)
        .keys()
        .map(|path| {
            path.strip_prefix(&made_in)
                .expect("inside")
                .to_string_lossy()
                .replace('\\', "/")
        })
        .collect();
    let expected: BTreeSet<String> = [
        "CREDITS.txt",
        "menu-maker-provenance.json",
        "GJ_GameSheet03.png",
        "GJ_GameSheet03.plist",
        "GJ_GameSheet03-hd.png",
        "GJ_GameSheet03-hd.plist",
        "GJ_GameSheet03-uhd.png",
        "GJ_GameSheet03-uhd.plist",
        "geode.loader/BlankSheet-uhd.png",
        "geode.loader/BlankSheet-uhd.plist",
    ]
    .iter()
    .map(|name| name.to_string())
    .collect();
    assert_eq!(files, expected);

    // The credits name every set that was used with its license, each author of game-icons.net,
    // the user's own pictures and the logo.
    let credits = fs::read_to_string(made_in.join(CREDITS_FILE)).expect("credits");
    for needed in [
        "Phosphor Icons",
        "MIT License",
        "Lucide",
        "ISC License",
        "game-icons.net",
        "Creative Commons Attribution 3.0",
        "\"daemon-skull\" by Lorc",
        "\"spark\"",
        "\"found spark\"",
        "trademark",
        "Labels are set in:",
    ] {
        assert!(credits.contains(needed), "CREDITS.txt lacks `{needed}`");
    }
    // The record has one entry per generated sprite name, and no path of this computer.
    let text = fs::read_to_string(made_in.join(PROVENANCE_FILE)).expect("record");
    let record: Value = serde_json::from_str(&text).expect("json");
    assert_eq!(record["tool"], "Menu Maker");
    assert_eq!(record["generated"], report.generated);
    let sprites = record["sprites"].as_object().expect("sprites");
    assert_eq!(sprites.len(), 14 + 3);
    assert_eq!(sprites[INFO]["symbol"]["set"], "lucide");
    assert_eq!(sprites[INFO]["symbol"]["license"], "ISC");
    assert_eq!(sprites[OPTIONS]["symbol"]["fromPreset"], true);
    assert_eq!(sprites[GEODE_BUTTON]["kind"], "geode.circle");
    assert_eq!(sprites[GEODE_BUTTON]["symbol"]["id"], "phosphor:gear");
    assert_eq!(sprites[GEODE_BLANK]["mode"], "baseOnly");
    let symbol_sets = record["symbolSets"].as_object().expect("sets");
    assert_eq!(
        symbol_sets.keys().map(String::as_str).collect::<Vec<_>>(),
        ["game-icons", "lucide", "phosphor"]
    );
    // What was done to the symbols is said in the record as a sentence of its own.
    assert!(symbol_sets["lucide"]["changes"]
        .as_str()
        .is_some_and(|changes| changes.starts_with("the symbols were resized")));
    assert!(credits.contains("  Changes: the symbols were resized"));
    assert!(!text.contains(&*studio.dir.path().to_string_lossy()));
    assert!(report
        .notes
        .iter()
        .any(|note| note.message.contains("found spark")));

    // --- The buttons of Geode, out of the pack that was written.
    let geode = open_sheet(&made_in.join("geode.loader"), "BlankSheet-uhd");
    let cells: Vec<Cell> = [
        (GEODE_BLANK, "blank base: the template alone"),
        (GEODE_BUTTON, "a mod's button with a symbol"),
        (GEODE_TAB, "tab"),
    ]
    .iter()
    .map(|(name, words)| Cell {
        image: geode.sprites[*name].clone(),
        caption: words.to_string(),
    })
    .collect();
    save(
        &out,
        "sample-geode-mod-button.png",
        &geode.sprites[GEODE_BUTTON],
    );

    // --- The contact sheet.
    const ROUND: [&str; 6] = [
        OPTIONS,
        INFO,
        DELETE,
        "GJ_chatBtn_001.png",
        "GJ_downloadBtn_001.png",
        "GJ_likeBtn_001.png",
    ];
    const SQUARES: [&str; 2] = ["accountBtn_friends_001.png", "accountBtn_settings_001.png"];
    let mut rows: Vec<Row> = Vec::new();
    for set in &symbol_library().manifest.sets {
        let of_set = project(
            &shapes,
            json!({ "global": { "symbol": { "set": set.id } } }),
        );
        rows.push(Row {
            title: format!(
                "{} ({}), {} - the preset symbols, UHD",
                set.name, set.style, set.license
            ),
            cells: ROUND
                .iter()
                .chain(&SQUARES)
                .map(|name| Cell {
                    image: draw(&studio, &of_set, name, uhd),
                    caption: name.trim_end_matches("_001.png").to_string(),
                })
                .collect(),
        });
    }
    rows.push(Row {
        title: "One project at the three qualities, each on the game's canvas for it".to_string(),
        cells: [Quality::Sd, Quality::Hd, Quality::Uhd]
            .iter()
            .flat_map(|quality| {
                [
                    OPTIONS,
                    "accountBtn_friends_001.png",
                    "friends_tab_on_001.png",
                ]
                .map(|name| {
                    let image = draw(&studio, &plain, name, *quality);
                    Cell {
                        caption: format!(
                            "{} {}x{}",
                            ["SD", "HD", "UHD"][Quality::ALL
                                .iter()
                                .position(|known| known == quality)
                                .unwrap_or(0)],
                            image.width(),
                            image.height()
                        ),
                        image,
                    }
                })
            })
            .collect(),
    });
    let label = |settings: Value, name: &str, words: &str| {
        let with = project(&shapes, json!({ "buttons": { name: settings } }));
        Cell {
            image: draw(&studio, &with, name, uhd),
            caption: words.to_string(),
        }
    };
    rows.push(Row {
        title: "Labels in fonts installed on the computer".to_string(),
        cells: vec![
            label(
                json!({}),
                COPY,
                &format!("the catalog's words, {default_family}"),
            ),
            label(
                json!({ "label": { "font": other_family, "weight": 700 } }),
                COPY,
                &format!("{other_family} bold"),
            ),
            label(
                json!({ "label": { "text": "Free\nStuff!", "italic": true, "color": "#FFD84A",
                                   "stroke": { "color": "#0B2550", "width": 0.1 } } }),
                "GJ_freeStuffBtn_001.png",
                "two lines, italic, outlined",
            ),
            label(json!({}), "friends_tab_on_001.png", "tab"),
            label(
                json!({ "mode": "compose", "label": { "text": "Start", "weight": 700 } }),
                LONG,
                "long button with words",
            ),
            label(json!({}), "GJ_createBtn_001.png", "symbol and words"),
        ],
    });
    let fx = |menu_fx: Value, words: &str| {
        let with = project(&shapes, json!({ "global": { "menuFx": menu_fx } }));
        Cell {
            image: draw(&studio, &with, OPTIONS, uhd),
            caption: words.to_string(),
        }
    };
    rows.push(Row {
        title: "Menu FX: one stack on the template and one on the symbol, each effect on its own"
            .to_string(),
        cells: vec![
            fx(
                json!({ "symbol": { "effects": { "stroke": { "none": true } } } }),
                "no effect at all",
            ),
            fx(json!({}), "a new project: symbol stroke"),
            fx(
                json!({ "template": both_stacks["template"].clone() }),
                "template: bevel, stroke, shadow",
            ),
            fx(
                json!({ "symbol": both_stacks["symbol"].clone() }),
                "symbol: stroke, outer glow",
            ),
            fx(both_stacks.clone(), "both stacks"),
            fx(
                json!({ "template": { "effects": { "gradientOverlay": { "opacity": 70 } } },
                        "symbol": { "effects": { "dropShadow": { "distance": 8, "size": 6, "opacity": 70 } } } }),
                "template: gradient; symbol: shadow",
            ),
        ],
    });
    let other = |more: Value, name: &str, words: &str| {
        let with = project(&shapes, more);
        Cell {
            image: draw(&studio, &with, name, uhd),
            caption: words.to_string(),
        }
    };
    let off_grey =
        json!({ "kinds": { "round.toggle": { "states": { "off": { "tint": "#8C93A3" } } } } });
    let mut last = vec![
        other(off_grey.clone(), "GJ_audioOnBtn_001.png", "toggle, on"),
        other(
            off_grey,
            "GJ_audioOffBtn_001.png",
            "toggle, off: grey by state",
        ),
        other(
            json!({ "buttons": { INFO: { "symbol": { "ref": format!("user:{spark}") }, "tint": "#FFD84A" } } }),
            INFO,
            "the user's own symbol, tinted",
        ),
        other(json!({}), "GJ_plainBtn_001.png", "template alone"),
        other(
            json!({ "buttons": { DELETE: { "mode": "symbolOnly", "tint": "#FF6B6B" } } }),
            DELETE,
            "symbol without a template",
        ),
        other(
            json!({ "buttons": { "gj_ytIcon_001.png": { "mode": "compose" } } }),
            "gj_ytIcon_001.png",
            "a logo, replaced on request",
        ),
    ];
    last.extend(cells);
    rows.push(Row {
        title: "States, the user's own symbol, other modes, and the buttons of Geode from the sample pack"
            .to_string(),
        cells: last,
    });
    save(&out, "sample-menu-maker-grid.png", &contact_sheet(&rows));

    // --- Every preset symbol.
    save(&out, "sample-preset-symbols.png", &preset_sheet());
}
