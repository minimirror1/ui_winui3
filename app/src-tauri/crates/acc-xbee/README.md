# acc-xbee

Port of the WinUI XBee transport layer: API Mode 2 framing, the device-level correlation of
responses to requests, the serial port wrapper, the per-device command gate, and the two
services on top — `XBeeService` (fragment routing, pacing, DONE wait) and `SerialService`
(virtual/real dispatch, PING, the sliding response timeout).

Source of truth (read-only):
`legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/Core/Transport/*.cs`,
`Infrastructure/DeviceCommandGate.cs`, `Infrastructure/XBeeService.cs` and
`Infrastructure/SerialService.cs`.

## Modules

| Module | C# origin |
|---|---|
| `frame` | `ApiFrameTypes.cs` — frame type bytes, Mode 2 constants, broadcast addresses, frame structs |
| `builder` | `ApiFrameBuilder.cs` — TX Request / AT Command, length, checksum, escaping, frame ids |
| `parser` | `ApiFrameParser.cs` — unescaping state machine and the four decoded body types |
| `device` | `XBeeDevice.cs`, I/O-free half — frame-id correlation and event projection |
| `transport` | `XBeeDevice.cs`, I/O half — writes frames, pumps a `SerialLink`, reads `SH`/`SL` |
| `port` | `SerialPortWrapper.cs` — port settings behind the `SerialLink` trait |
| `gate` | `DeviceCommandGate.cs` — one command in flight per device id |
| `correlation` | `SerialService.cs` — `(device, command)` response keys, session and sliding timeouts |
| `clock` | the time seam — `DateTime.UtcNow`, `Task.Delay` and `Thread.Sleep` behind one trait |
| `service` | `XBeeService.cs` — RX routing between `acc-link`'s halves, `SendPlan` pacing, DONE wait, cleanup tick |
| `serial` | `SerialService.cs` — virtual/real branch, `PingDeviceAsync`, `ScanDevicesAsync`, request builders |
| `push_profile` | none — reliability levels of the motion push, and the time/success estimate shown for them |
| `error` | `SerialError`, replacing `OnError` + `return false` |

## How the layers stack

```
SerialService    binary protocol: virtual-vs-real branch, gate, response correlation, PING
  XBeeService    fragment protocol: RX routing, SendPlan pacing, DONE wait, cleanup tick
    XBeeTransport  API frames: write, pump, frame-id correlation, SH/SL
      SerialLink   bytes
```

Each layer reaches the one below through a value, not an event, and reaches time only through
`Clock`. That is what lets `tests/service.rs` run a 30-second session timeout in microseconds and
`tests/serial_service.rs` carry a PING to a simulated device and back without a radio.

## API Mode 2, the part that breaks silently

The radios are configured `AP=2`, so the framing rules are:

- The frame is `0x7E | length MSB | length LSB | frame data | checksum`.
- **Length and checksum are computed on the unescaped frame data.** Length counts frame data
  only — not the delimiter, not the length bytes, not the checksum, and not any escape prefixes.
- Checksum is `0xFF - (sum of frame data bytes mod 256)`; a received frame is valid when the
  frame data plus the checksum byte sum to `0xFF`.
- **Every byte after the delimiter** that equals `0x7E`, `0x7D`, `0x11` or `0x13` is sent as
  `0x7D` followed by the byte XOR `0x20`. That includes the length bytes and the checksum, not
  just the payload.
- The start delimiter itself is never escaped, which is the only resynchronisation point in the
  stream.

`tests/mode2_escaping.rs` pins this against the worked example in the XBee S2C user guide
(`7E 00 02 23 11 CB` goes out as `7E 00 02 23 7D 31 CB`), and `tests/link_roundtrip.rs` carries
`acc-link` fragments through the builder and parser, where a header length field or CRC byte
landing on `0x11` would otherwise be lost rather than merely mis-compared.

