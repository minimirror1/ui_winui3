//! `lastLinkKind` in `app-settings.json`: what was on the last port, an XBee or a direct cable.

use std::fs;

use acc_core::settings::AppSettings;
use acc_core::LinkKind;

fn load(json: &str) -> AppSettings {
    let dir = tempfile::tempdir().expect("a temp dir");
    let file = dir.path().join("app-settings.json");
    fs::write(&file, json).expect("a write");
    let (settings, recovery) = AppSettings::load_reporting(&file);
    assert_eq!(recovery, None, "the file is readable");
    settings
}

#[test]
fn a_file_from_before_the_link_kind_is_an_xbee() {
    let settings = load(r#"{"lastComPort":"COM5","lastBaudRate":57600}"#);

    assert_eq!(settings.last_link_kind, LinkKind::Xbee);
    assert_eq!(settings.last_com_port, "COM5");
    assert_eq!(settings.last_baud_rate, 57_600);
}

#[test]
fn an_unknown_kind_is_an_xbee_and_costs_no_other_setting() {
    let settings = load(r#"{"lastComPort":"COM5","lastLinkKind":"bluetooth"}"#);

    assert_eq!(settings.last_link_kind, LinkKind::Xbee);
    assert_eq!(settings.last_com_port, "COM5");
}

#[test]
fn a_direct_cable_survives_a_save_and_an_xbee_leaves_the_key_out() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let file = dir.path().join("app-settings.json");
    let mut settings = AppSettings {
        last_link_kind: LinkKind::Direct,
        ..AppSettings::default()
    };

    settings.save(&file).expect("a write");
    assert!(
        fs::read_to_string(&file)
            .unwrap()
            .contains(r#""lastLinkKind": "direct""#)
            || fs::read_to_string(&file)
                .unwrap()
                .contains(r#""lastLinkKind":"direct""#)
    );
    assert_eq!(AppSettings::load(&file).last_link_kind, LinkKind::Direct);

    settings.last_link_kind = LinkKind::Xbee;
    settings.save(&file).expect("a write");
    assert!(!fs::read_to_string(&file).unwrap().contains("lastLinkKind"));
    assert_eq!(AppSettings::load(&file).last_link_kind, LinkKind::Xbee);
}
