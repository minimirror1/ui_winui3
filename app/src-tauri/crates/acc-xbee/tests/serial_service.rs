//! `SerialService` end to end: the virtual branch answering from `acc-core`, and the real branch
//! carrying the binary protocol over fragments and API Mode 2 framing to a simulated peer.
//!
//! `PeerLink` is a radio with a `VirtualDeviceManager` behind it, so the real-branch tests
//! exercise escaping, fragmentation, DONE and response correlation in both directions — the
//! "virtual-mode round trip" Phase 6 asks for, minus the hardware.

mod support;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use acc_core::traffic::{TrafficDirection, TrafficTap, DEFAULT_CAPACITY};
use acc_core::{DeviceCardStatus, MotionState};
use acc_link::fragment::{done, CRC_SIZE, DONE_TIMEOUT_MS, HEADER_SIZE, MAX_NACK_ROUNDS};
use acc_link::{FragmentType, NackMessage};
use acc_protocol::deserializer::{
    parse_get_motors_response, parse_read_file_chunk_response, parse_write_file_chunk_response,
};
use acc_protocol::serializer::{
    encode_get_version, encode_ping, encode_ping_with_time, encode_power_ctrl,
    encode_unsupported_response,
};
use acc_protocol::{
    BinaryCommand, BinaryErrorCode, BinaryMotionAction, BinaryPowerAction, LocalTimestamp,
    PingTimePayload, PowerStatus, BROADCAST_ID, HOST_ID, REQUEST_HEADER_SIZE,
};
use acc_xbee::correlation::QUERY_DONE_TIMEOUT_MS;
use acc_xbee::frame::BROADCAST_ADDRESS_64;
use acc_xbee::port::{SerialLink, READ_TIMEOUT_MS};
use acc_xbee::serial::{
    ok_payload, PingTimeSource, RebootReply, ReceivedResponse, VIRTUAL_RESPONSE_DELAY_MS,
};
use acc_xbee::{Clock, DeviceCommandGate, ExchangeTuning, SerialConfig, SerialError, SerialService};
use tokio::time::timeout;

use support::{ManualClock, PeerLink, ScriptedLink, PEER_ADDRESS};

/// A device id the simulator keeps stable state for; device 1 is its square-wave fixture.
const DEVICE_ID: u8 = 2;

/// A second device id, for the "other devices are unaffected" half of the gate assertions.
const OTHER_DEVICE_ID: u8 = 3;

fn no_ping_time() -> PingTimeSource {
    Box::new(|| None)
}

fn virtual_service(clock: &ManualClock) -> SerialService<ScriptedLink, ManualClock> {
    SerialService::new(
        SerialConfig {
            virtual_mode: true,
            ..SerialConfig::default()
        },
        ScriptedLink::silent(clock.clone()),
        clock.clone(),
        no_ping_time(),
    )
}

fn real_service(
    clock: &ManualClock,
    link: PeerLink,
    response_timeout_ms: u64,
) -> SerialService<PeerLink, ManualClock> {
    SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms,
        },
        link,
        clock.clone(),
        no_ping_time(),
    )
}

// ── virtual branch ──────────────────────────────────────────────────────

#[tokio::test]
async fn virtual_mode_is_disconnected_until_connect() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);

    assert!(!service.is_connected());
    assert!(service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .is_none());

    service.connect().expect("virtual connect cannot fail");

    assert!(service.is_connected());
}

#[tokio::test]
async fn virtual_mode_ping_projects_a_virtual_device() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    let device = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("the simulator answers every non-broadcast id");

    assert_eq!(device.id, i32::from(DEVICE_ID));
    assert!(device.is_connected);
    assert_eq!(device.status_message, "Stopped (Virtual)");
    assert_eq!(device.motion_state, MotionState::Stopped);
    assert_eq!(device.card_status(), DeviceCardStatus::Ready);
    assert_eq!(
        device.address64, 0,
        "there is no radio to report an address"
    );
    assert_eq!(
        clock.now_ms(),
        VIRTUAL_RESPONSE_DELAY_MS,
        "the simulator's `Task.Delay(20)` is the only time spent"
    );
    assert!(
        service.xbee().link().writes().is_empty(),
        "virtual mode never reaches the port"
    );
}

#[tokio::test]
async fn virtual_mode_commands_change_what_the_next_ping_reports() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    let before = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("a device");
    assert_eq!(before.power_status, PowerStatus::Off);

    let packet = encode_power_ctrl(HOST_ID, DEVICE_ID, BinaryPowerAction::On);
    service
        .send_binary_command(DEVICE_ID, &packet)
        .await
        .expect("no serial error");

    let after = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("a device");
    assert_eq!(after.power_status, PowerStatus::On);
}

#[tokio::test]
async fn virtual_mode_get_motors_returns_the_fixture_snapshot() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    let motors = service
        .get_motors(DEVICE_ID)
        .await
        .expect("no serial error");

    assert_eq!(motors.len(), 3, "the simulator seeds 3 fixture motors");
    assert_eq!(motors[0].motor_type, "RC");
    assert_eq!(motors[0].status, "Normal");
    assert_eq!(motors[1].motor_type, "AC");
    assert_eq!(motors[1].status, "Error");
    assert_eq!(motors[2].motor_type, "DXL");
}

#[tokio::test]
async fn virtual_mode_get_motor_state_returns_patches_for_the_same_ids() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    let patches = service
        .get_motor_state(DEVICE_ID)
        .await
        .expect("no serial error");

    assert!(!patches.is_empty(), "the simulator always answers GET_MOTOR_STATE");
    for patch in &patches {
        assert!((1..=3).contains(&patch.id));
        assert!(patch.position.is_some());
        assert!(patch.velocity.is_some());
        assert!(patch.status.is_some());
    }
}

#[tokio::test]
async fn virtual_mode_motion_ctrl_play_changes_what_the_next_ping_reports() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    let before = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("a device");
    assert_eq!(before.motion_state, MotionState::Stopped);

    service
        .motion_ctrl(DEVICE_ID, acc_protocol::BinaryMotionAction::Play, None)
        .await
        .expect("no serial error");

    let after = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("a device");
    assert_eq!(after.motion_state, MotionState::Playing);
}

#[tokio::test]
async fn disconnect_stops_the_virtual_branch_answering() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    service.disconnect();

    assert!(!service.is_connected());
    assert!(service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .is_none());
}

#[tokio::test]
async fn scan_devices_walks_the_id_range_under_one_gate_each() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    let found = service.scan_devices(2, 4).await.expect("no serial error");

    let ids: Vec<i32> = found.iter().map(|device| device.id).collect();
    assert_eq!(ids, [2, 3, 4]);
    assert_eq!(service.gate().tracked_devices(), 3);
}

// ── real branch ─────────────────────────────────────────────────────────

#[tokio::test]
async fn connect_reads_the_radio_address_over_the_link() {
    let clock = ManualClock::new();
    let mut service = real_service(&clock, PeerLink::new(clock.clone()), 2_000);

    service.connect().expect("SH and SL are answered");

    assert!(service.is_connected());
    assert_eq!(service.xbee().address64(), PEER_ADDRESS);
}

#[tokio::test]
async fn real_mode_ping_round_trips_through_fragments_and_framing() {
    let clock = ManualClock::new();
    let mut service = real_service(&clock, PeerLink::new(clock.clone()), 2_000);

    let device = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("the peer answers PING with PONG");

    assert_eq!(device.id, i32::from(DEVICE_ID));
    assert!(device.is_connected);
    assert_eq!(
        device.status_message, "Stopped",
        "no `(Virtual)` suffix on the real branch"
    );
    assert_eq!(
        device.address64, PEER_ADDRESS,
        "the address comes from the RX Packet that carried the PONG"
    );
    assert_eq!(service.xbee().messages_completed(), 1);
}

#[tokio::test]
async fn real_mode_query_returns_the_whole_response_frame() {
    let clock = ManualClock::new();
    let mut service = real_service(&clock, PeerLink::new(clock.clone()), 2_000);
    let packet = service
        .build_request_packet(DEVICE_ID, BinaryCommand::GetMotors)
        .expect("GET_MOTORS needs no payload");

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, &packet)
        .await
        .expect("no serial error")
        .expect("the peer answers");

    let payload = ok_payload(&response, BinaryCommand::GetMotors).expect("a successful response");
    assert_eq!(parse_get_motors_response(&payload).len(), 3);
}

#[tokio::test]
async fn a_send_that_is_never_acknowledged_yields_no_response() {
    let clock = ManualClock::new();
    // A silent link: the request goes out but no DONE ever comes back.
    let mut service = SerialService::new(
        SerialConfig::default(),
        ScriptedLink::silent(clock.clone()),
        clock.clone(),
        no_ping_time(),
    );

    let response = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");

    assert!(response.is_none());
    assert!(
        clock.now_ms() >= 2_000,
        "PING's 2 s session timeout bounds the send, not the 30 s default"
    );
}

#[tokio::test]
async fn an_unconfirmed_command_reports_not_delivered() {
    let clock = ManualClock::new();
    let mut silent = SerialService::new(
        SerialConfig::default(),
        ScriptedLink::silent(clock.clone()),
        clock.clone(),
        no_ping_time(),
    );

    let on = silent.power_ctrl(DEVICE_ID, BinaryPowerAction::On).await;
    assert!(matches!(on, Ok(false)), "{on:?}");
    let clear = silent.error_clear(DEVICE_ID).await;
    assert!(matches!(clear, Ok(false)), "{clear:?}");

    let mut confirmed = real_service(&clock, PeerLink::new(clock.clone()), 2_000);
    let on = confirmed.power_ctrl(DEVICE_ID, BinaryPowerAction::On).await;
    assert!(matches!(on, Ok(true)), "{on:?}");
    confirmed.disconnect();
    let on = confirmed.power_ctrl(DEVICE_ID, BinaryPowerAction::On).await;
    assert!(matches!(on, Ok(false)), "nothing is connected: {on:?}");

    let mut virtual_mode = virtual_service(&clock);
    virtual_mode.connect().expect("virtual connect");
    let on = virtual_mode.power_ctrl(DEVICE_ID, BinaryPowerAction::On).await;
    assert!(matches!(on, Ok(true)), "{on:?}");
}

