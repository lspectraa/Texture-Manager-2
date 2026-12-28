//! Multi-threaded RGBA PNG encoder.
//!
//! Writes the same bytes as `image`'s `PngEncoder` with `CompressionType::Fast` and
//! `FilterType::Adaptive` (png 0.18 with fdeflate 0.3), which the tests check. That encoder picks
//! the filter of a row from that row and the raw row above it, and compresses each row on its own
//! with one fixed Huffman code. So bands of rows can be encoded in parallel and their bit streams
//! joined end to end.
//!
//! If a later `png` release changes its output, the files written here stay valid and keep the
//! same pixels; only the byte comparison in the tests has to go.
//!
//! The Huffman code lengths and the stream header come from fdeflate
//! (<https://github.com/image-rs/fdeflate>, MIT OR Apache-2.0).

use rayon::prelude::*;

const BPP: usize = 4;
/// Raw bytes per band. Small sprites are one band and never reach the thread pool.
const BAND_BYTES: usize = 256 * 1024;

const SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n'];
/// Longest IDAT chunk png 0.18 writes before it starts another one.
const MAX_IDAT_BYTES: usize = (u32::MAX >> 1) as usize;

/// zlib header plus the start of the only deflate block: fixed bytes, then the low
/// [`BLOCK_START_TAIL_BITS`] bits of the last one.
const BLOCK_START: [u8; 54] = [
    120, 1, 237, 192, 3, 160, 36, 89, 150, 198, 241, 255, 119, 238, 141, 200, 204, 167, 114, 75,
    99, 174, 109, 219, 182, 109, 219, 182, 109, 219, 182, 109, 105, 140, 158, 150, 74, 175, 158,
    50, 51, 34, 238, 249, 118, 183, 106, 122, 166, 135, 59, 107, 213, 15,
];
const BLOCK_START_TAIL_BITS: u32 = 5;

const SYMBOLS: usize = 286;
const END_OF_BLOCK: usize = 256;
/// Deflate symbol for the longest match, 258 bytes, which has no extra bits.
const LONGEST_MATCH_SYMBOL: usize = 285;
const LONGEST_MATCH: u32 = 258;

/// Huffman code length of every literal/length symbol.
const CODE_LENGTHS: [u8; SYMBOLS] = code_lengths();
const CODES: [u16; SYMBOLS] = canonical_codes(&CODE_LENGTHS);
/// `(code, length)` of each literal byte.
const LITERALS: [(u16, u8); 256] = literal_codes();

/// `CODE_LENGTHS` as `(length, number of consecutive symbols)`.
const CODE_LENGTH_RUNS: [(u8, usize); 35] = [
    (2, 1),
    (3, 1),
    (4, 1),
    (5, 2),
    (6, 2),
    (7, 3),
    (8, 5),
    (9, 7),
    (10, 9),
    (11, 12),
    (12, 171),
    (11, 10),
    (10, 1),
    (11, 1),
    (10, 9),
    (9, 5),
    (8, 1),
    (9, 1),
    (8, 5),
    (7, 3),
    (6, 3),
    (5, 1),
    (4, 1),
    (3, 1),
    (12, 3),
    (9, 2),
    (11, 1),
    (10, 1),
    (11, 2),
    (10, 1),
    (11, 6),
    (12, 1),
    (11, 1),
    (12, 11),
    (9, 1),
];

const fn code_lengths() -> [u8; SYMBOLS] {
    let mut lengths = [0u8; SYMBOLS];
    let (mut symbol, mut run) = (0, 0);
    while run < CODE_LENGTH_RUNS.len() {
        let (length, count) = CODE_LENGTH_RUNS[run];
        let end = symbol + count;
        while symbol < end {
            lengths[symbol] = length;
            symbol += 1;
        }
        run += 1;
    }
    assert!(symbol == SYMBOLS);
    lengths
}

/// Deflate's canonical codes for the given lengths, bit-reversed for writing low bit first.
const fn canonical_codes(lengths: &[u8; SYMBOLS]) -> [u16; SYMBOLS] {
    let mut codes = [0u16; SYMBOLS];
    let mut code = 0u16;
    let mut length = 1u8;
    while length <= 12 {
        let mut symbol = 0;
        while symbol < SYMBOLS {
            if lengths[symbol] == length {
                codes[symbol] = code.reverse_bits() >> (16 - length);
                code += 1;
            }
            symbol += 1;
        }
        code <<= 1;
        length += 1;
    }
    codes
}

