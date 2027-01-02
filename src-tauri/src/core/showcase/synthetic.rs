//! Art for the tests and samples, drawn here from plain shapes: a small "game" and a pack for it.
//! Nothing of the real game's art is in it. Only the names of the files and sprites are the
//! game's, because that is how the engine tells what a sprite is.

use std::fs;
use std::path::Path;

use image::{Rgba, RgbaImage};
use rayon::prelude::*;

use super::text::Line;
use crate::core::menu_maker::raster::draw_over;
use crate::core::menu_maker::svg::{SvgImage, SYMBOL_LIMITS};
use crate::core::menu_maker::test_support::{write_sheet, SheetFrame};

/// Draws the inside of an SVG with its middle at (0, 0), cut to what it draws.
pub fn shape(body: &str) -> RgbaImage {
    const SIDE: u32 = 420;
    let svg = format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="-210 -210 420 420"><defs><linearGradient id="shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><linearGradient id="dim" x1="0" y1="0" x2="0" y2="1"><stop offset=".35" stop-opacity="0"/><stop offset="1" stop-opacity=".38"/></linearGradient></defs>{body}</svg>"##
    );
    SvgImage::parse(&svg, SYMBOL_LIMITS)
        .and_then(|svg| svg.render_stretched(SIDE, SIDE))
        .expect("shape")
}

/// A frame whose node is in the middle of `image`, as the sheets of the game have them.
pub fn frame(name: &str, image: &RgbaImage) -> SheetFrame {
    let (x, y, width, height) =
        super::compare::seen_bounds(image).unwrap_or((image.width() / 2, image.height() / 2, 1, 1));
    SheetFrame {
        name: name.to_string(),
        art: image::imageops::crop_imm(image, x, y, width, height).to_image(),
        canvas: image.dimensions(),
        offset: (
            x as f32 + width as f32 / 2.0 - image.width() as f32 / 2.0,
            image.height() as f32 / 2.0 - y as f32 - height as f32 / 2.0,
        ),
    }
}

/// The name of a frame and the inside of the SVG that it is drawn from.
type Drawing = (String, String);

fn drawn(drawings: &[Drawing]) -> Vec<SheetFrame> {
    drawings
        .par_iter()
        .map(|(name, body)| frame(name, &shape(body)))
        .collect()
}

