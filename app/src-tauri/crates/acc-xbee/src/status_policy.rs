//! Port of `Core/Utilities/DeviceStatusRefreshPolicy.cs` — the pure gate and interval math
//! behind `DashboardViewModel`'s status polling loop (`EnsureStatusPolling`,
//! `RunStatusPollingLoopAsync`). The loop itself (a background task that calls
//! [`crate::SerialService::ping_device`] on a timer) is not wired up yet; this module only
//! carries over the policy the loop will gate on.

/// `DeviceStatusRefreshPolicy.DefaultIntervalSeconds`.
pub const DEFAULT_INTERVAL_SECONDS: f64 = 5.0;

/// `DeviceStatusRefreshPolicy.ShouldRun`.
#[must_use]
pub fn should_run(
    has_selected_device: bool,
    is_initial_load_in_progress: bool,
    is_periodic_ping_enabled: bool,
) -> bool {
    is_periodic_ping_enabled && has_selected_device && !is_initial_load_in_progress
}

/// `DeviceStatusRefreshPolicy.GetIntervalMs` — clamped to a 100ms floor, rounded to the nearest
/// millisecond.
#[must_use]
pub fn get_interval_ms(interval_seconds: f64) -> u32 {
    (interval_seconds.max(0.1) * 1000.0).round() as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn should_run_returns_true_when_device_is_selected_and_initial_load_is_complete() {
        assert!(should_run(true, false, true));
    }

    #[test]
    fn should_run_returns_false_during_initial_load() {
        assert!(!should_run(true, true, true));
    }

    #[test]
    fn should_run_returns_false_when_no_device_is_selected() {
        assert!(!should_run(false, false, true));
    }

    #[test]
    fn should_run_returns_false_when_periodic_ping_is_disabled() {
        assert!(!should_run(true, false, false));
    }

    #[test]
    fn get_interval_ms_converts_seconds_to_milliseconds() {
        assert_eq!(get_interval_ms(5.0), 5000);
    }

    #[test]
    fn get_interval_ms_clamps_below_tenth_second() {
        assert_eq!(get_interval_ms(0.0), 100);
    }

    #[test]
    fn get_interval_ms_supports_tenth_second_intervals() {
        assert_eq!(get_interval_ms(0.1), 100);
        assert_eq!(get_interval_ms(1.5), 1500);
    }
}