const fn literal_codes() -> [(u16, u8); 256] {
    let mut literals = [(0, 0); 256];
    let mut byte = 0;
    while byte < 256 {
        literals[byte] = (CODES[byte], CODE_LENGTHS[byte]);
        byte += 1;
    }
    literals
}

/// Encodes 8-bit RGBA pixels. `None` when this encoder does not cover the image (no pixels, or
/// data that Huffman coding would grow, such as pure noise): use `image`'s encoder then.
pub fn encode_rgba(pixels: &[u8], width: u32, height: u32) -> Option<Vec<u8>> {
    let stride = width as usize * BPP;
    if stride == 0 || height == 0 || pixels.len() != stride * height as usize {
        return None;
    }

    let rows_per_band = (BAND_BYTES / stride).max(1);
    let band_pixels = rows_per_band * stride;
    let first_row_above = vec![0u8; stride];
    let encode = |(index, rows): (usize, &[u8])| {
        let above = match index {
            0 => first_row_above.as_slice(),
            _ => &pixels[index * band_pixels - stride..index * band_pixels],
        };
        encode_band(rows, above)
    };
    let bands: Vec<Band> = if pixels.len() <= band_pixels {
        vec![encode((0, pixels))]
    } else {
        pixels
            .par_chunks(band_pixels)
            .enumerate()
            .map(encode)
            .collect()
    };

    let mut png = Vec::with_capacity(
        bands
            .iter()
            .map(|band| band.bits.bytes.len() + 8)
            .sum::<usize>()
            + 256,
    );
    png.extend_from_slice(&SIGNATURE);
    let mut header = Vec::with_capacity(13);
    header.extend_from_slice(&width.to_be_bytes());
    header.extend_from_slice(&height.to_be_bytes());
    // 8 bits per channel, RGBA, deflate, adaptive filtering, not interlaced.
    header.extend_from_slice(&[8, 6, 0, 0, 0]);
    push_chunk(&mut png, b"IHDR", |out| out.extend_from_slice(&header));

    let raw_len = pixels.len() + height as usize;
    let mut zlib_len = 0;
    push_chunk(&mut png, b"IDAT", |out| {
        let start = out.len();
        write_zlib_stream(out, bands);
        zlib_len = out.len() - start;
    });
    if zlib_len > stored_zlib_len(raw_len) || zlib_len > MAX_IDAT_BYTES {
        return None;
    }
    push_chunk(&mut png, b"IEND", |_| {});
    Some(png)
}

/// Size of a zlib stream of stored blocks; above it png 0.18 writes the pixels uncompressed.
fn stored_zlib_len(raw_len: usize) -> usize {
    const BLOCK: usize = u16::MAX as usize;
    (raw_len.saturating_sub(1) / BLOCK) * (BLOCK + 5) + (raw_len % BLOCK + 5) + 6
}

fn push_chunk(png: &mut Vec<u8>, kind: &[u8; 4], write_data: impl FnOnce(&mut Vec<u8>)) {
    let start = png.len();
    png.extend_from_slice(&[0; 4]);
    png.extend_from_slice(kind);
    write_data(png);
    let data_len = (png.len() - start - 8) as u32;
    png[start..start + 4].copy_from_slice(&data_len.to_be_bytes());
    let mut crc = flate2::Crc::new();
    crc.update(&png[start + 4..]);
    png.extend_from_slice(&crc.sum().to_be_bytes());
}

fn write_zlib_stream(out: &mut Vec<u8>, bands: Vec<Band>) {
    let mut stream = BitWriter {
        bytes: std::mem::take(out),
        pending: u64::from(BLOCK_START[BLOCK_START.len() - 1]),
        pending_bits: BLOCK_START_TAIL_BITS,
    };
    stream
        .bytes
        .extend_from_slice(&BLOCK_START[..BLOCK_START.len() - 1]);
    let mut checksum = Adler32::default();
    for band in bands {
        stream.append(&band.bits);
        checksum = checksum.followed_by(&band.checksum);
    }
    stream.push(
        u64::from(CODES[END_OF_BLOCK]),
        u32::from(CODE_LENGTHS[END_OF_BLOCK]),
    );
    *out = stream.finish();
    out.extend_from_slice(&checksum.value().to_be_bytes());
}