/// The frames of an icon: its outline, which has holes, and what is behind them. `part` is such as
/// `_01`, or empty for an icon that is not put together from parts.
fn icon_frames(name: &str, part: &str, outline: &str, behind: &str) -> Vec<Drawing> {
    let layer = |suffix: &str, body: String| (format!("{name}{part}{suffix}_001.png"), body);
    vec![
        layer(
            "",
            format!(
                r##"<g fill="#fff" fill-rule="evenodd" stroke="#000" stroke-width="9" stroke-linejoin="round">{outline}</g><g fill="url(#dim)" fill-rule="evenodd">{outline}</g>"##
            ),
        ),
        layer("_2", format!(r##"<g fill="#fff">{behind}</g>"##)),
        layer(
            "_glow",
            format!(
                r##"<g fill="#fff" stroke="#fff" stroke-width="20" stroke-linejoin="round">{outline}</g>"##
            ),
        ),
    ]
}

/// Holes for the middle of an icon, 80 by 80.
const HOLES: [&str; 5] = [
    "M-34 -26v24h24v-24zM10 -26v24h24v-24zM-34 14v16h68v-16z",
    "M0 -34 34 0 0 34 -34 0z",
    "M-30 -30v60h16v-60zM-8 -30v60h16v-60zM14 -30v60h16v-60z",
    "M-36 -8h28v-28h16v28h28v16h-28v28h-16v-28h-28z",
    "M-34 -30 -8 -14 -34 2zM34 -30 8 -14 34 2zM-26 14h52l-12 18h-28z",
];

const CUBES: [&str; 5] = [
    "M-60 -60h120v120h-120z",
    "M-36 -60H36L60 -36V36L36 60H-36L-60 36V-36z",
    "M-60 -60 -30 -46H30L60 -60V60H-60z",
    "M-60 -40h20v-20h80v20h20v80h-20v20h-80v-20h-20z",
    "M0 -72 24 -56H56V-24L72 0 56 24V56H24L0 72 -24 56H-56V24L-72 0 -56 -24V-56H-24z",
];

/// Every frame of icon `number` of each type, and the sheet it belongs in.
fn icons_of(number: u32) -> Vec<(String, Vec<Drawing>)> {
    let holes = HOLES[number as usize % HOLES.len()];
    let cube = CUBES[number as usize % CUBES.len()];
    let whole = |prefix: &str, outline: String, behind: &str| {
        let name = format!("{prefix}_{number:02}");
        let frames = icon_frames(&name, "", &outline, behind);
        (name, frames)
    };
    let lean = number as f32 * 3.0;
    let middle = r#"<rect x="-42" y="-42" width="84" height="84"/>"#;
    let mut ufo = whole(
        "bird",
        format!(
            r#"<path d="M-78 4H78L{} 44H-{}zM-30 16v12h60v-12z"/>"#,
            40.0 + lean,
            40.0 + lean
        ),
        r#"<rect x="-34" y="12" width="68" height="20"/>"#,
    );
    let dome = r##"<path d="M-46 4a46 46 0 0 1 92 0z" fill="#9ad" fill-opacity=".45" stroke="#fff" stroke-width="4"/>"##;
    ufo.1
        .push((format!("bird_{number:02}_3_001.png"), dome.to_string()));
    let jointed = |prefix: &str, parts: [String; 4]| {
        let name = format!("{prefix}_{number:02}");
        let frames = parts
            .iter()
            .enumerate()
            .flat_map(|(index, outline)| {
                let behind = if index == 0 { middle } else { "" };
                icon_frames(&name, &format!("_{:02}", index + 1), outline, behind)
            })
            .collect();
        (name, frames)
    };
    vec![
        whole("player", format!(r#"<path d="{cube}{holes}"/>"#), middle),
        whole(
            "ship",
            format!(
                r#"<path d="M-76 {} -34 -28 70 -6 80 8 30 30 -60 30zM-40 -8 30 0 10 14 -44 14z"/>"#,
                -18.0 - lean * 2.0
            ),
            r#"<path d="M-50 -14 36 -6 14 20 -50 20z"/>"#,
        ),
        whole(
            "player_ball",
            format!(
                r#"<path transform="rotate({})" d="M0 -74 20 -58 48 -56 54 -30 74 0 54 30 48 56 20 58 0 74 -20 58 -48 56 -54 30 -74 0 -54 -30 -48 -56 -20 -58z{holes}"/>"#,
                lean * 2.0
            ),
            r#"<circle r="46"/>"#,
        ),
        ufo,
        whole(
            "dart",
            format!(
                r#"<path d="M64 0 -56 {} -30 0 -56 {}zM18 0 -24 -16 -14 0 -24 16z"/>"#,
                34.0 + lean,
                -34.0 - lean
            ),
            r#"<path d="M26 0 -28 -22 -18 0 -28 22z"/>"#,
        ),
        jointed(
            "robot",
            [
                format!(
                    r#"<path d="M-44 -40H{}V20L26 40H-44zM0 -24v24h30v-24z"/>"#,
                    38.0 + lean * 2.0
                ),
                r#"<path d="M-18 -8H18V8H-18z"/>"#.to_string(),
                r#"<path d="M-20 -8H20V8H-20z"/>"#.to_string(),
                r#"<path d="M-30 14 -12 -12H16L34 14z"/>"#.to_string(),
            ],
        ),
        jointed(
            "spider",
            [
                format!(
                    r#"<path d="M-58 22 -40 -{} 44 -30 58 22zM6 -20v24h30l-6 -24z"/>"#,
                    30.0 + lean * 2.0
                ),
                r#"<path d="M-16 -22 8 -22 16 22 2 22z"/>"#.to_string(),
                r#"<path d="M-26 -8H22V8H-26z"/>"#.to_string(),
                r#"<path d="M-34 -6H34V6H-34z"/>"#.to_string(),
            ],
        ),
        whole(
            "swing",
            format!(
                r#"<path d="M0 -50 70 -{} 44 0 70 66 0 50 -70 66 -44 0 -70 -66z{holes}"/>"#,
                54.0 + lean * 3.0
            ),
            r#"<rect x="-38" y="-38" width="76" height="76"/>"#,
        ),
        whole(
            "jetpack",
            format!(
                r#"<path d="M-70 -30h22v-16H{}V-20H50V20H{}V46H-48v-16h-22v-22h22v-16h-22zM-28 -24v48h20v-48z"/>"#,
                2.0 + lean * 2.0,
                2.0 + lean * 2.0
            ),
            r#"<rect x="-32" y="-28" width="28" height="56"/>"#,
        ),
    ]
}

/// A button: a disc, a rounded square or a long plate, with a symbol.
fn button(form: u8, colors: (&str, &str), symbol: &str) -> RgbaImage {
    let (light, dark) = colors;
    let body = match form {
        0 => r#"<circle r="88"/>"#.to_string(),
        1 => r#"<rect x="-86" y="-86" width="172" height="172" rx="44"/>"#.to_string(),
        _ => r#"<rect x="-170" y="-52" width="340" height="104" rx="34"/>"#.to_string(),
    };
    shape(&format!(
        r##"<g transform="translate(6 9)" fill="#000" fill-opacity=".35">{body}</g><g fill="{dark}" stroke="#000" stroke-width="10">{body}</g><g fill="{light}" transform="scale(.86)">{body}</g><g fill="url(#shine)" transform="scale(.8)">{body}</g><g fill="#fff" stroke="#000" stroke-width="7" stroke-linejoin="round">{symbol}</g>"##
    ))
}

const SYMBOLS: [&str; 10] = [
    r#"<path d="M-26 -42 46 0 -26 42z"/>"#,
    r#"<path d="M-12 -44h24v32h32v24h-32v32h-24v-32h-32v-24h32z"/>"#,
    r#"<path d="M0 -50 15 -16 50 -14 23 9 32 44 0 24 -32 44 -23 9 -50 -14 -15 -16z"/>"#,
    r#"<path d="M-46 30h22v-34h-22zM-11 30h22v-66h-22zM24 30h22v-50h-22z"/>"#,
    r#"<path fill-rule="evenodd" d="M0 -46a46 46 0 1 0 .1 0zM0 -18a18 18 0 1 1 -.1 0z"/>"#,
    r#"<path d="M-44 -28 -28 -44 0 -16 28 -44 44 -28 16 0 44 28 28 44 0 16 -28 44 -44 28 -16 0z"/>"#,
    r#"<path d="M40 -44 -38 0 40 44z"/>"#,
    r#"<path d="M-48 -30h40l12 14h44v48h-96z"/>"#,
    r#"<path d="M0 44 -44 -4a26 26 0 0 1 44 -28a26 26 0 0 1 44 28z"/>"#,
    r#"<path d="M-10 -46h20v24h-20zM-10 -12h20v58h-20z"/>"#,
];

/// Name, form and symbol.
const BUTTONS: [(&str, u8, usize); 30] = [
    ("GJ_playBtn", 1, 0),
    ("GJ_garageBtn", 1, 4),
    ("GJ_creatorBtn", 1, 1),
    ("GJ_createBtn", 0, 1),
    ("GJ_savedBtn", 0, 7),
    ("GJ_highscoreBtn", 0, 3),
    ("GJ_searchBtn", 0, 4),
    ("GJ_mapBtn", 0, 8),
    ("GJ_dailyBtn", 0, 2),
    ("GJ_weeklyBtn", 0, 9),
    ("GJ_gauntletsBtn", 0, 8),
    ("GJ_featuredBtn", 0, 2),
    ("GJ_listsBtn", 0, 3),
    ("GJ_versusBtn", 0, 5),
    ("GJ_editBtn", 1, 7),
    ("GJ_achBtn", 0, 2),
    ("GJ_optionsBtn", 0, 4),
    ("GJ_statsBtn", 0, 3),
    ("GJ_arrow_01", 0, 6),
    ("GJ_closeBtn", 0, 5),
    ("GJ_infoBtn", 0, 9),
    ("GJ_practiceBtn", 0, 8),
    ("GJ_replayBtn", 0, 4),
    ("GJ_trashBtn", 0, 5),
    ("GJ_plusBtn", 0, 1),
    ("GJ_longBtn01", 2, 0),
    ("GJ_longBtn02", 2, 2),
    ("GJ_longBtn03", 2, 3),
    ("GJ_newBtn", 1, 1),
    ("GJ_likeBtn", 0, 8),
];

/// The pack's colors, one pair for each row of five.
const COLORS: [(&str, &str); 6] = [
    ("#8b6bff", "#3c1fa8"),
    ("#4bc8ff", "#155a9c"),
    ("#ff6fae", "#a31f5c"),
    ("#45d9a2", "#0d7a58"),
    ("#ffb648", "#a85a0b"),
    ("#5d78ff", "#1d2f9c"),
];

const FACES: [(&str, &str, &str); 8] = [
    (
        "difficulty_auto_btn",
        "#ffd23e",
        r#"<path d="M-34 18h68v12h-68z"/>"#,
    ),
    (
        "difficulty_01_btn",
        "#49b6ff",
        r#"<path d="M-34 10a34 30 0 0 0 68 0z"/>"#,
    ),
    (
        "difficulty_02_btn",
        "#3fe06a",
        r#"<path d="M-34 14a34 22 0 0 0 68 0z"/>"#,
    ),
    (
        "difficulty_03_btn",
        "#ffcf3b",
        r#"<path d="M-30 20h60v10h-60z"/>"#,
    ),
    (
        "difficulty_04_btn",
        "#ff5d4d",
        r#"<path d="M-34 36a34 24 0 0 1 68 0z"/>"#,
    ),
    (
        "difficulty_05_btn",
        "#ff71f0",
        r#"<path d="M-36 38a36 34 0 0 1 72 0z"/>"#,
    ),
    (
        "difficulty_06_btn",
        "#d62a3c",
        r#"<path d="M-40 14h80l-10 24h-14l-6-12-10 12-10-12-6 12h-14z"/>"#,
    ),
    (
        "difficulty_10_btn",
        "#8e1226",
        r#"<path d="M-44 10h88l-12 32h-14l-8-16-10 16-10-16-8 16h-14z"/>"#,
    ),
];

/// Name, color and body of the other menu sprites.
const THINGS: [(&str, &str, &str); 10] = [
    (
        "GJ_bigStar",
        "#ffd93b",
        r#"<path d="M0 -84 26 -28 86 -24 40 16 54 76 0 42 -54 76 -40 16 -86 -24 -26 -28z"/>"#,
    ),
    (
        "GJ_bigMoon",
        "#7fd0ff",
        r#"<path d="M20 -80a82 82 0 1 0 60 110a66 66 0 1 1 -60 -110z"/>"#,
    ),
    (
        "GJ_bigDiamond",
        "#4ff0e0",
        r#"<path d="M-50 -60H50L84 -14 0 76 -84 -14z"/>"#,
    ),
    (
        "GJLargeLock",
        "#f2b53a",
        r#"<path fill-rule="evenodd" d="M-64 -10h128v92h-128zM-46 -10v-30a46 46 0 0 1 92 0v30h-22v-28a24 24 0 0 0 -48 0v28z"/>"#,
    ),
    ("secretCoinUI", "#d9dde8", r#"<circle r="70"/>"#),
    (
        "GJ_starsIcon",
        "#ffd93b",
        r#"<path d="M0 -40 12 -14 42 -12 20 8 26 38 0 20 -26 38 -20 8 -42 -12 -12 -14z"/>"#,
    ),
    ("GJ_coinsIcon", "#f2b53a", r#"<circle r="34"/>"#),
    (
        "GJ_likesIcon",
        "#45d9a2",
        r#"<path d="M-40 -6h20v42h-20zM-14 -6 6 -42 18 -36 12 -8H42L34 36H-14z"/>"#,
    ),
    (
        "GJ_timeIcon",
        "#e8ecf6",
        r#"<path fill-rule="evenodd" d="M0 -40a40 40 0 1 0 .1 0zM-5 -26h10v24h18v10h-28z"/>"#,
    ),
    (
        "GJ_trophyIcon",
        "#ffb648",
        r#"<path d="M-34 -38h68v20a34 34 0 0 1 -26 32v14h16v12h-48v-12h16v-14a34 34 0 0 1 -26 -32z"/>"#,
    ),
];

fn face(color: &str, mouth: &str) -> RgbaImage {
    shape(&format!(
        r##"<circle r="74" fill="{color}" stroke="#000" stroke-width="10"/><circle r="62" fill="url(#shine)"/><g fill="#000"><ellipse cx="-26" cy="-16" rx="13" ry="18"/><ellipse cx="26" cy="-16" rx="13" ry="18"/>{mouth}</g><g fill="#fff"><circle cx="-22" cy="-22" r="5"/><circle cx="30" cy="-22" r="5"/></g>"##
    ))
}

fn thing(color: &str, body: &str) -> RgbaImage {
    shape(&format!(
        r##"<g fill="{color}" stroke="#000" stroke-width="10" stroke-linejoin="round">{body}</g><g fill="url(#shine)">{body}</g>"##
    ))
}

/// `quantized`: with the 16 bit colors many packs are saved in.
pub fn quantized(image: &RgbaImage) -> RgbaImage {
    let mut out = image.clone();
    for pixel in out.pixels_mut() {
        for channel in 0..4 {
            pixel[channel] = ((u32::from(pixel[channel]) * 15 + 127) / 255 * 17) as u8;
        }
    }
    out
}

/// Writes a font with the letters of a sample: a `.fnt` and its page.
pub fn write_font(folder: &Path, stem: &str, color: [u8; 3], bold: bool, size: f32) {
    let edge = (size * 0.06).round() as i64;
    let mut page = RgbaImage::new(1024, 1024);
    let (mut x, mut y, line) = (2u32, 2u32, (size * 1.3) as u32);
    let mut chars = format!(
        "char id=32 x=0 y=0 width=0 height=0 xoffset=0 yoffset=0 xadvance={} page=0 chnl=0\n",
        (size * 0.28) as u32
    );
    for character in (33u8..=126).map(char::from) {
        let Some(line_of) = Line::new(&character.to_string(), bold) else {
            continue;
        };
        let (mask, left, top) = line_of.draw(size).expect("letter");
        let mut letter = RgbaImage::new(
            mask.width() + 2 * edge as u32,
            mask.height() + 2 * edge as u32,
        );
        let mut ink = mask.clone();
        for pixel in ink.pixels_mut() {
            *pixel = Rgba([0, 0, 0, pixel[3]]);
        }
        for dy in -edge..=edge {
            for dx in -edge..=edge {
                if dx * dx + dy * dy <= edge * edge {
                    draw_over(&mut letter, &ink, edge + dx, edge + dy);
                }
            }
        }
        for (_, row, pixel) in ink.enumerate_pixels_mut() {
            let light = 255 - row * 70 / mask.height();
            let shade = |channel: u8| (u32::from(channel) * light / 255) as u8;
            *pixel = Rgba([shade(color[0]), shade(color[1]), shade(color[2]), pixel[3]]);
        }
        draw_over(&mut letter, &ink, edge, edge);
        if x + letter.width() + 2 > page.width() {
            (x, y) = (2, y + line + 2);
        }
        image::imageops::replace(&mut page, &letter, i64::from(x), i64::from(y));
        chars.push_str(&format!(
            "char id={} x={x} y={y} width={} height={} xoffset={} yoffset={} xadvance={} page=0 chnl=0\n",
            u32::from(character),
            letter.width(),
            letter.height(),
            left - edge,
            size as i64 + top - edge,
            (line_of.width(size) + size * 0.08).round() as i64,
        ));
        x += letter.width() + 2;
    }
    fs::create_dir_all(folder).expect("font folder");
    page.save(folder.join(format!("{stem}.png"))).expect("page");
    fs::write(
        folder.join(format!("{stem}.fnt")),
        format!(
            "info face=\"Sample\" size={size}\ncommon lineHeight={line} base={size} scaleW=1024 scaleH=1024 pages=1 packed=0\npage id=0 file=\"{stem}.png\"\nchars count=95\n{chars}"
        ),
    )
    .expect("fnt");
}

/// A gray background or ground with hills of a shape of its own.
pub fn scene(number: u32, flip: bool) -> RgbaImage {
    const SIDE: u32 = 512;
    RgbaImage::from_fn(SIDE, SIDE, |x, y| {
        let turn = std::f32::consts::TAU / SIDE as f32;
        let wave = |times: u32, height: f32| ((x * times) as f32 * turn).sin() * height;
        let hill = 250.0 + wave(number % 3 + 1, 60.0) + wave(number % 5 + 3, 24.0);
        let near = hill + 110.0 + wave(number % 4 + 2, 30.0);
        let y = if flip { SIDE - y } else { y } as f32;
        let value = if y > near {
            70.0
        } else if y > hill {
            130.0
        } else {
            150.0 + y * 0.3
        };
        Rgba([value as u8, value as u8, value as u8, 255])
    })
}

/// The pack's own picture.
fn pack_image() -> RgbaImage {
    shape(
        r##"<linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b6bff"/><stop offset="1" stop-color="#2cc7ff"/></linearGradient><rect x="-160" y="-160" width="320" height="320" fill="url(#a)"/><path d="M0 -104 30 -34 104 -28 48 20 66 94 0 54 -66 94 -48 20 -104 -28 -30 -34z" fill="#fff"/>"##,
    )
}

/// Writes the game's side: sprites with the same names, which look different or the same.
///
/// - `GJ_likeBtn`, `GJ_newBtn` and `GJ_timeIcon` look as in the pack.
/// - Icons 1 to 3 of each type differ. Icon 4 looks as in the pack.
pub fn write_game(resources: &Path) {
    let gray = ("#b8bcc8", "#5c6070");
    let buttons: Vec<SheetFrame> = BUTTONS
        .par_iter()
        .enumerate()
        .map(|(index, (name, form, symbol))| {
            let colors = if same_in_the_game(name) {
                COLORS[index / 5]
            } else {
                gray
            };
            frame(
                &format!("{name}_001.png"),
                &button(*form, colors, SYMBOLS[*symbol]),
            )
        })
        .collect();
    write_sheet(resources, "GJ_GameSheet04-uhd", &buttons);
    let mut sprites: Vec<SheetFrame> = FACES
        .par_iter()
        .map(|(name, _, mouth)| frame(&format!("{name}_001.png"), &face("#c8ccd8", mouth)))
        .collect();
    sprites.par_extend(THINGS.par_iter().map(|(name, color, body)| {
        let color = if same_in_the_game(name) {
            color
        } else {
            "#c8ccd8"
        };
        frame(&format!("{name}_001.png"), &thing(color, body))
    }));
    write_sheet(resources, "GJ_GameSheet03-uhd", &sprites);
    let plain = r#"<rect x="-50" y="-50" width="100" height="100"/>"#;
    for (name, own) in icons_of(4) {
        write_sheet(
            &resources.join("icons"),
            &format!("{name}-uhd"),
            &drawn(&own),
        );
    }
    let plain = thing("#c8ccd8", plain);
    for number in 1..=3 {
        for (name, own) in icons_of(number) {
            let frames: Vec<SheetFrame> = own.iter().map(|(name, _)| frame(name, &plain)).collect();
            write_sheet(&resources.join("icons"), &format!("{name}-uhd"), &frames);
        }
    }
    for (font, bold) in [("bigFont", false), ("goldFont", false), ("chatFont", false)] {
        write_font(resources, &format!("{font}-uhd"), [200; 3], bold, 72.0);
    }
    for number in 1..=8 {
        let flat = RgbaImage::from_pixel(64, 64, Rgba([90, 90, 90, 255]));
        for name in ["game_bg", "groundSquare"] {
            flat.save(resources.join(format!("{name}_{number:02}_001-uhd.png")))
                .expect("scene");
        }
    }
}

pub fn same_in_the_game(name: &str) -> bool {
    matches!(name, "GJ_likeBtn" | "GJ_newBtn" | "GJ_timeIcon")
}

/// Writes the pack: icons 1 to 4 of every type, 30 buttons, 18 sprites, 3 fonts, 5 backgrounds, 3
/// grounds, and its own picture.
pub fn write_pack(pack: &Path) {
    let buttons: Vec<SheetFrame> = BUTTONS
        .par_iter()
        .enumerate()
        .map(|(index, (name, form, symbol))| {
            let image = button(*form, COLORS[index / 5], SYMBOLS[*symbol]);
            // What the pack left alone was still saved again by its creator's tools.
            let image = if same_in_the_game(name) {
                quantized(&image)
            } else {
                image
            };
            frame(&format!("{name}_001.png"), &image)
        })
        .collect();
    write_sheet(pack, "GJ_GameSheet04-uhd", &buttons);
    let mut sprites: Vec<SheetFrame> = FACES
        .par_iter()
        .map(|(name, color, mouth)| frame(&format!("{name}_001.png"), &face(color, mouth)))
        .collect();
    sprites.par_extend(THINGS.par_iter().map(|(name, color, body)| {
        frame(&format!("{name}_001.png"), &quantized(&thing(color, body)))
    }));
    write_sheet(pack, "GJ_GameSheet03-uhd", &sprites);
    for number in 1..=4 {
        for (name, frames) in icons_of(number) {
            write_sheet(&pack.join("icons"), &format!("{name}-uhd"), &drawn(&frames));
        }
    }
    write_font(pack, "bigFont-uhd", [255; 3], true, 80.0);
    write_font(pack, "goldFont-uhd", [255, 200, 60], true, 72.0);
    write_font(pack, "chatFont-uhd", [190, 220, 255], false, 60.0);
    for number in 1..=5 {
        scene(number, false)
            .save(pack.join(format!("game_bg_{number:02}_001-uhd.png")))
            .expect("background");
    }
    for number in 1..=3 {
        scene(number + 1, true)
            .save(pack.join(format!("groundSquare_{number:02}_001-uhd.png")))
            .expect("ground");
    }
    pack_image().save(pack.join("pack.png")).expect("pack.png");
}
