# ACC IA 리뉴얼 실행 계획 — C(최소 재배치) → A(3-모드 셸)

- 근거 문서: [`diagnosis-2026-10-10.md`](diagnosis-2026-10-10.md) (HEAD `dcab579`, 브랜치 `feature/ux-ia-renewal`, 앱 v1.1.18)
- 결정(HoSick, 2026-10-10): **C 먼저, 그다음 A.** C 는 A 의 부분집합이어야 하고, A 가 C 의 결과물을 버리면 안 된다.
- 성격: 실행 계획. 앱 코드는 이 문서에서 바꾸지 않았다. 각 (하위)단계는 별도 에이전트 런이 그대로 구현할 수 있게 파일·라벨·수용 기준·테스트 영향·위험을 적었다.
- 기준선 (2026-10-10 확인): `pnpm test` **811 passed / 106 files** (이 세션에서 직접 실행). `cargo test` **150** (사용자 제공 기준선, 이 세션에서는 실행하지 않음).

---

## 요약 (한국어)

### 무엇을 어떤 순서로

| 단계 | 한 줄 | 라우트 변경 | Rust 변경 | 커밋 |
|---|---|---|---|---|
| **C1** 운영 화면 | 카드 전체 클릭 + "상세 ›", 누락 카드도 링크, 대시보드 저장 목록 버튼 → ⋯ 메뉴, 병합 요약 줄은 누락 > 0 일 때만, 출처 배지 제거, 시계 배지 축약, 상세 탭 이름(모션 파일 / 장치 파일 (고급)) + **점검** 탭(모터 그리드 이동), 사이드바 그룹 헤더(운영/설정/진단) + `/settings` `end` + 글자 크기 통일 | 없음 | 없음 | 1 |
| **C2** 설정·진단 정리 | 매장·서버 설정 영문 라벨 번역(등록 마법사 포함), 운영시간 영문 오류를 코드 → i18n 으로, 설정 페이지 **고급** 접기(설정파일 열기·가상 트래픽·페이로드 미리보기), 서버 모니터 "데모 트래픽 추가"도 고급 접기, 연결 테스트는 매장·서버 설정 한 곳만 | 없음 | **최소** (`ops.rs` 에 `code` 필드 1개) | 1 |
| **A1** 라우트/셸 | 사이드바 = 현황 · 설정 · 진단 3개, `/setup/:section`, `/diagnostics/:section`, 옛 경로 리다이렉트(상태 보존), 기존 페이지를 탭 아래에 그대로 마운트 | 신설 + 리다이렉트 | 없음 | 1 |
| **A2** 설정 통합 | `/setup` 탭 = 연결 · 매장/서버 · 운영시간 · 앱. 통신 설정 섹션 해체(스캔 범위 → 연결, 국가/시간대 → 앱, 타임아웃/핑 → 고급), 저장 목록 편집 진입점 | 섹션 1개 추가 | 없음 | 1 |
| **A3** 진단 통합 | `/diagnostics` 탭 = 연결 상태 · 시리얼 모니터 · 서버 트래픽, 페이지 하단 **고급** 접기(타임아웃/핑/페이로드/가상·데모 트래픽/설정파일). 연결 테스트는 **연결 상태에만** | 섹션 1개 추가 | 없음 | 1 |
| **A4** 타이틀바 칩 | 서버 칩 + 시계 칩(둘 다 진단 › 연결 상태로), 사이드바 점 블록·플러그 버튼 제거, 전체 정지 항상 표시, 포트 칩은 `ConnectionPanel` 그대로 | 없음 | 없음 | 1 |
| **A5** 장치 상세 탭 | 재생 · 전원 · 파일 관리(모션 파일 + "장치 파일 (고급)" 접기) · 점검(모터 + 주소/펌웨어/프로토콜) | 없음 | 없음 | 1 |
| **A6** 현황 개요 | 요약 줄(재생 n · 정지 n · 응답 없음 n · 전원 OFF n …), 페이지 제목 "현황". **재생 중 파일 이름은 데이터가 없어 표시 불가** — 길이만 유지, 최소 소스 제안 | 없음 | 없음 | 1 |

### C 가 A 로 어떻게 이어지는가 (버려지는 것 없음)

- 카드 클릭/상세 힌트, ⋯ 메뉴, 요약 줄 게이팅, 배지 제거, 시계 축약 → A4·A6 가 그대로 쓴다.
- 탭 이름 "모션 파일" / "장치 파일 (고급)" → A5 에서 각각 **파일 관리 탭 안의 섹션 제목**과 **접기 라벨**이 된다. 점검 탭 → A5 가 주소/펌웨어를 더한다.
- 사이드바 그룹 헤더 운영/설정/진단 의 i18n 키(`Nav_Operate`, `Nav_Setup`, `Nav_Diagnostics`) → A1 의 설정/진단 **항목 라벨**이 된다. A1 이 걷어내는 것은 2단 목록 마크업뿐이고(의도된 축소), `Nav_Operate`("운영") 한 줄만 쓰임이 사라진다(현황 항목은 `Nav_Dashboard` 를 쓴다).
- 번역·오류 코드·고급 접기(`Disclosure` 컴포넌트, `AdvancedSection`) → A2 가 고급 섹션에 타임아웃/핑을 더하고, A3 가 섹션째로 진단 페이지로 옮긴다. 연결 테스트 한 곳 원칙 → A3 에서 위치만 매장·서버 → 연결 상태로 옮긴다.

### 변하지 않는 것 (하드 제약, §0.1 에 영어로 재기술)

`legacy-winui/`, `/workspace/vd/.ref` 무접촉 · 파일 저장 차단/릴레이 잠금 안전 테스트 약화 금지 · `PowerTab`/`SlideToUnlock` 포인터 전용 유지 · 전체 정지 항상 표시 · P6 키보드/a11y 유지 · Windows 동작 불변 · ts-rs DTO 포맷 노이즈 되돌리기 · 검증은 `pnpm typecheck` / `pnpm lint`(0 errors) / `pnpm test`(≥ 811) / Rust 수정 시 `cargo test`(150).

### 결정 사항 (이 문서가 고른 것)

1. **설정/진단 섹션은 경로 세그먼트** (`/setup/server`, `/diagnostics/status`), 쿼리스트링 아님. `NavLink` 접두 매칭으로 하이라이트가 하나만 켜지고, 해시 라우터 딥링크가 `#/setup/server` 로 단순하며, 이미 `/serial-monitor/window` 가 같은 방식이다.
2. **카드 클릭은 `<article onClick>` 위임 + 기존 이름/상태 `<Link>` 유지.** 루트에는 `role`/`tabIndex` 를 붙이지 않아 P2 테스트("no nested button roles")가 그대로 통과한다. Enter = 링크(첫 탭 정지), Space = `useSpacePlayPause` 그대로.
3. **운영시간 오류는 Rust 가 안정 코드(`code: "store_not_selected"`)를 보내고 프런트가 i18n 키로 바꾼다.** 문자열 매칭 대안은 §C2-2 에 1줄로 남긴다.
4. **접기는 `<details>` 대신 `button[aria-expanded]` + 조건부 렌더** (`components/ui/disclosure.tsx`). jsdom 의 `<details>` 토글 동작에 의존하지 않고, 접힌 동안 자식이 마운트되지 않는다(장치 파일 탭에 중요).
5. **⋯ 메뉴는 작은 `components/ui/menu.tsx`** (`role="menu"`, 화살표/Home/End/Escape, 바깥 클릭 닫힘). Escape 에서 `preventDefault()` 를 호출해 `StopAllButton` 의 전역 Esc 리스너가 전체 정지 다이얼로그를 열지 않게 한다 — 이 상호작용이 메뉴를 직접 짜는 유일한 이유다.
6. **시계 배지는 보이는 글자를 시각만으로 줄이되, 상태 문구는 `sr-only` + `title` 로 남긴다.** P6 테스트 "status as visible text beside the dot" 는 `getByText` 가 `sr-only` 도 찾으므로 통과하고, 스크린리더 경로도 유지된다. 눈에 보이는 상태는 점 색 + 툴팁뿐이 된다(위험 §C1-5).

---

## 0. Ground rules (English from here)

### 0.1 Hard constraints (apply to every stage)

