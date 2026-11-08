# 네이티브 select 팝업·팝업 표면 대비 감사 (Windows 다크 ServerPanel "매장" 사례)

- 대상: `app/src` (`feature/in-app-manual`). 줄 번호 대신 파일·심볼로 적었다. 2차 갱신: 버튼·링크·상태 글자 4쌍을 토큰으로 고쳤다(§2·§3).
- 성격: 코드·CSS 를 읽고 계산한 감사다. **Windows 실기에서 OS 팝업을 열어 본 것이 아니다** — Linux 샌드박스는 그 팝업을 재현하지 못한다(§5 한계, §6 수동 체크리스트).

## 1. 원인

스크린샷: 다크 테마인데 "매장" `<select>` 를 열면 **흰 목록 + 거의 흰 글자**.

1. 테마는 `<html>` 의 `.dark` 클래스(`shell/useApplyTheme.ts`)로만 바뀌었고 `color-scheme` 은 어디에도 없었다(`rootScheme: normal` — 코디네이터 기준 캡처 `before-computed.json`). 웹뷰는 자기가 그리는 면(select 팝업 목록, 스크롤바, number 스피너, time/file 피커)을 `normal` = 라이트로 그린다.
2. Tailwind preflight 가 `select { color: inherit; background-color: transparent }` 를 준다. `<option>` 도 `color` 를 상속(= 다크의 `rgb(250,250,250)`)하고 배경은 투명이라, 목록 배경은 OS 가 고른 흰색이 그대로 보인다.
3. 둘이 따로 결정되니 한쪽만 어긋나도 글자가 사라진다. 라이트 테마에선 우연히 맞아서 드러나지 않았다.

두 번째 원인(같은 계열, 별도 버그): `shell/TitleBar.tsx` 의 상태 바가 연결이 끊긴 동안 인라인 `color: var(--status-offline)`(`#808080`)을 준다. 그 안의 `ConnectionPanel` 팝오버는 배경만 칠하고 글자색은 상속해서, 라벨·포트 select·옵션이 전부 회색이 된다. 라이트에서 `#808080` on 흰색 = **3.95:1**(AA 미달).

## 2. 고친 것

| 파일 | 변경 |
|---|---|
| `app.css` | `:root { color-scheme: light }`, `.dark { color-scheme: dark }` — `.dark` 는 이미 Light/Dark/Default(OS 추종) 모두를 해석한 결과라 한 곳에서 파생된다. |
| `app.css` | `select option, select optgroup { background-color: hsl(var(--background)); color: hsl(var(--foreground)) }` — 상속과 무관하게 짝을 명시. |
| `app.css` | 라이트 `--muted-foreground` 46% → 43%. 호버/선택 행 위 보조 글자가 4.22:1(미달) → 4.71:1. 다크는 그대로. |
| `app.css` (§3 의 "버튼·링크·상태" 4쌍) | `--primary` 라이트 `217 91% 60%` → `221 83% 50%`, 다크 → `217 91% 64%`; `--primary-foreground` 다크만 근흑색(`240 10% 4%`). `--danger` 라이트 `#f87171` → `#c42b1c`(다크는 `#f87171` 유지). 새 `--danger-foreground`(라이트 흰색, 다크 근흑색). `--status-offline` 라이트 `#808080` → `#6b6b6b`, 다크 → `#999999`. 색상 계열(블루/레드/회색)은 그대로다. |
| `components/ui/button.tsx` | `variant="danger"` 라벨이 `--primary-foreground` 대신 `--danger-foreground` 를 쓴다. 클래스 한 토큰 교체뿐, 동작·마크업 변화 없음(전체 정지·모션 STOP·삭제 버튼 포함). |
| `lib/color.ts`, `lib/color.test.ts` | `#808080` 을 못박은 주석·테스트 제목만 정리(단언은 `var(--conn-disconnected)` 그대로). |
| `.github/workflows/windows-build.yml` | 기존 "Windows-compatible module imports" 테스트 단계에 `useApplyTheme`, `window-chrome`, `native-controls`, `theme-contrast` 4개 파일을 추가(빌드·업데이터 설정은 손대지 않음). |
| `shell/ConnectionPanel.tsx` | 팝오버가 자기 `text-[hsl(var(--foreground))]` 를 가진다(오프라인 회색 상속 차단). |
| `components/CountryCodeInput.tsx` | 추천 목록이 자기 글자색을 가지고, 화살표로 고른 행에 `outline-2 outline-primary` 를 추가. 포커스가 입력창을 떠나지 않으므로 이 행이 유일한 단서인데 `--muted` 채움만으로는 목록 대비 1.1:1(라이트)/1.3:1(다크)이었다. `outline` 이라 forced-colors(고대비)에서도 남는다. |
| `ui/menu.tsx`, `ui/dialog.tsx`, `Toaster.tsx`, `routes/manual/ManualShell.tsx` | 자기 배경을 칠하는 표면이 자기 글자색도 칠하도록 토큰 1개씩 추가. 이 넷은 지금 상속 불일치가 **없다**(Dialog·Toaster 는 body 포털) — 가드(§4)를 "배경을 칠하면 글자색도 칠한다"는 한 줄 규칙으로 두기 위해서다. |
| `ui/select.tsx` | 주석만: 팝업 색은 `app.css` 에서 온다는 포인터. 클래스는 손대지 않았다(옵션 짝이 상속에 의존하지 않으므로 select 자체 색은 상속해도 무방). |

