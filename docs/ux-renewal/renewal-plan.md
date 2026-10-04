# ACC(Animatronics Control Center) UX 평가 및 리뉴얼 계획

- 대상: `app/src` (Tauri 2 + React + Tailwind v4), 브랜치 `feature/acc-protocol`, HEAD `675c526` 기준
- 작성일: 2026-10-03
- 성격: 문서만. 앱 소스·프로토콜·`legacy-winui` 는 건드리지 않는다.

---

## 0. 범위, 방법, 그리고 이 문서가 못 한 것

### 0.1 확인한 것

- `app/src` 의 shell(`AppShell`, `TitleBar`, `ConnectionPopover`, `RailIndicators`), dashboard(`DashboardPage`, `DeviceCard`, `ScanDialog`, `TimeSyncBadge`), device-detail(`DeviceDetailPage`, `DeviceHeader`, `MotionControlCard`, `MotorGrid`, `FileInfoCard`, `FilesTab/*`, `PowerTab/*`), settings(`index`, `ConnectionSection`, `CommunicationSection`, `AppSection`, `Field`), backend-settings 의 `ApiKeyPromptDialog`, serial-monitor(`SerialMonitorPage`, `Toolbar`, `StatusBar`, `TrafficRow`), 공용 프리미티브(`ui/button`, `ui/dialog`, `ui/select`, `ui/switch`, `SlideToUnlock`, `Toaster`, `ErrorBoundary`, `SegoeFluentIcon`), `app.css` 토큰, `i18n/ko.json`, `lib/color.ts`, `lib/status.ts`, `ipc/invoke.ts`, `stores/deviceStore.ts`, 부팅 훅(`useBackendApiKeyBoot`, `useLastPortAutoConnect`, `useGlobalErrorHooks`).
- 실제 화면: 이 Linux 호스트 `DISPLAY=:5` 에 떠 있는 ACC v1.1.17 을 같은 날 다른 세션이 캡처한 이미지(`/tmp/computer-use/*.webp`). 그중 5장을 `current/` 에 복사해 아래에 임베드했다. `/tmp/ttyVD0`(VD 가상 장치, `/workspace/vd`)에 연결된 상태로 Device 1/2/3 이 `Stopped` 로 보인다.
- VD 쪽 맥락: `/workspace/vd/README.md` (읽기 전용).

### 0.2 못 한 것 (정직하게)

| 항목 | 상태 | 이유 |
|---|---|---|
| 지시문에 적힌 스크린샷 2장(`/home/box/agent-data/.../*.webp`) | **열지 못함** | 샌드박스 읽기 권한 거부. 대신 같은 화면을 찍은 `/tmp/computer-use` 캡처를 사용했다(내용은 지시문 설명과 일치: 장치 3개 대시보드, API 키 대화상자). |
| 창 직접 조작·추가 캡처 | **못 함** | `xwininfo`/`xwd`/`import` 가 승인 대기로 막힘. 장치 상세 페이지는 캡처가 없어 **코드만으로** 평가했다. |
| 온라인 커뮤니티 조사 | **못 함** | `WebSearch`/`WebFetch`/`curl`/`wget`/Python 네트워크가 전부 차단. §3 의 레퍼런스는 작성자의 사전 지식으로 쓴 것이고, **칭찬 인용문은 이 세션에서 한 건도 확인하지 못했다**. 각 절에 "확인 필요" 표식과 검증 절차를 남겼다. |
| 레퍼런스 스크린샷 다운로드 | **후속 완료(2026-10-03 10:21 KST)** | 작성 세션에서는 실패했으나, 오케스트레이터가 공식 문서/제품 페이지에서 5장을 `references/` 에 받아 임베드했다. 커뮤니티 칭찬 인용은 여전히 **확인 필요**. |
| 픽셀 측정, 대비비, 응답 시간, 사용성 테스트 수치 | **하지 않음** | 지시대로 측정하지 않은 값은 쓰지 않는다. 치수는 코드에 적힌 Tailwind 클래스 값만 인용한다. |

### 0.3 Linux 호스트에서 생기는 렌더링 차이 (평가에서 분리)

- Play 버튼의 아이콘이 네모(tofu)로 보인다. `components/SegoeFluentIcon.tsx:48-52` 가 Windows 전용 "Segoe Fluent Icons" 폰트를 선호하고 없으면 PUA 코드포인트가 빈칸으로 떨어지도록 의도한 것이다. Windows 실기에서는 정상 글리프가 나온다. 다만 **이 의존 자체가 리뉴얼 대상**이다(§2.5, §5 P0).
- 타이틀바 테마 선택기의 "Windows 설정 사용"(`i18n/ko.json:78`) 문구는 OS 와 무관하게 고정이다.

---

## 1. 현재 화면 인벤토리

### 1.1 대시보드 (장치 3대 연결)

![대시보드 — Device 1/2/3 Stopped](current/dashboard-3-devices.webp)

코드 대응: `routes/dashboard/DashboardPage.tsx`, `DeviceCard.tsx`.

- 좌측 네비: `대시보드`, `설정` 두 개의 텍스트 링크(`AppShell.tsx:35-48`). 하단 레일에 연결 버튼(플러그 아이콘), Serial/Server 활동 점 2개, 아이콘만 있는 링크 4개(시리얼 모니터, 서버 모니터, 백엔드 설정, 운영시간 동기화; `AppShell.tsx:55-96`).
- 카드: 고정 `h-[216px] w-[320px]`(`DeviceCard.tsx:37`), 좌측 5px 상태 바, 두 자리 ID, 이름, 상태 텍스트(`Stopped`), 우측에 Com/Relay/Play 점 3개, 하단에 `00:00 / 0 MOTORS / 00:10` 와 3px 진행 바, `Play` / `Details` 버튼.
- 우상단 시간 동기화 배지(`🟢 KR Korea 10:02:30 (UTC+09:00)`, `TimeSyncBadge.tsx:33-38`).
- 카드 3장 아래는 전부 빈 공간.

### 1.2 대시보드 (장치 없음)

![대시보드 — 장치 없음](current/dashboard-empty.webp)

빈 상태 안내가 없다(`DashboardPage.tsx:42-46` 는 `order.map` 만 렌더). 첫 실행 사용자는 "장치 검색" 버튼이 다음 행동이라는 것을 추론해야 한다.

### 1.3 장치 검색 대화상자 (진행 중)

![장치 검색 40%](current/scan-dialog-40pct.webp)

`ScanDialog.tsx`. 시작/종료 ID, 퍼센트, 진행 바, `검색 시작`(진행 중 비활성), `닫기`. 취소가 없고(코드 주석 `ScanDialog.tsx:21-23`, WinUI 원본도 동일) 닫아도 스캔은 끝까지 돈다. 대화상자 뒤의 대시보드에도 별도 indeterminate 바가 또 뜬다(`DashboardPage.tsx:40`).

### 1.4 설정 + 연결 팝오버

![설정 페이지와 연결 팝오버](current/settings-with-connection-popover.webp)

`routes/settings/*`, `shell/ConnectionPopover.tsx`. 설정은 `max-w-2xl` 한 열, 라벨 좌/컨트롤 우 정렬(`Field.tsx:6`). 팝오버는 레일 버튼 위로 뜨며(`ConnectionPopover.tsx:101`), 포트 선택 + 수동 경로 입력 + 가상 모드 + 연결/해제. 같은 기능이 설정 페이지 "연결 설정" 섹션에도 있다(보드 레이트·자동연결은 설정에만).

### 1.5 부팅 시 API 키 대화상자

![백엔드 API 키 대화상자](current/boot-api-key-dialog.webp)

