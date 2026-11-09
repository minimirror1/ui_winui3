//! Port of `AnimatronicsControlCenter.Tests/OperatingHoursProtocolTests.cs`.

use acc_protocol::deserializer;
use acc_protocol::operating_hours::{is_complete_week, OperatingHoursDay, OperatingHoursSchedule};
use acc_protocol::proto::{BinaryCommand, OPERATING_HOURS_PAYLOAD_SIZE, REQUEST_HEADER_SIZE};
use acc_protocol::serializer;
use acc_protocol::ProtocolError;

const TIMEZONE: &str = "Asia/Seoul";
const MODIFIED_AT: &str = "2026-02-26T01:49:43.727Z";

fn test_schedule() -> OperatingHoursSchedule {
    let days = vec![
        OperatingHoursDay::new("MON", 540, 1080),
        OperatingHoursDay::new("TUE", 540, 1080),
        OperatingHoursDay::new("WED", 540, 1080),
        OperatingHoursDay::new("THU", 540, 1080),
        OperatingHoursDay::new("FRI", 540, 1080),
        OperatingHoursDay::new("SAT", 0, 0),
        OperatingHoursDay::new("SUN", 0, 0),
    ];

    let checksum =
        OperatingHoursSchedule::compute_checksum(Some(TIMEZONE), Some(MODIFIED_AT), &days);
    OperatingHoursSchedule {
        store_id: "store-1".to_owned(),
        store_name: Some("Seoul Store".to_owned()),
        timezone: Some(TIMEZONE.to_owned()),
        modified_at: Some(MODIFIED_AT.to_owned()),
        days,
        checksum,
    }
}

fn read_u16(packet: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes([packet[offset], packet[offset + 1]])
}

fn read_i16(packet: &[u8], offset: usize) -> i16 {
    i16::from_le_bytes([packet[offset], packet[offset + 1]])
}

fn read_u32(packet: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes([
        packet[offset],
        packet[offset + 1],
        packet[offset + 2],
        packet[offset + 3],
    ])
}

#[test]
fn encode_set_operate_time_uses_command_and_fixed_schedule_payload() {
    let schedule = test_schedule();

    let packet = serializer::encode_set_operate_time(0, 7, &schedule, 540)
        .expect("seven well-formed days encode");

    assert_eq!(BinaryCommand::SetOperateTime.as_u8(), packet[2]);
    assert_eq!(43, read_u16(&packet, 3));
    assert_eq!(1, packet[5]);
    assert_eq!(540, read_i16(&packet, 6));
    assert_eq!(schedule.checksum, read_u32(&packet, 8));
    assert_eq!(7, packet[12]);
    assert_eq!(1, packet[13]);
    assert_eq!(540, read_u16(&packet, 14));
    assert_eq!(1080, read_u16(&packet, 16));
    assert_eq!(6, packet[38]);
    assert_eq!(0, read_u16(&packet, 39));
    assert_eq!(0, read_u16(&packet, 41));
}

#[test]
fn encode_get_operate_time_has_no_payload() {
    let packet = serializer::encode_get_operate_time(0, 7);

    assert_eq!(BinaryCommand::GetOperateTime.as_u8(), packet[2]);
    assert_eq!(0, read_u16(&packet, 3));
}

#[test]
fn encode_set_operate_time_rejects_an_unknown_day_code() {
    let mut schedule = test_schedule();
    schedule.days[2] = OperatingHoursDay::new("XXX", 540, 1080);

    assert_eq!(
        Err(ProtocolError::UnsupportedDayOfWeek("XXX".to_owned())),
        serializer::encode_set_operate_time(0, 7, &schedule, 540)
    );
}

#[test]
fn encode_set_operate_time_rejects_a_schedule_longer_than_seven_days() {
    let mut schedule = test_schedule();
    schedule.days.push(OperatingHoursDay::new("MON", 0, 0));

    assert_eq!(
        Err(ProtocolError::ScheduleTooLong),
        serializer::encode_set_operate_time(0, 7, &schedule, 540)
    );
}

#[test]
fn parse_operating_hours_payload_returns_checksum_and_days() {
    let schedule = test_schedule();
    let packet = serializer::encode_set_operate_time(0, 7, &schedule, 540).expect("encodes");
    let payload = &packet[REQUEST_HEADER_SIZE..];

    let parsed = deserializer::parse_operating_hours_payload(payload).expect("round-trips");

    assert_eq!(540, parsed.timezone_offset_minutes);
    assert_eq!(schedule.checksum, parsed.checksum);
    assert_eq!(7, parsed.days.len());
    assert_eq!("MON", parsed.days[0].day_of_week);
    assert!(parsed.days[5].is_closed());
}

#[test]
fn parse_operating_hours_payload_rejects_legacy_payload_with_closed_flag() {
    // 구 포맷은 요일당 6바이트(휴무 플래그 포함)라 전체 길이가 다르다.
    let mut legacy_payload = [0u8; 50];
    legacy_payload[0] = 1;
    legacy_payload[1..3].copy_from_slice(&540i16.to_le_bytes());
    legacy_payload[3..7].copy_from_slice(&1234u32.to_le_bytes());
    legacy_payload[7] = 7;

    let mut offset = 8usize;
    for day in 1u8..=7 {
        legacy_payload[offset] = day;
        legacy_payload[offset + 1] = u8::from(day >= 6);
        let open: u16 = if day >= 6 { 0 } else { 540 };
        let close: u16 = if day >= 6 { 0 } else { 1080 };
        legacy_payload[offset + 2..offset + 4].copy_from_slice(&open.to_le_bytes());
        legacy_payload[offset + 4..offset + 6].copy_from_slice(&close.to_le_bytes());
        offset += 6;
    }

    assert_eq!(
        Err(ProtocolError::InvalidOperatingHoursPayload),
        deserializer::parse_operating_hours_payload(&legacy_payload)
    );
}

