# Animatronics Control Center

This repository is mid-migration from a WinUI 3 / C# desktop app to a Tauri 2 + React + TypeScript
app. Two trees coexist during the transition:

- `legacy-winui/` — the original WinUI 3 app, frozen as a reference. See
  `legacy-winui/README.md`. Do not add features here.
- `app/` — the new Tauri 2 app under active development. See `app/README.md`.
- `docs/` — shared planning and architecture docs, including `docs/migration-plan.md` (phased
  migration plan) and `docs/migration-status.md` (per-feature migration tracking).

## 관련 저장소

이 저장소(**ACC** — Animatronics Control Center, Tauri 데스크톱 앱)의 원격 주소는
https://github.com/minimirror1/acc-desktop 입니다.

통신·모션 파일 전송 검증은 가상 장치 시뮬레이터 **VD**와 함께 합니다. VD는 STM32
`stm32_xbee_com` 장치를 시리얼/XBee로 흉내 냅니다.

- VD (virtual device): https://github.com/minimirror1/acc-virtual-device

Related: ACC is tested against the VD virtual-device simulator.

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
