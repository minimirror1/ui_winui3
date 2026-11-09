# ACC UX / IA 진단 — 2026-10-10

- 대상: `app/src`, 브랜치 `feature/server-connection-test`, HEAD `0c8287e` (앱 v1.1.18)
- 근거: 스크린샷 12장 (`/workspace/acc-ux-review/2026-10-10/01…12`, 1280×800, VD 가상 장치 — 저장 11대 중 8대 응답) + 코드 읽기. **장치 상세 화면은 캡처가 없어 코드로만** 평가했다.
- 성격: 분석 문서. 앱 코드는 바꾸지 않았다. 측정값(클릭 수·소요 시간·대비비)은 없다.
- 전제: P0–P6 리뉴얼(`renewal-plan.md`)은 완료돼 있다. 이 문서는 그 **다음 층위** — 정보 구조(IA), 네비게이션 모델, 작업 흐름, 운영자의 멘탈 모델 — 만 다룬다. 토큰·아이콘·접근성은 다시 평가하지 않는다.

---

## 요약 (한국어)

### 한 줄 결론

P0–P6 는 **부품**(토큰, 카드 내부, 트랜스포트 바, 상태 바, 접근성)을 고쳤고, 지금 싫은 것은 **배치**다. 화면 7개가 "운영자가 하려는 일" 기준이 아니라 "WinUI 에서 포팅된 서브시스템"(시리얼 / 서버 / 백엔드 / 운영시간) 기준으로 나뉘어 있어, 매일 쓰는 화면 2개(현황, 장치 상세)와 가끔 쓰는 화면 5개가 같은 무게로 놓여 있다. 리뉴얼 계획 §4.1 7번 "운영/편집 모드 분리"를 '후순위'로 미룬 바로 그 자리가 비어 있다.

### 핵심 문제 (영향 순)

1. **네비가 작업이 아니라 포팅 출처 기준** — 사이드바 위 2개 + 아래 4개는 WinUI `MenuItems`(Dashboard) / `PaneFooter`(버튼 4개)의 복제다. 설정이 두 개(설정, 백엔드 설정), 모니터가 두 개(시리얼, 서버). `/settings/backend` 가 `/settings` 아래라 두 항목이 동시에 하이라이트된다(스크린샷 10·11).
2. **카드 → 장치 상세 경로가 보이지 않음** — 이름/상태 글자만 링크다. 카드 본문·재생/정지 버튼·전원 배지는 아무 데도 가지 않는다. 상세 화면에 장치 기능의 대부분(모터, 전원 릴레이, 파일, 모션 파일 전송)이 있는데 입구가 숨어 있다. GUI 테스트에서 카드를 눌러도 반응이 없었던 이유다.
3. **장치 상세 탭이 운영자 어휘와 어긋남** — "재생" 탭에 모터 슬라이더와 폴링 주기, "모션" 탭은 사실 **파일 전송**, "파일" 은 장치 파일시스템 편집기. 파일 탭이 둘이고 "모션" 이 제어처럼 들린다.
4. **대시보드가 운영 개요가 아니라 '스캔 결과 병합 뷰어'** — 헤더 버튼 3개가 전부 목록 관리(검색 / 저장 / 편집), "저장 11 · 검색 8 · 일치 8 · 누락 3 · 추가 0" 같은 구현 어휘, 카드마다 "저장+검색" 배지, 카드 8장이 똑같이 생겨 훑어볼 수 없음, 지금 재생 중인 **파일 이름이 없음**, 매장 단위 한 줄 요약이 없음.
5. **상태가 4곳에 흩어짐** — 타이틀바(포트·장치 8/8·오류·시계·전체 정지), 사이드바 점 블록(Serial 수신/송신, Server 오프라인/송신/수신), 서버 모니터, 백엔드 설정의 연결 테스트. 같은 "서버 오프라인" 을 세 군데서 다른 말로 한다. 사이드바 Server 점은 누르면 백엔드 설정으로 이동해 테스트를 자동 실행하는 **숨은 버튼**이다.
6. **설정·진단·개발자 도구가 운영자 화면에 섞임** — 설정 페이지에 PING 페이로드 hex 미리보기, 가상 트래픽, 설정파일 열기(가장 눈에 띄는 버튼 2개); 백엔드 설정에 영문 라벨(Sync Interval Seconds, Software Version, Store ID…); 서버 모니터에 "데모 트래픽 추가"; 운영시간에 영문 오류("Backend store id is not selected.")와 "SERVER · UI" 칩. 장치 ID 범위를 **세 곳**(설정, 검색 대화상자, 운영시간)에서 따로 입력한다.
7. **서버 셋업 흐름이 3화면에 분산, 온보딩 없음** — API 키(부팅 모달) → 매장/PC 등록(백엔드 설정 → 마법사) → 오브제 매핑(백엔드 설정) → 운영시간(별도 페이지) → 확인(서버 모니터). 순서를 아는 사람만 할 수 있다. 유일한 안내는 "등록하려면 먼저 Country Code를 선택하세요".
8. **시각 위계가 평평** — 전부 같은 테두리 박스. 사이드바 하단 링크는 작고 흐림(text-xs, opacity 70%). 타이틀바에서 가장 긴 요소가 시계 배지("PC 시계 사용 중 KR Korea 11:39:38 (UTC+09:00)")이고 평소(NTP 미동기)에도 노란 경고다. "여기부터 봐라" 가 없다.

