//! Frame construction with API Mode 2 escaping.
//!
//! Port of `Core/Transport/ApiFrameBuilder.cs`.

use crate::frame::{
    frame_type, TxRequestFrame, ESCAPE_CHAR, ESCAPE_XOR, START_DELIMITER, XOFF, XON,
};

/// A built frame plus the frame id that went into it, which the caller needs to correlate the
/// TX Status or AT Command Response.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BuiltFrame {
    /// Frame id written into byte 1 of the frame data.
    pub frame_id: u8,
    /// Escaped, ready-to-write bytes.
    pub bytes: Vec<u8>,
}

/// Builds TX Request and AT Command frames, assigning frame ids.
#[derive(Debug, Clone)]
pub struct FrameBuilder {
    frame_id_counter: u8,
}

impl Default for FrameBuilder {
    fn default() -> Self {
        Self::new()
    }
}

impl FrameBuilder {
    /// A builder whose first [`FrameBuilder::next_frame_id`] returns `1`.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            frame_id_counter: 1,
        }
    }

    /// `GetNextFrameId` — hands out 1..=255 and wraps back to 1, never 0.
    pub fn next_frame_id(&mut self) -> u8 {
        let id = self.frame_id_counter;
        self.frame_id_counter = id.wrapping_add(1);
        if self.frame_id_counter == 0 {
            self.frame_id_counter = 1;
        }
        id
    }

    /// `BuildTxRequest`.
    ///
    /// `request.frame_id == 0` is replaced with [`FrameBuilder::next_frame_id`], which is why
    /// `XBeeDevice.SendDataNoWait`'s "no response expected" frame id of 0 never reaches the
    /// wire: the returned [`BuiltFrame::frame_id`] is always non-zero, and the XBee answers
    /// every such frame with a TX Status.
    pub fn build_tx_request(&mut self, request: &TxRequestFrame) -> BuiltFrame {
        let frame_id = if request.frame_id == 0 {
            self.next_frame_id()
        } else {
            request.frame_id
        };

        // [FrameType][FrameId][64-bit Dest][16-bit Dest][Radius][Options][RF Data...]
        let mut frame_data = Vec::with_capacity(14 + request.rf_data.len());
        frame_data.push(frame_type::TX_REQUEST);
        frame_data.push(frame_id);
        frame_data.extend_from_slice(&request.dest_address64.to_be_bytes());
        frame_data.extend_from_slice(&request.dest_address16.to_be_bytes());
        frame_data.push(request.broadcast_radius);
        frame_data.push(request.options);
        frame_data.extend_from_slice(&request.rf_data);

        BuiltFrame {
            frame_id,
            bytes: build_frame(&frame_data),
        }
    }

    /// `BuildAtCommand`. A `frame_id` of 0 is replaced the same way as in
    /// [`FrameBuilder::build_tx_request`].
    pub fn build_at_command(
        &mut self,
        frame_id: u8,
        command: [u8; 2],
        parameter: Option<&[u8]>,
    ) -> BuiltFrame {
        let frame_id = if frame_id == 0 {
            self.next_frame_id()
        } else {
            frame_id
        };

        let parameter = parameter.unwrap_or(&[]);
        let mut frame_data = Vec::with_capacity(4 + parameter.len());
        frame_data.push(frame_type::AT_COMMAND);
        frame_data.push(frame_id);
        frame_data.extend_from_slice(&command);
        frame_data.extend_from_slice(parameter);

        BuiltFrame {
            frame_id,
            bytes: build_frame(&frame_data),
        }
    }
}

/// `BuildFrame` — wrap frame data in `[0x7E][len MSB][len LSB][data][checksum]`, then escape.
#[must_use]
pub fn build_frame(frame_data: &[u8]) -> Vec<u8> {
    let len = u16::try_from(frame_data.len()).unwrap_or(u16::MAX);

    let mut unescaped = Vec::with_capacity(frame_data.len() + 4);
    unescaped.push(START_DELIMITER);
    unescaped.extend_from_slice(&len.to_be_bytes());
    unescaped.extend_from_slice(frame_data);
    unescaped.push(checksum(frame_data));

    escape(&unescaped)
}

/// Frame checksum: sum the frame data bytes modulo 256, then subtract from `0xFF`.
#[must_use]
pub fn checksum(frame_data: &[u8]) -> u8 {
    let sum = frame_data.iter().fold(0u8, |acc, &b| acc.wrapping_add(b));
    0xFF_u8.wrapping_sub(sum)
}

/// `ApplyEscaping` — API Mode 2 escaping over a whole frame.
///
/// Byte 0 is the start delimiter and is emitted as-is; every later `0x7E`, `0x7D`, `0x11` or
/// `0x13` becomes `0x7D` followed by the byte XORed with `0x20`.
#[must_use]
pub fn escape(data: &[u8]) -> Vec<u8> {
    let mut escaped = Vec::with_capacity(data.len());
    for (i, &b) in data.iter().enumerate() {
        if i > 0 && needs_escape(b) {
            escaped.push(ESCAPE_CHAR);
            escaped.push(b ^ ESCAPE_XOR);
        } else {
            escaped.push(b);
        }
    }
    escaped
}

/// `NeedsEscape`.
#[must_use]
pub const fn needs_escape(b: u8) -> bool {
    matches!(b, START_DELIMITER | ESCAPE_CHAR | XON | XOFF)
}