1. Do not touch `legacy-winui/` or `/workspace/vd/.ref`.
2. Do not weaken the file-save or relay-unlock safety tests. These must pass **unmodified** at every stage: `components/SlideToUnlock.test.tsx` (14), `routes/device-detail/PowerTab/PowerTab.test.tsx` (17), `stores/deviceDetailStore.power.test.ts`, `stores/deviceDetailStore.files.test.ts` (22), `routes/device-detail/FilesTab/FilesTab.test.tsx` (10, incl. "저장 차단됨").
3. `PowerTab` and `SlideToUnlock` remain pointer-only. No keyboard shortcut, no click shortcut, no `tabIndex` on the thumb. `canSetPower` keeps requiring `isRelayUnlocked`.
4. 전체 정지 (`shell/StopAllButton.tsx`) is always rendered in the title bar and never behind a condition, a menu, or a disclosure. Its Escape listener semantics (`defaultPrevented` check, `[role="dialog"]` check) are unchanged.
5. Keep P6 keyboard/a11y: `Dialog` Escape/focus trap, Space play/pause (`useSpacePlayPause`), Esc stop-all, slider key commits, status as text not colour only. Every new popup (menu, disclosure) must be reachable by Tab and closable by Escape.
6. Windows behaviour unchanged: no edits to `tauri.conf.json`, capabilities, window decorations, `getCurrentWindow()` calls, or the detached `/serial-monitor/window` route (outside `AppShell`).
7. ts-rs noise: running `cargo test` rewrites `app/src/ipc/Backend*UpdateRequestDto.ts` and `app/src/ipc/OperatingHours*Dto.ts`. Revert those with `git checkout --` before committing. The only intentional edit to a generated/mirrored file in this whole plan is `OperatingHoursLoadResultDto.ts` in C2 (hand-written mirror, see §C2-2 for the ordering that keeps the edit).
8. Never run `cargo fmt` (neither repo is rustfmt-clean). Never run `pnpm tauri dev`. Never kill processes.
9. Tests: existing test files that assert old labels/routes are **updated**, not deleted. A test file is only removed together with the component it tests (A4 `RailIndicators.test.tsx`), and every assertion in it is re-homed (listed in §A4).
10. i18n: every new key goes into both `ko.json` and `en.json` (`i18n.test.tsx` "keeps ko.json and en.json key sets identical"). Do not rename existing keys unless the stage says so; prefer changing values.

### 0.2 Verification recipe (run at the end of every (sub-)stage, in `app/`)

```
pnpm typecheck
pnpm lint            # 0 errors
pnpm test            # all green; count must be >= the previous stage's count (baseline 811)
# only when Rust changed (C2):
(cd src-tauri && CARGO_TARGET_DIR=/tmp/cargo-acc-scan cargo test)      # baseline 150
git checkout -- src/ipc/Backend*UpdateRequestDto.ts src/ipc/OperatingHours*Dto.ts   # ts-rs noise
git status --short   # only the files the stage lists
```

Record the new test count in the commit message body. One commit per sub-stage on `feature/ux-ia-renewal`; local only, never push. Suggested subjects: `feat(ux): C1 …`, `feat(ux): C2 …`, `feat(ia): A1 …` … `feat(ia): A6 …`.

### 0.3 Shared building blocks introduced by C (and reused by A)

| Block | File | Introduced | Reused by |
|---|---|---|---|
| `Disclosure` (collapsed section) | `app/src/components/ui/disclosure.tsx` + `.test.tsx` | C2 | A3 (고급), A5 (장치 파일 (고급)) |
| `Menu` (⋯ popup) | `app/src/components/ui/menu.tsx` + `.test.tsx` | C1 | A6 (dashboard header unchanged) |
| `AdvancedSection` | `app/src/routes/settings/AdvancedSection.tsx` + `.test.tsx` | C2 | A2 (adds timeout/ping), A3 (moved under `routes/diagnostics/`) |
| i18n `Nav_Setup` / `Nav_Diagnostics` | `ko.json` / `en.json` | C1 (group headers) | A1 (sidebar entries) |

---

## 1. Stage C — quick wins (two implementation runs)

Both runs: frontend only except C2-2 (one Rust field). No route changes. Sidebar still has seven destinations; the title bar still has the clock + 전체 정지; the rail dots block stays (A4 removes it).

### C1 — 운영 화면 (dashboard, device detail, sidebar, clock)

#### C1-1 Whole `DeviceCard` clickable + visible "상세 ›"

Files: `app/src/routes/dashboard/DeviceCard.tsx`, `app/src/routes/dashboard/DeviceCard.test.tsx`, `app/src/i18n/ko.json`, `app/src/i18n/en.json`.