### 사용자와 작업

같은 사람(HoSick)이 세 역할을 **다른 순간**에 한다. 화면은 역할별로 달라야 한다.

| 역할 | 빈도 | 하는 일 | 지금 필요한 화면 수 |
|---|---|---|---|
| A. 매장 운영 | 매일, 수 초 | "다 돌고 있나?" → 한 대 재생/정지, 전체 정지, 전원 껐다 켜기, 응답 없는 장치 확인, 케이블 다시 꽂고 재검색 | 현황 1 + 상세 1 (상세 입구가 안 보임) |
| B. 설치/셋업 | 매장당 1회, 수 시간 | 포트·보드레이트, 스캔 범위, 저장 목록·이름, API 키, 매장/PC 등록, 오브제 매핑, 운영시간 서버→장치, 모션 파일 업로드·검증 | 설정 + 백엔드 설정 + 운영시간 + 대시보드(저장 목록) + 상세(모션 탭) = **5** |
| C. 개발/지원 | 문제 생겼을 때 | 시리얼/패킷/COM Raw, 서버 트래픽, 10단계 연결 테스트, 설정 파일, 가상 모드, 릴리즈 노트 | 시리얼 모니터 + 서버 모니터 + 백엔드 설정 + 설정 = 4 |

A 가 보는 화면에 B·C 의 도구가 같은 크기로 섞여 있는 것이 "UX 마음에 안 듦" 의 실체다.

### 제안 IA (요약)

```
현황          /dashboard          매장 요약 줄 + 장치 타일(카드 전체가 링크)
  └ 장치 상세  /devices/:id        재생 · 전원 · 파일 관리 · 점검
설정          /setup              연결 · 매장/서버 · 운영시간 · 앱   (한 페이지, 섹션 탭)
진단          /diagnostics        연결 상태 · 시리얼 모니터 · 서버 트래픽 · 고급   (접힘 / 후순위)
```

사이드바 항목 3개. 상태는 타이틀바 한 줄로 통합(포트 · 장치 · 오류 · 서버 · 시계 각 1칩, 서버/시계 칩을 누르면 진단 › 연결 상태), 사이드바 점 블록 제거. 전체 정지는 지금 자리 유지.

### 대안 (한 줄씩)

- **A. 3-모드 셸(현황/설정/진단)** — 권장. 운영자 화면이 2개로 줄지만 라우트·i18n 이동이 가장 크다.
- **B. 단일 콘솔 + 드로어** — 장치 상세를 우측 드로어로. 그리드를 항상 보지만 1280×800 에서 모터 그리드·파일 편집기가 좁고 딥링크가 어렵다.
- **C. 최소 재배치** — 라우트 유지, 사이드바 그룹 헤더·이름 변경·카드 클릭·탭 이름·고급 접기. 1~2일. 상태 분산과 셋업 분산은 그대로.

순서: C(전부 A 의 부분집합) → A.

### 빠른 조치 (각 1일 이내, Rust 무변경)