## 3. 감사 범위와 결과

**네이티브 `<select>`**: 소스에 `<select` 는 `components/ui/select.tsx` 하나뿐. `<option>` 을 쓰는 11개 파일(RegistrationWizard 3 단계, `ServerPanel`, `MotorGrid`, `PacketsTab`(래퍼 `FilterSelect` 경유), serial-monitor `Toolbar`, `AppSection`, `ConnectionSection`, `LocaleSection`, `ConnectionPanel`)은 전부 `<Select>` 를 쓴다. `optgroup`·`datalist` 사용처 없음. 따라서 위 CSS 한 곳이 전부를 덮는다.

**그 밖의 OS/웹뷰가 그리는 면** (`color-scheme` 이 함께 고친다): `input[type=time]`(`ServerPane`), `type=number` 스피너(여러 곳), `type=range`(`MotorGrid`, `MotionControlCard`), `type=file`(`MotionTab`), `type=checkbox`(`ScanDialog`), `textarea`(`FileEditor`), 스크롤바. 이전엔 다크에서도 라이트로 그려졌다.

**직접 그리는 팝업**:

| 표면 | 배경 | 글자색 | 상태 |
|---|---|---|---|
| `ConnectionPanel` 팝오버 | background | foreground(**신규**) | 상속 불일치였음 — 수정 |
| `CountryCodeInput` 목록(ServerPanel·LocaleSection·StoreStep 2곳) | background | foreground(신규) | 활성 행 표시 보강 |
| `Menu`(`DashboardPage`) | background | foreground(신규) | 호버 `muted`, 키보드 포커스는 UA 링 |
| `Dialog` 12곳(`HelpSheet` 포함) | background | foreground(신규) | body 포털 — 불일치 없음 |
| `Toaster` | background | foreground(신규) | body 포털 |
| `ManualShell` 좁은 화면 내비 | background | foreground(신규) | 조상 글자색 없음 |

**상태별 대비**(계산값, `test/theme-contrast.test.ts` 가 `app.css` 를 파싱해 매번 재계산 — 전부 4.5:1 이상을 강제, 포커스·스위치 엄지는 3:1). `hover:opacity-90` 은 요소 전체(라벨 포함)를 페이지 위에 0.9 로 합성한 뒤 계산한다. 라이트 / 다크:

| 상태 | 쌍 | 라이트 | 다크 |
|---|---|---|---|
| 기본(옵션, 팝업, 본문) | foreground / background | 19.87 | 19.02 |
| 호버·선택·활성 행 | foreground / muted | 17.27 | 14.22 |
| 보조 글자 | muted-foreground / background | 5.41 | 7.78 |
| 호버·선택 행 위 보조 글자 | muted-foreground / muted | 4.71 (수정 전 4.22) | 5.82 |
| 인라인 오류 | conn-critical / background | 5.66 | 9.79 |
| 기본 버튼·버전 칩·선택 행 라벨 | primary-foreground / primary | 5.78 (수정 전 3.63) | 6.29 (수정 전 3.63) |
| 〃 hover:opacity-90 | 〃 | 4.83 | 5.26 |
| 위험 버튼 라벨(전체 정지, 모션 STOP, 삭제) | danger-foreground / danger | 5.66 (수정 전 2.77) | 7.18 (수정 전 2.77) |
| 〃 hover:opacity-90 | 〃 | 4.89 | 5.96 |
| 링크 | primary / background | 5.78 (수정 전 3.63) | 6.29 |
| 〃 muted 채움 위(콜아웃·표 머리) | primary / muted | 5.02 | 4.70 (수정 전 4.09) |
| 오류·전원 ON 글자(`--danger`) | danger / background | 5.66 (수정 전 2.77) | 7.18 |
| 연결 끊김 상태 바 글자 | status-offline / background | 5.33 (수정 전 3.95) | 6.98 |
| 〃 연결 트리거 hover 채움 위 | status-offline / muted | 4.63 | 5.22 (수정 전 3.77) |
| 닫기 버튼 hover | white / titlebar-close-hover | 5.66 | 5.66 |
| 최소화·최대화 hover | foreground / titlebar-caption-hover | 15.20 | 10.56 |
| 포커스 링·활성 행 윤곽(3:1) | primary / background, primary / muted | 5.78, 5.02 | 6.29, 4.70 |
| 스위치 엄지(3:1) | white / primary | 5.78 | 3.16 |
| 비활성 | `disabled:opacity-50` | 해당 없음 | 해당 없음 |

