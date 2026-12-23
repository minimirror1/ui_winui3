//! The clock the live serial service runs on: the wall clock, which a test can replace with a
//! virtual one.

#[cfg(not(test))]
pub(crate) type AppClock = acc_xbee::SystemClock;
#[cfg(test)]
pub(crate) use virtual_time::AppClock;

#[cfg(test)]
mod virtual_time {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use acc_xbee::{Clock, SystemClock};

    /// [`SystemClock`], or a clock that only moves when somebody waits on it: blocking waits add
    /// to it directly, and `tokio::time` waits do through a paused runtime. A transfer that would
    /// take minutes then runs in seconds and comes out the same every time.
    #[derive(Clone)]
    pub(crate) enum AppClock {
        System(SystemClock),
        Virtual {
            slept_us: Arc<AtomicU64>,
            origin: tokio::time::Instant,
        },
    }

    impl AppClock {
        pub(crate) fn new() -> Self {
            Self::System(SystemClock::new())
        }

        /// Needs a runtime built with `start_paused`.
        pub(crate) fn new_virtual() -> Self {
            Self::Virtual {
                slept_us: Arc::default(),
                origin: tokio::time::Instant::now(),
            }
        }

        pub(crate) fn now_us(&self) -> u64 {
            match self {
                Self::System(clock) => clock.now_ms() * 1_000,
                Self::Virtual { slept_us, origin } => {
                    slept_us.load(Ordering::Relaxed) + origin.elapsed().as_micros() as u64
                }
            }
        }

        pub(crate) fn sleep_us(&self, us: u64) {
            match self {
                Self::System(_) => std::thread::sleep(Duration::from_micros(us)),
                Self::Virtual { slept_us, .. } => {
                    slept_us.fetch_add(us, Ordering::Relaxed);
                }
            }
        }
    }

    impl Clock for AppClock {
        fn now_ms(&self) -> u64 {
            match self {
                Self::System(clock) => clock.now_ms(),
                Self::Virtual { .. } => self.now_us() / 1_000,
            }
        }

        fn sleep_ms(&self, duration_ms: u64) {
            match self {
                Self::System(clock) => clock.sleep_ms(duration_ms),
                Self::Virtual { .. } => self.sleep_us(duration_ms * 1_000),
            }
        }
    }
}