#[tokio::test]
async fn a_stop_to_a_silent_device_gives_up_after_about_one_second() {
    let clock = ManualClock::new();
    let mut service = SerialService::new(
        SerialConfig::default(),
        ScriptedLink::silent(clock.clone()),
        clock.clone(),
        no_ping_time(),
    );

    let delivered = service
        .motion_ctrl(DEVICE_ID, BinaryMotionAction::Stop, None)
        .await
        .expect("an unacknowledged command is not an error");
    assert!(!delivered);

    let waited = clock.now_ms();
    assert!(
        waited > DONE_TIMEOUT_MS && waited <= DONE_TIMEOUT_MS + READ_TIMEOUT_MS,
        "waited {waited} ms"
    );
    assert_eq!(
        service.xbee().link().on_air().len(),
        1,
        "MOTION_CTRL is never re-sent"
    );
}

#[tokio::test]
async fn fragment_activity_keeps_extending_the_response_timeout() {
    let clock = ManualClock::new();
    // Each response fragment is 200 ms behind the last, under a 300 ms response timeout: every
    // gap is short enough on its own, and the total is not.
    let link = PeerLink::new(clock.clone()).with_fragment_gap(200);
    let mut service = real_service(&clock, link, 300);
    let packet = service
        .build_request_packet(DEVICE_ID, BinaryCommand::GetMotors)
        .expect("GET_MOTORS needs no payload");

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, &packet)
        .await
        .expect("no serial error");

    assert!(
        response.is_some(),
        "a slow but progressing transfer must not time out"
    );
    assert!(
        clock.now_ms() > 300,
        "the exchange outlived the un-extended deadline (took {} ms)",
        clock.now_ms()
    );
    assert!(service.xbee().total_fragments_received() >= 2);
}

#[tokio::test]
async fn a_gap_longer_than_the_response_timeout_gives_up() {
    let clock = ManualClock::new();
    // Same transfer, but the first response fragment is late enough to miss the deadline.
    let link = PeerLink::new(clock.clone()).with_fragment_gap(500);
    let mut service = real_service(&clock, link, 300);
    let packet = service
        .build_request_packet(DEVICE_ID, BinaryCommand::GetMotors)
        .expect("GET_MOTORS needs no payload");

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, &packet)
        .await
        .expect("no serial error");

    assert!(response.is_none());
}

// ── a silent target: the DONE wait of a query or save ───────────────────────────────────

fn silent_service(clock: &ManualClock) -> SerialService<ScriptedLink, ManualClock> {
    SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 2_000,
        },
        ScriptedLink::silent(clock.clone()),
        clock.clone(),
        no_ping_time(),
    )
}

#[tokio::test]
async fn a_query_or_save_to_a_silent_device_gives_up_after_about_three_seconds() {
    for cmd in [
        BinaryCommand::GetMotors,
        BinaryCommand::GetMotorState,
        BinaryCommand::GetFiles,
        BinaryCommand::GetFile,
        BinaryCommand::SaveFile,
        BinaryCommand::VerifyFile,
        BinaryCommand::GetVersion,
        BinaryCommand::SetOperateTime,
        BinaryCommand::GetOperateTime,
    ] {
        let clock = ManualClock::new();
        let mut service = silent_service(&clock);

        let response = service
            .send_binary_query(DEVICE_ID, cmd, b"request")
            .await
            .expect("no serial error");

        assert!(response.is_none());
        let waited = clock.now_ms();
        assert!(
            waited > 3_000 && waited <= 3_000 + READ_TIMEOUT_MS,
            "{cmd} held the port {waited} ms"
        );
    }
}

#[tokio::test]
async fn a_large_save_to_a_silent_device_counts_the_done_wait_from_its_last_fragment() {
    let clock = ManualClock::new();
    let mut service = silent_service(&clock);

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::SaveFile, &[0x22; 4_096])
        .await
        .expect("no serial error");

    assert!(response.is_none());
    let last_sent_at = service.xbee().link().writes().last().expect("sent").at_ms;
    assert!(last_sent_at > 3_000, "pacing alone outlasts the DONE wait");
    let waited = clock.now_ms() - last_sent_at;
    assert!(
        waited > 3_000 && waited <= 3_000 + READ_TIMEOUT_MS,
        "waited {waited} ms after the last fragment"
    );
}

#[tokio::test]
async fn nack_retransmissions_keep_restarting_the_done_clock_of_a_save() {
    // Three NACK rounds 2.5 s apart, then the DONE: 10 s in all, no single silence over 3 s.
    let clock = ManualClock::new();
    let answer = vec![DEVICE_ID, HOST_ID, BinaryCommand::SaveFile.as_u8(), 0, 0, 0];
    let reads = [
        (2_500, support::nack_frame(1, &[1])),
        (5_000, support::nack_frame(1, &[2])),
        (7_500, support::nack_frame(1, &[3])),
        (10_000, support::done_frame(1)),
        (
            10_100,
            support::rx_packet_frame(&support::fragments_of(&answer)[0], PEER_ADDRESS),
        ),
    ];
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 2_000,
        },
        ScriptedLink::new(clock.clone(), reads),
        clock.clone(),
        no_ping_time(),
    );

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::SaveFile, &[0x22; 200])
        .await
        .expect("no serial error");

    assert_eq!(response, Some(answer));
    assert_eq!(service.xbee().retransmitted_fragments(), 3);
}

/// Another radio on the same PAN, not the device being queried.
const OTHER_ADDRESS: u64 = 0x0013_A200_41FF_0001;

/// Sends one query to a target that stays silent while another radio starts a new message every
/// 1.9 s, under the 2 s response timeout. The traffic stops by itself at five times the longest
/// expected cap, so an unbounded wait fails the caller's assertion instead of hanging the test.
/// Returns how long the query held the port.
async fn wait_through_foreign_fragments(command: BinaryCommand) -> u64 {
    let clock = ManualClock::new();
    // The DONE for the request, so the send itself succeeds.
    let mut reads = vec![(0, support::done_frame(1))];
    for msg_id in 1..=85_u16 {
        let fragment = support::fragments_with_msg_id(&[0; 64], msg_id).remove(0);
        reads.push((
            u64::from(msg_id) * 1_900,
            support::rx_packet_frame(&fragment, OTHER_ADDRESS),
        ));
    }
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 2_000,
        },
        ScriptedLink::new(clock.clone(), reads),
        clock.clone(),
        no_ping_time(),
    );

    let response = service
        .send_binary_query(DEVICE_ID, command, b"request")
        .await
        .expect("no serial error");

    assert!(response.is_none(), "the target never answered");
    assert!(
        service.xbee().total_fragments_received() > 1,
        "the foreign fragments must have reached the wait"
    );
    clock.now_ms()
}

#[tokio::test]
async fn endless_foreign_fragments_cannot_hold_a_query_past_its_hard_deadline() {
    let waited = wait_through_foreign_fragments(BinaryCommand::GetMotors).await;

    // 30 s session timeout + 2 s response timeout.
    assert!(
        (32_000..=32_000 + READ_TIMEOUT_MS).contains(&waited),
        "waited {waited} ms"
    );
}

#[tokio::test]
async fn endless_foreign_fragments_cannot_hold_a_ping_past_its_shorter_hard_deadline() {
    let waited = wait_through_foreign_fragments(BinaryCommand::Ping).await;

    // 2 s PING session timeout + 2 s response timeout.
    assert!(
        (4_000..=4_000 + READ_TIMEOUT_MS).contains(&waited),
        "waited {waited} ms"
    );
}

#[tokio::test]
async fn a_slow_large_response_within_the_hard_deadline_still_arrives() {
    // 4 KiB in 137 fragments: the first just inside the 2 s response timeout, the rest 215 ms
    // apart. Reassembly takes 29 s, inside the 30 s session limit, but the whole wait passes
    // 30 s, so a cap of the session timeout alone would cut it off.
    let clock = ManualClock::new();
    let mut frame = vec![DEVICE_ID, HOST_ID, BinaryCommand::GetMotors.as_u8(), 0x00];
    frame.extend_from_slice(&4_096_u16.to_le_bytes());
    frame.resize(frame.len() + 4_096, 0xA5);
    let mut reads = vec![(0, support::done_frame(1))];
    reads.extend(
        support::fragments_of(&frame)
            .iter()
            .enumerate()
            .map(|(index, fragment)| {
                (
                    1_900 + index as u64 * 215,
                    support::rx_packet_frame(fragment, PEER_ADDRESS),
                )
            }),
    );
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 2_000,
        },
        ScriptedLink::new(clock.clone(), reads),
        clock.clone(),
        no_ping_time(),
    );

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, b"request")
        .await
        .expect("no serial error");

    assert_eq!(response, Some(frame));
    assert!(clock.now_ms() > 30_000, "took {} ms", clock.now_ms());
}

#[tokio::test]
async fn set_response_timeout_ms_tightens_the_deadline_for_the_next_query() {
    let clock = ManualClock::new();
    // Built generous enough that the 500 ms gap would succeed, matching
    // `a_gap_longer_than_the_response_timeout_gives_up`'s link but not its construction-time
    // timeout — `commands::device::live_service` re-tunes an already-built service instead of
    // rebuilding it, which is what this exercises.
    let link = PeerLink::new(clock.clone()).with_fragment_gap(500);
    let mut service = real_service(&clock, link, 5_000);
    service.set_response_timeout_ms(300);
    let packet = service
        .build_request_packet(DEVICE_ID, BinaryCommand::GetMotors)
        .expect("GET_MOTORS needs no payload");

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, &packet)
        .await
        .expect("no serial error");

    assert!(
        response.is_none(),
        "the tightened 300 ms deadline must apply, not the 5 s one the service was built with"
    );
}

#[tokio::test]
async fn set_response_timeout_ms_widens_the_deadline_for_the_next_query() {
    let clock = ManualClock::new();
    // Same transfer as `fragment_activity_keeps_extending_the_response_timeout`, but built with a
    // deadline too short for it and then widened before the query runs.
    let link = PeerLink::new(clock.clone()).with_fragment_gap(200);
    let mut service = real_service(&clock, link, 50);
    service.set_response_timeout_ms(300);
    let packet = service
        .build_request_packet(DEVICE_ID, BinaryCommand::GetMotors)
        .expect("GET_MOTORS needs no payload");

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, &packet)
        .await
        .expect("no serial error");

    assert!(
        response.is_some(),
        "the widened 300 ms deadline must apply, not the 50 ms one the service was built with"
    );
}

/// When each data fragment of the host's went out.
fn fragment_times(service: &SerialService<ScriptedLink, ManualClock>) -> Vec<u64> {
    let writes = service.xbee().link().writes();
    writes.iter().map(|write| write.at_ms).collect()
}

