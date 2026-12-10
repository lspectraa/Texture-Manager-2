//! Rate limit for progress events sent to the webview (PERF-04).
//!
//! Tools report progress once per sprite, from several worker threads, through one shared
//! callback lock. Emitting a Tauri event for each of them (JSON serialize + main-thread dispatch)
//! while that lock is held made the lock a choke point and flooded the webview with up to ~10⁴
//! events per second. [`ProgressThrottle`] forwards at most one ordinary event per
//! [`PROGRESS_EMIT_INTERVAL`], but always forwards the first event, every "must send" event
//! (a finished sheet / unit, the end of a run or phase) and, through [`ProgressThrottle::flush`],
//! the last suppressed event so the bar always ends on its final value.
//!
//! The clock is passed in (`now`) so the rules can be unit-tested without sleeping.

use std::time::{Duration, Instant};

use crate::core::pack_installer::PackInstallProgress;
use crate::core::report::OperationProgress;

/// Minimum time between two ordinary progress events (≤ 20 per second). Decision for PERF-04.
pub const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(50);

/// Decides which progress payloads are forwarded. `must_send(last_sent, next)` marks events
/// that bypass the interval.
pub struct ProgressThrottle<P> {
    interval: Duration,
    must_send: fn(&P, &P) -> bool,
    last_sent: Option<(Instant, P)>,
    pending: Option<P>,
}

impl<P: Clone> ProgressThrottle<P> {
    pub fn new(interval: Duration, must_send: fn(&P, &P) -> bool) -> Self {
        Self {
            interval,
            must_send,
            last_sent: None,
            pending: None,
        }
    }

    /// Offer one progress event at time `now`. Returns the payload to emit now, or `None` when
    /// it is suppressed (it is then kept as the pending value for [`Self::flush`]).
    pub fn offer(&mut self, now: Instant, progress: P) -> Option<P> {
        let forward = match &self.last_sent {
            None => true,
            Some((sent_at, last)) => {
                now.saturating_duration_since(*sent_at) >= self.interval
                    || (self.must_send)(last, &progress)
            }
        };
        if forward {
            self.pending = None;
            self.last_sent = Some((now, progress.clone()));
            Some(progress)
        } else {
            self.pending = Some(progress);
            None
        }
    }

    /// The last suppressed payload, if the most recent offer was suppressed. Call once the work
    /// has finished so the final value is always shown.
    pub fn flush(&mut self, now: Instant) -> Option<P> {
        let pending = self.pending.take()?;
        self.last_sent = Some((now, pending.clone()));
        Some(pending)
    }
}

/// `operation-progress`: a gamesheet finished (`plists_completed` changed), or the sprite count
/// reached its total for the first time in this phase (a new total counts as a new phase).
pub fn operation_progress_must_send(last: &OperationProgress, next: &OperationProgress) -> bool {
    let sheet_done = next.plists_completed != last.plists_completed;
    let reached_end = next.sprites_completed >= next.sprites_total
        && (last.sprites_completed < last.sprites_total
            || last.sprites_total != next.sprites_total);
    sheet_done || reached_end
}

/// `pack-install-progress`: a new unit started (the previous one is done), or the count reached
/// its total for the first time.
pub fn pack_install_progress_must_send(
    last: &PackInstallProgress,
    next: &PackInstallProgress,
) -> bool {
    let unit_changed = next.unit_id != last.unit_id;
    let reached_end =
        next.completed >= next.total && (last.completed < last.total || last.total != next.total);
    unit_changed || reached_end
}

#[cfg(test)]
mod tests {
    use super::*;

    fn op(sheet: &str, sprites: u32, total: u32, plists: u32) -> OperationProgress {
        OperationProgress {
            gamesheet_name: sheet.to_string(),
            sprites_completed: sprites,
            sprites_total: total,
            plists_completed: plists,
            plists_total: 10,
        }
    }

    fn unit(id: &str, completed: u32, total: u32) -> PackInstallProgress {
        PackInstallProgress {
            unit_id: id.to_string(),
            label: id.to_string(),
            completed,
            total,
        }
    }

    fn ms(base: Instant, millis: u64) -> Instant {
        base + Duration::from_millis(millis)
    }

    fn op_throttle() -> ProgressThrottle<OperationProgress> {
        ProgressThrottle::new(PROGRESS_EMIT_INTERVAL, operation_progress_must_send)
    }

    #[test]
    fn interval_is_fifty_milliseconds() {
        assert_eq!(PROGRESS_EMIT_INTERVAL, Duration::from_millis(50));
    }

    #[test]
    fn first_event_is_always_sent() {
        let base = Instant::now();
        let mut throttle = op_throttle();
        assert_eq!(
            throttle.offer(base, op("a", 1, 100, 0)),
            Some(op("a", 1, 100, 0))
        );
    }

    #[test]
    fn ordinary_events_are_sent_at_most_once_per_interval() {
        let base = Instant::now();
        let mut throttle = op_throttle();
        let mut sent_at: Vec<u64> = Vec::new();
        // 1,000 sprite events, one per millisecond, same sheet, never reaching the total.
        for i in 0..1_000_u64 {
            if throttle
                .offer(ms(base, i), op("a", i as u32 + 1, 5_000, 0))
                .is_some()
            {
                sent_at.push(i);
            }
        }
        assert_eq!(sent_at.first(), Some(&0));
        assert!(sent_at.windows(2).all(|pair| pair[1] - pair[0] >= 50));
        assert_eq!(sent_at.len(), 20); // 0, 50, 100, …, 950
    }