비활성 컨트롤은 WCAG 가 대비 요건에서 제외한다(1.4.3). 의도된 반투명이므로 검사하지 않는다. 비활성 `<option>` 은 쓰는 곳이 없다.

**포커스 가시성**: `Input`/`Select`/range/file 은 포커스 스타일을 따로 주지 않고 UA 링에 맡긴다 — 앱에 `outline-none` 은 `Button` 하나뿐이고 거기엔 `focus-visible:ring-2` 가 대신 있다. `Menu` 항목도 UA 링. 추천 목록 활성 행만 위 표대로 보강했다.

**이번 범위 밖으로 남긴 것 — 아직 AA 미달(측정만 했고 고치지 않음)**: `--status-running/ready/fault` 와 `--conn-connected`(`#60cdff`/`#6ccb5f`/`#ff99a4`/`#4cc980`)는 Fluent *다크* 팔레트의 파스텔을 두 테마에 그대로 쓴다. 다크 배경에선 9.4~11.1:1 로 충분하지만 **라이트 흰 배경에선 1.80/2.03/2.03/2.11:1** 이다. `deviceCardStatusBrush`/`motionStateBrush`/`powerStatusBrush`/`boolToColorBrush` 를 통해 `DeviceHeader` 상태 단어, `DeviceCard` 상태 표시, PowerTab 전원 상태 글자에 쓰인다. 라이트 전용 짙은 값(`--conn-success-fg` 라이트 `#0f7b0f`, `--conn-critical` 라이트 `#c42b1c` 같은 이미 있는 Fluent 라이트 값)으로 덮으면 되지만 PowerTab 화면의 색이 바뀌므로(파일은 안 건드려도 렌더가 바뀐다) 별도 결정으로 남긴다. 이 항목은 테스트로 "미달을 고정"하지 않았다.

## 4. 재발 방지 가드

- `test/native-controls.test.ts` — `src/` 의 비테스트 `.ts/.tsx` 를 TypeScript AST 로 훑는다. (a) `components/ui/select.tsx` 밖의 `<select>`, `<datalist>`, `createElement("select"|"datalist")` 금지. (b) `bg-[hsl(var(--background|card))]` + `shadow-*` 가 같이 있는 클래스 문자열(= 팝업 표면)은 `text-[hsl(var(--foreground))]` 도 가져야 한다. (c) `outline-none/hidden/0` 은 `focus-visible:ring-*`/`outline-*` 대체가 같이 있어야 한다. 한계: `const Tag = "select"; <Tag/>` 같은 동적 태그는 못 잡는다.
- `test/theme-contrast.test.ts` — `app.css` 에서 `:root`/`.dark` 를 파싱해 `var()` 체인·hsl 3값·hex·rgba 를 풀고 WCAG 대비를 계산한다. `color-scheme` 이 `:root`=light, `.dark`=dark 인지, `select option, select optgroup` 규칙이 불투명한 배경·글자 짝을 `--background`/`--foreground` 로 선언하고 두 테마에서 4.5:1 인지 확인한다. §3 표의 글자 쌍은 4.5, 윤곽·스위치 엄지 쌍은 3 이상을 **통과해야** 하며, `hover:opacity-90` 쌍은 합성 후 값으로 검사한다. 미달을 허용 목록으로 고정하는 항목은 없다.
- 두 파일 모두 **수정 전 CSS/마크업을 고정 입력으로 넣어 실패하는지** 확인하는 케이스를 가진다(검사 자체가 죽지 않았음의 증거). 수정 전 실제 파일로 되돌려 돌렸을 때: `color-scheme` 2건·옵션 규칙 누락, `ConnectionPanel.tsx` 글자색 누락, 임시 raw `<select>`, 라이트 muted 4.22:1 이 각각 실패했다(되돌린 뒤 복원 확인). 토큰 쪽은 수정 전 팔레트(`217 91% 60%` 흰 라벨·링크, `#f87171` 흰 라벨·글자, `#808080`)가 모두 4.5 미만으로 계산됨을 고정 입력 케이스로 확인하고, "휴지 상태에선 통과하지만 `hover:opacity-90` 합성 후엔 실패하는" 파랑(`221 83% 53%`: 5.20 → 4.36)도 케이스로 둔다.
- CI: 위 두 가드와 `useApplyTheme`·`window-chrome` 테스트는 `windows-build.yml` 의 타깃 테스트 단계에서 Windows 러너로도 돈다(`app.yml` 의 전체 `pnpm test` 에는 원래 포함).
- `shell/useApplyTheme.test.tsx` — Default 가 OS 로 시작하고, 실행 중 OS 변경에 따라 `.dark` 를 다시 풀고, Light/Dark 선택 시 OS 구독을 끊고 Default 복귀 시 다시 잇고, 언마운트 시 해제함을 확인한다.

