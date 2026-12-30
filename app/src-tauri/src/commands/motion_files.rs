//! The three chunked motion-file-transfer commands (`0x24`-`0x29`): `device_list_motion_files`,
//! `device_pull_motion_file`, `device_push_motion_file`. See `docs/motion-file-transfer.md`.
//!
//! This is a separate path from the Files tab's four commands in `files.rs`. `0x20`-`0x23` keep
//! their existing behaviour untouched (`docs/motion-file-transfer.md` §1) — nothing in this file
//! talks to them except `device_list_motion_files`, which reuses plain `GET_FILES (0x20)` and
//! filters the result to `Motion/`.
//!
//! **No [`acc_protocol::firmware::FileSaveGuard`] / `save_token` here** — see
//! `docs/motion-file-transfer.md` §5.1. That guard exists to stop a truncated *read* from being
//! written back over good device content (the 1.1.17.0 incident, `docs/migration-plan.md` R2):
//! `device_save_file` cannot send SAVE_FILE without a token minted by a save that read the whole
//! file. `device_push_motion_file` has no such read-modify-write step — the host's byte buffer is
//! the source of truth, and nothing read back from the device is ever re-sent to it — so there is
//! no truncated-read-becomes-a-bad-write hazard to guard against. End-to-end CRC32
//! ([`acc_protocol::crc32::crc32_iso_hdlc`]) plus the device deleting its own partial file on a
//! CRC mismatch (§3.5) is the check that fits this path instead. The text-editor path
//! (`0x21`/`0x22`/`0x23` + save token, `files.rs`) is not touched by anything here.
//!
//! Stage 3 adds two things on top of those three commands, both named in
//! `docs/motion-file-transfer.md` §9: a `motion://transfer-progress` event carrying the **real
//! transferred byte count** of the transfer in flight (never a timer — the Motion tab derives
//! its ratio, speed and ETA from those bytes), and `device_cancel_motion_transfer`, which stops
//! one. The three command names above are unchanged.
//!
//! Every command below returns `Ok(failure_dto)` for a device-level failure — no response, a
//! malformed payload, a rejected offset, a CRC mismatch — the same convention `files.rs` uses.
//! `Err` is reserved for [`live_service`] itself failing (e.g. not connected and not in virtual
//! mode).

use crate::oplog::{self, OpActor, OpAction, OpEntry, FileOp, FileRef};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime, State};
use ts_rs::TS;

use acc_protocol::crc32::crc32_iso_hdlc;
use acc_protocol::deserializer;
use acc_protocol::firmware;
use acc_protocol::motion::{
    is_motion_file_path, push_give_up_verdict, AbortCommitAnswer, PushGaveUpOn,
    PushGiveUpVerdict, MAX_MOTION_FILE_BYTES, MAX_READ_CHUNK_BYTES,
};
use acc_protocol::serializer::{
    encode_file_crc32, encode_get_files, encode_read_file_chunk, encode_write_file_begin,
    encode_write_file_chunk, encode_write_file_commit,
};
use acc_protocol::write_resume::{
    encode_write_file_resume, parse_write_file_resume_response, FileIdentity,
    WriteFileResumeStatus, WriteResumeAction, WriteResumeState,
};
use acc_protocol::{BinaryCommand, HOST_ID};
use acc_xbee::serial::refuses_opcode;
use acc_xbee::{estimate_push, ExchangeTuning, PushProfile};

use crate::commands::device::{live_service, response_timeout_ms, LiveService};
use crate::commands::motion_resume::{
    self, MotionPushChoiceDto, MotionPushChoiceState, MotionPushStart, PushPlan,
};
use crate::commands::serial::note_link_error;
use crate::commands::unicast_target;
use crate::events::{MOTION_TRANSFER_FINISHED, MOTION_TRANSFER_PROGRESS};
use crate::state::AppState;

/// The cancel flag for the one motion file transfer that can be in flight at a time.
///
/// **Why this is not behind [`crate::state::AppState::live_serial`]**: `device_pull_motion_file`
/// and `device_push_motion_file` hold that lock from their first chunk to their last, which is
/// the whole point of the transfer being serialised — but it also means a cancel that had to
/// take the same lock could only ever run *after* the transfer it was meant to stop. Two atomic
/// flags need no lock at all, so [`device_cancel_motion_transfer`] lands immediately.
///
/// `Ordering::Relaxed` is enough: these flags guard nothing but themselves, and the only
/// requirement is that a cancel becomes visible to the transfer's next check rather than at some
/// exact instruction.
#[derive(Debug, Default)]
pub struct MotionTransferControl {
    /// Set for exactly as long as a transfer loop is running — see [`TransferSlot`].
    active: AtomicBool,
    /// Set by [`device_cancel_motion_transfer`], cleared by the next transfer that starts.
    cancel_requested: AtomicBool,
}

impl MotionTransferControl {
    /// Whether a transfer loop is running right now (the app updater does not restart under one).
    pub(crate) fn is_active(&self) -> bool {
        self.active.load(Ordering::Relaxed)
    }

    /// Whether the transfer in flight has been asked to stop. Checked at chunk boundaries and
    /// between a command's retries.
    fn is_cancelled(&self) -> bool {
        self.cancel_requested.load(Ordering::Relaxed)
    }

    /// Asks the transfer in flight to stop, and reports whether there was one.
    ///
    /// `false` is the idle case and is **not** an error: pressing cancel when nothing is running
    /// has to be a no-op, not a failure, because the UI cannot know whether the transfer
    /// finished between the last progress event and the click.
    fn request_cancel(&self) -> bool {
        if self.active.load(Ordering::Relaxed) {
            self.cancel_requested.store(true, Ordering::Relaxed);
            true
        } else {
            false
        }
    }
}

/// Holds [`MotionTransferControl`] for the lifetime of one transfer.
///
/// RAII rather than a pair of calls because the two transfer commands return early from a dozen
/// places; a missed release would leave `active` set forever, and every later cancel would claim
/// to have stopped a transfer that was not running. Claiming also clears any cancel left over
/// from the previous transfer, which is what makes a cancel apply to one transfer only.
struct TransferSlot<'a>(&'a MotionTransferControl);

impl<'a> TransferSlot<'a> {
    /// Call this *after* `live_service` has been acquired: that lock is what guarantees only one
    /// transfer is ever inside a slot, so the clear below cannot wipe a live transfer's flag.
    fn claim(control: &'a MotionTransferControl) -> Self {
        control.cancel_requested.store(false, Ordering::Relaxed);
        control.active.store(true, Ordering::Relaxed);
        Self(control)
    }
}

impl Drop for TransferSlot<'_> {
    fn drop(&mut self) {
        self.0.active.store(false, Ordering::Relaxed);
        self.0.cancel_requested.store(false, Ordering::Relaxed);
    }
}

/// Whether the transfer in flight has been asked to end: its own cancel, or a Stop or power
/// command that came in since `stops` was read and is waiting for the port.
fn transfer_cancelled(state: &AppState, stops: u64) -> bool {
    state.motion_transfer.is_cancelled() || state.lan_commands.stops() != stops
}

/// One `motion://transfer-progress` event: where the transfer in flight has got to.
///
/// `transferred_bytes` is **bytes of this transfer that the wire actually moved** — assembled
/// chunk data on a pull, device-acknowledged chunk data on a push. Nothing here is derived from
/// elapsed time; the Motion tab computes speed and ETA from successive values of this counter
/// and their arrival times, so a stalled transfer shows a stalled bar rather than a bar that
/// keeps creeping.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionTransferProgressPayload.ts")]
pub struct MotionTransferProgressPayload {
    pub device_id: i32,
    pub path: String,
    /// Includes `resumed_from_bytes`: this is how much of the file the device has.
    pub transferred_bytes: u32,
    /// Where a resumed push started, 0 otherwise. Speed and time left are about the bytes after it.
    pub resumed_from_bytes: u32,
    /// The transfer's total size, once it is known. A push knows it from the host buffer before
    /// the first byte goes out. A pull does **not**: `CMD_READ_FILE_CHUNK (0x24)` never states a
    /// file length, so this stays `null` until the end-of-file chunk arrives and the UI falls
    /// back to the size `device_list_motion_files` reported for the row being pulled.
    pub total_bytes: Option<u32>,
    /// Command retransmissions **in this transfer** — the stop-and-wait resends of
    /// `docs/link-recovery.md` §3, counted once each. Starts at 0 for every transfer, so this is
    /// a per-transfer number and never a lifetime total.
    ///
    /// Fragment-level NACK resends are deliberately **not** added in. They happen a layer below
    /// `send_binary_query` inside `acc-link`, which this file cannot see, and the contract keeps
    /// the two layers separate (`docs/link-recovery.md` §3). Counting them here would need them
    /// plumbed up through `acc-link`, and mixing them into the same number would double-count a
    /// command whose frames were partly NACKed and then retransmitted whole.
    pub retries: u32,
}

/// One `motion://transfer-finished` event. The command's own result says why; this one is for a
/// window that did not start the transfer.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(
    export,
    export_to = "../../src/ipc/MotionTransferFinishedPayload.ts"
)]
pub struct MotionTransferFinishedPayload {
    pub device_id: i32,
    pub path: String,
    /// `needsChoice`: a push that sent nothing and asked how to go on.
    #[ts(type = "\"ok\" | \"failed\" | \"cancelled\" | \"needsChoice\"")]
    pub outcome: &'static str,
}

/// `device_cancel_motion_transfer`'s result.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionCancelDto.ts")]
pub struct MotionCancelDto {
    /// `true` when a transfer was in flight and has been asked to stop, `false` when there was
    /// nothing to cancel. `false` is an ordinary answer, not a failure.
    pub cancelled: bool,
    pub status_message: String,
}

/// One `Motion/`-folder entry, as `device_list_motion_files` reports it.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionFileDto.ts")]
pub struct MotionFileDto {
    pub name: String,
    pub size: i32,
    pub path: String,
}

/// `device_list_motion_files`'s result.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionFileListingDto.ts")]
pub struct MotionFileListingDto {
    pub success: bool,
    pub files: Vec<MotionFileDto>,
    pub status_message: String,
    pub error_detail: String,
    /// Structured outcome code for UI localization. See `app/src/routes/device-detail/MotionTab/motionResultText.ts`.
    pub outcome: Option<String>,
}

/// `device_pull_motion_file`'s result. `bytes`/`host_crc32`/`device_crc32` are populated even on
/// a CRC mismatch (`success: false`) — they are the only diagnosis available at that point, so
/// dropping them would throw away the one thing that tells a human what happened.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPullDto.ts")]
pub struct MotionPullDto {
    pub success: bool,
    pub path: String,
    pub bytes: Vec<u8>,
    pub size: i32,
    pub host_crc32: u32,
    pub device_crc32: u32,
    pub crc_matches: bool,
    /// The user cancelled this transfer. Always paired with `success: false` — a cancel is
    /// neither a success nor a device fault, and the UI needs to tell the two apart so it can
    /// say "cancelled" instead of blaming the device.
    pub cancelled: bool,
    pub status_message: String,
    pub error_detail: String,
    /// Structured outcome code for UI localization. See `app/src/routes/device-detail/MotionTab/motionResultText.ts`.
    pub outcome: Option<String>,
}

/// `device_push_motion_file`'s result. `success` is `matched`, never merely "the loop finished".
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPushDto.ts")]
pub struct MotionPushDto {
    pub success: bool,
    pub path: String,
    pub matched: bool,
    pub host_crc32: u32,
    pub device_crc32: u32,
    /// The user cancelled this transfer. Always paired with `success: false` / `matched: false`
    /// — see [`MotionPullDto::cancelled`].
    pub cancelled: bool,
    pub status_message: String,
    pub error_detail: String,
    /// Structured outcome code for UI localization. See `app/src/routes/device-detail/MotionTab/motionResultText.ts`.
    #[ts(optional = nullable)]
    pub outcome: Option<String>,
    /// With outcome `pushNeedsChoice`: what to ask. Send the same push again with the answer.
    #[ts(optional = nullable)]
    pub choice: Option<MotionPushChoiceDto>,
    /// With outcome `pushPartialKept`: bytes of this file the device is known to have kept.
    #[ts(optional = nullable)]
    pub kept_bytes: Option<u32>,
}

/// The push stopped to ask. Nothing on the device has changed and nothing has failed.
pub(crate) const PUSH_NEEDS_CHOICE: &str = "pushNeedsChoice";

/// What one reliability level is expected to do at one assumed loss rate.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPushEstimateDto.ts")]
pub struct MotionPushEstimateDto {
    /// The assumption: how many of 100 RF frames are lost, in either direction.
    pub loss_percent: u32,
    /// Expected length of the push if it succeeds.
    #[ts(type = "number")]
    pub duration_ms: u64,
    pub success_percent: f64,
}

/// One reliability level: the settings the push engine runs with, and what to expect of them.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPushLevelDto.ts")]
pub struct MotionPushLevelDto {
    pub level: u8,
    /// File bytes in one `CMD_WRITE_FILE_CHUNK`: what one unanswered attempt sends again.
    pub chunk_bytes: u32,
    /// XBee frames a full chunk is sent as.
    pub chunk_fragments: u32,
    /// Chunks this file takes.
    pub chunk_count: u32,
    /// Pause between two frames of a full chunk where they are not paced by the radio's reports.
    #[ts(type = "number")]
    pub fragment_spacing_ms: u64,
    /// How long a chunk waits for the device's receipt or its next request for missing frames.
    #[ts(type = "number")]
    pub done_timeout_ms: u64,
    /// How long it then waits for the device's answer.
    #[ts(type = "number")]
    pub response_timeout_ms: u64,
    /// Times one command is sent before the push gives up, the first included.
    pub attempts: u32,
    /// One per assumed loss rate, lowest first; the same rates at every level.
    pub estimates: Vec<MotionPushEstimateDto>,
}

/// `device_motion_push_plans`'s result.
#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/ipc/MotionPushPlansDto.ts")]
pub struct MotionPushPlansDto {
    /// The level a push without one uses.
    pub default_level: u8,
    /// Virtual mode is on: a push reaches no radio, so none of this applies to it.
    pub virtual_mode: bool,
    /// Least to most reliable.
    pub levels: Vec<MotionPushLevelDto>,
}

/// The link conditions `device_motion_push_plans` estimates for: good, poor, very poor. They are
/// assumptions to compare levels under, not a reading of the link — nothing here measures it.
const ASSUMED_LOSS_PERCENT: [u32; 3] = [0, 20, 30];

/// The push reliability levels for a file of `file_size` bytes sent to `path`: exactly the
/// settings `device_push_motion_file` would run with, under the current response timeout, with
/// estimates ([`acc_xbee::push_profile`]). Sends nothing.
#[tauri::command]
pub fn device_motion_push_plans(
    state: State<AppState>,
    file_size: u32,
    path: String,
) -> MotionPushPlansDto {
    let virtual_mode = state
        .serial
        .lock()
        .expect("serial mutex poisoned")
        .virtual_mode;
    push_plans(
        file_size,
        path.len(),
        response_timeout_ms(&state.settings),
        virtual_mode,
    )
}

fn push_plans(
    file_size: u32,
    path_len: usize,
    configured_response_ms: u64,
    virtual_mode: bool,
) -> MotionPushPlansDto {
    let levels = PushProfile::all()
        .iter()
        .map(|profile| {
            let chunk_bytes = profile.chunk_len(path_len) as u32;
            let chunk_fragments = profile.chunk_fragments(path_len);
            MotionPushLevelDto {
                level: profile.level,
                chunk_bytes,
                chunk_fragments: chunk_fragments as u32,
                chunk_count: file_size.div_ceil(chunk_bytes.max(1)),
                fragment_spacing_ms: profile.spacing_ms(chunk_fragments),
                done_timeout_ms: profile.tuning.min_done_timeout_ms,
                response_timeout_ms: profile.response_timeout_ms(configured_response_ms),
                attempts: profile.attempts,
                estimates: ASSUMED_LOSS_PERCENT
                    .iter()
                    .map(|&loss_percent| {
                        let estimate = estimate_push(
                            profile,
                            file_size as usize,
                            path_len,
                            configured_response_ms,
                            f64::from(loss_percent) / 100.0,
                        );
                        MotionPushEstimateDto {
                            loss_percent,
                            duration_ms: estimate.duration_ms,
                            success_percent: estimate.success * 100.0,
                        }
                    })
                    .collect(),
            }
        })
        .collect();
    MotionPushPlansDto {
        default_level: PushProfile::DEFAULT.level,
        virtual_mode,
        levels,
    }
}

