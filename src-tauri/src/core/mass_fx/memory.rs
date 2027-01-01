//! Keeps the memory of Mass FX within a limit, whatever the style asks for.
//!
//! A style can make a small frame very large: ten shadows can each fall 2000 pixels away. Two
//! limits hold for the preview and the run alike. [`DRAWING_BUDGET_BYTES`] is for the frames that
//! are being drawn, which take many times the memory of the finished picture.
//! [`MAX_STYLED_SHEET_PIXELS`] is for the finished frames of a sheet, which are all kept until the
//! sheet is packed.

use std::sync::{Condvar, Mutex, MutexGuard};

use crate::core::errors::AppError;

/// Most memory the frames that are drawn at the same time take together, and so the most a single
/// frame may take. A 100 x 100 icon with one shadow at the largest Distance and Size needs about
/// two thirds of it.
pub const DRAWING_BUDGET_BYTES: u64 = 512 * 1024 * 1024;

/// Most pixels of the styled frames of one sheet, and of all sheets that are styled at the same
/// time. A texture of 8192 x 8192 is the largest many graphics drivers load.
pub const MAX_STYLED_SHEET_PIXELS: u64 = 8192 * 8192;

/// What the user is told about a sheet that is over one of the limits.
pub const STYLE_TOO_LARGE_MESSAGE: &str = "This style needs too much memory. \
     Lower the Distance or Size of its effects, or switch some of them off.";

/// A sheet is over one of the limits with this style. Nothing of it was drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StyleTooLarge;

impl From<StyleTooLarge> for AppError {
    fn from(_: StyleTooLarge) -> Self {
        AppError::InvalidOperation(STYLE_TOO_LARGE_MESSAGE)
    }
}

/// Memory that is handed out in the order it is asked for, up to a budget.
///
/// Drawing a frame never waits for the thread pool, so whoever holds memory always finishes and a
/// thread of the pool may wait for it.
pub struct DrawingMemory {
    budget: u64,
    queue: Mutex<Queue>,
    changed: Condvar,
}

struct Queue {
    used: u64,
    next_ticket: u64,
    now_serving: u64,
}

/// The memory of every frame this process draws.
pub static DRAWING_MEMORY: DrawingMemory = DrawingMemory::new(DRAWING_BUDGET_BYTES);

impl DrawingMemory {
    pub const fn new(budget: u64) -> Self {
        Self {
            budget,
            queue: Mutex::new(Queue {
                used: 0,
                next_ticket: 0,
                now_serving: 0,
            }),
            changed: Condvar::new(),
        }
    }

    fn queue(&self) -> MutexGuard<'_, Queue> {
        self.queue
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Waits until `bytes` are free. They are given back when the result is dropped. More than the
    /// whole budget is counted as all of it.
    pub fn reserve(&self, bytes: u64) -> Reservation<'_> {
        let bytes = bytes.min(self.budget);
        let mut queue = self.queue();
        let ticket = queue.next_ticket;
        queue.next_ticket += 1;
        while queue.now_serving != ticket || queue.used + bytes > self.budget {
            queue = self
                .changed
                .wait(queue)
                .unwrap_or_else(|poisoned| poisoned.into_inner());
        }
        queue.now_serving += 1;
        queue.used += bytes;
        drop(queue);
        // There may be room for the next in line as well.
        self.changed.notify_all();
        Reservation {
            memory: self,
            bytes,
        }
    }
}

pub struct Reservation<'a> {
    memory: &'a DrawingMemory,
    bytes: u64,
}

impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        self.memory.queue().used -= self.bytes;
        self.memory.changed.notify_all();
    }
}

/// About how many pixels the `frames` of a sheet have once each of them has grown by `grow_x` and
/// `grow_y`. `sprite_pixels` is what they have together before; they are taken to be squares of
/// one size.
pub fn estimated_styled_pixels(frames: usize, sprite_pixels: u64, grow_x: u32, grow_y: u32) -> u64 {
    if frames == 0 {
        return 0;
    }
    let count = frames as f64;
    let side = (sprite_pixels as f64 / count).sqrt();
    (count * (side + f64::from(grow_x)) * (side + f64::from(grow_y))).ceil() as u64
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::thread;
    use std::time::Duration;

    #[test]
    fn what_is_drawn_at_once_never_exceeds_the_budget() {
        let memory = DrawingMemory::new(100);
        let (used, most) = (AtomicU64::new(0), AtomicU64::new(0));
        thread::scope(|scope| {
            for worker in 0..8u64 {
                let (memory, used, most) = (&memory, &used, &most);
                scope.spawn(move || {
                    for turn in 0..40u64 {
                        let bytes = 1 + (worker * 37 + turn * 53) % 100;
                        let _held = memory.reserve(bytes);
                        let now = used.fetch_add(bytes, Ordering::SeqCst) + bytes;
                        most.fetch_max(now, Ordering::SeqCst);
                        thread::sleep(Duration::from_micros(50));
                        used.fetch_sub(bytes, Ordering::SeqCst);
                    }
                });
            }
        });
        let most = most.load(Ordering::SeqCst);
        assert!(most <= 100, "{most} of 100 in use");
        assert_eq!(memory.queue().used, 0);
    }

    #[test]
    fn a_frame_over_the_budget_is_drawn_alone_and_does_not_wait_forever() {
        let memory = DrawingMemory::new(100);
        let held = memory.reserve(u64::MAX);
        assert_eq!(memory.queue().used, 100);
        drop(held);
        assert_eq!(memory.queue().used, 0);
    }

    #[test]
    fn a_large_frame_is_not_passed_over_by_small_ones_that_came_later() {
        let memory = DrawingMemory::new(100);
        let order = Mutex::new(Vec::new());
        let first = memory.reserve(60);
        let waiting = |tickets: u64| {
            while memory.queue().next_ticket < tickets {
                thread::sleep(Duration::from_millis(1));
            }
        };
        thread::scope(|scope| {
            scope.spawn(|| {
                let _held = memory.reserve(90);
                order.lock().unwrap().push("large");
            });
            waiting(2);
            scope.spawn(|| {
                // There is room for it now, but the large one is first.
                let _held = memory.reserve(20);
                order.lock().unwrap().push("small");
            });
            waiting(3);
            assert!(order.lock().unwrap().is_empty());
            drop(first);
        });
        assert_eq!(*order.lock().unwrap(), ["large", "small"]);
    }

    #[test]
    fn the_estimate_of_a_sheet_counts_what_every_frame_grows_by() {
        assert_eq!(estimated_styled_pixels(0, 0, 50, 50), 0);
        assert_eq!(estimated_styled_pixels(4, 4 * 100 * 100, 0, 0), 40_000);
        assert_eq!(
            estimated_styled_pixels(3, 3 * 100 * 100, 20, 300),
            3 * 120 * 400
        );
    }
}
