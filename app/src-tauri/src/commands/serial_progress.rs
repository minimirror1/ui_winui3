//! `serial://transfer-progress`: how far one long exchange over the serial link has got, for the
//! sidebar's progress row. `acc_xbee::progress` decides what is reported and how often. Motion file
//! transfers have `motion://transfer-progress` instead.

use std::sync::Arc;

use acc_xbee::comm_log::command_name;
use acc_xbee::{ExchangeProgress, ProgressDirection, ProgressObserver};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};
use ts_rs::TS;

use crate::events::SERIAL_TRANSFER_PROGRESS;

/// One `serial://transfer-progress` event.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SerialTransferProgressPayload.ts")]
pub struct SerialTransferProgressPayload {
    /// One id per exchange; its last event is the one with an `outcome`.
    pub id: u32,
    pub device_id: u8,
    /// The request's wire name (`GET_FILE`, `SAVE_FILE` …), `UNKNOWN` for an undefined opcode.
    pub command: &'static str,
    /// `tx` while the request goes out, `rx` while the response comes in.
    #[ts(type = "\"tx\" | \"rx\"")]
    pub direction: &'static str,
    /// Packets (link fragments) of that message sent or received so far.
    pub done: u32,
    pub total: u32,
    /// `null` while it runs.
    #[ts(type = "\"ok\" | \"failed\" | null")]
    pub outcome: Option<&'static str>,
}

impl From<ExchangeProgress> for SerialTransferProgressPayload {
    fn from(progress: ExchangeProgress) -> Self {
        Self {
            id: progress.id,
            device_id: progress.device_id,
            command: command_name(progress.cmd),
            direction: match progress.direction {
                ProgressDirection::Tx => "tx",
                ProgressDirection::Rx => "rx",
            },
            done: progress.done as u32,
            total: progress.total as u32,
            outcome: progress
                .succeeded
                .map(|succeeded| if succeeded { "ok" } else { "failed" }),
        }
    }
}

/// Emits every report to the webview.
pub(crate) fn observer(app: AppHandle<impl Runtime>) -> ProgressObserver {
    Arc::new(move |progress| {
        let _ = app.emit(
            SERIAL_TRANSFER_PROGRESS,
            SerialTransferProgressPayload::from(progress),
        );
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use tauri::{test::mock_app, Listener};

    #[test]
    fn a_report_reaches_the_webview_as_the_command_it_is_about() {
        let app = mock_app();
        let seen = Arc::new(Mutex::new(Vec::<serde_json::Value>::new()));
        let sink = Arc::clone(&seen);
        app.listen(SERIAL_TRANSFER_PROGRESS, move |event| {
            let payload = serde_json::from_str(event.payload()).expect("JSON");
            sink.lock().unwrap().push(payload);
        });
        let observe = observer(app.handle().clone());
        let progress = ExchangeProgress {
            id: 7,
            device_id: 3,
            cmd: 0x21,
            direction: ProgressDirection::Rx,
            done: 12,
            total: 48,
            succeeded: None,
        };
        observe(progress);
        observe(ExchangeProgress {
            succeeded: Some(false),
            ..progress
        });
        assert_eq!(
            *seen.lock().unwrap(),
            [
                serde_json::json!({"id": 7, "deviceId": 3, "command": "GET_FILE", "direction": "rx", "done": 12, "total": 48, "outcome": null}),
                serde_json::json!({"id": 7, "deviceId": 3, "command": "GET_FILE", "direction": "rx", "done": 12, "total": 48, "outcome": "failed"}),
            ]
        );
    }
}