/// `GET_FILES (0x20)` filtered to files directly under `Motion/`.
///
/// Reuses the existing, unchanged `0x20` listing rather than any new opcode — §4 of the contract
/// keeps the listing as-is and has ACC do the filtering. If the device answers
/// `ERR_RESPONSE_TOO_LARGE (0x06)` because the card grew past one frame, that surfaces as a
/// failure here rather than a silently shorter list: a truncated listing is indistinguishable
/// from "the Motion folder is empty", and that confusion is exactly what would let a user
/// overwrite the wrong file.
#[tauri::command]
pub async fn device_list_motion_files(
    state: State<'_, AppState>,
    device_id: i32,
) -> Result<MotionFileListingDto, String> {
    let target = unicast_target(device_id)?;
    let mut service = live_service(&state).await?;

    let packet = encode_get_files(HOST_ID, target);
    let response = service
        .send_binary_query(target, BinaryCommand::GetFiles, &packet)
        .await
        .map_err(|err| note_link_error(&state, &mut service, &err))?;

    let payload = match firmware::try_ok_payload(response.as_deref()) {
        Ok(payload) => payload,
        Err(detail) => {
            return Ok(MotionFileListingDto {
                success: false,
                files: Vec::new(),
                status_message: format!("Failed to load motion files: {detail}"),
                error_detail: detail,
                outcome: Some("listingFailed".to_owned()),
            })
        }
    };

    let entries = deserializer::parse_get_files_response(&payload);
    let files = motion_files_from_entries(&entries);

    let empty = files.is_empty();
    Ok(MotionFileListingDto {
        status_message: if empty {
            "No motion files found.".to_owned()
        } else {
            format!("Loaded {} motion files.", files.len())
        },
        outcome: Some(if empty { "listingEmpty" } else { "listingOk" }.to_owned()),
        success: true,
        files,
        error_detail: String::new(),
    })
}

/// `CMD_READ_FILE_CHUNK (0x24)` repeated to assemble the whole file, then `CMD_FILE_CRC32 (0x25)`
/// to check the device's own CRC32 of its stored bytes against what was assembled. `success` is
/// `crc_matches`, not merely "the loop finished" — a loop that reads garbage but stays internally
/// consistent (right offsets, an eventual EOF flag) still needs the CRC check to be caught.
///
/// Holds the live-service lock for the whole chunk loop, the same way `files.rs`'s commands hold
/// it for one request — just for longer: a 2MB file at `MAX_READ_CHUNK_BYTES` (4083) is roughly
/// 500 round trips before this returns. Stage 2 will likely want to stream straight to disk
/// instead of handing a multi-megabyte `Vec<u8>` back over Tauri IPC; that rework is out of scope
/// here.
#[tauri::command]
pub async fn device_pull_motion_file(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
) -> Result<MotionPullDto, String> {
    let log_path = path.clone();
    oplog::track(
        &state,
        OpActor::Desktop,
        device_pull_motion_file_inner(app.clone(), state.clone(), device_id, path),
        |r| {
            let done = r.as_ref().ok();
            OpEntry::file(
                FileOp::Download,
                oplog::byte(device_id),
                Some(FileRef {
                    path: &log_path,
                    bytes: done.and_then(|dto| u64::try_from(dto.size).ok()).filter(|size| *size > 0),
                    crc32: done.map(|dto| dto.host_crc32).filter(|crc| *crc != 0),
                }),
            )
            .outcome(oplog::outcome(r, |dto| {
                oplog::transfer_outcome(dto.success, dto.cancelled, dto.outcome.as_deref(), &dto.error_detail)
            }))
        },
    )
    .await
}

/// [`device_pull_motion_file`]'s body, without the history entry.
async fn device_pull_motion_file_inner(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
) -> Result<MotionPullDto, String> {
    let started = Instant::now();
    tracing::info!(target: "acc::comm", dev = device_id, path = %path, "motion pull started");
    // `total_bytes` starts unknown: 0x24 never states a file length (contract §3.1), so the
    // only honest total before EOF is "none" — see [`MotionTransferProgressPayload::total_bytes`].
    let mut progress = TransferProgress::new(device_id, &path, None);
    let result = pull_motion_file(&app, &state, device_id, path.clone(), &mut progress).await;
    let end = result.as_ref().map(|dto| TransferEnd {
        success: dto.success,
        cancelled: dto.cancelled,
        outcome: dto.outcome.as_deref(),
        host_crc32: dto.host_crc32,
    });
    emit_transfer_end(&app, device_id, &path, &end);
    log_transfer_end("pull", device_id, &path, &progress, started, end);
    result
}

/// [`device_pull_motion_file`]'s body. Every way out of it goes back through the command, which
/// writes the one summary line; `progress` is the caller's so its counters survive the return.
async fn pull_motion_file(
    app: &AppHandle<impl Runtime>,
    state: &AppState,
    device_id: i32,
    path: String,
    progress: &mut TransferProgress,
) -> Result<MotionPullDto, String> {
    let target = unicast_target(device_id)?;
    let stops = state.lan_commands.stops();
    let mut service = live_service(state).await?;
    let _slot = TransferSlot::claim(&state.motion_transfer);

    progress.emit(app);

    let mut bytes: Vec<u8> = Vec::new();
    let mut offset: u32 = 0;
    let cancelled = || transfer_cancelled(state, stops);

    loop {
        // A pull has no device-side state to unwind: 0x24/0x25 are pure reads with no session
        // behind them (contract §8.8), so dropping the assembled `bytes` *is* the whole abort.
        // That is why no device-side read-abort opcode is invented here.
        if transfer_cancelled(state, stops) {
            return Ok(pull_cancelled(&path));
        }

        let packet =
            encode_read_file_chunk(HOST_ID, target, &path, offset, MAX_READ_CHUNK_BYTES as u16);
        let chunk = match motion_query(
            &mut service,
            target,
            BinaryCommand::ReadFileChunk,
            &packet,
            Some(offset),
            Retries {
                profile: PushProfile::BASELINE,
                state,
                count: &mut progress.retries,
                interrupted: &cancelled,
            },
            MotionReply {
                parse: deserializer::parse_read_file_chunk_response,
                malformed: "Malformed CMD_READ_FILE_CHUNK response.",
            },
        )
        .await?
        {
            Ok(chunk) => chunk,
            Err(QueryFail::Interrupted) => return Ok(pull_cancelled(&path)),
            Err(QueryFail::GaveUp) => {
                return Ok(pull_failure(&path, pull_give_up_detail(), "pullGaveUp"))
            }
            Err(QueryFail::Detail(detail)) => {
                return Ok(pull_failure(&path, detail, "pullDeviceError"))
            }
        };

        match fold_read_chunk(&mut bytes, offset, &chunk) {
            Ok(true) => {
                // EOF: the assembled length is the total, so the last event of a pull is the
                // only one that can state a ratio of 1 rather than an open-ended byte count.
                progress.transferred_bytes = bytes.len() as u32;
                progress.total_bytes = Some(bytes.len() as u32);
                progress.emit(app);
                break;
            }
            Ok(false) => {
                offset = bytes.len() as u32;
                progress.transferred_bytes = offset;
                progress.emit(app);
            }
            Err(detail) => return Ok(pull_failure(&path, detail, "pullDeviceError")),
        }
    }

    let crc_packet = encode_file_crc32(HOST_ID, target, &path);
    let crc = match motion_query(
        &mut service,
        target,
        BinaryCommand::FileCrc32,
        &crc_packet,
        None,
        Retries {
            profile: PushProfile::BASELINE,
            state,
            count: &mut progress.retries,
            interrupted: &cancelled,
        },
        MotionReply {
            parse: deserializer::parse_file_crc32_response,
            malformed: "Malformed CMD_FILE_CRC32 response.",
        },
    )
    .await?
    {
        Ok(crc) => crc,
        Err(QueryFail::Interrupted) => return Ok(pull_cancelled(&path)),
        Err(QueryFail::GaveUp) => {
            return Ok(pull_failure(&path, pull_give_up_detail(), "pullGaveUp"))
        }
        Err(QueryFail::Detail(detail)) => {
            return Ok(pull_failure(&path, detail, "pullDeviceError"))
        }
    };

    Ok(build_pull_result(path, bytes, crc.crc32))
}

/// `CMD_WRITE_FILE_BEGIN (0x26)` → `CMD_WRITE_FILE_CHUNK (0x27)` repeated → `CMD_WRITE_FILE_COMMIT
/// (0x28)`. `success` is `matched`: on `matched == false` the device has already deleted the
/// partial file (§3.5), so the status message must say the transfer failed and nothing was
/// stored — never that the file was saved.
///
/// See the module doc comment for why no `FileSaveGuard`/`save_token` is involved. A zero-length
/// `bytes` is legal and produces no `CMD_WRITE_FILE_CHUNK` calls at all: BEGIN with
/// `total_size = 0`, then straight to COMMIT.
///
/// `reliability` is a [`PushProfile`] level: how much time the push may spend on surviving a bad
/// link. `None` is [`PushProfile::DEFAULT`]; a level that does not exist is an `Err`.
///
/// `start` is the user's answer when the device already holds something of a push. Without one, a
/// device that does is left as it is and the result is `pushNeedsChoice` ([`motion_resume`]).
#[tauri::command]
pub async fn device_push_motion_file(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
    bytes: Vec<u8>,
    reliability: Option<u8>,
    start: Option<MotionPushStart>,
) -> Result<MotionPushDto, String> {
    let log_path = path.clone();
    let log_bytes = bytes.len() as u64;
    oplog::track(
        &state,
        OpActor::Desktop,
        device_push_motion_file_inner(
            app.clone(),
            state.clone(),
            device_id,
            path,
            bytes,
            reliability,
            start,
        ),
        |r| {
            // A question is not an operation yet; the push that answers it is.
            if r.as_ref().is_ok_and(|dto| dto.choice.is_some()) {
                return None;
            }
            let entry = OpEntry::file(
                FileOp::Upload,
                oplog::byte(device_id),
                Some(FileRef {
                    path: &log_path,
                    bytes: Some(log_bytes),
                    crc32: r.as_ref().ok().map(|dto| dto.host_crc32).filter(|crc| *crc != 0),
                }),
            )
            .outcome(oplog::outcome(r, |dto| {
                oplog::transfer_outcome(dto.success, dto.cancelled, dto.outcome.as_deref(), &dto.error_detail)
            }));
            Some(entry)
        },
    )
    .await
}

/// [`device_push_motion_file`]'s body, without the history entry.
pub(crate) async fn device_push_motion_file_inner(
    app: AppHandle,
    state: State<'_, AppState>,
    device_id: i32,
    path: String,
    bytes: Vec<u8>,
    reliability: Option<u8>,
    start: Option<MotionPushStart>,
) -> Result<MotionPushDto, String> {
    let profile = push_profile(reliability)?;
    let started = Instant::now();
    tracing::info!(
        target: "acc::comm",
        dev = device_id,
        path = %path,
        bytes = bytes.len(),
        reliability = profile.level,
        start = ?start,
        "motion push started"
    );
    let mut progress = TransferProgress::new(device_id, &path, Some(bytes.len() as u32));
    let result =
        push_motion_file(&app, &state, device_id, &bytes, profile, start, &mut progress).await;
    let end = result.as_ref().map(|dto| TransferEnd {
        success: dto.success,
        cancelled: dto.cancelled,
        outcome: dto.outcome.as_deref(),
        host_crc32: dto.host_crc32,
    });
    emit_transfer_end(&app, device_id, &path, &end);
    log_transfer_end("push", device_id, &path, &progress, started, end);
    result
}

fn push_profile(reliability: Option<u8>) -> Result<PushProfile, String> {
    match reliability {
        None => Ok(PushProfile::DEFAULT),
        Some(level) => PushProfile::for_level(level)
            .ok_or_else(|| format!("There is no push reliability level {level}.")),
    }
}

