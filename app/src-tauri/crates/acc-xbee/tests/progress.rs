//! What a progress bar is told about a long exchange, and that telling it changes nothing on the
//! wire.

mod support;

use std::sync::{Arc, Mutex};

use acc_protocol::deserializer::parse_get_file_response;
use acc_protocol::serializer::{
    encode_get_file, encode_get_files, encode_read_file_chunk, encode_save_file,
};
use acc_protocol::{BinaryCommand, HOST_ID};
use acc_xbee::comm_log::CommScope;
use acc_xbee::serial::ok_payload;
use acc_xbee::{
    Clock, ExchangeProgress, ProgressDirection, SerialConfig, SerialLink, SerialService,
};

use support::{ManualClock, PeerLink, ScriptedLink};

const DEVICE_ID: u8 = 2;
const PATH: &str = "Setting/MT_SC.TXT";

type Reports = Arc<Mutex<Vec<ExchangeProgress>>>;

fn service<L: SerialLink>(clock: &ManualClock, link: L) -> SerialService<L, ManualClock> {
    SerialService::new(
        SerialConfig::default(),
        link,
        clock.clone(),
        Box::new(|| None),
    )
}

fn watched<L: SerialLink>(
    clock: &ManualClock,
    link: L,
) -> (SerialService<L, ManualClock>, Reports) {
    let reports = Reports::default();
    let sink = Arc::clone(&reports);
    let service = service(clock, link).with_progress_observer(Arc::new(move |progress| {
        sink.lock().unwrap().push(progress);
    }));
    (service, reports)
}

/// Longer than thirty fragments.
fn long_text() -> String {
    "0123456789".repeat(100)
}

/// The reports of one exchange: one id, counts that only grow, and one end, last.
fn assert_one_exchange(reports: &[ExchangeProgress], cmd: BinaryCommand, succeeded: bool) {
    let (end, running) = reports.split_last().expect("something was reported");
    assert_eq!(end.succeeded, Some(succeeded));
    assert!(running.iter().all(|report| report.succeeded.is_none()));
    assert!(reports.iter().all(
        |report| (report.id, report.device_id, report.cmd) == (end.id, DEVICE_ID, cmd.as_u8())
    ));
    assert!(running
        .windows(2)
        .all(|pair| pair[0].direction != pair[1].direction || pair[0].done < pair[1].done));
}

#[tokio::test]
async fn a_long_save_reports_the_request_and_a_long_read_the_response() {
    let clock = ManualClock::new();
    let link = PeerLink::new(clock.clone()).with_fragment_gap(20);
    let (mut service, reports) = watched(&clock, link);

    let save = encode_save_file(HOST_ID, DEVICE_ID, PATH, &long_text());
    let started = clock.now_ms();
    service
        .send_binary_query(DEVICE_ID, BinaryCommand::SaveFile, &save)
        .await
        .expect("no serial error")
        .expect("saved");
    let took_ms = clock.now_ms() - started;
    let saved = std::mem::take(&mut *reports.lock().unwrap());
    assert_one_exchange(&saved, BinaryCommand::SaveFile, true);
    assert!(saved.iter().all(|r| r.direction == ProgressDirection::Tx));
    assert_eq!(saved.last().unwrap().done, saved[0].total);
    assert!(
        saved.len() as u64 <= took_ms / 100 + 3,
        "{} reports in {took_ms} ms",
        saved.len()
    );

    let get = encode_get_file(HOST_ID, DEVICE_ID, PATH);
    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetFile, &get)
        .await
        .expect("no serial error")
        .expect("read");
    let payload = ok_payload(&response, BinaryCommand::GetFile).expect("OK");
    assert_eq!(parse_get_file_response(&payload).content, long_text());
    let read = reports.lock().unwrap();
    assert_one_exchange(&read, BinaryCommand::GetFile, true);
    assert!(read.iter().all(|r| r.direction == ProgressDirection::Rx));
    assert_ne!(read[0].id, saved[0].id);
}

#[tokio::test]
async fn a_response_repaired_by_nack_still_only_moves_forward() {
    let clock = ManualClock::new();
    let link = PeerLink::new(clock.clone())
        .with_fragment_gap(20)
        .dropping([0, 5]);
    let (mut service, reports) = watched(&clock, link);
    let get = encode_get_files(HOST_ID, DEVICE_ID);
    let answer = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetFiles, &get)
        .await
        .expect("no serial error");
    assert!(answer.is_some());
    assert_one_exchange(&reports.lock().unwrap(), BinaryCommand::GetFiles, true);
}

#[tokio::test]
async fn a_save_nobody_answers_ends_as_failed() {
    let clock = ManualClock::new();
    let (mut service, reports) = watched(&clock, ScriptedLink::silent(clock.clone()));
    let save = encode_save_file(HOST_ID, DEVICE_ID, PATH, &long_text());
    let answer = service
        .send_binary_query(DEVICE_ID, BinaryCommand::SaveFile, &save)
        .await
        .expect("no serial error");
    assert!(answer.is_none());
    assert_one_exchange(&reports.lock().unwrap(), BinaryCommand::SaveFile, false);
}

#[tokio::test]
async fn polls_short_exchanges_and_motion_chunks_report_nothing() {
    let clock = ManualClock::new();
    let link = PeerLink::new(clock.clone()).with_fragment_gap(20);
    let (mut service, reports) = watched(&clock, link);
    service.ping_device(DEVICE_ID).await.expect("no error");
    let get = encode_get_files(HOST_ID, DEVICE_ID);
    service
        .scoped(CommScope::MotorPoll)
        .send_binary_query(DEVICE_ID, BinaryCommand::GetFiles, &get)
        .await
        .expect("no error")
        .expect("a listing");
    let chunk = encode_read_file_chunk(HOST_ID, DEVICE_ID, &"a".repeat(120), 0, 200);
    service
        .send_binary_query(DEVICE_ID, BinaryCommand::ReadFileChunk, &chunk)
        .await
        .expect("no error");
    assert!(reports.lock().unwrap().is_empty());

    // The compliance test sends the same chunk with no motion transfer to report for it.
    service.probe(DEVICE_ID, &chunk).await;
    assert!(!reports.lock().unwrap().is_empty());
}

#[tokio::test]
async fn being_watched_changes_neither_the_frames_nor_their_timing() {
    let save = encode_save_file(HOST_ID, DEVICE_ID, PATH, &long_text());
    let clocks = [ManualClock::new(), ManualClock::new()];
    let mut plain = service(&clocks[0], ScriptedLink::silent(clocks[0].clone()));
    let (mut watched, _) = watched(&clocks[1], ScriptedLink::silent(clocks[1].clone()));
    for service in [&mut plain, &mut watched] {
        service
            .send_binary_query(DEVICE_ID, BinaryCommand::SaveFile, &save)
            .await
            .expect("no serial error");
    }
    assert_eq!(plain.xbee().link().writes(), watched.xbee().link().writes());
    assert_eq!(clocks[0].now_ms(), clocks[1].now_ms());
}
