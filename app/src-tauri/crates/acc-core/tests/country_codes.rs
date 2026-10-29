//! The ISO 3166-1 alpha-2 list (`acc_core::country`) and the strict `parse_country_code`
//! allowlist check. The list is the same JSON file the frontend imports, so this also pins what
//! the UI offers.

use std::collections::HashSet;

use acc_core::country::{self, InvalidCountryCode};
use acc_core::timezone;

#[test]
fn the_list_has_249_unique_upper_case_two_letter_codes() {
    let countries = country::all();

    assert_eq!(countries.len(), 249);
    let unique: HashSet<&str> = countries.iter().map(|c| c.code.as_str()).collect();
    assert_eq!(unique.len(), 249, "a code appears twice");
    for c in countries {
        assert!(
            c.code.len() == 2 && c.code.bytes().all(|b| b.is_ascii_uppercase()),
            "{:?} is not two upper-case ASCII letters",
            c.code
        );
        assert!(
            !c.name.trim().is_empty() && c.name == c.name.trim(),
            "{} has a blank or untrimmed name",
            c.code
        );
    }
}

#[test]
fn the_list_is_in_code_order() {
    let codes: Vec<&str> = country::all().iter().map(|c| c.code.as_str()).collect();
    let mut sorted = codes.clone();
    sorted.sort_unstable();

    assert_eq!(codes, sorted);
}

#[test]
fn listed_codes_are_accepted_in_either_case() {
    for code in ["KR", "US", "TH", "kr", "us", "th", "Kr"] {
        let parsed = country::parse_country_code(code).expect(code);
        assert_eq!(parsed, code.to_ascii_uppercase());
    }
}

#[test]
fn every_listed_code_round_trips() {
    for c in country::all() {
        assert_eq!(country::parse_country_code(&c.code), Ok(c.code.as_str()));
    }
}

#[test]
fn surrounding_whitespace_is_ignored_and_the_code_comes_back_canonical() {
    assert_eq!(country::parse_country_code(" us "), Ok("US"));
    assert_eq!(country::parse_country_code("\tKR\n"), Ok("KR"));
}

#[test]
fn user_assigned_and_unassigned_codes_are_rejected() {
    // ZZ/XX/AA/QM–QZ/XA–XZ are user-assigned; UK, EU, EZ, UN are exceptional reservations;
    // XK (Kosovo) is only a de-facto code; AN/SU/YU/CS were retired.
    for code in [
        "ZZ", "XX", "AA", "QM", "QZ", "XA", "XK", "UK", "EU", "EZ", "UN", "AN", "SU", "YU", "CS",
    ] {
        assert_eq!(
            country::parse_country_code(code),
            Err(InvalidCountryCode(code.to_owned())),
            "{code} must not be accepted"
        );
    }
}

#[test]
fn malformed_input_is_rejected() {
    for input in [
        "",
        " ",
        "K",
        "K1",
        "1K",
        "11",
        "KOR",
        "K R",
        "K-",
        "한국",
        "ＫＲ",
        "K\u{0301}",
    ] {
        assert!(
            country::parse_country_code(input).is_err(),
            "{input:?} must not be accepted"
        );
    }
}

#[test]
fn the_error_names_the_rejected_text_as_given() {
    let err = country::parse_country_code(" zz ").unwrap_err();

    assert_eq!(err, InvalidCountryCode(" zz ".to_owned()));
    assert_eq!(
        err.to_string(),
        "\" zz \" is not an ISO 3166-1 alpha-2 country code."
    );
}

/// Picking a time zone saves its catalog country code through the strict settings patch, so every
/// code in the PING catalog has to be on the list.
#[test]
fn every_ping_time_zone_catalog_country_is_on_the_list() {
    for option in timezone::all() {
        assert_eq!(
            country::parse_country_code(option.country_code),
            Ok(option.country_code),
            "{} ({})",
            option.country_code,
            option.time_zone_id
        );
    }
}

/// The strict check is an addition, not a replacement: the PING wire format still takes any two
/// ASCII letters and defaults the rest to KR, so a stored `ZZ` keeps loading and sending.
#[test]
fn the_lenient_ping_wire_helper_is_unchanged() {
    assert_eq!(timezone::normalize_country_code_or_default("zz"), "ZZ");
    assert_eq!(timezone::normalize_country_code_or_default("K1"), "KR");
    assert_eq!(timezone::normalize_country_code_or_default(""), "KR");
}
