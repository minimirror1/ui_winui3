//! How far a long exchange has got, for a progress bar.
//!
//! One command is one request message and one response message, and `acc-link` cuts each into
//! fragments ("packets" on screen). Only [`XBeeService`](crate::XBeeService) sees them go by, so it
//! reports from there: once for every long message, whatever the command. Nothing here touches the
//! exchange itself.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use acc_link::session::Millis;

/// Messages of fewer fragments are over before a bar could be read, and are not reported.
pub const MIN_FRAGMENTS: usize = 3;

/// Least time between two reports of one message. The last fragment is reported regardless.
pub const MIN_REPORT_INTERVAL_MS: u64 = 100;

/// Which of the exchange's two messages is moving.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProgressDirection {
    /// The request, to the device.
    Tx,
    /// Its response.
    Rx,
}

/// One report. The first of an exchange is also its start.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExchangeProgress {
    /// The same for every report of one exchange, and different for each exchange.
    pub id: u32,
    /// The device asked.
    pub device_id: u8,
    /// Raw command byte of the request.
    pub cmd: u8,
    /// Which message `done` and `total` count.
    pub direction: ProgressDirection,
    /// Fragments sent, or received and stored.
    pub done: usize,
    /// Fragments the message has.
    pub total: usize,
    /// `None` while it runs. The last report says whether the device answered with success.
    pub succeeded: Option<bool>,
}

/// Receives the reports, on the thread that runs the exchange: it must not block.
pub type ProgressObserver = Arc<dyn Fn(ExchangeProgress) + Send + Sync>;

/// The exchange being watched.
struct Watched {
    device_id: u8,
    cmd: u8,
    /// Where it has got to and when that was last reported, once there was something to report.
    latest: Option<(ExchangeProgress, Millis)>,
}

/// Turns fragment counts into throttled reports.
#[derive(Default)]
pub(crate) struct ProgressReporter {
    observer: Option<ProgressObserver>,
    watched: Option<Watched>,
}

impl ProgressReporter {
    pub(crate) fn set_observer(&mut self, observer: ProgressObserver) {
        self.observer = Some(observer);
    }

    /// Watches the exchange that is about to start, until [`ProgressReporter::end`].
    pub(crate) fn begin(&mut self, device_id: u8, cmd: u8) {
        self.watched = self.observer.is_some().then_some(Watched {
            device_id,
            cmd,
            latest: None,
        });
    }

    pub(crate) fn is_watching(&self) -> bool {
        self.watched.is_some()
    }

    /// `done` of a message's `total` fragments have moved. A count that does not grow (a message
    /// being repeated) is not news.
    pub(crate) fn moved(
        &mut self,
        direction: ProgressDirection,
        done: usize,
        total: usize,
        now: Millis,
    ) {
        let (Some(observer), Some(watched)) = (&self.observer, &mut self.watched) else {
            return;
        };
        if total < MIN_FRAGMENTS {
            return;
        }
        let previous = watched.latest;
        let same_message = previous.filter(|(latest, _)| latest.direction == direction);
        if same_message.is_some_and(|(latest, _)| done <= latest.done) {
            return;
        }
        let progress = ExchangeProgress {
            id: previous.map_or_else(next_id, |(latest, _)| latest.id),
            device_id: watched.device_id,
            cmd: watched.cmd,
            direction,
            done,
            total,
            succeeded: None,
        };
        let too_soon = same_message
            .filter(|(_, at)| done < total && now.saturating_sub(*at) < MIN_REPORT_INTERVAL_MS);
        if let Some((_, at)) = too_soon {
            watched.latest = Some((progress, at));
            return;
        }
        watched.latest = Some((progress, now));
        observer(progress);
    }

    /// The exchange is over. Reported if any of it was.
    pub(crate) fn end(&mut self, succeeded: bool) {
        let Some((latest, _)) = self.watched.take().and_then(|watched| watched.latest) else {
            return;
        };
        if let Some(observer) = &self.observer {
            observer(ExchangeProgress {
                done: if succeeded { latest.total } else { latest.done },
                succeeded: Some(succeeded),
                ..latest
            });
        }
    }
}

/// Counted for the process: a reconnect builds a new service, whose ids must not repeat.
fn next_id() -> u32 {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;

    fn reporter() -> (ProgressReporter, Arc<Mutex<Vec<ExchangeProgress>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let mut reporter = ProgressReporter::default();
        let sink = Arc::clone(&seen);
        reporter.set_observer(Arc::new(move |progress| {
            sink.lock().unwrap().push(progress)
        }));
        (reporter, seen)
    }

    #[test]
    fn reports_at_most_one_per_interval_plus_the_last_fragment() {
        let (mut reporter, seen) = reporter();
        reporter.begin(3, 0x21);
        for done in 1..=50 {
            reporter.moved(ProgressDirection::Rx, done, 50, done as u64 * 15);
        }
        let counts: Vec<usize> = seen.lock().unwrap().iter().map(|p| p.done).collect();
        assert_eq!(counts, [1, 8, 15, 22, 29, 36, 43, 50]);
    }

    #[test]
    fn a_message_of_two_fragments_reports_nothing_not_even_its_end() {
        let (mut reporter, seen) = reporter();
        reporter.begin(3, 0x21);
        reporter.moved(ProgressDirection::Tx, 1, 2, 0);
        reporter.moved(ProgressDirection::Tx, 2, 2, 500);
        reporter.end(true);
        assert!(seen.lock().unwrap().is_empty());
    }

    #[test]
    fn a_repeated_message_never_moves_backwards() {
        let (mut reporter, seen) = reporter();
        reporter.begin(3, 0x22);
        for (at, done) in [(0, 1), (200, 2), (400, 1), (600, 2), (800, 3)] {
            reporter.moved(ProgressDirection::Tx, done, 4, at);
        }
        let counts: Vec<usize> = seen.lock().unwrap().iter().map(|p| p.done).collect();
        assert_eq!(counts, [1, 2, 3]);
    }

    #[test]
    fn a_failed_exchange_ends_where_it_stopped_and_the_next_has_another_id() {
        let (mut reporter, seen) = reporter();
        reporter.begin(3, 0x21);
        reporter.moved(ProgressDirection::Rx, 1, 10, 0);
        reporter.moved(ProgressDirection::Rx, 2, 10, 10);
        reporter.end(false);
        reporter.begin(3, 0x21);
        reporter.moved(ProgressDirection::Rx, 1, 10, 20);
        let seen = seen.lock().unwrap();
        assert_eq!((seen[1].done, seen[1].succeeded), (2, Some(false)));
        assert_eq!(seen[0].id, seen[1].id);
        assert_ne!(seen[1].id, seen[2].id);
    }

    #[test]
    fn nothing_is_reported_outside_a_watched_exchange() {
        let (mut reporter, seen) = reporter();
        reporter.moved(ProgressDirection::Tx, 5, 10, 0);
        reporter.end(true);
        assert!(seen.lock().unwrap().is_empty());
    }
}
