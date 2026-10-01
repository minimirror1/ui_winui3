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

## Build

```bash
pnpm tauri build
```
