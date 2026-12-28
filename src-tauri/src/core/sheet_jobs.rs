//! Runs one job per game sheet with a limit on how many sheets are in memory at once.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;

use rayon::prelude::*;

use crate::core::errors::AppError;

/// Sheets up to this many pixels (512 x 512: every icon sheet) are grouped.
const SMALL_SHEET_PIXELS: u64 = 512 * 512;
/// Pixels of one group of small sheets, about the memory of one mid-size sheet.
const GROUP_PIXELS: u64 = 2048 * 2048;
/// Small sheets per group, so that a cancelled run stops soon.
const GROUP_SHEETS: usize = 64;
/// Upper bound of the "sheets at once" setting.
const MAX_CONCURRENCY: u32 = 64;

/// Runs `work` for every job and returns the results in job order. The number in front of each
/// job is the size of its decoded sheet in pixels.
///
/// At most `concurrency` sheets are worked on at once. A group of small sheets counts as one
/// sheet and runs on the shared thread pool: a pack can hold thousands of icon sheets that are
/// far too small to keep a processor busy one by one.
///
/// Half of the workers start with the largest sheets and half with the smallest, so heavy sheets
/// start early and never all at the same time.
pub fn run_sheet_jobs<J, R>(
    jobs: Vec<(u64, J)>,
    concurrency: u32,
    cancel: &AtomicBool,
    work: impl Fn(J) -> R + Sync,
) -> Result<Vec<R>, AppError>
where
    J: Send,
    R: Send,
{
    let results: Mutex<Vec<Option<R>>> = Mutex::new(jobs.iter().map(|_| None).collect());
    let queue = Mutex::new(group_small_jobs(jobs));
    let run_worker = |largest_first: bool| -> Result<(), AppError> {
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err(AppError::Cancelled);
            }
            let group = {
                let mut queue = queue.lock().unwrap();
                if largest_first {
                    queue.pop_back()
                } else {
                    queue.pop_front()
                }
            };
            let Some(group) = group else {
                return Ok(());
            };
            let finished = run_group(group, cancel, &work)?;
            let mut results = results.lock().unwrap();
            for (index, result) in finished {
                results[index] = Some(result);
            }
        }
    };

    let worker_count = concurrency.clamp(1, MAX_CONCURRENCY) as usize;
    let largest_first_count = worker_count.div_ceil(2);
    let run_worker = &run_worker;
    thread::scope(|scope| {
        let workers: Vec<_> = (0..worker_count)
            .map(|worker| scope.spawn(move || run_worker(worker < largest_first_count)))
            .collect();
        for worker in workers {
            worker.join().map_err(|_| {
                AppError::IoError("weighted job queue worker thread panicked".to_string())
            })??;
        }
        Ok::<(), AppError>(())
    })?;
    Ok(results
        .into_inner()
        .unwrap()
        .into_iter()
        .flatten()
        .collect())
}

/// Jobs that run together, each with its position in the job list.
type Group<J> = Vec<(usize, J)>;

fn run_group<J, R>(
    group: Group<J>,
    cancel: &AtomicBool,
    work: &(impl Fn(J) -> R + Sync),
) -> Result<Vec<(usize, R)>, AppError>
where
    J: Send,
    R: Send,
{
    let run = |(index, job)| {
        if cancel.load(Ordering::Relaxed) {
            return Err(AppError::Cancelled);
        }
        Ok((index, work(job)))
    };
    if group.len() == 1 {
        return group.into_iter().map(run).collect();
    }
    group.into_par_iter().with_max_len(1).map(run).collect()
}

/// Smallest group first.
fn group_small_jobs<J>(jobs: Vec<(u64, J)>) -> VecDeque<Group<J>> {
    let mut groups: Vec<(u64, Group<J>)> = Vec::new();
    let mut small: (u64, Group<J>) = (0, Vec::new());
    for (index, (pixels, job)) in jobs.into_iter().enumerate() {
        if pixels > SMALL_SHEET_PIXELS {
            groups.push((pixels, vec![(index, job)]));
            continue;
        }
        if small.0 + pixels > GROUP_PIXELS || small.1.len() == GROUP_SHEETS {
            groups.push(std::mem::take(&mut small));
        }
        small.0 += pixels;
        small.1.push((index, job));
    }
    if !small.1.is_empty() {
        groups.push(small);
    }
    groups.sort_by_key(|(pixels, _)| *pixels);
    groups.into_iter().map(|(_, group)| group).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn results_come_back_in_job_order() {
        let jobs: Vec<(u64, usize)> = (0..500)
            .map(|index| ((index as u64 * 7919) % 900_000, index))
            .collect();
        for concurrency in [0, 1, 2, 5, 200] {
            let results =
                run_sheet_jobs(jobs.clone(), concurrency, &AtomicBool::new(false), |job| {
                    job * 3
                })
                .expect("run");
            assert_eq!(results, (0..500).map(|index| index * 3).collect::<Vec<_>>());
        }
        let none: Vec<(u64, usize)> = Vec::new();
        assert!(run_sheet_jobs(none, 5, &AtomicBool::new(false), |job| job)
            .expect("run")
            .is_empty());
    }

    #[test]
    fn large_sheets_stay_within_the_limit() {
        let running = AtomicUsize::new(0);
        let most = AtomicUsize::new(0);
        let jobs: Vec<(u64, ())> = (0..12).map(|_| (SMALL_SHEET_PIXELS + 1, ())).collect();
        run_sheet_jobs(jobs, 3, &AtomicBool::new(false), |()| {
            let now = running.fetch_add(1, Ordering::SeqCst) + 1;
            most.fetch_max(now, Ordering::SeqCst);
            thread::sleep(std::time::Duration::from_millis(3));
            running.fetch_sub(1, Ordering::SeqCst);
        })
        .expect("run");
        assert!(most.load(Ordering::SeqCst) <= 3);
    }

    #[test]
    fn small_sheets_are_grouped_within_the_pixel_and_count_limits() {
        let mut jobs: Vec<(u64, u32)> = vec![(GROUP_PIXELS * 3, 0)];
        jobs.extend((1..=200).map(|index| (100, index)));
        jobs.extend((201..=240).map(|index| (SMALL_SHEET_PIXELS, index)));
        let groups = group_small_jobs(jobs);
        assert_eq!(groups.iter().map(Vec::len).sum::<usize>(), 241);
        assert_eq!(groups.back().map(Vec::len), Some(1));
        for group in &groups {
            assert!(group.len() <= GROUP_SHEETS);
            let pixels: u64 = group
                .iter()
                .map(|(index, _)| {
                    if *index <= 200 {
                        100
                    } else {
                        SMALL_SHEET_PIXELS
                    }
                })
                .sum();
            assert!(group.len() == 1 || pixels <= GROUP_PIXELS);
        }
    }

    #[test]
    fn a_cancelled_run_reports_it() {
        let cancel = AtomicBool::new(false);
        let started = AtomicUsize::new(0);
        let jobs: Vec<(u64, ())> = (0..2_000).map(|_| (10, ())).collect();
        let outcome = run_sheet_jobs(jobs, 2, &cancel, |()| {
            started.fetch_add(1, Ordering::Relaxed);
            cancel.store(true, Ordering::Relaxed);
        });
        assert!(matches!(outcome, Err(AppError::Cancelled)));
        assert!(started.load(Ordering::Relaxed) < 2_000);
    }
}
