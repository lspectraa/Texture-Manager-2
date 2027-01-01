//! The two measurements every effect is built from: Photoshop's blur and its distance to an edge.
//!
//! Both were measured on Photoshop's own renders (see `docs/app/architecture.md`, Mass FX):
//!
//! - "Size" blurs with two passes of a box filter that is `size` pixels wide, on each axis. The
//!   kernel of one axis is the triangle 1, 2 .. size .. 2, 1 over size squared.
//! - Spread, Choke, Precise glows and strokes measure distance with a 5 x 5 chamfer whose steps
//!   cost 1, the square root of 2 and the square root of 5. A partly covered pixel states where
//!   the edge runs inside it: `0.5 - alpha` from its centre.

/// `value` rounded to the nearest whole number, halves away from zero: what `f32::round` gives,
/// for the values a matte or a colour holds (0 to 255, or not a number). Without it every pixel
/// pays for a call into the maths library.
#[inline]
pub fn round_half_up(value: f32) -> f32 {
    if value == 0.0 {
        // Keeps the sign of a zero, as `round` does.
        return value;
    }
    let whole = value as i32 as f32;
    // Exact: both have the same whole part.
    let rest = value - whole;
    if rest >= 0.5 {
        whole + 1.0
    } else if rest < 0.5 {
        whole
    } else {
        // Not a number.
        value
    }
}

/// The largest whole number that is not above `value`: what `f32::floor` gives, without the
/// call into the maths library for the values a pixel position holds.
#[inline]
pub fn floor_exact(value: f32) -> f32 {
    /// From here on every `f32` is a whole number already.
    const WHOLE_FROM: f32 = 8_388_608.0;
    if value == 0.0 {
        // Keeps the sign of a zero, as `floor` does.
        value
    } else if value.abs() < WHOLE_FROM {
        let toward_zero = value as i32 as f32;
        if toward_zero > value {
            toward_zero - 1.0
        } else {
            toward_zero
        }
    } else {
        // Whole already, endless, or not a number.
        value.floor()
    }
}

/// One channel of an image, row by row.
#[derive(Debug, Clone, PartialEq)]
pub struct Plane {
    pub width: usize,
    pub height: usize,
    pub data: Vec<f32>,
}

impl Plane {
    pub fn filled(width: usize, height: usize, value: f32) -> Self {
        Self {
            width,
            height,
            data: vec![value; width * height],
        }
    }

    #[cfg(test)]
    #[inline]
    pub fn at(&self, x: usize, y: usize) -> f32 {
        self.data[y * self.width + x]
    }

    /// The value at a position that may be outside the plane, where it reads `edge`.
    #[inline]
    pub fn at_or(&self, x: isize, y: isize, edge: f32) -> f32 {
        if x < 0 || y < 0 || x >= self.width as isize || y >= self.height as isize {
            edge
        } else {
            self.data[y as usize * self.width + x as usize]
        }
    }

    pub fn map(&self, f: impl Fn(f32) -> f32) -> Plane {
        Plane {
            width: self.width,
            height: self.height,
            data: self.data.iter().map(|&value| f(value)).collect(),
        }
    }

    /// [`Plane::shifted`] for a plane that is not needed where it was: one that does not move is
    /// handed back as it is.
    pub fn moved(self, dx: isize, dy: isize, edge: f32) -> Plane {
        if dx == 0 && dy == 0 {
            self
        } else {
            self.shifted(dx, dy, edge)
        }
    }

    /// This plane moved by whole pixels; what moves in from outside reads `edge`.
    pub fn shifted(&self, dx: isize, dy: isize, edge: f32) -> Plane {
        if dx == 0 && dy == 0 {
            return self.clone();
        }
        let (w, h) = (self.width as isize, self.height as isize);
        let mut out = Plane::filled(self.width, self.height, edge);
        // The columns that have a source in the plane: `x - dx` lies in `0..w`.
        let (first, end) = (dx.clamp(0, w) as usize, (w + dx).clamp(0, w) as usize);
        if first >= end {
            return out;
        }
        let source_first = (first as isize - dx) as usize;
        for y in dy.clamp(0, h)..(h + dy).clamp(0, h) {
            let row = y as usize * self.width;
            let source_row = (y - dy) as usize * self.width;
            out.data[row + first..row + end].copy_from_slice(
                &self.data[source_row + source_first..source_row + source_first + (end - first)],
            );
        }
        out
    }
}

/// How many lines a box pass works on side by side. Each line's running sum has to wait for its
/// last addition; with several lines at once the processor is never left waiting for one.
const LINES_AT_ONCE: usize = 4;

/// The part of a box pass that does not depend on the line: `out[i]` is the mean of `width`
/// values starting `left` before `i`, and values outside the line read `edge`.
#[derive(Clone, Copy)]
struct BoxPass {
    width: usize,
    left: usize,
    edge: f64,
    scale: f64,
}

impl BoxPass {
    fn new(width: usize, left: usize, edge: f32) -> Self {
        Self {
            width,
            left,
            edge: f64::from(edge),
            scale: 1.0 / width as f64,
        }
    }

    /// The running sums a value of the line `index` is made from, in a line of `n` values, and
    /// what the values that lie outside the line add.
    #[inline]
    fn window(self, index: usize, n: usize) -> (usize, usize, f64) {
        let start = index as isize - self.left as isize;
        let end = start + self.width as isize;
        let lo = start.clamp(0, n as isize) as usize;
        let hi = end.clamp(0, n as isize) as usize;
        let inside = hi.saturating_sub(lo);
        (lo, hi, (self.width - inside) as f64 * self.edge)
    }