#[tokio::test]
async fn exchange_tuning_slows_the_fragments_and_the_resent_ones_until_it_is_reset() {
    let tuning = ExchangeTuning {
        min_fragment_spacing_ms: 45,
        min_done_timeout_ms: 5_000,
        min_response_timeout_ms: 0,
    };
    let clock = ManualClock::new();
    // Seven fragments; then the device asks for three of them again, later than an untuned
    // motion command would have waited.
    let nack = (3_000, support::nack_frame(1, &[1, 2, 3]));
    let mut service = scripted_service(&clock, ScriptedLink::new(clock.clone(), [nack]));
    service.set_exchange_tuning(tuning);
    let query = service
        .send_binary_query(DEVICE_ID, BinaryCommand::WriteFileChunk, &[0x22; 200])
        .await;
    assert!(matches!(query, Ok(None)));

    let times = fragment_times(&service);
    let gaps: Vec<u64> = times.windows(2).map(|pair| pair[1] - pair[0]).collect();
    assert_eq!([45; 6], gaps[..6], "the first time");
    assert_eq!([45; 2], gaps[7..], "and again after the NACK");
    let waited = clock.now_ms() - times.last().expect("sent");
    assert!(waited > 5_000 && waited <= 5_000 + READ_TIMEOUT_MS, "{waited} ms");

    service.set_exchange_tuning(ExchangeTuning::default());
    let started = clock.now_ms();
    let query = service
        .send_binary_query(DEVICE_ID, BinaryCommand::WriteFileChunk, &[0x22; 200])
        .await;
    assert!(matches!(query, Ok(None)));
    let times = fragment_times(&service);
    assert_eq!(10, times[11] - times[10], "the fixed table again");
    assert!(clock.now_ms() - started <= 60 + DONE_TIMEOUT_MS + READ_TIMEOUT_MS);
}

#[tokio::test]
async fn exchange_tuning_only_ever_lengthens_the_response_timeout() {
    for (configured, floor, expected) in [(1_000, 3_000, 3_000), (4_000, 3_000, 4_000)] {
        let clock = ManualClock::new();
        let link = ScriptedLink::new(clock.clone(), [(0, support::done_frame(1))]);
        let mut service = SerialService::new(
            SerialConfig {
                virtual_mode: false,
                response_timeout_ms: configured,
            },
            link,
            clock.clone(),
            no_ping_time(),
        );
        service.set_exchange_tuning(ExchangeTuning {
            min_response_timeout_ms: floor,
            ..ExchangeTuning::default()
        });
        let query = service
            .send_binary_query(DEVICE_ID, BinaryCommand::WriteFileCommit, b"request")
            .await;
        assert!(matches!(query, Ok(None)));
        let waited = clock.now_ms();
        assert!(
            waited >= expected && waited <= expected + READ_TIMEOUT_MS,
            "{waited} ms for {expected}"
        );
    }
}

#[tokio::test]
async fn a_lost_response_fragment_is_recovered_by_a_nack() {
    let clock = ManualClock::new();
    // The peer swallows fragment 1 of its GET_MOTORS answer; only the NACK path can finish it.
    let link = PeerLink::new(clock.clone()).dropping([1]);
    let mut service = real_service(&clock, link, 5_000);
    let packet = service
        .build_request_packet(DEVICE_ID, BinaryCommand::GetMotors)
        .expect("GET_MOTORS needs no payload");

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, &packet)
        .await
        .expect("no serial error")
        .expect("the NACK round recovers the hole");

    assert!(ok_payload(&response, BinaryCommand::GetMotors).is_some());
    assert_eq!(service.xbee().nacks_sent(), 1);
}

// ── a response whose DONE was lost ──────────────────────────────────────

/// A response frame from `device_id`, as the peer's `msg_id`-th message: one RX Packet per
/// fragment.
fn response_packets(
    device_id: u8,
    cmd: BinaryCommand,
    msg_id: u16,
    payload: &[u8],
) -> Vec<Vec<u8>> {
    let mut frame = vec![device_id, HOST_ID, cmd.as_u8(), 0x00];
    frame.extend_from_slice(&(payload.len() as u16).to_le_bytes());
    frame.extend_from_slice(payload);
    support::fragments_with_msg_id(&frame, msg_id)
        .iter()
        .map(|fragment| support::rx_packet_frame(fragment, PEER_ADDRESS))
        .collect()
}

/// The response frame [`response_packets`] carries.
fn response_frame(device_id: u8, cmd: BinaryCommand, payload: &[u8]) -> Vec<u8> {
    let mut frame = vec![device_id, HOST_ID, cmd.as_u8(), 0x00];
    frame.extend_from_slice(&(payload.len() as u16).to_le_bytes());
    frame.extend_from_slice(payload);
    frame
}

/// `packets`, all `delay_ms` after the request.
fn after(delay_ms: u64, packets: Vec<Vec<u8>>) -> Vec<(u64, Vec<u8>)> {
    packets
        .into_iter()
        .map(|packet| (delay_ms, packet))
        .collect()
}

fn scripted_service(
    clock: &ManualClock,
    link: ScriptedLink,
) -> SerialService<ScriptedLink, ManualClock> {
    SerialService::new(SerialConfig::default(), link, clock.clone(), no_ping_time())
}

#[tokio::test]
async fn a_response_without_done_is_returned_without_waiting_out_the_done_deadline() {
    let clock = ManualClock::new();
    let link = ScriptedLink::replying(
        clock.clone(),
        [after(
            0,
            response_packets(DEVICE_ID, BinaryCommand::GetMotors, 1, b"motors"),
        )],
    );
    let mut service = scripted_service(&clock, link);

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, b"request")
        .await
        .expect("no serial error");

    assert_eq!(
        response,
        Some(response_frame(
            DEVICE_ID,
            BinaryCommand::GetMotors,
            b"motors"
        ))
    );
    assert!(clock.now_ms() < 500, "took {} ms", clock.now_ms());
}

#[tokio::test]
async fn a_pong_without_done_is_returned_without_waiting_out_the_ping_budget() {
    let clock = ManualClock::new();
    let pong = acc_core::VirtualDeviceManager::with_clock(Box::new(|| 0))
        .process_binary_command(&encode_ping(HOST_ID, DEVICE_ID))
        .expect("the simulator answers PING");
    let packets = support::fragments_of(&pong)
        .iter()
        .map(|fragment| support::rx_packet_frame(fragment, PEER_ADDRESS))
        .collect();
    let link = ScriptedLink::replying(clock.clone(), [after(0, packets)]);
    let mut service = scripted_service(&clock, link);

    let device = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");

    assert!(device.is_some(), "the PONG arrived");
    assert!(clock.now_ms() < 500, "took {} ms", clock.now_ms());
}

#[tokio::test]
async fn a_response_without_done_is_not_handed_to_the_next_query() {
    let clock = ManualClock::new();
    let file = BinaryCommand::GetFile;
    let link = ScriptedLink::replying(
        clock.clone(),
        [
            after(0, response_packets(DEVICE_ID, file, 1, b"content of a")),
            // The device never hears the second request.
            Vec::new(),
        ],
    );
    let mut service = scripted_service(&clock, link);

    let first = service
        .send_binary_query(DEVICE_ID, file, b"get a")
        .await
        .expect("no serial error");
    let second = service
        .send_binary_query(DEVICE_ID, file, b"get b")
        .await
        .expect("no serial error");

    assert_eq!(
        second, None,
        "nothing answered the second request; the first response must not stand in"
    );
    assert_eq!(
        first,
        Some(response_frame(DEVICE_ID, file, b"content of a"))
    );
}

#[tokio::test]
async fn the_next_query_gets_its_own_answer_after_a_lost_done() {
    let clock = ManualClock::new();
    let file = BinaryCommand::GetFile;
    let mut second_reply = vec![(0, support::done_frame(2))];
    second_reply.extend(after(
        0,
        response_packets(DEVICE_ID, file, 2, b"content of b"),
    ));
    let link = ScriptedLink::replying(
        clock.clone(),
        [
            after(0, response_packets(DEVICE_ID, file, 1, b"content of a")),
            second_reply,
        ],
    );
    let mut service = scripted_service(&clock, link);

    service
        .send_binary_query(DEVICE_ID, file, b"get a")
        .await
        .expect("no serial error");
    let second = service
        .send_binary_query(DEVICE_ID, file, b"get b")
        .await
        .expect("no serial error");

    assert_eq!(
        second,
        Some(response_frame(DEVICE_ID, file, b"content of b"))
    );
}

#[tokio::test]
async fn a_long_response_still_arriving_at_the_done_deadline_is_not_dropped() {
    let clock = ManualClock::new();
    let file = BinaryCommand::GetFile;
    let content = vec![0x5A; 400];
    let packets = response_packets(DEVICE_ID, file, 1, &content);
    assert!(packets.len() > 10, "{} fragments", packets.len());
    // 400 ms apart, so the response runs well past the 3 s DONE deadline.
    let reply = packets
        .into_iter()
        .enumerate()
        .map(|(index, packet)| (index as u64 * 400, packet))
        .collect();
    let link = ScriptedLink::replying(clock.clone(), [reply]);
    let mut service = scripted_service(&clock, link);

    let response = service
        .send_binary_query(DEVICE_ID, file, b"get a")
        .await
        .expect("no serial error");

    assert_eq!(response, Some(response_frame(DEVICE_ID, file, &content)));
    assert!(
        clock.now_ms() > QUERY_DONE_TIMEOUT_MS,
        "took {} ms",
        clock.now_ms()
    );
}

#[tokio::test]
async fn a_rejected_response_does_not_count_as_delivery() {
    let clock = ManualClock::new();
    let link = ScriptedLink::replying(
        clock.clone(),
        [vec![(0, chunk_ack_read(DEVICE_ID, 1, "Motion/a.bin", 0))]],
    );
    let mut service = scripted_service(&clock, link);

    let response = service
        .send_binary_query_accepting(
            DEVICE_ID,
            BinaryCommand::WriteFileChunk,
            b"request",
            |frame| echoed_ack_offset(frame) >= Some(4_083),
        )
        .await
        .expect("no serial error");

    assert_eq!(response, None);
    // Counted as delivery, it would instead have run out the 2 s response timeout.
    let waited = clock.now_ms();
    assert!(
        waited > DONE_TIMEOUT_MS && waited <= DONE_TIMEOUT_MS + 2 * READ_TIMEOUT_MS,
        "gave up at the DONE deadline: {waited} ms"
    );
}

