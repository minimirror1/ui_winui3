# 키보드 전용 경로 체크리스트 — 연결 → 검색 → 재생 → 정지

- 대상: `app/src` (HEAD `d58bf54`, ACC UX 리뉴얼 P6)
- 성격: **수동 체크리스트**다. 이 세션은 Windows 실기도, 데스크톱도 없어 실제로 Tab 을 눌러본 것이 아니라 코드(이벤트 핸들러, DOM 순서, `disabled`)를 읽고 추론했다. 클릭 수·소요 시간·대비비는 적지 않는다.
- 제외: 슬라이드-투-언락(전원 해제)과 그 이후의 전원 OFF/ON. 이유는 문서 끝 "제외 — 전원 OFF" 절 참고.

## 1. 연결

- [ ] 타이틀바 버전 버튼(`shell/TitleBar.tsx:40-46`, 라벨 `v{version}` 또는 `TitleBar_DevBuild`)에서 Tab 하면 상태 바의 연결 트리거로 이동한다.
- [ ] 연결 트리거는 `shell/ConnectionPanel.tsx:131-139` 의 `<button>` 이다. 라벨은 연결 중엔 `포트 · baudbps`, 아니면 `StatusBar_Disconnected`("연결 끊김"). `shell/TitleBar.tsx:54` 에서 상태 바에 마운트된다.
- [ ] 이 버튼에서 Enter 또는 Space 를 누르면 패널이 열린다(네이티브 `<button>` 이라 기본 동작으로 충분, 별도 `onKeyDown` 없음).
- [ ] 같은 패널은 네비 레일의 플러그 아이콘 버튼(`shell/AppShell.tsx:66-78`)에서도 열 수 있다 — `openConnectionPanel()`(`shell/connectionPanel.ts:8-10`) 을 호출해 `ConnectionPanel` 의 `onOpenConnectionPanel` 구독자(`shell/ConnectionPanel.tsx:90`)를 깨운다. 두 트리거 모두 네이티브 버튼이라 Enter/Space 모두 동작한다.
- [ ] 패널이 열리면 DOM 순서대로 Tab 이 다음과 같이 이동한다(`shell/ConnectionPanel.tsx`):
  1. 포트 `Select`(네이티브 `<select>`, 157-170행) — 화살표 키로 옵션 선택.
  2. 새로고침 `Button`(171-179행) — Enter/Space.
  3. 수동 경로 `Input`(181-188행) — 타이핑.
  4. 최근 포트 버튼들(189-202행, 있을 때만) — Enter/Space.
  5. 보드레이트 `Select`(209-220행) — 화살표 키.
  6. 가상 모드 `Switch`(`role="switch"`, 230-234행) — Space 로 토글(`components/ui/switch.tsx:14-19`, 네이티브 `<button>` 이라 Space 가 기본 클릭을 발생시킨다).
  7. 연결/해제 `Button`(241-247행) — Enter.

### 알려진 한계 (막는 것이 아니라 기록)

- `ConnectionPanel.tsx` 에는 Escape 핸들러도, 포커스 트랩도, 열릴 때의 초기 포커스 지정도 없다. 바깥 `mousedown` 만 감지해 닫는다(92-101행). P0 의 Escape/포커스 트랩 작업은 `components/ui/dialog.tsx` 에 들어갔지만, 이 드롭다운은 `Dialog` 를 쓰지 않는다 — `role="dialog"` 속성만 달려 있을 뿐(143행) 실제 `Dialog` 컴포넌트가 아니다.
- 키보드 사용자가 패널을 닫는 방법: Shift+Tab 으로 트리거 버튼까지 되돌아간 뒤 Enter(트리거를 다시 눌러 `open` 상태를 토글). 이것이 **P6 이후 남는 접근성 공백**이다. P6 은 이 패널 자체를 고치지 않는다(범위 밖).

## 2. 검색

- [ ] P2 가 모달 `ScanDialog` 를 제거했으므로 Esc 로 닫을 대화상자가 없다 — 대시보드 헤더에 인라인으로 있다(`routes/dashboard/DashboardPage.tsx`).
- [ ] 시작 ID `Input type="number"`(74-82행, 라벨 `ScanDialog_StartId` "시작 ID") — 타이핑 또는 Arrow Up/Down.
- [ ] 종료 ID `Input type="number"`(83-91행, 라벨 `ScanDialog_EndId` "종료 ID") — 타이핑 또는 Arrow Up/Down.
- [ ] 장치 검색 `Button`(92-94행, 라벨 `Dashboard_Scan.Label` "장치 검색") — Enter.
- [ ] 세 컨트롤 모두 `isScanning` 동안 `disabled` 라서(79, 88, 92행) 스캔 중에는 Tab 이 건너뛴다. 진행 상황은 `Progress` 바(97행)와 스켈레톤 카드(123-130행)로 보인다 — 포커스를 뺏지 않는다.

