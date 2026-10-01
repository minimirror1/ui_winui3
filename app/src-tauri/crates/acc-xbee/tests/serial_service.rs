//! `SerialService` end to end: the virtual branch answering from `acc-core`, and the real branch
//! carrying the binary protocol over fragments and API Mode 2 framing to a simulated peer.
//!
//! `PeerLink` is a radio with a `VirtualDeviceManager` behind it, so the real-branch tests
//! exercise escaping, fragmentation, DONE and response correlation in both directions — the
//! "virtual-mode round trip" Phase 6 asks for, minus the hardware.

mod support;

use acc_core::{DeviceCardStatus, MotionState};
use acc_protocol::deserializer::parse_get_motors_response;
use acc_protocol::serializer::{encode_ping_with_time, encode_power_ctrl};
use acc_protocol::{
    BinaryCommand, BinaryPowerAction, LocalTimestamp, PingTimePayload, PowerStatus, HOST_ID,
    REQUEST_HEADER_SIZE,
};
use acc_xbee::serial::{ok_payload, PingTimeSource, ReceivedResponse, VIRTUAL_RESPONSE_DELAY_MS};
use acc_xbee::{Clock, SerialConfig, SerialService};

use support::{ManualClock, PeerLink, ScriptedLink, PEER_ADDRESS};

/// A device id the simulator keeps stable state for; device 1 is its square-wave fixture.
const DEVICE_ID: u8 = 2;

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