    /// One value of the result, from the running sums at both ends of its window.
    #[inline]
    fn mean(self, hi: f64, lo: f64, outside: f64) -> f32 {
        ((hi - lo + outside) * self.scale) as f32
    }

    /// The pass along one line. `prefix` holds the running sums of `line`: one more value than
    /// the line has, the first of them 0.
    fn line(self, prefix: &[f64], out: &mut [f32]) {
        let n = out.len();
        // Where the whole window lies inside the line, nothing is clamped.
        let whole_first = self.left.min(n);
        let whole_end = (n + self.left + 1)
            .saturating_sub(self.width)
            .clamp(whole_first, n);
        for (index, slot) in out.iter_mut().enumerate().take(whole_first) {
            let (lo, hi, outside) = self.window(index, n);
            *slot = self.mean(prefix[hi], prefix[lo], outside);
        }
        if whole_first < whole_end {
            let count = whole_end - whole_first;
            let lows = &prefix[whole_first - self.left..][..count];
            let highs = &prefix[whole_first - self.left + self.width..][..count];
            // The same sum as at the ends of the line, with no value outside it.
            let outside = 0.0 * self.edge;
            for ((slot, &hi), &lo) in out[whole_first..whole_end].iter_mut().zip(highs).zip(lows) {
                *slot = self.mean(hi, lo, outside);
            }
        }
        for (index, slot) in out.iter_mut().enumerate().skip(whole_end) {
            let (lo, hi, outside) = self.window(index, n);
            *slot = self.mean(prefix[hi], prefix[lo], outside);
        }
    }
}

/// The running sums of up to [`LINES_AT_ONCE`] lines of `n` values, each into its own
/// `n + 1` values of `prefix`.
fn running_sums(lines: &[&[f32]], n: usize, prefix: &mut [f64]) {
    let mut sums = prefix.chunks_exact_mut(n + 1);
    if let [a, b, c, d] = lines {
        let (pa, pb) = (sums.next().unwrap(), sums.next().unwrap());
        let (pc, pd) = (sums.next().unwrap(), sums.next().unwrap());
        let (a, b, c, d) = (&a[..n], &b[..n], &c[..n], &d[..n]);
        let (mut sa, mut sb, mut sc, mut sd) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
        (pa[0], pb[0], pc[0], pd[0]) = (0.0, 0.0, 0.0, 0.0);
        let (pa, pb, pc, pd) = (&mut pa[1..], &mut pb[1..], &mut pc[1..], &mut pd[1..]);
        for index in 0..n {
            sa += f64::from(a[index]);
            sb += f64::from(b[index]);
            sc += f64::from(c[index]);
            sd += f64::from(d[index]);
            pa[index] = sa;
            pb[index] = sb;
            pc[index] = sc;
            pd[index] = sd;
        }
        return;
    }
    for (line, prefix) in lines.iter().zip(sums) {
        let mut sum = 0.0f64;
        prefix[0] = 0.0;
        for (slot, &value) in prefix[1..].iter_mut().zip(&line[..n]) {
            sum += f64::from(value);
            *slot = sum;
        }
    }
}

/// True when every value of `line` is a plain zero. Such a line stays one under a blur whose
/// edge is zero as well.
fn is_blank(line: &[f32]) -> bool {
    line.iter().all(|value| value.to_bits() == 0)
}

/// Both box passes along the rows of `source`, into `out`, which is all zero. Returns the rows
/// and columns outside of which `out` is still all zero, or `None` when it has no limits.
fn box_rows_twice(
    source: &Plane,
    out: &mut [f32],
    width: usize,
    first: usize,
    second: usize,
    edge: f32,
) -> Option<(usize, usize, usize, usize)> {
    let (w, h) = (source.width, source.height);
    let passes = [
        BoxPass::new(width, first, edge),
        BoxPass::new(width, second, edge),
    ];
    // With nothing but zero outside the plane, a row of zeros stays one and is left out.
    let blank_edge = edge.to_bits() == 0;
    let rows: Vec<usize> = (0..h)
        .filter(|&y| !(blank_edge && is_blank(&source.data[y * w..(y + 1) * w])))
        .collect();
    let mut prefix = vec![0.0f64; LINES_AT_ONCE * (w + 1)];
    let mut between = vec![0.0f32; LINES_AT_ONCE * w];
    for group in rows.chunks(LINES_AT_ONCE) {
        let mut lines: [&[f32]; LINES_AT_ONCE] = [&[]; LINES_AT_ONCE];
        for (line, &y) in lines.iter_mut().zip(group) {
            *line = &source.data[y * w..(y + 1) * w];
        }
        running_sums(&lines[..group.len()], w, &mut prefix);
        for (sums, line) in prefix
            .chunks_exact(w + 1)
            .zip(between.chunks_exact_mut(w))
            .take(group.len())
        {
            passes[0].line(sums, line);
        }
        let mut lines: [&[f32]; LINES_AT_ONCE] = [&[]; LINES_AT_ONCE];
        for (line, once) in lines.iter_mut().zip(between.chunks_exact(w)) {
            *line = once;
        }
        running_sums(&lines[..group.len()], w, &mut prefix);
        for (sums, &y) in prefix.chunks_exact(w + 1).zip(group) {
            passes[1].line(sums, &mut out[y * w..(y + 1) * w]);
        }
    }
    if !blank_edge {
        return None;
    }
    let (Some(&top), Some(&bottom)) = (rows.first(), rows.last()) else {
        return Some((0, 0, 0, 0));
    };
    // A value reaches at most one less than the width of the box to either side, both passes
    // taken together.
    let reach = width - 1;
    let (mut left, mut right) = (w, 0);
    for &y in &rows {
        let row = &source.data[y * w..(y + 1) * w];
        if let Some(start) = row.iter().position(|value| value.to_bits() != 0) {
            let end = row
                .iter()
                .rposition(|value| value.to_bits() != 0)
                .unwrap_or(start);
            left = left.min(start);
            right = right.max(end + 1);
        }
    }
    Some((
        left.saturating_sub(reach),
        top,
        (right + reach).min(w),
        bottom + 1,
    ))
}