#[tokio::test]
async fn the_accepted_response_after_a_rejected_one_ends_the_done_wait() {
    let clock = ManualClock::new();
    let link = ScriptedLink::replying(
        clock.clone(),
        [vec![
            (0, chunk_ack_read(DEVICE_ID, 1, "Motion/a.bin", 0)),
            (300, chunk_ack_read(DEVICE_ID, 2, "Motion/a.bin", 4_083)),
        ]],
    );
    let mut service = scripted_service(&clock, link);

    let response = service
        .send_binary_query_accepting(
            DEVICE_ID,
            BinaryCommand::WriteFileChunk,
            b"request",
            |frame| echoed_ack_offset(frame) >= Some(4_083),
        )
        .await
        .expect("no serial error")
        .expect("the fresh ack arrives");

    assert_eq!(echoed_ack_offset(&response), Some(4_083));
    assert!(
        clock.now_ms() < DONE_TIMEOUT_MS,
        "took {} ms",
        clock.now_ms()
    );
}

#[tokio::test]
async fn another_devices_or_commands_response_does_not_count_as_delivery() {
    let clock = ManualClock::new();
    let mut reply = after(
        0,
        response_packets(OTHER_DEVICE_ID, BinaryCommand::GetMotors, 1, b"other"),
    );
    reply.extend(after(
        0,
        response_packets(DEVICE_ID, BinaryCommand::GetFiles, 2, b"files"),
    ));
    let link = ScriptedLink::replying(clock.clone(), [reply]);
    let mut service = scripted_service(&clock, link);

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, b"request")
        .await
        .expect("no serial error");

    assert_eq!(response, None);
    assert!(
        clock.now_ms() > QUERY_DONE_TIMEOUT_MS,
        "took {} ms",
        clock.now_ms()
    );
}

#[tokio::test]
async fn a_cmd_error_refusal_without_done_answers_the_query() {
    let clock = ManualClock::new();
    let refusal = error_read(DEVICE_ID, BinaryErrorCode::UnknownCmd.as_u8());
    let link = ScriptedLink::replying(clock.clone(), [vec![(0, refusal)]]);
    let mut service = scripted_service(&clock, link);

    let response = service
        .send_binary_query(
            DEVICE_ID,
            BinaryCommand::GetVersion,
            &encode_get_version(HOST_ID, DEVICE_ID),
        )
        .await
        .expect("no serial error");

    assert!(response.is_some());
    assert!(clock.now_ms() < 500, "took {} ms", clock.now_ms());
}

#[tokio::test]
async fn a_response_already_in_the_port_buffer_does_not_answer_a_new_query() {
    let clock = ManualClock::new();
    let file = BinaryCommand::GetFile;
    // An earlier query's answer that arrived after it gave up, and the new request is lost.
    let link = ScriptedLink::silent(clock.clone()).already_received(response_packets(
        DEVICE_ID,
        file,
        1,
        b"content of a",
    ));
    let tap = Arc::new(TrafficTap::new(DEFAULT_CAPACITY));
    let mut service = scripted_service(&clock, link).with_traffic_tap(tap.clone());

    let response = service
        .send_binary_query(DEVICE_ID, file, b"get b")
        .await
        .expect("no serial error");

    assert_eq!(response, None);
    assert!(
        tap.snapshot()
            .iter()
            .any(|entry| entry.direction == TrafficDirection::Rx),
        "a discarded response still shows in the traffic monitor"
    );
}

/// Fragment 0 alone of a long response from `device_id`.
fn first_fragment_only(device_id: u8, msg_id: u16) -> Vec<u8> {
    let mut packets = response_packets(device_id, BinaryCommand::GetFile, msg_id, &[0x5A; 400]);
    packets.swap_remove(0)
}

#[tokio::test]
async fn a_half_received_response_from_another_device_does_not_count_as_delivery() {
    let clock = ManualClock::new();
    let link = ScriptedLink::replying(
        clock.clone(),
        [vec![(0, first_fragment_only(OTHER_DEVICE_ID, 1))]],
    );
    let mut service = scripted_service(&clock, link);

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetFile, b"get a")
        .await
        .expect("no serial error");

    assert_eq!(response, None);
    assert!(
        clock.now_ms() <= QUERY_DONE_TIMEOUT_MS + 2 * READ_TIMEOUT_MS,
        "gave up at the DONE deadline: {} ms",
        clock.now_ms()
    );
}

#[tokio::test]
async fn a_response_half_received_before_the_query_does_not_count_as_delivery() {
    let clock = ManualClock::new();
    let link =
        ScriptedLink::silent(clock.clone()).already_received([first_fragment_only(DEVICE_ID, 1)]);
    let mut service = scripted_service(&clock, link);

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetFile, b"get b")
        .await
        .expect("no serial error");

    assert_eq!(response, None);
    assert!(
        clock.now_ms() <= QUERY_DONE_TIMEOUT_MS + 2 * READ_TIMEOUT_MS,
        "gave up at the DONE deadline: {} ms",
        clock.now_ms()
    );
}

#[tokio::test]
async fn a_done_arriving_after_its_response_does_not_acknowledge_the_next_send() {
    let clock = ManualClock::new();
    let link = ScriptedLink::replying(
        clock.clone(),
        [
            after(
                0,
                response_packets(DEVICE_ID, BinaryCommand::GetMotors, 1, b"motors"),
            ),
            // The first request's DONE, late; nothing for the Stop itself.
            vec![(0, support::done_frame(1))],
        ],
    );
    let mut service = scripted_service(&clock, link);

    service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetMotors, b"request")
        .await
        .expect("no serial error")
        .expect("the response arrives");
    let delivered = service
        .motion_ctrl(DEVICE_ID, BinaryMotionAction::Stop, None)
        .await
        .expect("no serial error");

    assert!(!delivered);
}

// ── the response-acceptance predicate (the motion stop-and-wait's stale answers) ────────
//
// `send_binary_query_accepting` is what lets a caller that may re-send the identical frame say
// which of two answers carrying the same `(device, command)` key is its own. The frames below
// are hand-built rather than produced by `PeerLink`: `VirtualDeviceManager` does not speak
// `0x24`-`0x28`, and what is under test here is the correlation layer, not the device.

/// A `0x27` ack frame — `[SrcId][TarId][Cmd][Status][PayloadLen LE]` + `path_len(2) + path +
/// offset(4)` — already fragmented as the peer's `msg_id`-th message and wrapped as an RX Packet.
fn chunk_ack_read(device_id: u8, msg_id: u16, path: &str, offset: u32) -> Vec<u8> {
    let mut payload = Vec::new();
    payload.extend_from_slice(&(path.len() as u16).to_le_bytes());
    payload.extend_from_slice(path.as_bytes());
    payload.extend_from_slice(&offset.to_le_bytes());

    let mut frame = vec![
        device_id,
        HOST_ID,
        BinaryCommand::WriteFileChunk.as_u8(),
        0x00,
    ];
    frame.extend_from_slice(&(payload.len() as u16).to_le_bytes());
    frame.extend_from_slice(&payload);

    let fragments = support::fragments_with_msg_id(&frame, msg_id);
    assert_eq!(fragments.len(), 1, "an ack has to stay one fragment here");
    support::rx_packet_frame(&fragments[0], PEER_ADDRESS)
}

/// The two acks, in the order a lost answer puts them on the air: the previous chunk's ack
/// first, then this chunk's.
fn stale_then_fresh_link(clock: &ManualClock, path: &str) -> ScriptedLink {
    ScriptedLink::new(
        clock.clone(),
        [
            // The DONE for the request this test sends, so the send itself succeeds.
            (0, support::done_frame(1)),
            (0, chunk_ack_read(DEVICE_ID, 1, path, 0)),
            (0, chunk_ack_read(DEVICE_ID, 2, path, 4_083)),
        ],
    )
}

#[tokio::test]
async fn a_stale_ack_echoing_a_lower_offset_is_discarded_and_the_fresh_one_is_accepted() {
    let clock = ManualClock::new();
    let path = "Motion/a.bin";
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 5_000,
        },
        stale_then_fresh_link(&clock, path),
        clock.clone(),
        no_ping_time(),
    );

    let response = service
        .send_binary_query_accepting(
            DEVICE_ID,
            BinaryCommand::WriteFileChunk,
            b"request",
            |frame| echoed_ack_offset(frame) >= Some(4_083),
        )
        .await
        .expect("no serial error")
        .expect("the fresh ack still arrives");

    assert_eq!(
        echoed_ack_offset(&response),
        Some(4_083),
        "the stale ack must not be returned as this query's answer"
    );
}

#[tokio::test]
async fn without_a_predicate_the_stale_ack_is_what_the_query_returns() {
    // The control for the test above: `send_binary_query` keys on `(device, command)` alone, so
    // the previous attempt's ack is handed to this query — which is exactly the failure the
    // predicate exists to stop.
    let clock = ManualClock::new();
    let path = "Motion/a.bin";
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 5_000,
        },
        stale_then_fresh_link(&clock, path),
        clock.clone(),
        no_ping_time(),
    );

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::WriteFileChunk, b"request")
        .await
        .expect("no serial error")
        .expect("something answered");

    assert_eq!(echoed_ack_offset(&response), Some(0));
}

#[tokio::test]
async fn a_rejected_answer_does_not_end_the_query_as_a_silence() {
    // Nothing but the stale ack ever arrives: the predicate discards it and the query waits out
    // its own window, then reports silence — `Ok(None)`, the stop-and-wait's retry trigger —
    // rather than returning the wrong frame or failing.
    let clock = ManualClock::new();
    let path = "Motion/a.bin";
    let link = ScriptedLink::new(
        clock.clone(),
        [
            (0, support::done_frame(1)),
            (0, chunk_ack_read(DEVICE_ID, 1, path, 0)),
        ],
    );
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 1_000,
        },
        link,
        clock.clone(),
        no_ping_time(),
    );

    let response = service
        .send_binary_query_accepting(
            DEVICE_ID,
            BinaryCommand::WriteFileChunk,
            b"request",
            |frame| echoed_ack_offset(frame) >= Some(4_083),
        )
        .await
        .expect("no serial error");

    assert!(response.is_none());
}