#[test]
fn parse_operating_hours_payload_rejects_invalid_day_of_week() {
    let schedule = test_schedule();
    let packet = serializer::encode_set_operate_time(0, 7, &schedule, 540).expect("encodes");
    let mut payload = packet[REQUEST_HEADER_SIZE..].to_vec();
    payload[13] = 0;

    assert_eq!(
        Err(ProtocolError::InvalidOperatingHoursDay(0)),
        deserializer::parse_operating_hours_payload(&payload)
    );
}

#[test]
fn parse_operating_hours_payload_rejects_a_malformed_payload() {
    let payload = [0u8; OPERATING_HOURS_PAYLOAD_SIZE - 1];

    let error = deserializer::parse_operating_hours_payload(&payload)
        .expect_err("a short payload is rejected");

    assert_eq!(ProtocolError::InvalidOperatingHoursPayload, error);
    assert!(
        error.to_string().contains("Invalid operating-hours payload"),
        "{error}"
    );
}

#[test]
fn parse_operating_hours_payload_rejects_an_unsupported_version() {
    let mut payload = [0u8; OPERATING_HOURS_PAYLOAD_SIZE];
    payload[0] = 2;

    assert_eq!(
        Err(ProtocolError::UnsupportedOperatingHoursVersion),
        deserializer::parse_operating_hours_payload(&payload)
    );
}

#[test]
fn parse_operating_hours_payload_rejects_a_day_count_other_than_seven() {
    let mut payload = [0u8; OPERATING_HOURS_PAYLOAD_SIZE];
    payload[0] = 1;
    payload[7] = 6;

    assert_eq!(
        Err(ProtocolError::OperatingHoursDayCountMismatch),
        deserializer::parse_operating_hours_payload(&payload)
    );
}

#[test]
fn parse_set_operate_time_response_returns_checksum() {
    let payload = 1234u32.to_le_bytes();

    assert_eq!(
        1234,
        deserializer::parse_set_operate_time_response(&payload)
    );
    assert_eq!(0, deserializer::parse_set_operate_time_response(&[0x01]));
}

#[test]
fn compute_checksum_is_stable_and_order_independent() {
    let monday_first = [
        OperatingHoursDay::new("MON", 540, 1080),
        OperatingHoursDay::new("TUE", 540, 1080),
        OperatingHoursDay::new("WED", 540, 1080),
        OperatingHoursDay::new("THU", 540, 1080),
        OperatingHoursDay::new("FRI", 540, 1080),
        OperatingHoursDay::new("SAT", 0, 0),
        OperatingHoursDay::new("SUN", 0, 0),
    ];
    let shuffled = [
        OperatingHoursDay::new("fri", 540, 1080),
        OperatingHoursDay::new("SUN", 0, 0),
        OperatingHoursDay::new(" mon ", 540, 1080),
        OperatingHoursDay::new("WED", 540, 1080),
        OperatingHoursDay::new("SAT", 0, 0),
        OperatingHoursDay::new("THU", 540, 1080),
        OperatingHoursDay::new("TUE", 540, 1080),
    ];

    let first =
        OperatingHoursSchedule::compute_checksum(Some(TIMEZONE), Some(MODIFIED_AT), &monday_first);
    let second =
        OperatingHoursSchedule::compute_checksum(Some(TIMEZONE), Some(MODIFIED_AT), &shuffled);

    assert_ne!(0, first);
    assert_eq!(first, second);
}

#[test]
fn compute_checksum_changes_when_a_window_changes() {
    let days = [
        OperatingHoursDay::new("MON", 540, 1080),
        OperatingHoursDay::closed("TUE"),
    ];
    let mut changed = days.clone();
    changed[0] = OperatingHoursDay::new("MON", 541, 1080);

    assert_ne!(
        OperatingHoursSchedule::compute_checksum(Some(TIMEZONE), Some(MODIFIED_AT), &days),
        OperatingHoursSchedule::compute_checksum(Some(TIMEZONE), Some(MODIFIED_AT), &changed)
    );
}

#[test]
fn compute_checksum_treats_a_blank_modified_at_as_absent() {
    let days = [OperatingHoursDay::new("MON", 540, 1080)];

    assert_eq!(
        OperatingHoursSchedule::compute_checksum(Some(TIMEZONE), None, &days),
        OperatingHoursSchedule::compute_checksum(Some(TIMEZONE), Some("   "), &days)
    );
}

#[test]
fn is_complete_week_accepts_the_seven_days_in_any_order() {
    let mut days = test_schedule().days;
    assert!(is_complete_week(&days));

    days.reverse();
    assert!(is_complete_week(&days));

    // Codes match the way the checksum matches them: trimmed and case-insensitive.
    days[0] = OperatingHoursDay::new(" sun ", 0, 0);
    assert!(is_complete_week(&days));
}

#[test]
fn is_complete_week_rejects_anything_that_is_not_seven_different_days() {
    let week = test_schedule().days;

    // Nothing, or a short list: the SET_OPERATE_TIME payload would go out zero-filled.
    assert!(!is_complete_week(&[]));
    assert!(!is_complete_week(&week[..5]));

    let mut repeated = week.clone();
    repeated[6] = OperatingHoursDay::new("MON", 0, 0);
    assert!(!is_complete_week(&repeated));

    let mut unknown = week.clone();
    unknown[6] = OperatingHoursDay::new("XXX", 0, 0);
    assert!(!is_complete_week(&unknown));

    let mut long = week;
    long.push(OperatingHoursDay::new("MON", 0, 0));
    assert!(!is_complete_week(&long));
}