/// One box pass down the columns `x0..x1` of `data`, in place. Rows outside `y0..y1` are all
/// zero in those columns, and so is everything outside the plane (`blank`), or there are no such
/// rows.
#[allow(clippy::too_many_arguments)]
fn box_columns(
    data: &mut [f32],
    w: usize,
    h: usize,
    pass: BoxPass,
    (x0, x1): (usize, usize),
    (y0, y1): (usize, usize),
    ring: &mut [f64],
) {
    let columns = x1 - x0;
    if columns == 0 || y0 >= y1 {
        return;
    }
    // The running sums of the last `width + 1` rows are all a row of the result is made from.
    // Sum number `i` is that of the rows before row `i`; before `y0` it is zero, and from `y1` on
    // it no longer changes, because the rows there are zero.
    let kept = pass.width + 1;
    let slot = |index: usize| (index % kept) * columns;
    ring[slot(y0)..slot(y0) + columns].fill(0.0);
    let mut summed = y0;
    // The rows a nonzero row can reach: its own window, and no further.
    let first_row = (y0 + pass.left + 1).saturating_sub(pass.width);
    let end_row = (y1 + pass.left).min(h);
    for y in first_row..end_row {
        let (lo, hi, outside) = pass.window(y, h);
        let (lo, hi) = (lo.clamp(y0, y1), hi.clamp(y0, y1));
        while summed < hi {
            let (from, to) = (slot(summed), slot(summed + 1));
            let row = &data[summed * w + x0..summed * w + x1];
            // Two different rows of the ring: one is read, the other written.
            let (read, write) = if from < to {
                let (head, tail) = ring.split_at_mut(to);
                (&head[from..from + columns], &mut tail[..columns])
            } else {
                let (head, tail) = ring.split_at_mut(from);
                (&tail[..columns], &mut head[to..to + columns])
            };
            for ((next, &sum), &value) in write.iter_mut().zip(read).zip(row) {
                *next = sum + f64::from(value);
            }
            summed += 1;
        }
        let highs = &ring[slot(hi)..slot(hi) + columns];
        let lows = &ring[slot(lo)..slot(lo) + columns];
        let row = &mut data[y * w + x0..y * w + x1];
        for ((value, &hi), &lo) in row.iter_mut().zip(highs).zip(lows) {
            *value = pass.mean(hi, lo, outside);
        }
    }
}

/// Photoshop's blur for a Size of `width` pixels. Everything outside the plane reads `edge`.
///
/// An even box has no middle pixel, so its two passes lean opposite ways and the pair is
/// centred again.
///
/// Every value is the difference of two running sums, as it always was, so the result is the
/// same to the last bit however the work is laid out: several rows side by side, the columns
/// row by row, and nothing at all where only zeros are added up.
pub fn tent_blur(source: &Plane, width: usize, edge: f32) -> Plane {
    if width <= 1 || source.width == 0 || source.height == 0 {
        return source.clone();
    }
    let (w, h) = (source.width, source.height);
    let first = width / 2;
    let second = width - 1 - first;
    let mut plane = Plane::filled(w, h, 0.0);
    let limits = box_rows_twice(source, &mut plane.data, width, first, second, edge);
    let (x0, y0, x1, y1) = limits.unwrap_or((0, 0, w, h));
    let mut ring = vec![0.0f64; (width + 1) * (x1 - x0)];
    let down = BoxPass::new(width, first, edge);
    box_columns(&mut plane.data, w, h, down, (x0, x1), (y0, y1), &mut ring);
    // The first pass moved the rows that are not zero by up to its window.
    let (y0, y1) = match limits {
        Some(_) => ((y0 + first + 1).saturating_sub(width), (y1 + first).min(h)),
        None => (0, h),
    };
    let back = BoxPass::new(width, second, edge);
    box_columns(&mut plane.data, w, h, back, (x0, x1), (y0, y1), &mut ring);
    plane
}

/// [`tent_blur`] of a plane that is not needed afterwards: a blur too narrow to change anything
/// hands the plane back instead of a copy of it.
pub fn tent_blurred(source: Plane, width: usize, edge: f32) -> Plane {
    if width <= 1 || source.width == 0 || source.height == 0 {
        source
    } else {
        tent_blur(&source, width, edge)
    }
}

