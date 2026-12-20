//! Port of `AnimatronicsControlCenter.Tests/VirtualDeviceManagerOperatingHoursTests.cs`.

use acc_core::VirtualDeviceManager;
use acc_protocol::deserializer::{
    parse_error_response, parse_operating_hours_payload, parse_set_operate_time_response,
    try_parse_response_header,
};
use acc_protocol::mt_sc::{evaluate_schedule_file_response, LineValue, MT_SC_PATH};
use acc_protocol::operating_hours::{OperatingHoursDay, OperatingHoursSchedule};
use acc_protocol::serializer;
use acc_protocol::{
    BinaryCommand, BinaryErrorCode, ResponseStatus, OPERATING_HOURS_PAYLOAD_SIZE,
    REQUEST_HEADER_SIZE, RESPONSE_HEADER_SIZE,
};

const DEVICE: u8 = 1;

fn test_schedule() -> OperatingHoursSchedule {
    OperatingHoursSchedule {
        store_id: "store-1".to_owned(),
        store_name: Some("Seoul Store".to_owned()),
        timezone: Some("Asia/Seoul".to_owned()),
        modified_at: None,
        days: vec![
            OperatingHoursDay::new("MON", 540, 1080),
            OperatingHoursDay::new("TUE", 540, 1080),
            OperatingHoursDay::new("WED", 540, 1080),
            OperatingHoursDay::new("THU", 540, 1080),
            OperatingHoursDay::new("FRI", 540, 1080),
            OperatingHoursDay::new("SAT", 0, 0),
            OperatingHoursDay::new("SUN", 0, 0),
        ],
        checksum: 1234,
    }
}

#[test]
fn process_binary_command_stores_and_reads_operating_hours() {
    let mut manager = VirtualDeviceManager::new();
    let schedule = test_schedule();

    let set_response = manager
        .process_binary_command(
            &serializer::encode_set_operate_time(0, DEVICE, &schedule, 540).expect("encoded"),
        )
        .expect("device answered");
    let set_checksum = parse_set_operate_time_response(&set_response[RESPONSE_HEADER_SIZE..]);

    let get_response = manager
        .process_binary_command(&serializer::encode_get_operate_time(0, DEVICE))
        .expect("device answered");
    let parsed = parse_operating_hours_payload(&get_response[RESPONSE_HEADER_SIZE..])
        .expect("stored payload parses");

    assert_eq!(schedule.checksum, set_checksum);
    assert_eq!(schedule.checksum, parsed.checksum);
    assert_eq!(540, parsed.timezone_offset_minutes);
    assert_eq!(schedule.days, parsed.days);
}

/// SET_OPERATE_TIME is what the firmware saves to `Setting/MT_SC.TXT`, so the file read that
/// verifies a send sees it — and answers before any SET, unlike GET_OPERATE_TIME.
#[test]
fn set_operate_time_rewrites_the_schedule_file() {
    let mut manager = VirtualDeviceManager::new();
    let mut read = |request: Option<Vec<u8>>| {
        if let Some(request) = request {
            manager.process_binary_command(&request);
        }
        let response =
            manager.process_binary_command(&serializer::encode_get_file(0, DEVICE, MT_SC_PATH));
        evaluate_schedule_file_response(response.as_deref(), 0)
            .expect("a readable schedule file")
            .week
            .expect("seven days")
    };

    assert_eq!(read(None), [LineValue::open(600, 1320); 7]);

    let set = serializer::encode_set_operate_time(0, DEVICE, &test_schedule(), 540).expect("encoded");
    let mut expected = [LineValue::open(540, 1080); 7];
    expected[5] = LineValue::CLOSED;
    expected[6] = LineValue::CLOSED;
    assert_eq!(read(Some(set)), expected);
}

#[test]
fn get_operate_time_before_any_set_reports_file_not_found() {
    let mut manager = VirtualDeviceManager::new();

    let response = manager
        .process_binary_command(&serializer::encode_get_operate_time(0, DEVICE))
        .expect("device answered");
    let header = try_parse_response_header(&response).expect("response header");
    let (code, message) = parse_error_response(&response[RESPONSE_HEADER_SIZE..]);

    assert_eq!(Some(ResponseStatus::Error), header.status());
    assert_eq!(BinaryErrorCode::FileNotFound.as_u8(), code);
    assert_eq!("Operating hours not found", message);
}

#[test]
fn schedules_are_stored_per_device() {
    let mut manager = VirtualDeviceManager::new();
    let mut other = test_schedule();
    other.checksum = 4321;

    manager.process_binary_command(
        &serializer::encode_set_operate_time(0, 1, &test_schedule(), 540).expect("encoded"),
    );
    manager.process_binary_command(
        &serializer::encode_set_operate_time(0, 2, &other, -300).expect("encoded"),
    );

    for (device, checksum, offset) in [(1u8, 1234u32, 540i32), (2, 4321, -300)] {
        let response = manager
            .process_binary_command(&serializer::encode_get_operate_time(0, device))
            .expect("device answered");
        let parsed = parse_operating_hours_payload(&response[RESPONSE_HEADER_SIZE..])
            .expect("stored payload parses");
        assert_eq!(checksum, parsed.checksum, "device {device}");
        assert_eq!(offset, parsed.timezone_offset_minutes, "device {device}");
    }
}

#[test]
fn set_operate_time_rejects_a_wrong_sized_payload() {
    let mut manager = VirtualDeviceManager::new();
    let mut request = vec![0, DEVICE, BinaryCommand::SetOperateTime.as_u8(), 8, 0];
    request.extend_from_slice(&[1, 0, 0, 0, 0, 0, 0, 7]);

    let response = manager
        .process_binary_command(&request)
        .expect("device answered");
    let (code, message) = parse_error_response(&response[RESPONSE_HEADER_SIZE..]);

    assert_eq!(BinaryErrorCode::InvalidParam.as_u8(), code);
    assert_eq!("SET_OPERATE_TIME: invalid payload", message);
}

#[test]
fn a_right_sized_payload_the_parser_rejects_comes_back_as_an_unknown_error_from_device_zero() {
    let mut manager = VirtualDeviceManager::new();
    let mut request =
        serializer::encode_set_operate_time(0, DEVICE, &test_schedule(), 540).expect("encoded");
    // Break the format version. C# lets `ParseOperatingHoursPayload` throw past the handler
    // into `ProcessBinaryCommand`'s catch-all, which answers from device 0 with CMD_ERROR.
    request[REQUEST_HEADER_SIZE] = 2;
    assert_eq!(
        OPERATING_HOURS_PAYLOAD_SIZE,
        request.len() - REQUEST_HEADER_SIZE
    );

    let response = manager
        .process_binary_command(&request)
        .expect("device answered");
    let header = try_parse_response_header(&response).expect("response header");
    let (code, message) = parse_error_response(&response[RESPONSE_HEADER_SIZE..]);

    assert_eq!(0, header.src_id);
    assert_eq!(0, header.tar_id);
    assert_eq!(Some(BinaryCommand::Error), header.command());
    assert_eq!(BinaryErrorCode::Unknown.as_u8(), code);
    // The device cuts the echoed message at 64 bytes, losing the final `')'`.
    assert_eq!(
        "Unsupported operating-hours payload version. (Parameter 'payload",
        message
    );

    // Nothing was stored.
    let follow_up = manager
        .process_binary_command(&serializer::encode_get_operate_time(0, DEVICE))
        .expect("device answered");
    assert_eq!(
        Some(ResponseStatus::Error),
        try_parse_response_header(&follow_up)
            .expect("response header")
            .status()
    );
}