/// [`device_push_motion_file`]'s body; see [`pull_motion_file`].
async fn push_motion_file(
    app: &AppHandle<impl Runtime>,
    state: &AppState,
    device_id: i32,
    bytes: &[u8],
    profile: PushProfile,
    start: Option<MotionPushStart>,
    progress: &mut TransferProgress,
) -> Result<MotionPushDto, String> {
    let path = progress.path.clone();
    // Pre-flight: reject locally, before anything goes on the wire, exactly what
    // CMD_WRITE_FILE_BEGIN would reject on the device anyway (§3.3) — catching it here just
    // saves the round trip and avoids opening a session that will be refused.
    if let Err(detail) = validate_push_request(&path, bytes) {
        return Ok(push_failure(&path, 0, detail, "pushValidationFailed"));
    }

    let target = unicast_target(device_id)?;
    let stops = state.lan_commands.stops();
    let mut service = live_service(state).await?;
    let _slot = TransferSlot::claim(&state.motion_transfer);
    service.set_exchange_tuning(profile.tuning);

    let total_bytes = bytes.len() as u32;
    progress.emit(app);

    let host_crc32 = crc32_iso_hdlc(bytes);

    // Cancelled before BEGIN: nothing has gone on the wire, so the device has no session and no
    // destination file to unwind, and no abort COMMIT is owed.
    if transfer_cancelled(state, stops) {
        return Ok(push_cancelled(&path, host_crc32));
    }
    // What the retries listen to, narrowed by each command to where an abort COMMIT still
    // deletes the partial file.
    let cancelled = || transfer_cancelled(state, stops);

    let push = Push {
        state,
        target,
        path: &path,
        bytes,
        host_crc32,
        profile,
        cancelled: &cancelled,
    };
    // Where the device starts receiving: BEGIN is always byte 0, a resume is the only other way.
    // A device that knows 0x29 keeps what it has when a push ends early, so such a push just stops:
    // no abort COMMIT, and no moment at which a cancel has to wait.
    let (resumed_at, keeps_partial) = match push.open(&mut service, start, progress).await? {
        PushOpening::Begin { keeps_partial } => (None, keeps_partial),
        PushOpening::Resumed { offset } => (Some(offset), true),
        PushOpening::Ended(dto) => return Ok(*dto),
    };

    if let Some(offset) = resumed_at {
        progress.transferred_bytes = offset;
        progress.resumed_from_bytes = offset;
        progress.emit(app);
    } else {
        let begin_packet =
            encode_write_file_begin(HOST_ID, target, &path, bytes.len() as u32, host_crc32);
        // An empty file's buffer is complete as soon as BEGIN lands, so the abort COMMIT a cancel
        // owes would store it: its BEGIN is retried to the end.
        let begin_interrupted = || {
            if keeps_partial {
                cancelled()
            } else {
                total_bytes > 0 && cancelled()
            }
        };
        let echoed_path = match motion_query(
            &mut service,
            target,
            BinaryCommand::WriteFileBegin,
            &begin_packet,
            None,
            Retries {
                profile,
                state,
                count: &mut progress.retries,
                interrupted: &begin_interrupted,
            },
            MotionReply {
                parse: deserializer::parse_write_file_begin_response,
                malformed: "Malformed CMD_WRITE_FILE_BEGIN response.",
            },
        )
        .await?
        {
            Ok(echoed_path) => echoed_path,
            Err(QueryFail::Interrupted) if keeps_partial => return Ok(push.stopped(0, true)),
            Err(QueryFail::Interrupted) => {
                abort_push(
                    state,
                    &mut service,
                    target,
                    &path,
                    PushPhase::Begin,
                    &begin_interrupted,
                )
                .await;
                return Ok(push_cancelled(&path, host_crc32));
            }
            Err(QueryFail::GaveUp) if keeps_partial => return Ok(push.stopped(0, false)),
            Err(QueryFail::GaveUp) => {
                let abort = abort_push(
                    state,
                    &mut service,
                    target,
                    &path,
                    PushPhase::Begin,
                    &begin_interrupted,
                )
                .await;
                let verdict = push_give_up_verdict(
                    PushGaveUpOn::Begin { total_bytes },
                    &abort,
                    &path,
                    host_crc32,
                );
                let dto = push_give_up_result(&path, host_crc32, PushPhase::Begin, profile, verdict);
                return Ok(dto);
            }
            Err(QueryFail::Detail(detail)) => {
                return Ok(push_failure(&path, host_crc32, detail, "pushDeviceError"))
            }
        };
        if echoed_path != path {
            return Ok(push_failure(
                &path,
                host_crc32,
                format!("Device began a different path (\"{echoed_path}\") than requested."),
                "pushDeviceError",
            ));
        }
    }

    let step = profile.chunk_len(path.len());
    if step == 0 {
        return Ok(push_failure(
            &path,
            host_crc32,
            "Path leaves no room for chunk data within the frame limit.".to_owned(),
            "pushDeviceError",
        ));
    }

    let mut offset = resumed_at.unwrap_or(0);
    for slice in bytes[offset as usize..].chunks(step) {
        if keeps_partial && cancelled() {
            return Ok(push.stopped(offset, true));
        }
        // **Without 0x29, a cancel is honoured once a session is open only while the device's
        // buffer is certainly short of `total_bytes`**, which makes the abort COMMIT *delete* the
        // partial file instead of committing it: here, before this chunk goes out, and between
        // the retries of a chunk that is not the last. See
        // [`cancel_abort_discards_the_partial_file`] for why a check after the last chunk has
        // gone out would do the opposite.
        if transfer_cancelled(state, stops) {
            debug_assert!(cancel_abort_discards_the_partial_file(offset, total_bytes));
            abort_push(state, &mut service, target, &path, PushPhase::Chunk, &cancelled).await;
            return Ok(push_cancelled(&path, host_crc32));
        }

        let is_last_chunk = offset + slice.len() as u32 == total_bytes;
        let chunk_interrupted = || {
            if keeps_partial {
                cancelled()
            } else {
                !is_last_chunk && cancelled()
            }
        };

        let chunk_packet = encode_write_file_chunk(HOST_ID, target, &path, offset, slice);
        let ack = match motion_query(
            &mut service,
            target,
            BinaryCommand::WriteFileChunk,
            &chunk_packet,
            Some(offset),
            Retries {
                profile,
                state,
                count: &mut progress.retries,
                interrupted: &chunk_interrupted,
            },
            MotionReply {
                parse: deserializer::parse_write_file_chunk_response,
                malformed: "Malformed CMD_WRITE_FILE_CHUNK response.",
            },
        )
        .await?
        {
            Ok(ack) => ack,
            Err(QueryFail::Interrupted) if keeps_partial => {
                return Ok(push.stopped(offset, true))
            }
            Err(QueryFail::Interrupted) => {
                abort_push(
                    state,
                    &mut service,
                    target,
                    &path,
                    PushPhase::Chunk,
                    &chunk_interrupted,
                )
                .await;
                return Ok(push_cancelled(&path, host_crc32));
            }
            Err(QueryFail::GaveUp) if keeps_partial => return Ok(push.stopped(offset, false)),
            // If this was the last chunk and only its ACKs were lost, the device holds every
            // byte and the abort COMMIT *stores* the file — see `push_give_up_verdict`.
            Err(QueryFail::GaveUp) => {
                let abort = abort_push(
                    state,
                    &mut service,
                    target,
                    &path,
                    PushPhase::Chunk,
                    &chunk_interrupted,
                )
                .await;
                let verdict = push_give_up_verdict(
                    PushGaveUpOn::Chunk { is_last_chunk },
                    &abort,
                    &path,
                    host_crc32,
                );
                let dto =
                    push_give_up_result(&path, host_crc32, PushPhase::Chunk, profile, verdict);
                return Ok(dto);
            }
            Err(QueryFail::Detail(detail)) if keeps_partial => {
                return push.refused(&mut service, detail, progress).await
            }
            Err(QueryFail::Detail(detail)) => {
                return Ok(push_failure(&path, host_crc32, detail, "pushDeviceError"))
            }
        };

        if let Err(detail) = check_chunk_ack(&path, offset, &ack) {
            return Ok(push_failure(&path, host_crc32, detail, "pushDeviceError"));
        }

        offset += slice.len() as u32;
        progress.transferred_bytes = offset;
        progress.emit(app);
    }

    // No cancel check here, before or between COMMIT's retries: every byte is already in the
    // device's buffer, so without 0x29 an abort COMMIT would match the CRC and *store* the file
    // — see [`cancel_abort_discards_the_partial_file`]. From here the transfer finishes and reports
    // what the device actually did.
    let commit_packet = encode_write_file_commit(HOST_ID, target, &path);
    let commit = match motion_query(
        &mut service,
        target,
        BinaryCommand::WriteFileCommit,
        &commit_packet,
        None,
        Retries {
            profile,
            state,
            count: &mut progress.retries,
            interrupted: &|| false,
        },
        MotionReply {
            parse: deserializer::parse_write_file_commit_response,
            malformed: "Malformed CMD_WRITE_FILE_COMMIT response.",
        },
    )
    .await?
    {
        Ok(commit) => commit,
        // No abort: the device may already have stored the file, so nothing more goes out.
        // (`Interrupted` cannot happen here.)
        Err(QueryFail::GaveUp | QueryFail::Interrupted) => {
            return Ok(push_failure(
                &path,
                host_crc32,
                push_give_up_detail(PushPhase::Commit, profile),
                "pushUnconfirmed",
            ));
        }
        Err(QueryFail::Detail(detail)) if keeps_partial => {
            return push.refused(&mut service, detail, progress).await
        }
        Err(QueryFail::Detail(detail)) => {
            return Ok(push_failure(&path, host_crc32, detail, "pushDeviceError"))
        }
    };

    Ok(build_push_result(path, host_crc32, commit))
}

/// What a push is about, for the steps it takes besides the plain transfer.
struct Push<'a> {
    state: &'a AppState,
    target: u8,
    path: &'a str,
    bytes: &'a [u8],
    host_crc32: u32,
    profile: PushProfile,
    cancelled: &'a (dyn Fn() -> bool + Sync),
}

/// How a push gets to its first chunk.
enum PushOpening {
    /// `CMD_WRITE_FILE_BEGIN` comes next, so the device receives from byte 0. `keeps_partial`: it
    /// knows `0x29`, and keeps what it has when the push ends early.
    Begin { keeps_partial: bool },
    /// The device has opened its session at `offset` and is waiting for that byte.
    Resumed { offset: u32 },
    /// The push ends here: with a question, a cancel or a failure. Nothing was sent.
    Ended(Box<MotionPushDto>),
}

/// Why a `0x29` got no usable answer.
enum ResumeFail {
    /// The board does not know the command.
    Unsupported,
    Query(QueryFail),
}

/// How often [`Push::open`] asks again when the device's state changed between two commands.
const RESUME_ROUNDS: u32 = 3;
/// Pings that decide whether a board that ignores `0x29` is there at all.
const PRESENCE_PINGS: u32 = 3;

impl Push<'_> {
    fn file(&self) -> FileIdentity {
        FileIdentity {
            total_size: self.bytes.len() as u32,
            crc32: self.host_crc32,
        }
    }

    /// One `0x29`, stop-and-wait.
    async fn resume_command(
        &self,
        service: &mut LiveService<'_>,
        file: FileIdentity,
        action: WriteResumeAction,
        profile: PushProfile,
        progress: &mut TransferProgress,
    ) -> Result<Result<WriteFileResumeStatus, ResumeFail>, String> {
        let packet = encode_write_file_resume(HOST_ID, self.target, self.path, file, action);
        let answer = send_motion_command(
            service,
            self.target,
            BinaryCommand::WriteFileResume,
            &packet,
            Some(u32::from(action.op().as_u8())),
            Retries {
                profile,
                state: self.state,
                count: &mut progress.retries,
                interrupted: self.cancelled,
            },
        )
        .await?;
        Ok(answer.map_err(ResumeFail::Query).and_then(|frame| {
            let detail = |detail| ResumeFail::Query(QueryFail::Detail(detail));
            let payload = firmware::try_ok_payload(Some(&frame)).map_err(|refusal| {
                if refuses_opcode(&frame) {
                    ResumeFail::Unsupported
                } else {
                    detail(refusal)
                }
            })?;
            parse_write_file_resume_response(&payload)
                .filter(|status| status.path == self.path)
                .ok_or_else(|| detail("Malformed CMD_WRITE_FILE_RESUME response.".to_owned()))
        }))
    }

    /// Asks what the device holds and does what [`motion_resume::plan`] makes of it, up to the point
    /// where the device is ready for the first byte or the user has to be asked.
    async fn open(
        &self,
        service: &mut LiveService<'_>,
        start: Option<MotionPushStart>,
        progress: &mut TransferProgress,
    ) -> Result<PushOpening, String> {
        let mut profile = self.profile;
        let mut refusal = "The device's partial file kept changing.".to_owned();
        for _ in 0..RESUME_ROUNDS {
            let query = self
                .resume_command(service, self.file(), WriteResumeAction::Query, profile, progress)
                .await?;
            let held = match query {
                Ok(held) => held,
                Err(ResumeFail::Unsupported) => {
                    return Ok(PushOpening::Begin { keeps_partial: false })
                }
                // Silence from a board that does answer pings: one that ignores what it does not
                // know. BEGIN deletes a partial, so it takes one more question, now that the link is
                // known to work, before this is believed.
                Err(ResumeFail::Query(QueryFail::GaveUp)) => {
                    if profile.attempts == 1 {
                        return Ok(PushOpening::Begin { keeps_partial: false });
                    }
                    if !self.answers_a_ping(service).await? {
                        return Ok(self.ended(self.stopped(0, (self.cancelled)())));
                    }
                    profile.attempts = 1;
                    continue;
                }
                Err(ResumeFail::Query(QueryFail::Interrupted)) => {
                    return Ok(self.ended(self.stopped(0, true)))
                }
                Err(ResumeFail::Query(QueryFail::Detail(detail))) => {
                    return Ok(self.ended(self.failed(detail)))
                }
            };

            let (file, action) = match motion_resume::plan(&held, self.bytes, start) {
                PushPlan::Begin => return Ok(PushOpening::Begin { keeps_partial: true }),
                PushPlan::Ask(state) => return Ok(self.ended(self.needs_choice(state, &held))),
                PushPlan::Resume {
                    offset: resume_offset,
                    prefix_crc32,
                } => (
                    self.file(),
                    WriteResumeAction::Resume {
                        resume_offset,
                        prefix_crc32,
                    },
                ),
                PushPlan::DiscardThenBegin(partial) => (partial, WriteResumeAction::Discard),
            };
            let answer = self
                .resume_command(service, file, action, self.profile, progress)
                .await?;
            match (answer, action) {
                (Ok(now), WriteResumeAction::Resume { resume_offset, .. })
                    if now.state == WriteResumeState::Resumable
                        && now.resume_offset == resume_offset =>
                {
                    return Ok(PushOpening::Resumed {
                        offset: resume_offset,
                    })
                }
                (Ok(now), WriteResumeAction::Discard) if !now.holds_partial() => {
                    return Ok(PushOpening::Begin { keeps_partial: true })
                }
                // Not what the query promised a moment ago: look again.
                (Ok(_), _) => {}
                (Err(ResumeFail::Query(QueryFail::Detail(detail))), _) => refusal = detail,
                (Err(ResumeFail::Unsupported), _) => {
                    return Ok(PushOpening::Begin { keeps_partial: false })
                }
                (Err(ResumeFail::Query(fail)), _) => {
                    let kept = match action {
                        WriteResumeAction::Resume { resume_offset, .. } => resume_offset,
                        _ => 0,
                    };
                    let cancelled = matches!(fail, QueryFail::Interrupted);
                    return Ok(self.ended(self.stopped(kept, cancelled)));
                }
            }
            profile = self.profile;
        }
        Ok(self.ended(self.failed(refusal)))
    }

    /// Whether the device answers at all.
    async fn answers_a_ping(&self, service: &mut LiveService<'_>) -> Result<bool, String> {
        for _ in 0..PRESENCE_PINGS {
            if (self.cancelled)() {
                return Ok(false);
            }
            let pong = service
                .ping_device(self.target)
                .await
                .map_err(|err| note_link_error(self.state, service, &err))?;
            if pong.is_some() {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The device refused a chunk or the COMMIT. After a restart it has no session any more, but it
    /// still has the bytes, or the finished file; it is asked which.
    async fn refused(
        &self,
        service: &mut LiveService<'_>,
        detail: String,
        progress: &mut TransferProgress,
    ) -> Result<MotionPushDto, String> {
        let query = self
            .resume_command(service, self.file(), WriteResumeAction::Query, self.profile, progress)
            .await?;
        Ok(match query {
            Ok(held)
                if held.state == WriteResumeState::Resumable
                    && held.resume_offset > 0
                    && motion_resume::prefix_matches(&held, self.bytes) =>
            {
                let mut dto = self.stopped(held.resume_offset, false);
                dto.error_detail = detail;
                dto
            }
            // Only the COMMIT's own answer was lost: every byte had been acknowledged.
            Ok(held)
                if held.state == WriteResumeState::AlreadyStored
                    && progress.transferred_bytes as usize == self.bytes.len() =>
            {
                push_give_up_result(
                    self.path,
                    self.host_crc32,
                    PushPhase::Commit,
                    self.profile,
                    PushGiveUpVerdict::StoredVerified {
                        device_crc32: self.host_crc32,
                    },
                )
            }
            _ => self.failed(detail),
        })
    }

    /// A push that ended early on a device that keeps its partial. `kept` is what it is known to have.
    fn stopped(&self, kept: u32, cancelled: bool) -> MotionPushDto {
        let dto = if cancelled {
            push_cancelled(self.path, self.host_crc32)
        } else {
            let detail = push_give_up_detail(PushPhase::Chunk, self.profile);
            push_failure(self.path, self.host_crc32, detail, "pushNotStored")
        };
        if kept == 0 {
            return dto;
        }
        MotionPushDto {
            status_message: format!(
                "The motion file transfer ended early. The device keeps {kept} of {} bytes, and \
                 the push can be resumed.",
                self.bytes.len()
            ),
            outcome: Some("pushPartialKept".to_owned()),
            kept_bytes: Some(kept),
            ..dto
        }
    }

    fn failed(&self, detail: String) -> MotionPushDto {
        push_failure(self.path, self.host_crc32, detail, "pushDeviceError")
    }

    fn needs_choice(
        &self,
        state: MotionPushChoiceState,
        held: &WriteFileResumeStatus,
    ) -> MotionPushDto {
        MotionPushDto {
            status_message: "The device already holds data. Choose how to send the file.".to_owned(),
            error_detail: String::new(),
            outcome: Some(PUSH_NEEDS_CHOICE.to_owned()),
            choice: Some(MotionPushChoiceDto {
                state,
                held_bytes: held.resume_offset,
                total_bytes: self.bytes.len() as u32,
                held_total_bytes: held.held.total_size,
                held_crc32: held.held.crc32,
            }),
            ..self.failed(String::new())
        }
    }

    fn ended(&self, dto: MotionPushDto) -> PushOpening {
        PushOpening::Ended(Box::new(dto))
    }
}

/// Asks the motion file transfer in flight to stop.
///
/// **Takes no lock that a transfer holds.** `device_pull_motion_file`/`device_push_motion_file`
/// own `AppState::live_serial` for their whole run, so this command deliberately touches only
/// [`MotionTransferControl`]'s atomics — otherwise it would queue behind the very transfer it
/// exists to interrupt and land after it finished.
///
/// **Idempotent, and it cannot fail.** The return type is the DTO itself rather than a
/// `Result`, so pressing cancel when nothing is running is structurally incapable of raising an
/// error: it answers `cancelled: false` and says so. That case is normal, not exceptional — the
/// UI cannot know whether the transfer ended between the last progress event and the click.
/// Pressing it twice during one transfer is the same no-op a second time. Nothing here reports
/// success for a transfer, either: cancelling only sets a flag, and the transfer command itself
/// is what reports the outcome (always with `success: false` once the flag has been seen).
#[tauri::command]
pub fn device_cancel_motion_transfer(state: State<AppState>) -> MotionCancelDto {
    oplog::track_sync(
        &state,
        OpActor::Desktop,
        || device_cancel_motion_transfer_inner(state.clone()),
        |_| OpEntry::bare(OpAction::MotionFileCancel, &[]),
    )
}

/// [`device_cancel_motion_transfer`]'s body, without the history entry.
pub(crate) fn device_cancel_motion_transfer_inner(state: State<AppState>) -> MotionCancelDto {
    let cancelled = state.motion_transfer.request_cancel();
    MotionCancelDto {
        cancelled,
        status_message: if cancelled {
            "Cancelling the motion file transfer.".to_owned()
        } else {
            "No motion file transfer is in progress.".to_owned()
        },
    }
}

/// The running counters behind one transfer's `motion://transfer-progress` stream.
///
/// Both counters are per-transfer: a new [`TransferProgress`] is built at the top of each pull
/// and push, so `retries` on screen is this transfer's retransmissions and resets with it.
struct TransferProgress {
    device_id: i32,
    path: String,
    total_bytes: Option<u32>,
    transferred_bytes: u32,
    resumed_from_bytes: u32,
    retries: u32,
}

impl TransferProgress {
    fn new(device_id: i32, path: &str, total_bytes: Option<u32>) -> Self {
        Self {
            device_id,
            path: path.to_owned(),
            total_bytes,
            transferred_bytes: 0,
            resumed_from_bytes: 0,
            retries: 0,
        }
    }

    /// Emits the counters as they stand. A failed emit means no window is listening; the
    /// transfer is unaffected, the same way every other emitter in this app treats it.
    fn emit(&self, app: &AppHandle<impl Runtime>) {
        let _ = app.emit(
            MOTION_TRANSFER_PROGRESS,
            MotionTransferProgressPayload {
                device_id: self.device_id,
                path: self.path.clone(),
                transferred_bytes: self.transferred_bytes,
                resumed_from_bytes: self.resumed_from_bytes,
                total_bytes: self.total_bytes,
                retries: self.retries,
            },
        );
    }
}

/// What a finished transfer's DTO says, reduced to what the summary line needs.
struct TransferEnd<'a> {
    success: bool,
    cancelled: bool,
    outcome: Option<&'a str>,
    host_crc32: u32,
}

/// The `motion://transfer-finished` event of a transfer, next to its log line.
fn emit_transfer_end(
    app: &AppHandle<impl Runtime>,
    device_id: i32,
    path: &str,
    end: &Result<TransferEnd<'_>, &String>,
) {
    let outcome = match end {
        Ok(end) if end.success => "ok",
        Ok(end) if end.cancelled => "cancelled",
        Ok(end) if end.outcome == Some(PUSH_NEEDS_CHOICE) => "needsChoice",
        _ => "failed",
    };
    let _ = app.emit(
        MOTION_TRANSFER_FINISHED,
        MotionTransferFinishedPayload {
            device_id,
            path: path.to_owned(),
            outcome,
        },
    );
}

/// The one `acc::comm` line that closes a transfer (the start line is written by the command).
/// Every return path of a pull or push goes through here, so a transfer cannot end silently.
///
/// `info` for a success, a cancel the user asked for or a push that stopped to ask, `warn` for
/// anything else. The chunk
/// frames themselves are `trace` (see `acc_xbee::comm_log::classify`); `retries` counts this
/// transfer's stop-and-wait retransmissions, `transferred` the bytes the device has, of which
/// `resumed_from` were there before.
fn log_transfer_end(
    kind: &str,
    device_id: i32,
    path: &str,
    progress: &TransferProgress,
    started: Instant,
    end: Result<TransferEnd<'_>, &String>,
) {
    let ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let transferred = progress.transferred_bytes;
    let resumed_from = progress.resumed_from_bytes;
    let retries = progress.retries;
    match end {
        Ok(end) => {
            let outcome = end.outcome.unwrap_or(if end.success { "ok" } else { "failed" });
            let crc32 = (end.host_crc32 != 0).then(|| format!("{:08x}", end.host_crc32));
            if end.success || end.cancelled || outcome == PUSH_NEEDS_CHOICE {
                tracing::info!(
                    target: "acc::comm", kind, dev = device_id, path = %path, outcome,
                    transferred, resumed_from, retries, ms, crc32 = crc32.as_deref(), "motion transfer finished"
                );
            } else {
                tracing::warn!(
                    target: "acc::comm", kind, dev = device_id, path = %path, outcome,
                    transferred, resumed_from, retries, ms, crc32 = crc32.as_deref(), "motion transfer failed"
                );
            }
        }
        Err(error) => tracing::warn!(
            target: "acc::comm", kind, dev = device_id, path = %path, outcome = "error",
            transferred, resumed_from, retries, ms, error = %error, "motion transfer failed"
        ),
    }
}

/// What a motion command's stop-and-wait reports to and listens to.
struct Retries<'a> {
    /// How many attempts, and how far apart.
    profile: PushProfile,
    /// Where a port error is reported (`note_link_error`).
    state: &'a AppState,
    /// The transfer's retransmission counter.
    count: &'a mut u32,
    /// Asked before each resend and through the wait before it; `true` abandons the command.
    /// Never `true` once the device may hold the whole file (see
    /// [`cancel_abort_discards_the_partial_file`]).
    interrupted: &'a (dyn Fn() -> bool + Sync),
}