Implementation (pattern chosen to keep the P2 test green):
- Keep the root `<article data-device-card={id}>` with **no** `role`, **no** `tabIndex`. Add `onClick={handleCardClick}` and classes `group cursor-pointer`.
- `handleCardClick(event)`: return early if `(event.target as Element).closest("a, button, input, select, textarea, [role='button']")` is non-null, or if `window.getSelection()?.toString()` is non-empty (text selection drag); otherwise call `navigate` (from `useNavigate`) with `/devices/<id>`.
- Keep the existing name/status `<Link to={/devices/:id}>` (lines 125-130) as the keyboard entry (first Tab stop in the card; Enter opens detail). Add `title={t("DeviceCard_OpenDetail")}` to it. Hover: `group-hover:underline` on the name.
- Visible hint: in the bottom row (line ~172), before the power badge, `<span aria-hidden="true" className="ml-auto text-[11px] text-[hsl(var(--muted-foreground))] group-hover:text-[hsl(var(--foreground))]">{t("DeviceCard_DetailHint")}</span>`. The power badge keeps `shrink-0`. (Hint is `aria-hidden` because the Link already is the accessible navigation control; a second named control would be a duplicate.)
- 재생/일시정지/정지 buttons (lines 173-192): unchanged. Their clicks are stopped by the `closest("button")` guard, not by `stopPropagation` (so React's synthetic bubbling order is irrelevant).
- Space: unchanged (`useSpacePlayPause` finds `closest("[data-device-card]")` from the focused Link/button).
- Update the doc comment at lines 34-41 ("The only navigation control is the name/status `<Link>`") to describe the delegation.

Labels: `DeviceCard_DetailHint` = "상세 ›" / "Details ›"; `DeviceCard_OpenDetail` = "장치 상세 열기" / "Open device detail".

Acceptance:
- Clicking anywhere on the card body (name, status, progress bar, empty area, the hint) navigates to `/devices/:id`.
- Clicking 재생/일시정지/정지 performs the action and does **not** navigate.
- Tab order inside the card is Link → 재생 → 정지; Enter on the Link navigates; Space anywhere in the card still play/pauses that card.
- `getAllByRole("button")` never includes the `<article>`; the article has no `role`/`tabindex`.

Test impact (`DeviceCard.test.tsx` — UPDATE):
- "the name/status block is the only navigation control, linking to the device detail route" → rename to "the name/status link is the keyboard entry to the device detail route" (same `href` assertion).
- "the card root is a plain <article …> with no role or tabindex …" → keep verbatim (must stay green).
- Add: "clicking the card body navigates to /devices/:id" (mock `useNavigate` like `shell/RailIndicators.test.tsx` does; `fireEvent.click(article)` → `navigateMock` called with `/devices/3`).
- Add: "clicking 재생 does not navigate" (`navigateMock` not called, `playMotion` called).
- Add: "renders the 상세 › hint".

Risks: a click that starts a text selection would navigate — mitigated by the selection guard. No `jsx-a11y` lint rule is configured, so `onClick` on `<article>` lints clean.

#### C1-2 `MissingDeviceCard` link (cheap, do it)

Files: `app/src/routes/dashboard/MissingDeviceCard.tsx`, `MissingDeviceCard.test.tsx`.

- Same pattern: `<Link to={/devices/${saved.id}}>` around the name/status block, the same `onClick` delegation on the root, the same "상세 ›" hint. Keep **no** `data-device-card` (Space must ignore placeholders; the test "has no data-device-card attribute so Space play/pause ignores it" stays).
- Remove the `저장 목록` source badge (see C1-4).
- The detail page for a missing id shows the load error alert + "응답 없음" header; prev/next are disabled because the id is not in `deviceStore.order`. That is acceptable for C; A5 does not change it.

Test impact (`MissingDeviceCard.test.tsx` — UPDATE): wrap renders in `MemoryRouter` (the component now uses `Link`/`useNavigate`); "renders the saved name, padded id, 저장 목록 badge and the note" → drop the badge assertion, add `getByRole("link")` href `/devices/7`.

#### C1-3 Dashboard header: saved-list actions into a ⋯ menu

Files: `app/src/components/ui/menu.tsx` (new), `app/src/components/ui/menu.test.tsx` (new), `app/src/routes/dashboard/DashboardPage.tsx`, `DashboardPage.test.tsx`, i18n.

`Menu` component (minimal, no Radix):
- Props: `{ label: string; items: { label: string; onSelect: () => void; disabled?: boolean }[] }`.
- Trigger: `<Button variant="outline" size="sm" aria-haspopup="menu" aria-expanded={open} aria-label={label}>` with lucide `MoreHorizontal` (`aria-hidden`).
- Popup: `<div role="menu" aria-label={label}>` of `<button type="button" role="menuitem" tabIndex={-1}>`; absolutely positioned under the trigger (`absolute right-0 top-full mt-1 z-50`, same look as `ConnectionPanel`'s dropdown).
- Keyboard: on open, focus the first enabled item; ArrowDown/ArrowUp wrap; Home/End; Enter/Space activate (native button click) then close; Tab closes without trapping; **Escape closes, refocuses the trigger and calls `event.preventDefault()`** so `StopAllButton`'s document listener (which checks `event.defaultPrevented`) does not open the stop-all dialog. React handlers run at the root container before document listeners, so this ordering holds.
- Pointer: `mousedown` outside closes (copy the pattern from `shell/ConnectionPanel.tsx:92-101`).

Dashboard header (lines 100-118) becomes: `<h1>` · `[장치 검색]` (primary, unchanged) · `<Menu label={t("Dashboard_MoreActions")} items=[검색 결과를 저장 목록으로 저장 (disabled: order.length === 0 || isScanning), 저장 목록 편집]>`. The `loadError` notice's own 저장 목록 편집 button (line 127) stays.

Labels: `Dashboard_MoreActions` = "목록 관리" / "List actions" (menu trigger aria-label). Item labels reuse `SavedDevices_SaveFromScan`, `SavedDevices_Edit`.

Acceptance: both actions still work; header shows exactly two visible controls; keyboard path Tab → ⋯ → Enter → ArrowDown → Enter opens the editor; Escape inside the menu never opens 전체 정지 확인.

Test impact:
- `menu.test.tsx` (new): opens on click; first item focused; ArrowDown moves focus; Escape closes, refocuses trigger, and `fireEvent.keyDown` returns `false` (defaultPrevented); outside mousedown closes; disabled item is skipped.
- `DashboardPage.test.tsx` (UPDATE): "shows the loadError notice with an edit button …" keeps passing (`getAllByRole("button", { name: "저장 목록 편집" })` still ≥ 1 from the notice). Add "⋯ menu opens the saved list editor" and "⋯ menu's save-from-scan is disabled with no devices".

#### C1-4 Merge summary only when missing > 0; drop source badges

Files: `DashboardPage.tsx` (line 131), `DeviceCard.tsx` (lines 132-139 + `source` prop + `DeviceSource` import), `MissingDeviceCard.tsx`, `DeviceCard.test.tsx`, `MissingDeviceCard.test.tsx`, `DashboardPage.test.tsx`, i18n.

- `{hasSavedList && summary.missingIds.length > 0 && <DeviceSourceSummary summary={summary} />}`.
- Remove the `source` prop from `DeviceCard` entirely (orphan after the badge goes) and the `source={…}` at `DashboardPage.tsx:167`. Keep `lib/deviceMerge.ts` untouched (the merge still needs `DeviceSource`).
- Remove the `저장 목록` badge from `MissingDeviceCard`.
- i18n: `DeviceCard_Source_Both`, `DeviceCard_Source_Scan`, `DeviceCard_Source_Saved` become unused — remove from both json files (orphans of this change).

Acceptance: with a saved list fully matched by the scan, no summary line and no badges; with one missing device, the summary line and the banner both show.

Test impact: `DeviceCard.test.tsx` the three badge cases ("renders no source badge when source is omitted", "renders the 저장+검색 badge …", "renders the 검색 badge …") → replace with one case "never renders a source badge" (`queryByTestId("device-source-badge")` null). `DashboardPage.test.tsx` "renders a missing-device placeholder card and the source summary …" stays green (missing = 1); add "hides the source summary when every saved device was found".

#### C1-5 Shorter clock badge

Files: `app/src/shell/TimeSyncBadge.tsx`, `TimeSyncBadge.test.tsx`, `app/src/lib/time.ts` (+ its test if one exists for the new helper), i18n.

- Add `formatBadgeClock(timeZoneId, utcNow): string` to `lib/time.ts` returning only `HH:mm:ss` in the zone (reuse `localDateTimeParts(...).time`).
- Badge renders: dot (`aria-hidden`, colour as today) · `<span className="sr-only">{statusLabel}</span>` · visible `formatBadgeClock(...)`.
- `title` = `${statusLabel} · ${formatBadgeTime(...)}` (the old full text: zone, time, offset, DST marker) — this is where "KR Korea … (UTC+09:00)" survives.
- Still a `<span>` in C (A4 turns it into a button that navigates to 진단 › 연결 상태).

Acceptance: title-bar width drops; `getByText("PC 시계 사용 중")` still resolves (sr-only); hovering shows the full line.

Test impact (`TimeSyncBadge.test.tsx` — UPDATE): `getByTitle("PC 시계 사용 중")` → `getByTitle(/PC 시계 사용 중/)`; `toHaveTextContent("KR Korea")` / `("UTC+09:00")` → assert on the `title` attribute instead; `toHaveTextContent("15:30:45")` stays; the P6 case "shows the synced/PC-clock status as visible text beside the dot …" stays green as written (document in the test comment that the text is now `sr-only`).

Risk: for sighted users the sync state is colour + tooltip only until A3's 연결 상태 page shows it as text. Accepted by the user's decision; note it in the commit body.

#### C1-6 Device detail: tab renames + 점검 tab

Files: `app/src/routes/device-detail/DeviceDetailPage.tsx`, `DeviceDetailPage.test.tsx`, i18n.

- `TABS = ["overview", "power", "motion", "files", "inspect"] as const` (order = 재생 · 전원 · 모션 파일 · 장치 파일 (고급) · 점검 — the same order A5 keeps after merging the two file tabs).
- `TAB_LABEL_KEY.inspect = "DeviceDetail_Tab_Inspect"`.
- `useMotorPolling(tab === "inspect" ? deviceId : null)` (line 54) and update the comment.
- 재생 tab body: `<FileInfoCard device={device} />` (single column, `max-w-md`) + `<MotionControlCard …/>`. 점검 tab body: `<MotorGrid deviceId={deviceId} />`.
- Update the component doc comment (lines 26-30).
- Values: `DeviceDetail_Tab_Motion` "모션" → **"모션 파일"** / "Motion" → "Motion files"; `DeviceDetail_Tab_Files` "파일" → **"장치 파일 (고급)"** / "Files" → "Device files (advanced)"; new `DeviceDetail_Tab_Inspect` = **"점검"** / "Inspect".
- Leave the dead keys `DeviceDetail_Tab_Terminal` / `DeviceDetail_Tab_Logs` alone (pre-existing; mention, don't delete).

Acceptance: 재생 opens by default with 모션 제어 + 파일 정보 and no 모터 card; 점검 shows 모터 and is the only tab where motor polling runs; the other tabs are unchanged.

Test impact (`DeviceDetailPage.test.tsx` — UPDATE): "opens on the Overview tab with the motion control, file info, and motor cards" → drop the `getByText("모터")` assertion, rename; "switches to the Files tab …" → `getByRole("tab", { name: "장치 파일 (고급)" })`; add "점검 tab shows the motor grid" (`click tab 점검` → `getByText("모터")`, and `queryByText("모션 제어")` null). `MotorGrid.test.tsx`, `MotionTab.test.tsx`, `useMotorPolling.test.ts` are component/hook-level and unchanged.

#### C1-7 Sidebar group headers, `end`, one label size

Files: `app/src/shell/AppShell.tsx`, `app/src/App.test.tsx`, i18n.

- Structure (replace lines 48-133):
  ```
  <nav class="flex w-48 shrink-0 flex-col justify-between border-r … py-2">
    <ul class="space-y-3 px-2">
      <li> <span id="nav-group-operate" class=GROUP>{t("Nav_Operate")}</span>
           <ul aria-labelledby="nav-group-operate"> /dashboard 대시보드 </ul> </li>
      <li> <span id="nav-group-setup" …>{t("Nav_Setup")}</span>
           <ul …> /settings (end) 설정 · /settings/backend 매장·서버 설정 · /operating-hours 운영시간 동기화 </ul> </li>
      <li> <span id="nav-group-diagnostics" …>{t("Nav_Diagnostics")}</span>
           <ul …> /serial-monitor 시리얼 모니터 · /server-monitor 서버 모니터 </ul> </li>
    </ul>
    <div> plug button + <RailIndicators/> (unchanged until A4) </div>
  </nav>
  ```
  `GROUP` = `block px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-[hsl(var(--muted-foreground))]`.
- Every link uses `navLinkClass` (`text-sm`, no opacity). Delete `railIconLinkClass` (orphan). Drop the `title`/`aria-label` props that duplicated the visible text, and the `defaultValue` fallbacks (keys exist in both languages).
- `<NavLink to="/settings" end>`.
- Values: `Nav_Operate` = "운영" / "Operate"; `Nav_Setup` = "설정" / "Setup"; `Nav_Diagnostics` = "진단" / "Diagnostics"; `BackendSettings_Title.Text` "백엔드 설정" → **"매장·서버 설정"** / "Backend settings" → "Store & server settings" (this key is also the page `<h1>` — intended).
- Also replace "백엔드 설정" inside hint strings so the product refers to one name: `BackendTest_Hint_StoreNotFound`, `_PcNotFound`, `_MappingObjectsMissing`, `_NoMappings` ("백엔드 설정" → "매장·서버 설정"). Check `connectionTestFormat.test.ts` with grep; today it asserts none of these four.

Acceptance: at `/settings/backend` only 매장·서버 설정 carries `aria-current="page"`; all seven links share one font size; headers are not focusable.

Test impact: `App.test.tsx` (UPDATE/ADD): keep the two existing cases; add "shows the three nav groups" (`getByText("운영")`, `getByText("진단")`, and 설정 appears as both a header and a link: `getByRole("link", { name: "설정" })` + `getAllByText("설정").length >= 2`); add "highlights only 매장·서버 설정 at /settings/backend" (click the link, assert `aria-current` on it and not on 설정). `routes/backend-settings/index.test.tsx` (UPDATE): `getByText("백엔드 설정")` → `"매장·서버 설정"`.

Risk: the "설정 › 설정" visual (group header + link with the same word) lasts only until A1 turns the header into the entry. Accepted to avoid a throw-away rename of `Nav_Settings`.

---

### C2 — 설정·진단 정리 (translations, error codes, 고급 fold, one connection test)

#### C2-1 Translate the English labels in `ko.json`

Files: `app/src/i18n/ko.json` (lines 283-308 block + `BackendRegistration_*` 311-340 + the four `BackendTest_Code_*` values that quote English field names), tests listed below. `en.json` values stay.

| key | ko (new) |
|---|---|
| `BackendSettings_CountryCode_Header.Header` | 국가 코드 |
| `BackendSettings_Store_Header.Header` | 매장 |
| `BackendSettings_Pc_Header.Header` | PC |
| `BackendSettings_SyncEnabled_Header.Header` | 서버 동기화 |
| `BackendSettings_BaseUrl_Header.Header` | 서버 주소 (Base URL) |
| `BackendSettings_BearerToken_Header.Header` | Bearer 토큰 |
| `BackendSettings_ApiKey_Header.Header` | API 키 (X-API-Key) |
| `BackendSettings_SyncInterval_Header.Header` | 동기화 주기 (초) |
| `BackendSettings_PcName_Header.Header` | PC 이름 |
| `BackendSettings_SoftwareVersion_Header.Header` | 소프트웨어 버전 |
| `BackendSettings_StoreId_Header.Header` | 매장 ID |
| `BackendSettings_StoreName_Header.Header` | 매장 이름 |
| `BackendSettings_StoreCountryCode_Header.Header` | 매장 국가 코드 |
| `BackendSettings_PcId_Header.Header` | PC ID |
| `BackendRegistration_CountryCodeHint` | 등록하려면 먼저 국가 코드를 선택하세요. |
| `BackendRegistration_Step1Title` / `Step2Title` / `Step3Title` | 단계 1/3 — 매장 / 단계 2/3 — PC / 단계 3/3 — 오브제 |
| `BackendRegistration_StoreName_Header` … | 매장 이름 · 주소 · 위도 · 경도 · 시간대 · 오픈 · 마감 · 오브제 · 오브제 이름 · 시작 시각 · 종료 시각 · 운영 상태 · 보드 ID · 보드 유형 · 펌웨어 버전 |
| `BackendTest_Code_StoreNotConfigured` | 매장 ID가 설정되어 있지 않습니다 |
| `BackendTest_Code_SyncDisabled` | 서버 동기화가 꺼져 있습니다 |
| `BackendTest_Hint_SyncDisabled` | 동기화를 사용하려면 서버 동기화를 켜고 저장하세요 |
| `BackendTest_Hint_NoApiKey` | 서버 접속 정보 수정 → API 키에서 키를 설정하세요 |
| `BackendTest_Hint_StoreNotConfigured` | 서버 선택에서 매장을 고르고 '서버 값 적용' 후 저장하세요 |
| `OperatingHours_Server_StoreId` | 매장 ID |

Leave as-is: `BackendSettings_Pc_Header.Header` "PC", `…PcId` "PC ID" (already Korean-neutral), the Rust-generated comparison messages (`"PcId: PC ID: 서버 값 …"` comes from `backend_compare`, not i18n).

Test impact (all UPDATE to the new Korean strings): `routes/backend-settings/ServerPanel.test.tsx` ("Country Code", "Store", "등록하려면 먼저 Country Code를 선택하세요."), `LocalPanel.test.tsx` ("PC Name", "Software Version", "Store ID"), `ConnectionSection.test.tsx` ("X-API-Key" label queries), `RegistrationWizard/index.test.tsx` ("Country Code", "Store Name", "Address", "Latitude", "Longitude", "Timezone", "PC Name", "Software Version", "Board ID", "Board Type", "Firmware Version", "Object Name", "Start Time", "End Time", "단계 1/3 — Store", "단계 2/3 — PC"), `ConnectionTestSection.test.tsx` / `connectionTestFormat.test.ts` (grep for "Sync Enabled", "Store ID" in expected log lines; update if hit). Run `grep -rn "Country Code\|Store Name\|Sync Enabled\|Software Version\|PC Name" app/src --include=*.test.tsx` after editing — it must return nothing.

#### C2-2 Operating-hours English errors → stable code → i18n

Recommended (minimal Rust, one field):

Rust — `app/src-tauri/src/commands/ops.rs`:
- `OperatingHoursLoadResultDto` (line 136): add `pub code: Option<String>` with a doc comment "stable, UI-facing reason for `success == false`; `None` when `message` is already the server's/transport's own text". ts-rs will emit `code: string | null`.
- Add `fn failure_with_code(code: &str, message: String) -> OperatingHoursLoadResultDto` next to `failure_result` (line 393); `failure_result` sets `code: None`; the two struct literals at ~370 and ~383 get `code: None`.
- Call sites: line 277-279 (`ops_push_to_server`) and line 331 (`load_from_server_or_cache`) → `failure_with_code("store_not_selected", "Backend store id is not selected.".to_owned())`. Keep the English `message` (it still goes to logs/toasts and `background.rs:138` only reads `success`).
- Leave "Backend response body is empty." / "…does not contain operate_times." as `code: None` — they are genuine server-shape errors with no operator action.
- `#[cfg(test)]` block (line 791+): if any test builds the DTO literally, add `code: None`. `cargo test` must stay at 150 passing.

Frontend:
- `app/src/ipc/OperatingHoursLoadResultDto.ts` (hand-written mirror): add `code: string | null;`.
- `app/src/stores/operatingHoursStore.ts`: add `serverStatusCode: string | null` (initial `null`, reset in `reset`); set `serverStatusCode: result.code ?? null` wherever `serverStatusMessage: result.message` is set (lines ~223, 229, 245, 252); `null` in the `catch` branches.
- `app/src/routes/operating-hours/opsErrorKey.ts` (new, 6 lines): `export function opsErrorKey(code: string | null): string | null` → `"store_not_selected" ⇒ "OperatingHours_Error_StoreNotSelected"`, else `null`.
- `ServerPane.tsx` line 85-87: `{loadStatus === "error" && <p …>{key ? t(key) : serverStatusMessage}</p>}`.
- i18n: `OperatingHours_Error_StoreNotSelected` = "매장 ID가 선택되지 않았습니다. 매장·서버 설정에서 매장을 선택하고 저장하세요." / "No store is selected. Pick a store in Store & server settings and save."

Order of operations (ts-rs): edit Rust → `cargo test` (this rewrites `OperatingHours*Dto.ts`) → `git checkout -- src/ipc/Backend*UpdateRequestDto.ts src/ipc/OperatingHours*Dto.ts` → **then** hand-edit `OperatingHoursLoadResultDto.ts` → `pnpm typecheck/test` → commit. If the agent runs `cargo test` again later, repeat the checkout and re-apply the one-line edit.

Fallback if Rust may not be touched in that run: a string→key map keyed on the exact literal `"Backend store id is not selected."` in `opsErrorKey.ts`. Mark it `// TODO(C2-2): replace with result.code` and keep the same i18n key so the swap is a one-liner.

Test impact: `stores/operatingHoursStore.test.ts` (UPDATE: fixtures gain `code` — `"store_not_selected"` at line ~143 — and assert `serverStatusCode`), `routes/operating-hours/ServerPane.test.tsx` (UPDATE "shows the failure message when there was no cache to fall back to": set `serverStatusCode: "store_not_selected"` → expect the Korean text; ADD "shows the raw message for an unknown/null code"), `ipc/operatingHours.toast.test.ts` (fixtures: add `code: null` if typecheck asks). New `opsErrorKey.test.ts` (2 cases).

Not in scope here (A2 may revisit): the `SERVER · UI` / `DEVICE` chips, the ops page's own device-ID range.

#### C2-3 "고급" disclosure on the settings page

Files: `app/src/components/ui/disclosure.tsx` (+ test, new), `app/src/routes/settings/AdvancedSection.tsx` (+ test, new), `app/src/routes/settings/index.tsx`, `CommunicationSection.tsx`, `AppSection.tsx`, their tests, i18n.

`Disclosure` (`{ summary: string; children; defaultOpen?: boolean; className? }`): `<section>` with `<button type="button" aria-expanded={open} aria-controls={id}>` (lucide `ChevronRight`, rotated when open, `aria-hidden`) and `{open && <div id={id}>{children}</div>}`. Children are **not mounted while closed**. Enter/Space work natively; no Escape handling (it is not a popup). Test: closed by default, click toggles `aria-expanded` and mounts/unmounts children.

`AdvancedSection` (last section of `settings/index.tsx`, inside `<Disclosure summary={t("Settings_Advanced_Header")}>`), in this order:
1. Caption `Settings_Advanced_Desc`.
2. 설정 파일 — the two buttons moved verbatim from `settings/index.tsx:22-45` (handlers and `settingsOpenFolder/File` imports move with them; the page header keeps only the `<h1>`).
3. 가상 트래픽 — the `Field` + `Switch` moved verbatim from `AppSection.tsx:123-129` (with `useSerialMonitorStore` reads). `AppSection` keeps theme, language, and the 시리얼 모니터 › 열기 shortcut (A2 removes that shortcut).
4. 페이로드 미리보기 — moved from `CommunicationSection.tsx:243-249`. Because the preview state (`preview`, the `pingPayloadPreview` effect at lines 76-82) is local to `CommunicationSection`, the advanced section fetches on its own: on mount (= when the fold opens) `getAppSettings()` → `pingPayloadPreview(pingCountryCode, pingTimeZoneId)`. Behaviour change (document in the commit): the preview is no longer live while editing the country code; it refreshes each time 고급 is opened. `CommunicationSection` drops the `preview` state, the effect and the `pingPayloadPreview` import (orphans).

Labels: `Settings_Advanced_Header` = "고급" / "Advanced"; `Settings_Advanced_Desc` = "개발·지원용 항목입니다. 평소에는 열 필요가 없습니다." / "Developer and support items. You normally do not need these."; `Settings_Advanced_SettingsFile` = "설정 파일" / "Settings file".

Acceptance: settings page = 연결 설정 · 통신 설정 (no preview) · 앱 설정 (no virtual-traffic switch) · 고급 (collapsed). Opening 고급 shows the three groups; everything inside still works.

Test impact:
- `routes/settings/index.test.tsx` (UPDATE): the two settings-file buttons are asserted **after** `fireEvent.click(getByRole("button", { name: "고급" }))`; add `getByText("고급")`.
- `routes/settings/AppSection.test.tsx` (UPDATE): "moves the virtual-traffic toggle into the App section" → becomes "no longer renders the virtual-traffic toggle" (`queryByRole("switch", { name: /가상 트래픽/ })` null); the behavioural assertions (`trafficDemoSetEnabled(true)`, store flag) move to `AdvancedSection.test.tsx`.
- `routes/settings/CommunicationSection.test.tsx` (UPDATE): the case asserting `getByText("payload: 01 02")` moves to `AdvancedSection.test.tsx` ("fetches and shows the payload preview when opened", with `pingPayloadPreview` mocked).
- `AdvancedSection.test.tsx` (new): three cases above + "calls settingsOpenFolder/settingsOpenFile".

#### C2-4 Server monitor: "데모 트래픽 추가" behind 고급

Files: `app/src/routes/server-monitor/Toolbar.tsx` (remove lines 55-61 and the `trafficBackendDemoRecord` import), `ServerMonitorPage.tsx` (append `<Disclosure summary={t("Settings_Advanced_Header")}>` with the demo button after the traffic list), `ServerMonitorPage.test.tsx`.

Test impact: `ServerMonitorPage.test.tsx` (ADD): "데모 트래픽 추가 is behind 고급 and calls trafficBackendDemoRecord" (button absent before opening; after opening, click → mock called once).

#### C2-5 One connection test (keep it in 매장·서버 설정 until 진단 exists)

Files: `app/src/routes/server-monitor/ServerMonitorPage.tsx` (remove the imports at lines 3-5, the store reads at 32-34, the button + `ConnectionTestSteps` at 40-52, and `useConnectionTestEvents()`), `ServerMonitorPage.test.tsx`, i18n.

- Under `StatusPanel`, add `<Link to="/settings/backend" className="text-xs underline">{t("ServerMonitor_ConnectionTestLink")}</Link>` so the operator can still get there from the monitor.
- `ConnectionTestSteps` stays exported from `ConnectionTestSection.tsx` (still used by the section itself).
- `RailIndicators` → `/settings/backend` with `autoRun` is unchanged in C.

Labels: `ServerMonitor_ConnectionTestLink` = "서버 연결 테스트 열기 (매장·서버 설정)" / "Open server connection test (Store & server settings)".

Test impact (`ServerMonitorPage.test.tsx` — UPDATE): wrap renders in `MemoryRouter` (the page now contains a `Link`); "does not render connection test rows before the first run" → "never renders connection-test rows, even when the store has steps" (seed `useConnectionTestStore` with one step; `queryByTestId("connection-test-row-Config")` null) + assert the link's `href` is `/settings/backend`.

---

## 2. Stage A — three-mode shell, in six committable sub-stages

Route map (decided here, used by A1–A6):

```
/dashboard                       현황                      unchanged
/devices/:deviceId               장치 상세                  unchanged
/setup                           → /setup/connection      (redirect)
/setup/:section                  section ∈ connection | server | hours | app   (`app` from A2)
/diagnostics                     → /diagnostics/status    (A1: → /diagnostics/serial until A3 adds status)
/diagnostics/:section            section ∈ status (A3) | serial | server
/release-notes                   unchanged (version chip)
/serial-monitor/window           unchanged, outside AppShell — never touch
redirects (state-preserving):    /settings → /setup/connection · /settings/backend → /setup/server
                                 /operating-hours → /setup/hours · /serial-monitor → /diagnostics/serial
                                 /server-monitor → /diagnostics/server
```

Why path segments and not `?tab=`: `NavLink to="/setup"` highlights for every child with no extra code (one highlight, the 1.1 bug); hash deep links read `#/setup/server`; `useParams` beats `useSearchParams`; the detached window already uses a segment. Section tabs are `NavLink`s inside `<nav aria-label>` (links, not `role=tab`): Back/Forward and deep links work, `aria-current="page"` marks the active one.

### A1 — routes + shell (existing pages mounted as-is under the new tabs)

Files: `app/src/App.tsx`, `app/src/shell/AppShell.tsx`, `app/src/components/SectionTabs.tsx` (+ test, new), `app/src/routes/setup/index.tsx` + `SetupPage.tsx` (+ test, new), `app/src/routes/diagnostics/index.tsx` + `DiagnosticsPage.tsx` (+ test, new), `app/src/shell/RailIndicators.tsx:55`, `app/src/routes/dashboard/DashboardPage.tsx:144`, `app/src/routes/settings/AppSection.tsx:118`, `app/src/routes/server-monitor/ServerMonitorPage.tsx` (C2-5 link), `App.test.tsx`, `RailIndicators.test.tsx`, `ConnectionTestSection.test.tsx`, `AppSection.test.tsx`, i18n.

- `App.tsx`: new routes above. `RedirectWithState({ to })` (5 lines in `App.tsx` or `shell/RedirectWithState.tsx`): `const { state } = useLocation(); return <Navigate to={to} replace state={state} />;` — needed so the rail dot's `autoRun` survives the `/settings/backend` redirect.
- `SectionTabs({ label, items: { to, label }[] })`: `<nav aria-label={label}><ul className="flex gap-1 border-b …">` of `<NavLink end className={tabLinkClass}>`; active style = today's `DeviceDetailPage` tab style (`border-b-2 border-[hsl(var(--primary))]`).
- `SetupPage`: `useParams().section`; unknown/missing → `<Navigate to="/setup/connection" replace />`; `<h1>{t("Nav_Setup")}</h1>` + `SectionTabs` + section body. A1 bodies: `connection` → `SettingsRoute` (whole existing page), `server` → `BackendSettingsRoute`, `hours` → `OperatingHoursRoute`. (Inner pages keep their own `<h1>` in A1 — double titles are an accepted interim; A2 removes them.)
- `DiagnosticsPage`: same shape; A1 sections `serial` → `SerialMonitorRoute`, `server` → `ServerMonitorRoute`; unknown → `/diagnostics/serial` (A3 switches the default to `status`).
- `AppShell.tsx`: sidebar = exactly three `NavLink`s: `/dashboard` `Nav_Dashboard`, `/setup` `Nav_Setup`, `/diagnostics` `Nav_Diagnostics` (lucide `LayoutDashboard`, `Settings`, `Stethoscope`). No `end` on the latter two. Remove the C1 two-level list; keep the plug button + `RailIndicators` block (A4 removes). Remove `Nav_Operate` from i18n (now unused).
- Values: `Nav_Dashboard` "대시보드" → **"현황"** / "Dashboard" → "Overview". `Setup_Tab_Connection` = "연결" / "Connection"; `Setup_Tab_Server` = "매장·서버" / "Store & server"; `Setup_Tab_Hours` = "운영시간" / "Operating hours"; `Diagnostics_Tab_Serial` reuses `SerialMonitor_Title`; `Diagnostics_Tab_ServerTraffic` = "서버 트래픽" / "Server traffic"; `Setup_Tabs_Label` = "설정 구역" / "Setup sections"; `Diagnostics_Tabs_Label` = "진단 구역" / "Diagnostics sections".
- Retarget literals: `RailIndicators.tsx:55` → `navigate("/setup/server", { state: { autoRun: true } })`; `DashboardPage.tsx:144` → `/setup/connection`; `AppSection.tsx:118` → `/diagnostics/serial`; C2-5 link → `/setup/server`.
- `useSpacePlayPause` (`pathname === "/dashboard"`), `DeviceDetailPage` back → `/dashboard`, `TitleBar` version chip → `/release-notes`: unchanged.

Acceptance: sidebar shows 현황/설정/진단 only; `#/settings/backend` lands on `#/setup/server` with the 설정 entry highlighted and the 매장·서버 tab current; `#/serial-monitor` lands on the serial tab; the detached window route still renders without a sidebar; rail dot click still auto-runs the test (now at `/setup/server`).

Test impact:
- `App.test.tsx` (UPDATE/ADD): link names → 현황/설정/진단; "navigates to the settings route via the sidebar" → click 설정 → expect "연결 설정" (the section still renders `SettingsRoute`); ADD redirect cases (set `window.location.hash = "#/settings/backend"` before `render(<App/>)`, expect `window.location.hash === "#/setup/server"` and 서버 선택 visible); ADD "only one sidebar link is current at /setup/server".
- `RailIndicators.test.tsx` (UPDATE): expected path `/setup/server`.
- `ConnectionTestSection.test.tsx` (UPDATE): `initialEntries` pathname and the `navigate(…, { replace: true, state: null })` expectation → `/setup/server`.
- `AppSection.test.tsx` (UPDATE): stub route path `/diagnostics/serial`.
- New: `SectionTabs.test.tsx` (renders links, marks `aria-current`), `SetupPage.test.tsx` (each section mounts the right page; unknown section redirects), `DiagnosticsPage.test.tsx` (same).

Risks: Redirect ranking — `/serial-monitor/window` is more specific than `/serial-monitor`, so react-router picks it first; add an explicit test that `#/serial-monitor/window` still renders `SerialMonitorWindowRoute` without the sidebar. `HashRouter` in `App.test` — `window.location.hash` must be reset in `afterEach`.

### A2 — 설정 merge (`/setup` = 연결 · 매장/서버 · 운영시간 · 앱)

Files: `app/src/routes/setup/ConnectionTab.tsx`, `ServerTab.tsx`, `HoursTab.tsx`, `AppTab.tsx` (new, thin compositions), `app/src/routes/settings/ScanRangeField.tsx` + `LocaleSection.tsx` (new, extracted from `CommunicationSection.tsx`), `app/src/routes/settings/AdvancedSection.tsx` (gains timeout/ping/interval), `app/src/routes/settings/CommunicationSection.tsx` (deleted after extraction), `app/src/routes/settings/index.tsx` (deleted; `SetupPage` composes), `app/src/routes/backend-settings/index.tsx` (deleted; `ServerTab` composes), `app/src/routes/operating-hours/OperatingHoursPage.tsx` (drop its `<h1>`/subtitle block; keep effects), `app/src/routes/settings/AppSection.tsx` (drop the serial-monitor shortcut field), `app/src/routes/dashboard/SavedDevicesEditor.tsx` (reused), tests, i18n.

Do **not** move the `routes/settings`, `routes/backend-settings`, `routes/operating-hours` directories — only the page-level index files go; section components and their tests stay where they are.

Tab bodies:
- 연결 `/setup/connection`: `settings/ConnectionSection` (port/baud/auto-connect) · `ScanRangeField` (the 스캔 범위 `Field` from `CommunicationSection.tsx:187-211` with its clamp + `persist`) · `SavedListCard` (new, in `routes/setup/`): 저장 장치 목록 — count + `SavedDevices_SavedAt`, buttons 저장 목록 편집 (opens `SavedDevicesEditor`) and 저장 파일 열기 if `SavedDevices_OpenFile` is wired, else omit · `AdvancedSection` (C2-3 content + 응답 타임아웃 · 주기 PING · PING 주기 moved from `CommunicationSection`, same clamp/persist code).
- 매장·서버 `/setup/server`: the `backend-settings/index.tsx` body (hydrate effect, status message, 저장 button, `ServerPanel`, backend `ConnectionSection`, `ConnectionTestSection` (until A3), `LocalPanel`, `MappingList`) moved into `ServerTab.tsx` without its `<h1>`.
- 운영시간 `/setup/hours`: `OperatingHoursPage` (minus its title block; `AutosyncCountdownBadge` moves to the tab's top-right — *superseded: the badge and the auto-sync it counted down to were removed in 2cb5840, so nothing moves*).
- 앱 `/setup/app`: `AppSection` (theme, language) · `LocaleSection` (국가 코드 + 시간대 from `CommunicationSection.tsx:213-241` with `handleCountryCodeCommit`/`handleTimeZoneChange`) · `TimeSyncCard` (A3 moves it to 진단) · `<Link to="/release-notes">` `Setup_ReleaseNotesLink`.

Values: `Setup_Tab_App` = "앱" / "App"; `Setup_SavedList_Header` = "저장 장치 목록" / "Saved device list"; `Setup_SavedList_Count` = "{{count}}대" / "{{count}} devices"; `Setup_SavedList_None` = "저장된 목록이 없습니다" / "No saved list"; `Setup_ReleaseNotesLink` = "릴리즈 노트 · 업데이트 확인" / "Release notes · Check for updates"; `Section_Locale.Text` = "국가·시간대" / "Country & time zone". `Section_Communication.Text` becomes unused → remove.

Acceptance: every field that existed in 설정/백엔드 설정/운영시간 is reachable under one of the four tabs; no field exists twice; the 저장 button on 매장·서버 still saves; 운영시간 still hydrates and loads on tab open; the C2 고급 fold now also holds the three timing fields.

Test impact:
- `routes/settings/index.test.tsx` → deleted with the page; its assertions move to `SetupPage.test.tsx` (connection tab composition: "연결 설정", "고급").
- `routes/backend-settings/index.test.tsx` → deleted with the page; assertions move to `routes/setup/ServerTab.test.tsx` (same five headings + 저장 button).
- `routes/settings/CommunicationSection.test.tsx` → split: 스캔 범위 cases ("끝 ID") → `ScanRangeField.test.tsx`; "국가 코드"/"시간대" cases → `LocaleSection.test.tsx`; "PING 주기"/timeout cases → `AdvancedSection.test.tsx`. Every existing assertion lands in exactly one new file.
- `routes/settings/AppSection.test.tsx` (UPDATE): "opens the serial monitor route" → "no longer renders the serial monitor shortcut".
- `routes/operating-hours/OperatingHoursPage.test.tsx` (UPDATE): `getByText("운영시간 동기화")` → render through `HoursTab` and assert the two pane titles; keep the "no header back button" case.
- New: `ConnectionTab.test.tsx` (saved list card: count, 편집 opens the editor), `AppTab.test.tsx` (release-notes link href).

Risks: `OperatingHoursPage`'s `hydrate().then(loadFromServer)` on mount now fires when the tab opens — same as before (page mount). `SavedDevicesEditor` is a `Dialog`; its `useSavedDevicesStore.load()` happens in `DashboardPage` today — `SavedListCard` must call `load()` if `!loaded` (copy the effect from `DashboardPage.tsx:67-71`).

### A3 — 진단 merge (`/diagnostics` = 연결 상태 · 시리얼 모니터 · 서버 트래픽 + 고급)

Files: `app/src/routes/diagnostics/DiagnosticsPage.tsx` (default → `status`; 고급 fold under the tab body), `ConnectionStatusTab.tsx` (+ test, new), `ActivityDot.tsx` (new, extracted from `RailIndicators.tsx`'s `Dot`), `app/src/routes/diagnostics/AdvancedSection.tsx` (moved from `routes/settings/`, + 데모 트래픽 추가), `app/src/routes/server-monitor/ServerMonitorPage.tsx` (drop `StatusPanel` + the C2-4 fold), `app/src/routes/setup/ServerTab.tsx` (drop `ConnectionTestSection`, add hint link), `app/src/routes/setup/AppTab.tsx` (drop `TimeSyncCard`), `app/src/shell/RailIndicators.tsx` (import `ActivityDot`; retarget to `/diagnostics/status`), tests, i18n.

`ConnectionStatusTab` — three cards, text first, colour second:
1. 시리얼 (`Diagnostics_Serial_Header`): `port · baud` or 연결 끊김 (`connectionStore.status`), `Status_Connected`/`Status_Disconnected` as text, RX/TX `ActivityDot`s with 수신/송신 labels (`trafficStore.serialRxActive/serialTxActive`), button `Diagnostics_OpenConnectionPanel` → `openConnectionPanel()`.
2. 서버 (`Diagnostics_Server_Header`): `server-monitor/StatusPanel` (moved import), online/offline text (`trafficStore.serverOnline` ↔ `ServerMonitor_Status_Online/Offline`), uplink/downlink dots, then **`ConnectionTestSection`** — the only mount in the app. Call `useServerTrafficEvents()` here so `serverMonitorStore.status` is hydrated when the tab opens alone.
3. 시간 동기화: `settings/TimeSyncCard` with `timeZoneId` from `useTimeSyncStore`.

고급 fold (page level, below whatever tab is open): `AdvancedSection` = timeout · ping · interval · payload preview · 가상 트래픽 · 데모 트래픽 추가 (moved from `ServerMonitorPage`'s C2-4 fold) · 설정 파일 열기/폴더. Moving the file is a `git mv` + import path updates; its test moves with it.

Other edits: `ServerTab` renders `<Link to="/diagnostics/status">{t("Setup_Server_ConnectionTestHint")}</Link>` where the section was; the C2-5 link in the server-traffic tab retargets to `/diagnostics/status`; `RailIndicators.tsx:55` → `/diagnostics/status` with `autoRun`.

Values: `Diagnostics_Tab_Status` = "연결 상태" / "Connection status"; `Diagnostics_Serial_Header` = "시리얼" / "Serial"; `Diagnostics_Server_Header` = "서버" / "Server"; `Diagnostics_OpenConnectionPanel` = "연결 패널 열기" / "Open connection panel"; `Setup_Server_ConnectionTestHint` = "서버 연결 테스트는 진단 › 연결 상태에서 실행합니다" / "Run the server connection test under Diagnostics › Connection status". `ServerMonitor_ConnectionTestLink` value → "연결 상태에서 서버 연결 테스트 열기" / "Open server connection test (Connection status)".

Acceptance: `ConnectionTestSection` appears exactly once in the whole app (`grep -rn "<ConnectionTestSection" app/src` = 1 hit); rail dot → `/diagnostics/status` and auto-runs; 시간 동기화 card, server status grid and serial state all live on one page; the 고급 fold is collapsed by default and present on all three tabs.

Test impact:
- `ServerMonitorPage.test.tsx` (UPDATE): the status assertions ("오프라인", `https://example.invalid`, `getAllByText("-")` × 4, "온라인") move to `ConnectionStatusTab.test.tsx`; the demo-button case moves to `AdvancedSection.test.tsx`; the traffic/counter/clipboard cases stay.
- `ConnectionTestSection.test.tsx` (UPDATE): pathname → `/diagnostics/status`.
- `RailIndicators.test.tsx` (UPDATE): path → `/diagnostics/status`.
- `routes/setup/ServerTab.test.tsx` (UPDATE): no "서버 연결 테스트" heading; hint link href.
- `routes/settings/AdvancedSection.test.tsx` → `routes/diagnostics/AdvancedSection.test.tsx` (moved, + demo case).
- `routes/settings/TimeSyncCard.test.tsx` unchanged (component-level).
- New: `ConnectionStatusTab.test.tsx` (serial text for connected/disconnected, server 온라인/오프라인 text, time-sync card present, exactly one `연결 테스트` button).

Risks: two subscribers to `useServerTrafficEvents` never mount at once (tabs are exclusive) — fine. `useTrafficEvents` is still mounted only by `RailIndicators` until A4; `ConnectionStatusTab` reads the store only.

### A4 — single status chip area in the title bar

Files: `app/src/shell/AppShell.tsx` (remove the plug button, `RailIndicators`, `openConnectionPanel` import, `useConnectionStore` read), `app/src/shell/ServerChip.tsx` (+ test, new), `app/src/shell/TimeSyncBadge.tsx` (+ test), `app/src/shell/TitleBar.tsx` (+ test), `app/src/shell/RailIndicators.tsx` + `RailIndicators.test.tsx` (deleted), `app/src/stores/trafficStore.test.ts` (new), `docs/ux-renewal/checklists/keyboard-only-path.md` §1 (plug button gone), i18n.

- `ServerChip`: mounts `useTrafficEvents()` (this is what keeps `trafficStore` fed once `RailIndicators` is gone — it must be in an always-mounted component, and `TitleBar` is). `<button type="button" onClick={() => navigate("/diagnostics/status", { state: { autoRun: !serverOnline } })} title={tooltip} aria-label={tooltip}>` with an `ActivityDot` (online colour) + text 온라인/오프라인. Auto-run only when offline (an online click just opens the page).
- `TimeSyncBadge`: `<span>` → `<button type="button" onClick={() => navigate("/diagnostics/status")} aria-label={title} title={title}>`; keep the sr-only status text and the time.
- `TitleBar` order (right group): `ConnectionPanel` trigger (port chip) · 장치 n/n · 오류 n (`text-[var(--conn-critical)]` when `errorCount > 0`) · `ServerChip` · `TimeSyncBadge` · `StopAllButton` (last, always).
- `RailIndicators_ServerButton_Tooltip` value → "서버 {{status}} — 진단 › 연결 상태 열기" / "Server {{status}} — open Diagnostics › Connection status" (key kept).

Acceptance: sidebar has only the three links; the title bar shows port · devices · errors · server · clock · 전체 정지; server and clock chips navigate; serial RX/TX activity is visible only in 진단 › 연결 상태; 전체 정지 is still rendered when disconnected, offline, or mid-scan; Esc still opens the stop-all confirm.

Test impact — `RailIndicators.test.tsx` is retired with the component; each case is re-homed:
| old case | new home |
|---|---|
| RX active / TX idle independence; uplink/downlink colour reuse; online dot colour | `routes/diagnostics/ConnectionStatusTab.test.tsx` (dots by `data-testid`) |
| `pulseSerial` 180 ms decay (fake timers) | `stores/trafficStore.test.ts` (store-level, no DOM) |
| 온라인/오프라인 label text; 수신/송신 labels | `ConnectionStatusTab.test.tsx` + `ServerChip.test.tsx` |
| navigates with `autoRun` | `ServerChip.test.tsx` ("offline click navigates with autoRun: true", "online click navigates with autoRun: false") |
| tooltip/aria-label parity | `ServerChip.test.tsx` |
`TitleBar.test.tsx` (ADD): server chip and clock chip render; clicking each calls `navigate("/diagnostics/status", …)` (mock `useNavigate`); 전체 정지 present while disconnected. `TimeSyncBadge.test.tsx` (UPDATE): queries by `getByRole("button", { name: /PC 시계 사용 중/ })`. `App.test.tsx` (UPDATE): no plug button.

### A5 — device detail tabs: 재생 · 전원 · 파일 관리 · 점검

Files: `app/src/routes/device-detail/DeviceDetailPage.tsx`, `DeviceHeader.tsx` (+ test), `DeviceInfoCard.tsx` (+ test, new), `FileManagementTab.tsx` (new, thin), tests, i18n. **Untouched:** `PowerTab/*`, `FilesTab/*`, `MotionTab/*`, `MotorGrid.tsx`, `MotionControlCard.tsx`, `SlideToUnlock.tsx`.

- `TABS = ["overview", "power", "files", "inspect"]`; `files` label → new key `DeviceDetail_Tab_FileManagement` = "파일 관리" / "Files".
- 재생: `FileInfoCard` + `MotionControlCard` + `<Button variant="outline" onClick={() => setTab("files")}>{t("DeviceDetail_ChangeFile")}</Button>` ("파일 바꾸기" / "Change file").
- 파일 관리 (`FileManagementTab`): `<h2>{t("DeviceDetail_Tab_Motion")}</h2>` ("모션 파일", C1's string) + `<MotionTab deviceId/>` + `<Disclosure summary={t("DeviceDetail_Tab_Files")}>` ("장치 파일 (고급)", C1's string) → `<FilesTab deviceId/>` mounted only while open.
- 점검: `MotorGrid` + `DeviceInfoCard` (주소 / 펌웨어 버전 / XBee 프로토콜 버전 + refresh — the block from `DeviceHeader.tsx:107-164`, taking the same `version: DeviceVersionState` prop) + `<Link to="/diagnostics/serial">{t("DeviceDetail_OpenSerialMonitor")}</Link>` ("시리얼 모니터에서 보기" / "View in serial monitor").
- `DeviceHeader` keeps: accent bar, back/prev/next, padded id, name, status word, the three state badges. Drops: address + versions + the `version` prop. `useDeviceVersion` stays at page level (one query per device id, as today) and is passed to `DeviceInfoCard`.
- `useMotorPolling(tab === "inspect" …)` already from C1. PowerTab's mount/unmount lock behaviour unchanged.

Acceptance: four tabs; 파일 관리 opens with the motion-file transfer sections and a collapsed 장치 파일 (고급); opening it shows the file tree/editor with the save-blocked logic intact; 점검 shows motors + address/firmware/protocol; `PowerTab.test.tsx`/`SlideToUnlock.test.tsx`/`FilesTab.test.tsx`/`deviceDetailStore.*.test.ts` pass unmodified.

Test impact:
- `DeviceDetailPage.test.tsx` (UPDATE): "switches to the Files tab …" → click 파일 관리 → expect "장치에서 받기" (MotionTab) and `queryByText("선택된 파일 없음")` null; then click the 장치 파일 (고급) disclosure → "선택된 파일 없음" present. ADD "재생 tab's 파일 바꾸기 switches to 파일 관리".
- `DeviceHeader.test.tsx` (UPDATE): "shows the padded id, name, motion state, and address" → drop the address assertion; the version cases ("shows both version strings once the query has answered", "keeps the placeholder and puts the device's refusal in a tooltip", "re-queries when the version refresh button is clicked", "disables the version refresh button while a query is in flight") move verbatim to `DeviceInfoCard.test.tsx` together with an "shows the address" case.
- `MotionTab.test.tsx`, `FilesTab.test.tsx`, `MotorGrid.test.tsx`: unchanged.

Risks: `FilesTab` inside a closed disclosure is unmounted, so a file selected before collapsing is reselected from the store on reopen (`selectedFile` lives in `deviceDetailStore`) — acceptable, and `isFileSaveBlocked` is store state too. Do not add keyboard/click shortcuts to anything in `PowerTab`.

### A6 — dashboard as operations overview

Files: `app/src/lib/deviceSummary.ts` (+ test, new, pure), `app/src/routes/dashboard/SummaryStrip.tsx` (+ test, new), `DashboardPage.tsx`, `DashboardPage.test.tsx`, `App.test.tsx`, i18n.

- `summarizeDevices(rows: MergedDevice[])` → `{ total, playing, paused, stopped, noResponse, error, powerOff }`: `noResponse` = rows with `device === null` or `isConnected === false`; among connected devices: `playing` (motionState Playing), `paused` (Paused), `stopped` (everything else), `error` (hasError), `powerOff` (powerStatus not "ON").
- `SummaryStrip` (rendered when `rows.length > 0`, above the banner): chips in this order — 재생 n · 일시정지 n (only if > 0) · 정지 n · 응답 없음 n (critical colour when > 0) · 오류 n (critical when > 0) · 전원 OFF n. Text first; colour only reinforces.
- `Dashboard_Devices.Text` "장치 목록" → **"현황"** / "Devices" → "Overview" (page title = nav label).
- **Playing file name: not available.** `DeviceDto` (Rust `acc_core::device::Device`) carries `motion_total_time`, `motion_data_count`, `motion_created_at`, `motion_state`, `motion_current_time` — no file name; the status PONG has no name field; `device_list_motion_files` (0x24) returns names but not which one is loaded, and it is a transfer-class command, not something to fire per card per poll. Decision for A6: cards keep the duration/progress line only; no fake name. Minimal source to add later (out of scope, separate plan): a firmware/protocol change that puts the loaded file name in the status reply, surfaced as `DeviceDto.motionFileName: string | null`; until then the detail page's 파일 관리 list is the only place names appear.
- Dashboard header stays `[장치 검색] [⋯]` from C1; the merge summary gating from C1 stays.

Values: `Dashboard_Summary_Playing` = "재생 {{count}}" / "Playing {{count}}"; `_Paused` = "일시정지 {{count}}" / "Paused {{count}}"; `_Stopped` = "정지 {{count}}" / "Stopped {{count}}"; `_NoResponse` = "응답 없음 {{count}}" / "No response {{count}}"; `_Error` = "오류 {{count}}" / "Errors {{count}}"; `_PowerOff` = "전원 OFF {{count}}" / "Power OFF {{count}}".

Acceptance: with 2 playing, 1 stopped, 1 missing saved device the strip reads 재생 2 · 정지 1 · 응답 없음 1 · 오류 0 · 전원 OFF n; strip absent on the empty states; title reads 현황.

Test impact: `deviceSummary.test.ts` (new, table-driven), `SummaryStrip.test.tsx` (new: hides 일시정지 at 0, critical class at > 0), `DashboardPage.test.tsx` (ADD strip case using `useDeviceStore.setState` + saved list), `App.test.tsx` (UPDATE `getByText("장치 목록")` → `"현황"` — note the sidebar link is also 현황, so query the heading by role).

---

## 3. Carry-over table (C → A)

| C artefact | Lives on in | Changed by A? |
|---|---|---|
| Card `onClick` delegation + Link + "상세 ›" (C1-1/2) | A6 dashboard | no |
| `Menu` + dashboard ⋯ (C1-3) | A6 | no |
| Summary gating + no badges (C1-4) | A6 | no |
| Clock badge short form (C1-5) | A4 | becomes a button → 진단 |
| 모션 파일 / 장치 파일 (고급) strings, 점검 tab, `useMotorPolling(inspect)` (C1-6) | A5 | strings become section heading + disclosure label; 점검 gains `DeviceInfoCard` |
| `Nav_Setup`, `Nav_Diagnostics`, `end`, one link size (C1-7) | A1 sidebar entries | two-level list markup replaced by three entries; `Nav_Operate` retired |
| 매장·서버 설정 name + translations (C1-7, C2-1) | A2 매장·서버 tab | no |
| `code` → `opsErrorKey` (C2-2) | A2 운영시간 tab | no |
| `Disclosure`, `AdvancedSection` (C2-3) | A2 (+timing fields), A3 (moved to 진단) | file move + 3 fields |
| Demo button behind 고급 (C2-4) | A3 고급 | moved |
| One connection test (C2-5) | A3 연결 상태 | moved from 매장·서버 |

## 4. i18n key ledger (all stages)

New keys: `DeviceCard_DetailHint`, `DeviceCard_OpenDetail`, `Dashboard_MoreActions`, `DeviceDetail_Tab_Inspect`, `Nav_Operate`†, `Nav_Setup`, `Nav_Diagnostics`, `OperatingHours_Error_StoreNotSelected`, `Settings_Advanced_Header`, `Settings_Advanced_Desc`, `Settings_Advanced_SettingsFile`, `ServerMonitor_ConnectionTestLink`, `Setup_Tab_Connection/Server/Hours/App`, `Setup_Tabs_Label`, `Diagnostics_Tabs_Label`, `Diagnostics_Tab_Status`, `Diagnostics_Tab_ServerTraffic`, `Diagnostics_Serial_Header`, `Diagnostics_Server_Header`, `Diagnostics_OpenConnectionPanel`, `Setup_Server_ConnectionTestHint`, `Setup_SavedList_Header/Count/None`, `Setup_ReleaseNotesLink`, `Section_Locale.Text`, `DeviceDetail_Tab_FileManagement`, `DeviceDetail_ChangeFile`, `DeviceDetail_OpenSerialMonitor`, `Dashboard_Summary_*` (6). († removed again in A1.)

Changed values: `DeviceDetail_Tab_Motion`, `DeviceDetail_Tab_Files`, `BackendSettings_Title.Text`, four `BackendTest_Hint_*`, the C2-1 table, `Nav_Dashboard` (A1), `RailIndicators_ServerButton_Tooltip` (A4), `Dashboard_Devices.Text` (A6).

Removed keys: `DeviceCard_Source_Both/Scan/Saved` (C1-4), `Nav_Operate` (A1), `Section_Communication.Text` (A2).

## 5. Test file impact matrix

| Test file | C1 | C2 | A1 | A2 | A3 | A4 | A5 | A6 |
|---|---|---|---|---|---|---|---|---|
| `App.test.tsx` | U | | U | | | U | | U |
| `routes/dashboard/DeviceCard.test.tsx` | U | | | | | | | |
| `routes/dashboard/MissingDeviceCard.test.tsx` | U | | | | | | | |
| `routes/dashboard/DashboardPage.test.tsx` | U | | | | | | | U |
| `shell/TimeSyncBadge.test.tsx` | U | | | | | U | | |
| `routes/device-detail/DeviceDetailPage.test.tsx` | U | | | | | | U | |
| `routes/device-detail/DeviceHeader.test.tsx` | | | | | | | U | |
| `routes/backend-settings/index.test.tsx` (→ `setup/ServerTab.test.tsx` from A2 on) | U | | | → | U | | | |
| `routes/backend-settings/{ServerPanel,LocalPanel,ConnectionSection}.test.tsx`, `RegistrationWizard/index.test.tsx` | | U | | | | | | |
| `routes/backend-settings/ConnectionTestSection.test.tsx` | | | U | | U | | | |
| `stores/operatingHoursStore.test.ts`, `routes/operating-hours/ServerPane.test.tsx` | | U | | | | | | |
| `routes/operating-hours/OperatingHoursPage.test.tsx` | | | | U | | | | |
| `routes/settings/index.test.tsx` | | U | | → `setup/SetupPage.test.tsx` | | | | |
| `routes/settings/AppSection.test.tsx` | | U | U | U | | | | |
| `routes/settings/CommunicationSection.test.tsx` | | U | | → split (3 files) | | | | |
| `routes/server-monitor/ServerMonitorPage.test.tsx` | | U | | | U | | | |
| `shell/RailIndicators.test.tsx` | | | U | | U | retired → 4 homes | | |
| `shell/TitleBar.test.tsx` | | | | | | A | | |
| New files | `menu`, (+cases) | `disclosure`, `AdvancedSection`, `opsErrorKey` | `SectionTabs`, `SetupPage`, `DiagnosticsPage` | `ScanRangeField`, `LocaleSection`, `ConnectionTab`, `AppTab`, `ServerTab` | `ConnectionStatusTab` | `ServerChip`, `trafficStore` | `DeviceInfoCard` | `deviceSummary`, `SummaryStrip` |

U = update assertions in place; A = add cases; → = file retired, assertions moved to the named file. Must pass unmodified at every column: `SlideToUnlock.test.tsx`, `PowerTab.test.tsx`, `deviceDetailStore.power.test.ts`, `deviceDetailStore.files.test.ts`, `FilesTab.test.tsx`, `dialog.test.tsx`, `useSpacePlayPause.test.tsx`, `TitleBar.test.tsx`'s two Escape cases.

## 6. Deliberately out of scope (say so when asked)

- First-run setup wizard replacing the API-key boot modal (diagnosis S5).
- Single device-ID-range source shared by scan dialog and 운영시간 (S6; needs Rust `ops` commands to accept an id list).
- Read-only Software Version in `LocalPanel`; `SERVER · UI` / `DEVICE` chips in the ops panes.
- Breadcrumb line under the title bar for detail pages (nice-to-have after A5; the header's back arrow covers it).
- Reporting the loaded motion file name (protocol change, see A6).