1. 카드 전체 클릭 + "상세 ›" 표시 (`DeviceCard.tsx`)
2. 사이드바 그룹 헤더(운영 / 설정 / 진단) + `/settings` NavLink 에 `end` + 글자 크기 통일 (`AppShell.tsx`)
3. 이름 변경: 백엔드 설정 → 매장·서버, 모션 → 모션 파일, 파일 → 장치 파일(고급); 모터 그리드를 "점검" 탭으로 (`DeviceDetailPage.tsx`, `ko.json`)
4. `ko.json:283-308` 영문 라벨 번역, `ops.rs:278` 메시지를 i18n 키로
5. 설정의 개발자 항목을 "고급" 접기 뒤로 (페이로드 미리보기, 가상 트래픽, 설정파일 열기, 데모 트래픽 추가)
6. 대시보드: 저장 목록 버튼 2개를 ⋯ 메뉴로, 병합 요약 줄은 누락 > 0 일 때만, 카드에 파일 이름
7. 시계 배지 축약(시각만, "PC 시계" 는 점 + 툴팁) (`TimeSyncBadge.tsx`)
8. 연결 테스트를 한 곳만 (서버 모니터 또는 백엔드 설정)

### 구조 변경 (수일, 라우트·스토어 변경)

`/setup` 통합 페이지 · `/diagnostics` + "연결 상태" 페이지(사이드바 점 블록 · 서버 모니터 상태 · 시간 동기화 카드 통합) · 대시보드 요약 줄 · 상세 탭 재편(파일 관리 = 파일 + 모션 병합, 점검 = 모터 + 버전) · 첫 실행 셋업 위저드(API 키 모달 대체) · 장치 ID 범위 단일 소스.

### 카드 클릭이 안 되는 이유 (코드)

`routes/dashboard/DeviceCard.tsx:125-130` 의 `<Link to="/devices/:id">` 가 이름(text-xs, muted)과 상태 단어만 감싼다. 루트 `<article>` 에는 onClick / role / tabIndex 가 없고(`:34-41` 주석 — P2 에서 중첩 버튼 제거를 위해 **의도적으로** 뺐으나 대체 affordance 를 넣지 않음), 재생/정지 버튼(`:173-192`)과 전원 배지(`:194-196`)는 네비게이션과 무관하다. 호버 affordance 는 글자 밑줄뿐. `/devices/:deviceId`(`App.tsx:46`)로 가는 다른 입구는 상세 헤더의 이전/다음(`DeviceHeader.tsx:91,100`)뿐이고, 사이드바·단축키·`MissingDeviceCard` 에는 없다.

---

## Technical details (English)

### 0. Method and limits

- Viewed all 12 captures: 01 dashboard, 02 scan dialog, 03 saved-list editor, 04–05 설정 (top / scrolled), 06–08 serial monitor (시리얼 / 패킷 / COM Raw), 09 server monitor, 10–11 backend settings (top / scrolled, incl. connection test), 12 운영시간 동기화.
- Read: `App.tsx`, `shell/*` (AppShell, TitleBar, ConnectionPanel, RailIndicators, StopAllButton, TimeSyncBadge, useSpacePlayPause, boot hooks), `routes/dashboard/*`, `routes/device-detail/*` (page, header, all four tabs), `routes/settings/*`, `routes/backend-settings/*` (index, panels, connection test), `routes/serial-monitor/*`, `routes/server-monitor/*`, `routes/operating-hours/*`, `i18n/ko.json`, `lib/deviceMerge.ts`, `renewal-plan.md`, both checklists, `legacy-winui/.../MainWindow.xaml` (nav lineage), `src-tauri/src/background.rs` (what runs unattended).
- Not done: no device-detail capture; no user interview (roles in §2 are inferred from the docs and from what the backend automates); no measurements.

### 1. Root problems, ranked by impact

#### 1.1 Navigation mirrors the WinUI port, not operator tasks

Evidence
- `shell/AppShell.tsx:49-62` renders two primary links (대시보드, 설정) with `navLinkClass`; `:81-132` renders four more (시리얼 모니터, 서버 모니터, 백엔드 설정, 운영시간 동기화) with `railIconLinkClass` (`text-xs`, `opacity-70`), below a plug button and the traffic dots.
- The legacy app had exactly this shape: one `NavigationViewItem` (Dashboard) in `MenuItems` and four buttons in `PaneFooter` (`legacy-winui/.../MainWindow.xaml:62-68, 171, 207, 244, 256`). The port copied the footer as nav links. Nothing about the split says "primary vs secondary"; it says "menu vs footer in XAML".
- `App.tsx:48` nests `/settings/backend` under `/settings`; `AppShell.tsx:57` uses `NavLink to="/settings"` without `end`, so 설정 and 백엔드 설정 highlight together (captures 10, 11).
- `/devices/:deviceId` (`App.tsx:46`) and `/release-notes` (`App.tsx:52`, reached by clicking the version chip `TitleBar.tsx:40-46`) have no nav presence or breadcrumb. Page titles also disagree with nav labels (nav 대시보드, page 장치 목록 `DashboardPage.tsx:102`).
- Labels are subsystem nouns: 시리얼, 서버, 백엔드. Two "settings" pages and two "monitors".