/// The longest a retry's backoff goes without looking for a cancel or a Stop.
const RETRY_CANCEL_POLL: Duration = Duration::from_millis(100);

/// Waits out a retry's backoff, or returns `true` as soon as `interrupted` does.
async fn backoff_interrupted(delay_ms: u64, interrupted: &(dyn Fn() -> bool + Sync)) -> bool {
    let until = tokio::time::Instant::now() + Duration::from_millis(delay_ms);
    loop {
        if interrupted() {
            return true;
        }
        let left = until.saturating_duration_since(tokio::time::Instant::now());
        if left.is_zero() {
            return false;
        }
        tokio::time::sleep(left.min(RETRY_CANCEL_POLL)).await;
    }
}

/// One motion command, sent stop-and-wait: the identical frame is re-sent on silence, up to
/// the attempts of `retry.profile` with its `retry_delay_ms` between them. The inner `Err` is
/// [`QueryFail::GaveUp`], or [`QueryFail::Interrupted`] when `retry.interrupted` cut the retries
/// short; an attempt already on the air is waited out first. The outer `Err` is returned on the
/// first failure and never retried.
///
/// `retry.count` is incremented once per **retransmission** — so a command answered first time
/// adds nothing, and a command that gave up adds one less than its attempts. The caller passes the
/// transfer's own counter, which is what keeps the number on screen scoped to this transfer.
///
/// `requested_offset` is the offset `0x24`/`0x27` asked about, and is what lets a stale answer to
/// a previous attempt be told apart from this one's — see [`is_fresh_motion_answer`]. For `0x29` it
/// is the `op`; `None` for the three commands whose answers carry neither.
async fn send_motion_command(
    service: &mut LiveService<'_>,
    target: u8,
    cmd: BinaryCommand,
    packet: &[u8],
    requested_offset: Option<u32>,
    retry: Retries<'_>,
) -> Result<Result<Vec<u8>, QueryFail>, String> {
    for attempt in 1..=retry.profile.attempts {
        let response = service
            .send_binary_query_accepting(target, cmd, packet, |frame| {
                is_fresh_motion_answer(cmd, requested_offset, frame)
            })
            .await
            .map_err(|err| note_link_error(retry.state, service, &err))?;
        match decide_after_attempt(retry.profile, attempt, response.is_some()) {
            AttemptDecision::Accept => return Ok(response.ok_or(QueryFail::GaveUp)),
            AttemptDecision::Retry { delay_ms } => {
                if backoff_interrupted(delay_ms, retry.interrupted).await {
                    return Ok(Err(QueryFail::Interrupted));
                }
                *retry.count += 1;
            }
            AttemptDecision::GiveUp => break,
        }
    }
    Ok(Err(QueryFail::GaveUp))
}

/// Why [`motion_query`] produced no parsed answer. The cases are kept apart because a push
/// owes the device an abort COMMIT on [`QueryFail::GaveUp`] and [`QueryFail::Interrupted`] and
/// must never send one on [`QueryFail::Detail`].
enum QueryFail {
    /// Every attempt went unanswered.
    GaveUp,
    /// A cancel or a Stop ended the retries of an unanswered command.
    Interrupted,
    /// The device answered, but with an `ERR_*` frame (its own sentence) or a payload `parse`
    /// rejected (`MotionReply::malformed`).
    Detail(String),
}

/// How [`motion_query`] reads an answer: the opcode's parser, and the failure text for a payload
/// it rejects.
struct MotionReply<T> {
    parse: fn(&[u8]) -> Option<T>,
    malformed: &'static str,
}

/// [`send_motion_command`], then the OK-payload check and `reply.parse` that every motion answer
/// goes through. `send_motion_command`'s `Err` is the outer `Err`, so the caller's `?` still
/// propagates it unretried; the inner `Err` is what the caller turns into a failure DTO.
async fn motion_query<T>(
    service: &mut LiveService<'_>,
    target: u8,
    cmd: BinaryCommand,
    packet: &[u8],
    requested_offset: Option<u32>,
    retry: Retries<'_>,
    reply: MotionReply<T>,
) -> Result<Result<T, QueryFail>, String> {
    let frame =
        match send_motion_command(service, target, cmd, packet, requested_offset, retry).await? {
            Ok(frame) => frame,
            Err(fail) => return Ok(Err(fail)),
        };

    let payload = match firmware::try_ok_payload(Some(frame.as_slice())) {
        Ok(payload) => payload,
        Err(detail) => return Ok(Err(QueryFail::Detail(detail))),
    };

    Ok((reply.parse)(&payload).ok_or_else(|| QueryFail::Detail(reply.malformed.to_owned())))
}

/// Cleanup after a push gave up or was cancelled: one abort `CMD_WRITE_FILE_COMMIT` for the same
/// path, at most `abort_commit_attempts` attempts. Stops early once the device answers at all,
/// and returns that answer: a give-up feeds it to [`push_give_up_verdict`], because the abort may
/// have *stored* the file (its CRC matches once every byte is buffered). A cancel ignores it.
///
/// While `interrupted` says a cancel or a Stop wants the port, there is no second attempt, and the
/// one there is waits no longer than any other command would.
async fn abort_push(
    state: &AppState,
    service: &mut LiveService<'_>,
    target: u8,
    path: &str,
    phase: PushPhase,
    interrupted: &(dyn Fn() -> bool + Sync),
) -> AbortCommitAnswer {
    let packet = encode_write_file_commit(HOST_ID, target, path);
    if interrupted() {
        service.set_exchange_tuning(ExchangeTuning::default());
    }
    for attempt in 0..abort_commit_attempts(phase) {
        if attempt > 0 && interrupted() {
            break;
        }
        let response = service
            .send_binary_query(target, BinaryCommand::WriteFileCommit, &packet)
            .await;
        match response {
            Ok(Some(frame)) => return AbortCommitAnswer::from_frame(&frame),
            Ok(None) => {}
            Err(err) => {
                note_link_error(state, service, &err);
                if !service.is_open() {
                    break;
                }
            }
        }
    }
    AbortCommitAnswer::NoAnswer
}

// ── pure helpers — factored out so the edge cases are unit-testable without a live device ──

/// `Motion/`-only files from a `GET_FILES` listing: not a directory, and
/// `acc_protocol::motion::is_motion_file_path` accepts the path.
fn motion_files_from_entries(entries: &[deserializer::FileEntry]) -> Vec<MotionFileDto> {
    entries
        .iter()
        .filter(|entry| !entry.is_directory && is_motion_file_path(&entry.path))
        .map(|entry| MotionFileDto {
            name: entry.name.clone(),
            size: i32::try_from(entry.size).unwrap_or(i32::MAX),
            path: entry.path.clone(),
        })
        .collect()
}

/// One step of the `CMD_READ_FILE_CHUNK` assembly loop: validates `chunk` against the offset
/// that was just requested and the overall `MAX_MOTION_FILE_BYTES` cap, then appends its data to
/// `bytes`. Returns `Ok(true)` when this chunk ends the file, `Ok(false)` when the loop must
/// keep going, `Err(detail)` on any violation (the caller turns that into a failure DTO and lets
/// `bytes` — the partial file — be dropped).
///
/// The empty-chunk-without-EOF check is mandatory: without it, a device that returns nothing and
/// never sets the EOF flag would spin this loop forever.
fn fold_read_chunk(
    bytes: &mut Vec<u8>,
    requested_offset: u32,
    chunk: &deserializer::ReadFileChunk,
) -> Result<bool, String> {
    if chunk.offset != requested_offset {
        return Err(format!(
            "Device answered offset {} for a chunk requested at offset {requested_offset}.",
            chunk.offset
        ));
    }

    if bytes.len() + chunk.data.len() > MAX_MOTION_FILE_BYTES as usize {
        return Err("Assembled file would exceed the maximum motion file size.".to_owned());
    }

    bytes.extend_from_slice(&chunk.data);

    if chunk.end_of_file {
        return Ok(true);
    }

    if chunk.data.is_empty() {
        return Err("Device returned an empty chunk without signalling end-of-file.".to_owned());
    }

    Ok(false)
}

// ── telling this attempt's answer from the previous attempt's (0x24 / 0x27 only) ──────────

/// Whether `frame` is an answer to the attempt now waiting, rather than a late answer to one of
/// its predecessors.
///
/// The mirror of VD's `0x27` duplicate re-ack. Because the stop-and-wait re-sends the identical
/// frame, one request can produce two answers, and the correlator keys only on
/// `(device, command)` — so the first attempt's ack can be handed to the *next* chunk's query and
/// fail it on offset mismatch. `0x24` and `0x27` answers echo the offset they are about, which is
/// enough to tell the two apart:
///
/// * **Lower than requested** — a stale duplicate of an answer already accepted. Discarded; the
///   query keeps waiting inside the same response window. Not a response, not a failure.
/// * **Equal** — this attempt's answer.
/// * **Higher than requested** — not a staleness problem but a device fault, and it stays one:
///   this accepts it so [`fold_read_chunk`] / [`check_chunk_ack`] fail the transfer as before.
///
/// Anything with no offset to read — the other three opcodes, an `ERR_*` frame, a malformed
/// payload — is accepted, leaving every existing verdict exactly where it was.
///
/// `0x29` has the same problem between its operations and echoes its `op` instead: "this can be
/// resumed" must not pass for "resumed". There an answer to any other `op` is a stale one.
fn is_fresh_motion_answer(cmd: BinaryCommand, requested: Option<u32>, frame: &[u8]) -> bool {
    let (Some(requested), Some(echoed)) = (requested, echoed_key(cmd, frame)) else {
        return true;
    };
    if cmd == BinaryCommand::WriteFileResume {
        echoed == requested
    } else {
        echoed >= requested
    }
}

/// The offset a `0x24` or `0x27` answer echoes or the `op` of a `0x29` one, or `None` when there is
/// none to read.
fn echoed_key(cmd: BinaryCommand, frame: &[u8]) -> Option<u32> {
    let payload = firmware::try_ok_payload(Some(frame)).ok()?;
    match cmd {
        BinaryCommand::ReadFileChunk => {
            deserializer::parse_read_file_chunk_response(&payload).map(|chunk| chunk.offset)
        }
        BinaryCommand::WriteFileChunk => {
            deserializer::parse_write_file_chunk_response(&payload).map(|ack| ack.offset)
        }
        BinaryCommand::WriteFileResume => {
            parse_write_file_resume_response(&payload).map(|status| status.op.as_u8().into())
        }
        _ => None,
    }
}

// ── stop-and-wait retry (motion commands only; 0x20-0x23 are untouched, see the module doc) ──

/// What the stop-and-wait loop does after one attempt. `Err` from `send_binary_query` never
/// reaches here — the caller propagates it with `?`, which is what keeps it from being retried.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AttemptDecision {
    /// A response frame arrived (OK or any ERR_*). Stop-and-wait is satisfied; stop retrying.
    Accept,
    /// Silence, and attempts remain: wait, then re-send the identical frame.
    Retry { delay_ms: u64 },
    /// Silence on the last allowed attempt.
    GiveUp,
}

/// `responded` is whether the attempt returned `Ok(Some(_))`.
fn decide_after_attempt(profile: PushProfile, attempt: u32, responded: bool) -> AttemptDecision {
    if responded {
        return AttemptDecision::Accept;
    }
    match profile.retry_delay_ms(attempt) {
        Some(delay_ms) => AttemptDecision::Retry { delay_ms },
        None => AttemptDecision::GiveUp,
    }
}

/// Which phase of a push gave up — decides what cleanup the device is owed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PushPhase {
    Begin,
    Chunk,
    Commit,
}

/// Abort-COMMIT attempts owed by a give-up in `phase`.
///
/// BEGIN/CHUNK: the device may be holding an open write session, so one abort
/// `CMD_WRITE_FILE_COMMIT` goes out to make it delete the partial file and free the session — at
/// most 2 attempts, one when a cancel or a Stop is waiting ([`abort_push`]); its answer decides
/// what a give-up reports ([`push_give_up_verdict`]).
/// COMMIT: zero, because the device may already have stored the file and nothing more should go
/// out.
fn abort_commit_attempts(phase: PushPhase) -> u32 {
    match phase {
        PushPhase::Begin | PushPhase::Chunk => 2,
        PushPhase::Commit => 0,
    }
}