`routes/backend-settings/ApiKeyPromptDialog.tsx`, `shell/useBackendApiKeyBoot.ts`. 키가 저장돼 있지 않으면 매 실행마다 대시보드 위에 모달로 뜬다. 버튼 3개 중 `나중에` 와 `API 키 없이 시작` 은 **둘 다 `onClose` 만 호출**한다(`ApiKeyPromptDialog.tsx:80-85`) — 동작 차이가 없다.

### 1.6 장치 상세 (캡처 없음 — 코드 기준)

`routes/device-detail/*`. 헤더(뒤로, ID, 이름, 모션 상태 pill, Addr, Com/Relay/Play 점 패널) + 탭 3개(개요/제어/파일).

- 개요: 좌 380px 열에 모션 제어 카드(타임라인 슬라이더, 중앙 큰 Play, 양옆 Stop/Pause, Play 아래 Repeat) + 파일 정보 카드, 우측 모터 그리드(폴링 토글/주기/새로고침, 모터 타일별 슬라이더).
- 제어(= Power 탭): 릴레이 상태 히어로(`OFF`/`ON` 큰 글자, 부하/상태, 계측 4칸은 전부 `—` 고정 — `Metrics.tsx:16-21`), 밀어서 잠금 해제 → 15초 자동 재잠금 → `전원 차단(OFF)` / `전원 인가(ON)` 버튼(해제 + 현재 상태 반대일 때만 활성, `PowerTab.tsx:189-215`), 에러 클리어 박스, 경고 배너.
- 파일: 좌 300px 파일 트리, 우 편집기(`textarea`) + 검증/장치에 저장(잘린 읽기면 저장 차단).

### 1.7 시리얼 모니터 (캡처 없음 — 코드 기준)

`routes/serial-monitor/*`. 한 줄 툴바에 일시정지/지우기/필터/자동스크롤/가상 트래픽/검색/이전/다음/전체 복사/저장/새 창 — 11개 컨트롤(`Toolbar.tsx:69-133`), 탭 3개(시리얼/패킷/COM Raw), 18px 고정 높이 가상화 행, 하단 TX/RX/Total 카운터와 LIVE 배지.

---

## 2. 현재 평가

점수는 **5점 정수 척도**의 정성 평가다(1 = 운영에 지장, 3 = 쓸 수 있음, 5 = 레퍼런스급). 소수점은 쓰지 않는다. 모든 근거는 화면 캡처 또는 `파일:행` 으로 특정한다.

### 2.1 편의성 — 3/5

잘 된 점

- 연결이 두 군데(레일 팝오버, 설정)에서 되고 상태가 `connectionStore` 로 공유된다(`ConnectionSection.tsx:19-22` 주석). 포트 경로 직접 입력(`ConnectionPopover.tsx:136-143`)은 Linux/pty 운영에 실용적이다.
- 마지막 포트 자동연결 → 설정 범위 자동 스캔(`useLastPortAutoConnect.ts:29-57`)이 있어 재실행 시 손이 덜 간다.
- 테마가 재시작 없이 바뀐다(`AppSection.tsx:21-25`).

문제

- **빈 상태 안내 없음**(§1.2). 장치 0대 화면이 아무 말도 하지 않는다.
- **스캔은 모달 + 취소 불가 + 닫기 가능**(§1.3). "닫기"를 눌러도 백그라운드에서 끝까지 돌고, 대시보드는 그동안 두 번째 진행 바만 보여준다. 스캔 결과가 그리드를 **통째로 교체**하므로(`deviceStore.ts:60-80`) 스캔 중 카드가 사라졌다 돌아온다.
- **부팅 모달이 매번 뜬다**(§1.5). 백엔드를 쓰지 않는 매장 PC 에서도 매 실행 한 번 클릭이 강제된다. "나중에"와 "API 키 없이 시작"이 같은 동작이다.
- 테마 선택기가 타이틀바(`TitleBar.tsx:47-58`)와 설정(`AppSection.tsx:55-67`) 두 곳에 있다. 타이틀바 자리는 운영 상태(연결/장치 수/정지)에 더 어울린다.
- 레일 하단 아이콘 4개는 `title` 툴팁에만 이름이 있다(`AppShell.tsx:60-61` 등). 호버 전에는 무엇인지 알 수 없다.

### 2.2 접근성 — 2/5

잘 된 점

- 컨트롤마다 `aria-label` 이 붙어 있다(팝오버, 스위치, 셀렉트, 슬라이더 등). `Switch` 는 `role="switch"`+`aria-checked`(`switch.tsx:15-17`). 네이티브 `<select>`/`<input type=range>` 를 써서 키보드 기본 동작이 살아 있다.
- 슬라이드-투-언락이 `role="slider"` 와 `aria-valuenow`, 힌트에 `aria-live="polite"` 를 갖췄다(`SlideToUnlock.tsx:164,175-180`).
- 상태 색이 WinUI 브러시와 1:1 토큰화돼 있어(`app.css`, `lib/color.ts`) 나중에 대비 조정을 한 곳에서 할 수 있다.

문제

- **모달에 키보드 처리가 없다.** `ui/dialog.tsx:16-38` 에 Escape 닫기, 포커스 트랩, 초기 포커스, `aria-labelledby` 가 없다. 팝오버도 바깥 `mousedown` 만 감지한다(`ConnectionPopover.tsx:46-55`). 코드 전체에서 `Escape`/`focus-visible` 문자열이 검색되지 않는다.
- **중첩 인터랙티브**: 카드 전체가 `role="button" tabIndex=0` 이면서(`DeviceCard.tsx:27-30`) 안에 `Play`/`Details` 버튼이 또 있다. 스크린리더는 버튼 안의 버튼을 안정적으로 읽지 못하고, 카드에 포커스를 둔 채 Space 를 누르면 상세로 이동한다(`DeviceCard.tsx:31-35`).
- **슬라이더가 키보드로 커밋되지 않는다.** 모션 seek 와 모터 위치 모두 `onChange` 는 로컬 미리보기만 하고 `onPointerUp` 에서만 전송한다(`MotionControlCard.tsx:81-84`, `MotorGrid.tsx:131-138`). 화살표 키로 값을 바꿔도 장치에 가지 않는다.
- **상태 전달이 색 점 하나에 의존**: 카드의 Com/Relay/Play 는 7px 점(`DeviceCard.tsx:134`)이고 `aria-hidden` 이다. 텍스트 대체가 없어 색각 이상·스크린리더 모두에게 상태가 전달되지 않는다. Relay OFF 와 Play Idle 은 같은 `--conn-neutral` 회색이라 캡처에서도 구분되지 않는다.
- **작은 글자**: `text-[10px]`(`MotorGrid.tsx:107,121`), `text-[11px]`(`DeviceCard.tsx:69,77`, `DeviceHeader.tsx:59`). 매장 현장 모니터에서 읽기 어렵다(측정값 아님, 코드 값 인용).
- 설정 `Field` 의 라벨이 `<label htmlFor>` 가 아니라 `<span>` 이다(`Field.tsx:7`). 컨트롤의 `aria-label` 로 보완은 되지만 라벨 클릭으로 포커스가 가지 않는다.
- 토스트가 `role="alert"` 로 5초 뒤 사라진다(`Toaster.tsx:5,47`). 읽기 전에 사라질 수 있고, 다시 볼 방법이 없다.
- `prefers-reduced-motion` 처리가 없다(검색 결과 0건). 셔머 애니메이션(`app.css:255-266`)이 무조건 돈다.

### 2.3 난이도(학습·조작 난도) — 3/5

