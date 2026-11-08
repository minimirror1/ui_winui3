# 다크 모드 토큰 감사 + 색 전용 상태 점검

- 대상: `app/src/app.css`, `app/src` 전역, HEAD `d58bf54`, ACC UX 리뉴얼 P6.
- **2026-11-08 갱신**: 대비비를 계산해 보니 `--primary`·`--primary-foreground`·`--status-offline`·`--danger` 가 AA 미달이어서 테마별 값이 생겼다(아래 표·비고에 반영). 계산과 근거는 [native-select-and-popup-contrast.md](./native-select-and-popup-contrast.md), 매번 `test/theme-contrast.test.ts` 가 재계산한다. 줄 번호는 작성 시점(`d58bf54`) 기준이다.
- 성격: 이 문서는 **코드/토큰 감사**다. `app.css` 의 `:root`/`.dark` 선언과 각 컴포넌트의 JSX 를 읽고 var() 체인을 손으로 따라간 결과이지, Windows 실기나 브라우저에서 두 테마를 띄워 눈으로 본 것이 아니다. 측정값(대비비 등)은 없다.

## Table A — 의미 토큰 다크 모드

`--status-*`, `--surface-*`, `--text-*`, `--accent`, `--danger` 전수 조사(`app.css` 에 이 외의 토큰은 없음, 확인 완료).

| 토큰 | `:root` | `.dark` 에서의 해석 | 판정 |
|---|---|---|---|
| `--status-running` (`app.css:161`) | `#60cdff` | 재선언 없음 → 동일하게 `#60cdff` | 두 테마 동일 — WinUI 고정 ARGB, 의도적 |
| `--status-ready` (`app.css:162`) | `#6ccb5f` | 재선언 없음 → 동일하게 `#6ccb5f` | 두 테마 동일 — WinUI 고정 ARGB, 의도적 |
| `--status-fault` (`app.css:163`) | `#ff99a4` | 재선언 없음 → 동일하게 `#ff99a4` | 두 테마 동일 — WinUI 고정 ARGB, 의도적 |
| `--status-offline` (`app.css:164`) | `#6b6b6b` (이전 `#808080`) | `.dark` 재선언 `#999999` | 테마별 값 — 대비 보정(라이트 3.95→5.33, 다크 hover 채움 위 3.77→5.22) |
| `--danger` (`app.css:165`) | `#c42b1c` (이전 `#f87171`) | `.dark` 재선언 `#f87171` | 테마별 값 — 대비 보정(라이트 오류 글자 2.77→5.66). 버튼 라벨은 `--danger-foreground` |
| `--status-pending` (`app.css:169`) | `var(--conn-caution-fg)` → `#9d5d00` | `--conn-caution-fg` 가 `.dark` 에서 `#fce100` 로 재선언(`app.css:214`) → `#fce100` | 테마 인식(별칭) |
| `--accent` (`app.css:172`) | `hsl(var(--primary))` → `hsl(221 83% 50%)` | `--primary` 가 `.dark` 에서 `217 91% 64%` 로 재선언(`app.css:195`) → `hsl(217 91% 64%)` | 테마 인식(별칭) — 2026-11-08 부터 `--primary` 도 테마별 값(아래 비고) |
| `--surface-1` (`app.css:173`) | `hsl(var(--background))` → `hsl(0 0% 100%)` | `--background` 가 `.dark` 에서 `240 10% 4%` 로 재선언(`app.css:192`) → `hsl(240 10% 4%)` | 테마 인식(별칭) |
| `--surface-2` (`app.css:174`) | `hsl(var(--muted))` → `hsl(240 6% 94%)` | `--muted` 가 `.dark` 에서 `240 4% 16%` 로 재선언(`app.css:197`) → `hsl(240 4% 16%)` | 테마 인식(별칭) |
| `--surface-3` (`app.css:176`) | `hsl(var(--border))` → `hsl(240 6% 90%)` | `--border` 가 `.dark` 에서 `240 4% 16%` 로 재선언(`app.css:194`) → `hsl(240 4% 16%)` | 테마 인식(별칭) |
| `--text-1` (`app.css:177`) | `hsl(var(--foreground))` → `hsl(240 10% 4%)` | `--foreground` 가 `.dark` 에서 `0 0% 98%` 로 재선언(`app.css:193`) → `hsl(0 0% 98%)` | 테마 인식(별칭) |
| `--text-2` (`app.css:178`) | `hsl(var(--muted-foreground))` → `hsl(240 4% 43%)` | `--muted-foreground` 가 `.dark` 에서 `240 5% 65%` 로 재선언(`app.css:198`) → `hsl(240 5% 65%)` | 테마 인식(별칭) |
| `--text-3` (`app.css:181`) | `var(--conn-neutral)` → `#6b7280` | `--conn-neutral` 이 `.dark` 에서 `rgba(255,255,255,0.3608)` 로 재선언(`app.css:205`) → `rgba(255,255,255,0.3608)` | 테마 인식(별칭) |

