//! Holds the renderer to the pixels it drew before it was made faster (tm2-022).
//!
//! Every option of the Layer Style dialog is drawn on a few small sprites and the bytes that come
//! out are compared with a digest taken from the renderer as it was. A faster way to draw a style
//! has to keep every one of them: one value that rounds the other way fails the style it is in.
//!
//! The digests are of the output alone, so a change that is meant to alter the picture has to
//! replace them: run the test with `TM_PRINT_STYLE_DIGESTS=1` and `--nocapture`, and say in the
//! change why the picture is different.

use image::{Rgba, RgbaImage};
use sha2::{Digest, Sha256};

use super::render::{apply_style, RenderOptions, Styled};
use crate::core::perf_bench::sweep_styles;

/// A ring with a soft edge and a hole off its middle, in colours that change from pixel to pixel.
fn soft_ring(side: u32) -> RgbaImage {
    let s = side as f32;
    RgbaImage::from_fn(side, side - 3, |x, y| {
        let (cx, cy) = (x as f32 - s * 0.5, y as f32 - s * 0.46);
        let from_middle = (cx * cx + cy * cy).sqrt();
        let from_hole = ((cx - s * 0.12).powi(2) + (cy + s * 0.06).powi(2)).sqrt();
        let disc = (s * 0.44 - from_middle + 0.5).clamp(0.0, 1.0);
        let cover = disc * (from_hole - s * 0.13 + 0.5).clamp(0.0, 1.0);
        // The inside is not fully opaque everywhere either.
        let glass = if (x + 2 * y) % 7 == 0 { 0.8 } else { 1.0 };
        Rgba([
            (x * 255 / side) as u8,
            (40 + (x * 13 + y * 29) % 200) as u8,
            (y * 255 / side) as u8,
            (cover * glass * 255.0).round() as u8,
        ])
    })
}

/// Blocks on a grid with hard edges, some of them at the rim of the frame, and loose parts.
fn blocks(cells: u32, block: u32) -> RgbaImage {
    let side = cells * block;
    let mut image = RgbaImage::new(side, side + block);
    for cy in 0..cells {
        for cx in 0..cells {
            let hash = (cx * 73 + cy * 151 + 29) % 11;
            if hash < 3 {
                continue;
            }
            let color = Rgba([(40 + hash * 19) as u8, (220 - hash * 13) as u8, 90, 255]);
            for dy in 0..block {
                for dx in 0..block {
                    image.put_pixel(cx * block + dx, cy * block + dy, color);
                }
            }
        }
    }
    image
}

/// A few faint and narrow shapes: a hairline, a dot, and a wedge that fades out.
fn faint_shapes() -> RgbaImage {
    RgbaImage::from_fn(30, 22, |x, y| {
        let alpha = if y == 4 && (3..27).contains(&x) {
            255
        } else if x == 24 && y == 15 {
            130
        } else if (9..18).contains(&y) && x >= 2 && x < 2 + (y - 8) * 2 {
            (20 + x * 11).min(255)
        } else {
            0
        };
        Rgba([250 - x as u8 * 5, 60 + y as u8 * 7, 200, alpha as u8])
    })
}

fn sprites() -> Vec<RgbaImage> {
    vec![soft_ring(34), blocks(6, 4), faint_shapes()]
}

/// How the sprites are drawn: as they are, at the two smaller sheet qualities, and as pixel art.
const DRAWN_AS: [RenderOptions; 4] = [
    RenderOptions {
        pixel_scale: 1.0,
        hard_edges: false,
    },
    RenderOptions {
        pixel_scale: 0.5,
        hard_edges: false,
    },
    RenderOptions {
        pixel_scale: 0.25,
        hard_edges: true,
    },
    RenderOptions {
        pixel_scale: 1.0,
        hard_edges: true,
    },
];

fn digest_of(drawn: &[Styled]) -> u64 {
    let mut hasher = Sha256::new();
    for styled in drawn {
        let padding = styled.padding;
        for value in [
            styled.image.width(),
            styled.image.height(),
            padding.left,
            padding.top,
            padding.right,
            padding.bottom,
        ] {
            hasher.update(value.to_le_bytes());
        }
        hasher.update(styled.image.as_raw());
    }
    let bytes = hasher.finalize();
    u64::from_le_bytes(bytes[..8].try_into().expect("eight bytes"))
}

