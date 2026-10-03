//! Serial-monitor diagnostics: the two traffic taps' snapshot/clear surface, the batched
//! `serial://traffic` + `serial://comraw` emit loop, the `acc-protocol` packet decoder bridge, and
//! a demo traffic generator so the monitor is usable with no hardware attached.
//!
//! Port of `ISerialTrafficTap` / `IComRawTrafficTap` as `docs/architecture.md` §3.2 planned them,
//! plus the decode half of `SerialMonitorViewModel.TryBuildPacket`.
//!
//! **Decoding happens here, not per row over IPC.** Every serial entry is run through
//! `packet_decoder::decode_hex` as it leaves the tap, and the cheap half of the result (command,
//! ids, status, one-line summary) rides along in the batch — that is what the Packets tab's list
//! needs. The expensive half (the `key=value` detail block and the hex dump) is fetched for the
//! *selected* row only, via [`decode_packet_hex`]. Shipping details for 10,000 rows would cost far
//! more than the decode itself.
//!
//! Not wired yet: nothing in `acc-xbee` records into these taps, because `SerialService` has no
//! tap seam (see `docs/migration-status.md`, Phase 6b deferrals). Until it gets one, traffic
//! arrives from [`traffic_record`] or [`traffic_demo_set_enabled`].

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use acc_core::traffic::{
    TrafficCounts, TrafficDirection, TrafficEntry, TrafficTap, FLUSH_BATCH_LIMIT,
};
use acc_core::VirtualDeviceManager;
use acc_protocol::packet_decoder::{self, BinaryPacketDecodeResult};
use acc_protocol::serializer::{
    encode_error_clear, encode_get_files, encode_get_motor_state, encode_get_motors, encode_ping,
};
use acc_protocol::HOST_ID;

use crate::events::{SERIAL_COMRAW, SERIAL_TRAFFIC};
use crate::state::{AppState, TrafficHandles};

/// `SerialMonitorViewModel`'s `_flushTimer.Interval` (75ms), moved to the producer side.
const FLUSH_INTERVAL_MS: u64 = 75;

/// One synthetic request/response pair per tick while demo traffic is on.
const DEMO_INTERVAL_MS: u64 = 50;

/// How often the idle demo loop re-checks its flag.
const DEMO_IDLE_POLL_MS: u64 = 200;

/// Device ids the demo generator cycles through, so the Packets tab's src/tar filters have
/// something to choose between.
const DEMO_DEVICE_IDS: [u8; 3] = [1, 2, 3];

/// `SerialTrafficDirection`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/ipc/TrafficDirectionDto.ts")]
pub enum TrafficDirectionDto {
    Tx,
    Rx,
}

impl From<TrafficDirectionDto> for TrafficDirection {
    fn from(value: TrafficDirectionDto) -> Self {
        match value {
            TrafficDirectionDto::Tx => Self::Tx,
            TrafficDirectionDto::Rx => Self::Rx,
        }
    }
}

impl From<TrafficDirection> for TrafficDirectionDto {
    fn from(value: TrafficDirection) -> Self {
        match value {
            TrafficDirection::Tx => Self::Tx,
            TrafficDirection::Rx => Self::Rx,
        }
    }
}

/// The list-row half of `PacketItem` — everything the Packets tab needs before a row is selected.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/PacketSummaryDto.ts")]
pub struct PacketSummaryDto {
    pub is_valid: bool,
    pub is_response: bool,
    pub command: String,
    pub status: Option<String>,
    pub src_id: u8,
    pub tar_id: u8,
    pub payload_length: u16,
    pub summary: String,
    /// `PacketItem.ParseError` — non-null means the frame did not parse, and the monitor counts it.
    pub parse_error: Option<String>,
}

impl From<&BinaryPacketDecodeResult> for PacketSummaryDto {
    fn from(result: &BinaryPacketDecodeResult) -> Self {
        Self {
            is_valid: result.is_valid,
            is_response: result.is_response,
            command: result.command.clone(),
            status: result.status.clone(),
            src_id: result.src_id,
            tar_id: result.tar_id,
            payload_length: result.payload_length,
            summary: result.summary.clone(),
            parse_error: result.parse_error.clone(),
        }
    }
}