/// A few rows, filtered and compressed. Starts at bit 0 and ends at any bit.
struct Band {
    bits: BitWriter,
    checksum: Adler32,
}

fn encode_band(rows: &[u8], above: &[u8]) -> Band {
    let stride = above.len();
    let mut bits = BitWriter {
        bytes: Vec::with_capacity(rows.len() / 4),
        pending: 0,
        pending_bits: 0,
    };
    let mut checksum = Adler32::default();
    let mut above = above;
    let mut filtered = vec![0u8; stride + 1];
    for row in rows.chunks_exact(stride) {
        let (kind, output) = filtered.split_at_mut(1);
        kind[0] = filter_row(row, above, output) as u8;
        checksum.update(&filtered);
        bits.push_row(&filtered);
        above = row;
    }
    Band { bits, checksum }
}

/// PNG row filters, numbered as in the file format.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RowFilter {
    Sub = 1,
    Up = 2,
    Average = 3,
    Paeth = 4,
}

/// Writes the filtered row to `output` and returns the filter used: the one with the smallest
/// sum of absolute differences. Ties go to the later one of Up, Sub, Average, Paeth, but a sum
/// of zero ends the search.
fn filter_row(row: &[u8], above: &[u8], output: &mut [u8]) -> RowFilter {
    // Repeated rows, mostly fully transparent ones, are common in gamesheets.
    if row == above {
        output.fill(0);
        return RowFilter::Up;
    }
    let [up, sub, average, paeth] = filter_costs(row, above);
    let mut best = (up, RowFilter::Up);
    for candidate in [
        (sub, RowFilter::Sub),
        (average, RowFilter::Average),
        (paeth, RowFilter::Paeth),
    ] {
        if best.0 == 0 {
            break;
        }
        if candidate.0 <= best.0 {
            best = candidate;
        }
    }

    let (head, tail) = output.split_at_mut(BPP);
    let (row_head, x) = row.split_at(BPP);
    let (above_head, b) = above.split_at(BPP);
    let a = &row[..x.len()];
    let c = &above[..x.len()];
    match best.1 {
        RowFilter::Sub => {
            head.copy_from_slice(row_head);
            for ((out, x), a) in tail.iter_mut().zip(x).zip(a) {
                *out = x.wrapping_sub(*a);
            }
        }
        RowFilter::Up => {
            for ((out, x), b) in output.iter_mut().zip(row).zip(above) {
                *out = x.wrapping_sub(*b);
            }
        }
        RowFilter::Average => {
            for ((out, x), b) in head.iter_mut().zip(row_head).zip(above_head) {
                *out = x.wrapping_sub(b / 2);
            }
            for (((out, x), a), b) in tail.iter_mut().zip(x).zip(a).zip(b) {
                *out = x.wrapping_sub(average_of(*a, *b));
            }
        }
        RowFilter::Paeth => {
            // Without a left neighbor the prediction is the pixel above.
            for ((out, x), b) in head.iter_mut().zip(row_head).zip(above_head) {
                *out = x.wrapping_sub(*b);
            }
            for ((((out, x), a), b), c) in tail.iter_mut().zip(x).zip(a).zip(b).zip(c) {
                *out = x.wrapping_sub(paeth_of(*a, *b, *c));
            }
        }
    }
    best.1
}

/// Sums of absolute differences for Up, Sub, Average and Paeth, in one pass over the row.
fn filter_costs(row: &[u8], above: &[u8]) -> [u64; 4] {
    /// Short enough for `u16` sums (32 * 128) and a good size for auto-vectorization.
    const LANE: usize = 32;
    let mut costs = [0u64; 4];
    for (x, b) in row.iter().zip(above).take(BPP) {
        costs[0] += u64::from(magnitude(x.wrapping_sub(*b)));
        costs[1] += u64::from(magnitude(*x));
        costs[2] += u64::from(magnitude(x.wrapping_sub(b / 2)));
        costs[3] += u64::from(magnitude(x.wrapping_sub(*b)));
    }

    let rest = row.len() - BPP;
    let (x, a) = (&row[BPP..], &row[..rest]);
    let (b, c) = (&above[BPP..], &above[..rest]);
    let mut lanes = x
        .chunks(LANE)
        .zip(a.chunks(LANE))
        .zip(b.chunks(LANE))
        .zip(c.chunks(LANE));
    for (((x, a), b), c) in &mut lanes {
        let mut sums = [0u16; 4];
        for (((&x, &a), &b), &c) in x.iter().zip(a).zip(b).zip(c) {
            sums[0] += u16::from(magnitude(x.wrapping_sub(b)));
            sums[1] += u16::from(magnitude(x.wrapping_sub(a)));
            sums[2] += u16::from(magnitude(x.wrapping_sub(average_of(a, b))));
            sums[3] += u16::from(magnitude(x.wrapping_sub(paeth_of(a, b, c))));
        }
        for (cost, sum) in costs.iter_mut().zip(sums) {
            *cost += u64::from(sum);
        }
    }
    costs
}

