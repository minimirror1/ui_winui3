# 키보드 전용 경로 체크리스트 — 연결 → 검색 → 재생 → 정지

- 대상: `app/src` (HEAD `1f455f6`, `feature/in-app-manual` — 아래 줄 번호는 이 시점 기준. 원래는 ACC UX 리뉴얼 P6 `d58bf54` 에서 작성)
- 성격: **수동 체크리스트**다. 이 세션은 Windows 실기도, 데스크톱도 없어 실제로 Tab 을 눌러본 것이 아니라 코드(이벤트 핸들러, DOM 순서, `disabled`)를 읽고 추론했다. 클릭 수·소요 시간·대비비는 적지 않는다.
- 제외: 슬라이드-투-언락(전원 해제)과 그 이후의 전원 OFF/ON. 이유는 문서 끝 "제외 — 전원 OFF" 절 참고.

## 1. 연결

- [ ] 타이틀바 버전 버튼(`shell/TitleBar.tsx:41-47`, 라벨 `v{version}` 또는 `TitleBar_DevBuild`)에서 Tab 하면 바로 옆 **매뉴얼** 버튼(`TitleBar.tsx:48-54`, `TitleBar_Manual`)으로, 한 번 더 Tab 하면 상태 바의 연결 트리거로 이동한다.
- [ ] 연결 트리거는 `shell/ConnectionPanel.tsx:140-148` 의 `<button>` 이다. 라벨은 연결 중엔 `포트 · baudbps`, 아니면 `StatusBar_Disconnected`("연결 끊김"). `shell/TitleBar.tsx:62` 에서 상태 바에 마운트된다.
- [ ] 이 버튼에서 Enter 또는 Space 를 누르면 패널이 열린다(네이티브 `<button>` 이라 기본 동작으로 충분, 별도 `onKeyDown` 없음).
- [ ] 네비 레일의 플러그 아이콘 버튼은 §A4 에서 제거되었다 — 연결 패널을 여는 트리거는 이제 상태 바의 연결 트리거 하나뿐이다(`openConnectionPanel()`(`shell/connectionPanel.ts:9-11`)은 여전히 진단 › 연결 상태의 "연결 패널 열기" 버튼 등 다른 곳에서 같은 패널을 열 때 쓰인다).
- [ ] 패널이 열리면 DOM 순서대로 Tab 이 다음과 같이 이동한다(`shell/ConnectionPanel.tsx`):
  1. 포트 `Select`(네이티브 `<select>`, 166-179행) — 화살표 키로 옵션 선택.
  2. 새로고침 `Button`(180-188행) — Enter/Space.
  3. 수동 경로 `Input`(190-197행) — 타이핑.
  4. 최근 포트 버튼들(198-211행, 있을 때만) — Enter/Space.
  5. 보드레이트 `Select`(218-229행) — 화살표 키.
  6. 가상 모드 `Switch`(`role="switch"`, 239-243행) — Space 로 토글(`components/ui/switch.tsx:14-19`, 네이티브 `<button>` 이라 Space 가 기본 클릭을 발생시킨다).
  7. 연결/해제 `Button`(250-256행) — Enter.

### 알려진 한계 (막는 것이 아니라 기록)

- `ConnectionPanel.tsx` 에는 Escape 핸들러도, 포커스 트랩도, 열릴 때의 초기 포커스 지정도 없다. 바깥 `mousedown` 만 감지해 닫는다(101-110행). P0 의 Escape/포커스 트랩 작업은 `components/ui/dialog.tsx` 에 들어갔지만, 이 드롭다운은 `Dialog` 를 쓰지 않는다 — `role="dialog"` 속성만 달려 있을 뿐(152행) 실제 `Dialog` 컴포넌트가 아니다. 그 `role="dialog"` 때문에 패널이 열려 있는 동안에는 `StopAllButton` 의 Esc 리스너(`shell/StopAllButton.tsx:44`)도 무시된다 — 즉 이 동안 Esc 는 패널을 닫지도, 전체 정지 확인창을 열지도 않는다.
- 키보드 사용자가 패널을 닫는 방법: Shift+Tab 으로 트리거 버튼까지 되돌아간 뒤 Enter(트리거를 다시 눌러 `open` 상태를 토글). 이것이 **P6 이후 남는 접근성 공백**이다. P6 은 이 패널 자체를 고치지 않는다(범위 밖).

