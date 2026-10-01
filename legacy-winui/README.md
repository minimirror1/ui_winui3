# legacy-winui/

Reference only. No functional changes. Frozen once the Tauri migration (see `../app/` and
`../docs/migration-plan.md`) completes.

Contains the original WinUI 3 / C# implementation, moved here unchanged from the repo root in
Phase 4 of the migration:

- `AnimatronicsControlCenter/` — the WinUI 3 app and its MSTest test project
  (`AnimatronicsControlCenter.sln`).
- `Verification/` — standalone verification assets.

No `.cs` or `.xaml` file content was modified during the move; only paths changed. Build and test
exactly as before:

```powershell
dotnet build AnimatronicsControlCenter/AnimatronicsControlCenter.sln
dotnet test AnimatronicsControlCenter/AnimatronicsControlCenter.Tests
```

Do not add new features here. New development happens in `../app/`.