/// One digest for every style of [`sweep_styles`], in its order.
#[rustfmt::skip]
const DRAWN_BEFORE: &[u64] = &[
    0x67d745f1c528d54d, 0xddc0d86735da06a1, 0x74266afca88b2408, 0x150450ddb04c55bc,
    0xf900ab4242a6eda2, 0xdb728c5649daa6b3, 0x4bcb1c915f62cfca, 0xc36b9fd72793cd6f,
    0x6f03cd89c78e357f, 0x59174f2d135eff64, 0x9b5769b9efed5180, 0xc223c76051ec08aa,
    0xb72b5e59119926a4, 0x9904878b1c0a95f4, 0xf1505cd0efd04cb3, 0x24b3151274008c3d,
    0xeea489bfc886547d, 0xcf439c7168176990, 0xf02254e68363ce86, 0x13cb13e26c1ed50d,
    0x02b5b28713a17f59, 0xc11af9c87892c346, 0xdac8b222a4a2cc99, 0xef8da12ff757710d,
    0xba69c0fdb3d342ab, 0x58477bb3b288f5a2, 0xf607ce92beb47372, 0x7a00843d22ca9a80,
    0x781eef42ab5b2024, 0xe699132b763052d5, 0xf09ea42b72ff3334, 0x2ddb63b950b462e0,
    0x0ccc8f04dbccb1a1, 0x11130b4b59923fed, 0x669628f92d22e3bb, 0x808f24df910526fd,
    0xd36a2df580815e9d, 0x06520e8c1fec5b13, 0xc1b43fd820a6b462, 0x4baebc782f229caa,
    0x7af61be9274c43a0, 0x9f2c0f3fc79e29db, 0x9965ea53a3daec2b, 0x0c83aeda4c252488,
    0xc4717589da491a1e, 0x6489380c01ba983f, 0xd79b52935d174521, 0xb6f598e8cec290b8,
    0x77e8388f281361fb, 0x17ccc35a84211da2, 0x2315c8d5f7ddbe85, 0x1dc1383aee58bd55,
    0x6843c044ecffb6bb, 0x83800346d572b60d, 0x1002efde65ce1d8e, 0x40f04ae36748eb16,
    0xc16d6e875208ec7d, 0x4afb91c6a6ab620d, 0x0c30f345641e2424, 0x66ff3fb90d17ac54,
    0x730e99b64ddb4e19, 0x3d726180514ef779, 0x1c764aab4bb7a39a, 0xf4d6ea9e566115f3,
    0x19d9fdd119698855, 0x4a246ac77b62a66c, 0x2dac2e1c063a3a33, 0x137d50eb9c76f7ad,
    0xa4b0ef4433c9d3be, 0x18c49e5581834379, 0x3c77f0d1b549169f, 0x055f7de8bf3003b2,
    0xd589b413d2e99675, 0x768f91c2f14e3a79, 0xeaabf4bb5924d20a, 0x02e884cb35c55430,
    0x8ad1b8905d4266bb, 0x311f544919a1724f, 0x3d312f572602f132, 0x77c09858acb92320,
    0x34c4da12e9d2adba, 0xa5e7cf917691141e, 0x87f6e73670c0dd0b, 0x1cc9192dc1be8c3b,
    0x85aa66b0560da80e, 0x35333175dc239e2e, 0x23e977a758a9e832, 0x811e22fd56e498d9,
    0xd2aaf25b211a4862, 0x4676d41a8453cd22, 0x30904d38b4dd881f, 0x3ca5dd91234e05d5,
    0xa3b6bd371a73c235, 0xf7ec7be3fae9b913, 0x386505a114938c00, 0x78ca0d1859fda8f9,
    0x91091c91b69740f2, 0x78ef9e4c54f44655, 0x5a3033779c8928ab, 0x35527e12a3ec82d5,
    0x3dfd8b0c583239f0,
];

#[test]
fn every_option_of_a_style_draws_the_pixels_it_drew_before() {
    let sprites = sprites();
    let styles = sweep_styles();
    let digests: Vec<u64> = styles
        .iter()
        .map(|style| {
            let drawn: Vec<Styled> = DRAWN_AS
                .iter()
                .flat_map(|&options| {
                    sprites
                        .iter()
                        .map(move |sprite| apply_style(sprite, style, options))
                })
                .collect();
            digest_of(&drawn)
        })
        .collect();
    if std::env::var_os("TM_PRINT_STYLE_DIGESTS").is_some() {
        for row in digests.chunks(4) {
            let row: Vec<String> = row.iter().map(|digest| format!("{digest:#018x}")).collect();
            println!("    {},", row.join(", "));
        }
    }
    assert_eq!(
        digests.len(),
        DRAWN_BEFORE.len(),
        "a digest for every style"
    );
    let changed: Vec<usize> = (0..digests.len())
        .filter(|&index| digests[index] != DRAWN_BEFORE[index])
        .collect();
    assert!(
        changed.is_empty(),
        "styles that no longer draw the same pixels: {changed:?}"
    );
}

#[test]
fn the_sprites_of_this_test_have_soft_edges_hard_edges_and_faint_pixels() {
    // What makes the digests worth having: without these the fast paths would not be reached.
    let count = |image: &RgbaImage, wanted: fn(u8) -> bool| {
        image.pixels().filter(|pixel| wanted(pixel[3])).count()
    };
    let [ring, blocks, faint] = <[RgbaImage; 3]>::try_from(sprites()).expect("three sprites");
    assert!(count(&ring, |alpha| alpha > 0 && alpha < 255) > 100);
    assert!(count(&ring, |alpha| alpha == 255) > 100);
    assert_eq!(count(&blocks, |alpha| alpha > 0 && alpha < 255), 0);
    // A block in the corner of the frame: the effects around it start at the rim.
    assert_eq!(blocks.get_pixel(0, 0)[3], 255);
    assert!(count(&faint, |alpha| alpha > 0 && alpha < 60) > 3);
}