#[tokio::test]
async fn a_cmd_error_refusal_answers_the_motion_query_instead_of_timing_out() {
    // The device refuses the read under `CMD_ERROR (0xFF)`, not `0x24`. Before the correlator
    // folded it, the frame matched no waiter, the query ran out its window, and the caller's
    // stop-and-wait re-sent the request five times before reporting silence. It must come back
    // as this query's answer, carrying the device's own `ERR_FILE_NOT_FOUND`.
    let clock = ManualClock::new();
    let link = ScriptedLink::new(
        clock.clone(),
        [
            (0, support::done_frame(1)),
            (0, error_read(DEVICE_ID, 0x04)),
        ],
    );
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 1_000,
        },
        link,
        clock.clone(),
        no_ping_time(),
    );

    let response = service
        .send_binary_query_accepting(
            DEVICE_ID,
            BinaryCommand::ReadFileChunk,
            b"request",
            // `is_fresh_motion_answer`: a refusal echoes no offset, so it is this attempt's.
            |frame| echoed_read_offset(frame).is_none_or(|offset| offset >= 4_083),
        )
        .await
        .expect("no serial error")
        .expect("the refusal is a response, not silence");

    assert_eq!(
        acc_protocol::firmware::try_ok_payload(Some(&response)).unwrap_err(),
        "File not found."
    );
}

#[tokio::test]
async fn a_cmd_error_refusal_answers_the_get_version_query_instead_of_timing_out() {
    // A board that predates `0x07` answers `ERR_UNKNOWN_CMD` under `CMD_ERROR`. The query has to
    // come back with that frame, so the version fields fall to "—" at once rather than after a
    // whole response timeout. `CMD_GET_VERSION` keeps the ordinary send/DONE bounds either way —
    // `tests/correlation.rs` pins that.
    let clock = ManualClock::new();
    let unknown_cmd = BinaryErrorCode::UnknownCmd.as_u8();
    let link = ScriptedLink::new(
        clock.clone(),
        [
            (0, support::done_frame(1)),
            (0, error_read(DEVICE_ID, unknown_cmd)),
        ],
    );
    let mut service = SerialService::new(
        SerialConfig {
            virtual_mode: false,
            response_timeout_ms: 1_000,
        },
        link,
        clock.clone(),
        no_ping_time(),
    );

    let response = service
        .send_binary_query(
            DEVICE_ID,
            BinaryCommand::GetVersion,
            &encode_get_version(HOST_ID, DEVICE_ID),
        )
        .await
        .expect("no serial error")
        .expect("the refusal is a response, not silence");

    assert_eq!(
        acc_protocol::firmware::try_ok_payload(Some(&response)).unwrap_err(),
        "Device did not recognize the command."
    );
}

#[tokio::test]
async fn an_unsupported_answer_ends_any_query_at_once_with_the_opcode() {
    for cmd in [
        BinaryCommand::GetFiles,
        BinaryCommand::GetFile,
        BinaryCommand::SaveFile,
        BinaryCommand::SetOperateTime,
        BinaryCommand::GetOperateTime,
        BinaryCommand::Ping,
        BinaryCommand::GetVersion,
        BinaryCommand::ReadFileChunk,
    ] {
        let clock = ManualClock::new();
        let refusal = unsupported_read(DEVICE_ID, cmd.as_u8());
        let link = ScriptedLink::replying(clock.clone(), [vec![(0, refusal)]]);
        let mut service = scripted_service(&clock, link);

        let response = service
            .send_binary_query(DEVICE_ID, cmd, b"request")
            .await
            .expect("no serial error")
            .expect("the refusal is a response, not silence");

        assert_eq!(
            acc_protocol::firmware::try_ok_payload(Some(&response)).unwrap_err(),
            format!("Unsupported CMD 0x{:02X} ({cmd}).", cmd.as_u8())
        );
        assert!(clock.now_ms() < 500, "{cmd} took {} ms", clock.now_ms());
    }
}

/// The payload of every data fragment on the air — whole requests, when each fits one fragment.
fn requests_on_air(link: &ScriptedLink) -> Vec<Vec<u8>> {
    link.on_air()
        .iter()
        .filter(|rf| rf[1] == FragmentType::Data as u8)
        .map(|rf| rf[HEADER_SIZE..rf.len() - CRC_SIZE].to_vec())
        .collect()
}

#[tokio::test]
async fn a_reboot_is_classified_by_its_answer_and_sent_exactly_once() {
    let ack = response_packets(DEVICE_ID, BinaryCommand::Reboot, 1, &[]).concat();
    let unknown = BinaryErrorCode::UnknownCmd.as_u8();
    let invalid = BinaryErrorCode::InvalidInput.as_u8();
    for (answer, expected) in [
        (Some(ack), RebootReply::Accepted),
        (
            Some(unsupported_read(DEVICE_ID, 0x08)),
            RebootReply::Unsupported("Unsupported CMD 0x08 (Reboot).".to_owned()),
        ),
        (
            Some(error_read(DEVICE_ID, unknown)),
            RebootReply::Unsupported("Device did not recognize the command.".to_owned()),
        ),
        (
            Some(error_read(DEVICE_ID, invalid)),
            RebootReply::Refused("Device reported invalid input.".to_owned()),
        ),
        (None, RebootReply::NoResponse),
    ] {
        let clock = ManualClock::new();
        let link = match answer {
            Some(answer) => ScriptedLink::replying(clock.clone(), [vec![(0, answer)]]),
            None => ScriptedLink::silent(clock.clone()),
        };
        let mut service = scripted_service(&clock, link);

        assert_eq!(service.reboot_mcu(DEVICE_ID).await.unwrap(), expected);
        assert_eq!(
            requests_on_air(service.xbee().link()),
            [vec![0x00, DEVICE_ID, 0x08, 0x00, 0x00]],
            "{expected:?}"
        );
    }
}

#[tokio::test]
async fn a_reboot_is_never_broadcast() {
    let clock = ManualClock::new();
    let mut service = scripted_service(&clock, ScriptedLink::silent(clock.clone()));

    let reply = service.reboot_mcu(BROADCAST_ID).await.unwrap();

    assert!(matches!(reply, RebootReply::Refused(_)), "{reply:?}");
    assert!(service.xbee().link().writes().is_empty());
}

/// Two reboots in a row: the second boot answers with the same small message ids as the first, so
/// without the ACK clearing them its PONG would be dropped as a repeat.
#[tokio::test]
async fn message_ids_reused_after_an_acked_reboot_are_not_taken_for_repeats() {
    let clock = ManualClock::new();
    let pong = || response_packets(DEVICE_ID, BinaryCommand::Pong, 1, &[0; 12]);
    let link = ScriptedLink::replying(
        clock.clone(),
        [
            after(0, pong()),
            after(0, response_packets(DEVICE_ID, BinaryCommand::Reboot, 2, &[])),
            after(0, pong()),
        ],
    );
    let mut service = scripted_service(&clock, link);

    assert!(service.ping_device(DEVICE_ID).await.unwrap().is_some());
    assert_eq!(
        service.reboot_mcu(DEVICE_ID).await.unwrap(),
        RebootReply::Accepted
    );
    assert!(service.ping_device(DEVICE_ID).await.unwrap().is_some());
}

#[tokio::test]
async fn an_unsupported_motor_query_is_an_error_rather_than_an_empty_list() {
    let clock = ManualClock::new();
    let cmd = BinaryCommand::GetMotors.as_u8();
    let link = ScriptedLink::replying(
        clock.clone(),
        [vec![(0, unsupported_read(DEVICE_ID, cmd))]],
    );
    let mut service = scripted_service(&clock, link);

    let result = service.get_motors(DEVICE_ID).await;

    assert!(
        matches!(result, Err(SerialError::Unsupported(refused)) if refused == cmd),
        "{result:?}"
    );
}

/// An OK answer to `cmd` with no payload, or with an empty file list.
fn ok_read(msg_id: u16, cmd: BinaryCommand) -> Vec<u8> {
    let payload: &[u8] = if cmd == BinaryCommand::GetFiles {
        &[0, 0]
    } else {
        &[]
    };
    let fragments =
        support::fragments_with_msg_id(&response_frame(DEVICE_ID, cmd, payload), msg_id);
    support::rx_packet_frame(&fragments[0], PEER_ADDRESS)
}

/// The PONG a simulated `device_id` sends, as the peer's eighth message.
fn pong_read(device_id: u8) -> Vec<u8> {
    let pong = acc_core::VirtualDeviceManager::with_clock(Box::new(|| 0))
        .process_binary_command(&encode_ping(HOST_ID, device_id))
        .expect("the simulator answers PING");
    let fragments = support::fragments_with_msg_id(&pong, 8);
    support::rx_packet_frame(&fragments[0], PEER_ADDRESS)
}

#[tokio::test]
async fn a_refused_query_returns_the_firmwares_reason_without_waiting_out_the_timeout() {
    let clock = ManualClock::new();
    let refusal = error_read(DEVICE_ID, BinaryErrorCode::FileNotFound.as_u8());
    let link = ScriptedLink::replying(
        clock.clone(),
        [vec![(0, support::done_frame(1)), (0, refusal)]],
    );
    let mut service = scripted_service(&clock, link);

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetFile, b"request")
        .await
        .expect("no serial error");

    assert_eq!(
        acc_protocol::firmware::try_ok_payload(response.as_deref()).unwrap_err(),
        "File not found."
    );
    assert!(clock.now_ms() < 500, "took {} ms", clock.now_ms());
}

#[tokio::test]
async fn a_late_refusal_of_a_command_is_not_taken_for_the_next_querys_answer() {
    let clock = ManualClock::new();
    let link = ScriptedLink::replying(
        clock.clone(),
        [
            vec![(0, support::done_frame(1))],
            vec![
                (0, support::done_frame(2)),
                // The motion command's refusal, only now getting through.
                (100, error_read(DEVICE_ID, BinaryErrorCode::Unknown.as_u8())),
                (200, ok_read(7, BinaryCommand::GetFiles)),
            ],
        ],
    );
    let mut service = scripted_service(&clock, link);

    assert!(service
        .motion_ctrl(DEVICE_ID, BinaryMotionAction::Play, None)
        .await
        .expect("no serial error"));
    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetFiles, b"request")
        .await
        .expect("no serial error")
        .expect("the listing");

    assert!(ok_payload(&response, BinaryCommand::GetFiles).is_some());
}

/// A PLAY, then `wait_ms` of nothing, then a GET_FILE the device refuses after replying to the
/// PLAY with `play_reply`, if at all. Returns what the GET_FILE got.
async fn refused_read_after_a_play(wait_ms: u64, play_reply: Option<Vec<u8>>) -> Option<Vec<u8>> {
    let clock = ManualClock::new();
    let mut first = vec![(0, support::done_frame(1))];
    first.extend(play_reply.map(|reply| (0, reply)));
    let link = ScriptedLink::replying(
        clock.clone(),
        [
            first,
            vec![
                (0, support::done_frame(2)),
                (
                    0,
                    error_read(DEVICE_ID, BinaryErrorCode::FileNotFound.as_u8()),
                ),
            ],
        ],
    );
    let mut service = scripted_service(&clock, link);
    service
        .motion_ctrl(DEVICE_ID, BinaryMotionAction::Play, None)
        .await
        .expect("no serial error");
    clock.advance(wait_ms);

    service
        .send_binary_query(DEVICE_ID, BinaryCommand::GetFile, b"request")
        .await
        .expect("no serial error")
}

