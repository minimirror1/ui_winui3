//! This PC's name, for the setup wizard to pre-fill the PC name it registers with the server.

/// The first non-blank of `COMPUTERNAME` (Windows) then `HOSTNAME` (set by some Unix shells),
/// trimmed; `""` when neither is set. `lookup` is the environment reader, injected for tests.
pub fn computer_name_from(lookup: impl Fn(&str) -> Option<String>) -> String {
    ["COMPUTERNAME", "HOSTNAME"]
        .iter()
        .filter_map(|name| lookup(name))
        .map(|value| value.trim().to_owned())
        .find(|value| !value.is_empty())
        .unwrap_or_default()
}

/// [`computer_name_from`] over the process environment.
pub fn computer_name() -> String {
    computer_name_from(|name| std::env::var(name).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |name| {
            pairs
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| (*value).to_owned())
        }
    }

    #[test]
    fn prefers_computername() {
        assert_eq!(
            computer_name_from(env(&[("COMPUTERNAME", "STORE-PC-01"), ("HOSTNAME", "other")])),
            "STORE-PC-01"
        );
    }

    #[test]
    fn falls_back_to_hostname_when_computername_is_missing_or_blank() {
        assert_eq!(computer_name_from(env(&[("HOSTNAME", "kiosk")])), "kiosk");
        assert_eq!(
            computer_name_from(env(&[("COMPUTERNAME", "  "), ("HOSTNAME", " kiosk\n")])),
            "kiosk"
        );
    }

    #[test]
    fn is_empty_when_nothing_is_set() {
        assert_eq!(computer_name_from(env(&[])), "");
    }
}