/// Absolute value of a filtered byte read as a signed difference.
#[inline(always)]
fn magnitude(difference: u8) -> u8 {
    difference.min(difference.wrapping_neg())
}

/// Rounded-down mean without widening.
#[inline(always)]
fn average_of(a: u8, b: u8) -> u8 {
    (a & b) + ((a ^ b) >> 1)
}

/// The Paeth predictor in 8-bit arithmetic: whichever of left, above and above-left is closest
/// to `a + b - c`. When `c` lies outside `a..=b` the third distance is larger than the others.
#[inline(always)]
fn paeth_of(a: u8, b: u8, c: u8) -> u8 {
    let distance_a = b.max(c) - b.min(c);
    let distance_b = a.max(c) - a.min(c);
    let distance_c = if (a < c) == (c < b) {
        distance_a.max(distance_b) - distance_a.min(distance_b)
    } else {
        u8::MAX
    };
    if distance_a <= distance_b && distance_a <= distance_c {
        a
    } else if distance_b <= distance_c {
        b
    } else {
        c
    }
}

/// Bits in deflate order, low bit first. `bytes` grows by eight at a time.
struct BitWriter {
    bytes: Vec<u8>,
    pending: u64,
    /// Always below 64.
    pending_bits: u32,
}

impl BitWriter {
    /// Appends the low `count` bits of `value`; the other bits must be zero. `count` is below 64.
    #[inline(always)]
    fn push(&mut self, value: u64, count: u32) {
        self.pending |= value << self.pending_bits;
        let total = self.pending_bits + count;
        if total >= 64 {
            self.bytes.extend_from_slice(&self.pending.to_le_bytes());
            // `pending_bits` cannot be zero here, so the shift stays below 64.
            self.pending = value >> (64 - self.pending_bits);
            self.pending_bits = total - 64;
        } else {
            self.pending_bits = total;
        }
    }

    /// Appends everything in `other`, which must have started at bit 0 with no bytes.
    fn append(&mut self, other: &Self) {
        if self.pending_bits == 0 {
            self.bytes.extend_from_slice(&other.bytes);
        } else {
            for word in other.bytes.chunks_exact(8) {
                let word = u64::from_le_bytes(word.try_into().expect("eight bytes"));
                let joined = self.pending | word << self.pending_bits;
                self.bytes.extend_from_slice(&joined.to_le_bytes());
                self.pending = word >> (64 - self.pending_bits);
            }
        }
        self.push(other.pending, other.pending_bits);
    }

    fn finish(mut self) -> Vec<u8> {
        let used = self.pending_bits.div_ceil(8) as usize;
        self.bytes
            .extend_from_slice(&self.pending.to_le_bytes()[..used]);
        self.bytes
    }

    #[inline(always)]
    fn push_literals(&mut self, bytes: &[u8]) {
        for &byte in bytes {
            let (code, length) = LITERALS[usize::from(byte)];
            self.push(u64::from(code), u32::from(length));
        }
    }

    #[inline(always)]
    fn push_four_literals(&mut self, bytes: [u8; 4]) {
        let mut joined = 0u64;
        let mut count = 0u32;
        for byte in bytes {
            let (code, length) = LITERALS[usize::from(byte)];
            joined |= u64::from(code) << count;
            count += u32::from(length);
        }
        self.push(joined, count);
    }