- 핵심 흐름(연결 → 검색 → 카드 → Play)은 직선적이고, 설정 항목이 3개 섹션 20개 안팎으로 과하지 않다.
- 그러나 **용어가 한/영 혼재**다: `Stopped`, `Play`, `Details`, `MOTORS`, `Com/Relay/Play`, `Addr` 가 i18n 을 거치지 않고 하드코딩돼 있다(`DeviceCard.tsx:79,122`, `DeviceHeader.tsx:53`, `lib/status.ts:23`). 한국어 UI 안에서 영어 상태어가 섞여 학습 비용이 생긴다.
- "제어" 탭이 실제로는 **전원 릴레이** 탭이다(`ko.json:120` `DeviceDetail_Tab_Power: "제어"`). 모션 제어는 "개요"에 있다. 이름과 내용이 어긋난다.
- 연결 팝오버에는 "가상 모드"가 있는데, VD README 가 강조하듯 가상 모드를 켜면 실제 와이어로 바이트가 안 나간다. 토글 하나로 "진짜 장치 vs 내부 픽스처"가 바뀌는데 설명 문구가 팝오버에는 없다(설정에는 `VirtualMode_Desc.Text` 키가 있으나 `ConnectionSection.tsx` 는 쓰지 않는다).
- 시리얼 모니터 툴바 11개가 그룹 없이 한 줄이다(§1.7).

### 2.4 안정성(오류 안전망·상태 일관성) — 4/5

잘 된 점

- 라우트 단위 `ErrorBoundary`(셸은 살아남음, `ErrorBoundary.tsx:12-18`) + `window.onerror`/`unhandledrejection` 훅(2초 중복 접기, `useGlobalErrorHooks.ts:5,20-29`) + Rust 패닉 훅. 삼중 안전망이다.
- IPC 실패는 중앙에서 토스트하고 다시 던진다(`ipc/invoke.ts:12-18`). 무음 `catch {}` 를 의도적으로 걷어냈다.
- 전원 안전 로직이 UI 와 Rust 양쪽에 있고, UI 는 "편의일 뿐 권한이 아니다"라고 명시한다(`PowerTab.tsx:38-47`). 파일 저장은 잘린 읽기면 토큰이 없어 서버가 거부한다(`FileEditor.tsx:9-13`).
- 모션 제어 실패 시 "다음 폴링이 현실과 맞춘다"(`deviceStore.ts:38`) — 낙관적 UI 를 쓰지 않아 상태가 어긋나지 않는다.

문제

- **낙관적 UI 가 없는 대신 피드백도 없다.** 카드 `Play` 를 누르면 응답이 올 때까지 버튼이 그대로다(`DeviceCard.tsx:94-113` 에 pending 상태 없음). 2초 타임아웃(`ResponseTimeout` 기본 2.0s, `CommunicationSection.tsx:44`) 동안 사용자는 두 번 누를 수 있다.
- 스캔이 그리드를 통째로 교체한다(§2.1). 응답이 늦은 장치는 **사라진다**. 운영 중 재스캔은 위험하다.
- 토스트가 raw 에러 문자열이다(`invoke.ts:14`). 사용자가 할 수 있는 다음 행동(재연결, 재시도)이 없다.

### 2.5 디자인(세련된 모던) — 2/5

- 토큰 체계는 있으나 **의미 토큰이 아니라 WinUI 브러시 이름의 1:1 복제**다. `app.css` 에 `--relay-power-off-hover-border` 같은 변수가 60개 이상이고, 호버/프레스 색을 `!important` 로 덮는다(`app.css:273-295`). 디자인을 바꾸려면 변수 수십 개를 동시에 손봐야 한다.
- 캡처에서 보이듯 **위계가 평평하다**: 카드 테두리, 버튼 테두리, 섹션 테두리가 전부 같은 `--border` 한 톤. 강조색은 `--primary` 파랑 하나뿐이고 네비 활성 상태와 Play 버튼, 토글이 같은 파랑을 쓴다.
- 아이콘 세 계열이 섞여 있다: lucide(네비·연결), Segoe PUA 글리프(Play/Stop/잠금), 유니코드 `⟳`(`ConnectionPopover.tsx:133`), 이모지 `🟢🟡`(`TimeSyncBadge.tsx:37`). 플랫폼에 따라 모양이 달라진다(§0.3).
- 320×216 고정 카드가 1280px 폭에서 3장 나란히 놓이고 나머지가 빈다(§1.1). 반응형 그리드가 아니다(`flex-wrap`).
- 다크 모드 토큰은 갖춰져 있다(`app.css:144-241`). 이건 자산이다.

### 2.6 정보 밀도 — 2/5

- 대시보드 카드 216px 안에 상태 1줄, 점 3개, 시간 2개, 모터 수, 진행 바, 버튼 2개. 그중 **운영자가 매 순간 보는 것(재생 중인가, 전원이 켜졌나, 에러가 있나)** 은 7px 점과 작은 글자다. 큰 글자는 "01" 장치 번호다.
- `hasError`(`DeviceDto.ts:7`) 가 카드에 전혀 표시되지 않는다. 상태 바 색이 `Fault` 로 바뀌는 것(`lib/color.ts:27-38`)이 유일한 단서다.
- 반대로 전원 탭은 `OFF` 를 `text-5xl` 로 보여주고 계측 4칸은 `—` 고정이다(`Metrics.tsx`). 실데이터 없는 칸이 화면의 상당 부분을 차지한다.
- 시리얼 모니터는 반대로 밀도가 높고(18px 행, 모노스페이스) 운영자가 아닌 개발자용이다. 이 대비 자체는 적절하다.

### 2.7 오류 복구 — 3/5

- 복구 수단은 있다: 라우트 재시도 버튼(`ErrorBoundary.tsx:48-55`), 에러 클리어(`PowerTab.tsx:245-251`), 포트 새로고침, 파일 새로고침.
- 그러나 **연결 끊김이 어디서도 크게 보이지 않는다.** 레일 플러그 아이콘 색(`ConnectionPopover.tsx:89-93`)과 설정 섹션 칩이 전부다. 대시보드 카드의 `Com` 점이 회색이 되지만 카드가 "응답 없음"이라고 말하지는 않는다.
- 연결 오류 문구는 팝오버 안 `text-xs` 한 줄(`ConnectionPopover.tsx:168`)이라 팝오버를 닫으면 사라진다.
- 스캔 실패는 토스트 한 번 뒤 빈 대시보드(`ScanDialog.tsx:55-60` 주석)다. "다시 검색" 유도가 없다.

### 2.8 모션 안전 affordance (Play/Stop, 전원) — 3/5

전원(릴레이)은 **좋다**. 밀어서 해제 + 15초 재잠금 + 상태 반대 버튼만 활성 + 탭 이탈 시 재잠금(`PowerTab.tsx:73-78`) + 경고 배너. 포인터 전용으로 둔 이유도 문서화돼 있다(`SlideToUnlock.tsx:42-43`). 이 블록은 리뉴얼에서 **회귀 금지 영역**이다.

모션은 **약하다**.

- 카드의 Play/Stop 이 **같은 버튼**이다(`DeviceCard.tsx:94-113`). 재생 중 상태가 바뀌는 순간 같은 자리에 반대 명령이 놓인다. Paused 는 라벨이 `Play` 라서(`lib/status.ts:23`) 일시정지 상태에서 Stop 을 카드에서 할 수 없다.
- 상세의 Stop 은 Play(`p-4`, 파랑 채움)보다 작은 외곽선 원형 버튼이고(`MotionControlCard.tsx:90-98,105`), 아이콘뿐이다. 긴급 정지의 시각적 무게가 재생보다 가볍다.
- **전체 정지(모든 장치 Stop)가 없다.** 장치 3대가 동시에 돌 때 운영자는 카드 3개를 각각 눌러야 한다. 프로토콜은 장치별 `MOTION_CTRL Stop` 만 있으므로(`deviceStore.ts:33-40`) UI 가 순차 호출로 제공해야 하고, 그 사실(순차·장치당 타임아웃)을 UI 가 밝혀야 한다.
- 전역 단축키가 없다(검색 결과 0건). 키보드 Space/Esc 로 정지할 수 없다.
- Play 가 "어느 파일을" 재생하는지 카드에 없다. 파일 정보는 상세 개요에만 있다.