## 3. 재생

- [ ] 카드별 Tab 순서(`routes/dashboard/DeviceCard.tsx`): 이름/상태 `Link`(117-122행) → Play/Pause `Button`(157-166행) → Stop `Button`(167-176행). Enter 로 각각 활성화.
- [ ] 전역 Space 단축키(`shell/useSpacePlayPause.ts`)가 `/dashboard` 에서 포커스가 들어 있는 카드(`[data-device-card]`)를 Play/Pause 한다. 폼 컨트롤에 포커스가 있거나(`isFormControl`, 6-18행) 다이얼로그(`[role="dialog"]`)가 열려 있으면 무시된다(39-44행).

### 주의 — Space 와 Stop 버튼

- [ ] `useSpacePlayPause.ts:53` 의 전역 핸들러가 Space keydown 에 `event.preventDefault()` 를 호출한다. 포커스가 카드의 **Stop** 버튼에 있을 때 Space 를 누르면, 네이티브 버튼의 기본 "Space 로 클릭" 동작이 막히고 대신 그 카드의 Play/Pause 가 실행된다. **Stop 버튼은 Space 가 아니라 Enter 로 활성화한다.** Space 는 카드 단위 재생/일시정지 단축키로만 쓴다.

## 4. 정지

- [ ] 장치별: 카드의 Stop `Button`(`DeviceCard.tsx:167-176`) — Tab, Enter.
- [ ] 전체: 상태 바의 전체 정지 버튼(`shell/StopAllButton.tsx:65-67`, 라벨 `StopAll_Button` "전체 정지") — Tab + Enter, 또는 다이얼로그가 하나도 안 열려 있을 때 어디서든 **Esc**(26-39행의 `document` keydown 리스너, `[role="dialog"]` 가 이미 있으면 무시해 두 번째 다이얼로그를 띄우지 않는다).
- [ ] 확인 다이얼로그는 `components/ui/dialog.tsx` 의 `Dialog` 를 쓴다: 열리면 패널 안의 첫 포커스 가능 요소에 포커스를 주고(28-34행), Tab/Shift+Tab 을 패널 안에서 순환시키며(36-77행), Escape 로 닫힌다(42-45행). 정지 확인 버튼(`StopAll_ConfirmButton`)에서 Enter.
- [ ] 장치 상세 화면의 트랜스포트 바 Stop(`routes/device-detail/MotionControlCard.tsx:94-102`)도 Tab/Enter 로 도달·실행된다.

### 이미 자동화 테스트로 커버되는 것 (수동 점검을 짧게 끝내도 되는 이유)

- `shell/TitleBar.test.tsx` — "Escape opens the stop-all confirm dialog when none is open", "Escape does not stack a second dialog, and closes the confirm without reopening it on the same keystroke".
- `components/ui/dialog.test.tsx` — Escape 로 닫힘, 초기 포커스, Tab 순환, body 로 포커스가 빠졌을 때의 포커스 회수.
- `shell/useSpacePlayPause.test.tsx` — "plays the focused card's motion on Space when focus is not in a form control", "ignores Space while focus is in an input".

## 5. 제외 — 전원 OFF (의도적)

슬라이드-투-언락은 **의도적으로 포인터 전용**이고, 따라서 이 키보드 경로에서 제외한다.

- `components/SlideToUnlock.tsx:42-43` 의 주석: "Deliberately pointer-only, like the original: there is no keyboard or click shortcut, because a single keypress unlock would defeat the gesture's purpose."
- `docs/ux-renewal/renewal-plan.md` §2.8: 이 블록은 "리뉴얼에서 회귀 금지 영역"이라고 명시한다. §4.2 항목 5: "하드웨어 enabling 스위치 전제가 ACC 에는 없으므로, 전원 탭의 소프트웨어 2단 가드(밀어서 해제 + 재잠금)를 약화하면 안 된다"고 규정한다.
- `routes/device-detail/PowerTab/PowerTab.tsx` 의 전원 차단(`DeviceDetail_RelayPowerOff`)/인가(`DeviceDetail_RelayPowerOn`) 버튼(189-214행) 자체는 평범한 `<Button>` 이라 Tab/Enter 로 도달·실행 가능하다. 하지만 `disabled={!canSetPower(isRelayUnlocked, device, ...)}`(192, 205행, `canSetPower` 는 `stores/deviceDetailStore.ts:48-54`)가 `isRelayUnlocked` 를 요구하고, 그 값은 오직 포인터로 `SlideToUnlock` 을 끝까지 드래그해야만 참이 된다 — 키보드만으로는 절대 `true` 가 될 수 없다.
- 따라서 키보드 전용 경로는 **릴레이 전원이 바뀌기 전 단계에서 의도적으로 멈춘다**. P6 은 이 지점에 우회 경로를 추가하지 않았고, 앞으로도 추가해서는 안 된다.