    /// Zero bytes: one literal, then matches at distance 1 (a single zero bit after the length).
    fn push_zeros(&mut self, count: u32) {
        self.push_literals(&[0]);
        let mut left = count - 1;
        while left >= LONGEST_MATCH {
            self.push(
                u64::from(CODES[LONGEST_MATCH_SYMBOL]),
                u32::from(CODE_LENGTHS[LONGEST_MATCH_SYMBOL]) + 1,
            );
            left -= LONGEST_MATCH;
        }
        if left > 4 {
            let (symbol, extra_bits, extra) = match_length_code(left);
            self.push(u64::from(CODES[symbol]), u32::from(CODE_LENGTHS[symbol]));
            self.push(u64::from(extra), extra_bits + 1);
        } else {
            for _ in 0..left {
                self.push_literals(&[0]);
            }
        }
    }

    /// Compresses one filtered row. Zeros that fill the end of an 8-byte group carry over into
    /// the next group and become a match; everything else is a literal.
    fn push_row(&mut self, row: &[u8]) {
        let mut zeros = 0u32;
        let mut groups = row.chunks_exact(8);
        for group in &mut groups {
            let group: [u8; 8] = group.try_into().expect("eight bytes");
            let word = u64::from_le_bytes(group);
            if word == 0 {
                zeros += 8;
                continue;
            }
            let mut start = 0;
            if zeros > 0 {
                start = word.trailing_zeros() / 8;
                self.push_zeros(zeros + start);
                zeros = 0;
            }
            let trailing = word.leading_zeros() / 8;
            if start == 0 && trailing == 0 {
                let [a, b, c, d, e, f, g, h] = group;
                self.push_four_literals([a, b, c, d]);
                self.push_four_literals([e, f, g, h]);
            } else {
                self.push_literals(&group[start as usize..(8 - trailing) as usize]);
                zeros = trailing;
            }
        }
        if zeros > 0 {
            self.push_zeros(zeros);
        }
        self.push_literals(groups.remainder());
    }
}

/// Deflate `(symbol, number of extra bits, extra bits)` for a match of 3 to 257 bytes.
fn match_length_code(length: u32) -> (usize, u32, u32) {
    let offset = length - 3;
    if offset < 8 {
        return (END_OF_BLOCK + 1 + offset as usize, 0, 0);
    }
    // Four symbols per power of two; the bits below the top three are written separately.
    let extra_bits = offset.ilog2() - 2;
    let group = offset >> extra_bits;
    let symbol = END_OF_BLOCK as u32 + 1 + extra_bits * 4 + group;
    (
        symbol as usize,
        extra_bits,
        offset & ((1 << extra_bits) - 1),
    )
}

/// zlib's checksum, with its two sums kept apart so that parts can be combined.
struct Adler32 {
    a: u32,
    b: u32,
    len: usize,
}

const ADLER_MODULUS: u32 = 65_521;

impl Default for Adler32 {
    fn default() -> Self {
        Self { a: 1, b: 0, len: 0 }
    }
}

impl Adler32 {
    fn update(&mut self, data: &[u8]) {
        const LANE: usize = 32;
        /// zlib's NMAX (5552) rounded down to whole lanes: no `u32` overflow before a modulo.
        const BLOCK: usize = 5_536;
        self.len += data.len();
        for block in data.chunks(BLOCK) {
            let mut lanes = block.chunks_exact(LANE);
            for lane in &mut lanes {
                let (mut sum, mut weighted) = (0u32, 0u32);
                for (index, &byte) in lane.iter().enumerate() {
                    sum += u32::from(byte);
                    weighted += (LANE - index) as u32 * u32::from(byte);
                }
                self.b += LANE as u32 * self.a + weighted;
                self.a += sum;
            }
            for &byte in lanes.remainder() {
                self.a += u32::from(byte);
                self.b += self.a;
            }
            self.a %= ADLER_MODULUS;
            self.b %= ADLER_MODULUS;
        }
    }

    /// Checksum of this data followed by `next`.
    fn followed_by(&self, next: &Self) -> Self {
        let modulus = u64::from(ADLER_MODULUS);
        // Without the initial 1, so that it is not counted twice.
        let a = u64::from(self.a) + modulus - 1;
        let next_len = next.len as u64 % modulus;
        Self {
            a: ((a + u64::from(next.a)) % modulus) as u32,
            b: ((u64::from(self.b) + u64::from(next.b) + next_len * (a % modulus)) % modulus)
                as u32,
            len: self.len + next.len,
        }
    }

    fn value(&self) -> u32 {
        self.b << 16 | self.a
    }
}

#[cfg(test)]
mod tests {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    use image::{ExtendedColorType, ImageEncoder, Rgba, RgbaImage};