## 2. 검색

P2(`2b1f7bc`)는 모달 `ScanDialog` 를 지우고 범위 입력을 대시보드 헤더에 인라인으로 두었지만, `52a88b0`("scan log/progress dialog and saved devices")이 **모달 `ScanDialog` 를 되살렸다**. 지금의 검색은 대시보드에 인라인 입력이 없고, 헤더 버튼이 대화상자를 연다.

- [ ] 장치 검색 `Button`(`routes/dashboard/DashboardPage.tsx:109-111`, 라벨 `Dashboard_Scan.Label` "장치 검색") — Enter/Space 로 `ScanDialog` 를 연다(`setScanDialogOpen(true)`, 렌더는 129행). 스캔 중에는 `disabled`(109행)라서 Tab 이 건너뛴다.
- [ ] `ScanDialog`(`routes/dashboard/ScanDialog.tsx`)는 공용 `components/ui/dialog.tsx` 의 `Dialog` 를 쓴다(144행). 열리면 패널 안의 첫 포커스 가능 요소에 포커스가 가고(`dialog.tsx:43-53`), Tab/Shift+Tab 은 패널 안에서만 순환한다(`dialog.tsx:66-91`).
- [ ] **Esc 로 닫힌다**(`dialog.tsx:60-64`) — 첫 Esc 는 스캔 대화상자만 닫고, 같은 키 입력으로 전체 정지 확인창이 열리지는 않는다. `StopAllButton` 의 Esc 리스너(`shell/StopAllButton.tsx:32-52`)가 `[role="dialog"]` 가 이미 있으면 무시하기 때문이다(44행; `Dialog` 패널이 `role="dialog"`, `dialog.tsx:112`). 한 번 더 Esc 를 눌러야 전체 정지 확인창이 열린다.
- [ ] 대화상자를 닫아도 스캔은 멈추지 않는다(`ScanDialog.tsx:43-48` 주석 — `device_scan` 이 포트를 쥐고 있어 멈출 방법이 없다). 대시보드의 인라인 `Progress`(`DashboardPage.tsx:148`)와 스켈레톤 카드(`DashboardPage.tsx:178-185`)가 계속 진행 상황을 보여 준다 — 포커스를 뺏지 않는다.
- [ ] 대화상자 안의 Tab 순서(DOM 순서, `ScanDialog.tsx`):
  1. 시작 ID `Input type="number"`(151-159행, 라벨 `ScanDialog_StartId` "시작 ID") — 타이핑 또는 Arrow Up/Down.
  2. 종료 ID `Input type="number"`(160-168행, 라벨 `ScanDialog_EndId` "종료 ID") — 타이핑 또는 Arrow Up/Down.
  3. 검색 시작 `Button`(169-171행, `ScanDialog_StartScan`) — Enter. 범위가 잘못되면(1–255 밖, 시작 > 종료) `disabled`(63-68행, 179행의 오류 문구).
  4. 저장 장치 범위 `Button`(172-176행, `ScanDialog_RangeFromSaved`) — 저장 장치가 있을 때만 나타난다.
  5. 완료 시 닫기 체크박스(202-209행) — Space.
  6. 로그 복사 `Button`(210-212행) → 닫기 `Button`(213-215행) — Enter.
  - 진행 로그(194행, `role="log"`)는 포커스 대상이 아니다. 진행 막대·퍼센트(181-192행)도 마찬가지.
