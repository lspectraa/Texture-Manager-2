//! The two measurements every effect is built from: Photoshop's blur and its distance to an edge.
//!
//! Both were measured on Photoshop's own renders (see `docs/app/architecture.md`, Mass FX):
//!
//! - "Size" blurs with two passes of a box filter that is `size` pixels wide, on each axis. The
//!   kernel of one axis is the triangle 1, 2 .. size .. 2, 1 over size squared.
//! - Spread, Choke, Precise glows and strokes measure distance with a 5 x 5 chamfer whose steps
//!   cost 1, the square root of 2 and the square root of 5. A partly covered pixel states where
//!   the edge runs inside it: `0.5 - alpha` from its centre.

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

    /// This plane moved by whole pixels; what moves in from outside reads `edge`.
    pub fn shifted(&self, dx: isize, dy: isize, edge: f32) -> Plane {
        if dx == 0 && dy == 0 {
            return self.clone();
        }
        let mut out = Plane::filled(self.width, self.height, edge);
        for y in 0..self.height as isize {
            let source_y = y - dy;
            if source_y < 0 || source_y >= self.height as isize {
                continue;
            }
            for x in 0..self.width as isize {
                let source_x = x - dx;
                if source_x < 0 || source_x >= self.width as isize {
                    continue;
                }
                out.data[y as usize * self.width + x as usize] =
                    self.data[source_y as usize * self.width + source_x as usize];
            }
        }
        out
    }
}

/// One box pass along a line: `out[i]` is the mean of `width` values of `line` starting `left`
/// before `i`. Values outside the line read `edge`.
fn box_line(line: &[f32], out: &mut [f32], prefix: &mut [f64], width: usize, left: usize, edge: f32) {
    let n = line.len();
    prefix[0] = 0.0;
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
    let mut prefix = vec![0.0f64; w + 1];
    for row in plane.data.chunks_exact_mut(w) {
        box_line(row, &mut out, &mut prefix, width, left, edge);
        row.copy_from_slice(&out);
    }
}

fn box_columns(plane: &mut Plane, width: usize, left: usize, edge: f32) {
    let (w, h) = (plane.width, plane.height);
    let mut line = vec![0.0f32; h];
    let mut out = vec![0.0f32; h];
    let mut prefix = vec![0.0f64; h + 1];
    for x in 0..w {
        for y in 0..h {
            line[y] = plane.data[y * w + x];
        }
        box_line(&line, &mut out, &mut prefix, width, left, edge);
        for y in 0..h {
            plane.data[y * w + x] = out[y];
        }
    }
}

/// Photoshop's blur for a Size of `width` pixels. Everything outside the plane reads `edge`.
///
/// An even box has no middle pixel, so its two passes lean opposite ways and the pair is
/// centred again.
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

/// Spreads the smallest `seed + path length` over the plane, where a path is made of the steps of
/// a 5 x 5 chamfer. Seeds hold their own offset; every other pixel starts at [`FAR`].
pub fn chamfer(distance: &mut Plane) {
    let (w, h) = (distance.width as isize, distance.height as isize);
    if w == 0 || h == 0 {
        return;
    }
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