/// Whether honouring a cancel at this point still lets the abort `CMD_WRITE_FILE_COMMIT` throw
/// the device's partial buffer away.
///
/// **This is the rule that keeps a cancelled push from storing a file.** The abort is an
/// ordinary COMMIT: the device CRC32s whatever it has buffered and compares it against the
/// `expected_crc32` BEGIN declared (contract §3.5). While the buffer is short of `total_bytes`
/// those two disagree, so the device deletes the partial file and frees the session — the
/// cleanup a cancel wants. Once every byte has been acked they *agree*, and the very same abort
/// would commit the file instead.
///
/// So once BEGIN is out, `device_push_motion_file` honours a cancel only where the buffer is
/// certainly short: at the top of the chunk loop, where the chunk about to be sent has not been
/// sent yet, and between the retries of BEGIN or of a chunk that is not the last. A check during
/// the last chunk's or COMMIT's retries, or between the last chunk and COMMIT, would silently
/// invert the behaviour. A zero-length push never enters that loop and does not interrupt its
/// BEGIN either, so it has no cancel point after BEGIN is sent.
fn cancel_abort_discards_the_partial_file(acked_bytes: u32, total_bytes: u32) -> bool {
    acked_bytes < total_bytes
}

/// The detail text for a push that gave up in `phase`. Never claims the file was stored.
///
/// BEGIN/CHUNK: only reached via [`PushGiveUpVerdict::NotStored`] — the device's buffer was
/// provably short, so the abort COMMIT deleted it and "not stored" is safe to say. COMMIT (also
/// used for [`PushGiveUpVerdict::Unconfirmed`]): the device may or may not have stored the file
/// by the time it stopped answering, so this says only that the commit was not confirmed and
/// must not claim either outcome.
fn push_give_up_detail(phase: PushPhase, profile: PushProfile) -> String {
    let attempts = profile.attempts;
    match phase {
        PushPhase::Begin | PushPhase::Chunk => format!(
            "The device stopped answering after {attempts} attempts. \
             The push failed and the file was not stored."
        ),
        PushPhase::Commit => format!(
            "The device stopped answering after {attempts} attempts and did not \
             confirm the commit."
        ),
    }
}

/// The detail text for a pull that gave up on `CMD_READ_FILE_CHUNK` or `CMD_FILE_CRC32`. A pull
/// has no device-side state, so unlike [`push_give_up_detail`] there is nothing to qualify.
fn pull_give_up_detail() -> String {
    let attempts = PushProfile::BASELINE.attempts;
    format!("The device stopped answering after {attempts} attempts.")
}

/// Builds the final [`MotionPullDto`] from the assembled bytes and the device's own
/// `CMD_FILE_CRC32` answer: computes the host CRC32 and the match verdict. `success` tracks
/// `crc_matches` only; the bytes and both CRCs are always included so a mismatch is diagnosable.
fn build_pull_result(path: String, bytes: Vec<u8>, device_crc32: u32) -> MotionPullDto {
    let host_crc32 = crc32_iso_hdlc(&bytes);
    let crc_matches = host_crc32 == device_crc32;
    let size = i32::try_from(bytes.len()).unwrap_or(i32::MAX);

    MotionPullDto {
        success: crc_matches,
        status_message: if crc_matches {
            format!("Pulled motion file ({size} bytes); CRC32 matches the device.")
        } else {
            "Pulled motion file, but its CRC32 does not match the device's stored copy — the \
             assembled bytes and the device's copy disagree."
                .to_owned()
        },
        error_detail: if crc_matches {
            String::new()
        } else {
            "CRC32 mismatch between the assembled bytes and the device's stored copy.".to_owned()
        },
        outcome: Some(if crc_matches { "pullOk" } else { "pullCrcMismatch" }.to_owned()),
        path,
        bytes,
        size,
        host_crc32,
        device_crc32,
        crc_matches,
        cancelled: false,
    }
}

/// Pre-flight checks for `device_push_motion_file`, run before anything is sent: an oversized
/// buffer or a path outside `Motion/` is rejected locally instead of on the wire.
fn validate_push_request(path: &str, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_MOTION_FILE_BYTES as usize {
        return Err(format!(
            "File is {} bytes, exceeding the {MAX_MOTION_FILE_BYTES}-byte motion file limit.",
            bytes.len()
        ));
    }
    if !is_motion_file_path(path) {
        return Err(format!("\"{path}\" is not a direct child of Motion/."));
    }
    Ok(())
}

/// Validates one `CMD_WRITE_FILE_CHUNK` ack against what was just sent (same path, same offset).
fn check_chunk_ack(
    path: &str,
    sent_offset: u32,
    ack: &deserializer::WriteFileChunkAck,
) -> Result<(), String> {
    if ack.path != path || ack.offset != sent_offset {
        return Err(format!(
            "Device acknowledged (path \"{}\", offset {}) but host sent (path \"{path}\", \
             offset {sent_offset}).",
            ack.path, ack.offset
        ));
    }
    Ok(())
}

/// Builds the final [`MotionPushDto`] from the `CMD_WRITE_FILE_COMMIT` response. `matched ==
/// false` is never reported as success — the device has already discarded the partial file
/// (§3.5), so the message must say so rather than imply the file was stored.
fn build_push_result(
    path: String,
    host_crc32: u32,
    commit: deserializer::WriteFileCommit,
) -> MotionPushDto {
    MotionPushDto {
        success: commit.matched,
        matched: commit.matched,
        status_message: if commit.matched {
            "Pushed motion file; the device's stored CRC32 matches.".to_owned()
        } else {
            "Failed to push motion file: the device's stored CRC32 did not match, and it \
             discarded the partial file. The file was not stored."
                .to_owned()
        },
        error_detail: if commit.matched {
            String::new()
        } else {
            "CRC32 mismatch on commit; device discarded the partial file.".to_owned()
        },
        outcome: Some(if commit.matched { "pushStoredMatched" } else { "pushCrcMismatch" }.to_owned()),
        path,
        host_crc32,
        device_crc32: commit.device_crc32,
        cancelled: false,
        choice: None,
        kept_bytes: None,
    }
}

fn pull_failure(path: &str, detail: String, outcome: &str) -> MotionPullDto {
    MotionPullDto {
        success: false,
        path: path.to_owned(),
        bytes: Vec::new(),
        size: 0,
        host_crc32: 0,
        device_crc32: 0,
        crc_matches: false,
        cancelled: false,
        status_message: format!("Failed to pull motion file: {detail}"),
        error_detail: detail,
        outcome: Some(outcome.to_owned()),
    }
}

/// A pull the user cancelled. `success` is `false` and the assembled bytes are dropped, so
/// nothing downstream can mistake this for a completed pull — the Motion tab only writes a file
/// to disk on `crcMatches`, which a cancel never reaches.
fn pull_cancelled(path: &str) -> MotionPullDto {
    MotionPullDto {
        success: false,
        path: path.to_owned(),
        bytes: Vec::new(),
        size: 0,
        host_crc32: 0,
        device_crc32: 0,
        crc_matches: false,
        cancelled: true,
        status_message: "Motion file transfer cancelled. Nothing was received.".to_owned(),
        error_detail: String::new(),
        outcome: Some("pullCancelled".to_owned()),
    }
}

/// The [`MotionPushDto`] for a BEGIN/CHUNK give-up, once [`push_give_up_verdict`] has read the
/// abort COMMIT's answer. `StoredVerified` is a success: the device itself answered `match = 1`
/// with the host's CRC32 for this path.
fn push_give_up_result(
    path: &str,
    host_crc32: u32,
    phase: PushPhase,
    profile: PushProfile,
    verdict: PushGiveUpVerdict,
) -> MotionPushDto {
    match verdict {
        PushGiveUpVerdict::NotStored => {
            push_failure(path, host_crc32, push_give_up_detail(phase, profile), "pushNotStored")
        }
        PushGiveUpVerdict::Unconfirmed => push_failure(
            path,
            host_crc32,
            push_give_up_detail(PushPhase::Commit, profile),
            "pushUnconfirmed",
        ),
        PushGiveUpVerdict::StoredVerified { device_crc32 } => MotionPushDto {
            success: true,
            path: path.to_owned(),
            matched: true,
            host_crc32,
            device_crc32,
            cancelled: false,
            status_message: "Pushed motion file; acknowledgements were lost, but the device \
                             confirmed its stored CRC32 matches."
                .to_owned(),
            error_detail: String::new(),
            outcome: Some("pushStoredVerified".to_owned()),
            choice: None,
            kept_bytes: None,
        },
    }
}

fn push_failure(path: &str, host_crc32: u32, detail: String, outcome: &str) -> MotionPushDto {
    MotionPushDto {
        success: false,
        path: path.to_owned(),
        matched: false,
        host_crc32,
        device_crc32: 0,
        cancelled: false,
        status_message: format!("Failed to push motion file: {detail}"),
        error_detail: detail,
        outcome: Some(outcome.to_owned()),
        choice: None,
        kept_bytes: None,
    }
}