/// Blur width, in whole pixels, of a size the sheet's quality may have scaled to a fraction.
pub fn blur_width(size: f32) -> usize {
    if size.is_finite() && size > 0.0 {
        size.round() as usize
    } else {
        0
    }
}

const AXIAL: f32 = 1.0;
const DIAGONAL: f32 = std::f32::consts::SQRT_2;
const KNIGHT: f32 = 2.236_068;

/// Further than any distance on a sprite; marks a pixel no seed has reached.
pub const FAR: f32 = 1.0e9;

/// The smaller of a distance and what a step from a neighbour gives.
#[inline(always)]
fn nearer(best: f32, neighbour: f32, cost: f32) -> f32 {
    let candidate = neighbour + cost;
    if candidate < best {
        candidate
    } else {
        best
    }
}

/// Brings into `row` what the steps from the next row (`near`) and the one after it (`far`)
/// give. The seven steps are the same to the left and to the right, so the same code serves
/// the pass down the plane and the pass back up.
fn relax_from_rows(row: &mut [f32], near: &[f32], far: Option<&[f32]>) {
    let w = row.len();
    let at_rim = |row: &mut [f32], x: usize| {
        let mut best = row[x];
        best = nearer(best, near[x], AXIAL);
        if x >= 1 {
            best = nearer(best, near[x - 1], DIAGONAL);
        }
        if x + 1 < w {
            best = nearer(best, near[x + 1], DIAGONAL);
        }
        if x >= 2 {
            best = nearer(best, near[x - 2], KNIGHT);
        }
        if x + 2 < w {
            best = nearer(best, near[x + 2], KNIGHT);
        }
        if let Some(far) = far {
            if x >= 1 {
                best = nearer(best, far[x - 1], KNIGHT);
            }
            if x + 1 < w {
                best = nearer(best, far[x + 1], KNIGHT);
            }
        }
        row[x] = best;
    };
    // Two pixels from either rim every neighbour exists, and nothing has to be checked.
    let inner = w.saturating_sub(4);
    for x in (0..w.min(2)).chain(w.saturating_sub(2).max(2)..w) {
        at_rim(row, x);
    }
    if inner == 0 {
        return;
    }
    let out = &mut row[2..2 + inner];
    let (n0, n1, n2) = (&near[..inner], &near[1..1 + inner], &near[2..2 + inner]);
    let (n3, n4) = (&near[3..3 + inner], &near[4..4 + inner]);
    match far {
        Some(far) => {
            let (f1, f3) = (&far[1..1 + inner], &far[3..3 + inner]);
            for i in 0..inner {
                let mut best = out[i];
                best = nearer(best, n2[i], AXIAL);
                best = nearer(best, n1[i], DIAGONAL);
                best = nearer(best, n3[i], DIAGONAL);
                best = nearer(best, n0[i], KNIGHT);
                best = nearer(best, n4[i], KNIGHT);
                best = nearer(best, f1[i], KNIGHT);
                best = nearer(best, f3[i], KNIGHT);
                out[i] = best;
            }
        }
        None => {
            for i in 0..inner {
                let mut best = out[i];
                best = nearer(best, n2[i], AXIAL);
                best = nearer(best, n1[i], DIAGONAL);
                best = nearer(best, n3[i], DIAGONAL);
                best = nearer(best, n0[i], KNIGHT);
                best = nearer(best, n4[i], KNIGHT);
                out[i] = best;
            }
        }
    }
}

/// Spreads the smallest `seed + path length` over the plane, where a path is made of the steps of
/// a 5 x 5 chamfer. Seeds hold their own offset; every other pixel starts at [`FAR`].
///
/// One pass down the plane and one back up, each pixel taking the least of what its eight
/// neighbours of that pass give. A row first takes what the rows before it give, which does not
/// depend on the row itself, and then what each pixel's neighbour in the row gives.
pub fn chamfer(distance: &mut Plane) {
    let (w, h) = (distance.width, distance.height);
    if w == 0 || h == 0 {
        return;
    }
    let data = &mut distance.data;
    for y in 0..h {
        let (before, rest) = data.split_at_mut(y * w);
        let row = &mut rest[..w];
        if y >= 1 {
            let near = &before[(y - 1) * w..];
            let far = (y >= 2).then(|| &before[(y - 2) * w..(y - 1) * w]);
            relax_from_rows(row, near, far);
        }
        let mut previous = row[0];
        for value in &mut row[1..] {
            let candidate = previous + AXIAL;
            if candidate < *value {
                *value = candidate;
            }
            previous = *value;
        }
    }
    for y in (0..h).rev() {
        let (upto, after) = data.split_at_mut((y + 1) * w);
        let row = &mut upto[y * w..];
        if y + 1 < h {
            let near = &after[..w];
            let far = (y + 2 < h).then(|| &after[w..2 * w]);
            relax_from_rows(row, near, far);
        }
        let mut previous = row[w - 1];
        for value in row[..w - 1].iter_mut().rev() {
            let candidate = previous + AXIAL;
            if candidate < *value {
                *value = candidate;
            }
            previous = *value;
        }
    }
}

/// Distance from each pixel centre to the shape's edge, measured from outside: positive away
/// from the shape, down to -0.5 on a fully covered pixel that touches the edge. Pixels deep
/// inside the shape are not measured and read at most 0.5.
pub fn outside_distance(alpha: &Plane) -> Plane {
    let mut distance = Plane {
        width: alpha.width,
        height: alpha.height,
        data: alpha
            .data
            .iter()
            .map(|&a| if a > 0.0 { 0.5 - a } else { FAR })
            .collect(),
    };
    chamfer(&mut distance);
    distance
}