Why it hurts: seven flat destinations for an app whose daily job is two screens. The operator has to know the architecture (serial vs backend vs ops autosync — the last was removed in 2cb5840) to guess where 매장 등록 or 운영시간 live. The renewal's P1 only "added text labels to the four rail icons" (`renewal-plan.md` §5 P1) and explicitly deferred mode separation (§4.1 item 7 "후순위").

#### 1.2 The dashboard → device-detail path is invisible

Evidence
- `routes/dashboard/DeviceCard.tsx:125-130`: the only navigation control is `<Link to={`/devices/${device.id}`}>` wrapping the name (`text-xs text-muted`) and the status word. Root `<article>` (`:110-117`) has no `onClick`, `role` or `tabIndex`; the doc comment `:34-41` states this is deliberate ("The only navigation control is the name/status `<Link>`").
- Hover affordance is `hover:underline` only. No chevron, no "상세" button (removed in P2 together with the nested `role=button`), no double-click, no keyboard route (Space = play/pause `useSpacePlayPause.ts`, Esc = stop-all `StopAllButton.tsx:26-39`).
- `MissingDeviceCard.tsx` has no link at all, so a missing device cannot be inspected.
- Other entry points to `/devices/:id`: prev/next inside the detail header (`DeviceHeader.tsx:91,100`) and a typed hash URL. That is all.

Why it hurts: the detail page owns the motor grid, the relay power control, the file editor and motion file transfer. The GUI test's "clicking the card did nothing" is the expected behaviour of the current code, and it hides most of the product.

#### 1.3 Device-detail tabs are named by implementation, not by what the operator wants

Evidence
- `DeviceDetailPage.tsx:16-24` → tabs `overview / power / files / motion`, labelled 재생 / 전원 / 파일 / 모션 (`ko.json:138-141`).
- 재생 (`:89-97`) = `FileInfoCard` + `MotorGrid` (per-motor sliders, polling toggle and interval `MotorGrid.tsx:56-83`) + sticky transport bar. Motor sliders are a commissioning tool, not a playback control.
- 모션 (`MotionTab.tsx:83-89`) = motion **file transfer** (장치에서 받기 / 장치로 보내기). The name reads as motion control.
- 파일 (`FilesTab.tsx`) = raw device filesystem tree + `textarea` editor + verify. Two file tabs with different rules.
- Dead keys `DeviceDetail_Tab_Terminal` (`ko.json:142`) and `DeviceDetail_Tab_Logs` (`:184`) are unreferenced in `app/src` — more tabs were planned on the same axis.
- Header (`DeviceHeader.tsx:107-164`) shows 주소, firmware/protocol version and three badges; useful for role C, noise for role A.

Why it hurts: the operator's questions are "what is it playing, how do I change the file, is power on, is something wrong". Today "change the file" is split across 파일 and 모션, and "is something wrong" lives in 전원's error box (`PowerTab.tsx:224-252`) and in the 재생 tab's motor tiles.

#### 1.4 The dashboard is a merge viewer, not an operations overview

Evidence
- Header: 장치 검색 / 검색 결과를 저장 목록으로 저장 / 저장 목록 편집 (`DashboardPage.tsx:103-117`) — three equally weighted buttons, two of which are setup tasks (capture 01).
- `DeviceSourceSummary.tsx` prints `저장 {{saved}} · 검색 {{scanned}} · 일치 {{both}} · 누락 {{missing}} · 추가 {{extra}}` (`ko.json:257`) whenever a saved list exists; every card wears a 저장+검색 / 검색 badge (`DeviceCard.tsx:132-139`). These are `lib/deviceMerge.ts` internals (`DeviceSource = "saved" | "scan" | "both"`).
- Eight identical cards (capture 01): same status word, same `0000 / 00:10`, same yellow "재생할 파일 없음" (`DeviceCard.tsx:158-163`, `--conn-caution-fg`), same 재생/정지/전원 OFF. Nothing varies, so nothing can be scanned. The card never shows which motion file is loaded (`DeviceDto` has `motionDataCount`, `motionTotalTimeMs`, `motionCreatedAt` but no name is rendered).
- No site-level line: how many playing / stopped / no-response, whether the backend sync is on, whether the store is inside operating hours (the Rust side already runs `dashboard_sync`, `ops_autosync` and remote power over SSE — `src-tauri/src/background.rs:26-39, 213`; *superseded: `ops_autosync` was removed in 2cb5840, the Rust side no longer writes operating hours on its own*).