/// A push the user cancelled. `success`/`matched` stay `false`, and the message says the file
/// was not stored: the cancel point guarantees the device's buffer was short
/// ([`cancel_abort_discards_the_partial_file`]), so the abort COMMIT that just went out
/// deleted it. `error_detail` is empty — a cancel is a choice, not a fault to diagnose.
fn push_cancelled(path: &str, host_crc32: u32) -> MotionPushDto {
    MotionPushDto {
        success: false,
        path: path.to_owned(),
        matched: false,
        host_crc32,
        device_crc32: 0,
        cancelled: true,
        status_message: "Motion file transfer cancelled. The file was not stored.".to_owned(),
        error_detail: String::new(),
        outcome: Some("pushCancelled".to_owned()),
        choice: None,
        kept_bytes: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(is_directory: bool, path: &str, name: &str, size: u64) -> deserializer::FileEntry {
        deserializer::FileEntry {
            is_directory,
            parent_index: -1,
            size,
            name: name.to_owned(),
            path: path.to_owned(),
        }
    }

    fn chunk(offset: u32, data: &[u8], end_of_file: bool) -> deserializer::ReadFileChunk {
        deserializer::ReadFileChunk {
            offset,
            data: data.to_vec(),
            end_of_file,
        }
    }

    fn ack(path: &str, offset: u32) -> deserializer::WriteFileChunkAck {
        deserializer::WriteFileChunkAck {
            path: path.to_owned(),
            offset,
        }
    }

    // ── listing filter ───────────────────────────────────────────────

    #[test]
    fn motion_files_from_entries_keeps_only_direct_motion_children() {
        let entries = vec![
            entry(true, "Motion", "Motion", 0),
            entry(false, "Motion/a.bin", "a.bin", 42),
            entry(false, "Media/clip.csv", "clip.csv", 7),
            entry(false, "Motion/sub/b.bin", "b.bin", 9),
        ];

        let files = motion_files_from_entries(&entries);

        assert_eq!(1, files.len());
        assert_eq!("a.bin", files[0].name);
        assert_eq!("Motion/a.bin", files[0].path);
        assert_eq!(42, files[0].size);
    }

    // ── chunked read assembly (0x24) ─────────────────────────────────

    #[test]
    fn fold_read_chunk_appends_and_continues_when_not_eof() {
        let mut bytes = Vec::new();
        let is_eof = fold_read_chunk(&mut bytes, 0, &chunk(0, b"abc", false)).expect("accepted");

        assert!(!is_eof);
        assert_eq!(b"abc", bytes.as_slice());
    }

    #[test]
    fn fold_read_chunk_stops_on_the_eof_flag() {
        let mut bytes = Vec::new();
        let is_eof = fold_read_chunk(&mut bytes, 0, &chunk(0, b"abc", true)).expect("accepted");

        assert!(is_eof);
        assert_eq!(b"abc", bytes.as_slice());
    }

    #[test]
    fn fold_read_chunk_accepts_a_zero_byte_file() {
        let mut bytes = Vec::new();
        let is_eof = fold_read_chunk(&mut bytes, 0, &chunk(0, b"", true)).expect("accepted");

        assert!(is_eof);
        assert!(bytes.is_empty());
    }

    #[test]
    fn fold_read_chunk_rejects_an_offset_that_does_not_match_the_request() {
        let mut bytes = Vec::new();
        let err = fold_read_chunk(&mut bytes, 10, &chunk(4, b"abc", false)).unwrap_err();

        assert!(err.contains("offset"));
        assert!(bytes.is_empty(), "a rejected chunk must not be appended");
    }

    #[test]
    fn fold_read_chunk_rejects_an_empty_chunk_that_does_not_claim_eof() {
        // Without this guard a buggy or faulted device that returns nothing and never sets EOF
        // would spin the pull loop forever.
        let mut bytes = Vec::new();
        let err = fold_read_chunk(&mut bytes, 0, &chunk(0, b"", false)).unwrap_err();

        assert!(err.contains("empty chunk"));
    }

    #[test]
    fn fold_read_chunk_rejects_growing_past_the_motion_file_cap() {
        let mut bytes = vec![0u8; MAX_MOTION_FILE_BYTES as usize];
        let requested_offset = bytes.len() as u32;
        let err =
            fold_read_chunk(&mut bytes, requested_offset, &chunk(requested_offset, &[0], false))
                .unwrap_err();

        assert!(err.contains("maximum motion file size"));
        assert_eq!(
            MAX_MOTION_FILE_BYTES as usize,
            bytes.len(),
            "a rejected chunk must not be appended"
        );
    }

    // ── CRC32 comparison / pull result (0x25) ───────────────────────

    #[test]
    fn build_pull_result_succeeds_when_crc32_matches() {
        let bytes = b"123456789".to_vec();
        let device_crc32 = crc32_iso_hdlc(&bytes);

        let dto = build_pull_result("Motion/a.bin".to_owned(), bytes.clone(), device_crc32);

        assert!(dto.success);
        assert!(dto.crc_matches);
        assert_eq!(0xCBF4_3926, dto.host_crc32);
        assert_eq!(device_crc32, dto.device_crc32);
        assert_eq!(bytes, dto.bytes);
        assert!(dto.error_detail.is_empty());
    }

    #[test]
    fn build_pull_result_fails_but_keeps_the_bytes_when_crc32_disagrees() {
        let bytes = b"123456789".to_vec();
        let wrong_device_crc32 = crc32_iso_hdlc(&bytes) ^ 1;

        let dto = build_pull_result("Motion/a.bin".to_owned(), bytes.clone(), wrong_device_crc32);

        assert!(!dto.success);
        assert!(!dto.crc_matches);
        assert_eq!(
            bytes, dto.bytes,
            "the only diagnosis available on a mismatch must not be dropped"
        );
        assert!(!dto.error_detail.is_empty());
    }

    // ── chunked write ack checking (0x27) ────────────────────────────

    #[test]
    fn check_chunk_ack_accepts_a_matching_ack() {
        check_chunk_ack("Motion/a.bin", 128, &ack("Motion/a.bin", 128)).expect("accepted");
    }

    #[test]
    fn check_chunk_ack_rejects_a_mismatched_offset() {
        check_chunk_ack("Motion/a.bin", 128, &ack("Motion/a.bin", 64)).unwrap_err();
    }

    #[test]
    fn check_chunk_ack_rejects_a_mismatched_path() {
        check_chunk_ack("Motion/a.bin", 0, &ack("Motion/b.bin", 0)).unwrap_err();
    }

    // ── commit / push result (0x28) ──────────────────────────────────

    #[test]
    fn build_push_result_succeeds_when_device_confirms_the_match() {
        let commit = deserializer::WriteFileCommit {
            path: "Motion/a.bin".to_owned(),
            matched: true,
            device_crc32: 0xCBF4_3926,
        };

        let dto = build_push_result("Motion/a.bin".to_owned(), 0xCBF4_3926, commit);

        assert!(dto.success);
        assert!(dto.matched);
        assert!(dto.error_detail.is_empty());
    }

    #[test]
    fn build_push_result_never_reports_success_on_a_mismatch() {
        let commit = deserializer::WriteFileCommit {
            path: "Motion/a.bin".to_owned(),
            matched: false,
            device_crc32: 0x1111_1111,
        };

        let dto = build_push_result("Motion/a.bin".to_owned(), 0xCBF4_3926, commit);

        assert!(!dto.success);
        assert!(!dto.matched);
        assert!(!dto.status_message.contains("file was stored"));
        assert!(
            dto.status_message.contains("not stored") || dto.status_message.contains("discarded")
        );
    }

    // ── push pre-flight validation (nothing goes on the wire) ───────

    #[test]
    fn validate_push_request_rejects_an_oversized_file() {
        let bytes = vec![0u8; MAX_MOTION_FILE_BYTES as usize + 1];
        validate_push_request("Motion/a.bin", &bytes).unwrap_err();
    }

    #[test]
    fn validate_push_request_rejects_a_path_outside_motion() {
        validate_push_request("Media/a.bin", &[]).unwrap_err();
    }

    #[test]
    fn validate_push_request_accepts_a_zero_length_file() {
        validate_push_request("Motion/a.bin", &[]).expect("zero-length push is legal");
    }

    // ── stale-answer rejection by echoed offset (0x24 / 0x27) ───────

    /// `[SrcId][TarId][Cmd][Status][PayloadLen LE]` + payload — what a device's answer looks
    /// like by the time `send_binary_query_accepting` hands it to the predicate.
    fn response_frame(cmd: BinaryCommand, status: u8, payload: &[u8]) -> Vec<u8> {
        let mut frame = vec![1, HOST_ID, cmd.as_u8(), status];
        frame.extend_from_slice(&(payload.len() as u16).to_le_bytes());
        frame.extend_from_slice(payload);
        frame
    }

    /// A `0x24` answer: `offset(4) + data_len(2) + data + flags(1)`.
    fn read_chunk_frame(offset: u32, data: &[u8], end_of_file: bool) -> Vec<u8> {
        let mut payload = Vec::new();
        payload.extend_from_slice(&offset.to_le_bytes());
        payload.extend_from_slice(&(data.len() as u16).to_le_bytes());
        payload.extend_from_slice(data);
        payload.push(u8::from(end_of_file));
        response_frame(BinaryCommand::ReadFileChunk, 0, &payload)
    }

    /// A `0x27` ack: `path_len(2) + path + offset(4)`.
    fn chunk_ack_frame(path: &str, offset: u32) -> Vec<u8> {
        let mut payload = Vec::new();
        payload.extend_from_slice(&(path.len() as u16).to_le_bytes());
        payload.extend_from_slice(path.as_bytes());
        payload.extend_from_slice(&offset.to_le_bytes());
        response_frame(BinaryCommand::WriteFileChunk, 0, &payload)
    }

    #[test]
    fn a_chunk_ack_echoing_a_lower_offset_is_discarded_as_stale() {
        // The ack for the chunk at 0, arriving while the chunk at 4083 is the one being waited
        // for: a duplicate of an answer already accepted, not this query's.
        assert!(!is_fresh_motion_answer(
            BinaryCommand::WriteFileChunk,
            Some(4_083),
            &chunk_ack_frame("Motion/a.bin", 0)
        ));
    }

    #[test]
    fn a_chunk_ack_echoing_the_requested_offset_is_accepted() {
        assert!(is_fresh_motion_answer(
            BinaryCommand::WriteFileChunk,
            Some(4_083),
            &chunk_ack_frame("Motion/a.bin", 4_083)
        ));
    }

    #[test]
    fn a_chunk_ack_echoing_a_higher_offset_still_reaches_the_offset_check() {
        // A higher offset is a device fault, not a stale duplicate, so the predicate lets it
        // through and `check_chunk_ack` fails the push exactly as it did before.
        let frame = chunk_ack_frame("Motion/a.bin", 8_166);
        assert!(is_fresh_motion_answer(
            BinaryCommand::WriteFileChunk,
            Some(4_083),
            &frame
        ));
        check_chunk_ack("Motion/a.bin", 4_083, &ack("Motion/a.bin", 8_166)).unwrap_err();
    }

    #[test]
    fn a_read_chunk_answer_echoing_a_lower_offset_is_discarded_as_stale() {
        assert!(!is_fresh_motion_answer(
            BinaryCommand::ReadFileChunk,
            Some(4_083),
            &read_chunk_frame(0, b"abc", false)
        ));
        assert!(is_fresh_motion_answer(
            BinaryCommand::ReadFileChunk,
            Some(4_083),
            &read_chunk_frame(4_083, b"abc", false)
        ));
    }

    #[test]
    fn a_read_chunk_answer_echoing_a_higher_offset_still_reaches_the_offset_check() {
        assert!(is_fresh_motion_answer(
            BinaryCommand::ReadFileChunk,
            Some(4_083),
            &read_chunk_frame(8_166, b"abc", false)
        ));

        let mut bytes = Vec::new();
        fold_read_chunk(&mut bytes, 4_083, &chunk(8_166, b"abc", false)).unwrap_err();
    }

    #[test]
    fn answers_with_no_offset_to_read_are_always_accepted() {
        // The three commands whose answers carry no offset keep today's behaviour: whatever the
        // correlator matched is this query's answer.
        let commit = response_frame(BinaryCommand::WriteFileCommit, 0, &[]);
        assert!(is_fresh_motion_answer(
            BinaryCommand::WriteFileCommit,
            None,
            &commit
        ));

        // An `ERR_*` frame has no readable ack payload, and §3 of `docs/link-recovery.md` says a
        // response frame of any kind stops the stop-and-wait — so it must not be discarded.
        let rejected = response_frame(BinaryCommand::WriteFileChunk, 1, &[0x03]);
        assert!(is_fresh_motion_answer(
            BinaryCommand::WriteFileChunk,
            Some(4_083),
            &rejected
        ));

        // So does an OK frame whose payload the strict decoder cannot read.
        let malformed = response_frame(BinaryCommand::WriteFileChunk, 0, &[0x01]);
        assert!(is_fresh_motion_answer(
            BinaryCommand::WriteFileChunk,
            Some(4_083),
            &malformed
        ));
    }

    #[test]
    fn a_cmd_error_refusal_is_accepted_and_carries_the_devices_own_message() {
        // The device refuses under `CMD_ERROR (0xFF)` rather than the opcode it was asked with
        // (`DeviceSim::error`), so the frame has no offset to echo and the predicate must let it
        // through — for the correlator's part, see `ResponseCorrelator::take_motion_error`.
        // `try_ok_payload` then turns it into the device's own sentence, with no retransmission.
        let file_not_found = response_frame(BinaryCommand::Error, 1, &[0x04, 0x00]);
        assert!(is_fresh_motion_answer(
            BinaryCommand::ReadFileChunk,
            Some(4_083),
            &file_not_found
        ));
        assert_eq!(
            firmware::try_ok_payload(Some(file_not_found.as_slice())).unwrap_err(),
            "File not found."
        );

        let invalid_param = response_frame(BinaryCommand::Error, 1, &[0x03, 0x00]);
        assert!(is_fresh_motion_answer(
            BinaryCommand::WriteFileBegin,
            None,
            &invalid_param
        ));
        assert_eq!(
            firmware::try_ok_payload(Some(invalid_param.as_slice())).unwrap_err(),
            "Device rejected the request parameters."
        );

        let tx_busy = response_frame(BinaryCommand::Error, 1, &[0x07, 0x00]);
        assert!(is_fresh_motion_answer(
            BinaryCommand::WriteFileBegin,
            None,
            &tx_busy
        ));
        assert_eq!(
            firmware::try_ok_payload(Some(tx_busy.as_slice())).unwrap_err(),
            "Device transmitter is busy. Try again."
        );
    }

    // ── stop-and-wait retry schedule (0x24-0x28 only; 0x20-0x23 is untouched) ─────────

    #[test]
    fn retry_delay_ms_follows_the_500_1000_2000_4000_schedule_then_stops() {
        assert_eq!(Some(500), PushProfile::BASELINE.retry_delay_ms(1));
        assert_eq!(Some(1_000), PushProfile::BASELINE.retry_delay_ms(2));
        assert_eq!(Some(2_000), PushProfile::BASELINE.retry_delay_ms(3));
        assert_eq!(Some(4_000), PushProfile::BASELINE.retry_delay_ms(4));
        assert_eq!(None, PushProfile::BASELINE.retry_delay_ms(5), "5 attempts total: no fifth delay");
        assert_eq!(None, PushProfile::BASELINE.retry_delay_ms(6), "the loop cannot be made to run on past 5");
    }

    /// Mirrors `send_motion_command`'s loop step for step — if that loop changes, this must
    /// change with it. `outcomes` stands in for what `send_binary_query` would have returned on
    /// each attempt; `Err` is propagated immediately (the production `?`), `Ok(Some(_))` is
    /// accepted, and `Ok(None)` is handed to `decide_after_attempt` exactly as the loop does.
    fn drive(outcomes: &[Result<Option<Vec<u8>>, String>]) -> (Vec<u64>, Option<&'static str>) {
        let mut retries = 0;
        drive_counting(outcomes, &mut retries)
    }

    /// As [`drive`], but also mirrors the production `*retries += 1` on the retry branch so the
    /// per-transfer counter can be asserted on the same outcome sequences.
    fn drive_counting(
        outcomes: &[Result<Option<Vec<u8>>, String>],
        retries: &mut u32,
    ) -> (Vec<u64>, Option<&'static str>) {
        let mut delays = Vec::new();
        for (index, outcome) in outcomes.iter().enumerate() {
            let attempt = (index + 1) as u32;
            let response = match outcome {
                Err(_) => return (delays, Some("error")),
                Ok(response) => response,
            };
            match decide_after_attempt(PushProfile::BASELINE, attempt, response.is_some()) {
                AttemptDecision::Accept => return (delays, Some("accept")),
                AttemptDecision::Retry { delay_ms } => {
                    *retries += 1;
                    delays.push(delay_ms);
                }
                AttemptDecision::GiveUp => return (delays, Some("giveup")),
            }
        }
        (delays, None)
    }

    #[test]
    fn drive_gives_up_after_five_silent_attempts() {
        let outcomes = vec![Ok(None), Ok(None), Ok(None), Ok(None), Ok(None)];
        let (delays, ended) = drive(&outcomes);

        assert_eq!(vec![500, 1_000, 2_000, 4_000], delays);
        assert_eq!(Some("giveup"), ended);
    }

    #[test]
    fn drive_accepts_an_ok_response_on_the_first_attempt() {
        let outcomes = vec![Ok(Some(b"ok".to_vec()))];
        let (delays, ended) = drive(&outcomes);

        assert!(delays.is_empty());
        assert_eq!(Some("accept"), ended);
    }

    #[test]
    fn drive_accepts_an_err_frame_response_on_the_first_attempt() {
        // Stands in for an ERR_* frame: `send_binary_query` returns `Ok(Some(_))` for those too,
        // never `Err` — a response frame stops the retry whatever it says.
        let outcomes = vec![Ok(Some(b"err-frame".to_vec()))];
        let (delays, ended) = drive(&outcomes);

        assert!(delays.is_empty());
        assert_eq!(Some("accept"), ended);
    }

    #[test]
    fn drive_accepts_after_two_silent_attempts() {
        let outcomes = vec![Ok(None), Ok(None), Ok(Some(b"ok".to_vec()))];
        let (delays, ended) = drive(&outcomes);

        assert_eq!(vec![500, 1_000], delays);
        assert_eq!(Some("accept"), ended);
    }

    #[test]
    fn drive_never_retries_an_err() {
        let outcomes = vec![Err("serial write failed".to_owned())];
        let (delays, ended) = drive(&outcomes);

        assert!(delays.is_empty());
        assert_eq!(Some("error"), ended);
    }

    #[test]
    fn drive_stops_on_an_err_even_mid_schedule() {
        let outcomes = vec![Ok(None), Err("serial write failed".to_owned())];
        let (delays, ended) = drive(&outcomes);

        assert_eq!(vec![500], delays, "the one silent attempt still delays before the error");
        assert_eq!(Some("error"), ended);
    }

    // ── abort-COMMIT bookkeeping on give-up ─────────────────────────

    #[test]
    fn abort_commit_attempts_owes_one_retried_abort_on_begin_or_chunk() {
        assert_eq!(2, abort_commit_attempts(PushPhase::Begin));
        assert_eq!(2, abort_commit_attempts(PushPhase::Chunk));
    }

    #[test]
    fn abort_commit_attempts_sends_nothing_more_after_a_commit_giveup() {
        assert_eq!(0, abort_commit_attempts(PushPhase::Commit));
    }

    #[test]
    fn push_give_up_detail_begin_and_chunk_say_the_file_was_not_stored() {
        // Only reached through `PushGiveUpVerdict::NotStored` (buffer provably short).
        assert!(push_give_up_detail(PushPhase::Begin, PushProfile::BASELINE).contains("not stored"));
        assert!(push_give_up_detail(PushPhase::Chunk, PushProfile::BASELINE).contains("not stored"));
    }

    fn commit_answer(matched: bool, device_crc32: u32) -> AbortCommitAnswer {
        AbortCommitAnswer::Answered(deserializer::WriteFileCommit {
            path: "Motion/a.bin".to_owned(),
            matched,
            device_crc32,
        })
    }

    /// The chunk loop's give-up arm, minus the wire: verdict, then DTO.
    fn chunk_give_up(is_last_chunk: bool, abort: &AbortCommitAnswer) -> MotionPushDto {
        let verdict = push_give_up_verdict(
            PushGaveUpOn::Chunk { is_last_chunk },
            abort,
            "Motion/a.bin",
            0xCBF4_3926,
        );
        push_give_up_result("Motion/a.bin", 0xCBF4_3926, PushPhase::Chunk, PushProfile::BASELINE, verdict)
    }

    #[test]
    fn a_mid_file_chunk_give_up_still_reports_not_stored() {
        let dto = chunk_give_up(false, &AbortCommitAnswer::NoAnswer);

        assert!(!dto.success);
        assert!(!dto.matched);
        assert!(dto.error_detail.contains("not stored"));
    }

    #[test]
    fn a_last_chunk_give_up_reports_unconfirmed_with_the_commit_wording() {
        for abort in [
            AbortCommitAnswer::NoAnswer,
            AbortCommitAnswer::Unusable,
            commit_answer(false, 0),
            commit_answer(true, 0x1234_5678),
        ] {
            let dto = chunk_give_up(true, &abort);

            assert!(!dto.success, "{abort:?} must not be a success");
            assert!(!dto.matched);
            assert_eq!(push_give_up_detail(PushPhase::Commit, PushProfile::BASELINE), dto.error_detail);
            assert!(!dto.status_message.contains("not stored"), "{abort:?}");
            assert!(!dto.status_message.contains("was saved"), "{abort:?}");
        }
    }

    #[test]
    fn a_last_chunk_give_up_whose_abort_commit_matches_is_a_device_confirmed_success() {
        let dto = chunk_give_up(true, &commit_answer(true, 0xCBF4_3926));

        assert!(dto.success);
        assert!(dto.matched);
        assert!(!dto.cancelled);
        assert_eq!(0xCBF4_3926, dto.device_crc32);
        assert_eq!(dto.host_crc32, dto.device_crc32);
        assert!(dto.error_detail.is_empty());
        assert!(dto.status_message.contains("device confirmed"));
    }

    #[test]
    fn a_zero_length_begin_give_up_reports_unconfirmed() {
        let empty_crc = crc32_iso_hdlc(&[]);
        let verdict = push_give_up_verdict(
            PushGaveUpOn::Begin { total_bytes: 0 },
            &AbortCommitAnswer::NoAnswer,
            "Motion/a.bin",
            empty_crc,
        );
        let dto = push_give_up_result("Motion/a.bin", empty_crc, PushPhase::Begin, PushProfile::BASELINE, verdict);

        assert!(!dto.success);
        assert_eq!(push_give_up_detail(PushPhase::Commit, PushProfile::BASELINE), dto.error_detail);
    }

    #[test]
    fn push_give_up_detail_commit_says_unconfirmed_and_claims_neither_outcome() {
        let detail = push_give_up_detail(PushPhase::Commit, PushProfile::BASELINE);

        assert!(detail.contains("did not confirm the commit"));
        assert!(!detail.contains("not stored"));
    }

    #[test]
    fn push_give_up_detail_never_claims_the_file_was_saved() {
        for phase in [PushPhase::Begin, PushPhase::Chunk, PushPhase::Commit] {
            let detail = push_give_up_detail(phase, PushProfile::BASELINE);
            assert!(!detail.contains("stored the file"));
            assert!(!detail.contains("was saved"));
        }
    }

    // ── per-transfer retry counter ──────────────────────────────────

    #[test]
    fn the_retry_counter_counts_retransmissions_not_attempts() {
        // Answered first time: nothing was retransmitted, so nothing is counted.
        let mut retries = 0;
        drive_counting(&[Ok(Some(b"ok".to_vec()))], &mut retries);
        assert_eq!(0, retries);

        // Two silences then an answer: two retransmissions.
        let mut retries = 0;
        drive_counting(
            &[Ok(None), Ok(None), Ok(Some(b"ok".to_vec()))],
            &mut retries,
        );
        assert_eq!(2, retries);

        // Five silent attempts is one original plus four retransmissions — never five.
        let mut retries = 0;
        drive_counting(&[Ok(None), Ok(None), Ok(None), Ok(None), Ok(None)], &mut retries);
        assert_eq!(PushProfile::BASELINE.attempts - 1, retries);
    }

    #[test]
    fn the_retry_counter_accumulates_across_one_transfers_commands() {
        // One `TransferProgress` spans a whole pull/push, so every command's retransmissions
        // land in the same counter: this is the number the Motion tab shows for the transfer.
        let mut retries = 0;
        drive_counting(&[Ok(None), Ok(Some(b"begin-ok".to_vec()))], &mut retries);
        drive_counting(&[Ok(Some(b"chunk-ok".to_vec()))], &mut retries);
        drive_counting(
            &[Ok(None), Ok(None), Ok(Some(b"commit-ok".to_vec()))],
            &mut retries,
        );

        assert_eq!(3, retries);
    }

    #[test]
    fn a_new_transfer_starts_its_retry_counter_at_zero() {
        // `TransferProgress::new` is what each transfer calls, so the counter on screen is this
        // transfer's retransmissions and not a lifetime total.
        let mut first = TransferProgress::new(3, "Motion/a.bin", Some(100));
        drive_counting(&[Ok(None), Ok(Some(b"ok".to_vec()))], &mut first.retries);
        assert_eq!(1, first.retries);

        let second = TransferProgress::new(3, "Motion/a.bin", Some(100));
        assert_eq!(0, second.retries, "a new transfer must not inherit a retry count");
        assert_eq!(0, second.transferred_bytes);
    }

    #[test]
    fn a_transfers_progress_starts_at_zero_of_a_known_total() {
        // The first event of a push states the real total up front, so the UI can draw a ratio
        // from the very first frame rather than guessing one.
        let push = TransferProgress::new(7, "Motion/a.bin", Some(4_096));
        assert_eq!(0, push.transferred_bytes);
        assert_eq!(Some(4_096), push.total_bytes);

        // A pull cannot: 0x24 never states a file length, so the total stays unknown until EOF
        // and the UI falls back to the listing size rather than inventing one.
        let pull = TransferProgress::new(7, "Motion/a.bin", None);
        assert_eq!(None, pull.total_bytes);
    }

    // ── cancel ──────────────────────────────────────────────────────

    #[test]
    fn cancelling_when_idle_is_a_no_op_rather_than_an_error() {
        let control = MotionTransferControl::default();

        // No transfer has ever run: nothing to cancel, and nothing is armed for the next one.
        assert!(!control.request_cancel());
        assert!(!control.is_cancelled());

        // Pressing it again is the same no-op — no error storm, no state left behind.
        assert!(!control.request_cancel());
        assert!(!control.is_cancelled());
    }

    #[test]
    fn cancelling_mid_transfer_is_seen_by_the_transfer_and_is_idempotent() {
        let control = MotionTransferControl::default();
        let slot = TransferSlot::claim(&control);

        assert!(control.request_cancel(), "a running transfer can be cancelled");
        assert!(control.is_cancelled(), "the transfer loop must see the request");

        // Pressing cancel again during the same transfer changes nothing and still reports that
        // a transfer is being cancelled, rather than failing.
        assert!(control.request_cancel());
        assert!(control.is_cancelled());

        drop(slot);
    }

    #[test]
    fn every_end_of_a_transfer_is_told_as_one_outcome() {
        use tauri::Listener;

        let app = tauri::test::mock_app();
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<serde_json::Value>::new()));
        let sink = std::sync::Arc::clone(&seen);
        app.listen(MOTION_TRANSFER_FINISHED, move |event| {
            let payload = serde_json::from_str(event.payload()).expect("JSON");
            sink.lock().unwrap().push(payload);
        });
        let end = |success, cancelled, outcome| {
            Ok(TransferEnd { success, cancelled, outcome, host_crc32: 0 })
        };
        let error = "Not connected".to_owned();
        for end in [
            end(true, false, Some("pushStoredMatched")),
            end(false, true, Some("pushCancelled")),
            end(false, false, Some(PUSH_NEEDS_CHOICE)),
            end(false, false, Some("pushDeviceError")),
            Err(&error),
        ] {
            emit_transfer_end(app.handle(), 4, "Motion/a.bin", &end);
        }
        let seen = seen.lock().unwrap();
        assert_eq!(seen[0], serde_json::json!({"deviceId": 4, "path": "Motion/a.bin", "outcome": "ok"}));
        let outcomes: Vec<_> = seen.iter().map(|payload| payload["outcome"].as_str().unwrap()).collect();
        assert_eq!(outcomes, ["ok", "cancelled", "needsChoice", "failed", "failed"]);
    }

    #[test]
    fn a_cancel_does_not_leak_into_the_next_transfer() {
        let control = MotionTransferControl::default();

        let first = TransferSlot::claim(&control);
        assert!(control.request_cancel());
        assert!(control.is_cancelled());
        drop(first);

        // Dropping the slot releases the transfer, so a cancel that arrives now has nothing to
        // stop...
        assert!(!control.request_cancel());

        // ...and the next transfer starts clean rather than cancelling itself immediately.
        let second = TransferSlot::claim(&control);
        assert!(!control.is_cancelled(), "a stale cancel must not kill the next transfer");
        drop(second);
    }

    #[test]
    fn an_idle_cancel_reports_no_transfer_without_claiming_anything_succeeded() {
        // What `device_cancel_motion_transfer` builds when nothing is running. It is not an
        // `Err`, and it must not read as "the transfer completed".
        let control = MotionTransferControl::default();
        let cancelled = control.request_cancel();
        let dto = MotionCancelDto {
            cancelled,
            status_message: "No motion file transfer is in progress.".to_owned(),
        };

        assert!(!dto.cancelled);
        assert!(!dto.status_message.contains("success"));
        assert!(!dto.status_message.contains("stored"));
    }

    #[test]
    fn a_cancelled_pull_reports_neither_success_nor_a_device_fault() {
        let dto = pull_cancelled("Motion/a.bin");

        assert!(!dto.success, "a cancel is never a success");
        assert!(dto.cancelled);
        assert!(!dto.crc_matches, "the Motion tab only saves a file on crcMatches");
        assert!(dto.bytes.is_empty(), "the partial assembly is dropped");
        assert!(dto.error_detail.is_empty(), "a cancel is a choice, not a device fault");
    }

    #[test]
    fn a_cancelled_push_reports_the_file_was_not_stored() {
        let dto = push_cancelled("Motion/a.bin", 0xCBF4_3926);

        assert!(!dto.success, "a cancel is never a success");
        assert!(!dto.matched);
        assert!(dto.cancelled);
        assert!(dto.status_message.contains("not stored"));
        assert!(!dto.status_message.contains("was saved"));
    }

    #[test]
    fn a_cancel_is_only_honoured_while_the_abort_commit_would_still_delete_the_file() {
        // The chunk loop checks for a cancel *before* sending a chunk, so what the device has
        // acked is always short of the total — and a short buffer is what makes the abort
        // COMMIT fail its CRC check and delete the partial file.
        assert!(cancel_abort_discards_the_partial_file(0, 4_096));
        assert!(cancel_abort_discards_the_partial_file(4_095, 4_096));

        // The inverse is the trap this ordering exists to avoid: once every byte is buffered,
        // the abort COMMIT's CRC *matches* and the device stores the file instead of dropping
        // it. That is why there is no cancel check between the last chunk and COMMIT.
        assert!(!cancel_abort_discards_the_partial_file(4_096, 4_096));
    }

    #[test]
    fn a_cancelled_push_still_owes_the_device_an_abort_commit() {
        // A cancel mid-chunk leaves a session open on the device, so it takes the same cleanup
        // a give-up does — an abort COMMIT, answer ignored, not repeated while the cancel waits.
        assert_eq!(2, abort_commit_attempts(PushPhase::Chunk));
    }

    /// `TransferSlot::claim` clears the cancel flag, so a Stop pressed while the transfer is still
    /// queued for the port reaches it through the stop count alone.
    #[tokio::test]
    async fn a_stop_pressed_while_a_transfer_waits_for_the_port_cancels_it() {
        let dir = tempfile::tempdir().expect("a temp dir");
        let state = AppState::new(dir.path().to_path_buf());
        state
            .serial
            .lock()
            .expect("serial mutex poisoned")
            .virtual_mode = true;

        let port = live_service(&state).await.expect("the virtual port");
        let transfer = async {
            let stops = state.lan_commands.stops();
            let _service = live_service(&state).await.expect("the virtual port");
            let _slot = TransferSlot::claim(&state.motion_transfer);
            transfer_cancelled(&state, stops)
        };
        let stop = async {
            state
                .lan_commands
                .enqueue(2, &acc_lan_web::host::Actor::Pc, true)
                .expect("a Stop always gets a ticket");
            drop(port);
        };
        let (cancelled, ()) = tokio::join!(transfer, stop);

        assert!(cancelled);
    }

    // ── a transfer in flight must not occupy the async workers ───────

    /// A pull-shaped loop (`live_service` held, [`TransferSlot`] claimed, cancel checked at the top
    /// of each chunk, [`send_motion_command`] per chunk) over the virtual device, whose 20 ms
    /// simulated round trip is a real `std::thread::sleep` — the same blocking section the radio's
    /// fragment pacing is. The runtime has **one** worker, so the only way the cancel below can run
    /// while that loop is mid-chunk is for the serial stack to have handed the worker off.
    ///
    /// Without that hand-off the cancel task queues behind the whole loop, `request_cancel` finds
    /// the transfer already finished and answers `false`, and this fails on `landed`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 1)]
    async fn cancel_lands_while_a_transfer_is_blocking_inside_the_serial_stack() {
        /// 60 chunks × 20 ms ≈ 1.2 s if nothing cancels the loop.
        const CHUNKS_IF_NEVER_CANCELLED: u32 = 60;

        let dir = tempfile::tempdir().expect("a temp dir");
        let state = std::sync::Arc::new(AppState::new(dir.path().to_path_buf()));
        state
            .serial
            .lock()
            .expect("serial mutex poisoned")
            .virtual_mode = true;

        let (started_tx, started_rx) = tokio::sync::oneshot::channel();
        let transfer = tokio::spawn({
            let state = std::sync::Arc::clone(&state);
            async move {
                let mut service = live_service(&state)
                    .await
                    .expect("virtual mode materialises a session");
                let _slot = TransferSlot::claim(&state.motion_transfer);
                let _ = started_tx.send(());

                let packet = encode_read_file_chunk(
                    HOST_ID,
                    2,
                    "Motion/a.bin",
                    0,
                    MAX_READ_CHUNK_BYTES as u16,
                );
                let mut retries = 0;
                let mut chunks = 0;
                while chunks < CHUNKS_IF_NEVER_CANCELLED {
                    if state.motion_transfer.is_cancelled() {
                        break;
                    }
                    let answer = send_motion_command(
                        &mut service,
                        2,
                        BinaryCommand::ReadFileChunk,
                        &packet,
                        Some(0),
                        Retries {
                            profile: PushProfile::BASELINE,
                            state: &state,
                            count: &mut retries,
                            interrupted: &|| false,
                        },
                    )
                    .await
                    .expect("the virtual link works");
                    assert!(answer.is_ok(), "the virtual device answers");
                    chunks += 1;
                }
                chunks
            }
        });
        started_rx.await.expect("the transfer started");
        // Let the loop get into its first blocking chunk.
        std::thread::sleep(Duration::from_millis(50));

        let spawned = std::time::Instant::now();
        let (landed, waited) = tokio::spawn({
            let state = std::sync::Arc::clone(&state);
            async move {
                // The body of `device_cancel_motion_transfer`; the command itself needs a Tauri
                // `State`. It takes no `live_serial` lock, which is why it can run at all.
                let landed = state.motion_transfer.request_cancel();
                (landed, spawned.elapsed())
            }
        })
        .await
        .expect("the cancel task finished");
        let chunks = transfer.await.expect("the transfer task finished");

        assert!(
            landed,
            "the transfer had already ended: the cancel was starved behind it"
        );
        assert!(
            waited < Duration::from_millis(200),
            "the cancel took {waited:?} to run while a transfer was blocking"
        );
        assert!(
            chunks < CHUNKS_IF_NEVER_CANCELLED,
            "the loop ran all {chunks} chunks: it never saw the cancel at a chunk boundary"
        );
    }
}