### 2.9 오퍼레이터 속도 — 3/5

- 연결 → 검색 → 재생이 클릭 수 기준으로 짧다(팝오버 1클릭 + 연결 1클릭 + 검색 2클릭 + Play 1클릭). 자동연결·자동스캔이 켜져 있으면 실행만으로 카드가 뜬다.
- 느려지는 지점: (a) 매 실행 API 키 모달, (b) 장치 상세 ↔ 대시보드 왕복(헤더 뒤로 버튼만, 장치 간 이동 없음 — `DeviceHeader.tsx:30-37`), (c) 모터 폴링이 개요 탭에만 묶여 있어 탭 전환 시 재시작(`useMotorPolling.ts:50-67`), (d) 시리얼 모니터 검색이 Prev/Next 버튼 클릭(`Toolbar.tsx:114-119`).
- 실시간 상태는 Rust 폴링 이벤트로 밀려오므로(`useDeviceStatusEvents`) 새로고침 버튼을 누를 필요가 없다. 이건 빠르다.

### 2.10 점수 요약

| 축 | 점수 | 한 줄 근거 |
|---|---|---|
| 편의성 | 3 | 핵심 흐름은 짧으나 빈 상태·스캔·부팅 모달이 매번 마찰 |
| 접근성 | 2 | ARIA 라벨은 있으나 모달 키보드·중첩 버튼·슬라이더 커밋·색 전용 상태 |
| 난이도 | 3 | 구조는 단순, 한/영 혼재와 탭 이름 불일치 |
| 안정성 | 4 | 삼중 에러 안전망, 전원 이중 가드, 비낙관적 상태. 피드백 부재가 감점 |
| 디자인 | 2 | 브러시 복제 토큰, 평평한 위계, 아이콘 3계열 혼재, 고정 카드 |
| 정보 밀도 | 2 | 중요한 상태가 가장 작게, 빈 계측 칸이 가장 크게 |
| 오류 복구 | 3 | 복구 버튼은 있으나 끊김이 크게 보이지 않음 |
| 모션 안전 affordance | 3 | 전원은 모범, 모션은 Play/Stop 동일 버튼·전체 정지 없음 |
| 오퍼레이터 속도 | 3 | 자동연결·이벤트 푸시는 빠름, 모달·왕복이 느림 |

### 2.11 P6 재채점 (2026-10-04)

정수만 쓴다. 각 변경은 특정 P0–P5 커밋 **과** 그 커밋(또는 P6 자체)이 추가한 테스트로만 근거를 댄다. 근거를 댈 수 없는 축은 2026-10-03 기준 점수에 그대로 둔다. 측정값(응답 시간·클릭 수·대비비 등)은 여전히 없으므로 쓰지 않는다.

| 축 | 기준(2026-10-03) | P6 | 근거(커밋 + 테스트) |
|---|---|---|---|
| 편의성 | 3 | **4** | P2 `2b1f7bc` 빈 상태 3분기(`DashboardPage.test.tsx`), P4 `220b3b8` API 키 프롬프트 1회(`ApiKeyPromptDialog.test.tsx` "renders exactly two footer buttons, and API 키 없이 시작 writes the skip flag", `useBackendApiKeyBoot.test.tsx` "does not show the prompt when skipped, but still gates backend tasks on the real presence result"), P1 `a5ad539` 상태 바. |
| 접근성 | 2 | **4** | P0 `a57b898` `dialog.test.tsx`(Escape 닫기 / 초기 포커스 / Tab 순환 / 포커스 회수 4건), P2 `2b1f7bc` `DeviceCard.test.tsx` "the card root is a plain \<article data-device-card\> with no role or tabindex, and is not among the button roles", P3 `a5fd761` 슬라이더 키보드 커밋(`MotorGrid.test.tsx` "commits a position on a key that moves the thumb (onKeyUp)", `MotionControlCard.test.tsx` "commits a seek on a key that moves the thumb (onKeyUp, not onChange)"), P4 `220b3b8` `Field.test.tsx` htmlFor, P6 색 전용 상태 제거(이 단계의 새 테스트: `RailIndicators.test.tsx`, `TimeSyncBadge.test.tsx`). 5 를 주지 않는 이유: `ConnectionPanel` 에 Escape/포커스 트랩이 여전히 없고(`docs/ux-renewal/checklists/keyboard-only-path.md` §1 알려진 한계), 토스트가 자동으로 사라지며, 색 대비는 측정하지 않았다. |
| 난이도 | 3 | **4** | P4 `220b3b8` 용어 i18n 화 + 탭 이름(`ko.json` `DeviceDetail_Tab_Overview`="재생"/`DeviceDetail_Tab_Power`="전원", `DeviceHeader.test.tsx` 의 한국어 상태어 "통신"/"릴레이"/"재생"/"일시정지" 어서션), P5 `d58bf54` 툴바 3그룹 + 검색 Enter(`SerialMonitorPage.test.tsx` "moves the search hit with Enter and Shift+Enter"), 가상 모드 설명 문구 렌더(`ConnectionPanel.tsx` `VirtualMode_Desc.Text`). 잔여: `MotorGrid` 타일의 Error/OK/Position 영문(`MotorGrid.tsx:131,137`, P6 범위 밖으로 남김). |
| 안정성 | 4 | **4**(재확인, 변동 없음) | P2 `2b1f7bc` 의 pending 중복 클릭 차단(`DeviceCard.test.tsx` "ignores a second click while the first action is still pending, and disables both transport buttons")은 개선이지만, 스캔 그리드 통째 교체와 raw 에러 토스트(`ipc/invoke.ts`)가 그대로라 점수를 올릴 근거가 부족하다. |
| 디자인 | 2 | **3**(4 아님) | P0 `a57b898` 의미 토큰 + lucide 아이콘 교체, P2 `2b1f7bc` 반응형 그리드(`grid-cols-[repeat(auto-fill,minmax(280px,1fr))]`), `MotionControlCard.test.tsx` "renders Play/Stop using lucide icons while stopped, Pause once playing" / "renders Repeat Play using the lucide Repeat icon, not a hand-ported Unicode glyph". 4 를 주지 않는 이유: `PowerTab`/`SlideToUnlock` 이 회귀 금지 영역이라 Segoe PUA 글리프(`LOCK_GLYPH`/`UNLOCK_GLYPH`/`POWER_*_GLYPH`)가 남아 "아이콘 1계열" 기준에 미달하고, `--relay-*` 브러시 복제 변수도 그대로이며, Windows 실기 렌더는 이번 세션에서도 검증하지 못했다. |
| 정보 밀도 | 2 | **4** | P2 `2b1f7bc` 상태 한 단어 + 오류/응답 없음/재생할 파일 없음/전원 텍스트 배지(`DeviceCard.test.tsx` "renders 오류 when hasError is true", "renders 재생할 파일 없음 when motionDataCount is 0", "dims the card and shows 응답 없음 when isConnected is false, with no seconds text absent a lastSeenAt entry"), P3 `a5fd761` `Metrics` 가 `null` 반환(`PowerTab/Metrics.tsx`)으로 빈 계측 4칸 제거. |
| 오류 복구 | 3 | **4** | P1 `a5ad539` 끊김 시 상태 바 전체 offline(`TitleBar.test.tsx` "marks the operator status bar offline when the connection is disconnected"), P4 `220b3b8` 패널을 닫아도 상태 바에 오류 유지(`TitleBar.test.tsx` "shows the connection error on the status bar even while the panel is closed"), P2 `2b1f7bc` 미연결 빈 상태 CTA(`DashboardPage.test.tsx` "shows the not-connected empty state with a connect CTA when disconnected and no devices"). |
| 모션 안전 affordance | 3 | **4** | P1 `a5ad539` `stopAll` 순차 호출·실패해도 계속(`deviceStore.test.ts` "calls deviceMotionCtrl Stop for every id in order, continuing past a rejected id and counting it as failed") + Esc 확인(`TitleBar.test.tsx` "Escape opens the stop-all confirm dialog when none is open"), P2 `2b1f7bc` Play/Stop 분리 + pending 가드(`DeviceCard.test.tsx` "calls stopMotion with the device id from the Stop button", "ignores a second click while the first action is still pending, and disables both transport buttons"), `PowerTab.test.tsx` / `SlideToUnlock.test.tsx` 무수정 통과(P6 이 두 파일을 건드리지 않았음을 재확인). |
| 오퍼레이터 속도 | 3 | **4** | P3 `a5fd761` 장치 간 이동(`DeviceHeader.test.tsx` "navigates to the previous/next device in deviceStore.order"), P1 `a5ad539` Space 단축키(`useSpacePlayPause.test.tsx` "plays the focused card's motion on Space when focus is not in a form control"), P4 `220b3b8` 부팅 모달 1회(`useBackendApiKeyBoot.test.tsx`). 잔여: 모터 폴링이 탭 전환 시 재시작(`useMotorPolling.ts`, 손대지 않음). |