Why it hurts: role A needs "all good?" in three seconds. The screen answers "here are 11 rows of a merge result and the list-management toolbar".

#### 1.5 Status is spread over four surfaces with four vocabularies

Evidence
- Title bar (`TitleBar.tsx:49-64`): `port · baud` trigger, error text, 장치 n/n, 오류 n, `TimeSyncBadge` (label + zone + clock + offset — the widest element, yellow whenever NTP is not synced, which is the normal state in capture 01–12), 전체 정지.
- Sidebar block (`AppShell.tsx:64-80`, `RailIndicators.tsx`): plug icon, "Serial 수신/송신" 180 ms blink dots, "Server 오프라인/송신/수신" dots. The Server column is a `<button>` that navigates to `/settings/backend` with `autoRun: true` (`RailIndicators.tsx:51-57`) — a status readout that is secretly a navigation + action.
- 서버 모니터 (`ServerMonitorPage.tsx:38-51`): 연결 상태 again, counters, and the same `ConnectionTestSteps` component.
- 백엔드 설정 (`backend-settings/index.tsx:54`): `ConnectionTestSection` again, under the connection card.
- 설정 › 통신 설정 (`CommunicationSection.tsx:251`): a third time-sync readout (`TimeSyncCard`).

Why it hurts: "왜 서버가 오프라인?" has three places to look and two to run the test from. The blink dots are developer telemetry (the checklist itself admits the active/idle state is colour-only, `checklists/dark-mode-and-status-color.md` "180ms 펄스 점").

#### 1.6 Setup, diagnostics and developer toggles share the operator's screens

Evidence
- 설정 (captures 04–05): 응답 타임아웃, 주기 PING, PING 주기, 스캔 범위, 국가 코드, 시간대, **페이로드 미리보기 with hex bytes** (`CommunicationSection.tsx:243-249`), 시간 동기화 상태 card, then 화면 모드, 언어, "시리얼 모니터 › 열기" (a nav link inside settings, `AppSection.tsx:114-121`), "가상 트래픽 끔" (serial-monitor demo feed, `AppSection.tsx:123-129`). The two most prominent buttons on the page are 설정파일 폴더 열기 / 설정파일 열기 (`settings/index.tsx:22-45`).
- 백엔드 설정 (captures 10–11): `ko.json:283-308` are English in the Korean file ("Country Code", "Sync Interval Seconds", "PC Name", "Software Version", "Store ID", "Store Country Code", "PC ID"); `LocalPanel.tsx:59-65` makes Software Version an editable text box; the identifier fields duplicate what the cascade on the left already selects.
- 서버 모니터 (capture 09): "데모 트래픽 추가" button (`server-monitor/Toolbar.tsx:55-61`).
- 운영시간 (capture 12): "Backend store id is not selected." comes raw from `src-tauri/src/commands/ops.rs:278`; chips "SERVER · UI" / "DEVICE" (`ServerPane.tsx`, `DevicePane.tsx:54-56`); its own 장치 ID 범위 inputs (`DevicePane.tsx:61-80`) that ignore the dashboard's device list.
- Device ID range is entered in three independent places: 설정 › 스캔 범위 (`CommunicationSection.tsx:187-211`), 장치 검색 dialog (`ScanDialog.tsx:150-177`, seeded from settings but editable), 운영시간 › 장치 ID 범위.

Why it hurts: every screen makes the operator decide "is this for me?", and the mixed languages make the product look unfinished — which is what "UI 마음에 안 들어" sounds like in practice.

#### 1.7 Server setup is scattered across three pages with no onboarding