/// `PacketItem.DecodedText` + `RawHex`, fetched for the selected row only.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/PacketDecodeDto.ts")]
pub struct PacketDecodeDto {
    pub packet: PacketSummaryDto,
    /// `BinaryPacketDecodeResult.Details` — the `key=value` block, newline separated.
    pub details: String,
    pub raw_hex: String,
}

/// `SerialTrafficEntry` on the wire.
///
/// `seq` and `timestampMs` are `f64` because `ts-rs` maps Rust 64-bit integers to TypeScript
/// `bigint`, which `serde_json` never produces — both stay exact well past any realistic session.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SerialTrafficEntryDto.ts")]
pub struct SerialTrafficEntryDto {
    pub seq: f64,
    pub timestamp_ms: f64,
    pub direction: TrafficDirectionDto,
    pub line: String,
    /// `null` for COM-raw entries, which are byte dumps rather than app-layer frames.
    pub packet: Option<PacketSummaryDto>,
}

/// `SerialTrafficCounts`.
#[derive(Debug, Clone, Copy, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SerialTrafficCountsDto.ts")]
pub struct SerialTrafficCountsDto {
    pub tx: f64,
    pub rx: f64,
    pub total: f64,
}

impl From<TrafficCounts> for SerialTrafficCountsDto {
    fn from(value: TrafficCounts) -> Self {
        Self {
            tx: value.tx as f64,
            rx: value.rx as f64,
            total: value.total() as f64,
        }
    }
}

/// One `serial://traffic` or `serial://comraw` tick. `counts` lets the status bar stay in step
/// without a second round trip; it is the COM-raw tap's own (unused) counters on that channel.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/SerialTrafficBatch.ts")]
pub struct SerialTrafficBatch {
    pub entries: Vec<SerialTrafficEntryDto>,
    pub counts: SerialTrafficCountsDto,
}

/// Projects a tap entry, decoding app-layer frames on the way out. COM-raw entries skip the
/// decoder: they are partial reads off the COM port, not whole protocol frames.
fn to_dto(entry: TrafficEntry, decode: bool) -> SerialTrafficEntryDto {
    let packet = if decode {
        Some(PacketSummaryDto::from(&packet_decoder::decode_hex(
            entry.line.trim(),
        )))
    } else {
        None
    };

    SerialTrafficEntryDto {
        seq: entry.seq as f64,
        timestamp_ms: entry.timestamp_ms as f64,
        direction: entry.direction.into(),
        line: entry.line,
        packet,
    }
}

fn batch(tap: &TrafficTap, entries: Vec<TrafficEntry>, decode: bool) -> SerialTrafficBatch {
    SerialTrafficBatch {
        entries: entries
            .into_iter()
            .map(|entry| to_dto(entry, decode))
            .collect(),
        counts: tap.counts().into(),
    }
}

/// `ISerialTrafficTap.GetSnapshot` — the whole ring buffer, so a freshly opened monitor (or a
/// detached monitor window) starts from the same history the main window shows.
#[tauri::command]
pub fn traffic_serial_snapshot(state: State<AppState>) -> SerialTrafficBatch {
    let tap = &state.traffic.serial;
    batch(tap, tap.snapshot(), true)
}

/// `ISerialTrafficTap.GetCounts`.
#[tauri::command]
pub fn traffic_serial_counts(state: State<AppState>) -> SerialTrafficCountsDto {
    state.traffic.serial.counts().into()
}

/// `ISerialTrafficTap.Clear`.
#[tauri::command]
pub fn traffic_serial_clear(state: State<AppState>) {
    state.traffic.serial.clear();
}

/// `ISerialTrafficTap.ClearCounts` — the status bar's "카운터 초기화".
#[tauri::command]
pub fn traffic_serial_clear_counts(state: State<AppState>) -> SerialTrafficCountsDto {
    state.traffic.serial.clear_counts();
    state.traffic.serial.counts().into()
}

