# acc-protocol

Pure, I/O-free port of the WinUI binary protocol layer.

Source of truth (read-only):
`legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/Core/Protocol/*.cs`, plus
`Core/Motors/{MotorStatePatch,MotorStateMerger}.cs`, the raw↔angle half of
`Core/Models/MotorState.cs`, and the device-facing half of
`Core/OperatingHours/OperatingHoursSchedule.cs`.

## Modules

| Module | C# origin |
|---|---|
| `proto` | `BinaryProtocol.cs` — wire enums, size constants, parsed headers, `PongStatus`, `PingTimePayload` |
| `serializer` | `BinarySerializer.cs` — PC → device request encoding |
| `deserializer` | `BinaryDeserializer.cs` — device → PC response decoding |
| `packet_decoder` | `BinaryPacketDecoder.cs` + `BinaryPacketDecodeResult.cs` — serial monitor "Packets" tab |
| `error_text` | `BinaryProtocolErrorText.cs` |
| `firmware` | `FirmwareFileTruncationCheck.cs`, `FirmwareFileRequestValidation.cs`, `FirmwareFileContentFormatting.cs`, `SaveFileResponseProjection.cs` |
| `motors` | `MotorStatePatch.cs`, `MotorStateMerger.cs`, `MotorState.cs` (raw↔angle only) |
| `operating_hours` | `OperatingHoursSchedule.cs` (day windows + FNV-1a checksum) |
| `error` | `ProtocolError`, replacing the C# `ArgumentException` throws and `out string error` pairs |

## .NET behaviour reproduced on purpose

Byte-for-byte firmware compatibility matters more than idiomatic Rust, so these details are
deliberately copied rather than "fixed":

- **`Math.Round` is banker's rounding.** `MOVE` positions and `MOTION_CTRL` seek times go through
  `wire::round_half_even`, not `f64::round`, which would round `0.5` up and move a motor one raw
  step further than the WinUI build.
- **`Encoding.UTF8.GetString` never fails.** Decoded strings use `String::from_utf8_lossy`, so a
  multi-byte character the device cut in half becomes U+FFFD. The *wire* `content_len` is reported
  separately as `GetFileResponse::content_byte_length` — truncation checks must use that, because
  re-encoding the lossy string is *longer* than what arrived and would miss the truncation.
- **`(Enum)byte` casts keep undefined values.** Headers store raw `u8` for `cmd`/`status`, and each
  wire enum exposes `from_u8` (typed) alongside `label` (the C# `ToString()` text: member name, or
  the decimal value when undefined).
- **`bool` interpolates as `True`/`False`** and `TimeSpan` uses the `"c"` format
  (`[d.]hh:mm:ss[.fffffff]`) in the packet decoder's detail block. The monitor's filters match on
  that text.
- **`MotorState`'s `maxRaw` default is `180`**, which reads like a copy of `maxAngle`. A motor added
  by a partial patch inherits it until `GET_MOTORS` overwrites both, so it is preserved.
- **`.NET "0.0"` formatting rounds midpoints away from zero**, unlike Rust's `{:.1}`, so
  `position_display` goes through its own one-decimal formatter.

## Deliberate deviations

- **`PingTimePayload` carries `LocalTimestamp` (explicit Y/M/D h:m:s + offset) instead of
  `DateTimeOffset`.** Those are exactly the wire fields, and resolving an IANA zone into them (DST
  included) is the timezone catalog's job, which `docs/migration-status.md` assigns to `acc-core`
  with `chrono-tz`. This keeps `acc-protocol` free of a calendar dependency.
- **`packet_decoder` joins detail lines with `\n`**, where C# uses `Environment.NewLine` (CRLF on
  its Windows-only host). The block now travels to a web frontend; split on `'\n'` either way.
- **`preview=` slices by `char`, not UTF-16 code unit**, so a preview can never split a character.
  Only differs for astral-plane characters.
- **A schedule with more than seven days returns `ProtocolError::ScheduleTooLong`** where C# throws
  `IndexOutOfRangeException` past the fixed 43-byte payload.
- **`MotorStatePatch.Type` / `MotorState.Type` are `motor_type`** (`type` is a Rust keyword), and
  `MotorStateMerger` works on `Vec<MotorState>` rather than `ObservableCollection`, since change
  notification moves to the frontend.
- **`PongStatus.PowerStatus` is a `PowerStatus` enum** rather than the literal `"ON"`/`"OFF"`
  strings; `as_str()` returns the original text.

## Not in this crate

- Serial / XBee / Fragment protocol → `acc-link`, `acc-xbee`.
- `VirtualDeviceManager` → `acc-core`.
- `PingTimeSettings.cs` (IANA timezone catalog) → `acc-core`.
- `TimeSyncDisplayFormatter.cs` → frontend `lib/time.ts`.
- `FirmwareStatusProjection.cs` → needs the `Device` model; `acc-core`.
- `OperatingHoursSchedule.FromStoreDetail` / `OperatingHoursDay.FromBackend` → parse backend DTOs;
  `acc-backend`.

## Tests

`tests/` mirrors the MSTest class names one-to-one so parity stays auditable:

```
cargo test -p acc-protocol
cargo clippy -p acc-protocol --all-targets -- -D warnings
```