#[tokio::test]
async fn an_answered_command_leaves_the_next_refusal_to_the_query() {
    let reply = ok_read(7, BinaryCommand::MotionCtrl);
    assert!(refused_read_after_a_play(0, Some(reply)).await.is_some());
}

#[tokio::test]
async fn an_unanswered_command_stops_absorbing_refusals_after_a_response_timeout() {
    assert!(refused_read_after_a_play(5_000, None).await.is_some());
    // Within it, the refusal could still be the PLAY's.
    assert!(refused_read_after_a_play(0, None).await.is_none());
}

#[tokio::test]
async fn a_ping_waits_for_its_pong_past_a_refusal() {
    let clock = ManualClock::new();
    let link = ScriptedLink::replying(
        clock.clone(),
        [vec![
            (0, support::done_frame(1)),
            (0, error_read(DEVICE_ID, BinaryErrorCode::Unknown.as_u8())),
            (100, pong_read(DEVICE_ID)),
        ]],
    );
    let mut service = scripted_service(&clock, link);

    assert!(service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .is_some());
}

/// A `CMD_UNSUPPORTED` answer, wrapped as an RX Packet from the peer.
fn unsupported_read(device_id: u8, refused_cmd: u8) -> Vec<u8> {
    let frame = encode_unsupported_response(device_id, HOST_ID, refused_cmd);
    let fragments = support::fragments_of(&frame);
    assert_eq!(fragments.len(), 1);
    support::rx_packet_frame(&fragments[0], PEER_ADDRESS)
}

/// A refusal as the firmware sends it — `CMD_ERROR` as the command byte, `BIN_STATUS_ERROR`, and
/// `error_code(1) + msg_len(1)` with an empty message — wrapped as an RX Packet from the peer.
fn error_read(device_id: u8, error_code: u8) -> Vec<u8> {
    let mut frame = vec![device_id, HOST_ID, BinaryCommand::Error.as_u8(), 0x01];
    frame.extend_from_slice(&2u16.to_le_bytes());
    frame.extend_from_slice(&[error_code, 0x00]);

    let fragments = support::fragments_of(&frame);
    assert_eq!(
        fragments.len(),
        1,
        "a refusal has to stay one fragment here"
    );
    support::rx_packet_frame(&fragments[0], PEER_ADDRESS)
}

/// The offset a `0x24` answer echoes, or `None` when there is none to read.
fn echoed_read_offset(frame: &[u8]) -> Option<u32> {
    let payload = ok_payload(frame, BinaryCommand::ReadFileChunk)?;
    parse_read_file_chunk_response(&payload).map(|chunk| chunk.offset)
}

/// The offset a `0x27` ack echoes, read straight off the response frame.
fn echoed_ack_offset(frame: &[u8]) -> Option<u32> {
    let payload = ok_payload(frame, BinaryCommand::WriteFileChunk)?;
    parse_write_file_chunk_response(&payload).map(|ack| ack.offset)
}

// ── the shared device command gate ──────────────────────────────────────
//
// The app layer built a fresh `SerialService` per IPC call and per polling tick, so "one command
// in flight per device" only held if the gate was shared between those services — C# gets that
// for free from `AddSingleton<ISerialService>`. These two tests are the Phase 25 proof for parity
// GAP G1; the real COM port's own exclusivity may accidentally serialise the I/O, but that is not
// the gate and it does nothing in virtual mode. Phase 27 collapsed the app down to one held
// service (`acc_xbee::session`), but the gate still has to outlive a *reconnect*, so
// sharing it remains the contract these tests pin.

/// A service with a private gate — the shape every per-call service had before Phase 25.
fn connected_virtual_service(clock: &ManualClock) -> SerialService<ScriptedLink, ManualClock> {
    let mut service = virtual_service(clock);
    service.connect().expect("virtual connect cannot fail");
    service
}

fn connected_sharing(
    clock: &ManualClock,
    gate: &Arc<DeviceCommandGate>,
) -> SerialService<ScriptedLink, ManualClock> {
    let mut service = virtual_service(clock).with_shared_gate(Arc::clone(gate));
    service.connect().expect("virtual connect cannot fail");
    service
}

fn power_on_packet(device_id: u8) -> Vec<u8> {
    encode_power_ctrl(HOST_ID, device_id, BinaryPowerAction::On)
}

#[tokio::test]
async fn a_shared_gate_is_one_gate_for_every_service_built_from_it() {
    let clock = ManualClock::new();
    let gate = Arc::new(DeviceCommandGate::new());
    let mut first = connected_sharing(&clock, &gate);
    let second = connected_sharing(&clock, &gate);
    let private = connected_virtual_service(&clock);

    first
        .send_binary_command(DEVICE_ID, &power_on_packet(DEVICE_ID))
        .await
        .expect("no serial error");

    assert_eq!(
        second.gate().tracked_devices(),
        1,
        "the second service must see the semaphore the first one created"
    );
    assert_eq!(
        private.gate().tracked_devices(),
        0,
        "a service built without `with_shared_gate` keeps its own empty map"
    );
}

/// The exclusion itself. The permit is taken off the shared handle rather than by running a
/// command on another service, because a virtual-mode command has no suspension point to park
/// at — but it is the very same `gate.acquire(device_id)` that
/// `SerialService::send_binary_command` takes, so holding it reproduces "a command is in flight
/// on the other service".
///
/// The timeouts are the one timing-dependent part: the blocked case can never complete, so its
/// window only has to be long enough not to be mistaken for progress, and the unblocked cases
/// finish without touching the clock at all.
#[tokio::test]
async fn a_shared_gate_blocks_a_second_service_on_the_same_device() {
    const WINDOW: Duration = Duration::from_millis(50);

    let clock = ManualClock::new();
    let gate = Arc::new(DeviceCommandGate::new());
    let mut shared = connected_sharing(&clock, &gate);
    let mut private = connected_virtual_service(&clock);

    let permit = gate.acquire(DEVICE_ID).await;

    assert!(
        timeout(
            WINDOW,
            shared.send_binary_command(DEVICE_ID, &power_on_packet(DEVICE_ID))
        )
        .await
        .is_err(),
        "sharing the gate must make this command wait for the held permit"
    );
    assert!(
        timeout(
            WINDOW,
            shared.send_binary_command(OTHER_DEVICE_ID, &power_on_packet(OTHER_DEVICE_ID))
        )
        .await
        .is_ok(),
        "the gate is per device id — another device must not be held up"
    );
    assert!(
        timeout(
            WINDOW,
            private.send_binary_command(DEVICE_ID, &power_on_packet(DEVICE_ID))
        )
        .await
        .is_ok(),
        "the pre-Phase-25 shape: a private gate lets a second command overlap the first"
    );

    drop(permit);

    timeout(
        WINDOW,
        shared.send_binary_command(DEVICE_ID, &power_on_packet(DEVICE_ID)),
    )
    .await
    .expect("the gate is free again")
    .expect("no serial error");
}

// ── packet construction and response parsing ────────────────────────────

#[tokio::test]
async fn ping_carries_the_injected_time_payload() {
    let clock = ManualClock::new();
    let payload = PingTimePayload::new(
        "kr",
        LocalTimestamp {
            year: 2026,
            month: 10,
            day: 1,
            hour: 9,
            minute: 30,
            second: 0,
            utc_offset_minutes: 540,
        },
    );
    let expected = payload.clone();
    let service = SerialService::new(
        SerialConfig {
            virtual_mode: true,
            ..SerialConfig::default()
        },
        ScriptedLink::silent(clock.clone()),
        clock.clone(),
        Box::new(move || Some(expected.clone())),
    );

    let packet = service
        .build_request_packet(DEVICE_ID, BinaryCommand::Ping)
        .expect("PING is buildable");

    assert_eq!(
        packet,
        encode_ping_with_time(HOST_ID, DEVICE_ID, &payload).expect("a valid country code")
    );
}

/// The app's [`PingTimeSource`] reads `AppSettings` and the SNTP-corrected clock *inside* the
/// closure (`commands::device::ping_time_source`) rather than snapshotting them once, because the
/// Settings page can change the country/timezone between two PINGs — and "now" moves regardless.
/// This pins the contract the service side of that relies on: the payload is rebuilt per PING.
#[tokio::test]
async fn every_ping_rebuilds_its_time_payload_from_the_source() {
    let clock = ManualClock::new();
    let source: Arc<Mutex<PingTimePayload>> = Arc::new(Mutex::new(payload_at("kr", 540, 30)));
    let service = SerialService::new(
        SerialConfig {
            virtual_mode: true,
            ..SerialConfig::default()
        },
        ScriptedLink::silent(clock.clone()),
        clock.clone(),
        Box::new({
            let source = Arc::clone(&source);
            move || Some(source.lock().expect("payload mutex").clone())
        }),
    );

    let first = service
        .build_request_packet(DEVICE_ID, BinaryCommand::Ping)
        .expect("PING is buildable");

    // "The settings changed, and a minute passed."
    *source.lock().expect("payload mutex") = payload_at("us", -300, 31);

    let second = service
        .build_request_packet(DEVICE_ID, BinaryCommand::Ping)
        .expect("PING is buildable");

    assert_ne!(
        first, second,
        "a source read once at construction time would send the stale payload forever"
    );
    assert_eq!(
        second,
        encode_ping_with_time(HOST_ID, DEVICE_ID, &payload_at("us", -300, 31))
            .expect("a valid country code")
    );
}

fn payload_at(country_code: &str, utc_offset_minutes: i32, minute: u32) -> PingTimePayload {
    PingTimePayload::new(
        country_code,
        LocalTimestamp {
            year: 2026,
            month: 10,
            day: 1,
            hour: 9,
            minute,
            second: 0,
            utc_offset_minutes,
        },
    )
}

#[tokio::test]
async fn ping_without_a_time_source_is_payload_less() {
    let clock = ManualClock::new();
    let service = virtual_service(&clock);

    let packet = service
        .build_request_packet(DEVICE_ID, BinaryCommand::Ping)
        .expect("PING is buildable");

    assert_eq!(packet.len(), REQUEST_HEADER_SIZE);
}

