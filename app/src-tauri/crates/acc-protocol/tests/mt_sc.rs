//! `Setting/MT_SC.TXT`: parsing, the semantic compare, and what counts as a failed read.

use acc_protocol::mt_sc::{
    evaluate_schedule_file_response, is_mt_sc_path, mt_sc_matches, parse_mt_sc, LineValue,
    MatchResult, MtScError,
};
use acc_protocol::{BinaryCommand, ResponseStatus};

const WEEK: [LineValue; 7] = [
    LineValue::open(600, 1320),
    LineValue::open(600, 1320),
    LineValue::open(600, 1320),
    LineValue::open(600, 1320),
    LineValue::CLOSED,
    LineValue::open(630, 1320),
    LineValue::open(545, 1080),
];

const LINES: [&str; 7] = [
    "10:00,22:00,1",
    "10:00,22:00,1",
    "10:00,22:00,1",
    "10:00,22:00,1",
    "10:00,22:00,0",
    "10:30,22:00,1",
    "9:5,18:00,1",
];

/// A GET_FILE OK response carrying `content`.
fn response(content: &str) -> Vec<u8> {
    let path = b"Setting/MT_SC.TXT";
    let mut payload = (path.len() as u16).to_le_bytes().to_vec();
    payload.extend_from_slice(path);
    payload.extend_from_slice(&(content.len() as u16).to_le_bytes());
    payload.extend_from_slice(content.as_bytes());
    let mut frame = vec![
        1,
        0,
        BinaryCommand::GetFile.as_u8(),
        ResponseStatus::Ok as u8,
    ];
    frame.extend_from_slice(&(payload.len() as u16).to_le_bytes());
    frame.extend_from_slice(&payload);
    frame
}

#[test]
fn every_line_ending_a_bom_and_trailing_blank_lines_read_the_same() {
    for text in [
        LINES.join("\n"),
        LINES.join("\r\n"),
        LINES.join("\r"),
        format!("\u{FEFF}{}\r\n", LINES.join("\r\n")),
        format!("{}\n\n \n", LINES.join("\n")),
        format!("{}\nnot a day line", LINES.join("\n")),
    ] {
        assert_eq!(mt_sc_matches(&WEEK, &text), MatchResult::Match, "{text:?}");
    }
}

#[test]
fn a_closed_line_is_compared_by_its_flag_alone() {
    for kept in ["00:00,00:00,0", "10:00,22:00,0", " 23:00 , 01:00 , 0 ", "--,--,0"] {
        let mut lines = LINES;
        lines[4] = kept;
        assert_eq!(mt_sc_matches(&WEEK, &lines.join("\n")), MatchResult::Match, "{kept}");
    }

    // The same times with the flag flipped are a different schedule, both ways round.
    let mut lines = LINES;
    lines[4] = "10:00,22:00,1";
    lines[0] = "10:00,22:00,0";
    assert_eq!(
        mt_sc_matches(&WEEK, &lines.join("\n")),
        MatchResult::Mismatch {
            days: vec!["MON", "FRI"],
            detail: "MON, FRI".to_owned()
        }
    );
}

#[test]
fn times_are_read_leniently_and_compared_in_minutes() {
    assert_eq!(parse_mt_sc(&LINES.join("\n")).unwrap(), WEEK);
    let mut lines = LINES;
    lines[6] = "09:05, 18:0 ,1,extra";
    assert_eq!(mt_sc_matches(&WEEK, &lines.join("\n")), MatchResult::Match);
    lines[6] = "09:06,18:00,1";
    assert!(matches!(
        mt_sc_matches(&WEEK, &lines.join("\n")),
        MatchResult::Mismatch { days, .. } if days == ["SUN"]
    ));
}

#[test]
fn fewer_than_seven_lines_is_an_incomplete_mismatch() {
    assert_eq!(
        mt_sc_matches(&WEEK, &LINES[..6].join("\r\n")),
        MatchResult::Mismatch {
            days: Vec::new(),
            detail: "incomplete".to_owned()
        }
    );
    assert_eq!(parse_mt_sc(""), Err(MtScError::Incomplete { lines: 0 }));
}

#[test]
fn an_unreadable_line_is_named() {
    for bad in ["", "10:00,22:00", "10:00,22:00,2", "24:00,22:00,1", "10:60,22:00,1", "010:00,22:00,1", "+9:00,22:00,1"] {
        let mut lines = LINES;
        lines[2] = bad;
        assert!(
            matches!(mt_sc_matches(&WEEK, &lines.join("\n")), MatchResult::Unparseable { line: 3, .. }),
            "{bad:?}"
        );
    }
}

#[test]
fn a_truncated_failed_or_partial_answer_is_a_read_failure_not_a_mismatch() {
    let full = LINES.join("\r\n");

    let read = evaluate_schedule_file_response(Some(&response(&full)), full.len() as i64).unwrap();
    assert_eq!(read.week, Some(WEEK));
    assert_eq!(read.received_bytes, full.len() as i64);

    // The listing said the file is longer than what arrived.
    let cut = evaluate_schedule_file_response(Some(&response(&full)), full.len() as i64 + 1);
    assert!(cut.unwrap_err().is_truncated);
    // Size unknown: the missing lines are what gives a cut file away.
    let partial = evaluate_schedule_file_response(Some(&response(&full[..40])), 0).unwrap_err();
    assert!(!partial.is_truncated && partial.message.contains("of 7"), "{partial:?}");

    let silent = evaluate_schedule_file_response(None, 0).unwrap_err();
    assert_eq!(silent.message, "No response from device.");
}

#[test]
fn an_empty_file_is_a_device_with_nothing_stored() {
    let read = evaluate_schedule_file_response(Some(&response("\r\n")), 0).unwrap();
    assert_eq!(read.week, None);
}

#[test]
fn an_open_line_without_a_window_has_no_day_value() {
    assert!(LineValue::open(0, 0).to_day(0).is_none());
    assert!(LineValue::CLOSED.to_day(0).unwrap().is_closed());
    assert!(LineValue::open(600, 1320).is_sendable());
    assert!(!LineValue::open(1320, 120).is_sendable());
}

#[test]
fn the_path_matches_in_any_case_and_with_either_separator() {
    for path in ["Setting/MT_SC.TXT", "setting\\mt_sc.txt", "/SETTING/MT_SC.TXT"] {
        assert!(is_mt_sc_path(path), "{path}");
    }
    assert!(!is_mt_sc_path("Setting/MT_ST.TXT"));
}
