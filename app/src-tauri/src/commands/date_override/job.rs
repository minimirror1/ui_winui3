//! The date-override worker's SET_OPERATE_TIME.
//!
//! **The only place outside `commands::ops` that sends operating hours to a device.** The worker
//! calls it from one function (`acc_backend::date_override::DateOverrideService::run_device_job`),
//! which writes an audit entry before the send, after the answer and after the read-back; the retry
//! rules live there too. `acc-backend`'s `tests/no_auto_operating_hours_send.rs` pins the chain.

use crate::oplog::{self, OpAction, OpActor, OpEntry};
use std::time::Instant;

use acc_core::date_override::SetOutcome;
use acc_protocol::operating_hours::OperatingHoursSchedule;

use crate::commands::device::background_service;
use crate::commands::ops;
use crate::commands::serial::note_link_error;
use crate::state::AppState;

/// One send over the connection the Connection section holds. The port is borrowed for this one
/// command only. Recorded in the operation history as the scheduler's, summary only: the engine's
/// own audit log keeps the reasons.
pub(crate) async fn send_week(
    state: &AppState,
    device_id: u8,
    schedule: &OperatingHoursSchedule,
) -> SetOutcome {
    oplog::track(
        state,
        OpActor::Scheduler,
        send_week_inner(state, device_id, schedule),
        |sent| {
            OpEntry::operating_hours(OpAction::ScheduleAutoSend, &[device_id])
                .outcome(oplog::failed_if(!sent.ok, "send_failed", &sent.message))
        },
    )
    .await
}

/// [`send_week`]'s body, without the history entry.
async fn send_week_inner(
    state: &AppState,
    device_id: u8,
    schedule: &OperatingHoursSchedule,
) -> SetOutcome {
    let mut service = match background_service(state).await {
        Ok(service) => service,
        Err(message) => {
            return SetOutcome {
                ok: false,
                checksum: 0,
                message,
                rtt_ms: 0,
                at: state.time.utc_now(),
            }
        }
    };
    let utc_offset_minutes = ops::current_utc_offset_minutes(state);
    let started = Instant::now();
    let sent = ops::send_one_device(&mut service, device_id, schedule, utc_offset_minutes)
        .await
        .map_err(|err| note_link_error(state, &mut service, &err));
    let (success, checksum, message) = match sent {
        Ok(result) => (result.success, result.checksum, result.message),
        Err(message) => (false, 0, message),
    };
    let rtt_ms = u32::try_from(started.elapsed().as_millis()).unwrap_or(u32::MAX);
    // The scheduler's send, as one line (its SET_OPERATE_TIME frame has its own).
    if success {
        tracing::info!(
            target: "acc::comm",
            dev = device_id,
            ms = rtt_ms,
            "date override schedule sent"
        );
    } else {
        tracing::warn!(
            target: "acc::comm",
            dev = device_id,
            ms = rtt_ms,
            message = %message,
            "date override schedule send failed"
        );
    }
    SetOutcome {
        ok: success,
        checksum,
        message,
        rtt_ms,
        at: state.time.utc_now(),
    }
}