- [ ] 입력 둘과 검색 시작·저장 장치 범위 버튼은 `isScanning` 동안 `disabled` 라서(156, 165, 169, 173행) 스캔 중에는 Tab 이 이들을 건너뛰고 완료 시 닫기 체크박스부터 이동한다. 검색 시작을 누르는 순간 그 버튼이 `disabled` 가 되므로 포커스가 버튼에 남는지 `body` 로 빠지는지는 **실기에서 확인할 항목**이다 — `body` 로 빠졌다면 다음 Tab 이 포커스를 패널 안으로 되돌린다(`dialog.tsx:80-84`).
- [ ] 스캔이 끝나면 "완료 시 닫기"가 켜져 있고 실패가 아닐 때 대화상자가 스스로 닫힌다(`ScanDialog.tsx:96-109`). 닫힌 뒤 포커스가 어디에 놓이는지는 코드로 확인되지 않는다 — `dialog.tsx:43-53` 은 열릴 때 포커스를 옮길 뿐 닫힐 때 트리거로 되돌리지 않으므로 **실기에서 확인할 항목**이다.

## 3. 재생

- [ ] 카드별 Tab 순서(`routes/dashboard/DeviceCard.tsx`, 카드 루트 `<article data-device-card>` 는 117행): 이름/상태 `Link`(132행) → Play/Pause `Button`(172-181행) → Stop `Button`(182-191행). Enter 로 각각 활성화.
- [ ] 전역 Space 단축키(`shell/useSpacePlayPause.ts`)가 `/dashboard` 에서 포커스가 들어 있는 카드(`[data-device-card]`)를 Play/Pause 한다. 폼 컨트롤에 포커스가 있거나(`isFormControl`, `shell/isFormControl.ts`; 호출은 `useSpacePlayPause.ts:26`) 다이얼로그(`[role="dialog"]`)가 열려 있으면 무시된다(26-31행).

### 주의 — Space 와 Stop 버튼

- [ ] `useSpacePlayPause.ts:40` 의 전역 핸들러가 Space keydown 에 `event.preventDefault()` 를 호출한다. 포커스가 카드의 **Stop** 버튼에 있을 때 Space 를 누르면, 네이티브 버튼의 기본 "Space 로 클릭" 동작이 막히고 대신 그 카드의 Play/Pause 가 실행된다. **Stop 버튼은 Space 가 아니라 Enter 로 활성화한다.** Space 는 카드 단위 재생/일시정지 단축키로만 쓴다.

## 4. 정지

- [ ] 장치별: 카드의 Stop `Button`(`DeviceCard.tsx:182-191`) — Tab, Enter.
- [ ] 전체: 상태 바의 전체 정지 버튼(`shell/StopAllButton.tsx:78-80`, 라벨 `StopAll_Button` "전체 정지") — Tab + Enter, 또는 다이얼로그가 하나도 안 열려 있을 때 어디서든 **Esc**(32-52행의 `document` keydown 리스너, `[role="dialog"]` 가 이미 있으면 — 장치 검색 `ScanDialog` 포함 — 무시해 두 번째 다이얼로그를 띄우지 않는다, 44행). 단 **입력란·텍스트 영역·선택 목록·`contenteditable` 에 포커스가 있을 때**(`isFormControl`, 41행)와 **Ctrl/Alt/Meta/Shift 를 누른 채일 때**(37행)는 Esc 가 전체 정지 확인창을 열지 않는다 — 글자를 입력하다 누른 Esc 나 `Ctrl+Shift+Esc` 같은 조합으로 장치가 멈추려 하지 않게 하려는 것이다. 이 경우 칸 밖을 클릭하거나 Tab 으로 빠져나온 뒤 Esc 를 누른다.
- [ ] 확인 다이얼로그는 `components/ui/dialog.tsx` 의 `Dialog` 를 쓴다: 열리면 패널 안의 첫 포커스 가능 요소(= 취소 버튼, `StopAllButton.tsx:88-90`)에 포커스를 주고(`dialog.tsx:43-53`), Tab/Shift+Tab 을 패널 안에서 순환시키며(66-91행), Escape 로 닫힌다(60-64행). 정지 확인 버튼(`StopAll_ConfirmButton`)에서 Enter.
- [ ] 장치 상세 화면의 트랜스포트 바 Stop(`routes/device-detail/MotionControlCard.tsx:94-102`)도 Tab/Enter 로 도달·실행된다.

