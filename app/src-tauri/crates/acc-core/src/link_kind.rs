//! What sits on the other end of the serial port.

use serde::{Deserialize, Serialize};

/// The kind of real (non-virtual) serial connection.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkKind {
    /// An XBee radio on the port; devices are reached over the air.
    #[default]
    Xbee,
    /// A USB-UART cable straight to one board; ACC stands in for the board's XBee.
    Direct,
}

impl LinkKind {
    /// The word used in `app-settings.json`, the IPC and the operation history.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Xbee => "xbee",
            Self::Direct => "direct",
        }
    }

    /// Reads a stored word. Anything but `"direct"`, a missing key included, is an XBee: an
    /// unknown value must not make the whole settings file unreadable.
    #[must_use]
    pub fn from_stored(value: Option<&str>) -> Self {
        match value {
            Some("direct") => Self::Direct,
            _ => Self::Xbee,
        }
    }
}
