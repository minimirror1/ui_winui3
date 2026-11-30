# app/ — Animatronics Control Center (Tauri 2)

React + TypeScript frontend, Rust/Tauri 2 backend. Replaces `../legacy-winui/` per
`../docs/migration-plan.md`.

## Layout

- `src/` — React frontend. See `../docs/architecture.md` §1.2.
- `src-tauri/` — Rust backend: the Tauri app crate plus the `crates/acc-*` workspace members
  (pure-logic protocol/link/xbee/backend/core crates, see `../docs/architecture.md` §2.2).

## Development

```bash
pnpm install
pnpm tauri dev
```

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm test
cd src-tauri && cargo clippy --all-targets -- -D warnings && cargo test
```

**Time zones.** `pnpm test` must pass in any box time zone; nothing pins `TZ`. CI runs it on
`ubuntu-latest` (`.github/workflows/app.yml`) and one file on `windows-latest`
(`windows-build.yml`), both UTC by default; dev boxes may be Asia/Seoul or America/Los_Angeles.
When a test fakes the clock, set a fixed instant (`vi.setSystemTime(new Date("…Z"))`) and build
fixtures that the component reads in PC-local time relative to that instant
(`new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 18, 2)`), never as a fixed local
calendar date. Store-zone values (operating hours) go through `Intl` with the store's `timeZone`,
so they are the same everywhere. Check with e.g. `TZ=America/Los_Angeles pnpm test` and `TZ=UTC pnpm test`.

## Known gaps

Tracked in `../docs/migration-status.md`; these are the ones a reader of this directory hits first.

- **Nothing records real serial traffic yet.** `acc-xbee::SerialService` has no tap seam (deferred
  in Phase 6b), so the serial monitor is fed by the `traffic_record` command and the demo generator
  (`traffic_demo_set_enabled`, synthetic frames answered by `acc-core::VirtualDeviceManager`) rather
  than by the wire. Wiring the taps into `SerialService` is the next step for that screen.
- **The detached serial monitor window has no Mica or custom title bar colours.**
  `SerialMonitorWindow.xaml.cs` set `MicaBackdrop` plus twelve `AppWindowTitleBar` colours; the
  `WebviewWindow` the toolbar opens keeps native decorations instead. The window is a plain second
  viewer over the same Rust ring buffer — the two webviews share no Zustand store (R9), so the two
  COM-raw / demo-traffic switches can disagree about state Rust holds once, and closing either
  window turns both off.
- **Packet export drops the detail block.** Serial and COM Raw logs are byte-identical to the WinUI
  format (`>[HH:mm:ss.fff]line`); the packet export writes the row summary, the decoder's one-line
  summary and the raw hex, because the full `key=value` block is fetched per selected row.
- **The monitor status bar has no connection indicator.** The WinUI bar had a hardcoded green
  "연결됨" bound to nothing; real connection state arrives with the connection popover.

## Build

```bash
pnpm tauri build
```