/// `IComRawTrafficTap.GetSnapshot`.
#[tauri::command]
pub fn traffic_comraw_snapshot(state: State<AppState>) -> SerialTrafficBatch {
    let tap = &state.traffic.comraw;
    batch(tap, tap.snapshot(), false)
}

/// `IComRawTrafficTap.IsCaptureEnabled` — off by default, and the page turns it off on unload.
#[tauri::command]
pub fn traffic_comraw_set_capture(state: State<AppState>, enabled: bool) {
    state.traffic.comraw.set_capture_enabled(enabled);
}

/// `IComRawTrafficTap.Clear`.
#[tauri::command]
pub fn traffic_comraw_clear(state: State<AppState>) {
    state.traffic.comraw.clear();
}

/// Appends one line to the serial tap. This is the seam `acc-xbee::SerialService` will record
/// through once it has a tap hook; until then it is how a caller injects a frame by hand.
#[tauri::command]
pub fn traffic_record(state: State<AppState>, direction: TrafficDirectionDto, line: String) {
    state.traffic.serial.record(direction.into(), &line);
}

/// Turns the demo generator on or off. See [`run_demo_loop`].
#[tauri::command]
pub fn traffic_demo_set_enabled(state: State<AppState>, enabled: bool) {
    state.traffic.demo_enabled.store(enabled, Ordering::Relaxed);
}

fn decode_one(hex: &str) -> PacketDecodeDto {
    let result = packet_decoder::decode_hex(hex.trim());
    PacketDecodeDto {
        packet: PacketSummaryDto::from(&result),
        details: result.details,
        raw_hex: result.raw_hex,
    }
}

/// `BinaryPacketDecoder.DecodeHex` — the Packets tab's detail pane.
///
/// Never fails: an unparseable frame comes back with `packet.parseError` set, exactly as the
/// C# decoder did, so the monitor can show *why* rather than nothing.
#[tauri::command]
pub fn decode_packet_hex(hex: String) -> PacketDecodeDto {
    decode_one(&hex)
}

/// `SerialMonitorViewModel.FormatPacketForExport`'s `BuildPacketExport` decodes every exported
/// row, so Copy all / Save on the Packets tab needs the detail block for the whole list — one
/// command rather than [`decode_packet_hex`] per row, because an export can hold thousands of
/// frames. Inherits `decode_packet_hex`'s never-fails behaviour (`parseError` set instead) for
/// every element.
#[tauri::command]
pub fn decode_packets_hex(hex: Vec<String>) -> Vec<PacketDecodeDto> {
    hex.iter().map(|value| decode_one(value.as_str())).collect()
}

/// `SerialMonitorViewModel.SaveToFileAsync`'s `FileIO.WriteTextAsync` half — the frontend picks the
/// path with `tauri-plugin-dialog` and hands the formatted log here, so no `fs` scope has to be
/// opened up for arbitrary user-chosen paths.
#[tauri::command]
pub fn traffic_export_log(path: String, content: String) -> Result<(), String> {
    std::fs::write(&path, content).map_err(|err| format!("{path}: {err}"))
}

/// Drains both taps every 75ms and emits one event per non-empty batch.
///
/// This is `SerialMonitorViewModel`'s `_flushTimer` moved behind the IPC boundary: one event per
/// recorded frame would serialise 10,000 payloads where 20 will do (`docs/architecture.md` §3.3).
pub async fn run_flush_loop(app: AppHandle, taps: TrafficHandles) {
    let mut ticker = tokio::time::interval(Duration::from_millis(FLUSH_INTERVAL_MS));
    loop {
        ticker.tick().await;
        emit_pending(&app, SERIAL_TRAFFIC, &taps.serial, true);
        emit_pending(&app, SERIAL_COMRAW, &taps.comraw, false);
    }
}