Evidence
- API key: boot modal (`useBackendApiKeyBoot.ts`, `ApiKeyPromptDialog.tsx`) or 백엔드 설정 › 서버 접속 정보 수정 (`backend-settings/ConnectionSection.tsx:47-104`).
- Store/PC registration: 백엔드 설정 › 서버 선택 cascade → 등록 마법사 열기, disabled until a country is chosen; the only guidance is the hint `BackendRegistration_CountryCodeHint` (capture 10).
- Object mapping: 백엔드 설정 right column (`MappingList`).
- Operating hours: separate page, errors in English when store id is empty.
- Verification: 서버 모니터 or 백엔드 설정 connection test, or the rail dot.

Why it hurts: role B does this once per store and will not remember the order. A linear flow (connect → scan → save list → server → hours → verify) exists implicitly in the code but nowhere in the UI.

#### 1.8 Flat visual hierarchy (lower priority — tokens were already reworked)

Evidence
- Every section is the same `rounded-lg border` box: dashboard cards, settings sections, backend panels, ops panes. The sidebar's four lower links are `text-xs opacity-70`; the title bar is `text-xs` throughout.
- Capture 01: five identical cards per row, then empty space; capture 10: two columns of boxed forms with the 저장 button floating top-right.
- The clock badge is the most visually dominant chip in the title bar and carries a permanent yellow state.

Why it hurts: nothing says "start here". A control console (the references the plan itself chose: PolyScope, Companion, Home Assistant) reads top-down: site state → units → one unit.

### 2. Users, tasks, and where the IA fails them

See the Korean table above for the three roles. The mismatch, task by task:

| Task (role) | Lives today | Screens touched |
|---|---|---|
| "Is everything running?" (A) | Dashboard cards, title bar 장치 n/n | 1, but no answer — must read 8 cards |
| Play / stop one device (A) | Card buttons, detail transport bar | 1 — fine |
| Stop everything (A) | Title bar 전체 정지, Esc | 1 — fine, keep |
| Power-cycle one device (A) | Detail › 전원 | 2, and the entrance to detail is hidden |
| Why is device 03 not responding? (A) | Dashboard banner + MissingDeviceCard (no link), 시리얼 모니터 for the real answer | 2–3 |
| Change the motion file on a device (B) | Detail › 모션 (transfer), then 재생 tab for info | 3 |
| New store: connect, scan, name devices (B) | 설정 (baud, range) + title-bar panel (port) + dashboard (검색, 저장 목록 편집) | 3 |
| New store: register with backend (B) | Boot modal + 백엔드 설정 (3 cards) + 운영시간 | 3 |
| Set operating hours (B) | 운영시간 (its own device range) | 1, but needs store id from 백엔드 설정 first |
| Why is the server offline? (C) | Rail dot → 백엔드 설정 autoRun, or 서버 모니터 | 2 |
| Watch the wire (C) | 시리얼 모니터 (or 설정 › 열기) | 1 — fine |
| Tune timeouts / ping (C) | 설정 › 통신 설정 | 1, but sits among A's settings |

Pattern: role A tasks are 1–3 screens with a hidden door; role B tasks are 3 screens with no order; role C tools are promoted to top-level nav.

### 3. Proposed IA

#### 3.1 Sitemap

```
현황  /dashboard                      ← default route; the only screen role A needs most days
  ├─ 요약 줄: 재생 n · 정지 n · 응답 없음 n · 전원 OFF n · 서버 동기화 ● · 운영시간 상태
  ├─ 장치 타일 그리드 (whole tile = link; 재생/정지 stay as buttons)
  └─ 장치 상세  /devices/:id          breadcrumb "현황 › 03 Device 3", prev/next kept
        ├─ 재생      transport bar + current file name/duration + "파일 바꾸기 →"
        ├─ 전원      PowerTab unchanged (regression-forbidden area)
        ├─ 파일 관리  motion files first (today's 모션 tab); "장치 파일 (고급)" disclosure holds today's 파일 tab
        └─ 점검      MotorGrid + 주소/펌웨어/프로토콜 + error box + "시리얼 모니터에서 이 장치 보기"
설정  /setup                           one page, section tabs (no nested routes → one nav highlight)
  ├─ 연결        port/baud/auto-connect (ConnectionPanel contents), scan range (single source), saved device list editor + names
  ├─ 매장·서버   API key, store/PC cascade + registration wizard, object mapping, sync on/off + interval
  ├─ 운영시간    today's page, device range removed (uses the saved list)
  └─ 앱         theme, language, country/time zone, update & release notes
진단  /diagnostics                     one nav entry, visually secondary
  ├─ 연결 상태   serial (port, RX/TX counters), server (online, last success/failure, 10-step test — the only place), time sync (NTP state, 지금 동기화)
  ├─ 시리얼 모니터  unchanged (tabs 시리얼/패킷/COM Raw, 새 창)
  ├─ 서버 트래픽   today's server monitor list + counters
  └─ 고급        response timeout, ping interval, payload preview, demo/virtual traffic, open settings file/folder
```

