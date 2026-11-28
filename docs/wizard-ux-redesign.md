# 설정 › 매장/서버 › 등록 마법사 — UX 전면 개편 계획

> 상태: **계획 문서 (코드 변경 없음)** · 작성 2026-11-28 · 브랜치 `feature/self-update` 작업트리 기준
> 요청(HoSick): "지금 방식은 너무 불친절하고 어려워. 뭘 해야할지 모르겠고 사용자가 알고있다 가정한 게 많아. 행동을 유도하고 친절하고 쉽게 개편해."
> 관련 문서: `docs/ux-renewal/diagnosis-2026-10-10.md` §문제 7 "서버 셋업 흐름이 3화면에 분산, 온보딩 없음", `docs/ux-renewal/ia-renewal-plan.md` C2/S5, `docs/server-connection-test-plan.md`

---

## 0. 요약 (한 페이지)

- **지금**: API 키는 부팅 모달 또는 "서버 접속 정보 수정" 잠금 해제 뒤, 매장/PC/오브제 등록은 "국가 코드"를 먼저 골라야 열리는 3단계 대화상자, 장치 연결(매핑)은 오른쪽 열의 숫자 입력 대화상자, 확인은 진단 탭. 순서를 아는 사람만 끝까지 갈 수 있고, 모든 화면이 서버 데이터 모델(Store/PC/Object, Base URL, X-API-Key, 위도/경도, Board ID…)을 그대로 노출한다.
- **바꾼 뒤**: `/setup/server` 는 **"현재 등록 상태" 카드 하나**가 주인공이고, 미등록이면 큰 버튼 하나("매장 서버 연결 시작"). 마법사는 **7개 화면(0 준비물 → 1 서버 주소 → 2 API 키 → 3 매장 → 4 이 PC → 5 장치 연결 → 6 확인·완료)**, 화면마다 **주 버튼 1개**, 모든 서버 쓰기(매장/PC/오브제 생성)는 **마지막 "등록하기" 한 번에** 실행하고 단계별 진행·재시도를 보여준다. 단계 상태는 키 없이 자동 저장돼 **이어서 하기**가 된다.
- **백엔드 변경**: 필수 0건. 선택적 소형 추가 2건(S1 키 저장 전 검증, S2 컴퓨터 이름 조회)만 제안하고, 없을 때의 대체 동작도 정의했다 (§E.2).

---

## A. 현재 UI 감사 (Audit)

경로 약어: `BS/` = `app/src/routes/backend-settings/`, `RW/` = `BS/RegistrationWizard/`, `ko` = `app/src/i18n/ko.json`, `store` = `app/src/stores/backendSettingsStore.ts`, `cmd` = `app/src-tauri/src/commands/backend.rs`.

### A.1 사전 지식을 가정하는 용어 (jargon)

| # | 위치 | 노출되는 말 | 문제 |
|---|---|---|---|
| J1 | `ko:324`, `BS/ConnectionSection.tsx:66-72` | "서버 주소 (Base URL)" | 운영자는 Base URL 이 뭔지, 기본값이 이미 들어 있는지 모름. 기본값(`https://robot-monitor-api.innergm.com`, `app/src-tauri/crates/acc-core/src/settings.rs:345`)이 있다는 사실이 화면 어디에도 없음 |
| J2 | `ko:326`, `BS/ConnectionSection.tsx:83-103` | "API 키 (X-API-Key)" | HTTP 헤더 이름. 키를 **어디서 받는지** 안내 없음 |
| J3 | `ko:325`, `BS/ConnectionSection.tsx:74-81` | "Bearer 토큰" | 운영 서버는 쓰지 않는 값인데 API 키와 같은 무게로 노출 |
| J4 | `ko:314`, `BS/ServerPanel.tsx:51-63` | "국가 코드" | ISO 3166-1 코드 입력을 요구. 매장 등록의 **첫 관문**이 국가 코드라는 건 서버 API 사정(`GET /stores?country_code=`, `cmd:357-374`) |
| J5 | `ko:318`, `BS/ServerPanel.tsx:124-137` | "서버 오브제" + objectId 원문 | 오브제(object)가 "서버에 등록된 장치 한 대"라는 설명 없음, UUID 류 ID 를 그대로 출력(`:133`) |
| J6 | `ko:341,343-344`, `BS/MappingList.tsx:44-46` | "오브제 매핑 / 서버 오브제 ID / 로컬 ID" | "로컬 ID" = 장치 번호라는 걸 알아야 함 |
| J7 | `ko:382-383` | "WinUI 로컬 오브제 ID는 숫자로…" | 포팅 출처(WinUI)가 오류 문구에 남아 있음 |
| J8 | `RW/StoreStep.tsx:89-108, 136-156` | "위도 / 경도 / 시간대" | 운영자가 매장 좌표·IANA 시간대(`Asia/Seoul`)를 직접 입력해야 함. 형식 예시도 없음 |
| J9 | `RW/StoreStep.tsx:158-189` (`:162`) | 요일 `MON`…`SUN` 원문 | 영문 요일 코드 그대로, 운영시간은 별도 탭에서 다시 관리하는데 여기서 또 입력 |
| J10 | `RW/PcStep.tsx:72-78, 91-97` | "소프트웨어 버전" (필수) | 사용자가 앱 버전을 타이핑해야 함. 실제로는 서버가 앱 버전으로 덮어씀(`cmd:57-59`, `cmd:784-803`) → **입력해도 의미 없는 필수 칸** |
| J11 | `RW/ObjectStep.tsx:147-180` | "운영 상태 PLAY/STOP/REPEAT, 보드 ID, 보드 유형, 펌웨어 버전" | 모두 필수(`RW/validation.ts:48-55`). 운영자가 알 길이 없는 하드웨어 메타데이터 |
| J12 | `ko:354-355`, `RW/StoreStep.tsx:23-38`, `RW/PcStep.tsx:20-34`, `RW/ObjectStep.tsx:20-34` | "기존 선택 / 신규 등록" 토글 | 세 단계 모두 같은 토글. "이미 있는지 없는지"를 사용자가 먼저 판단해야 함 |
| J13 | `ko:353`, `RW/index.tsx:351-353` | "…Store/PC/Object는 자동으로 롤백되지 않습니다." | 매 화면 상단의 경고가 영문 모델명 + "롤백" 개발 용어. 겁만 주고 무엇을 하라는지 없음 |
| J14 | `store:301` | "서버 값을 로컬 draft에 적용했습니다." | "draft" |
| J15 | `store:352` | "저장했지만 PC metadata 보고에 실패했습니다." | "PC metadata" |
| J16 | `BS/LocalPanel.tsx:72-105` | 매장 ID / PC ID 를 **자유 입력 칸**으로 노출 | 손으로 바꾸면 등록이 깨지는데 아무 경고 없음 |
| J17 | `BS/LocalPanel.tsx:123` | 비교 결과 `field.fieldName` 원문 (`SwVersion`, `PcId`…) | 코드 식별자 그대로 |

### A.2 다음 행동이 불분명한 곳

| # | 위치 | 문제 |
|---|---|---|
| N1 | `BS/ServerPanel.tsx:43-45, 101-114`, `ko:349` | "등록 마법사 열기"가 국가 코드를 고르기 전엔 **비활성**. 유일한 안내 "등록하려면 먼저 국가 코드를 선택하세요" — 왜 국가가 먼저인지, 어디서 고르는지(바로 위 칸) 연결이 약함 |
| N2 | `app/src/routes/setup/ServerTab.tsx:51-63` | 한 화면에 카드 4개(서버 선택 · 접속 정보 · 로컬 PC 설정 · 오브제 매핑)가 동등하게 배치. 시작점이 없음 |
| N3 | `ServerTab.tsx:45-47` + `BS/ServerPanel.tsx:97-99` | "서버 값 적용" → 상단 "저장" 2단계가 필요한데 둘의 관계 설명 없음. 적용만 하고 떠나면 저장 안 됨 (`ko:700` 힌트가 진단 탭에만 있음) |
| N4 | `BS/ConnectionSection.tsx:47-62` | 접속 정보가 기본 **잠금**("서버 접속 정보는 잠겨 있습니다."). API 키를 넣으려면 "수정"을 눌러야 한다는 걸 알아야 함 |
| N5 | `BS/ConnectionSection.tsx:30-33` | API 키 "설정" 후 키가 맞는지 확인 없음. 성공/실패 피드백은 "API 키가 설정되어 있습니다."(존재 여부)뿐 |
| N6 | `ServerTab.tsx:55-57`, `ko:62` | 연결 확인은 "진단 › 연결 상태" 링크로 다른 탭 이동 |
| N7 | `RW/index.tsx:369-381` | 마지막 버튼 "완료" 누르면 대화상자가 **그냥 닫힘**(`:331-332`). 무엇이 등록됐는지, 저장이 필요한지(필요함 — 상단 "저장"), 다음에 뭘 할지 안내 없음 |
| N8 | `RW/index.tsx:229-276` | 3단계에서 **오브제 1개만** 고르고 끝. 매장의 장치 여러 대를 연결하려면 마법사 밖 매핑 대화상자로 가야 함 |
| N9 | `BS/MappingDialog.tsx:78-83` | 매핑은 "오브제 옆에 장치 번호를 숫자로 타이핑". 연결된 장치 목록·이름을 보여주지 않음 |

### A.3 막다른 길 (dead-ends)

