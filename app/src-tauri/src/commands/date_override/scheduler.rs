//! The date-override worker's view of the app: its clock, device list, serial link and events. When
//! to look, what to send and how often to retry is `acc_backend::date_override`'s.

use std::sync::atomic::Ordering;

use acc_backend::date_override::DateOverrideHost;
use acc_backend::http::BoxFuture;
use acc_backend::services::CancellationToken;
use acc_core::date_override::audit::Moment;
use acc_core::date_override::{
    week_from_days, DateOverrideSnapshot, DateOverrideToast, SetOutcome, Week,
};
use acc_core::ops_cache;
use acc_protocol::mt_sc::{ScheduleFile, ScheduleReadError};
use acc_protocol::operating_hours::OperatingHoursSchedule;
use tauri::{AppHandle, Emitter, Manager, State};

use super::job;
use crate::commands::device::background_service;
use crate::commands::schedule_file::read_schedule_file;
use crate::commands::serial::note_link_error;
use crate::events::{DATE_OVERRIDE_STATE, DATE_OVERRIDE_TOAST};
use crate::state::AppState;

/// The supervisor's third service (`background::start_backend_services`).
pub(crate) async fn run(app: AppHandle, cancel: CancellationToken) {
    let service = app.state::<AppState>().date_overrides.clone();
    service.run(&AppHost { app }, cancel).await;
}

/// The worker's read of a device's stored schedule. The port is borrowed for this one command only.
pub(crate) async fn read_schedule(
    state: &AppState,
    device_id: u8,
) -> Result<ScheduleFile, ScheduleReadError> {
    let mut service = background_service(state)
        .await
        .map_err(ScheduleReadError::transport)?;
    read_schedule_file(&mut service, device_id)
        .await
        .unwrap_or_else(|err| {
            Err(ScheduleReadError::transport(note_link_error(state, &mut service, &err)))
        })
}

struct AppHost {
    app: AppHandle,
}

impl AppHost {
    fn state(&self) -> State<'_, AppState> {
        self.app.state::<AppState>()
    }
}

impl DateOverrideHost for AppHost {
    fn moment(&self) -> Moment {
        super::moment(&self.state())
    }

    fn clock_ready(&self) -> bool {
        self.state().time.status().is_synchronized
    }

    /// A real port only; see the module doc of `commands::date_override` for virtual mode.
    fn connected(&self) -> bool {
        let state = self.state();
        let serial = state.serial.lock().expect("serial mutex poisoned");
        serial.connected && !serial.virtual_mode
    }

    fn known_devices(&self) -> Vec<u8> {
        super::known_devices(&self.state())
    }

    fn server_week(&self) -> Option<Week> {
        let state = self.state();
        let store_id = state
            .backend_settings
            .lock()
            .expect("backend settings mutex poisoned")
            .store_id
            .clone();
        let schedule = ops_cache::load_for_store(&state.operating_hours_cache_file, &store_id)?;
        week_from_days(&schedule.days)
    }

    fn bus_busy(&self) -> bool {
        let state = self.state();
        state.ops_batch_running.load(Ordering::SeqCst) > 0 || state.motion_transfer.is_active()
    }

    fn read_schedule(
        &self,
        device_id: u8,
    ) -> BoxFuture<'_, Result<ScheduleFile, ScheduleReadError>> {
        Box::pin(async move { read_schedule(&self.state(), device_id).await })
    }

    fn send_week(
        &self,
        device_id: u8,
        schedule: OperatingHoursSchedule,
    ) -> BoxFuture<'_, SetOutcome> {
        Box::pin(async move { job::send_week(&self.state(), device_id, &schedule).await })
    }

    fn emit_state(&self, snapshot: DateOverrideSnapshot) {
        let _ = self.app.emit(DATE_OVERRIDE_STATE, snapshot);
    }

    fn emit_toast(&self, toast: DateOverrideToast) {
        let _ = self.app.emit(DATE_OVERRIDE_TOAST, toast);
    }
}
