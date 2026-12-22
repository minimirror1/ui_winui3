//! Per-device statistics of the periodic status-poll PING: the run of consecutive misses that
//! decides when a device is shown as disconnected, and the cumulative success counts, which are
//! kept in `ping-stats.json` across launches.
//!
//! Only the status poll counts. A scan or a manual PING is not part of the rate; an answer to one
//! only ends the current run of misses ([`PingStatsStore::answered`]).

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};

use crate::device::Device;
use crate::settings::{write_json_atomic, SettingsError};

/// What one status-poll PING produced.
#[derive(Debug, Clone, PartialEq)]
pub enum PingResult {
    /// The device answered.
    Reply(Device),
    /// The PING went out and nothing came back.
    NoReply,
    /// No PING reached the air: the host's serial link is down or failed.
    NotSent,
}

/// One device's counters.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PingStats {
    /// Status-poll PINGs sent.
    pub ping_total: u64,
    /// Those that were answered.
    pub ping_ok: u64,
    /// Unanswered PINGs since the last answer. Not persisted: it describes the live link.
    #[serde(skip)]
    pub consecutive_ping_misses: u32,
}

#[derive(Default)]
struct Inner {
    devices: BTreeMap<i32, PingStats>,
    /// The persisted counts changed since the last successful [`PingStatsStore::flush`].
    dirty: bool,
}

/// Every device's [`PingStats`], in memory; written to disk only by [`PingStatsStore::flush`].
pub struct PingStatsStore {
    path: PathBuf,
    inner: Mutex<Inner>,
    /// Held over snapshot and write, so an older snapshot never lands after a newer one.
    writing: Mutex<()>,
}

impl PingStatsStore {
    /// Reads `path`. A missing or unusable file starts from zero: these are statistics, not
    /// settings, so nothing is moved aside or reported to the operator.
    pub fn load(path: impl Into<PathBuf>) -> Self {
        let path = path.into();
        let devices = match fs::read_to_string(&path) {
            Ok(json) => serde_json::from_str(&json).unwrap_or_else(|error| {
                tracing::warn!(%error, "ping stats: unusable file, starting from zero");
                BTreeMap::new()
            }),
            Err(error) => {
                if error.kind() != io::ErrorKind::NotFound {
                    tracing::warn!(%error, "ping stats: unreadable file, starting from zero");
                }
                BTreeMap::new()
            }
        };
        Self {
            path,
            inner: Mutex::new(Inner {
                devices,
                dirty: false,
            }),
            writing: Mutex::new(()),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().expect("ping stats mutex poisoned")
    }

    /// The counters of `device_id` (all zero for one never polled).
    pub fn get(&self, device_id: i32) -> PingStats {
        self.lock()
            .devices
            .get(&device_id)
            .copied()
            .unwrap_or_default()
    }

    /// Counts one status-poll result and projects it onto `device`.
    ///
    /// A miss leaves the device as it is until `miss_threshold` of them have come in a row, so a
    /// dropped packet does not flap the dashboard. [`PingResult::NotSent`] says nothing about the
    /// device: it is not counted, and the device shows as disconnected like the host is.
    pub fn apply(&self, device: &mut Device, result: &PingResult, miss_threshold: u32) {
        if *result == PingResult::NotSent {
            device.apply_disconnected_status();
            return;
        }

        let misses = {
            let mut inner = self.lock();
            inner.dirty = true;
            let stats = inner.devices.entry(device.id).or_default();
            stats.ping_total = stats.ping_total.saturating_add(1);
            if matches!(result, PingResult::Reply(_)) {
                stats.ping_ok = stats.ping_ok.saturating_add(1);
                stats.consecutive_ping_misses = 0;
            } else {
                stats.consecutive_ping_misses = stats.consecutive_ping_misses.saturating_add(1);
            }
            stats.consecutive_ping_misses
        };

        match result {
            PingResult::Reply(source) => device.apply_status_from(source),
            _ if misses >= miss_threshold => device.apply_disconnected_status(),
            _ => {}
        }
    }

    /// The device answered something other than the status poll (scan, command re-ping, ...):
    /// the run of misses is over. Counts nothing.
    pub fn answered(&self, device_id: i32) {
        if let Some(stats) = self.lock().devices.get_mut(&device_id) {
            stats.consecutive_ping_misses = 0;
        }
    }

    /// Zeroes the cumulative counts of `device_id`, or of every device for `None`. The run of
    /// misses stays: resetting statistics must not make a silent device look connected.
    pub fn reset(&self, device_id: Option<i32>) {
        let mut inner = self.lock();
        for (id, stats) in &mut inner.devices {
            if device_id.is_none_or(|wanted| wanted == *id) {
                stats.ping_total = 0;
                stats.ping_ok = 0;
            }
        }
        inner.dirty = true;
    }

    /// Writes the file (temp file + rename) if anything changed since the last write. `Ok(false)`
    /// means there was nothing to write; a failed write is retried by the next call.
    pub fn flush(&self) -> Result<bool, SettingsError> {
        let _writing = self
            .writing
            .lock()
            .expect("ping stats write mutex poisoned");
        let snapshot = {
            let mut inner = self.lock();
            if !inner.dirty {
                return Ok(false);
            }
            inner.dirty = false;
            inner.devices.clone()
        };
        if let Err(error) = write_json_atomic(&self.path, &snapshot) {
            self.lock().dirty = true;
            return Err(error);
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn connected(id: i32) -> Device {
        let mut device = Device::new(id);
        device.is_connected = true;
        device
    }

    fn store(path: &Path) -> PingStatsStore {
        PingStatsStore::load(path)
    }

    fn counts(store: &PingStatsStore, id: i32) -> (u64, u64, u32) {
        let stats = store.get(id);
        (
            stats.ping_total,
            stats.ping_ok,
            stats.consecutive_ping_misses,
        )
    }

    #[test]
    fn misses_below_the_threshold_keep_the_device_connected() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(&dir.path().join("ping-stats.json"));
        let mut device = connected(2);

        for _ in 0..2 {
            store.apply(&mut device, &PingResult::NoReply, 3);
        }

        assert!(device.is_connected);
        assert_eq!(counts(&store, 2), (2, 0, 2));
    }

    #[test]
    fn the_threshold_miss_disconnects_and_later_misses_keep_counting() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(&dir.path().join("ping-stats.json"));
        let mut device = connected(2);

        for _ in 0..3 {
            store.apply(&mut device, &PingResult::NoReply, 3);
        }
        assert!(!device.is_connected);

        store.apply(&mut device, &PingResult::NoReply, 3);
        assert!(!device.is_connected);
        assert_eq!(counts(&store, 2), (4, 0, 4));
    }

    #[test]
    fn a_threshold_of_one_disconnects_on_the_first_miss() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(&dir.path().join("ping-stats.json"));
        let mut device = connected(2);

        store.apply(&mut device, &PingResult::NoReply, 1);

        assert!(!device.is_connected);
    }