#[cfg(test)]
#[path = "../../crates/acc-xbee/tests/support/mod.rs"]
pub(crate) mod radio_support;

#[cfg(test)]
#[path = "motion_push_radio_tests.rs"]
mod radio_tests;

/// A Stop or cancel against a transfer that is retrying a silent device. The production pull and
/// push run over a real-mode service whose radio answers a set number of requests, then nothing.
#[cfg(test)]
mod retry_tests {
    use std::collections::VecDeque;
    use std::sync::{Arc, Mutex};

    use acc_link::fragment::HEADER_SIZE;
    use acc_link::{FragmentHeader, FragmentType};
    use acc_xbee::port::SerialLink;
    use acc_xbee::serial::DEFAULT_RESPONSE_TIMEOUT_MS;
    use acc_xbee::{SerialConfig, SerialError, SerialService};
    use acc_protocol::motion::max_write_chunk_len;
    use tauri::test::{mock_app, MockRuntime};

    use super::*;
    use crate::commands::device::{AnyLink, AppClock};

    use super::radio_support::{
        fragments_with_msg_id, rf_data_from_tx_request, rx_packet_frame, ManualClock, PeerLink,
        PEER_ADDRESS,
    };

    const DEVICE: u8 = 2;
    const PATH: &str = "Motion/a.bin";

    /// Every request the host has sent whole, with when its last fragment went out and its command.
    type Requests = Arc<Mutex<Vec<(Instant, u8)>>>;

    /// A device that answers the first `answers` requests, then nothing at all: no DONE, no reply.
    struct FadingRadio {
        /// Answers only the local radio's AT commands, which `connect` asks for.
        local: PeerLink,
        answers: usize,
        requests: Requests,
        /// Run as the first unanswered request goes out.
        on_silence: Option<Box<dyn FnOnce() + Send>>,
        /// The cable comes out as the first request with this command goes out: from then on every
        /// write and read is a port error.
        unplug_on: Option<u8>,
        unplugged: bool,
        /// The command byte of the request being sent.
        opened: u8,
        chunks_acked: usize,
        replies_sent: u16,
        inbound: VecDeque<Vec<u8>>,
    }

    impl FadingRadio {
        /// The `OK` answer to `cmd`, for a transfer of [`PATH`].
        fn answer(&mut self, cmd: u8) {
            let cmd = BinaryCommand::from_u8(cmd).expect("a known command");
            let mut payload = Vec::new();
            if cmd != BinaryCommand::ReadFileChunk {
                payload.extend_from_slice(&(PATH.len() as u16).to_le_bytes());
                payload.extend_from_slice(PATH.as_bytes());
            }
            match cmd {
                BinaryCommand::WriteFileChunk => {
                    let offset = self.chunks_acked * max_write_chunk_len(PATH.len());
                    payload.extend_from_slice(&(offset as u32).to_le_bytes());
                    self.chunks_acked += 1;
                }
                BinaryCommand::WriteFileCommit => {
                    payload.push(1);
                    payload.extend_from_slice(&0u32.to_le_bytes());
                }
                // The whole file, four bytes long, in one chunk.
                BinaryCommand::ReadFileChunk => {
                    payload.extend_from_slice(&0u32.to_le_bytes());
                    payload.extend_from_slice(&4u16.to_le_bytes());
                    payload.extend_from_slice(&[0x5A; 4]);
                    payload.push(1);
                }
                _ => {}
            }
            let mut message = vec![DEVICE, HOST_ID, cmd.as_u8(), 0];
            message.extend_from_slice(&(payload.len() as u16).to_le_bytes());
            message.extend_from_slice(&payload);
            self.send(&message);
        }

        fn send(&mut self, message: &[u8]) {
            self.replies_sent += 1;
            for fragment in fragments_with_msg_id(message, self.replies_sent) {
                self.inbound
                    .push_back(rx_packet_frame(&fragment, PEER_ADDRESS));
            }
        }
    }