| # | 위치 | 문제 |
|---|---|---|
| D1 | `RW/index.tsx:152-156` | 새 매장의 위도/경도가 파싱 안 되면 `return false` — **아무 메시지 없이** 다음으로 안 넘어감 (버튼은 `canGoNext` 로 막히지만 이유 표시 없음, `RW/validation.ts:28-35`) |
| D2 | `RW/validation.ts:23-56` 전체 | "다음" 비활성 사유를 어디에도 표시하지 않음. 필수 칸 표시(*)도 없음 |
| D3 | `RW/index.tsx:61-66` | 취소/닫기 시 입력 전부 소실, 재시작 시 처음부터 |
| D4 | `RW/index.tsx` (no rollback, `:44-52` 주석) | 2·3단계 실패 시 1단계에서 만든 매장/PC 가 서버에 남는데, 다시 열면 "기존 선택"에서 그걸 찾아야 한다는 안내 없음 → 같은 이름 매장 중복 생성 위험 |
| D5 | `store:228` | 국가에 매장이 없으면 "해당 국가에 등록된 스토어가 없습니다." — 만들기 버튼은 비활성인 마법사 버튼 쪽에 있고 CTA 가 없음 |
| D6 | `RW/PcStep.tsx:38-52` | 선택한 매장에 PC 가 없으면 빈 드롭다운이 비활성. "신규 등록"을 눌러야 한다는 안내 없음 (`RW/ObjectStep.tsx` 동일) |
| D7 | `app/src/routes/backend-settings/ApiKeyPromptDialog.tsx:102-104` | "API 키 없이 시작"을 누르면 다음 부팅에도 묻지 않음 + 백그라운드 서비스 꺼짐. 나중에 키를 넣어도 "앱을 다시 시작하라"는 진단 힌트(`ko:704`)를 봐야만 알 수 있음 |

### A.4 안내 없는 오류

| # | 위치 | 문제 |
|---|---|---|
| E1 | `RW/index.tsx:103-106, 132, 146, 175, 223, 262, 303` | 모든 실패가 `err.message` **원문**(서버 JSON 바디·HTML 오류 페이지·reqwest 메시지)을 빨간 글씨로 출력. 원인/조치/재시도 버튼 없음 |
| E2 | `app/src/ipc/backend.ts:64-109` (`invokeWithToast`) | 같은 오류가 **토스트로도** 한 번 더 뜸 (인라인 + 토스트 중복) |
| E3 | `store:236, 268` | 매장 목록/상세 실패도 원문 출력 (`cascadeMessage`) |
| E4 | `store:390, 402, 426` | "등록 결과에 CountryCode가 없어…", "ISO 3166-1…" — 개발자용 문장 |
| E5 | `ApiKeyPromptDialog.tsx:71` | 키 저장 실패 시 `localStatusMessage` 원문 |
| E6 | `app/src/lib/serverErrorText.ts:59-82` | 분류기는 401/403/404/5xx/network 만. **409(중복)·400/422(입력 오류)·오프라인** 구분 없음. 그나마 마법사는 이 분류기를 쓰지도 않음 |

### A.5 구조적 원인 (요약)

1. 화면 구조가 WinUI `BackendRegistrationDialog`(서버 API 리소스 3종 × 선택/신규) **1:1 포트**라 서버 데이터 모델이 UI 가 됐다.
2. 등록(서버 쓰기)과 이 PC 설정(로컬 저장)과 장치 매핑(로컬 저장)이 서로 다른 카드·다른 저장 버튼에 흩어져 있다.
3. 확인 수단(연결 테스트)은 다른 탭에 있다.

---

## B. 새 흐름 (New flow)

### B.0 공통 규칙

- **화면 = 질문 하나.** 각 화면은 `제목(질문형)` + `설명 한 문장` + 최소 입력 + **주 버튼 1개**(오른쪽, `variant="default"`). 보조 동작은 `outline`/링크.
- **진행 표시**: 상단에 `n / 6단계 · 단계이름` 텍스트 + 단계 이름 6개 가로 목록(현재 굵게, 완료 ✓). 0단계(준비물)와 완료 화면은 번호 밖. `Progress` 컴포넌트(`app/src/components/ui/progress.tsx`)로 막대도 함께.
- **푸터**: 왼쪽 `이전`(1단계부터), 가운데 여백, 오른쪽 주 버튼. 오른쪽 위 `나중에 하기`(닫기; 상태는 저장되어 이어서 가능).
- **인라인 검증**: 칸에서 포커스가 빠질 때(blur) + 주 버튼을 눌렀을 때 검증. 주 버튼은 **비활성으로 막지 않고**, 누르면 첫 오류 칸으로 포커스 + 칸 아래 이유 표시 (D1/D2 해결). 예외: 비동기 확인 중에는 `확인 중…` 로 비활성.
- **서버 쓰기는 6단계 "등록하기" 한 번에.** 1~5단계는 읽기(GET)와 로컬 선택만 한다. (부분 생성/중복 생성 D4 해결)
- **자동 저장(이어서 하기)**: 단계·선택값을 `localStorage["acc:serverWizard:v1"]` 에 저장. API 키·Bearer 토큰은 **절대 저장하지 않음**.
- **오류 표시**: §C 카탈로그의 `원인 한 줄 + 해결 방법 한 줄 + 행동 버튼` 블록(`role="alert"`). 원문은 `자세히 보기` 접기(`Disclosure`) 안에만, 그리고 키 값은 절대 포함되지 않음.
- **문체**: 해요체, 짧게, 영문 약어는 괄호 속 보조로만 (`API 키`는 그대로 사용 — 서버 관리자와 대화할 때 쓰는 단어이므로).

### B.1 단계 목록

| 번호 | 단계 이름(진행 표시용) | 주 버튼 | 서버 호출 |
|---|---|---|---|
| 0 | (준비물 안내) | `시작하기` | 없음 |
| 1 | 서버 | `연결 확인하고 다음` | `backend_connection_test` (overrides.baseUrl) |
| 2 | API 키 | `키 확인하고 다음` | `api_key_set` → `backend_connection_test` |
| 3 | 매장 | `이 매장으로 계속` / `새 매장으로 계속` | `backend_get_store_list`, `backend_get_store_detail` |
| 4 | 이 PC | `다음` | 없음 (3단계 상세의 `pcs` 사용) |
| 5 | 장치 연결 | `다음` / `나중에 연결하고 다음` | 없음 |
| 6 | 확인 | `등록하기` | create store/pc/object (필요한 것만) + `backend_save_settings` + 확인용 `backend_connection_test` |
| ✓ | (완료) | `현황 보러 가기` | 없음 |

---

### B.2 화면 0 — 시작 / 준비물 안내

- **제목**: 이 PC를 매장 서버에 연결해요
- **설명**: 연결하면 장치 상태가 본사 서버로 올라가고, 운영시간을 서버에서 받아올 수 있어요.
- **본문 — "준비물"** (체크 아이콘 목록)
  - API 키 — 서버 관리자에게 받은 긴 문자열이에요. 메신저나 메일로 받았다면 복사만 해 두세요.
  - 매장 이름 — 이미 서버에 있는 매장이면 목록에서 고르기만 하면 돼요.
  - (있으면 좋아요) 장치를 미리 찾아 두기 — 설정 › 연결에서 장치를 찾아 두면 마지막에 자동으로 짝지어 드려요.
- **본문 — "이렇게 진행돼요"**: 서버 확인 → API 키 → 매장 고르기 → 이 PC 이름 → 장치 연결 → 확인 후 등록
- **소요 시간**: 약 3–5분 걸려요. 중간에 닫아도 입력한 내용은 이 PC에 남아서 이어서 할 수 있어요. (API 키는 남기지 않아요.)
- **버튼**: 주 `시작하기` · 보조(링크) `나중에 하기`
- **이어서 하기 분기** (저장된 진행 상태가 있을 때 이 화면 대신):
  - 제목: 하던 등록을 이어서 할까요?
  - 설명: `{{date}}`에 `{{stepName}}` 단계까지 진행했어요.
  - 버튼: 주 `이어서 하기` · 보조 `처음부터 다시`
  - (6단계에서 일부만 생성되고 멈춘 경우) 설명 추가: 서버에 이미 만들어진 항목은 다시 만들지 않아요.

### B.3 화면 1 — 서버 주소

- **제목**: 어느 서버에 연결할까요?
- **설명**: 대부분은 기본 서버를 그대로 쓰면 돼요. 연결되는지 바로 확인해 드릴게요.
- **본문**
  - 선택된 서버 표시 카드: **기본 서버 (권장)** · `robot-monitor-api.innergm.com`
  - 접기 `다른 서버 주소 사용 (고급)` (`Disclosure`, 기본 닫힘; 저장된 주소가 기본값과 다르면 열린 상태로 시작)
    - 라벨: 서버 주소
    - placeholder: `https://example.com`
    - 도움말: 서버 관리자가 따로 알려 준 경우에만 바꾸세요. `https://`로 시작하는 주소 전체를 넣어요.
    - 칸 오류(형식): 주소 형식이 맞지 않아요. `https://`로 시작하는 전체 주소를 넣어 주세요.
    - 보조 링크: `기본 서버로 되돌리기`
  - Bearer 토큰은 이 화면에서 **표시하지 않음** (설정 화면의 고급 접기에만 남김; §D)
- **자동 확인**: 화면 진입 시 1회 자동 실행 + 주소를 바꾸고 blur 시 재실행(400ms 디바운스). 상태 줄(`aria-live="polite"`):
  - 진행: 서버에 연결해 보는 중…
  - 성공: ✓ 서버에 연결됐어요 (`{{ms}}`ms)
  - 실패: §C 블록 (예: "서버를 찾을 수 없어요")