fn emit_pending(app: &AppHandle, event: &str, tap: &Arc<TrafficTap>, decode: bool) {
    let drained = tap.drain_pending(FLUSH_BATCH_LIMIT);
    if drained.is_empty() {
        return;
    }

    // A failed emit means no window is listening; the ring buffer still holds the entries, so a
    // monitor opened later picks them up from the snapshot.
    let _ = app.emit(event, batch(tap, drained, decode));
}

/// Feeds the taps synthetic traffic while `demo_enabled` is set.
///
/// Requests come from `acc-protocol`'s real encoders and responses from the same
/// `VirtualDeviceManager` that backs virtual mode, so what the monitor renders is genuinely
/// decodable protocol rather than invented hex. COM-raw gets the same bytes when its capture is on
/// — in production that channel would show the XBee-framed bytes around them, which only the real
/// `SerialService` path can produce.
pub async fn run_demo_loop(taps: TrafficHandles) {
    let mut virtual_device = VirtualDeviceManager::new();
    let mut tick: u64 = 0;

    loop {
        if !taps.demo_enabled.load(Ordering::Relaxed) {
            tokio::time::sleep(Duration::from_millis(DEMO_IDLE_POLL_MS)).await;
            continue;
        }

        let device_id = DEMO_DEVICE_IDS[(tick as usize / 4) % DEMO_DEVICE_IDS.len()];
        let request = match tick % 4 {
            0 => encode_ping(HOST_ID, device_id),
            1 => encode_get_motors(HOST_ID, device_id),
            2 => encode_get_motor_state(HOST_ID, device_id),
            _ => encode_get_files(HOST_ID, device_id),
        };

        record_frame(&taps, TrafficDirection::Tx, &request);
        if let Some(response) = virtual_device.process_binary_command(&request) {
            record_frame(&taps, TrafficDirection::Rx, &response);
        }

        // One deliberately truncated frame every 20 ticks, so the Packets tab's error filter and
        // the parse-error counter have something real to show.
        if tick % 20 == 19 {
            let mut malformed = encode_error_clear(HOST_ID, device_id);
            malformed.truncate(3);
            record_frame(&taps, TrafficDirection::Tx, &malformed);
        }

        tick = tick.wrapping_add(1);
        tokio::time::sleep(Duration::from_millis(DEMO_INTERVAL_MS)).await;
    }
}

fn record_frame(taps: &TrafficHandles, direction: TrafficDirection, frame: &[u8]) {
    taps.serial.record_bytes(direction, frame);
    taps.comraw.record_bytes(direction, frame);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn to_hex(bytes: &[u8]) -> String {
        bytes
            .iter()
            .map(|byte| format!("{byte:02X}"))
            .collect::<Vec<_>>()
            .join(" ")
    }

    /// `BuildPacketExport` needs the detail block for every exported frame, valid or not —
    /// `decode_packets_hex` decodes each row independently, in order.
    #[test]
    fn decode_packets_hex_decodes_each_row_independently() {
        let valid = to_hex(&encode_get_motors(HOST_ID, 3));
        let results = decode_packets_hex(vec![valid, "not hex".to_owned()]);

        assert_eq!(results.len(), 2);
        assert!(results[0].packet.is_valid);
        assert_eq!("GetMotors", results[0].packet.command);
        assert!(!results[1].packet.is_valid);
        assert!(results[1].packet.parse_error.is_some());
    }

    /// The batch command inherits `decode_packet_hex`'s never-fails behaviour and must decode a
    /// row exactly as the single-row command would.
    #[test]
    fn decode_packets_hex_matches_decode_packet_hex_per_row() {
        let hex = to_hex(&encode_get_motors(HOST_ID, 3));

        let single = decode_packet_hex(hex.clone());
        let mut batched = decode_packets_hex(vec![hex]);
        let batched = batched.remove(0);

        assert_eq!(single.details, batched.details);
        assert_eq!(single.raw_hex, batched.raw_hex);
        assert_eq!(single.packet.command, batched.packet.command);
        assert_eq!(single.packet.is_valid, batched.packet.is_valid);
    }
}