Broadcast is `0x000000000000FFFF` with 16-bit destination `0xFFFE`. Host → device commands are
broadcasts, except the motion file writes `0x26`-`0x29`: once a response has shown the device's 64-bit
address they go there, paced by the TX Status, and fall back to a broadcast
(`docs/motion-file-transfer.md` §12). Retransmissions a device asks for go to that device.

## Serial defaults

115200 baud, 8 data bits, no parity, 1 stop bit, no flow control; 100 ms read timeout; 1024-byte
reads. A frame write gets 2000 ms (WinUI's `WriteTimeout`): `serialport` has one timeout for both
directions, so `write_frame` switches to `WRITE_TIMEOUT_MS` and back. The constants live in `port`
so the numbers are in one place.

One WinUI setting does not survive the move:

- **`WriteBufferSize` / `ReadBufferSize` = 16384.** `serialport` exposes no portable buffer-size
  setter, so the OS default applies. `BUFFER_SIZE` is kept as documentation of the WinUI value.

### Linux

`serialport`'s default `libudev` feature is disabled, because it needs `pkg-config` and the
libudev headers, which the build container does not have. The cost is Linux-only: `list_ports`
falls back to scanning `/dev` and reports no USB vendor/product metadata. Windows enumeration is
unaffected, and Windows is the only platform this app ships on. Re-enable it with
`serialport = { version = "4", features = ["libudev"] }` once the Linux build has the headers.

No test opens a port: `transport` talks to the `SerialLink` trait, and `tests/transport.rs`,
`tests/service.rs` and `tests/serial_service.rs` substitute in-memory links
(`tests/support/mod.rs`).

`src/bin/acc-serial-debug.rs` is the unattended Linux serial debug entry: it opens a real port
with **virtual mode off**, reads `SH`/`SL` and PINGs devices 1, 2 and 3 through the same
`SerialSession` + `SerialService` the app builds. From `app/src-tauri`:

```text
cargo run -p acc-xbee --bin acc-serial-debug -- /tmp/ttyVD0
```

`argv[1]` defaults to `/tmp/ttyVD0`. It prints one flushed line per device and exits non-zero
with the reason on stderr. The GUI package itself does not build on Linux (`tauri-build` →
`glib-sys` needs `pkg-config` and the GTK/WebKit headers), which is why the bin hangs off this
crate.

## Deliberate deviations

- **No read thread.** `SerialPortWrapper`'s background `Task.Run(ReadLoop)` + `OnDataReceived`
  becomes `XBeeTransport::poll`, one blocking read of up to `READ_TIMEOUT_MS` that returns the
  events it parsed. Whoever owns the transport decides the cadence. `ReadLoop` also skipped the
  read when `BytesToRead == 0`; a timed read covers the same case.
- **No events.** `OnRxPacketReceived` / `OnRfDataReceived` / `OnError` become `DeviceEvent`
  values. The two events carried the same data, so there is one `DeviceEvent::RxPacket`, and a
  0x91 Explicit Rx Indicator is normalised into it exactly as `HandleFrame` does.
- **No `TaskCompletionSource`.** The pending-response dictionaries become sets of frame ids, and
  `XBeeTransport::send_data` / `send_at_command` wait by pumping the port. Events that arrive
  mid-wait are queued and handed to the next `poll` instead of being dropped.
- **`OnLog` is not ported.** Nothing in WinUI subscribed to it, including the `EnableRawLogging`
  hex dumps and the "sending to address 0x0000000000000000" warning in `SendDataNoWait`.
  `tracing` for the transport layer is Phase 6b (`migration-status.md`, R-row "전송 계층 로그 회수").
- **Parse errors are returned, not logged**, as `ParseEvent::Error` / `DeviceEvent::ParseError`,
  so the diagnostics WinUI discarded are available to the caller.
- **Response correlation holds keys, not futures.** `ConcurrentDictionary<string, TCS>` becomes
  `ResponseCorrelator`, a set of `ResponseKey { device_id, cmd }` — the string `"3:1"` becomes a
  hashable struct. Whoever awaits owns its own future.
- **The two cancellation sources become values.** `GetSessionTimeoutMs` becomes
  `session_timeout_ms(cmd)`, and the `CancelAfter`-on-fragment-activity trick becomes
  `SlidingDeadline`, driven by a caller-supplied millisecond clock.
- **The gate keys on `u8`.** C# takes an `int` device id but every caller passes a value it has
  already narrowed to a byte for the packet header.
- **No `DispatcherQueue`.** `XBeeService.SetDispatcherQueue` marshalled `OnMessageReceived` onto
  the UI thread; there is no UI thread here, so completed messages come back as
  `ServiceEvent::MessageReceived` from whichever thread called `pump`.
- **`XBeeService`'s seven event subscriptions become one routing function.** `pump` reads the
  port once, feeds RF data to `FragmentReceiver`, hands its `RxEvent`s to `FragmentTransmitter`
  or straight back out to the wire, and ticks `cleanup_expired_sessions` at the same 500 ms
  cadence as the C# `Timer`. Events produced while `send_message` is waiting for its DONE are
  queued and returned by the next `pump` rather than dropped. A query additionally ends that wait
  on its own response (`send_request`), and starts by dropping messages nobody took.
- **Time is injected.** `Clock` supplies both the `Millis` `acc-link` compares session ages
  against and the `Task.Delay` / `Thread.Sleep` that pace fragments, so the whole stack is
  testable without sleeping. One gap: `XBeeTransport`'s own TX-Status and AT-Command timeouts
  still use `std::time::Instant` (Phase 6a code), so a *failed* `SH`/`SL` read costs 2 s of real
  time. Nothing in the service path depends on it.
- **`SerialService`'s critical section is synchronous.** C# fills a `TaskCompletionSource` from a
  background read thread, so the `await` is cheap; here the response arrives by pumping the port,
  so the gate is taken with `await` and the wait that follows blocks. Each gate-held body (and
  `SerialSession::connect_with`) therefore runs through `blocking::run_blocking`, which is
  `tokio::task::block_in_place` on a multi-thread runtime and a plain call on a current-thread
  one (or none), so a Tokio async worker is never held for a fragment-paced send or a response
  wait. `spawn_blocking` is not used: the section borrows `&mut SerialService` from behind the
  app's `live_serial` guard, and `block_in_place` needs no `'static` closure.
- **`ISettingsService` becomes `SerialConfig`.** Only `IsVirtualModeEnabled` and
  `ResponseTimeoutSeconds` reach this file. PING's local-time payload — built in C# from the
  timezone catalog and the SNTP-corrected clock, neither of which is ported — is injected as a
  `PingTimeSource` closure, the same shape `acc-core` uses for the virtual device's clock.
- **Only one response key can be pending at a time.** C# keyed a `ConcurrentDictionary` of
  `TaskCompletionSource`es because several devices could be in flight at once; here `&mut self`
  on every entry point means the borrow checker already serialises them, so the
  `DeviceCommandGate` is currently belt-and-braces. It stays on the path because the Tauri
  wiring will put a shared handle in front of this service, where it is not redundant.

## C# behaviour reproduced on purpose

- **`SendDataNoWait`'s frame id 0 never reaches the wire.** It asks for "no response expected",
  but `BuildTxRequest` replaces a zero frame id with the next counter value, so the radio does
  answer with a TX Status — and nothing is waiting for it, so it is dropped. (Unicast motion writes
  do wait for theirs, through `XBeeTransport::send_data`.) Changing this would
  alter RF traffic, so it is preserved and pinned by
  `tests/device.rs::send_data_no_wait_does_not_await_a_tx_status`.
- **Unsolicited TX Status and AT responses are dropped silently**, because the C# dictionary
  lookup simply misses.
- **A too-short body yields an error *and* a frame.** `ParseFrame` returns the frame with a null
  typed property, so `FramePayload::None` is reported after the error event.
- **`(DeliveryStatus)byte` keeps undefined values**, so `TxStatusFrame::delivery_status` is a raw
  `u8` with `DeliveryStatus::from_u8` for the typed view.
- **Frame ids run 1..=255 and wrap to 1**, never 0.
- **Frame data length is capped at 256**, rejecting 0 and anything above; the parser resynchronises
  on the next delimiter.
- **Deliberate deviation: a raw `0x7E` mid-frame restarts framing.** C# kept filling the
  truncated frame, swallowing the next good one. The parser now reports
  `ParseError::TruncatedFrame` and treats the delimiter as the next frame's start; an escaped
  `7D 5E` is still a data byte.
- **`ReadAddress64Async` returns 0 rather than failing.** A missing or short `SH`/`SL` leaves
  `address64()` at 0, which is the "check `AP=2`" case; `SL` is not sent when `SH` fails.
  Unlike C#, `XBeeService::initialize` then reads it once more before warning, and
  `XBeeService::local_radio_lost` later notices a radio that has stopped answering altogether.
- **`LongTimeoutCommands` is dead.** `SerialService` declares the set but `GetSessionTimeoutMs`
  never reads it, so `SAVE_FILE` and friends get the same 30 s send budget as any other
  non-`PING` command.

## C# behaviour reproduced on purpose, service layer

- **Max NACK rounds resolves the send immediately.** The 11th NACK round calls
  `CompleteTxSession(msgId, false)`, which sets the awaited result rather than leaving the caller
  on the deadline, so `send_message` returns `false` early. Pinned by
  `tests/service.rs::too_many_nack_rounds_abandons_the_send_without_waiting_for_the_budget`.
- **A hole behind the last fragment is NACKed without waiting for the activity timeout**, and a
  session that then goes quiet is NACKed again on every cleanup tick, up to ten rounds.
- **The send budget is the caller's, capped at `SESSION_TIMEOUT_MS`.** It is 2 s for `PING` and
  30 s for everything else, matching `GetSessionTimeoutMs`. The DONE wait after the last fragment
  is shorter and deviates from C# (`done_timeout_ms`, `docs/link-recovery.md` §3.1).
- **The virtual branch delays 20 ms and reports address 0**, and its status text keeps the
  `" (Virtual)"` suffix `FirmwareStatusProjection` appends.
- **`BuildRequestPacket` covers four commands only.** `PING`, `GET_MOTORS`, `GET_MOTOR_STATE` and
  `GET_FILES`; anything else is `None`, where C# throws `ArgumentException`.

## Known gaps, deferred

- **No live-port smoke test.** Nothing here has run against a radio; `SerialPortLink` is still the
  only untested type in the crate. A COM-port smoke test stays deferred to hardware access —
  `tests/serial_service.rs` covers the same paths against a simulated peer instead.
- **The operating-hours calls are not ported.** `SetOperatingHoursAsync` /
  `GetOperatingHoursAsync` are thin wrappers over `send_binary_query` + `ok_payload` (both public
  here), but they need `OperatingHoursDeviceWriteResult` / `ReadResult` and
  `GetCurrentUtcOffsetMinutes`, which depend on the unported timezone catalog — Phase 8's
  `acc-core` settings work.
- **No `tracing`, no traffic tap.** `IComRawTrafficTap.RecordTxBytes` / `RecordRxBytes` and
  `ISerialTrafficTap` bracket every write and read in C#; `SerialService` has no tap seam yet, so
  the monitor tabs have nothing to subscribe to. The COM Raw monitor tab and the transport log
  surface are separate rows in `migration-status.md`.
- **No polling tasks.** The dashboard's `PingIntervalSeconds` loop and the motor-state poll are
  callers of this crate, not part of it; they are their own `migration-status.md` rows.