/// Distance from each pixel centre to the shape's edge, measured from inside: positive into the
/// shape. The rim of the plane counts as outside the shape.
pub fn inside_distance(alpha: &Plane) -> Plane {
    let (w, h) = (alpha.width, alpha.height);
    // One more pixel all around, empty, so that a shape touching the rim has an edge there.
    let mut padded = Plane::filled(w + 2, h + 2, -0.5);
    for y in 0..h {
        for x in 0..w {
            let a = alpha.data[y * w + x];
            padded.data[(y + 1) * (w + 2) + x + 1] = if a < 1.0 { a - 0.5 } else { FAR };
        }
    }
    chamfer(&mut padded);
    let mut distance = Plane::filled(w, h, 0.0);
    for y in 0..h {
        let row = (y + 1) * (w + 2) + 1;
        distance.data[y * w..(y + 1) * w].copy_from_slice(&padded.data[row..row + w]);
    }
    distance
}

/// Signed distance to the shape's edge: negative inside, positive outside.
pub fn signed_distance(alpha: &Plane, outside: &Plane, inside: &Plane) -> Plane {
    let data = alpha
        .data
        .iter()
        .zip(&outside.data)
        .zip(&inside.data)
        .map(|((&a, &out), &inn)| {
            if a >= 1.0 {
                -inn
            } else if a <= 0.0 {
                out
            } else {
                0.5 - a
            }
        })
        .collect();
    Plane {
        width: alpha.width,
        height: alpha.height,
        data,
    }
}

/// Coverage of the band of a distance field between `lo` and `hi`, antialiased over one pixel.
#[inline]
pub fn band(distance: f32, lo: f32, hi: f32) -> f32 {
    (hi - distance + 0.5).clamp(0.0, 1.0) * (distance - lo + 0.5).clamp(0.0, 1.0)
}

/// The shape grown by `grow` pixels (Spread), from its outside distance.
pub fn grown(outside: &Plane, grow: f32) -> Plane {
    outside.map(|distance| (grow + 0.5 - distance).clamp(0.0, 1.0))
}