    impl SerialLink for FadingRadio {
        fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
            let Some(rf) = rf_data_from_tx_request(data) else {
                return self.local.write_frame(data);
            };
            let Some(header) = FragmentHeader::read_from(&rf) else {
                return Ok(());
            };
            // The host's DONE for a reply is not a request.
            if header.frame_type != FragmentType::Data as u8 {
                return Ok(());
            }
            if header.frag_idx == 0 {
                self.opened = rf[HEADER_SIZE + 2];
                self.unplugged |= self.unplug_on == Some(self.opened);
            }
            if self.unplugged {
                return Err(SerialError::Write(std::io::Error::other("peer gone")));
            }
            if header.frag_idx + 1 != header.frag_cnt {
                return Ok(());
            }

            // A board from before 0x29, whatever else it still answers.
            if self.opened == BinaryCommand::WriteFileResume.as_u8() {
                self.send(&[DEVICE, HOST_ID, 0xFD, 1, 1, 0, self.opened]);
                return Ok(());
            }

            let seen = {
                let mut requests = self.requests.lock().unwrap();
                requests.push((Instant::now(), self.opened));
                requests.len()
            };
            if seen <= self.answers {
                self.answer(self.opened);
            } else if let Some(hook) = self.on_silence.take() {
                hook();
            }
            Ok(())
        }

        fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
            if self.unplugged {
                return Err(SerialError::Read(std::io::Error::other("peer gone")));
            }
            if let Some(frame) = self.inbound.pop_front() {
                buf[..frame.len()].copy_from_slice(&frame);
                return Ok(frame.len());
            }
            let len = self.local.read_chunk(buf)?;
            if len == 0 {
                std::thread::sleep(Duration::from_millis(5));
            }
            Ok(len)
        }

        fn clear_buffers(&mut self) -> Result<(), SerialError> {
            Ok(())
        }
    }

    struct Rig {
        state: Arc<AppState>,
        requests: Requests,
        app: tauri::App<MockRuntime>,
        _dir: tempfile::TempDir,
    }

    /// What [`Rig::new`]'s hook does to the app as the radio falls silent.
    type OnSilence = Option<fn(&AppState)>;

    impl Rig {
        async fn new(answers: usize, on_silence: OnSilence) -> Self {
            Self::with_unplug(answers, on_silence, None).await
        }

        async fn with_unplug(
            answers: usize,
            on_silence: OnSilence,
            unplug_on: Option<BinaryCommand>,
        ) -> Self {
            let dir = tempfile::tempdir().expect("a temp dir");
            let state = Arc::new(AppState::new(dir.path().to_path_buf()));
            let requests = Requests::default();
            let radio = FadingRadio {
                local: PeerLink::new(ManualClock::new()),
                answers,
                requests: Arc::clone(&requests),
                on_silence: on_silence.map(|hook| {
                    let state = Arc::clone(&state);
                    Box::new(move || hook(&state)) as Box<dyn FnOnce() + Send>
                }),
                unplug_on: unplug_on.map(BinaryCommand::as_u8),
                unplugged: false,
                opened: 0,
                chunks_acked: 0,
                replies_sent: 0,
                inbound: VecDeque::new(),
            };
            let service = SerialService::new(
                SerialConfig {
                    virtual_mode: false,
                    response_timeout_ms: DEFAULT_RESPONSE_TIMEOUT_MS,
                },
                AnyLink::Scripted(Box::new(radio)),
                AppClock::new(),
                Box::new(|| None),
            );
            state
                .live_serial
                .lock()
                .await
                .connect_with(|| Ok(service))
                .expect("the scripted radio connects");
            Self {
                state,
                requests,
                app: mock_app(),
                _dir: dir,
            }
        }

        fn pull(&self) -> tokio::task::JoinHandle<(MotionPullDto, u32)> {
            let (state, app) = (Arc::clone(&self.state), self.app.handle().clone());
            tokio::spawn(async move {
                let mut progress = TransferProgress::new(i32::from(DEVICE), PATH, None);
                let dto = pull_motion_file(
                    &app,
                    &state,
                    i32::from(DEVICE),
                    PATH.to_owned(),
                    &mut progress,
                )
                .await
                .expect("the link works");
                (dto, progress.retries)
            })
        }

        fn push(&self, len: usize) -> tokio::task::JoinHandle<(MotionPushDto, u32)> {
            let (state, app) = (Arc::clone(&self.state), self.app.handle().clone());
            tokio::spawn(async move {
                let bytes = vec![0x5A; len];
                let mut progress = TransferProgress::new(i32::from(DEVICE), PATH, Some(len as u32));
                let dto =
                    push_motion_file(&app, &state, i32::from(DEVICE), &bytes, PushProfile::BASELINE, None, &mut progress)
                        .await
                        .expect("the link works");
                (dto, progress.retries)
            })
        }

        fn commands(&self) -> Vec<u8> {
            self.requests
                .lock()
                .unwrap()
                .iter()
                .map(|(_, cmd)| *cmd)
                .collect()
        }

        fn count(&self, cmd: BinaryCommand) -> usize {
            self.commands()
                .iter()
                .filter(|sent| **sent == cmd.as_u8())
                .count()
        }

        /// Returns when the `nth` request went out.
        async fn sent(&self, nth: usize) -> Instant {
            let gave_up_at = Instant::now() + Duration::from_secs(30);
            while Instant::now() < gave_up_at {
                let sent = self
                    .requests
                    .lock()
                    .unwrap()
                    .get(nth - 1)
                    .map(|(at, _)| *at);
                if let Some(at) = sent {
                    return at;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            panic!("request {nth} never went out; sent: {:?}", self.commands());
        }

        /// Returns 1.5 s after the `nth` request went out. Its DONE wait takes the first second, so
        /// for the second or third unanswered attempt of a command this is inside its backoff.
        async fn in_the_backoff_after(&self, nth: usize) {
            let at = self.sent(nth).await;
            tokio::time::sleep_until((at + Duration::from_millis(1_500)).into()).await;
        }

        /// Presses Stop the way the Stop command does and returns how long it waited for the port.
        async fn stop_waits_for_the_port(&self) -> Duration {
            let pressed = Instant::now();
            self.state.lan_commands.raise_stops();
            let _port = live_service(&self.state).await.expect("the port");
            pressed.elapsed()
        }
    }

    /// Room for a loaded test machine on top of the 100 ms poll.
    const PROMPT: Duration = Duration::from_millis(400);
    /// One unanswered attempt: the 1 s DONE wait of the motion opcodes, with room.
    const ONE_ATTEMPT: Duration = Duration::from_millis(1_600);

    /// Longer than one chunk, so the first chunk is not the last.
    fn three_chunks() -> usize {
        max_write_chunk_len(PATH.len()) * 2 + 1
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_stop_during_a_pull_retry_backoff_frees_the_port_at_once() {
        let rig = Rig::new(0, None).await;
        let transfer = rig.pull();
        rig.in_the_backoff_after(3).await;

        let waited = rig.stop_waits_for_the_port().await;
        let (dto, retries) = transfer.await.unwrap();

        eprintln!("pull: the Stop waited {waited:?} for the port");
        assert!(waited < PROMPT, "the Stop waited {waited:?}");
        assert!(dto.cancelled, "{:?}", dto.outcome);
        assert_eq!(3, rig.count(BinaryCommand::ReadFileChunk));
        assert_eq!(2, retries, "a resend that never went out is not counted");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_stop_during_the_crc_query_retries_of_a_pull_cancels_it() {
        // The read is answered, the CRC query is not.
        let rig = Rig::new(1, None).await;
        let transfer = rig.pull();
        rig.in_the_backoff_after(1 + 3).await;

        let waited = rig.stop_waits_for_the_port().await;
        let (dto, _) = transfer.await.unwrap();

        assert!(waited < PROMPT, "the Stop waited {waited:?}");
        assert!(dto.cancelled, "{:?}", dto.outcome);
        assert_eq!(3, rig.count(BinaryCommand::FileCrc32));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_stop_during_a_middle_chunk_backoff_ends_the_push_with_one_abort() {
        // BEGIN and the first chunk are answered.
        let rig = Rig::new(2, None).await;
        let transfer = rig.push(three_chunks());
        rig.in_the_backoff_after(2 + 2).await;

        let waited = rig.stop_waits_for_the_port().await;
        let (dto, _) = transfer.await.unwrap();

        eprintln!("push: the Stop waited {waited:?} for the port");
        // The abort COMMIT to the silent device is one more DONE wait.
        assert!(waited < ONE_ATTEMPT, "the Stop waited {waited:?}");
        assert!(dto.cancelled, "{:?}", dto.outcome);
        assert_eq!(3, rig.count(BinaryCommand::WriteFileChunk));
        assert_eq!(1, rig.count(BinaryCommand::WriteFileCommit));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_cancel_during_a_middle_chunk_backoff_ends_the_push_with_one_abort() {
        let rig = Rig::new(2, None).await;
        let transfer = rig.push(three_chunks());
        rig.in_the_backoff_after(2 + 2).await;

        let cancelled_at = Instant::now();
        assert!(rig.state.motion_transfer.request_cancel());
        let (dto, _) = transfer.await.unwrap();

        let abort_at = rig.requests.lock().unwrap().last().unwrap().0;
        let abort_after = abort_at.saturating_duration_since(cancelled_at);
        assert!(
            abort_after < PROMPT,
            "the abort went out {abort_after:?} after the cancel"
        );
        assert!(dto.cancelled, "{:?}", dto.outcome);
        assert_eq!(1, rig.count(BinaryCommand::WriteFileCommit));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_stop_during_begin_stops_its_retries() {
        let rig = Rig::new(0, Some(|state| state.lan_commands.raise_stops())).await;
        let started = Instant::now();
        let (dto, _) = rig.push(three_chunks()).await.unwrap();

        // The attempt already on the air, then the abort.
        let held = started.elapsed();
        assert!(held < ONE_ATTEMPT * 2, "the port was held {held:?}");
        assert!(dto.cancelled, "{:?}", dto.outcome);
        assert_eq!(1, rig.count(BinaryCommand::WriteFileBegin));
        assert_eq!(1, rig.count(BinaryCommand::WriteFileCommit));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_last_chunk_is_retried_to_the_end_despite_a_stop() {
        let rig = Rig::new(1, Some(|state| state.lan_commands.raise_stops())).await;
        let (dto, retries) = rig.push(4).await.unwrap();

        assert!(!dto.cancelled);
        assert_eq!(Some("pushUnconfirmed"), dto.outcome.as_deref());
        assert_eq!(5, rig.count(BinaryCommand::WriteFileChunk));
        assert_eq!(
            2,
            rig.count(BinaryCommand::WriteFileCommit),
            "both abort attempts"
        );
        assert_eq!(4, retries);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_commit_is_retried_to_the_end_despite_a_cancel() {
        let rig = Rig::new(
            2,
            Some(|state| {
                state.motion_transfer.request_cancel();
                state.lan_commands.raise_stops();
            }),
        )
        .await;
        let (dto, _) = rig.push(4).await.unwrap();

        assert!(!dto.cancelled);
        assert_eq!(Some("pushUnconfirmed"), dto.outcome.as_deref());
        assert_eq!(5, rig.count(BinaryCommand::WriteFileCommit));
    }

    /// The device's buffer for an empty file is already complete, so an abort would store it.
    #[tokio::test(flavor = "multi_thread")]
    async fn the_begin_of_an_empty_file_is_retried_to_the_end_despite_a_stop() {
        let rig = Rig::new(0, Some(|state| state.lan_commands.raise_stops())).await;
        let (dto, _) = rig.push(0).await.unwrap();

        assert!(!dto.cancelled);
        assert_eq!(Some("pushUnconfirmed"), dto.outcome.as_deref());
        assert_eq!(5, rig.count(BinaryCommand::WriteFileBegin));
        assert_eq!(2, rig.count(BinaryCommand::WriteFileCommit));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn without_a_stop_a_silent_device_gets_every_attempt_and_both_aborts() {
        let rig = Rig::new(0, None).await;
        let (dto, retries) = rig.push(three_chunks()).await.unwrap();

        assert!(!dto.cancelled);
        assert_eq!(
            Some("pushNotStored"),
            dto.outcome.as_deref(),
            "{}",
            dto.error_detail
        );
        assert_eq!(5, rig.count(BinaryCommand::WriteFileBegin));
        assert_eq!(2, rig.count(BinaryCommand::WriteFileCommit));
        assert_eq!(4, retries);
    }

    /// No retry is left to interrupt, so the device's silence is still what is reported.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_stop_during_the_last_attempt_gives_up_with_one_abort() {
        let rig = Rig::new(0, None).await;
        let transfer = rig.push(three_chunks());
        rig.sent(5).await;

        rig.state.lan_commands.raise_stops();
        let (dto, _) = transfer.await.unwrap();

        assert!(!dto.cancelled);
        assert_eq!(Some("pushNotStored"), dto.outcome.as_deref());
        assert_eq!(1, rig.count(BinaryCommand::WriteFileCommit));
    }

    // ── SC-07: the cable comes out during a transfer ────────────────

    /// Runs a pull, or a push of `len` bytes, over a radio unplugged at `unplug_on`, and checks
    /// that the session was closed and announced once. Returns the command's answer.
    async fn unplugged_transfer(
        push: Option<usize>,
        answers: usize,
        on_silence: OnSilence,
        unplug_on: BinaryCommand,
    ) -> Result<String, String> {
        let rig = Rig::with_unplug(answers, on_silence, Some(unplug_on)).await;
        rig.state.serial.lock().unwrap().connected = true;
        let mut events = rig.state.lan_events.subscribe();
        let (app, device) = (rig.app.handle(), i32::from(DEVICE));
        let mut progress = TransferProgress::new(device, PATH, None);
        let answer = match push {
            None => pull_motion_file(app, &rig.state, device, PATH.to_owned(), &mut progress)
                .await
                .map(|dto| format!("{:?}", dto.outcome)),
            Some(len) => {
                let bytes = vec![0x5A; len];
                push_motion_file(app, &rig.state, device, &bytes, PushProfile::BASELINE, None, &mut progress)
                    .await
                    .map(|dto| format!("{:?}", dto.outcome))
            }
        };

        assert!(
            !rig.state.serial.lock().unwrap().connected,
            "still shown as connected: {answer:?}"
        );
        assert!(rig.state.live_serial.lock().await.service().is_none());
        let announced = std::iter::from_fn(|| events.try_recv().ok())
            .filter(|event| matches!(event, acc_lan_web::host::HostEvent::Connection(_)))
            .count();
        assert_eq!(1, announced);
        answer
    }

    fn assert_port_message(answer: Result<String, String>) {
        let message = answer.expect_err("a port error fails the command");
        assert!(message.ends_with("failed: peer gone"), "{message}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_a_chunk_read_closes_the_session() {
        let answer = unplugged_transfer(None, 0, None, BinaryCommand::ReadFileChunk).await;
        assert_port_message(answer);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_the_crc_query_closes_the_session() {
        let answer = unplugged_transfer(None, 1, None, BinaryCommand::FileCrc32).await;
        assert_port_message(answer);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_begin_closes_the_session() {
        let answer = unplugged_transfer(Some(4), 0, None, BinaryCommand::WriteFileBegin).await;
        assert_port_message(answer);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_a_chunk_write_closes_the_session() {
        let answer = unplugged_transfer(Some(4), 1, None, BinaryCommand::WriteFileChunk).await;
        assert_port_message(answer);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_commit_closes_the_session() {
        let answer = unplugged_transfer(Some(4), 2, None, BinaryCommand::WriteFileCommit).await;
        assert_port_message(answer);
    }

    /// The chunk goes unanswered and the user cancels; the abort COMMIT finds the cable gone.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_port_error_on_the_abort_commit_closes_the_session() {
        let cancel: OnSilence = Some(|state: &AppState| {
            state.motion_transfer.request_cancel();
        });
        let answer =
            unplugged_transfer(Some(three_chunks()), 1, cancel, BinaryCommand::WriteFileCommit)
                .await;
        assert_eq!(Ok(format!("{:?}", Some("pushCancelled"))), answer);
    }

    /// Silence alone, through every attempt and both aborts, is not a lost link.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_silent_device_during_a_push_keeps_the_session() {
        let rig = Rig::new(0, None).await;
        rig.state.serial.lock().unwrap().connected = true;

        rig.push(three_chunks()).await.unwrap();

        assert!(rig.state.serial.lock().unwrap().connected);
        assert!(rig.state.live_serial.lock().await.service().is_some());
    }
}