    #[test]
    fn sheet_done_events_are_always_sent() {
        let base = Instant::now();
        let mut throttle = op_throttle();
        assert!(throttle.offer(ms(base, 0), op("a", 1, 100, 0)).is_some());
        assert!(throttle.offer(ms(base, 1), op("a", 2, 100, 0)).is_none());
        // Sheet `a` finished 2 ms after the last sent event: forwarded anyway.
        assert_eq!(
            throttle.offer(ms(base, 2), op("a", 3, 100, 1)),
            Some(op("a", 3, 100, 1))
        );
        assert!(throttle.offer(ms(base, 3), op("b", 4, 100, 1)).is_none());
        assert!(throttle.offer(ms(base, 4), op("b", 5, 100, 2)).is_some());
    }

    #[test]
    fn reaching_the_total_is_sent_immediately_once() {
        let base = Instant::now();
        let mut throttle = op_throttle();
        assert!(throttle.offer(ms(base, 0), op("a", 98, 100, 0)).is_some());
        assert!(throttle.offer(ms(base, 1), op("a", 99, 100, 0)).is_none());
        assert!(throttle.offer(ms(base, 2), op("a", 100, 100, 0)).is_some());
        // Further events stuck at the (clamped) total are throttled again.
        assert!(throttle.offer(ms(base, 3), op("b", 100, 100, 0)).is_none());
        // A new phase with a new total that is already complete is sent.
        assert!(throttle.offer(ms(base, 4), op("c", 7, 7, 0)).is_some());
    }

    #[test]
    fn flush_returns_the_last_suppressed_event_only() {
        let base = Instant::now();
        let mut throttle = op_throttle();
        assert!(throttle.offer(ms(base, 0), op("a", 1, 100, 0)).is_some());
        assert!(throttle.offer(ms(base, 1), op("a", 2, 100, 0)).is_none());
        assert!(throttle.offer(ms(base, 2), op("a", 3, 100, 0)).is_none());
        assert_eq!(throttle.flush(ms(base, 3)), Some(op("a", 3, 100, 0)));
        assert_eq!(throttle.flush(ms(base, 4)), None);

        // Nothing pending when the last offer was forwarded.
        let mut throttle = op_throttle();
        assert!(throttle.offer(ms(base, 0), op("a", 1, 100, 0)).is_some());
        assert_eq!(throttle.flush(ms(base, 1)), None);

        // Nothing at all offered.
        let mut throttle = op_throttle();
        assert_eq!(throttle.flush(base), None);
    }

    #[test]
    fn pack_install_unit_change_and_end_are_always_sent() {
        let base = Instant::now();
        let mut throttle =
            ProgressThrottle::new(PROGRESS_EMIT_INTERVAL, pack_install_progress_must_send);
        assert!(throttle.offer(ms(base, 0), unit("icons", 0, 3)).is_some());
        assert!(throttle.offer(ms(base, 1), unit("icons", 0, 3)).is_none());
        assert!(throttle.offer(ms(base, 2), unit("sfx", 1, 3)).is_some());
        assert!(throttle.offer(ms(base, 3), unit("sfx", 2, 3)).is_none());
        assert!(throttle.offer(ms(base, 4), unit("sfx", 3, 3)).is_some());
        assert!(throttle.offer(ms(base, 5), unit("sfx", 3, 3)).is_none());
        assert_eq!(throttle.flush(ms(base, 6)), Some(unit("sfx", 3, 3)));
    }

    /// Random multi-sheet streams: every forwarded event is the first one, a must-send event or
    /// at least one interval after the previous forwarded event; every must-send event is
    /// forwarded; with the flush, the last value the webview sees is the last value offered.
    #[test]
    fn random_streams_follow_the_throttle_rules() {
        let mut state = 0x9e37_79b9_7f4a_7c15_u64;
        let mut next = move |bound: u64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state % bound
        };
        for _ in 0..200 {
            let base = Instant::now();
            let mut throttle = op_throttle();
            let total = 1 + next(3_000) as u32;
            let (mut now, mut sprites, mut plists) = (0_u64, 0_u32, 0_u32);
            let mut last_forwarded: Option<(u64, OperationProgress)> = None;
            let mut last_offered = None;
            for _ in 0..next(2_000) {
                now += next(4);
                sprites = (sprites + 1).min(total);
                if next(40) == 0 {
                    plists += 1;
                }
                let event = op("s", sprites, total, plists);
                let must = last_forwarded
                    .as_ref()
                    .map(|(_, last)| operation_progress_must_send(last, &event))
                    .unwrap_or(true);
                let forwarded = throttle.offer(ms(base, now), event.clone());
                if must {
                    assert_eq!(forwarded.as_ref(), Some(&event));
                }
                if let Some(sent) = forwarded {
                    if let Some((at, _)) = &last_forwarded {
                        assert!(must || now - at >= 50);
                    }
                    last_forwarded = Some((now, sent));
                }
                last_offered = Some(event);
            }
            if let Some(flushed) = throttle.flush(ms(base, now)) {
                last_forwarded = Some((now, flushed));
            }
            assert_eq!(last_forwarded.map(|(_, event)| event), last_offered);
        }
    }
}