/// The shape's complement grown by `grow` pixels into the shape (Choke), from its inside
/// distance.
pub fn choked(inside: &Plane, grow: f32) -> Plane {
    inside.map(|distance| (grow + 0.5 - distance).clamp(0.0, 1.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The blur, the shift and the distance pass written the plain way, one value at a time, as
    /// they were first written. The ones above must give the same values to the last bit.
    mod plain {
        use super::super::{Plane, AXIAL, DIAGONAL, KNIGHT};

        pub fn shifted(plane: &Plane, dx: isize, dy: isize, edge: f32) -> Plane {
            let mut out = Plane::filled(plane.width, plane.height, edge);
            for y in 0..plane.height as isize {
                let source_y = y - dy;
                if source_y < 0 || source_y >= plane.height as isize {
                    continue;
                }
                for x in 0..plane.width as isize {
                    let source_x = x - dx;
                    if source_x < 0 || source_x >= plane.width as isize {
                        continue;
                    }
                    out.data[y as usize * plane.width + x as usize] =
                        plane.data[source_y as usize * plane.width + source_x as usize];
                }
            }
            out
        }

        fn box_line(line: &[f32], out: &mut [f32], width: usize, left: usize, edge: f32) {
            let n = line.len();
            let mut prefix = vec![0.0f64; n + 1];
            for (index, &value) in line.iter().enumerate() {
                prefix[index + 1] = prefix[index] + f64::from(value);
            }
            let scale = 1.0 / width as f64;
            for (index, slot) in out.iter_mut().enumerate() {
                let start = index as isize - left as isize;
                let end = start + width as isize;
                let lo = start.clamp(0, n as isize) as usize;
                let hi = end.clamp(0, n as isize) as usize;
                let inside = hi.saturating_sub(lo);
                let sum = prefix[hi] - prefix[lo] + (width - inside) as f64 * f64::from(edge);
                *slot = (sum * scale) as f32;
            }
        }

        fn box_rows(plane: &mut Plane, width: usize, left: usize, edge: f32) {
            let w = plane.width;
            let mut out = vec![0.0f32; w];
            for row in plane.data.chunks_exact_mut(w) {
                box_line(row, &mut out, width, left, edge);
                row.copy_from_slice(&out);
            }
        }

        fn box_columns(plane: &mut Plane, width: usize, left: usize, edge: f32) {
            let (w, h) = (plane.width, plane.height);
            let mut line = vec![0.0f32; h];
            let mut out = vec![0.0f32; h];
            for x in 0..w {
                for y in 0..h {
                    line[y] = plane.data[y * w + x];
                }
                box_line(&line, &mut out, width, left, edge);
                for y in 0..h {
                    plane.data[y * w + x] = out[y];
                }
            }
        }

        pub fn tent_blur(source: &Plane, width: usize, edge: f32) -> Plane {
            let mut plane = source.clone();
            if width <= 1 || plane.width == 0 || plane.height == 0 {
                return plane;
            }
            let first = width / 2;
            let second = width - 1 - first;
            box_rows(&mut plane, width, first, edge);
            box_rows(&mut plane, width, second, edge);
            box_columns(&mut plane, width, first, edge);
            box_columns(&mut plane, width, second, edge);
            plane
        }

        pub fn chamfer(distance: &mut Plane) {
            let (w, h) = (distance.width as isize, distance.height as isize);
            const BEFORE: [(isize, isize, f32); 8] = [
                (-1, 0, AXIAL),
                (0, -1, AXIAL),
                (-1, -1, DIAGONAL),
                (1, -1, DIAGONAL),
                (-2, -1, KNIGHT),
                (2, -1, KNIGHT),
                (-1, -2, KNIGHT),
                (1, -2, KNIGHT),
            ];
            let width = distance.width;
            let data = &mut distance.data;
            let relax = |data: &mut [f32], x: isize, y: isize, sign: isize| {
                let index = y as usize * width + x as usize;
                let mut best = data[index];
                for &(dx, dy, cost) in &BEFORE {
                    let (nx, ny) = (x + dx * sign, y + dy * sign);
                    if nx < 0 || ny < 0 || nx >= w || ny >= h {
                        continue;
                    }
                    let candidate = data[ny as usize * width + nx as usize] + cost;
                    if candidate < best {
                        best = candidate;
                    }
                }
                data[index] = best;
            };
            for y in 0..h {
                for x in 0..w {
                    relax(data, x, y, 1);
                }
            }
            for y in (0..h).rev() {
                for x in (0..w).rev() {
                    relax(data, x, y, -1);
                }
            }
        }
    }

    /// A repeatable random number in [0, 1).
    struct Dice(u64);

    impl Dice {
        fn roll(&mut self) -> f32 {
            self.0 = self
                .0
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            ((self.0 >> 40) as f32) / (1u64 << 24) as f32
        }

        fn below(&mut self, limit: usize) -> usize {
            ((self.roll() * limit as f32) as usize).min(limit - 1)
        }
    }

    /// Planes of every kind a style blurs: noise, a soft blob that leaves rows and columns empty,
    /// a blob that touches the rim, and nothing at all.
    fn test_planes(dice: &mut Dice) -> Vec<Plane> {
        const SIZES: [(usize, usize); 12] = [
            (1, 1),
            (1, 6),
            (6, 1),
            (2, 2),
            (3, 7),
            (4, 4),
            (5, 9),
            (9, 5),
            (17, 13),
            (40, 23),
            (33, 64),
            (70, 41),
        ];
        let mut planes = Vec::new();
        for &(w, h) in &SIZES {
            let mut noise = Plane::filled(w, h, 0.0);
            for value in &mut noise.data {
                *value = if dice.roll() < 0.3 { 0.0 } else { dice.roll() };
            }
            planes.push(noise);
            for margin in [0usize, 1, 3] {
                let mut blob = Plane::filled(w, h, 0.0);
                for y in margin.min(h)..h.saturating_sub(margin) {
                    for x in margin.min(w)..w.saturating_sub(margin) {
                        let soft = (x + y) % 5 == 0;
                        blob.data[y * w + x] = if soft { dice.roll() } else { 1.0 };
                    }
                }
                // A hole, and a pixel of its own away from the rest.
                if w > 8 && h > 8 {
                    blob.data[(h / 2) * w + w / 2] = 0.0;
                    blob.data[w + 1] = 0.25;
                }
                planes.push(blob);
            }
            planes.push(Plane::filled(w, h, 0.0));
        }
        planes
    }

    fn bits(plane: &Plane) -> Vec<u32> {
        plane.data.iter().map(|value| value.to_bits()).collect()
    }

    #[test]
    fn rounding_without_the_library_is_the_library_rounding() {
        let mut dice = Dice(13);
        let mut values = vec![0.0f32, -0.0, f32::NAN, 255.0, 254.999_98, 1e-30];
        for whole in 0..=255u32 {
            let half = whole as f32 + 0.5;
            // The half itself and the values right beside it, where rounding turns.
            let beside = [half.to_bits() - 1, half.to_bits() + 1].map(f32::from_bits);
            values.extend([whole as f32, half, beside[0], beside[1]]);
            values.push(whole as f32 / 255.0 * 255.0);
        }
        for _ in 0..200_000 {
            values.push(dice.roll() * 255.0);
        }
        for value in values {
            assert_eq!(
                round_half_up(value).to_bits(),
                value.round().to_bits(),
                "{value:e}"
            );
        }
    }

    #[test]
    fn floor_without_the_library_is_the_library_floor() {
        let mut dice = Dice(17);
        let mut values = vec![0.0f32, -0.0, f32::NAN, f32::INFINITY, f32::NEG_INFINITY];
        // Around the size from which an `f32` has no fraction, and far past it.
        values.extend([
            8_388_607.5,
            -8_388_607.5,
            8_388_608.0,
            -8_388_609.0,
            3e9,
            -3e9,
            1e-30,
            -1e-30,
        ]);
        for whole in -300..=300i32 {
            let exact = whole as f32;
            let beside = [exact.to_bits().wrapping_sub(1), exact.to_bits() + 1].map(f32::from_bits);
            values.extend([exact, beside[0], beside[1]]);
        }
        for _ in 0..200_000 {
            values.push((dice.roll() - 0.5) * 20_000.0);
        }
        for value in values {
            assert_eq!(
                floor_exact(value).to_bits(),
                value.floor().to_bits(),
                "{value:e}"
            );
        }
    }

    #[test]
    fn blur_is_the_plain_blur_to_the_last_bit() {
        let mut dice = Dice(7);
        for plane in test_planes(&mut dice) {
            for width in [0usize, 1, 2, 3, 4, 5, 8, 13, 30, 90] {
                for edge in [0.0f32, 1.0, 0.25, -0.0] {
                    let fast = tent_blur(&plane, width, edge);
                    let slow = plain::tent_blur(&plane, width, edge);
                    assert_eq!(
                        bits(&fast),
                        bits(&slow),
                        "{} x {} width {width} edge {edge}",
                        plane.width,
                        plane.height
                    );
                }
            }
        }
    }

    #[test]
    fn blur_of_a_shape_far_from_the_rim_is_the_plain_blur() {
        // A small shape on a large canvas, as a shadow that falls far away has it: most rows and
        // columns are never worked on, and must still come out as zero.
        let mut dice = Dice(11);
        let mut plane = Plane::filled(120, 90, 0.0);
        for y in 30..41 {
            for x in 50..58 {
                plane.data[y * 120 + x] = dice.roll();
            }
        }
        // A zero that carries a sign is not "nothing": its row is worked on like any other.
        plane.data[80 * 120 + 5] = -0.0;
        for width in [2usize, 3, 7, 12, 29, 60, 200] {
            let fast = tent_blur(&plane, width, 0.0);
            assert_eq!(
                bits(&fast),
                bits(&plain::tent_blur(&plane, width, 0.0)),
                "width {width}"
            );
        }
    }

    #[test]
    fn shift_is_the_plain_shift() {
        let mut dice = Dice(3);
        for plane in test_planes(&mut dice) {
            let (w, h) = (plane.width as isize, plane.height as isize);
            let inside = [(0, 0), (1, 0), (0, -1), (-2, 3), (3, -2)];
            let past_the_rim = [(w, 0), (0, h), (-w, -h), (w + 3, 1), (-1, -h - 2)];
            for (dx, dy) in inside.into_iter().chain(past_the_rim) {
                for edge in [0.0f32, 1.0] {
                    assert_eq!(
                        bits(&plane.shifted(dx, dy, edge)),
                        bits(&plain::shifted(&plane, dx, dy, edge)),
                        "{w} x {h} by {dx}, {dy}"
                    );
                }
            }
        }
    }

    #[test]
    fn distances_are_the_plain_distances_to_the_last_bit() {
        let mut dice = Dice(5);
        for plane in test_planes(&mut dice) {
            // As both distances seed it: the shape's own pixels, and everything but them.
            for outside in [true, false] {
                let mut seeds = plane.clone();
                for value in &mut seeds.data {
                    let a = *value;
                    *value = match outside {
                        true if a > 0.0 => 0.5 - a,
                        false if a < 1.0 => a - 0.5,
                        _ => FAR,
                    };
                }
                let mut slow = seeds.clone();
                chamfer(&mut seeds);
                plain::chamfer(&mut slow);
                assert_eq!(
                    bits(&seeds),
                    bits(&slow),
                    "{} x {}",
                    plane.width,
                    plane.height
                );
            }
            // A few seeds of any value, scattered.
            let mut seeds = Plane::filled(plane.width, plane.height, FAR);
            for _ in 0..3 {
                let at = dice.below(seeds.data.len());
                seeds.data[at] = dice.roll() * 4.0 - 2.0;
            }
            let mut slow = seeds.clone();
            chamfer(&mut seeds);
            plain::chamfer(&mut slow);
            assert_eq!(bits(&seeds), bits(&slow));
        }
    }

    fn square(size: usize, margin: usize) -> Plane {
        let mut plane = Plane::filled(size, size, 0.0);
        for y in margin..size - margin {
            for x in margin..size - margin {
                plane.data[y * size + x] = 1.0;
            }
        }
        plane
    }

    #[test]
    fn blur_of_a_hard_edge_is_the_running_sum_of_a_triangle() {
        // The profile measured on Photoshop's drop shadow with Size 12: 1, 3, 6, 10 .. over 144.
        let size = 12;
        let mut plane = Plane::filled(80, 60, 0.0);
        for y in 0..60 {
            for x in 40..80 {
                plane.data[y * 80 + x] = 1.0;
            }
        }
        let blurred = tent_blur(&plane, size, 0.0);
        // Away from the right rim, where the plane itself ends.
        let rise: Vec<u32> = (0..60)
            .map(|x| (blurred.at(x, 30) * 144.0).round() as u32)
            .filter(|&value| value > 0 && value < 144)
            .collect();
        let expected: Vec<u32> = {
            let mut triangle: Vec<u32> = (1..=size as u32).collect();
            triangle.extend((1..size as u32).rev());
            let mut sum = 0;
            triangle
                .iter()
                .map(|step| {
                    sum += step;
                    sum
                })
                .filter(|&value| value < 144)
                .collect()
        };
        assert_eq!(rise, expected);
        assert_eq!(&expected[..6], &[1, 3, 6, 10, 15, 21]);
    }

    #[test]
    fn blur_keeps_the_total_and_stays_centred_for_odd_and_even_sizes() {
        for width in [2usize, 3, 4, 7, 12] {
            let mut plane = Plane::filled(41, 41, 0.0);
            plane.data[20 * 41 + 20] = 1.0;
            let blurred = tent_blur(&plane, width, 0.0);
            let total: f32 = blurred.data.iter().sum();
            assert!((total - 1.0).abs() < 1e-4, "width {width} total {total}");
            for offset in 1..width {
                let left = blurred.at(20 - offset, 20);
                let right = blurred.at(20 + offset, 20);
                assert!((left - right).abs() < 1e-6, "width {width} offset {offset}");
                let up = blurred.at(20, 20 - offset);
                assert!((left - up).abs() < 1e-6);
            }
            assert_eq!(blurred.at(20 + width, 20), 0.0);
        }
    }

    #[test]
    fn blur_reads_the_edge_value_outside_the_plane() {
        let plane = Plane::filled(20, 20, 1.0);
        let inside = tent_blur(&plane, 5, 1.0);
        assert!(inside.data.iter().all(|&value| (value - 1.0).abs() < 1e-6));
        let fading = tent_blur(&plane, 5, 0.0);
        assert!(fading.at(0, 0) < 0.5);
        assert!((fading.at(10, 10) - 1.0).abs() < 1e-6);
    }

    #[test]
    fn blur_of_width_zero_or_one_changes_nothing() {
        let plane = square(9, 3);
        assert_eq!(tent_blur(&plane, 0, 0.0), plane);
        assert_eq!(tent_blur(&plane, 1, 0.0), plane);
    }

    #[test]
    fn distance_steps_cost_one_root_two_and_root_five() {
        let mut plane = Plane::filled(9, 9, FAR);
        plane.data[4 * 9 + 4] = 0.0;
        chamfer(&mut plane);
        assert!((plane.at(7, 4) - 3.0).abs() < 1e-5);
        assert!((plane.at(6, 6) - 2.0 * DIAGONAL).abs() < 1e-5);
        assert!((plane.at(6, 5) - KNIGHT).abs() < 1e-5);
        assert!((plane.at(0, 0) - 4.0 * DIAGONAL).abs() < 1e-5);
    }

    #[test]
    fn a_hard_edge_runs_half_a_pixel_from_both_neighbours() {
        let shape = square(12, 4);
        let outside = outside_distance(&shape);
        let inside = inside_distance(&shape);
        let signed = signed_distance(&shape, &outside, &inside);
        assert!((signed.at(3, 6) - 0.5).abs() < 1e-5);
        assert!((signed.at(4, 6) + 0.5).abs() < 1e-5);
        assert!((signed.at(2, 6) - 1.5).abs() < 1e-5);
        assert!((signed.at(5, 6) + 1.5).abs() < 1e-5);
    }

    #[test]
    fn a_partly_covered_pixel_states_its_own_edge() {
        let mut shape = square(12, 4);
        // An antialiased column: a quarter covered.
        for y in 4..8 {
            shape.data[y * 12 + 3] = 0.25;
        }
        let outside = outside_distance(&shape);
        let inside = inside_distance(&shape);
        let signed = signed_distance(&shape, &outside, &inside);
        assert!((signed.at(3, 6) - 0.25).abs() < 1e-5);
        assert!((signed.at(2, 6) - 1.25).abs() < 1e-5);
        assert!((signed.at(4, 6) + 0.75).abs() < 1e-5);
    }

    #[test]
    fn a_shape_on_the_rim_has_an_inside_edge_there() {
        let shape = Plane::filled(6, 6, 1.0);
        let inside = inside_distance(&shape);
        assert!((inside.at(0, 3) - 0.5).abs() < 1e-5);
        assert!((inside.at(2, 3) - 2.5).abs() < 1e-5);
    }

    #[test]
    fn growing_by_nothing_returns_the_shape() {
        let mut shape = square(12, 4);
        shape.data[6 * 12 + 3] = 0.4;
        let outside = outside_distance(&shape);
        let same = grown(&outside, 0.0);
        for (a, b) in shape.data.iter().zip(&same.data) {
            assert!((a - b).abs() < 1e-5);
        }
        let inside = inside_distance(&shape);
        let complement = choked(&inside, 0.0);
        for (a, b) in shape.data.iter().zip(&complement.data) {
            assert!((1.0 - a - b).abs() < 1e-5);
        }
    }

    #[test]
    fn growing_adds_whole_pixels_and_cuts_the_corner() {
        let shape = square(20, 8);
        let outside = outside_distance(&shape);
        let wide = grown(&outside, 3.0);
        assert_eq!(wide.at(5, 10), 1.0);
        assert_eq!(wide.at(4, 10), 0.0);
        // Three pixels straight out are covered; the corner three out both ways is not.
        assert_eq!(wide.at(5, 5), 0.0);
        assert!(wide.at(6, 6) > 0.0);
    }

    #[test]
    fn band_covers_a_stroke_width_exactly() {
        let shape = square(20, 5);
        let outside = outside_distance(&shape);
        let inside = inside_distance(&shape);
        let signed = signed_distance(&shape, &outside, &inside);
        let row: Vec<f32> = (0..20).map(|x| band(signed.at(x, 10), 0.0, 3.0)).collect();
        assert_eq!(&row[1..6], &[0.0, 1.0, 1.0, 1.0, 0.0]);
        let inner: Vec<f32> = (0..20).map(|x| band(signed.at(x, 10), -2.0, 0.0)).collect();
        assert_eq!(&inner[4..8], &[0.0, 1.0, 1.0, 0.0]);
    }
}