    #[test]
    fn a_reply_reconnects_and_restarts_the_run_of_misses() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(&dir.path().join("ping-stats.json"));
        let mut device = connected(2);
        for _ in 0..3 {
            store.apply(&mut device, &PingResult::NoReply, 3);
        }

        store.apply(&mut device, &PingResult::Reply(connected(2)), 3);

        assert!(device.is_connected);
        assert_eq!(counts(&store, 2), (4, 1, 0));
        store.apply(&mut device, &PingResult::NoReply, 3);
        assert!(device.is_connected, "the run starts again from zero");
    }

    #[test]
    fn a_reply_after_the_threshold_miss_clears_the_disconnect_placeholder_row() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(&dir.path().join("ping-stats.json"));
        let mut device = connected(2);
        for _ in 0..3 {
            store.apply(&mut device, &PingResult::NoReply, 3);
        }
        assert_eq!(device.motors.len(), 1);
        assert_eq!(device.motors[0].motor_type, "DEVICE");

        store.apply(&mut device, &PingResult::Reply(connected(2)), 3);

        assert!(device.motors.is_empty(), "{:?}", device.motors);
    }

    #[test]
    fn a_ping_that_was_not_sent_disconnects_without_counting() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ping-stats.json");
        let store = store(&path);
        let mut device = connected(2);
        store.apply(&mut device, &PingResult::NoReply, 3);
        store.flush().unwrap();

        for _ in 0..5 {
            store.apply(&mut device, &PingResult::NotSent, 3);
        }

        assert!(!device.is_connected);
        assert_eq!(counts(&store, 2), (1, 0, 1));
        assert!(!store.flush().unwrap(), "nothing to write");
    }

    #[test]
    fn answered_ends_the_run_of_misses_without_counting() {
        let dir = tempfile::tempdir().unwrap();
        let store = store(&dir.path().join("ping-stats.json"));
        let mut device = connected(2);
        store.apply(&mut device, &PingResult::NoReply, 3);

        store.answered(2);
        store.answered(9);

        assert_eq!(counts(&store, 2), (1, 0, 0));
        assert_eq!(counts(&store, 9), (0, 0, 0));
    }

    #[test]
    fn counts_round_trip_through_the_file_and_the_miss_run_does_not() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ping-stats.json");
        let first = store(&path);
        let mut device = connected(2);
        first.apply(&mut device, &PingResult::Reply(connected(2)), 3);
        first.apply(&mut device, &PingResult::NoReply, 3);

        assert!(first.flush().unwrap());

        assert_eq!(counts(&store(&path), 2), (2, 1, 0));
        assert!(!path.with_extension("json.tmp").exists());
    }

    #[test]
    fn flush_writes_only_when_something_changed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ping-stats.json");
        let store = store(&path);

        assert!(!store.flush().unwrap());
        assert!(!path.exists(), "a clean store writes nothing");

        store.apply(&mut connected(2), &PingResult::NoReply, 3);
        assert!(store.flush().unwrap());
        fs::remove_file(&path).unwrap();
        assert!(!store.flush().unwrap());
        assert!(!path.exists());
    }

    #[test]
    fn a_failed_write_stays_dirty() {
        let dir = tempfile::tempdir().unwrap();
        let blocker = dir.path().join("blocker");
        fs::write(&blocker, b"not a directory").unwrap();
        let store = store(&blocker.join("ping-stats.json"));
        store.apply(&mut connected(2), &PingResult::NoReply, 3);

        assert!(store.flush().is_err());
        assert!(store.flush().is_err(), "still dirty, so it tries again");
    }

    #[test]
    fn reset_zeroes_one_or_every_device_and_keeps_the_miss_run() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ping-stats.json");
        let store = store(&path);
        for id in [2, 3] {
            store.apply(&mut connected(id), &PingResult::NoReply, 3);
        }

        store.reset(Some(2));
        assert_eq!(counts(&store, 2), (0, 0, 1));
        assert_eq!(counts(&store, 3), (1, 0, 1));

        store.reset(None);
        assert_eq!(counts(&store, 3), (0, 0, 1));
        assert!(store.flush().unwrap());
        assert_eq!(counts(&PingStatsStore::load(&path), 3), (0, 0, 0));
    }

    #[test]
    fn a_missing_or_corrupt_file_starts_from_zero() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("ping-stats.json");
        assert_eq!(store(&path).get(2), PingStats::default());

        fs::write(&path, "{ not json").unwrap();
        assert_eq!(store(&path).get(2), PingStats::default());
    }
}