비고(`--accent`): 별칭 체인 자체는 `.dark` 블록이 `--primary` 를 재선언하므로 "테마 인식"으로 분류했다. 작성 당시에는 `:root` 와 `.dark` 의 `--primary` 가 둘 다 `217 91% 60%` 라 다크 모드에서 색이 달라지지 않았고 P6 은 색을 바꾸라는 지시가 없어 그대로 두었다. 그 값은 흰 라벨·링크 대비가 3.63:1 이라 2026-11-08 에 라이트 `221 83% 50%`(흰 라벨 5.78:1), 다크 `217 91% 64%`(라벨은 페이지 근흑색 `--primary-foreground`, 6.29:1)로 갈렸다. 같은 블루 계열이다.

**결론: `.dark` 매핑을 하나도 추가하지 않았다.** 의미 토큰 계층(`--status-*`, `--accent`, `--surface-*`, `--text-*`) 8개는 전부 `.dark` 블록이 이미 재선언한 브러시(`--background`, `--muted`, `--border`, `--foreground`, `--muted-foreground`, `--conn-neutral`, `--conn-caution-fg`, `--primary`)를 통한 `var()`/`hsl(var())` 별칭이라 다크 모드 값이 자동으로 따라온다. 나머지 5개(`--status-running/ready/fault/offline`, `--danger`)는 WinUI 고정 ARGB 패리티를 위해 두 테마에서 같은 값을 쓰도록 설계했고 당시엔 `.dark` 재선언이 없었다. **이후 `--status-offline` 과 `--danger` 만 대비 때문에 `.dark` 에 값이 생겼다**(위 표). 나머지 셋(`running/ready/fault`)은 그대로다.

## Table B — 색 전용 상태 점검

