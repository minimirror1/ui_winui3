//! A stand-in for the STM32 board on the far end of a direct cable: the firmware's framing (0x90
//! in, 0x10 with frame id 0 out), fragment protocol and `tar_id` filter, over VD's in-process
//! device model. Shared with the app crate's direct-cable tests (`#[path]`).
#![allow(dead_code)]

use acc_core::VirtualDeviceManager;
use acc_link::{FragmentReceiver, FragmentTransmitter, RxEvent, SessionManager};
use acc_xbee::builder::build_frame;
use acc_xbee::frame::frame_type;
use acc_xbee::parser::{FrameParser, ParseEvent};

/// Where `tar_id` sits in a request packet.
const TAR_ID: usize = 1;

/// Where `cmd` and `status` sit in a response packet.
const CMD: usize = 2;
const STATUS: usize = 3;

pub struct FakeBoard {
    pub id: u8,
    parser: FrameParser,
    sessions: SessionManager,
    receiver: FragmentReceiver,
    transmitter: FragmentTransmitter,
    devices: VirtualDeviceManager,
    now_ms: u64,
    /// The source address of every 0x90 received.
    pub sources: Vec<u64>,
    /// `(tar_id, command)` of every whole request received.
    pub requests: Vec<(u8, u8)>,
}

impl FakeBoard {
    pub fn new(id: u8) -> Self {
        Self {
            id,
            parser: FrameParser::new(),
            sessions: SessionManager::new(),
            receiver: FragmentReceiver::new(),
            transmitter: FragmentTransmitter::new(),
            devices: VirtualDeviceManager::new(),
            now_ms: 0,
            sources: Vec::new(),
            requests: Vec::new(),
        }
    }

    /// Takes bytes off the wire and returns what the board puts back on it.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        for event in self.parser.process_bytes(bytes) {
            let ParseEvent::Frame(frame) = event else {
                continue;
            };
            if frame.frame_type != frame_type::RX_PACKET || frame.data.len() < 11 {
                continue;
            }
            let source = u64::from_be_bytes(frame.data[..8].try_into().expect("8 bytes"));
            self.sources.push(source);
            self.now_ms += 1;
            for event in self.receiver.process_rf_data(
                &mut self.sessions,
                &frame.data[11..],
                source,
                self.now_ms,
            ) {
                match event {
                    RxEvent::SendDone {
                        dest_address,
                        frame,
                        ..
                    }
                    | RxEvent::SendNack {
                        dest_address,
                        frame,
                        ..
                    } => out.extend(tx_request(0, dest_address, &frame)),
                    RxEvent::MessageReceived {
                        data,
                        source_address,
                    } => out.extend(self.answer(data, source_address)),
                    _ => {}
                }
            }
        }
        out
    }

    fn answer(&mut self, mut request: Vec<u8>, source: u64) -> Vec<u8> {
        let (tar_id, command) = (request[TAR_ID], request[2]);
        self.requests.push((tar_id, command));
        if tar_id != self.id && tar_id != 0xFF {
            return Vec::new();
        }
        request[TAR_ID] = self.id;
        let Some(mut response) = self.devices.process_binary_command(&request) else {
            return Vec::new();
        };
        // The firmware refuses under `CMD_ERROR`, where the device model keeps the request's byte.
        if response[STATUS] != 0 {
            response[CMD] = 0xFF;
        }
        let plan = self
            .transmitter
            .begin_send(&mut self.sessions, &response, self.now_ms)
            .expect("a response fits a message");
        self.sessions.complete_tx_session(plan.msg_id, true);
        plan.fragments
            .iter()
            .flat_map(|fragment| tx_request(0, source, fragment))
            .collect()
    }
}

/// The escaped 0x10 the board writes to its "XBee".
pub fn tx_request(frame_id: u8, dest_address64: u64, rf_data: &[u8]) -> Vec<u8> {
    let mut data = vec![frame_type::TX_REQUEST, frame_id];
    data.extend_from_slice(&dest_address64.to_be_bytes());
    data.extend_from_slice(&[0xFF, 0xFE, 0, 0]);
    data.extend_from_slice(rf_data);
    build_frame(&data)
}