    use super::{encode_rgba, match_length_code};

    fn encode_with_image_crate(image: &RgbaImage) -> Vec<u8> {
        let mut bytes = Vec::new();
        PngEncoder::new_with_quality(&mut bytes, CompressionType::Fast, FilterType::Adaptive)
            .write_image(
                image.as_raw(),
                image.width(),
                image.height(),
                ExtendedColorType::Rgba8,
            )
            .expect("encode");
        bytes
    }

    struct Xorshift(u32);

    impl Xorshift {
        fn next(&mut self) -> u32 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 17;
            self.0 ^= self.0 << 5;
            self.0
        }
    }

    /// Mixes the content of real sheets: empty areas, flat fills, gradients, grain and noise.
    fn painted(width: u32, height: u32, style: u32, seed: u32) -> RgbaImage {
        let mut rng = Xorshift(seed | 1);
        RgbaImage::from_fn(width, height, |x, y| {
            let grain = (rng.next() % 5) as u8;
            let shade = (x * 3 + y * 5) as u8;
            match style {
                0 => Rgba([0; 4]),
                1 => Rgba([200, 30, 90, 255]),
                2 => Rgba([shade, shade / 2, 255 - shade, 255]),
                3 => Rgba([shade.wrapping_add(grain), 90 + grain, 40, 200 + grain]),
                4 if (x / 13 + y / 9) % 3 != 0 => Rgba([0; 4]),
                4 => Rgba([shade, 120, 60 + grain, 255]),
                5 if rng.next() % 40 != 0 => Rgba([0; 4]),
                _ => Rgba(rng.next().to_le_bytes()),
            }
        })
    }

    #[test]
    fn files_are_byte_identical_to_the_image_crate() {
        let sizes = [
            (1, 1),
            (1, 40),
            (2, 3),
            (3, 2),
            (7, 7),
            (8, 1),
            (9, 31),
            (33, 17),
            (64, 64),
            (127, 90),
            (257, 130),
            (900, 700),
        ];
        let mut encoded = 0;
        for (width, height) in sizes {
            for style in 0..7 {
                let image = painted(width, height, style, width * 31 + height * 7 + style);
                let expected = encode_with_image_crate(&image);
                if let Some(actual) = encode_rgba(image.as_raw(), width, height) {
                    assert!(actual == expected, "{width}x{height} style {style}");
                    encoded += 1;
                }
                let decoded = image::load_from_memory(&expected)
                    .expect("decode")
                    .to_rgba8();
                assert!(decoded.as_raw() == image.as_raw());
            }
        }
        // Noise and images of a few bytes grow when compressed and are left to the image crate.
        assert!(encoded >= 40, "only {encoded} images were covered");
    }

    #[test]
    fn long_zero_runs_of_every_length_are_byte_identical() {
        for width in 1..=150 {
            // Zero runs of 1 to 600 bytes between single opaque pixels.
            let image = RgbaImage::from_fn(width, 9, |x, y| {
                let opaque = x == (y * 17) % width;
                Rgba(if opaque { [255, 1, 255, 255] } else { [0; 4] })
            });
            if let Some(actual) = encode_rgba(image.as_raw(), width, 9) {
                assert!(actual == encode_with_image_crate(&image), "width {width}");
            }
        }
    }

    #[test]
    fn match_length_codes_follow_the_deflate_table() {
        // (first length of the symbol, symbol, extra bits) from RFC 1951, section 3.2.5.
        let table = [
            (3, 257, 0),
            (10, 264, 0),
            (11, 265, 1),
            (17, 268, 1),
            (19, 269, 2),
            (31, 272, 2),
            (35, 273, 3),
            (59, 276, 3),
            (67, 277, 4),
            (115, 280, 4),
            (131, 281, 5),
            (227, 284, 5),
        ];
        for (length, symbol, extra_bits) in table {
            assert_eq!(match_length_code(length), (symbol, extra_bits, 0));
        }
        assert_eq!(match_length_code(257), (284, 5, 30));
    }

    #[test]
    fn unsupported_input_is_left_to_the_image_crate() {
        assert!(encode_rgba(&[], 0, 0).is_none());
        assert!(encode_rgba(&[0; 4], 2, 1).is_none());
        let noise = painted(64, 64, 6, 3);
        assert!(encode_rgba(noise.as_raw(), 64, 64).is_none());
    }
}