### 이미 자동화 테스트로 커버되는 것 (수동 점검을 짧게 끝내도 되는 이유)

- `shell/TitleBar.test.tsx` — "Escape opens the stop-all confirm dialog when none is open", "Escape does not stack a second dialog, and closes the confirm without reopening it on the same keystroke".
- `shell/StopAllButton.test.tsx` — 맨 Esc 는 확인창을 열고 포커스가 취소 버튼에 간다; 입력란·텍스트 영역·선택 목록·`contenteditable` 안의 Esc, Ctrl/Alt/Meta/Shift+Esc 는 확인창을 열지 않는다; 도움말 창이 열려 있을 때의 Esc 는 도움말 창만 닫고 `stopAll` 을 부르지 않으며, 다음 Esc 가 확인창을 연다.
- `components/ui/dialog.test.tsx` — Escape 로 닫힘, 초기 포커스, Tab 순환, body 로 포커스가 빠졌을 때의 포커스 회수. (`ScanDialog` 전용 Esc 테스트는 없다 — 공용 `Dialog` 의 위 테스트와 `TitleBar.test.tsx` 의 "does not stack" 으로 커버된다고 본다.)
- `shell/useSpacePlayPause.test.tsx` — "plays the focused card's motion on Space when focus is not in a form control", "ignores Space while focus is in an input".

## 5. 제외 — 전원 OFF (의도적)

슬라이드-투-언락은 **의도적으로 포인터 전용**이고, 따라서 이 키보드 경로에서 제외한다.

- `components/SlideToUnlock.tsx:42-43` 의 주석: "Deliberately pointer-only, like the original: there is no keyboard or click shortcut, because a single keypress unlock would defeat the gesture's purpose."
- `docs/ux-renewal/renewal-plan.md` §2.8: 이 블록은 "리뉴얼에서 회귀 금지 영역"이라고 명시한다. §4.2 항목 5: "하드웨어 enabling 스위치 전제가 ACC 에는 없으므로, 전원 탭의 소프트웨어 2단 가드(밀어서 해제 + 재잠금)를 약화하면 안 된다"고 규정한다.
- `routes/device-detail/PowerTab/PowerTab.tsx` 의 전원 차단(`DeviceDetail_RelayPowerOff`)/인가(`DeviceDetail_RelayPowerOn`) 버튼(189-214행) 자체는 평범한 `<Button>` 이라 Tab/Enter 로 도달·실행 가능하다. 하지만 `disabled={!canSetPower(isRelayUnlocked, device, ...)}`(192, 205행, `canSetPower` 는 `stores/deviceDetailStore.ts:48-54`)가 `isRelayUnlocked` 를 요구하고, 그 값은 오직 포인터로 `SlideToUnlock` 을 끝까지 드래그해야만 참이 된다 — 키보드만으로는 절대 `true` 가 될 수 없다.
- `components/SlideToUnlock.test.tsx` 의 "never unlocks from the keyboard or a bare click" 가 Enter/Space keyDown 과 click 으로는 `onUnlock` 이 호출되지 않음을 고정한다.
- 따라서 키보드 전용 경로는 **릴레이 전원이 바뀌기 전 단계에서 의도적으로 멈춘다**. P6 은 이 지점에 우회 경로를 추가하지 않았고, 앞으로도 추가해서는 안 된다.