#### 3.2 What moves where

| Today | Proposed | Note |
|---|---|---|
| 설정 (3 sections) | 설정 › 연결 / 앱, 진단 › 고급 | timeout/ping/payload/demo → 고급 |
| 백엔드 설정 | 설정 › 매장·서버 | translate labels; drop editable Software Version (read-only) |
| 운영시간 동기화 | 설정 › 운영시간 | device range from saved list |
| 서버 모니터 | 진단 › 연결 상태 (status + test) and 진단 › 서버 트래픽 (list) | one connection test, one place |
| 시리얼 모니터 | 진단 › 시리얼 모니터 | unchanged |
| Sidebar plug + Serial/Server dots | removed; title-bar chips | serial chip = port·baud, server chip = online/offline, clock chip = time only |
| Dashboard 저장 목록 buttons | 설정 › 연결 (editor) + a ⋯ menu on the dashboard for "검색 결과를 저장 목록으로" | 장치 검색 stays primary |
| Dashboard merge summary line | only the missing banner, only when missing > 0 | badges removed from cards |
| API key boot modal | first-run wizard (설정 › 연결 → 매장·서버) | never on a configured PC |
| Release notes via version chip | 설정 › 앱 › 업데이트 (chip stays as a shortcut) | — |

#### 3.3 Shell

- Sidebar: three entries at one size (현황, 설정, 진단). 진단 can be visually de-emphasised (bottom, muted) but must not be a different component type than the others.
- Title bar, left to right: 전체 정지 (keep), port chip, 장치 n/n, 오류 n (red only when > 0), server chip, clock. Clicking server/clock chips opens 진단 › 연결 상태. The `ConnectionPanel` dropdown stays attached to the port chip.
- Breadcrumb line under the title bar for detail pages ("현황 › 03").

#### 3.4 Dashboard → device flow