검증하지 못한 것: Windows 실기 렌더, 색 대비비, 응답 시간/클릭 수/사용성 테스트 — 전부 미측정이고, 위 표의 어떤 축도 이 세 가지로는 점수를 올리지 않았다. 어떤 축도 5점에 도달하지 않았다.

`docs/ux-renewal/current/*.webp` 는 2026-10-03 에 캡처한 **리뉴얼 이전(before)** 화면이고, **이후(after) 캡처는 없다**: 이 세션은 데스크톱이 없어 아무것도 캡처하지 못했고, 이미지 파일을 하나도 쓰지 않았다.

관련 체크리스트: [`checklists/keyboard-only-path.md`](checklists/keyboard-only-path.md), [`checklists/dark-mode-and-status-color.md`](checklists/dark-mode-and-status-color.md)

---

## 3. 레퍼런스 분석

> **확인 필요.** §0.2 대로 이 세션은 네트워크가 막혀 있었다. 아래 다섯 제품은 작성자의 사전 지식에서 "운영자 UI 로 평판이 높다"고 알고 있는 것을 골랐고, 각 제품의 UI 패턴 설명도 사전 지식이다. **인용문·링크는 하나도 가져오지 못했다.** 각 절의 "칭찬 출처" 는 *어디서 찾을지* 이며, 문서를 확정하기 전에 후속 작업자가 실제 글을 열어 링크 + 인용(또는 출처 있는 의역)으로 바꿔야 한다. 그 전까지 이 절은 **가설**이다. 검증 절차는 §3.7.

후보 중 제외한 것: TouchDesigner(노드 그래프 — 저작 도구이지 운영 콘솔이 아님), vMix(스위처 — 비디오 소스 전환이 중심이라 장치 제어와 거리가 있음), Ableton Live(세션 뷰의 클립 상태 피드백만 §4 에서 미세 패턴으로 차용).

### 3.1 QLab (Figure 53) — 공연 큐 재생 콘솔

- 어떤 프로그램: 극장 음향/영상/조명 큐를 한 목록으로 쌓고 `GO` 로 순서대로 실행하는 macOS 쇼 컨트롤.
- 눈여겨볼 UX 패턴(사전 지식):
  - 화면 전체가 **큐 리스트 하나**이고, 큰 `GO` 버튼이 왼쪽 위에 고정. 지금 실행 중인 큐와 다음 큐가 항상 보인다.
  - 큐 타입별 색, 깨진 큐(broken cue)는 빨간 표시로 재생 전에 드러난다.
  - **Show Mode / Edit Mode** 분리 — 공연 중엔 편집 UI 가 잠긴다.
  - 타임라인 진행 바가 큐 행 안에 그려진다.
