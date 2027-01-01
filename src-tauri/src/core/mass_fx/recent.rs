//! Keeps what was last built from a few settings, for the next sprite that asks for the same.
//!
//! A gradient's ramp and a contour's curve take longer to build than a small sprite takes to
//! draw, and every sprite of a run asks for the same ones. A table is built from its settings
//! alone, so the one that is kept is the one that would be built again.

use std::sync::{Arc, Mutex, MutexGuard};

/// How many tables of one kind are kept. A style has a few gradients and contours; while a
/// slider is dragged every step asks for a new one and the oldest make room.
pub const RECENT_TABLES_MAX: usize = 32;

/// The tables last asked for, the latest first.
pub struct Recent<K, V> {
    kept: Mutex<Vec<(K, Arc<V>)>>,
}

impl<K: PartialEq + Clone, V> Recent<K, V> {
    pub const fn new() -> Self {
        Self {
            kept: Mutex::new(Vec::new()),
        }
    }

    fn kept(&self) -> MutexGuard<'_, Vec<(K, Arc<V>)>> {
        // A table is whole before it is put in, so what a thread that panicked left is sound.
        self.kept
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The table of `key`: the one that is kept, or else what `build` makes of it.
    pub fn get_or_build(&self, key: &K, build: impl FnOnce() -> V) -> Arc<V> {
        if let Some(found) = self.find(key) {
            return found;
        }
        // Built outside the lock: the other threads go on drawing meanwhile.
        let built = Arc::new(build());
        let mut kept = self.kept();
        if let Some((_, found)) = kept.iter().find(|(known, _)| known == key) {
            // Another thread was quicker. Both built the same table.
            return Arc::clone(found);
        }
        kept.insert(0, (key.clone(), Arc::clone(&built)));
        kept.truncate(RECENT_TABLES_MAX);
        built
    }

    fn find(&self, key: &K) -> Option<Arc<V>> {
        let mut kept = self.kept();
        let position = kept.iter().position(|(known, _)| known == key)?;
        // What is asked for stays; what is not moves toward the end and out.
        kept[..=position].rotate_right(1);
        Some(Arc::clone(&kept[0].1))
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.kept().len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn a_table_is_built_once_and_handed_out_again() {
        let recent: Recent<u32, String> = Recent::new();
        let built = AtomicUsize::new(0);
        let make = |key: u32| {
            recent.get_or_build(&key, || {
                built.fetch_add(1, Ordering::SeqCst);
                format!("table {key}")
            })
        };
        let first = make(7);
        let again = make(7);
        assert_eq!(*first, "table 7");
        assert!(Arc::ptr_eq(&first, &again));
        assert_eq!(*make(8), "table 8");
        assert_eq!(built.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn the_tables_asked_for_longest_ago_make_room() {
        let recent: Recent<usize, usize> = Recent::new();
        for key in 0..RECENT_TABLES_MAX {
            recent.get_or_build(&key, || key);
        }
        // The first is asked for again, so the second is now the oldest.
        recent.get_or_build(&0, || unreachable!("still kept"));
        recent.get_or_build(&RECENT_TABLES_MAX, || RECENT_TABLES_MAX);
        assert_eq!(recent.len(), RECENT_TABLES_MAX);
        let mut rebuilt = false;
        recent.get_or_build(&0, || unreachable!("asked for lately"));
        recent.get_or_build(&1, || {
            rebuilt = true;
            1
        });
        assert!(rebuilt, "the oldest table was dropped");
    }

    #[test]
    fn threads_that_ask_together_get_the_same_values() {
        let recent: Recent<u32, Vec<u32>> = Recent::new();
        std::thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    for turn in 0..200u32 {
                        let key = turn % 40;
                        let table = recent.get_or_build(&key, || vec![key; 16]);
                        assert!(table.iter().all(|&value| value == key));
                    }
                });
            }
        });
        assert!(recent.len() <= RECENT_TABLES_MAX);
    }
}
