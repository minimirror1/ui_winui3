//! The ISO 3166-1 alpha-2 country list and the strict allowlist check built on it.
//!
//! New in the Rust port — the WinUI app only ever checked "two letters". The list is
//! `app/src/data/iso3166-1-alpha-2.json`, the very file the frontend imports
//! (`app/src/lib/countries.ts`), embedded here with `include_str!`, so the allowlist the UI offers
//! and the one the commands enforce cannot drift apart. It holds the 249 officially assigned codes
//! and nothing else: no user-assigned `ZZ`/`XX`, no exceptional reservations such as `UK`/`EU`.
//!
//! [`parse_country_code`] is a different question from
//! [`crate::timezone::normalize_country_code_or_default`]. That one is the PING wire format's
//! tolerance — any two ASCII letters, else KR — and a stored `ZZ` must keep loading and sending.
//! This one never falls back: it is for the boundaries (settings patch, store requests) that must
//! refuse an unknown code instead of quietly turning it into another.

use std::sync::LazyLock;

use serde::Deserialize;

/// One row of the list.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Country {
    /// Upper-case alpha-2 code, e.g. `"KR"`.
    pub code: String,
    /// ISO English short name, e.g. `"Korea, Republic of"`.
    pub name: String,
}

static COUNTRIES: LazyLock<Vec<Country>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../../src/data/iso3166-1-alpha-2.json"))
        .expect("iso3166-1-alpha-2.json is a JSON array of { code, name }")
});

/// All 249 countries, in code order.
pub fn all() -> &'static [Country] {
    &COUNTRIES
}

/// The text that was refused, as it was given.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("\"{0}\" is not an ISO 3166-1 alpha-2 country code.")]
pub struct InvalidCountryCode(pub String);

/// The canonical upper-case code for `input`, if it is on the list.
///
/// Surrounding whitespace is ignored and either case is accepted; what is left must be exactly two
/// ASCII letters naming a listed country. Anything else — blank included — is an error.
pub fn parse_country_code(input: &str) -> Result<&'static str, InvalidCountryCode> {
    let trimmed = input.trim();
    if trimmed.len() == 2 && trimmed.bytes().all(|byte| byte.is_ascii_alphabetic()) {
        if let Some(country) = all()
            .iter()
            .find(|country| country.code.eq_ignore_ascii_case(trimmed))
        {
            return Ok(country.code.as_str());
        }
    }

    Err(InvalidCountryCode(input.to_owned()))
}