## 5. 한계 (솔직하게)

- **OS 가 그리는 호버/선택 행은 검증하지 못했다.** 옵션 짝(`background-color`/`color`)과 `color-scheme` 은 목록 면과 글자를 맞추지만, 마우스를 올린/선택된 행의 채움색은 Chromium 이 `color-scheme` 에 맞는 시스템 하이라이트로 칠하고 그 위 글자색이 우리 `color` 를 따르는지 여부를 Linux 에서 확인할 수 없다. 그래서 `option:checked` 같은 선택자로 덧칠하지 않았다(효과를 못 보는 코드).
- 기준 캡처(`before-*.png`)는 Linux 의 인라인 렌더라 `rootScheme`·옵션 계산값만 확인된다. 흰 팝업 자체는 재현되지 않는다.
- `color-scheme` 은 첫 렌더 전(`useApplyTheme` 의 effect 실행 전) 한 프레임은 라이트다 — 기존 토큰도 같은 시점에 갱신되므로 새 문제는 아니다.
- 대비 계산은 불투명 배경 쌍만 다룬다(`--conn-neutral` 같은 반투명 토큰은 대상 아님).

## 6. Windows 수동 체크리스트

Windows 10/11, 설치본 또는 `pnpm tauri dev`. 설정의 **화면 모드**를 **다크 / 라이트 / Windows 설정 사용** 순으로 바꿔 가며, 마지막 항목은 Windows 설정 › 개인 설정 › 색에서 앱 모드를 라이트↔다크로 **앱을 켠 채** 바꿔 본다(재시작 없이 따라가야 한다).

- [ ] 백엔드 설정 › 서버 선택의 **매장** select 를 연다: 목록 배경이 테마와 같은 색(다크=어두움, 라이트=밝음)이고 모든 항목이 읽힌다. **PC** select 도 동일.
- [ ] 마우스를 항목 위로 올렸을 때 호버 행 글자가 읽힌다(다크·라이트 각각). 현재 선택 항목이 구분된다. ↑/↓ 키로 이동할 때도 같다. ← 이 항목이 §5 의 미검증 부분이다. 읽기 어려우면 스크린샷을 남겨 주길.
- [ ] 연결이 끊긴 상태에서 타이틀바 연결 패널을 연다: 제목·라벨·포트 select·옵션이 회색이 아니라 본문 색이다. 라이트에서도.
- [ ] 연결 패널 포트·보드레이트, 설정(화면 모드, 언어, 시간대, 연결), 시리얼 모니터 필터·툴바, 모터 그리드, 등록 마법사 select 를 각각 한 번씩 연다.
- [ ] 국가 코드 입력에 `u` 를 쳐 추천을 띄우고 ↓ 로 이동: 선택 행에 파란 윤곽이 보인다(다크·라이트).
- [ ] 운영 시간 `time` 입력의 시계 피커, 숫자 입력 스피너, 스크롤바가 다크에서 어둡게 그려진다.
- [ ] 대시보드 ⋯ 메뉴, 토스트, 아무 다이얼로그에서 글자색이 테마와 맞다.
- [ ] 색이 바뀐 곳을 라이트·다크에서 눈으로 확인: 기본 버튼과 타이틀바 버전 칩(블루 위 라벨 — 다크는 어두운 글자), 전체 정지·모션 STOP·삭제(레드 위 라벨 — 다크는 어두운 글자), 매뉴얼 링크, 연결 끊김 상태 바 글자와 그 hover. 각각 라벨이 읽히고 hover(`opacity-90`)에서도 읽혀야 한다.
- [ ] Windows 고대비 테마를 켜고 국가 코드 활성 행의 윤곽이 남는지(선택).