#[tokio::test]
async fn commands_that_need_a_caller_payload_cannot_be_built() {
    let clock = ManualClock::new();
    let service = virtual_service(&clock);

    for cmd in [
        BinaryCommand::GetFile,
        BinaryCommand::SaveFile,
        BinaryCommand::SetOperateTime,
        BinaryCommand::Move,
    ] {
        assert!(
            service.build_request_packet(DEVICE_ID, cmd).is_none(),
            "C# throws ArgumentException for {cmd}"
        );
    }
}

// ── serial traffic tap seam (Phase 23) ──────────────────────────────────
//
// `SerialService` has no tap by default — every test above builds one without
// `with_traffic_tap` and must keep passing unmodified, which is itself coverage for "no panic
// when the tap is `None`". These tests cover what changes once one is attached.

#[tokio::test]
async fn virtual_mode_without_a_traffic_tap_does_not_panic() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");

    let packet = encode_power_ctrl(HOST_ID, DEVICE_ID, BinaryPowerAction::On);
    service
        .send_binary_command(DEVICE_ID, &packet)
        .await
        .expect("no serial error");
}

#[tokio::test]
async fn virtual_mode_ping_records_one_tx_and_one_rx_entry() {
    let clock = ManualClock::new();
    let tap = Arc::new(TrafficTap::new(DEFAULT_CAPACITY));
    let mut service = virtual_service(&clock).with_traffic_tap(tap.clone());
    service.connect().expect("virtual connect");

    service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("the simulator answers every non-broadcast id");

    let counts = tap.counts();
    assert_eq!(counts.tx, 1, "RecordTxBytes(packet) before the virtual process");
    assert_eq!(counts.rx, 1, "RecordRxBytes(response) once the simulator answers");

    let entries = tap.snapshot();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].direction, TrafficDirection::Tx);
    assert_eq!(entries[1].direction, TrafficDirection::Rx);
    assert!(
        entries[0].line.contains(' ') && entries[0].line.chars().all(|c| c.is_ascii_hexdigit() || c == ' '),
        "ToHexDisplay formatting: space-separated upper-case hex, got {:?}",
        entries[0].line
    );
}

#[tokio::test]
async fn virtual_mode_fire_and_forget_command_records_tx_only() {
    let clock = ManualClock::new();
    let tap = Arc::new(TrafficTap::new(DEFAULT_CAPACITY));
    let mut service = virtual_service(&clock).with_traffic_tap(tap.clone());
    service.connect().expect("virtual connect");

    let packet = encode_power_ctrl(HOST_ID, DEVICE_ID, BinaryPowerAction::On);
    service
        .send_binary_command(DEVICE_ID, &packet)
        .await
        .expect("no serial error");

    let counts = tap.counts();
    assert_eq!(
        counts.tx, 1,
        "SendBinaryCommandAsync records TX even though the virtual response is discarded"
    );
    assert_eq!(counts.rx, 0, "no response is ever returned to a fire-and-forget command");
}

#[tokio::test]
async fn scan_devices_records_one_tx_rx_pair_per_ping() {
    let clock = ManualClock::new();
    let tap = Arc::new(TrafficTap::new(DEFAULT_CAPACITY));
    let mut service = virtual_service(&clock).with_traffic_tap(tap.clone());
    service.connect().expect("virtual connect");

    let found = service.scan_devices(2, 4).await.expect("no serial error");
    assert_eq!(found.len(), 3);

    let counts = tap.counts();
    assert_eq!(counts.tx, 3);
    assert_eq!(counts.rx, 3);
}

#[tokio::test]
async fn disabling_capture_stops_new_entries_without_touching_old_ones() {
    let clock = ManualClock::new();
    let tap = Arc::new(TrafficTap::new(DEFAULT_CAPACITY));
    let mut service = virtual_service(&clock).with_traffic_tap(tap.clone());
    service.connect().expect("virtual connect");

    service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    assert_eq!(tap.counts().total(), 2);

    tap.set_capture_enabled(false);
    service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");

    assert_eq!(
        tap.counts().total(),
        2,
        "record_bytes drops everything while capture is off"
    );
}

#[tokio::test]
async fn real_mode_ping_records_tx_and_rx_through_the_wire() {
    let clock = ManualClock::new();
    let tap = Arc::new(TrafficTap::new(DEFAULT_CAPACITY));
    let mut service =
        real_service(&clock, PeerLink::new(clock.clone()), 2_000).with_traffic_tap(tap.clone());

    service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("the peer answers PING with PONG");

    let counts = tap.counts();
    assert_eq!(counts.tx, 1, "the PING packet going out over the wire");
    assert_eq!(
        counts.rx, 1,
        "HandleBinaryReceived records the PONG once the fragments reassemble"
    );
}

#[test]
fn ok_payload_rejects_everything_that_is_not_a_successful_answer() {
    let good = {
        let mut service = acc_core::VirtualDeviceManager::with_clock(Box::new(|| 0));
        service
            .process_binary_command(&acc_protocol::serializer::encode_get_files(
                HOST_ID, DEVICE_ID,
            ))
            .expect("the simulator answers GET_FILES")
    };

    assert!(ok_payload(&good, BinaryCommand::GetFiles).is_some());
    assert!(
        ok_payload(&good, BinaryCommand::GetMotors).is_none(),
        "a different command is not this command's answer"
    );
    assert!(
        ok_payload(&good[..4], BinaryCommand::GetFiles).is_none(),
        "a frame too short for a header"
    );
    assert!(
        ok_payload(&good[..good.len() - 1], BinaryCommand::GetFiles).is_none(),
        "a frame shorter than its own declared payload length"
    );

    let mut errored = good.clone();
    errored[3] = acc_protocol::ResponseStatus::Error.as_u8();
    assert!(ok_payload(&errored, BinaryCommand::GetFiles).is_none());
}

#[test]
fn a_response_that_is_not_a_successful_pong_projects_no_device() {
    // `ReceivedResponse` is what `PingDeviceAsync` feeds `CreateDeviceFromPong`; an error
    // status must not produce a "connected" device.
    let response = ReceivedResponse {
        data: vec![DEVICE_ID, HOST_ID, BinaryCommand::Pong.as_u8(), 0x01, 0, 0],
        source_address: PEER_ADDRESS,
    };

    assert!(ok_payload(&response.data, BinaryCommand::Pong).is_none());
}

#[tokio::test]
async fn virtual_mode_power_ctrl_drives_the_relay_both_ways() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    service
        .power_ctrl(DEVICE_ID, BinaryPowerAction::On)
        .await
        .expect("no serial error");
    let after_on = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("a device");
    assert_eq!(PowerStatus::On, after_on.power_status);

    service
        .power_ctrl(DEVICE_ID, BinaryPowerAction::Off)
        .await
        .expect("no serial error");
    let after_off = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("a device");
    assert_eq!(PowerStatus::Off, after_off.power_status);
}

#[tokio::test]
async fn virtual_mode_error_clear_leaves_the_relay_alone() {
    let clock = ManualClock::new();
    let mut service = virtual_service(&clock);
    service.connect().expect("virtual connect");

    service
        .power_ctrl(DEVICE_ID, BinaryPowerAction::On)
        .await
        .expect("no serial error");
    service
        .error_clear(DEVICE_ID)
        .await
        .expect("no serial error");

    let device = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error")
        .expect("a device");
    assert_eq!(
        PowerStatus::On,
        device.power_status,
        "`ClearErrorAsync` only clears the error flag — it must not switch the relay"
    );
    assert!(!device.has_error);
}

// ── DONE and NACK from the target only (SC-04) ──────────────────────────
//
// Requests are broadcast and the firmware sends DONE before it looks at `tar_id`, so other
// devices answer them too. A response tells which radio a device id belongs to.

/// The target's radio after it was swapped.
const NEW_ADDRESS: u64 = 0x0013_A200_41B2_9999;

fn done_from(source: u64, msg_id: u16) -> Vec<u8> {
    support::rx_packet_frame(&done::to_bytes(msg_id), source)
}

fn nack_from(source: u64, msg_id: u16, missing: &[u16]) -> Vec<u8> {
    let nack = NackMessage {
        msg_id,
        missing_indices: missing.to_vec(),
    };
    support::rx_packet_frame(&nack.to_bytes(), source)
}

/// `device_id`'s PONG sent by the radio at `source`, as that radio's `msg_id`-th message.
fn pong_from(source: u64, device_id: u8, msg_id: u16) -> Vec<u8> {
    let pong = acc_core::VirtualDeviceManager::with_clock(Box::new(|| 0))
        .process_binary_command(&encode_ping(HOST_ID, device_id))
        .expect("the simulator answers PING");
    let fragments = support::fragments_with_msg_id(&pong, msg_id);
    assert_eq!(fragments.len(), 1, "a PONG is a single fragment");
    support::rx_packet_frame(&fragments[0], source)
}

/// A SAVE_FILE request long enough to be seven fragments.
fn save_request(device_id: u8) -> Vec<u8> {
    let mut packet = vec![HOST_ID, device_id, BinaryCommand::SaveFile.as_u8()];
    packet.extend_from_slice(&200u16.to_le_bytes());
    packet.extend_from_slice(&[0x22; 200]);
    packet
}

/// The device's answer to [`save_request`], sent by the radio at `source`.
fn save_ack_from(source: u64, msg_id: u16) -> Vec<u8> {
    let answer = response_frame(DEVICE_ID, BinaryCommand::SaveFile, b"");
    support::rx_packet_frame(&support::fragments_with_msg_id(&answer, msg_id)[0], source)
}

/// A service whose first request is a PING of `DEVICE_ID`, answered from [`PEER_ADDRESS`], and
/// whose later requests are answered by `replies`. The PING is already done, so the next request
/// goes out as msg_id 2.
async fn after_a_ping(
    clock: &ManualClock,
    replies: impl IntoIterator<Item = Vec<(u64, Vec<u8>)>>,
) -> SerialService<ScriptedLink, ManualClock> {
    let ping = vec![
        (0, done_from(PEER_ADDRESS, 1)),
        (0, pong_from(PEER_ADDRESS, DEVICE_ID, 1)),
    ];
    let link = ScriptedLink::replying(clock.clone(), std::iter::once(ping).chain(replies));
    let mut service = scripted_service(clock, link);
    let device = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    assert!(device.is_some(), "the PONG arrived");
    service
}

