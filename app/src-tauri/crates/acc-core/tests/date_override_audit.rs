//! The date-override audit log: its line format, rotation and retention.

use acc_core::date_override::audit::{record, Moment, RETENTION_DAYS};
use acc_core::date_override::{AuditEvent, AuditLog, JobReason};
use chrono::{DateTime, Duration, TimeZone, Utc};
use tempfile::TempDir;

fn at(now: DateTime<Utc>) -> Moment {
    Moment {
        now,
        time_zone_id: "Asia/Seoul".to_owned(),
    }
}

fn now() -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 12, 20, 1, 0, 0).unwrap()
}

#[test]
fn an_entry_says_when_who_what_and_why() {
    let dir = TempDir::new().unwrap();
    let log = AuditLog::new(dir.path().join("audit.jsonl"));
    let reason = JobReason::Catchup {
        override_ids: vec!["a".to_owned(), "b".to_owned()],
    };
    let event = AuditEvent::new("job.set_sent")
        .device(3)
        .reason(&reason)
        .field("attempt", 2);
    record(&log, &at(now()), "scheduler", event);
    assert_eq!(
        log.recent(10),
        [serde_json::json!({
            "ts": "2026-12-20T01:00:00.000Z",
            "local": "2026-12-20T10:00:00",
            "actor": "scheduler",
            "event": "job.set_sent",
            "device_id": 3,
            "override_ids": ["a", "b"],
            "reason": "catchup",
            "attempt": 2,
        })]
    );
}

#[test]
fn a_full_file_rotates_once_and_both_are_read_newest_first() {
    let dir = TempDir::new().unwrap();
    let log = AuditLog::with_max_bytes(dir.path().join("audit.jsonl"), 600);
    for index in 0..12 {
        record(
            &log,
            &at(now()),
            "op",
            AuditEvent::new("x").field("index", index),
        );
    }
    assert!(log.rotated_path().exists());
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
    let seen: Vec<u64> = log
        .recent(3)
        .iter()
        .map(|e| e["index"].as_u64().unwrap())
        .collect();
    assert_eq!(seen, [11, 10, 9]);
}

#[test]
fn old_entries_are_pruned() {
    let dir = TempDir::new().unwrap();
    let log = AuditLog::new(dir.path().join("audit.jsonl"));
    let old = now() - Duration::days(RETENTION_DAYS + 1);
    record(&log, &at(old), "op", AuditEvent::new("old"));
    record(&log, &at(now()), "op", AuditEvent::new("new"));
    log.prune(now());
    let events: Vec<_> = log.recent(10).iter().map(|e| e["event"].clone()).collect();
    assert_eq!(events, ["new"]);
}