- ACC 와의 관계: "지금 무엇이 돌고 있고 다음이 무엇인가"를 한 화면에서 보여주는 방식, 재생 전 사전 검증 표시, 운영/편집 모드 분리.
- 칭찬 출처(확인 필요): r/techtheatre, r/livesound 의 "QLab vs ..." 스레드, Figure 53 사용자 포럼(https://qlab.app/ 에서 링크). 검색어: `site:reddit.com/r/techtheatre qlab interface`.
- 이미지 (공식 문서):

![QLab 5 cue list](references/qlab-cue-list.png)

출처: [QLab 5 Documentation — The Workspace](https://qlab.app/docs/v5/fundamentals/workspace/) (`cue-list.png`).

### 3.2 Bitfocus Companion — 방송/이벤트 장비 버튼 콘솔

- 어떤 프로그램: Stream Deck 류 버튼 패드에 수백 종 장비(스위처, 조명, 플레이어)의 동작을 매핑하는 오픈소스 컨트롤러. 설정은 웹 UI.
- 눈여겨볼 UX 패턴(사전 지식):
  - **버튼 = 상태 표시기**. "feedback" 으로 장비 상태에 따라 버튼 색/텍스트가 바뀐다. 누르는 곳과 보는 곳이 같다.
  - 연결(Connection) 페이지에서 장비별 OK/오류 상태가 한 줄씩 보이고, 오류면 로그 링크.
  - 페이지 단위 버튼 그리드, 큰 글자, 고대비. 손가락·장갑 전제.
- ACC 와의 관계: 카드의 Play/Stop 버튼이 곧 상태 표시가 되어야 한다는 원칙. 연결 상태 페이지의 "장비별 OK/오류 한 줄" 모델은 ACC 의 장치 목록·서버 모니터에 맞는다.
- 칭찬 출처(확인 필요): r/VIDEOENGINEERING, r/CommercialAV, Bitfocus 공식 Slack/Facebook 그룹, YouTube 리뷰 댓글. 검색어: `site:reddit.com companion bitfocus "game changer"`.
- 이미지 (공식 사용자 가이드):

![Bitfocus Companion Buttons grid](references/companion-button-grid.png)

출처: [Companion user guide — Buttons](https://github.com/bitfocus/companion/blob/stable-5.0/docs/user-guide/3_config/buttons/index.md) (`buttons.png`).

### 3.3 grandMA3 (MA Lighting) — 조명 콘솔

- 어떤 프로그램: 대형 공연 조명 콘솔. onPC 소프트웨어가 콘솔과 같은 UI.
- 눈여겨볼 UX 패턴(사전 지식):
  - **View(화면 배치) 저장/호출** — 운영자가 상황별 화면 구성을 버튼 한 번으로 불러온다.
  - 화면 하단에 **Executor** 열이 고정되고 각각 큰 페이더/버튼 + 라벨 + 진행 상태.
  - 명령줄(command line)이 항상 있어 숙련자는 타이핑으로 더 빠르다. 모든 GUI 조작이 명령으로도 가능.
  - 다크 기본, 색은 상태 의미로만 사용.
- ACC 와의 관계: 숙련 운영자를 위한 키보드/명령 경로, 상황별 레이아웃(운영 모드 vs 점검 모드), 실행 상태를 큰 블록으로.
- 칭찬 출처(확인 필요): r/lightingdesign, Blue Room 포럼(blue-room.org.uk), ControlBooth 포럼. grandMA 는 "업계 표준"이라는 평이 많지만 "배우기 어렵다"는 평도 같이 있다는 점을 인용할 때 균형 있게 적어야 한다. 검색어: `site:reddit.com/r/lightingdesign grandma3 interface`.
- 이미지 (공식 퀵스타트 가이드):

![grandMA3 onPC Display 1 interface](references/grandma3-onpc.png)

출처: [grandMA3 Quick Start — First View Setup](https://help.malighting.com/grandMA3/2.3/HTML/qsg_first_view.html) (`qsg_03_interface_v2-3.png`).

### 3.4 Home Assistant — 홈 장치 대시보드

- 어떤 프로그램: 오픈소스 홈오토메이션 허브. Lovelace 대시보드가 UI.
- 눈여겨볼 UX 패턴(사전 지식):
  - **Tile 카드**: 아이콘 + 이름 + 상태 텍스트 + 상태색이 한 타일에, 탭하면 토글, 길게/더보기로 상세. 상태가 `unavailable` 이면 타일 자체가 흐려지고 사유가 뜬다.
  - 반응형 그리드(섹션 뷰)로 모니터 폭에 따라 열 수가 변한다.
  - 엔티티별 **히스토리 그래프**가 더보기 대화상자에 기본 포함.
  - 다크/라이트 자동, 테마 변수 체계.
- ACC 와의 관계: 장치 카드를 "상태 타일"로 재정의하는 모델, 응답 없음 상태의 시각화, 반응형 그리드, 상세 대화상자 패턴.
- 칭찬 출처(확인 필요): r/homeassistant(연례 UI 업데이트 스레드), community.home-assistant.io, 2024~2025 "Sections" 대시보드 릴리스 블로그 댓글. 검색어: `site:reddit.com/r/homeassistant tile card dashboard "love"`.
- 이미지 (공식 문서):

![Home Assistant Home dashboard overview](references/home-assistant-dashboard.png)

출처: [Home Assistant — Dashboards](https://www.home-assistant.io/dashboards/dashboards/) (`home-dashboard-overview.png`).

### 3.5 Universal Robots PolyScope — 협동로봇 티치 펜던트

- 어떤 프로그램: UR 로봇의 태블릿 펜던트 UI. 프로그램 트리(좌) + 3D/변수(우) + 하단 고정 재생 바.
- 눈여겨볼 UX 패턴(사전 지식):
  - **재생/일시정지/정지가 화면 하단에 항상 고정**이고 크다. 속도 슬라이더가 옆에 있어 "느리게 돌려보기"가 1동작.
  - 초기화 화면이 로봇 상태(전원/브레이크 해제)를 단계로 보여주고, 다음 단계만 활성.
  - 안전 상태(감속 모드, 보호 정지)가 상단 바에 색 배지로 상시 표시.
  - 하드웨어 3단 enabling 스위치가 UI 밖에서 보완 — UI 단독으로 안전을 해결하지 않는다는 설계.
- ACC 와의 관계: 이동하는 물리 장치 UI 의 기준. 정지 버튼 상시 고정, 단계적 전원/초기화, 안전 상태 상시 배지. ACC 의 전원 탭이 이미 이 방향이다.
- 칭찬 출처(확인 필요): r/robotics, r/PLC, UR 포럼(forum.universal-robots.com), 자동화 매체 리뷰. 검색어: `polyscope "easy to use" teach pendant review`.
- 이미지 (공식 제품 페이지):

![Universal Robots e-Series Teach Pendant](references/ur-polyscope-pendant.png)

출처: [Universal Robots — Standard Teach Pendant](https://www.universal-robots.com/products/standard-tp/) (Storyblok 프레스 이미지).

### 3.6 레퍼런스 → ACC 대응표

| 패턴 | 출처 | ACC 현재 | 적용 위치 |
|---|---|---|---|
| 정지 버튼 상시 고정·큰 크기 | PolyScope, QLab(GO 의 반대) | 카드 안 작은 토글 | 셸 상단 바 "전체 정지", 카드/상세 Stop 분리 |
| 버튼이 곧 상태 표시 | Companion | 버튼 라벨만 바뀜 | 카드 Play/Stop 을 상태색+pending 포함 |
| 상태 타일 + 응답 없음 흐림 | Home Assistant | 7px 점, hasError 미표시 | 카드 재설계 |
| 반응형 그리드 | Home Assistant | 320px 고정 flex-wrap | 대시보드 CSS grid |
| 운영/편집 모드 | QLab | 없음 | 파일 탭·설정을 "점검 모드"로 묶기(후순위) |
| 저장된 뷰 / 키보드 경로 | grandMA3 | 없음 | 단축키(Space/Esc), 장치 간 이동 |
| 연결별 OK/오류 한 줄 | Companion | 레일 점 2개 | 상단 상태 바 + 연결 패널 |
| 단계적 전원 초기화 | PolyScope | 이미 유사(밀어서 해제) | 유지, 회귀 금지 |

### 3.7 레퍼런스 검증 절차 (후속 작업자)

1. 제품마다 커뮤니티 글 2개 이상을 열어 **UX 를 칭찬하는 문장**을 찾는다. 기능·가격 칭찬은 제외.
2. 링크 + 원문 인용(짧게) 또는 출처 명시 의역을 각 절 "칭찬 출처" 아래에 붙인다.
3. 칭찬이 없거나 비판이 우세하면 제품을 빼고 §3 머리말의 후보(vMix, Ableton 등)에서 대체한다. 최종 3~5개.
4. 공식 스크린샷을 `references/` 에 받고 `references/README.md` 표의 상태를 갱신한다.
5. 이 머리말의 "확인 필요" 블록을 지운다.

---

## 4. 빌릴 것 vs 빌리지 말 것

### 4.1 빌릴 것

1. **정지의 무게**(PolyScope, QLab): 정지 버튼은 재생보다 크거나 같고, 항상 같은 자리, 항상 보인다. 전체 정지는 셸 수준.
2. **버튼 = 상태**(Companion): Play/Stop 버튼이 요청 중(pending)·재생 중·정지·오류 를 색과 텍스트로 모두 표현.
3. **타일 모델**(Home Assistant): 카드 한 장이 "이름, 상태 한 단어, 상태색, 1차 동작" 네 가지로 읽히게. 응답 없음은 타일을 흐리고 이유를 쓴다.
4. **반응형 그리드**(Home Assistant): 폭에 따라 1~4열.
5. **상시 상태 바**(PolyScope, Companion): 연결 포트/보드레이트, 장치 수, 오류 수, 시간 동기화를 상단 한 줄에.
6. **키보드 경로**(grandMA3): Space = 선택 장치 Play/Pause, Esc = 전체 정지(확인 포함), `1`~`9` = 장치 선택. 처음엔 이 셋만.
7. **사전 검증 표시**(QLab 의 broken cue): 파일이 없거나 데이터 포인트 0 이면 Play 를 누르기 전에 카드가 경고.

### 4.2 빌리지 말 것

1. **명령줄**(grandMA3): ACC 운영자는 매장 직원이다. 명령줄은 학습 비용만 늘린다.
2. **자유 배치 뷰/위젯 편집**(grandMA3, Home Assistant 의 대시보드 편집기): 편집 가능한 UI 는 설정 폭발을 낳고 지원 비용이 커진다. 레이아웃은 고정, 테마만 선택.
3. **큐 리스트 편집기**(QLab): ACC 는 장치별 파일 1개를 재생한다. 시퀀싱 UI 는 범위 밖(프로토콜도 없음).
4. **노드 그래프**(TouchDesigner): 저작 도구 패턴. 제외.
5. **하드웨어 enabling 스위치 전제**(PolyScope): ACC 에는 없다. 그래서 전원 탭의 소프트웨어 2단 가드(밀어서 해제 + 재잠금)를 **약화하면 안 된다**. 레퍼런스가 간단해 보인다고 따라가지 않는다.
6. **낙관적 토글**(Home Assistant 의 즉시 반전): 시리얼 왕복과 타임아웃이 있는 ACC 에서 낙관적 UI 는 거짓 상태를 만든다. pending 표시로 대체.

---

## 5. 단계별 리뉴얼 계획 (Tauri/React/Tailwind 유지)

원칙

- 스택 유지: Tauri 2, React, Tailwind v4, zustand, react-i18next, 기존 no-Radix 프리미티브 컨벤션. Rust 커맨드/프로토콜 변경 없음(전체 정지도 기존 `device_motion_ctrl` 순차 호출).
- **회귀 금지 영역**: `PowerTab`, `SlideToUnlock`, `FileEditor` 저장 차단, `ipc/invoke.ts` 토스트-재던지기. 이 파일들은 스타일 토큰 치환 외에는 손대지 않는다. 기존 테스트(`SlideToUnlock.test.tsx` 14건, `PowerTab.test.tsx`, `deviceDetailStore.power.test.ts`)가 그대로 통과해야 한다.
- 각 단계는 독립 PR 로 `develop` 에 머지(AGENTS.md §5). 단계 안에서 기능 추가와 스타일 변경을 섞지 않는다.
- 검증은 Vitest + RTL 로 쓸 수 있는 것은 전부 쓰고, 나머지는 수동 체크리스트를 `docs/ux-renewal/checklists/` 에 남긴다(이 문서에서는 항목만 적는다).

### P0. 기반 — 토큰·아이콘·프리미티브 (기능 변경 없음)

범위

- `app.css`: 브러시 복제 변수 위에 **의미 토큰 계층**을 얹는다. 예: `--status-running`, `--status-ready`, `--status-fault`, `--status-offline`, `--status-pending`, `--surface-1/2/3`, `--text-1/2/3`, `--accent`, `--danger`. 기존 `--conn-*`/`--relay-*` 는 의미 토큰을 참조하도록 바꾸되 이름은 유지(회귀 금지 영역이 그대로 컴파일되게).
- `SegoeFluentIcon` 호출부를 lucide 아이콘으로 교체(Play/Pause/Square/Repeat/Lock/Unlock/Power/AlertTriangle/ArrowLeft). `SegoeFluentIcon.tsx` 는 남겨두되 호출부 0 으로. 유니코드 `⟳` → `RefreshCw`, 이모지 `🟢🟡` → 색 점 + 텍스트.
- `ui/dialog.tsx`: Escape 닫기, 초기 포커스, 포커스 트랩(의존성 없이 `focus` 순환 구현), `aria-labelledby`. `ui/button.tsx`: `focus-visible` 링, `size` 변형(sm/md/lg), `variant="danger"`.
- `@media (prefers-reduced-motion)` 에서 셔머·전환 끄기.

건드리지 않는 것: 레이아웃, 문구, 스토어.

검증

- `pnpm typecheck && pnpm lint && pnpm test` 전부 통과(기존 446건 기준).
- 스냅샷 대신 RTL 로 "Escape 가 `onOpenChange(false)` 를 부른다", "열리면 첫 포커스 가능한 요소에 포커스" 테스트 추가.
- 수동: Linux 에서 Play/Stop/잠금 아이콘이 tofu 없이 보인다.

### P1. 셸 — 상태 바, 전체 정지, 네비 라벨

범위

- `TitleBar`: 테마 셀렉트를 설정으로 보내고(설정에 이미 있음), 그 자리에 **운영 상태 바**: 연결 상태(포트·보드레이트 또는 "연결 끊김"), 장치 수(응답/전체), 오류 수, 시간 동기화 배지(대시보드에서 이동). 끊김이면 바 전체가 `--status-offline` 색.
- **전체 정지 버튼**을 상태 바 우측에 `variant="danger"`, 항상 보임. 동작: 확인 대화상자(Esc 로 열리는 경우 포함) → 현재 그리드의 모든 장치에 `stopMotion` 순차 호출 → 결과 요약 토스트(성공 n / 실패 m, 실패 장치 ID). pending 중 재클릭 방지.
- `AppShell` 레일: 아이콘 4개에 텍스트 라벨(접힘 상태에서는 툴팁 유지). `RailIndicators` 점 2개에 "Serial"/"Server" 텍스트.
- 전역 단축키: `Esc` = 전체 정지 확인 열기, `Space` = 대시보드에서 선택 카드 Play/Pause(입력 포커스가 폼 요소면 무시).

건드리지 않는 것: Rust, 프로토콜. 전체 정지는 `deviceStore` 에 `stopAll()` 하나 추가.

검증

- `deviceStore.test.ts`: `stopAll` 이 `order` 순서대로 호출하고 하나가 실패해도 계속 진행한다.
- RTL: 상태 바가 `connectionStore.status.connected=false` 에서 offline 클래스를 가진다; Esc 가 확인 대화상자를 연다; 입력 중 Space 가 무시된다.
- 수동(VD 사용): `--fault 2:delay=2500` 으로 장치 2 를 느리게 한 뒤 전체 정지 → 토스트에 "실패 1 (장치 02)" 가 뜨고 1·3 은 정지.

### P2. 대시보드 — 타일 카드, 반응형, 빈 상태, 스캔

범위

- `DeviceCard` 재설계(타일 모델):
  - 카드 루트는 `<article>`, 클릭 영역은 이름/상태 블록만(`<button>` 또는 `<Link>`). 중첩 버튼 제거.
  - 상단: 상태색 바 + **상태 한 단어 크게**(재생 중/정지/일시정지/오류/응답 없음, i18n), 장치 번호는 작게.
  - 중단: 진행 바 + 현재/총 시간 + 파일 이름(있으면), 데이터 포인트 0 이면 경고 아이콘 + "재생할 파일 없음".
  - 하단: **Play 와 Stop 분리**. 재생 중엔 Stop 이 `danger`, Play 는 Pause 로 라벨만 바뀜. pending 중엔 스피너 + 비활성. 전원 상태는 "전원 ON/OFF" 텍스트 배지(점 아님).
  - 응답 없음(`isConnected=false`): 카드 흐림 + "마지막 응답 n초 전"(스토어에 `lastSeenAt` 추가, 이벤트 수신 시 갱신).
- 그리드: `grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))]`.
- 빈 상태: 연결 안 됨 → "연결 후 장치를 검색하세요" + 연결 버튼; 연결됨 & 0대 → "장치 검색" CTA; 스캔 중 → 스켈레톤 카드 n장(스캔 범위 수).
- 스캔: 모달 대신 헤더 인라인(범위 입력 + 시작 + 진행률). 결과 병합 정책 변경은 **보류**(그리드 통째 교체는 WinUI 패리티이자 `deviceStore.scan` 테스트 대상) — 대신 스캔 중 기존 카드를 흐림 처리로 유지하고 완료 시 교체.

검증

- `DeviceCard.test.tsx`: Play/Stop 이 각각 올바른 액션을 부르고, pending 중 두 번째 클릭이 무시되고, `hasError=true` 면 "오류" 텍스트가 있고, 중첩 `role=button` 이 없다(`getAllByRole("button")` 가 카드 루트를 포함하지 않음).
- `DashboardPage.test.tsx`: 세 가지 빈 상태 분기.
- 수동(VD): `--fault 3:state=0x09` 로 미정의 상태 → 카드가 "알 수 없음" 으로 떨어지고 오류색.

### P3. 장치 상세 — 트랜스포트 바, 탭 이름, 장치 간 이동

범위

- 헤더에 **이전/다음 장치** 버튼(`deviceStore.order` 기준)과 상태 한 단어. Com/Relay/Play 점 패널 → 텍스트 배지 3개.
- 탭 이름: `개요` → `재생`, `제어` → `전원`, `파일` 유지. (`ko.json` 키 값만 변경.)
- `MotionControlCard` → 하단 고정 **트랜스포트 바**(PolyScope): Stop(danger, 큼) · Play/Pause(primary, 큼) · Repeat(토글) · 타임라인. 슬라이더는 `onChange` 디바운스 커밋 또는 `onKeyUp` 커밋을 추가해 키보드로도 seek 가 전송되게.
- `MotorGrid`: 타일 글자 크기 12px 이상, 오류 타일을 그리드 맨 앞으로 정렬(옵션), 슬라이더 키보드 커밋.
- `Metrics`(계측 4칸): 프로토콜에 데이터가 없으므로 **숨김**. 데이터가 생기면 되살린다(컴포넌트는 남긴다).
- `PowerTab`/`SlideToUnlock`: 토큰 치환 외 무변경.

검증

- `MotorGrid.test.tsx`/`MotionControlCard.test.tsx`: 키보드 ArrowRight 후 커밋 함수가 호출된다.
- `PowerTab.test.tsx`, `SlideToUnlock.test.tsx` 무수정 통과.
- 수동: 전원 탭 밀어서 해제 → 15초 재잠금 → 탭 이탈 재잠금 세 가지 재확인(회귀 체크리스트).

### P4. 온보딩·설정 — 부팅 모달, 연결 패널, 용어

범위

- `ApiKeyPromptDialog`: `나중에` 삭제(동작 중복). "API 키 없이 시작" 을 선택하면 설정에 저장해 **다음 실행부터 묻지 않음**(`settingsPatch` 에 불리언 1개 추가 — Rust `AppSettings` 필드 추가가 필요하므로 이 단계만 백엔드 1줄 변경을 허용하거나, 허용되지 않으면 localStorage 로 대체). 백엔드 설정 페이지에서 언제든 다시 입력 가능.
- `ConnectionPopover` → 상태 바에서 여는 **연결 패널**(우측 슬라이드 또는 드롭다운). 포트/보드레이트/수동 경로/가상 모드(설명 문구 포함)/최근 포트. 오류는 패널을 닫아도 상태 바에 남는다. 설정 페이지의 연결 섹션은 이 패널로 링크만.
- 설정 `Field` 를 `<label htmlFor>` 로. 섹션 설명(`*_Desc.Text` 키가 이미 있음)을 실제로 렌더.
- 용어 i18n 화: `Stopped/Playing/Paused/Idle/Ready/Fault`, `Details`, `MOTORS`, `Com/Relay/Play`, `Addr`.

검증

- `ApiKeyPromptDialog.test.tsx`: 버튼 2개, "키 없이 시작" 이 플래그를 저장한다.
- `i18n.test.tsx`: ko/en 키 집합 동일.

### P5. 시리얼 모니터 — 툴바 그룹핑 (개발자 화면이라 후순위)

- 툴바를 세 그룹으로: [재생 제어: 일시정지·지우기·자동스크롤] [보기: 필터·검색(Enter/Shift+Enter 로 이동)] [내보내기: 복사·저장·새 창]. 가상 트래픽 토글은 설정으로.
- 행 높이 18px 유지(밀도는 의도적).
- 검증: 기존 `SerialMonitorPage.test.tsx` 통과, 검색 Enter 테스트 추가.

### P6. 접근성 마감 + 다크 모드 점검 + 문서

- 키보드만으로 연결 → 검색 → 재생 → 정지 → 전원 OFF(밀어서 해제는 의도적으로 포인터 전용이므로 **제외**하고 문서화) 가능한지 체크리스트.
- 색만으로 전달되는 상태 0건 확인(모든 상태색 옆에 텍스트).
- 다크 모드에서 의미 토큰 전부 확인.
- `docs/ux-renewal/` 에 최종 캡처(before/after)와 체크리스트 저장. 이 문서 §2 점수를 재채점.

### 순서와 의존

```
P0 ─▶ P1 ─▶ P2 ─▶ P3 ─▶ P6
         └──▶ P4 ─┘
               P5 (언제든)
```

P0 없이는 어느 단계도 시작하지 않는다(아이콘·토큰·모달 키보드가 모든 화면의 전제). P1 과 P4 는 상태 바를 공유하므로 P1 먼저.

### 성공 기준 (단계 완료 시 확인)

| 축 | 목표 점수 | 확인 방법 |
|---|---|---|
| 접근성 | 4 | 모달 Esc/포커스 트랩 테스트, 중첩 버튼 0, 슬라이더 키보드 커밋 테스트, 색 전용 상태 0 |
| 모션 안전 affordance | 4 | 전체 정지 존재·항상 보임, Play/Stop 분리, pending 중 중복 클릭 차단 테스트, 전원 탭 회귀 테스트 무변경 통과 |
| 디자인 | 4 | 의미 토큰 도입, 아이콘 1계열, 반응형 그리드, Linux/Windows 동일 렌더 |
| 정보 밀도 | 4 | 카드에서 상태 단어·오류·전원이 텍스트로 읽힘, 빈 계측 칸 숨김 |
| 오류 복구 | 4 | 끊김이 상태 바 전체에 표시, 오류 문구가 패널 닫아도 남음, 빈 상태에 다음 행동 CTA |
| 편의성/속도 | 4 | 부팅 모달 1회만, 장치 간 이동, Space/Esc 단축키 |

수치형 목표(응답 시간, 클릭 수 평균 등)는 측정 체계가 없으므로 세우지 않는다. 측정이 필요하면 P6 에서 VD 를 이용한 재현 가능한 시나리오를 먼저 정의한다.

---

## 6. 위험과 제약

- **Windows 실기 검증 불가**: 이 호스트에서 `tauri build` 와 Windows 전용 경로(키링, 포트 열거)를 못 돌린다(`docs/migration-status.md` 참조). P0 아이콘 교체는 Windows 에서도 눈으로 확인해야 한다.
- **WinUI 패리티 문서와의 충돌**: `docs/migration-status.md` 는 많은 시각 요소를 "XAML 과 동일한 헥스" 로 고정해 왔다. 리뉴얼은 그 패리티를 **의도적으로 끊는** 작업이므로, 각 PR 설명에 어떤 패리티 행을 폐기하는지 적고 `migration-status.md` 에 "UX 리뉴얼로 대체" 표기를 남긴다.
- **no-Radix 컨벤션**: 포커스 트랩을 직접 구현한다. 복잡해지면 `@radix-ui/react-dialog` 하나만 들이는 결정을 P0 에서 내린다(현재 문서는 직접 구현을 권고).
- **전체 정지의 한계**: 순차 호출이고 장치당 응답 타임아웃이 있다. "즉시 정지"가 아니라는 사실을 버튼 툴팁과 확인 대화상자에 적는다. 브로드캐스트 정지가 프로토콜에 생기면 그때 교체.
- **API 키 "묻지 않기" 플래그**: Rust `AppSettings` 필드 추가가 필요할 수 있다. 백엔드 변경이 금지된 단계라면 localStorage 로 시작한다.
- **가상 모드 혼동**: VD 와 내부 가상 모드가 다르다는 점(VD README)을 연결 패널 설명문에 반드시 적는다.

---

## 7. 부록 — 이 문서가 측정하지 않은 것

- 색 대비비(WCAG): 토큰 값은 코드에 있으나 계산하지 않았다. P6 에서 도구로 측정.
- 응답 시간, 폴링 지연, 스캔 소요: 측정하지 않았다.
- 사용자 테스트: 하지 않았다. 점수는 작성자의 휴리스틱 평가다.
- 장치 상세·시리얼 모니터 실제 화면: 캡처가 없어 코드로만 평가했다.
- 레퍼런스 제품의 커뮤니티 평가: §3 머리말대로 미검증.