- **버튼**: 주 `연결 확인하고 다음` (확인이 이미 성공했으면 라벨 `다음`) · 보조 `이전`
- **판정 규칙**: `backend_connection_test({ baseUrl, bearerToken: null })` 의 `Config/Dns/Tcp/Tls/Http` 단계가 Pass/Warn 이면 통과. `Auth` 이후 단계(키 없으면 Skip)는 이 화면에선 무시. `InsecureScheme`(http://) 은 Warn → 경고 문구를 띄우되 통과 허용.
- **저장 시점**: 통과 시 `baseUrl` 을 store draft 에 반영하고 `backend_save_settings` 로 **즉시 저장** — 3단계의 매장 목록 호출이 *저장된* 설정을 쓰기 때문 (`cmd` `catalog_client`, 저장값 사용). §E.3 참고.

### B.4 화면 2 — API 키

- **제목**: API 키를 붙여 넣어 주세요
- **설명**: API 키는 이 PC가 매장 서버에 접속할 수 있게 해 주는 비밀번호 같은 값이에요.
- **"키는 어디서 받나요?"** (항상 보이는 회색 상자, 3줄)
  - 서버 관리자(본사 운영 담당)에게 "ACC 매장 서버 API 키"를 요청하세요.
  - 키는 영문·숫자로 된 긴 문자열이에요. 앞뒤 공백은 자동으로 지워요.
  - 다른 매장에서 쓰던 키도 같은 서버라면 그대로 쓸 수 있어요.
- **입력**
  - 라벨: API 키
  - placeholder: 여기에 붙여 넣기 (Ctrl+V)
  - `type="password"` + 오른쪽 아이콘 버튼 `보기`/`숨기기` (`aria-pressed`, `aria-label="API 키 보기"`/`"API 키 숨기기"`)
  - 옆 버튼 `붙여넣기` (`@tauri-apps/plugin-clipboard-manager` `readText`; 실패하면 버튼 숨김)
  - 도움말: 키는 이 PC의 보안 저장소에만 저장되고 화면·로그에 다시 보이지 않아요.
  - 칸 오류(빈 값): API 키를 붙여 넣어 주세요.
  - 칸 경고(공백/줄바꿈 포함 → 자동 제거 후): 앞뒤 공백을 지웠어요.
- **이미 키가 있을 때** (`apiKeyPresent === true`):
  - 상단 상태: ✓ 이 PC에는 이미 API 키가 저장돼 있어요.
  - 라디오 2개: `저장된 키 그대로 쓰기` (기본) / `새 키로 바꾸기`(선택 시 입력칸 표시)
  - 경고(새 키 선택 시, S1 미구현일 때): 새 키를 확인하는 동안 기존 키는 새 키로 바뀌어요. 확인에 실패하면 올바른 키를 다시 넣어야 해요.
- **확인 동작**: 주 버튼 → `apiKeySet(trimmed)` → 입력값 즉시 비움 → `backend_connection_test({ baseUrl, bearerToken: null })` → `Auth` 단계 판정.
  - 진행: 키를 확인하는 중…
  - 성공(`Auth` Pass): ✓ 키가 확인됐어요. 이제 매장을 고를게요.
  - 401(`AuthRejected`) / 403(`AuthForbidden`) / 네트워크: §C
  - 성공 시 `setApiKeyPromptSkipped(false)` + `setBackendTasksAllowed(true)` (부팅 모달 저장과 동일, `ApiKeyPromptDialog.tsx:50-58`) → 다음 부팅에 모달이 다시 뜨지 않고 백그라운드 서비스가 켜짐 (D7 해결).
- **버튼**: 주 `키 확인하고 다음` (저장된 키 그대로일 때 라벨 `확인하고 다음`) · 보조 `이전`
- **보안**: 키는 컴포넌트 로컬 state 에만, 확인 시도 직후 `""` 로 초기화. 자동 저장·오류 원문·토스트·`console` 어디에도 넣지 않음. 테스트로 고정 (§E.6).

### B.5 화면 3 — 매장 선택 / 만들기

- **제목**: 이 PC가 놓인 매장을 골라 주세요
- **설명**: 매장은 서버에서 장치와 운영시간을 묶는 단위예요. 이미 등록된 매장이면 고르기만 하면 돼요.
- **상단 필터 줄**
  - 라벨: 나라 (기존 `CountryCodeInput` 재사용 — 이름 검색 가능) · 기본값: 저장된 `storeCountryCode` → 앱 설정 `pingCountryCode` → `KR` 순
  - 도움말(작게): 서버가 나라별로 매장을 나눠 보관해요.
  - 검색칸: 라벨 `매장 검색`, placeholder `매장 이름으로 찾기` (클라이언트 필터, 대소문자·공백 무시)
- **목록** (`role="listbox"`, 행 = `role="option"`, 라디오형 단일 선택)
  - 행: **매장 이름** (굵게) + 회색 보조 `PC {{n}}대 등록됨` (상세는 선택 시 지연 로드 → 로드 전에는 보조 없음)
  - 현재 이 PC가 등록된 매장이면 배지 `현재 매장` + 맨 위 고정 + 기본 선택
  - 로딩: 매장 목록을 불러오는 중… (스켈레톤 3줄)
  - 검색 결과 없음: "{{query}}"와 이름이 같은 매장이 없어요. → 버튼 `"{{query}}" 매장 새로 만들기`
  - **빈 상태** (그 나라에 매장 0개): 제목 `{{country}}에는 아직 등록된 매장이 없어요` · 설명 `이 PC가 첫 매장이라면 새로 만들어 주세요.` · 버튼 `새 매장 만들기`
  - 목록 아래 항상: 링크 버튼 `찾는 매장이 없나요? 새 매장 만들기`
- **새 매장 만들기** (같은 화면 안에서 목록을 대체하는 폼 — 별도 뒤로 가기 링크 없이 푸터 `이전` 이 폼을 닫고 목록으로 돌아감)
  - 제목/설명이 바뀜: `새 매장 정보를 입력해 주세요` · `지금은 정보만 적어 두고, 매장은 마지막 단계에서 '등록하기'를 눌러야 서버에 만들어져요.` — **매장은 6단계 `등록하기` 에서만 생성**되고, 이 폼에서는 서버에 아무것도 쓰지 않음
  - 나라 — 목록 화면과 같은 `CountryCodeInput` 을 폼에서도 그대로 편집 (읽기 전용 줄·`바꾸기` 없음, 나라는 이 칸 한 곳에만 보임). 아래 도움말은 입력한 코드가 유효하면 나라 이름을 붙여 `대한민국 · 서버가 나라별로 매장을 나눠 보관해요.`, 아니면 이름 없이 표시. 목록에 없는 값은 `목록에 있는 나라를 골라 주세요.`
  - 매장 이름 * — placeholder `예: 젠틀몬스터 하우스 도산` · 도움말 `간판에 쓰인 이름이면 충분해요.` · 오류 `매장 이름을 넣어 주세요.` (검색어가 있으면 그 값으로 미리 채움) / 목록에 같은 이름이 있으면 경고 `같은 이름의 매장이 이미 있어요. [목록에서 보기]`
  - 주소 * — placeholder `예: 서울 강남구 압구정로46길 50` · 오류 `주소를 넣어 주세요.`
  - 접힌 `더 입력하기 (선택)`:
    - 시간대 — 기본 `Intl.DateTimeFormat().resolvedOptions().timeZone` → 앱 설정 `pingTimeZoneId` · 도움말 `이 PC의 시간대로 미리 채웠어요.`
    - 위도 / 경도 — placeholder `예: 37.5245` / `예: 127.0383` · 도움말 `지도 앱에서 매장을 길게 눌러 나오는 숫자예요. 비워 두면 나중에 서버에서 고칠 수 있어요.` · 오류 `숫자로 넣어 주세요 (예: 37.5245).`
    - 영업시간 — 안내문만: `매일 09:00–18:00으로 등록돼요. 실제 영업시간은 등록 후 설정 › 운영시간에서 맞추세요.` (요일 표 입력 제거, J9)
  - **오류 요약**: `새 매장으로 계속` 이 실패하면 폼 맨 위에 `role="alert"` 블록 `확인이 필요한 항목 {{n}}개` + 잘못된 칸마다 링크(누르면 그 칸으로 포커스·스크롤). 포커스는 첫 번째 잘못된 칸으로 가고, 칸을 고칠 때마다 요약이 줄어듦. 이미 표시된 오류는 값이 맞아지는 즉시 사라지고, 타이핑만으로 새 오류가 생기지는 않음
  - **같은 이름 확인**: 같은 이름 경고가 있는 채로 `새 매장으로 계속` 을 누르면 이름 칸 아래에 인라인 확인 블록(`role="alertdialog"`) `같은 이름의 매장이 이미 있어요` — `'{{name}}' 매장이 이미 서버에 있어요. 그래도 같은 이름으로 새로 만들까요?` · 버튼 `다른 이름으로 바꾸기`(포커스 기본, 블록 닫고 이름 칸으로) / `그래도 만들기`. 블록이 열려 있는 동안 푸터 주 버튼은 비활성(Enter 로도 우회 불가, `이전` 은 유지), Esc 는 블록만 닫음. 확인은 그 이름에만 유효 — 이름을 고치면 다시 물음
  - **카드 레이아웃**: 진행 헤더·제목과 푸터는 고정, 폼 본문만 카드 안에서 스크롤(창 높이에 맞춘 compact 카드). 아래에 내용이 더 있으면 본문 하단에 스크롤 페이드 표시. 새로 뜬 오류는 본문 안에서 보이도록 자동 스크롤
- **버튼**: 기존 매장 선택 시 주 `이 매장으로 계속` · 새 매장 폼일 때 주 `새 매장으로 계속` (아직 서버에 만들지 않음 — 6단계에서 생성) · 보조 `이전`
- **선택 시 동작**: 기존 매장 → `backend_get_store_detail` (PC 목록·오브제 목록 확보). 실패 시 §C 블록 + `다시 시도`.
- **제거되는 것**: 매장 정보 "수정" 패널(`RW/StoreStep.tsx:57-111`). 등록 마법사의 목적(이 PC 연결)과 무관한 서버 카탈로그 편집이므로 범위 밖 — §F Q1.

### B.6 화면 4 — 이 PC 등록

- **제목**: 이 PC를 어떤 이름으로 등록할까요?
- **설명**: 서버 화면에서 이 이름으로 이 PC를 구분해요. 매장 안 위치를 붙이면 찾기 쉬워요.
- **분기 A — 이 PC가 이미 그 매장에 등록돼 있음** (저장된 `pcId` 가 3단계 상세 `pcs` 에 있음):
  - 목록에서 그 PC가 골라져 있고 배지 `이 컴퓨터로 이미 등록된 PC` 로 표시 (예전 ✓ 상태 카드는 배지로 대체, Round 4 Item 4)
  - 라벨 `PC 이름` 입력(현재 이름으로 채움) · 도움말 `이름을 바꾸면 등록할 때 서버에도 반영돼요.`
  - 주 `다음` (변경 없으면 서버 호출 없음; 바뀌면 6단계에서 `backend_update_pc`)
- **분기 B — 새로 등록**:
  - 라벨 `PC 이름` * · 기본값 = 컴퓨터 이름(S2) 또는 `{{storeName}} PC {{n}}` (n = 기존 PC 수 + 1) · placeholder `예: 도산 1층 카운터 PC`
  - 도움말: `컴퓨터 이름으로 미리 채웠어요. 그대로 써도 돼요.` (S2 없으면 `매장 이름으로 미리 채웠어요.`)
  - 오류: `PC 이름을 넣어 주세요.` / 같은 매장에 같은 이름 PC 존재 시 경고(차단 아님): `이 매장에 같은 이름의 PC가 있어요. 이 PC가 그 PC라면 위 목록에서 고르세요.`
- **PC 고르기 (Round 4 Item 4, 기존 매장에 PC가 1대 이상일 때만, 접지 않고 항상 보임)**: 이름 칸 위 라디오 그룹 `이 PC는 어느 PC인가요?` + 도움말 `다시 설치했거나 교체한 PC라면 예전 PC를 고르세요. 고르기만 해서는 서버에 아무것도 바뀌지 않아요.`
  - 서버 PC마다 한 줄: 이름 + `장치 {{n}}대` + (저장된 `pcId` 와 같으면) 배지 `이 컴퓨터로 이미 등록된 PC` + (PC 이름 = 컴퓨터 이름이면) 안내 `컴퓨터 이름과 같아요`
  - 마지막 줄 `새 PC로 등록` (`등록하기를 누르면 서버에 이 PC를 새로 만들어요.`) — 기본 선택. 저장된 `pcId` 가 목록에 있으면 그 PC가 기본(분기 A). 컴퓨터 이름과 같은 PC가 있어도 자동으로 고르지 않음(안내 + 같은 이름 경고만).
  - 기존 PC를 고르면 이름 칸 = 그 PC 이름(분기 A, 바꾸면 6단계에서 `backend_update_pc`), `새 PC로 등록` 으로 돌아가면 제안 이름(또는 직전에 넣던 새 이름). PC가 바뀌면 장치 연결 행은 리셋(`PC_CHOICE`) — 이전 PC의 오브제가 새 PC로 새지 않음.
- **소프트웨어 버전 입력 없음** — 저장값을 그대로 보냄 (서버 보고 값은 Rust `build_sw_version` 이 앱 버전으로 만든다, J10).
- **버튼**: 주 `다음` · 보조 `이전`

### B.7 화면 5 — 장치 ↔ 서버 오브제 연결

- **제목**: 매장 장치를 서버에 연결할게요
- **설명**: 서버는 장치 한 대를 '오브제'라고 불러요. 장치마다 서버의 어느 오브제인지 짝지어 주면 상태가 그 이름으로 올라가요.
- **장치 목록의 출처**: 저장 목록(`savedDevicesStore`) ∪ 지금 찾은 장치(`deviceStore.order`), 장치 번호 오름차순. 행 = 장치 1대.
- **행 구성**: `장치 {{id}} · {{name}}` + 연결 상태 점(연결됨/응답 없음, 텍스트 병기) + 선택 상자(`Select`, 라벨 `{{name}}의 서버 오브제`)
  - 선택지: `새로 만들기: "{{name}}"` / 이 PC의 기존 오브제들(`{{objectName}}`, ID 미표시) / `연결 안 함`
  - 다른 장치가 이미 고른 오브제는 `(장치 {{otherId}}에 연결됨)` 표시 + 고르면 그쪽을 `연결 안 함`으로 바꾸고 안내: `장치 {{otherId}}의 연결을 해제했어요.`
- **자동 제안 (화면 진입 시 1회, 사용자가 손댄 행은 덮어쓰지 않음)**
  1. 저장된 매핑(`deviceObjectMappings`)이 있고 그 오브제가 이 PC 목록에 있으면 그대로
  2. 장치 이름 ↔ 오브제 이름 정규화(공백·대소문자·`-`/`_` 무시) 완전 일치
  3. 나머지: 이 PC에 오브제가 **0개**(새 PC/새 매장)면 `새로 만들기`, 아니면 `연결 안 함`
  - 상단 요약 줄(`aria-live`): `{{matched}}대는 기존 오브제와 이름이 같아 미리 짝지었어요. {{create}}대는 새로 만들어요.`
- **빈 상태 (장치 0대)**: 제목 `아직 찾은 장치가 없어요` · 설명 `장치를 먼저 찾으면 자동으로 짝지어 드려요. 지금 건너뛰고 나중에 연결해도 돼요.` · 버튼 `장치 찾으러 가기`(→ `/setup/connection`, 진행 상태 저장됨) · 주 `나중에 연결하고 다음`
- **서버에만 있고 장치가 없는 오브제**: 접기 `연결할 장치가 없는 서버 오브제 {{n}}개` (이름 목록만; 행동 없음)
- **새로 만들 오브제의 서버 필드** (사용자에게 묻지 않음, §F Q3 확인 필요): `objectName = 장치 이름`, `objectOperationTime = 09:00–18:00`, `operationStatus = "PLAY"`, `scheduleFlag = false`, `firmwareVersion = { boardId: String(장치번호), boardType: "ACC", version: (알려진 펌웨어 버전 ?? "unknown") }`
- **버튼**: 주 `다음` (전부 `연결 안 함`이면 라벨 `나중에 연결하고 다음`) · 보조 `이전`
- 이후 수정은 등록 상태 카드의 `장치 연결 고치기`(기존 `MappingDialog` 를 이 행 UI로 교체)에서 같은 화면으로.

### B.8 화면 6 — 확인 · 등록 · 완료

**6a. 확인 (등록 전)**

- **제목**: 이대로 등록할까요?
- **설명**: `등록하기`를 누르면 아래 내용이 서버에 반영되고 이 PC에 저장돼요.
- **요약 목록** (항목마다 오른쪽 `바꾸기` 링크 → 해당 단계로 이동)
  - 서버: 기본 서버 (`robot-monitor-api.innergm.com`) ✓ 연결됨
  - API 키: ✓ 확인됨
  - 매장: `{{storeName}}` — `새로 만들어요` / `기존 매장`
  - 이 PC: `{{pcName}}` — `새로 등록해요` / `기존 등록 사용` / `이름을 바꿔요`
  - 장치 연결: `{{mapped}}대 연결 · 새 오브제 {{create}}개 만들기 · {{skipped}}대 나중에`
- **동기화 스위치** (`Switch`, 기본 켜짐): 라벨 `서버 동기화 켜기` · 도움말 `켜 두면 {{interval}}초마다 장치 상태를 서버에 보내요. 끄면 등록만 하고 보내지 않아요.`
- **등록 후 선택 (새 매장일 때만, Round 4 Item 5)**: 본문 맨 끝, `등록하기` 푸터 바로 위에 라디오 그룹 `등록이 끝나면 어떻게 할까요?`
  - `서버에 등록만 하고 마치기` (**기본 선택**) — 도움말 `이 프로그램의 매장·PC 설정과 장치 연결은 그대로 둬요.`
  - `방금 만든 매장·PC를 이 프로그램에 바로 연결하기` — 도움말 `이 프로그램이 새 매장·PC로 바뀌고, 장치 연결과 시간대 기본값이 적용돼요.`
  - **등록만** 의 의미: 서버에 매장(`backend_create_store`)과 PC(`backend_create_pc`)만 만들고 끝. 이 프로그램의 배정은 바꾸지 않음 — `이 PC에 저장`(storeId/pcId/이름/mappings/serverObjects) 생략, 오브제 만들기 생략(오브제는 장치 연결의 일부라 연결할 때 만듦), PING 나라·시간대 기본값 적용 생략, 연결 확인 생략(현재 배정을 확인하는 단계라서). 앞 단계에서 저장한 서버 주소·API 키는 연결 설정이라 그대로 유지.
  - **바로 연결** 은 기존 동작 그대로(배정 저장 + 장치 연결 + 시간대 기본값 + 연결 확인).
  - 등록만을 고르면: 설명이 `등록하기를 누르면 아래 매장과 PC를 서버에 만들어요. 이 프로그램의 설정은 바뀌지 않아요.` 로 바뀌고, 요약의 장치 연결 줄은 `이번에는 장치 연결을 적용하지 않아요`, 그룹 아래 작은 안내 `앞 단계에서 고른 장치 연결은 지금 적용하지 않아요. 나중에 이 매장에 연결할 때 다시 고를 수 있어요.`(장치를 고른 경우만). 동기화 스위치는 로컬 저장의 일부라 숨김. 주 버튼 라벨은 그대로 `등록하기`.
  - 기존 매장(기존 매장에 새 PC 포함)에서는 묻지 않고 항상 바로 연결.
  - **왜 기본이 등록만인가**: 새 매장은 다른 PC/다른 매장용으로 미리 만들어 두는 경우가 있어서, 사용자가 직접 고르지 않는 한 이 프로그램의 로컬 설정이 바뀌지 않는 쪽이 안전함.
  - **왜 확인 화면인가**: 서버 쓰기 직전의 마지막 화면이라서. 완료 화면에서 물으면 로컬 저장을 건너뛰기에는 이미 늦음.
  - 선택은 마법사 상태 `finish: "registerOnly" | "connectNow"` 로 진행 상태에 함께 자동 저장(이 값이 없는 예전 진행 상태는 `registerOnly` 로 복원).
- **버튼**: 주 `등록하기` · 보조 `이전`

**6b. 등록 중 (커밋 러너)** — 주 버튼 자리에 진행 목록(`role="status"`, 항목별 아이콘 대기/진행/✓/✗):

1. 매장 만들기 (`backend_create_store`, 새 매장일 때만)
2. PC 등록 (`backend_create_pc` / 이름 변경 시 `backend_update_pc`)
3. 오브제 만들기 `{{done}}/{{total}}` (`backend_create_object` 순차)
4. 이 PC에 저장 (`backend_save_settings` — storeId/Name/CountryCode, pcId/Name, mappings, serverObjects, isSyncEnabled, baseUrl)
5. 연결 확인 (`backend_connection_test(null)` — 저장된 설정으로 끝까지)

- 각 생성 결과 ID 는 **즉시** 진행 상태(`created.storeId/pcId/objectIds[deviceId]`)에 기록·자동 저장 → 실패 후 `다시 시도`/재실행 시 이미 만든 것은 건너뜀 (롤백 대신 재개; J13/D4 해결).
- 실패 시: 실패 항목에 §C 블록 + 주 `다시 시도`(실패 항목부터) · 보조 `이전 단계로` · 아래 안내 `이미 만들어진 항목({{list}})은 그대로 두고 이어서 진행해요.`
- 5번(연결 확인)이 Warn/Fail 이어도 등록 자체는 성공으로 처리, 완료 화면에 주의 줄로 표시.
- 새 매장 + `서버에 등록만 하고 마치기` 이면 계획은 1·2번뿐이고 진행 목록도 그 두 줄만 보임 (`buildCommitPlan`). 재개 규칙(이미 만든 것은 건너뜀)은 같음.

**6c. 완료 화면**

- **제목**: 연결이 끝났어요
- **설명**: 이 PC가 `{{storeName}}` 매장의 `{{pcName}}`(으)로 등록됐어요.
- **이제 이렇게 돼요** (목록)
  - 동기화 켜짐: `{{interval}}초마다 장치 상태가 서버로 올라가요.` / 꺼짐: `서버 동기화는 꺼져 있어요. 매장/서버 설정에서 언제든 켤 수 있어요.`
  - 장치 `{{mapped}}대`가 서버 오브제와 연결됐어요. (0대면: `장치 연결은 나중에 매장/서버 설정에서 할 수 있어요.`)
  - 연결 확인 결과: ✓ `서버 연결 정상` / ⚠ `연결은 됐지만 확인이 필요한 항목이 있어요 → [진단에서 보기]`
- **다음에 할 일** (카드 링크 2개): `운영시간 맞추기` (→ `/setup/hours`) · `장치 연결 고치기` (→ 등록 상태 카드)
- **버튼**: 주 `현황 보러 가기` (→ `/dashboard`) · 보조 `닫기` (→ 매장/서버 설정 상태 카드)
- 진행 상태 저장 키 삭제.

**6c'. 완료 화면 — 새 매장을 `서버에 등록만 하고 마치기` 로 끝낸 경우**

- **제목**: 서버에 등록했어요
- **설명**: `매장: '{{store}}' · PC 이름: '{{pc}}'` (이름은 따옴표로 감싸고 받침에 따라 바뀌는 조사를 붙이지 않음. 로컬 설정이 바뀌지 않았으므로 이름은 마법사 입력값에서 가져옴)
- **이제 이렇게 돼요**: `기본 운영시간(매일 09:00–18:00)을 넣어 뒀어요.` · `이 프로그램은 아직 연결하지 않았어요. 나중에 연결하려면 마법사를 다시 열고 이 매장을 고르세요.`
- 로컬 배정에 기대는 `다음에 할 일`(`운영시간 맞추기` / `장치 연결 고치기`)과 `현황 보러 가기` 는 숨김. 버튼은 주 `닫기` 하나.
- 설정 화면의 등록 상태 카드는 로컬 설정을 읽으므로 그대로(예전 배정 또는 미등록).

### B.9 공통 동작 요약

| 항목 | 규칙 |
|---|---|
| 이전 | 모든 단계(1~6a)에서 입력 유지한 채 이동. 6b 진행 중에는 비활성 |
| 나중에 하기 | 6b 진행 중 제외 언제나. 상태 저장 후 닫힘 → 상태 카드에 `이어서 하기` 표시 |
| 안전한 기본값 | 기본 서버, 저장된 키 유지, 현재 매장/PC 기본 선택, 동기화 켜짐, 모르는 장치는 새 PC일 때만 자동 생성 |
| 되돌릴 수 없는 동작 | 오직 6a `등록하기`. 그 전엔 서버에 아무것도 만들지 않음 (예외: 2단계 키 저장 — S1 로 제거 가능) |
| 키보드 | Enter = 주 버튼(입력칸 포커스 시 포함, 콤보박스 목록 열림 시 제외), Esc = 나중에 하기(확인 없이 — 상태가 저장되므로), Alt+← = 이전 |

---

## C. 오류 메시지 카탈로그

### C.1 분류 입력

- **연결 테스트 결과**(1·2·6b-5): `BackendConnectionTestCodeDto` 로 타입이 있음 → 코드로 바로 매핑.
- **카탈로그 IPC 실패**(3·6b-1~3): Rust 가 `Err(String)` 으로 서버 바디/전송 오류 원문만 넘김(`app/src-tauri/crates/acc-backend/src/error.rs:119-125`, 상태 코드 없음) → 프런트 분류기(`lib/serverErrorText.ts`)를 **확장**해 사용: `errorCode` JSON 필드, 본문 속 `\b4xx|5xx\b`, 전송 오류 문구.
- **오프라인**: 호출 전 `navigator.onLine === false` 이면 호출하지 않고 바로 `offline`.
- **입력 오류**: 로컬 검증 (서버 호출 전).

### C.2 카탈로그

모든 블록은 `[아이콘] 제목(원인)` / `해결 방법` / `[행동 버튼]` / `자세히 보기(원문, 키 미포함)` 구조. i18n 키 접두 `RegWizard_Err_*`.

| 키 | 언제 (판정) | 제목 (원인) | 해결 방법 | 행동 버튼 |
|---|---|---|---|---|
| `Unauthorized` | 테스트 `AuthRejected`, 또는 IPC 401 / `errorCode: UNAUTHORIZED` | API 키가 맞지 않아요 | 키를 다시 복사해서 붙여 넣어 보세요. 앞뒤가 잘렸거나 다른 서버용 키일 수 있어요. | `키 다시 입력` (→ 2단계, 입력칸 포커스) |
| `Forbidden` | 테스트 `AuthForbidden`, IPC 403 / `FORBIDDEN` | 이 키로는 접근할 수 없어요 | 서버 관리자에게 이 키의 권한을 확인해 달라고 하세요. 사내망·매장망이라면 이 PC의 접속이 허용(allowlist)돼 있는지도 함께 물어보세요. | `다시 시도` · `안내 문구 복사` |
| `Network` | `DnsFailed`/`TcpRefused`/`TcpFailed`/`HttpFailed`, IPC 원문이 연결 실패 | 서버에 연결할 수 없어요 | 인터넷이 되는지 확인하세요. 매장·사무실 네트워크가 외부 서버를 막고 있을 수 있어요 — 네트워크 담당자에게 `{{host}}` 접속 허용을 요청하세요. | `다시 시도` · `연결 진단 열기`(→ `/diagnostics/status`) |
| `Timeout` | `TcpTimeout`/`HttpTimeout`/`Timeout`, IPC 원문 timed out | 서버 응답이 너무 늦어요 | 네트워크가 느리거나 방화벽이 연결을 붙잡고 있을 수 있어요. 잠시 후 다시 시도하고, 계속되면 네트워크 담당자에게 문의하세요. | `다시 시도` |
| `Tls` | `TlsFailed` | 보안 연결을 맺지 못했어요 | 회사 보안 프로그램이나 프록시가 연결을 가로채고 있을 수 있어요. PC 날짜·시간이 맞는지도 확인하세요. | `다시 시도` · `연결 진단 열기` |
| `BadUrl` | `InvalidUrl`, 로컬 URL 검증 실패 | 서버 주소 형식이 맞지 않아요 | `https://`로 시작하는 전체 주소를 넣거나 기본 서버로 되돌리세요. | `기본 서버로 되돌리기` |
| `Insecure` (경고) | `InsecureScheme` | 암호화되지 않은 주소예요 (http://) | 시험용 서버가 아니라면 `https://` 주소를 쓰세요. 그대로 계속할 수는 있어요. | (없음 — 주 버튼 유지) |
| `NotFound` | `EndpointNotFound`, IPC 404 | 서버에서 찾을 수 없어요 | 매장 단계: `매장이 서버에서 지워졌을 수 있어요. 목록을 새로 불러와 다시 골라 주세요.` 서버 단계: `서버 주소 뒤에 경로가 붙어 있지 않은지 확인하세요.` | `목록 새로고침` / `기본 서버로 되돌리기` |
| `Conflict` | IPC 409 / `errorCode` ∈ {`CONFLICT`,`DUPLICATE`,`ALREADY_EXISTS`} | 같은 이름이 이미 서버에 있어요 | 매장: `목록에서 그 매장을 골라 주세요.` PC: `예전 등록을 이어 쓰거나 이름을 바꿔 주세요.` 오브제: `기존 오브제와 연결하거나 장치 이름을 바꿔 주세요.` | `목록에서 고르기`(해당 단계로) |
| `BadRequest` | IPC 400/422 / `errorCode` ∈ {`BAD_REQUEST`,`VALIDATION_ERROR`,`INVALID_*`} | 서버가 입력값을 받아들이지 않았어요 | 표시된 항목을 확인해 주세요. 계속되면 `자세히 보기` 내용을 서버 관리자에게 보내 주세요. | `해당 단계로 가기` · `안내 문구 복사` |
| `Server` | `ServerError`, IPC 5xx | 서버에 일시적인 문제가 있어요 | 이 PC 문제는 아니에요. 몇 분 뒤 다시 시도하고, 계속되면 서버 관리자에게 알려 주세요. | `다시 시도` |
| `Offline` | `navigator.onLine === false` | 이 PC가 인터넷에 연결돼 있지 않아요 | 네트워크 케이블이나 Wi-Fi를 확인한 뒤 다시 시도하세요. | `다시 시도` |
| `InvalidResponse` | `InvalidResponse`/`Redirected`/`UnexpectedStatus` | 서버가 예상과 다른 응답을 보냈어요 | 로그인 페이지나 프록시가 대신 응답했을 수 있어요. 기본 서버를 쓰는지 확인하세요. | `다시 시도` · `연결 진단 열기` |
| `KeyStore` | `api_key_set` 실패 | 이 PC에 키를 저장하지 못했어요 | 앱을 다시 시작한 뒤 시도해 주세요. 계속되면 지원 담당자에게 알려 주세요. | `다시 시도` |
| `Unknown` | 그 외 | 알 수 없는 문제가 생겼어요 | 잠시 후 다시 시도하세요. 계속되면 `자세히 보기` 내용을 복사해 서버 관리자에게 보내 주세요. | `다시 시도` · `안내 문구 복사` |

**입력 오류 (칸 아래 인라인, `aria-describedby` 연결)**

| 키 | 문구 |
|---|---|
| `RegWizard_Field_Required` | `{{field}}을(를) 넣어 주세요.` (필드별 문구는 B 의 각 화면 참고) |
| `RegWizard_Field_Url` | 주소 형식이 맞지 않아요. `https://`로 시작하는 전체 주소를 넣어 주세요. |
| `RegWizard_Field_Number` | 숫자로 넣어 주세요 (예: 37.5245). |
| `RegWizard_Field_Country` | 목록에 있는 나라를 골라 주세요. |

**규칙**: `안내 문구 복사`는 `제목 + 해결 방법 + 시각 + 서버 호스트 + 원문(HTML 제거)`만 복사 — API 키·Bearer 는 원문에 없고(`docs/server-connection-test-plan.md` 마스킹), 추가로 복사 직전 `apiKeyPresent` 여부만 적는다. 마법사 호출은 토스트를 띄우지 않음(§E.3, E2 해결).

---

## D. ServerPanel 재진입 — 등록 상태 카드

`/setup/server` (`app/src/routes/setup/ServerTab.tsx`) 의 왼쪽 열 맨 위를 **`RegistrationStatusCard`** 하나로 바꾼다. 기존 cascade(`ServerPanel`)·접속 정보(`ConnectionSection`)·로컬 PC 설정(`LocalPanel`)은 그 아래 `Disclosure "고급 설정 (지원 담당자용)"` 로 접어 넣는다 (기능은 유지, 기본 닫힘).

### D.1 미등록 (빈 상태) — 저장된 `storeId` 또는 `pcId` 가 비어 있음

- 제목: **아직 매장 서버에 연결되지 않았어요**
- 설명: 연결하면 장치 상태를 서버에서 볼 수 있고, 운영시간을 서버에서 받아올 수 있어요. 약 3–5분 걸려요.
- 주 버튼: `매장 서버 연결 시작` (→ 마법사 0단계)
- 진행 중 상태가 저장돼 있으면: 설명 아래 `{{date}}에 {{stepName}} 단계까지 했어요.` + 주 버튼 `이어서 하기` + 보조 `처음부터`

### D.2 등록됨

- 제목: **매장 서버에 연결돼 있어요** (동기화 꺼짐이면 **등록돼 있어요 · 동기화 꺼짐**)
- 정의 목록(`<dl>`), 각 줄 라벨/값:
  - 서버 — `robot-monitor-api.innergm.com` (기본 서버면 `(기본)`)
  - 매장 — `{{storeName}}` · `{{country 이름}}`
  - 이 PC — `{{pcName}}`
  - 연결된 장치 — `{{n}}대` (`deviceObjectMappings.length`; 서버 목록에 없는 매핑이 있으면 ⚠ `{{m}}대는 서버에서 찾을 수 없어요`)
  - 서버 동기화 — 인라인 `Switch` (켜짐/꺼짐; 바꾸면 즉시 `save()` — 현재 상단 "저장" 버튼 의존 제거)
  - 마지막 동기화 — `serverMonitorStore.status.lastSuccessAt` 상대시간(`{{n}}분 전`), 없으면 `아직 없음`; `lastFailureAt` 가 더 최근이면 ⚠ `{{n}}분 전 실패 — [연결 진단 열기]`
  - API 키 — `저장됨` / ⚠ `없음 — [키 넣기]`(→ 마법사 2단계 단독)
- 버튼: 주 `등록 수정` (→ 마법사 1단계부터, 현재 값으로 모두 채워진 상태; 0단계 생략) · 보조 `장치 연결 고치기` (→ 마법사 5단계 단독 모드: 5 → 저장만, 등록 단계 없음) · 링크 `연결 진단 열기`
- 단독 모드(키만 / 장치 연결만): 진행 표시 대신 제목 옆 `매장/서버 설정으로 돌아가기`, 주 버튼은 `저장`.

### D.3 기존 화면 요소 처리

| 요소 | 처리 |
|---|---|
| `ServerTab.tsx:45-47` 상단 "저장" | 고급 설정 접기 안으로 이동 (마법사·상태 카드는 자체 저장) |
| `ServerPanel` (국가→매장→PC, 서버 값 적용, 등록 마법사 열기) | 고급 접기로 이동, "등록 마법사 열기" 버튼과 국가 코드 게이트 **삭제** (N1) |
| `ConnectionSection` | 고급 접기로 이동. API 키 "설정" 버튼은 `마법사의 API 키 단계 열기` 링크로 대체 |
| `LocalPanel` | 고급 접기. 매장 ID/PC ID 칸 위에 경고 `직접 바꾸면 서버 연결이 끊길 수 있어요. 보통은 위의 '등록 수정'을 쓰세요.` (J16). 라벨/필드명 번역은 C2 범위로 남김 |
| `MappingList` (오른쪽 열) | 유지하되 헤더 버튼 `매핑 편집` → `장치 연결 고치기`(마법사 5단계 단독). 열 이름 `서버 오브제 ID/로컬 ID` → `서버 오브제/장치 번호` |
| `ApiKeyPromptDialog` (부팅 모달) | 이번 범위에서는 유지하되 설명에 `설정 › 매장/서버에서 안내에 따라 연결할 수도 있어요.` 추가. 모달 → 마법사 대체는 S5(`ia-renewal-plan.md`) 후속 |

---

## E. 구현 계획

### E.1 파일별 변경

| 파일 | 변경 |
|---|---|
| `app/src/routes/backend-settings/ServerWizard/` **(신규 디렉터리, 기존 `RegistrationWizard/` 대체)** | 아래 E.4 구조 |
| `RW/index.tsx`, `RW/StoreStep.tsx`, `RW/PcStep.tsx`, `RW/ObjectStep.tsx`, `RW/types.ts`, `RW/validation.ts` (+ 테스트) | **삭제** (ServerWizard 로 대체). `RW/invariantFloat.ts`(+test)는 새 디렉터리로 이동해 위도/경도 파싱에 재사용 |
| `app/src/routes/backend-settings/RegistrationStatusCard.tsx` (+test) **신규** | §D |
| `app/src/routes/backend-settings/ServerPanel.tsx` | `RegistrationWizard` import·버튼·`isRegistrationAvailable` 제거 (`:8, :43-45, :101-115`) |
| `app/src/routes/backend-settings/MappingList.tsx` | 버튼 라벨/동작 교체(5단계 단독 모드 열기), 열 이름 키 교체. `MappingDialog.tsx`(+test) 는 5단계 화면이 대체하므로 삭제, `mappingEditor.ts` 의 중복 검사 로직은 5단계 순수 함수로 이동·재사용 |
| `app/src/routes/setup/ServerTab.tsx` | 레이아웃: 상태 카드 → (마법사 활성 시 마법사 화면) → 고급 접기. 상단 저장 버튼을 고급 안으로 |
| `app/src/routes/setup/SetupPage.tsx` / `App.tsx` | 라우트 `/setup/server/connect` 추가 (마법사; `?step=key` / `?step=devices` 로 단독 모드). 딥링크 가능 → 대시보드·진단 힌트에서 연결 가능 |
| `app/src/stores/backendSettingsStore.ts` | `applyRegistrationResult`(`:384-434`) 제거. 새 액션은 추가하지 않고 커밋 러너가 `setLocalField` 묶음 + `save()` 를 호출 (기존 액션 재사용). `save()` 성공/실패를 반환값으로 노출하도록 `Promise<boolean>` 로 변경(기존 호출부는 무시해도 무방) |
| `app/src/lib/serverErrorText.ts` (+test) | 카테고리 `conflict`, `bad_request`, `timeout` 추가 (409/400/422, `errorCode` 목록, `timed out` 분리). 기존 호출부 결과 불변 확인 테스트 |
| `app/src/ipc/backend.ts` | 마법사 전용으로만 쓰이는 `backendCreateStore/UpdateStore/CreatePc/UpdatePc/CreateObject/UpdateObject` 를 bare `invoke` 로 전환 (인라인 오류가 있으므로 토스트 중복 제거, E2). `apiKeySet`, `backendSaveSettings`, `backendConnectionTest` 는 다른 호출부가 있어 그대로 두고, 마법사는 토스트 억제가 필요한 경우를 위해 `{ quiet?: boolean }` 대신 **bare 버전 3개를 추가**: `apiKeySetQuiet`, `backendSaveSettingsQuiet`, `backendConnectionTestQuiet` |
| `app/src/i18n/ko.json`, `en.json` | `RegWizard_*`, `RegStatus_*`, `RegWizard_Err_*` 추가 (key parity 테스트 `i18n.test.tsx:31-40` 때문에 en 동시 추가). 사용 안 하게 되는 `BackendRegistration_*` 키 삭제 |
| `app/src/routes/backend-settings/ApiKeyPromptDialog.tsx` | 설명 문구 키만 교체 |
| `docs/manual/*` (해당 장) | 새 흐름 스크린샷·문구로 갱신 (구현 PR 에서) |

### E.2 백엔드 — 기존 계약 재사용, 소형 추가는 선택

**필수 변경 없음.** 사용 계약: `backend_get_settings`, `backend_save_settings`, `backend_get_store_list`, `backend_get_store_detail`, `backend_create_store`, `backend_create_pc`, `backend_update_pc`, `backend_create_object`, `api_key_get_presence`, `api_key_set`, `backend_connection_test`, `backend_tasks_set_allowed`(기존 `useBackendServices` 경유).

선택 추가 (각각 독립, 없어도 계획대로 동작):

| ID | 내용 | 이유 | 없을 때 |
|---|---|---|---|
| **S1 (권장)** | `BackendConnectionTestOverridesDto` 에 `apiKey: Option<String>` 추가 — `apply_overrides` 에서 `config.api_key` 교체 (`app/src-tauri/src/commands/connection_test.rs` 의 overrides 적용부 1줄 + DTO 필드 1개 + ts-rs 미러 1개) | 키를 **저장하기 전에** 검증 → 오타 키로 기존의 멀쩡한 키를 덮어쓰는 일 방지 | 저장 → 검증 순서. 화면 2의 경고 문구로 고지, "저장된 키 그대로 쓰기" 기본값으로 위험 축소 |
| **S2** | `system_hostname() -> String` 명령 (`std::env::var("COMPUTERNAME")` → `HOSTNAME` → `""`, 의존성 추가 없음) | 화면 4 PC 이름 자동 채움 | `{{storeName}} PC {{n}}` 로 채움 |

주의: app 크레이트(`animatronics-control-center`)는 이 환경에서 빌드 불가 → S1/S2 는 Windows CI 가 첫 컴파일러. S1 의 순수 로직(`apply_overrides`)은 `acc-backend` 에 있으면 여기서 테스트 가능하므로 그쪽에 두는 것을 우선 검토.

### E.3 데이터 흐름의 함정 (구현 시 반드시 지킬 것)

1. **카탈로그 호출은 저장된 설정을 쓴다** (`cmd` `catalog_client` → `backend_settings` lock). 그래서 화면 1 통과 즉시 `baseUrl` 을 저장해야 화면 3 목록이 새 주소로 간다. `backend_save_settings` 는 저장 후 실행 중인 백그라운드 서비스를 재시작하고, `storeId`+`pcId` 가 있으면 PC 메타데이터 PUT 을 한 번 보낸다 — 재진입(등록 수정)에서도 무해(멱등 heartbeat).
2. **연결 테스트는 저장된 API 키를 쓴다** (overrides 는 baseUrl/bearer 만, S1 전까지). 그래서 화면 2 는 저장 → 테스트 순서.
3. **매장 목록은 나라가 필수** (`GET /stores?country_code=`). 그래서 화면 3 에 나라 필터를 두되 기본값을 채워 사용자가 거의 건드리지 않게 한다.
4. **`Err(String)` 에 HTTP 상태가 없다.** 409 판정은 서버가 본문에 `errorCode` 또는 상태 숫자를 넣어 줄 때만 가능. 실제 서버 응답 형식은 §F Q4 로 확인하고, 안 되면 `Unknown` 으로 떨어진다(행동 버튼은 동일하게 `다시 시도`).
5. 커밋 러너는 **순차** 호출(병렬 금지) — 오브제 생성 순서가 진행 표시와 일치하고, 서버 부하·부분 실패 재개가 단순.

### E.4 컴포넌트 구조

```
routes/backend-settings/ServerWizard/
  index.tsx              ServerWizard — 라우트 화면. machine 상태로 단계 컴포넌트 선택, 진행표시/푸터/포커스 관리
  machine.ts             순수 reducer + 타입 (WizardState, WizardEvent, canAdvance(), stepOrder(mode))
  persistence.ts         load/save/clear (localStorage "acc:serverWizard:v1"), 7일 만료, 스키마 버전, 키 필드 화이트리스트 직렬화
  classifyWizardError.ts 연결 테스트 코드/IPC 원문/오프라인 → RegWizard_Err_* 키 + 행동
  suggestMappings.ts     자동 제안 순수 함수 (B.7 규칙 1–3), 중복 해제
  commitPlan.ts          draft → 실행 항목 목록(생성/갱신/저장/확인), created ID 반영해 이미 된 항목 skip
  useCommitRunner.ts     commitPlan 을 순차 실행, 진행/오류/재시도, created ID 즉시 persist
  WizardFrame.tsx        제목/설명/진행표시/푸터 슬롯 (단계 컴포넌트는 본문만)
  ErrorBlock.tsx         §C 블록 (role="alert", 행동 버튼, Disclosure 원문, 복사)
  steps/IntroStep.tsx  ServerStep.tsx  ApiKeyStep.tsx  StoreStep.tsx  PcStep.tsx  DevicesStep.tsx  ReviewStep.tsx  DoneStep.tsx
routes/backend-settings/RegistrationStatusCard.tsx
```

재사용 프리미티브: `Button`, `Input`, `Select`, `Switch`, `Progress`, `Disclosure`(`components/ui/*`), `CountryCodeInput`, `ConnectionTestSteps`(`BS/ConnectionTestSection.tsx:43` — 1단계 `자세히 보기` 안에 10단계 결과 표시), `cn`. 색은 기존 토큰만: 성공 `--conn-success-fg/bg`, 주의 `--conn-caution-fg/bg`, 오류 `--conn-critical`, 보조 `--muted-foreground` (`app/src/app.css`). `Field` 는 라벨-오른쪽 컨트롤 가로 배치라 폼에는 부적합 → 마법사 안에서는 라벨 위/도움말 아래 세로 배치를 `WizardField` 로 작게 둔다(마법사 전용, 1개 파일 안).

### E.5 상태 머신

```ts
type StepId = "intro" | "server" | "key" | "store" | "pc" | "devices" | "review" | "commit" | "done";
type Mode = "full" | "edit" | "keyOnly" | "devicesOnly";      // 상태 카드 진입점별
interface WizardState {
  mode: Mode; step: StepId;
  server:  { baseUrl: string; check: Check };                 // Check = idle|checking|ok|warn|error(+errKey,raw)
  key:     { choice: "keep" | "replace"; check: Check };      // 키 값은 상태에 없음 (컴포넌트 로컬)
  store:   { country: string; choice: { kind: "existing"; storeId; storeName } | { kind: "new"; name; address; timezone; lat; lng } | null;
             detail: BackendStoreDetailDto | null; load: Check };
  pc:      { choice: { kind: "existing"; pcId; pcName; rename?: string } | { kind: "new"; name } | null };
  devices: { rows: Record<deviceId, { target: { kind: "object"; objectId } | { kind: "create" } | { kind: "none" }; touched: boolean }> };
  sync:    { enabled: boolean };
  finish:  "registerOnly" | "connectNow";                     // 새 매장일 때만 의미, 기본 registerOnly (§B.8 6a)
  created: { storeId?: string; pcId?: string; objectIds: Record<deviceId, string> };   // 커밋 재개용
  commit:  { items: CommitItem[]; running: boolean };
}
```

- 이벤트: `NEXT`, `BACK`, `GOTO(step)`(요약의 `바꾸기`), `PATCH(slice)`, `CHECK_START/OK/FAIL`, `COMMIT_ITEM_*`, `RESET`.
- 전이 규칙: `server` 는 `check ∈ {ok, warn}` 일 때만 `NEXT`. `key` 는 `check = ok`. `store` 는 `choice` 있고 existing 이면 `detail` 로드됨. 상위 선택이 바뀌면 하위 무효화(매장 바뀌면 pc/devices/created 초기화 — 단, `created.storeId` 가 이미 있으면 매장 변경 시 확인 대화상자 `이미 서버에 만든 매장 '{{name}}'은 그대로 남아요. 다른 매장으로 바꿀까요?`).
- `stepOrder(mode)`: full = 전부, edit = intro 생략, keyOnly = [key], devicesOnly = [devices] (+ 저장).
- 영속화: `step`, `mode`, `server.baseUrl`, `key.choice`, `store.country/choice`, `pc.choice`, `devices.rows`, `sync`, `finish`, `created`, `savedAt`. **`check` 상태·`detail`·키·토큰은 저장 안 함** → 복원 시 현재 단계의 확인을 자동 재실행.

### E.6 접근성 (a11y)

- 단계 전환 시 포커스를 새 화면의 `<h2>`(`tabIndex={-1}`)로 이동, 진행 표시는 `<ol aria-label="등록 단계">` + 현재 항목 `aria-current="step"`.
- 비동기 상태 줄은 `aria-live="polite"`, 오류 블록은 `role="alert"`. 커밋 진행 목록은 `role="status"`.
- 칸 오류는 `aria-invalid` + `aria-describedby`(도움말+오류 id). 첫 오류 칸으로 포커스.
- 매장 목록: `role="listbox"`/`option`, ↑↓ 이동, Enter 선택 후 주 버튼 포커스. `CountryCodeInput` 은 이미 ARIA 1.2 콤보박스.
- 보기/숨기기 토글 `aria-pressed`. 색만으로 상태 전달 금지(✓/⚠/✗ + 텍스트).
- 키보드: §B.9. 대화상자(`Dialog`)가 아니라 페이지 라우트라 포커스 트랩 불필요, `useLeaveGuard` 도 불필요(자동 저장).

### E.7 테스트 계획 (vitest + Testing Library, `@/ipc/backend` 모킹 — 기존 `RW/index.test.tsx:13-22` 패턴)

**순수 함수**
- `machine.test.ts`: 단계 순서(mode 별 4종), 확인 전 `NEXT` 거부, `BACK` 시 입력 유지, 매장 변경 시 하위 초기화, `created.storeId` 있을 때 매장 변경은 확인 이벤트 요구.
- `persistence.test.ts`: 직렬화 결과에 `apiKey`/`bearer`/`check`/`detail` 키가 **없음**(문자열 검색), 7일 만료, 스키마 버전 불일치 시 폐기, 손상 JSON 무시.
- `suggestMappings.test.ts`: 저장 매핑 우선, 이름 정규화 일치, 새 PC면 create / 기존 PC면 none, `touched` 행 보존, 오브제 중복 선택 시 이전 행 해제.
- `commitPlan.test.ts`: 새 매장+새 PC+오브제 2개 → 5항목; `created` 반영 시 해당 항목 skip; 기존 매장/PC + 이름 변경 → update_pc 포함; 매핑 없음 → 오브제 항목 없음.
- `classifyWizardError.test.ts`: 테스트 코드 전부(`CONNECTION_TEST_CODES`) 매핑 존재, IPC 원문 `{"errorCode":"UNAUTHORIZED"}`→Unauthorized, `409 Conflict` HTML→Conflict, `{"errorCode":"DUPLICATE"}`→Conflict, `timed out`→Timeout, `connection refused`→Network, 400/422→BadRequest, `navigator.onLine=false`→Offline, 기타→Unknown.
- `serverErrorText.test.ts` 추가: 새 카테고리 + **기존 입력의 결과 불변** 회귀.

**화면별 (ServerWizard.test.tsx 를 단계별 describe 로)**
- 0 준비물: 저장된 진행 상태 없으면 `시작하기`, 있으면 `이어서 하기`/`처음부터 다시`; `처음부터`는 저장소 삭제.
- 1 서버: 진입 시 `backendConnectionTest({ baseUrl: 기본, bearerToken: null })` 1회; Pass → `✓ 서버에 연결됐어요` + `다음`; `DnsFailed` → `서버에 연결할 수 없어요` + `다시 시도` 클릭 시 재호출; `InvalidUrl` → `기본 서버로 되돌리기`가 주소 복원; `InsecureScheme` Warn → 경고 표시 + 진행 가능; 통과 시 `backendSaveSettings` 가 새 baseUrl 로 호출됨.
- 2 API 키: 빈 값 제출 → 칸 오류 + 포커스; 붙여넣은 `"  abc  "` → `apiKeySet("abc")`; 확인 후 입력칸 값 `""`; `AuthRejected` → `API 키가 맞지 않아요` + `키 다시 입력` 포커스; Pass → `setBackendTasksAllowed(true)`·skip 플래그 해제; 키 있음 → 기본 `저장된 키 그대로 쓰기`이고 `apiKeySet` 미호출; **렌더 트리·`localStorage`·토스트 스토어 어디에도 키 문자열 없음**; 보기 토글 `type` 전환.
- 3 매장: 기본 나라로 `backendGetStoreList` 호출; 검색 필터; 현재 매장 배지/기본 선택; 0개 → 빈 상태 CTA `새 매장 만들기`가 폼 열고 이름에 검색어 채움; 새 매장 이름/주소 누락 → 칸 오류(다음 비활성 아님); 위도 `"abc"` → 숫자 오류; 목록 실패(5xx 원문) → `서버에 일시적인 문제가 있어요` + `다시 시도`; **이 단계에서 `backendCreateStore` 미호출**.
- 4 PC: 저장된 pcId 가 매장 pcs 에 있으면 분기 A; 없으면 기본 이름 `{{store}} PC {{n}}`; 같은 이름 경고; PC 목록(항상 보임)에서 기존 PC 선택 시 분기 A 전환·다음 단계는 그 PC의 오브제, `새 PC로 등록` 시 createPc; 소프트웨어 버전 칸이 없음.
- 5 장치: 장치 0대 → 빈 상태 + `나중에 연결하고 다음`; 자동 제안 요약 문구; 같은 오브제 재선택 시 이전 행 해제 안내; 서버 전용 오브제 접기 개수.
- 6 확인/커밋: 요약의 `바꾸기`가 해당 단계로 이동 후 `다음`으로 복귀; 새 매장+새 PC+오브제 2개 → 호출 순서 `createStore → createPc → createObject×2 → saveSettings → connectionTest`, save 인자에 storeId/pcId/매핑/isSyncEnabled; `createPc` 실패(409) → 항목 ✗ + `같은 이름이 이미 서버에 있어요` + `다시 시도` 시 **createStore 재호출 없음**; 앱 재마운트(재개) 후에도 `created.storeId` 로 skip; 연결 확인 Warn → 완료 화면 주의 줄; 완료 후 저장소 삭제, `현황 보러 가기` → `/dashboard`.
- 상태 카드: 미등록 빈 상태 / 진행 중 `이어서 하기` / 등록됨 dl 값(매핑 수, 서버에 없는 매핑 경고, lastSuccessAt 상대시간) / 동기화 스위치 → `backendSaveSettings` 호출 / `장치 연결 고치기` → devicesOnly 모드.
- a11y: 단계 전환 시 `document.activeElement` 가 새 `h2`; 오류 블록 `role="alert"`; 진행 표시 `aria-current="step"`.
- 기존 테스트 정리: `ServerPanel.test.tsx:81-118`(국가 게이트·마법사 열기) 삭제, `RW/*.test.*`·`MappingDialog.test.tsx` 삭제, `ServerTab.test.tsx:22` 구성 단언 갱신.

실행: `pnpm --dir app vitest run src/routes/backend-settings src/routes/setup src/lib/serverErrorText.test.ts src/i18n` + `pnpm --dir app build`(tsc). S1/S2 를 넣으면 `cargo +stable test --workspace --exclude animatronics-control-center` / clippy (ts-rs `export_bindings` 테스트는 돌리지 않고 미러는 손으로 갱신).

### E.8 작업 순서 (한 번에 구현 가능한 단위)

1. 순수 모듈(`machine`, `persistence`, `suggestMappings`, `commitPlan`, `classifyWizardError`, `serverErrorText` 확장) + 테스트 → 녹색 확인
2. i18n 키(ko/en) 추가 → parity 테스트 통과
3. `WizardFrame`, `ErrorBlock`, 단계 컴포넌트 0–6 + 화면 테스트
4. `useCommitRunner` + 커밋/재개 테스트
5. `RegistrationStatusCard` + `ServerTab` 재배치 + 라우트 + 기존 마법사/매핑 대화상자 삭제·테스트 정리
6. `ipc/backend.ts` 토스트 정리, 수동 확인(웹 미리보기 `/#/setup/server` + headless Chrome 스크린샷 — 메모리의 headless-chrome 절차)
7. (선택) S1 → S2

---

## F. 확인이 필요한 결정 (HoSick)

| # | 질문 | 이 문서의 기본안 |
|---|---|---|
| Q1 | 마법사에서 **기존 매장/오브제 정보 수정**(주소·좌표·운영 상태 등)을 빼도 되나? | 뺀다. 필요하면 고급 접기 안 별도 편집으로 후속 |
| Q2 | 새 매장의 위도/경도를 선택으로 두고 비우면 `0, 0` 으로 보내도 서버·대시보드에 문제 없나? | 선택 + `0,0` 전송. 문제가 있으면 필수로 되돌리고 도움말 유지 |
| Q3 | 새 오브제의 `boardId/boardType/version/운영시간/운영상태` 자동값(§B.7)이 서버 쪽 용도와 맞나? | `장치번호 / "ACC" / 알려진 펌웨어 ?? "unknown" / 09:00–18:00 / PLAY` |
| Q4 | 서버가 중복 생성에 409 또는 `errorCode` 를 주나? 오류 본문 형식은? | `errorCode` JSON 가정, 없으면 Unknown 으로 표시 |
| Q5 | S1(키 저장 전 검증) 백엔드 소형 추가를 이번에 같이 넣을까? | 권장 — 같이 넣음 |
| Q6 | 부팅 시 API 키 모달을 이 마법사로 바꾸는 것(S5)을 이번 범위에 포함? | 미포함 (문구만 마법사로 안내) |