/// Where the host sent data fragments other than its broadcast requests: its retransmissions.
fn retransmission_targets(service: &SerialService<ScriptedLink, ManualClock>) -> Vec<u64> {
    service
        .xbee()
        .link()
        .on_air_addressed()
        .into_iter()
        .filter(|(dest, rf)| *dest != BROADCAST_ADDRESS_64 && rf[1] == FragmentType::Data as u8)
        .map(|(dest, _)| dest)
        .collect()
}

async fn stop(service: &mut SerialService<ScriptedLink, ManualClock>, device_id: u8) -> bool {
    service
        .motion_ctrl(device_id, BinaryMotionAction::Stop, None)
        .await
        .expect("no serial error")
}

#[tokio::test]
async fn another_devices_done_does_not_deliver_a_command_to_a_known_device() {
    let clock = ManualClock::new();
    let mut service = after_a_ping(&clock, [vec![(0, done_from(OTHER_ADDRESS, 2))]]).await;
    let sent_at = clock.now_ms();

    assert!(!stop(&mut service, DEVICE_ID).await);
    assert!(
        clock.now_ms() - sent_at > DONE_TIMEOUT_MS,
        "the wait ran to its own deadline"
    );
}

#[tokio::test]
async fn the_known_devices_done_delivers_even_after_another_devices() {
    let clock = ManualClock::new();
    let replies = vec![
        (0, done_from(OTHER_ADDRESS, 2)),
        (300, done_from(PEER_ADDRESS, 2)),
    ];
    let mut service = after_a_ping(&clock, [replies]).await;
    let sent_at = clock.now_ms();

    assert!(stop(&mut service, DEVICE_ID).await);
    let waited = clock.now_ms() - sent_at;
    assert!(
        (300..DONE_TIMEOUT_MS).contains(&waited),
        "waited {waited} ms"
    );
}

#[tokio::test]
async fn another_devices_nacks_neither_retransmit_nor_spend_the_nack_rounds() {
    let clock = ManualClock::new();
    let mut replies: Vec<_> = (0..=MAX_NACK_ROUNDS)
        .map(|_| (100, nack_from(OTHER_ADDRESS, 2, &[2])))
        .collect();
    replies.extend([
        (500, nack_from(PEER_ADDRESS, 2, &[1])),
        (900, done_from(PEER_ADDRESS, 2)),
        (1_000, save_ack_from(PEER_ADDRESS, 2)),
    ]);
    let mut service = after_a_ping(&clock, [replies]).await;

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::SaveFile, &save_request(DEVICE_ID))
        .await
        .expect("no serial error");

    assert!(response.is_some(), "the save went through");
    assert_eq!(retransmission_targets(&service), vec![PEER_ADDRESS]);
}

#[tokio::test]
async fn the_known_devices_nack_is_still_honoured_after_another_devices_done() {
    let clock = ManualClock::new();
    let replies = vec![
        (100, done_from(OTHER_ADDRESS, 2)),
        (500, nack_from(PEER_ADDRESS, 2, &[1, 3])),
        (900, done_from(PEER_ADDRESS, 2)),
        (1_000, save_ack_from(PEER_ADDRESS, 2)),
    ];
    let mut service = after_a_ping(&clock, [replies]).await;

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::SaveFile, &save_request(DEVICE_ID))
        .await
        .expect("no serial error");

    assert!(response.is_some(), "the save went through");
    assert_eq!(retransmission_targets(&service), vec![PEER_ADDRESS; 2]);
}

#[tokio::test]
async fn the_known_devices_own_nacks_still_exhaust_the_rounds() {
    let clock = ManualClock::new();
    let replies: Vec<_> = (0..=MAX_NACK_ROUNDS)
        .map(|_| (100, nack_from(PEER_ADDRESS, 2, &[1])))
        .collect();
    let mut service = after_a_ping(&clock, [replies]).await;
    let sent_at = clock.now_ms();

    let response = service
        .send_binary_query(DEVICE_ID, BinaryCommand::SaveFile, &save_request(DEVICE_ID))
        .await
        .expect("no serial error");

    assert_eq!(response, None);
    assert_eq!(
        retransmission_targets(&service).len(),
        MAX_NACK_ROUNDS as usize
    );
    assert!(
        clock.now_ms() - sent_at < QUERY_DONE_TIMEOUT_MS,
        "the send was abandoned, not timed out"
    );
}

#[tokio::test]
async fn any_done_or_nack_counts_while_the_targets_address_is_unknown() {
    let clock = ManualClock::new();
    // Device 2's address is known; device 3 has never answered.
    let replies = [
        vec![(0, done_from(OTHER_ADDRESS, 2))],
        vec![
            (100, nack_from(OTHER_ADDRESS, 3, &[1])),
            (200, done_from(OTHER_ADDRESS, 3)),
        ],
    ];
    let mut service = after_a_ping(&clock, replies).await;

    let sent_at = clock.now_ms();
    assert!(stop(&mut service, OTHER_DEVICE_ID).await);
    assert!(clock.now_ms() - sent_at < DONE_TIMEOUT_MS);

    let delivered = service
        .send_binary_command(OTHER_DEVICE_ID, &save_request(OTHER_DEVICE_ID))
        .await
        .expect("no serial error");
    assert!(delivered);
    assert_eq!(retransmission_targets(&service), vec![OTHER_ADDRESS]);
}

#[tokio::test]
async fn any_done_counts_for_a_protocol_broadcast() {
    let clock = ManualClock::new();
    // A response claiming the broadcast id as its sender must not pin broadcasts to one radio.
    let claiming_broadcast = support::rx_packet_frame(
        &support::fragments_with_msg_id(
            &response_frame(BROADCAST_ID, BinaryCommand::GetMotors, b""),
            2,
        )[0],
        PEER_ADDRESS,
    );
    let replies = [
        vec![(0, done_from(PEER_ADDRESS, 2)), (0, claiming_broadcast)],
        vec![(100, done_from(OTHER_ADDRESS, 3))],
    ];
    let mut service = after_a_ping(&clock, replies).await;
    assert!(stop(&mut service, DEVICE_ID).await);

    let packet = encode_power_ctrl(HOST_ID, BROADCAST_ID, BinaryPowerAction::Off);
    let delivered = service
        .send_binary_command(BROADCAST_ID, &packet)
        .await
        .expect("no serial error");

    assert!(delivered);
}

#[tokio::test]
async fn a_later_response_from_another_radio_replaces_the_address() {
    let clock = ManualClock::new();
    let replies = [
        // The swapped radio answers a PING: its DONE is not known yet, its PONG is.
        vec![
            (0, done_from(NEW_ADDRESS, 2)),
            (0, pong_from(NEW_ADDRESS, DEVICE_ID, 2)),
        ],
        vec![(0, done_from(NEW_ADDRESS, 3))],
        vec![(0, done_from(PEER_ADDRESS, 4))],
    ];
    let mut service = after_a_ping(&clock, replies).await;

    let device = service
        .ping_device(DEVICE_ID)
        .await
        .expect("no serial error");
    assert!(device.is_some(), "the PONG counts as delivery");

    assert!(stop(&mut service, DEVICE_ID).await, "the new radio's DONE");
    assert!(!stop(&mut service, DEVICE_ID).await, "the old radio's DONE");
}

#[tokio::test]
async fn an_address_is_learned_from_a_response_dropped_as_stale() {
    let clock = ManualClock::new();
    // Nothing answers the first query; the second gets another radio's DONE.
    let replies = [vec![], vec![(0, done_from(OTHER_ADDRESS, 2))]];
    let link = ScriptedLink::replying(clock.clone(), replies).already_received([pong_from(
        PEER_ADDRESS,
        DEVICE_ID,
        1,
    )]);
    let mut service = scripted_service(&clock, link);
    // The first query only drains the late PONG; it is for another device and goes unanswered.
    let other = service
        .ping_device(OTHER_DEVICE_ID)
        .await
        .expect("no serial error");
    assert!(other.is_none());

    assert!(!stop(&mut service, DEVICE_ID).await);
}

/// A port that fails once the frames of `inner` have been read, or once `writes` frames have
/// gone out.
struct FailingLink {
    inner: ScriptedLink,
    reads: usize,
    writes: usize,
}

impl SerialLink for FailingLink {
    fn write_frame(&mut self, data: &[u8]) -> Result<(), SerialError> {
        self.writes = self
            .writes
            .checked_sub(1)
            .ok_or_else(|| SerialError::Write(std::io::Error::other("unplugged")))?;
        self.inner.write_frame(data)
    }

    fn read_chunk(&mut self, buf: &mut [u8]) -> Result<usize, SerialError> {
        self.reads = self
            .reads
            .checked_sub(1)
            .ok_or_else(|| SerialError::Read(std::io::Error::other("unplugged")))?;
        self.inner.read_chunk(buf)
    }

    fn bytes_available(&mut self) -> Result<usize, SerialError> {
        self.inner.bytes_available()
    }

    fn clear_buffers(&mut self) -> Result<(), SerialError> {
        self.inner.clear_buffers()
    }
}

#[tokio::test]
async fn a_port_error_while_ignoring_other_devices_is_still_an_error() {
    // The PING costs two reads and two writes (the request, and the DONE for the PONG). The save
    // is seven writes. It then loses the port at the read after the ignored DONE, or at the write
    // of its first retransmission.
    for (reads, writes, retransmitted) in [(3, usize::MAX, 0), (usize::MAX, 9, 1)] {
        let clock = ManualClock::new();
        let ping = vec![
            (0, done_from(PEER_ADDRESS, 1)),
            (0, pong_from(PEER_ADDRESS, DEVICE_ID, 1)),
        ];
        let save = vec![
            (0, done_from(OTHER_ADDRESS, 2)),
            (0, nack_from(PEER_ADDRESS, 2, &[1])),
        ];
        let link = FailingLink {
            inner: ScriptedLink::replying(clock.clone(), [ping, save]),
            reads,
            writes,
        };
        let mut service =
            SerialService::new(SerialConfig::default(), link, clock.clone(), no_ping_time());
        service
            .ping_device(DEVICE_ID)
            .await
            .expect("the port still works")
            .expect("a PONG");

        let sent = service
            .send_binary_command(DEVICE_ID, &save_request(DEVICE_ID))
            .await;

        match sent {
            Err(SerialError::Read(_)) => assert_eq!(writes, usize::MAX),
            Err(SerialError::Write(_)) => assert_eq!(reads, usize::MAX),
            other => panic!("reads {reads}, writes {writes}: {other:?}"),
        }
        assert_eq!(
            service.xbee().link().inner.on_air().len(),
            9,
            "the PING, its DONE and the whole save went out"
        );
        assert_eq!(service.xbee().retransmitted_fragments(), retransmitted);
    }
}