| 위치(file:line) | 색이 전달하는 상태 | 인접 텍스트 | 조치 |
|---|---|---|---|
| `routes/dashboard/DeviceCard.tsx:110-114` (상태색 바), `:133-141` (진행 바) | 장치 카드 상태(재생/정지/오류 등, `statusColor`) | `:121` 의 큰 상태 단어 `t(statusWordKey(device))`; 전원은 `:178-180` 의 ON/OFF 텍스트 배지; 파일 없음(`:142-147`)·응답 없음(`:148-152`)은 자체 텍스트 | 변경 없음 — 색 옆에 이미 상태 단어 텍스트가 있음 |
| `routes/device-detail/DeviceHeader.tsx:68-72` (4px 연결 바) | 연결 여부 | `:116-120` 의 통신 배지가 연결됨/연결 끊김 텍스트로 restate(`StateBadge`, `:35-44`); 릴레이·재생 배지도 동일 패턴(`:121-130`) | 변경 없음 — 세 배지 모두 라벨+상태 텍스트 |
| `routes/device-detail/MotorGrid.tsx:107-111` (3px 스트라이프) | 모터 오류 여부 | `:120-132` 의 Error/OK 배지 텍스트 | 변경 없음 — 다만 그 문구 자체가 아직 영문(P4 i18n 잔여 과제, P6 의 색 문제 아님, 손대지 않음) |
| `routes/serial-monitor/StatusBar.tsx:43-52` (초록 점) | 실시간 수신 중 | `:50` 의 `t("SerialMonitor_Live")`("LIVE") 텍스트 | 변경 없음 — 점 옆에 LIVE 텍스트 |
| `routes/operating-hours/CompareDialog.tsx:64-69` | 비교 결과(일치/다름/오류) | `:68` 의 `t(STATUS_LABEL_KEY[result.status])` | 변경 없음 — 배지가 곧 상태 단어 |
| `routes/operating-hours/DevicePane.tsx:93-98` | 장치 비교/전송 상태 | `:98` 의 `t(BADGE_LABEL_KEY[deviceStatusBadge])` | 변경 없음 — 배지가 곧 상태 단어 |
| `routes/device-detail/PowerTab/PowerTab.tsx:101-106` (릴레이 점), `:224-231` (오류 타원) | 전원 위험도 / 오류 여부 | `:112-117` 의 `text-5xl` ON/OFF 히어로, `:87-94` 의 잠금/해제 배지 텍스트, `:236-243` 의 오류 상태 텍스트 | 변경 없음 — 회귀 금지 영역이기도 함 |
| `shell/AppShell.tsx:66-78` (레일 플러그 버튼) | 연결 여부 | 상태 바 전체의 연결 텍스트(`shell/TitleBar.tsx`) | 변경 없음 — lucide `Plug`/`Unplug` 로 아이콘 모양 자체가 바뀌어 색 전용이 아님 |
| `shell/TitleBar.tsx:49-53` (상태 바 offline 리컬러) | 연결 끊김 | 연결 트리거 라벨의 `StatusBar_Disconnected`("연결 끊김") 텍스트(`shell/ConnectionPanel.tsx:138`) | 변경 없음 — 연결 줄 텍스트와 중복 |
| `components/ui/switch.tsx:16-17` (`role="switch"`/`aria-checked`), `:27-32` (썸 위치) | 켜짐/꺼짐 | 없음 — 그러나 `role`/`aria-checked`/썸 위치로 상태가 전달되므로 색 전용이 아님 | 변경 없음 |
| `shell/TimeSyncBadge.tsx` (초록/노랑 점) | 인터넷 시간 동기화 여부 | **P6 이전에는 `title` 속성에만 있었다** | **문구 추가** — `title` 과 같은 `t(status.isSynchronized ? "TimeSync_Badge_Synced" : "TimeSync_Badge_PcClock")` 문자열을 점과 시간 텍스트 사이에 보이는 `<span>` 으로 추가 |
| `shell/RailIndicators.tsx` (Serial/Server 활동 점 5개) | 서버 온라인 여부, RX/TX 채널 활동 | **P6 이전에는 `title` 에만 있었다** | **문구 추가** — 서버 점은 `t("ServerMonitor_Status_Online")`/`t("ServerMonitor_Status_Offline")`("온라인"/"오프라인"); RX 계열 두 점(시리얼 RX, 서버 다운링크)은 `t("SerialMonitor_Filter_Rx")`("수신"); TX 계열 두 점(시리얼 TX, 서버 업링크)은 `t("SerialMonitor_Filter_Tx")`("송신") |

### 정직한 비고 — 180ms 펄스 점

시리얼 RX/TX, 서버 업링크/다운링크 네 점은 `useTrafficStore` 가 180ms 만 켰다 끄는 순간적 펄스다(`shell/RailIndicators.tsx` 주석, `MainWindow.xaml.cs` 포트). 이번에 채널 라벨(수신/송신)을 텍스트로 달았지만, "지금 이 순간 활성인가"라는 상태 자체는 여전히 **색만으로** 전달된다 — 바뀌는 텍스트를 달면 180ms 마다 깜빡여 오히려 더 읽기 어렵다는 것이 P6 지시의 전제였다. 호버 `title` 은 그대로 `active`/`idle` 을 보고한다. 권위 있는 숫자는 시리얼 모니터 상태 바의 텍스트 TX/RX/Total 카운터다(`routes/serial-monitor/StatusBar.tsx:24-32`).

### 정직한 비고 — 대비는 측정하지 않았다

(작성 당시) 이 세션은 도구도 데스크톱도 없어 색 대비비를 계산하지 못했다. 이후 `--status-offline`·`--danger` 는 계산·수정했고(위 갱신 참고), `running/ready/fault` 는 여전히 미측정이다. `renewal-plan.md` §7 이 미룬 대비 측정 과제의 가장 유력한 후보는 Table A 의 고정 헥스 상태색(`--status-running/ready/fault/offline`, `--danger`)이다 — 두 테마에서 동일한 값을 쓰기 때문에, 배경이 어두워지는 다크 모드에서 대비가 달라질 수 있다. 다만 이 문서는 어떤 비율도 추정하거나 주장하지 않는다.

## 관련 문서

- [`keyboard-only-path.md`](./keyboard-only-path.md)
- [`../renewal-plan.md`](../renewal-plan.md) §2.11