1. Tile shows: name (large), status word, current file name + remaining time, power badge, 재생/정지. Warning line only for a real problem (오류, 응답 없음, 파일 없음 **while scheduled to play**).
2. Whole tile is a link (overlay `<a>` or `onClick` on the article with `stopPropagation` on the buttons — pick the pattern that keeps the P2 test "no nested button roles" green). Visible "상세 ›" chevron at bottom-right. Enter on a focused tile opens it; Space keeps play/pause.
3. Detail opens on 재생 with the transport bar and the file name; "파일 바꾸기" jumps to 파일 관리 with the push section focused.
4. Back = breadcrumb or Backspace/Alt+←; prev/next kept.
5. 응답 없음 tiles (incl. today's `MissingDeviceCard`) link to 점검 with a "다시 검색 / 핑" action.

### 4. Alternatives and tradeoffs

| | A. Three-mode shell (recommended) | B. Single console + drawers | C. Minimal regroup |
|---|---|---|---|
| Shape | 현황 / 설정 / 진단; detail stays a page | one route; detail as right drawer; settings & diagnostics as sheets | keep 7 routes; sidebar group headers; renames; card click |
| Role A surface | 2 screens | 1 screen + drawer | still 7 destinations, grouped |
| Fixes 1.1–1.8 | all | 1.1, 1.2, 1.4, 1.5, 1.8; 1.3/1.6/1.7 partially | 1.1 (partly), 1.2, 1.3, 1.6 (partly), 1.8 (partly) |
| Risk | route/i18n churn; muscle memory for 백엔드 설정 / 운영시간 moves; needs an "advanced" decision | at 1280×800 the motor grid and file editor are cramped in a drawer; deep links lost; PowerTab must stay a full-height surface | leaves status in 4 places and setup in 3 pages |
| Effort | ~1–2 weeks incl. tests | ~2 weeks, larger refactor of detail tabs | 1–2 days |
| Reference | PolyScope (modes), QLab show/edit | Companion, Home Assistant tile + more-info | — |

Recommendation: do C first (it is a strict subset of A and ships this week), then A. Do not do B: the detail page's four tabs need the full width, and the relay control is a regression-forbidden full-page surface.

### 5. Quick wins vs structural changes

Quick wins — each ≤ 1 day, frontend only, no Rust, existing tests stay green:

| # | Change | Files |
|---|---|---|
| Q1 | Whole DeviceCard clickable + "상세 ›" chevron; Enter opens detail | `routes/dashboard/DeviceCard.tsx` (+ test) |
| Q2 | Sidebar group headers 운영 / 설정 / 진단; `end` on `/settings` NavLink; one text size | `shell/AppShell.tsx` |
| Q3 | Renames: 백엔드 설정 → 매장·서버 설정, 모션 → 모션 파일, 파일 → 장치 파일 (고급); move `MotorGrid` from 재생 to a new 점검 tab | `routes/device-detail/DeviceDetailPage.tsx`, `i18n/ko.json`, `en.json` |
| Q4 | Translate `ko.json:283-308`; route `ops.rs:278` through an i18n key on the frontend (match on a code, not the string) | `i18n/ko.json`, `routes/operating-hours/ServerPane.tsx` |
| Q5 | "고급" disclosure in 설정 hiding 페이로드 미리보기, 가상 트래픽, 설정파일 열기; hide "데모 트래픽 추가" behind the same flag | `routes/settings/*`, `routes/server-monitor/Toolbar.tsx` |
| Q6 | Dashboard: 저장 목록 buttons into a ⋯ menu; merge summary only when missing > 0; drop per-card source badges; show file name on the card if the DTO carries it (else duration only) | `routes/dashboard/DashboardPage.tsx`, `DeviceCard.tsx` |
| Q7 | Clock chip = time only; "PC 시계 사용 중" as dot + tooltip | `shell/TimeSyncBadge.tsx` |
| Q8 | One connection test: remove `ConnectionTestSteps` from `ServerMonitorPage` (keep in backend settings until 진단 exists) | `routes/server-monitor/ServerMonitorPage.tsx` |

Structural — route/store changes, multi-day:

| # | Change | Touches |
|---|---|---|
| S1 | `/setup` page with section tabs; fold 설정 + 백엔드 설정 + 운영시간 + saved-list editor into it | `App.tsx`, new `routes/setup/*`, nav |
| S2 | `/diagnostics` with a new 연결 상태 page that replaces `RailIndicators`, `StatusPanel` and `TimeSyncCard`; serial monitor and server traffic move under it | `App.tsx`, `shell/*`, `routes/diagnostics/*` |
| S3 | Dashboard summary strip from `deviceStore` + `operatingHoursStore` + `trafficStore` selectors | `routes/dashboard/*`, `lib/` |
| S4 | Detail tabs 재생 / 전원 / 파일 관리 / 점검 (파일 관리 merges `FilesTab` + `MotionTab`) | `routes/device-detail/*` |
| S5 | First-run wizard replacing the API-key boot modal | `shell/useBackendApiKeyBoot.ts`, new wizard |
| S6 | Single device-ID-range source (settings) consumed by scan dialog and ops page; ops device list = saved list | `ScanDialog.tsx`, `operatingHoursStore.ts`, `DevicePane.tsx` (Rust `ops` commands may need the id list instead of a range) |

### 6. How device detail is reached in code (for the record)

- Route: `App.tsx:46` `<Route path="/devices/:deviceId" element={<DeviceDetailRoute />} />` → `routes/device-detail/index.tsx` → `DeviceDetailPage`.
- Entry 1: `routes/dashboard/DeviceCard.tsx:125` `<Link to={`/devices/${device.id}`} className="min-w-0 hover:underline">` around the name and status word only.
- Entry 2: `routes/device-detail/DeviceHeader.tsx:91,100` prev/next (`deviceStore.order`).
- No entry from: the card root (`DeviceCard.tsx:110-117`, by design per `:34-41`), the 재생/정지 buttons, the power badge, `MissingDeviceCard`, the sidebar, or any shortcut.

### 7. Open questions for HoSick

1. Does store staff ever touch ACC, or is it HoSick + remote backend only? (Decides how far 진단 should be hidden.)
2. Is daily playback driven by the schedule/backend (SSE power; *ops autosync no longer exists since 2cb5840*) rather than manual 재생? If so the dashboard's primary verb is "confirm", not "play".
3. Should 전체 정지 stay in the title bar (recommended) or move onto the dashboard summary strip?
4. Is the device filesystem editor (today's 파일 tab) still needed by anyone but developers? If not it belongs in 진단, not in device detail.
