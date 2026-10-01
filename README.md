# Animatronics Control Center

This repository is mid-migration from a WinUI 3 / C# desktop app to a Tauri 2 + React + TypeScript
app. Two trees coexist during the transition:

- `legacy-winui/` — the original WinUI 3 app, frozen as a reference. See
  `legacy-winui/README.md`. Do not add features here.
- `app/` — the new Tauri 2 app under active development. See `app/README.md`.
- `docs/` — shared planning and architecture docs, including `docs/migration-plan.md` (phased
  migration plan) and `docs/migration-status.md` (per-feature migration tracking).

## Building the legacy app (Windows)

```powershell
dotnet build legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter.sln
dotnet test legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter.Tests
```

## Building the new app

```bash
cd app
pnpm install
pnpm tauri dev    # development
pnpm tauri build  # production bundle
```

See `docs/migration-plan.md` for the migration phases and `docs/architecture.md` for the target
architecture of `app/`.
