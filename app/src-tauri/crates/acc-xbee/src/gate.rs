//! One command in flight per device.
//!
//! Port of `Infrastructure/DeviceCommandGate.cs`. The `ConcurrentDictionary<int, SemaphoreSlim>`
//! becomes a map of `tokio` semaphores, created on first use and never removed — the same
//! lifetime the C# dictionary gives them.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex};

use tokio::sync::{OwnedSemaphorePermit, Semaphore};

/// Serialises work per device id. Without it, two commands for the same device overlap on the
/// air and their responses can be matched to the wrong request.
#[derive(Debug, Default)]
pub struct DeviceCommandGate {
    gates: Mutex<HashMap<u8, Arc<Semaphore>>>,
}

impl DeviceCommandGate {
    /// An empty gate map.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// `RunExclusiveAsync` — run `action` with this device's gate held.
    ///
    /// Waiters are served in order, as `SemaphoreSlim(1, 1)` does. Other device ids are
    /// unaffected. The permit is released even if `action` panics.
    pub async fn run_exclusive<F: Future>(&self, device_id: u8, action: F) -> F::Output {
        let gate = self.gate_for(device_id);
        let _permit = gate
            .acquire()
            .await
            .expect("device gate semaphore is never closed");
        action.await
    }

    /// The same exclusion [`DeviceCommandGate::run_exclusive`] gives, as a guard object.
    ///
    /// The permit is owned rather than borrowed, so holding it does not keep this gate borrowed
    /// — which is what lets [`crate::SerialService`] take `&mut self` for the critical section
    /// instead of moving it into a closure.
    pub async fn acquire(&self, device_id: u8) -> OwnedSemaphorePermit {
        self.gate_for(device_id)
            .acquire_owned()
            .await
            .expect("device gate semaphore is never closed")
    }

    /// Number of device ids that have been used at least once.
    #[must_use]
    pub fn tracked_devices(&self) -> usize {
        self.lock_gates().len()
    }

    fn gate_for(&self, device_id: u8) -> Arc<Semaphore> {
        Arc::clone(
            self.lock_gates()
                .entry(device_id)
                .or_insert_with(|| Arc::new(Semaphore::new(1))),
        )
    }

    fn lock_gates(&self) -> std::sync::MutexGuard<'_, HashMap<u8, Arc<Semaphore>>> {
        // The critical section only touches the map, so a poisoned lock would mean an
        // allocation failure elsewhere; recover rather than cascade.
        self.gates.lock().unwrap_or_else(|err| err.into_inner())
    }
}
